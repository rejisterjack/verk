use std::io::Write;

use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex, slugify,
};
use yrs::updates::decoder::Decode;
use yrs::{Doc, GetString, ReadTxn, Text, Transact};

use crate::storage::FileStorage;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum KnowledgeCapability {
    View,
    Comment,
    Edit,
    Manage,
}

impl KnowledgeCapability {
    fn parse(value: &str) -> DomainResult<Self> {
        match value {
            "VIEW" => Ok(Self::View),
            "COMMENT" => Ok(Self::Comment),
            "EDIT" => Ok(Self::Edit),
            "MANAGE" => Ok(Self::Manage),
            _ => Err(DomainError::Internal(format!(
                "Invalid knowledge capability: {value}"
            ))),
        }
    }
}

#[derive(Debug, Clone)]
pub struct WorkspaceKnowledgeActor {
    pub principal: Principal,
    pub workspace_id: String,
    pub role: Role,
    pub team_ids: Vec<String>,
    pub scoped_team_id: Option<String>,
}

pub async fn resolve_workspace_knowledge_actor(
    db: &Database,
    principal: Principal,
    workspace_id_or_slug: &str,
    scoped_team_id: Option<&str>,
    key_role_cap: Option<Role>,
) -> DomainResult<WorkspaceKnowledgeActor> {
    let row: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT w."id", wm."role"
        FROM "Workspace" w
        JOIN "WorkspaceMember" wm ON wm."workspaceId" = w."id"
        WHERE wm."userId" = $1 AND (w."id" = $2 OR w."slug" = $3)
        LIMIT 1
        "#,
    )
    .bind(&principal.user_id)
    .bind(workspace_id_or_slug)
    .bind(workspace_id_or_slug)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((workspace_id, role)) = row else {
        return Err(DomainError::forbidden("Not a member of this workspace"));
    };
    let mut role: Role = role.parse()?;
    if let Some(cap) = key_role_cap
        && cap < role
    {
        role = cap;
    }

    let mut team_ids: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT m."teamId"
        FROM "Membership" m
        JOIN "Team" t ON t."id" = m."teamId"
        WHERE m."userId" = $1 AND t."workspaceId" = $2
        "#,
    )
    .bind(&principal.user_id)
    .bind(&workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some(scoped) = scoped_team_id {
        if !team_ids.iter().any(|id| id == scoped) {
            return Err(DomainError::forbidden(
                "Credential is scoped to a different workspace or team",
            ));
        }
        team_ids.retain(|id| id == scoped);
    }

    Ok(WorkspaceKnowledgeActor {
        principal,
        workspace_id,
        role,
        team_ids,
        scoped_team_id: scoped_team_id.map(ToOwned::to_owned),
    })
}

pub async fn resolve_document_actor(
    db: &Database,
    principal: Principal,
    workspace_id: &str,
    document_id: &str,
    scoped_team_id: Option<&str>,
    key_role_cap: Option<Role>,
) -> DomainResult<TeamActor> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        r#"SELECT "teamId", "workspaceId" FROM "Document" WHERE "id" = $1 AND "archivedAt" IS NULL"#,
    )
    .bind(document_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((team_id, document_workspace_id)) = row else {
        return Err(DomainError::not_found("Document not found"));
    };
    if document_workspace_id.as_deref() != Some(workspace_id) {
        return Err(DomainError::not_found("Document not found"));
    }
    if scoped_team_id.is_some_and(|scoped| scoped != team_id) {
        return Err(DomainError::not_found("Document not found"));
    }
    crate::auth::resolve_team_actor(db, principal, &team_id, Role::Guest, key_role_cap).await
}

async fn space_capability(
    db: &Database,
    actor: &TeamActor,
    space_id: &str,
) -> DomainResult<KnowledgeCapability> {
    let mut conn = db
        .reader()
        .acquire()
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    space_capability_on(&mut conn, actor, space_id).await
}

pub(crate) async fn space_capability_on(
    conn: &mut sqlx::PgConnection,
    actor: &TeamActor,
    space_id: &str,
) -> DomainResult<KnowledgeCapability> {
    let row: Option<(String, Option<String>, String, String)> = sqlx::query_as(
        r#"
        SELECT "workspaceId", "teamId", "visibility", "defaultCapability"
        FROM "KnowledgeSpace" WHERE "id" = $1
        "#,
    )
    .bind(space_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((workspace_id, team_id, visibility, default_capability)) = row else {
        return Err(DomainError::not_found("Knowledge space not found"));
    };
    if workspace_id != actor.workspace_id
        || team_id
            .as_deref()
            .is_some_and(|team_id| team_id != actor.team_id)
    {
        return Err(DomainError::not_found("Knowledge space not found"));
    }
    if actor.role >= Role::Admin {
        return Ok(KnowledgeCapability::Manage);
    }

    let mut capability = if actor.role >= Role::Member && visibility == "WORKSPACE" {
        Some(KnowledgeCapability::parse(&default_capability)?)
    } else {
        None
    };
    let grants: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT "capability" FROM "KnowledgeSpaceGrant"
        WHERE "spaceId" = $1 AND ("expiresAt" IS NULL OR "expiresAt" > $2)
          AND (("subjectType" = 'USER' AND "subjectId" = $3)
            OR ("subjectType" = 'TEAM' AND "subjectId" = $4)
            OR ("subjectType" = 'SERVICE_ACCOUNT' AND "subjectId" = $5))
        "#,
    )
    .bind(space_id)
    .bind(now_ms())
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .bind(actor.principal.service_account_id.as_deref().unwrap_or(""))
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for grant in grants {
        let grant = KnowledgeCapability::parse(&grant)?;
        capability = Some(capability.map_or(grant, |current| current.max(grant)));
    }
    capability.ok_or_else(|| DomainError::not_found("Knowledge space not found"))
}

pub async fn document_capability(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
) -> DomainResult<KnowledgeCapability> {
    let mut conn = db
        .reader()
        .acquire()
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    document_capability_on(&mut conn, actor, document_id).await
}

pub(crate) async fn document_capability_on(
    conn: &mut sqlx::PgConnection,
    actor: &TeamActor,
    document_id: &str,
) -> DomainResult<KnowledgeCapability> {
    let row: Option<(
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "teamId", "workspaceId", "spaceId", "projectId", "ownerId", "inheritAccess"
        FROM "Document" WHERE "id" = $1 AND "archivedAt" IS NULL
        "#,
    )
    .bind(document_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((team_id, workspace_id, space_id, project_id, owner_id, inherit_access)) = row else {
        return Err(DomainError::not_found("Document not found"));
    };
    if team_id != actor.team_id || workspace_id.as_deref() != Some(&actor.workspace_id) {
        return Err(DomainError::not_found("Document not found"));
    }
    if actor.role == Role::Guest
        && project_id
            .as_ref()
            .is_none_or(|id| !actor.guest_project_ids.contains(id))
    {
        return Err(DomainError::not_found("Document not found"));
    }
    if actor.role >= Role::Admin || owner_id.as_deref() == Some(&actor.principal.user_id) {
        return Ok(KnowledgeCapability::Manage);
    }

    let mut capability = if actor.role >= Role::Member && space_id.is_none() {
        Some(KnowledgeCapability::Edit)
    } else if inherit_access != 0 {
        match space_id.as_deref() {
            Some(space_id) => space_capability_on(conn, actor, space_id).await.ok(),
            None if actor.role == Role::Guest => Some(KnowledgeCapability::View),
            None => None,
        }
    } else {
        None
    };
    let grants: Vec<String> = sqlx::query_scalar(
        r#"
        SELECT "capability" FROM "DocumentGrant"
        WHERE "documentId" = $1 AND ("expiresAt" IS NULL OR "expiresAt" > $2)
          AND (("subjectType" = 'USER' AND "subjectId" = $3)
            OR ("subjectType" = 'TEAM' AND "subjectId" = $4)
            OR ("subjectType" = 'SERVICE_ACCOUNT' AND "subjectId" = $5))
        "#,
    )
    .bind(document_id)
    .bind(now_ms())
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .bind(actor.principal.service_account_id.as_deref().unwrap_or(""))
    .fetch_all(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for grant in grants {
        let grant = KnowledgeCapability::parse(&grant)?;
        capability = Some(capability.map_or(grant, |current| current.max(grant)));
    }
    capability.ok_or_else(|| DomainError::not_found("Document not found"))
}

pub async fn require_document_capability(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    required: KnowledgeCapability,
) -> DomainResult<()> {
    let scope = match required {
        KnowledgeCapability::View | KnowledgeCapability::Comment => "knowledge:read",
        KnowledgeCapability::Edit | KnowledgeCapability::Manage => "knowledge:write",
    };
    actor.principal.require_scope(scope)?;
    if document_capability(db, actor, document_id).await? < required {
        return Err(DomainError::forbidden(
            "Insufficient knowledge document capability",
        ));
    }
    Ok(())
}

// --- Team Documents ---

pub async fn list_documents(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("knowledge:read")?;
    let rows: Vec<(String, String, String, String, i64, Option<String>, i64,Option<String>,Option<String>)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "body", "lifecycle", "revision", "projectId", "updatedAt","parentId","spaceId"
        FROM "Document"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
        ORDER BY "updatedAt" DESC,"id"
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut documents = Vec::new();
    for (id, title, body, lifecycle, rev, project_id, updated, parent, space) in rows {
        if let Ok(access) = document_capability(db, actor, &id).await {
            documents.push(serde_json::json!({
                "id": id,
                "title": title,"parentId":parent,"spaceId":space,
                "canManage":access>=KnowledgeCapability::Manage,"canEdit":access>=KnowledgeCapability::Edit,
                "embeds":[],
                "body": body,
                "lifecycle": lifecycle,
                "revision": rev,
                "projectId": project_id,
                "updatedAt": ms_to_iso(updated),
            }));
        }
    }
    // Tree edges are navigation only. A visible child never discloses a hidden parent.
    let mut index = std::collections::HashMap::new();
    for (i, doc) in documents.iter().enumerate() {
        if let Some(id) = doc["id"].as_str() {
            index.insert(id.to_string(), i);
        }
    }
    for doc in &mut documents {
        if doc["parentId"]
            .as_str()
            .is_some_and(|id| !index.contains_key(id))
        {
            doc["parentId"] = Value::Null;
            doc["hiddenParent"] = Value::Bool(true);
        }
    }
    let links:Vec<(String,String)>=sqlx::query_as(r#"SELECT e."documentId",e."targetId" FROM "DocumentEmbed" e JOIN "Document" d ON e."documentId"=d.id WHERE d."teamId"=$1 AND d."archivedAt" IS NULL ORDER BY e."createdAt",e."targetId""#)
        .bind(&actor.team_id).fetch_all(db.reader()).await.map_err(graph_error)?;
    for (id, target) in links {
        if index.contains_key(&target)
            && let Some(i) = index.get(&id)
            && let Some(links) = documents[*i]["embeds"].as_array_mut()
        {
            links.push(Value::String(target));
        }
    }
    Ok(documents)
}

pub async fn create_document(
    db: &Database,
    actor: &TeamActor,
    title: &str,
    body: &str,
    project_id: Option<&str>,
    space_id: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean = title.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Document title is required"));
    }
    if let Some(project_id) = project_id {
        let belongs_to_team: Option<i64> = sqlx::query_scalar(
            r#"SELECT 1::bigint FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(project_id)
        .bind(&actor.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if belongs_to_team.is_none() {
            return Err(DomainError::not_found("Project not found"));
        }
    }
    if let Some(space_id) = space_id
        && space_capability(db, actor, space_id).await? < KnowledgeCapability::Edit
    {
        return Err(DomainError::forbidden(
            "EDIT capability is required to create a document in this space",
        ));
    }
    let mut tx = db.begin_write().await?;
    let result = create_document_tx(&mut tx, actor, clean, body, project_id, space_id).await?;
    tx.commit().await?;
    Ok(result)
}

pub(crate) async fn create_document_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    clean: &str,
    body: &str,
    project_id: Option<&str>,
    space_id: Option<&str>,
) -> DomainResult<Value> {
    let id = new_id();
    let rev_id = new_id();
    let slug = slugify(clean);
    let now = now_ms();
    let hash = sha256_hex(body);

    sqlx::query(
        r#"
        INSERT INTO "Document"
            ("id", "teamId", "workspaceId", "spaceId", "projectId", "title", "slug", "body",
             "updatedById", "ownerId", "lifecycle", "revision", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'DRAFT', 1, $11, $12)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(space_id)
    .bind(project_id)
    .bind(clean)
    .bind(&slug)
    .bind(body)
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        INSERT INTO "DocumentRevision"
            ("id", "documentId", "title", "body", "authorId", "revisionNumber", "contentHash", "kind", "createdAt")
        VALUES ($1, $2, $3, $4, $5, 1, $6, 'CHECKPOINT', $7)
        "#,
    )
    .bind(&rev_id)
    .bind(&id)
    .bind(clean)
    .bind(body)
    .bind(&actor.principal.user_id)
    .bind(&hash)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(r#"UPDATE "Document" SET "currentRevisionId" = $1 WHERE "id" = $2"#)
        .bind(&rev_id)
        .bind(&id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    crate::views_search::upsert_search_doc_in_tx(
        tx,
        &actor.team_id,
        "doc",
        &id,
        None,
        None,
        project_id,
        Some(&actor.principal.user_id),
        None,
        false,
        clean,
        body,
        None,
    )
    .await?;

    Ok(serde_json::json!({
        "id": id,
        "title": clean,
        "slug": slug,
        "body": body,
        "revision": 1,
        "lifecycle": "DRAFT",
        "updatedAt": ms_to_iso(now),
    }))
}

/// Updates a document with optimistic concurrency (`expected_revision` or `base_body` check)
/// and records a new `DocumentRevision`.
pub async fn update_document(
    db: &Database,
    actor: &TeamActor,
    doc_id: &str,
    title: Option<&str>,
    body: Option<&str>,
    expected_revision: Option<i64>,
    base_body: Option<&str>,
) -> DomainResult<Value> {
    write_document(
        db,
        actor,
        doc_id,
        title,
        body,
        expected_revision,
        base_body,
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn write_document(
    db: &Database,
    actor: &TeamActor,
    doc_id: &str,
    title: Option<&str>,
    body: Option<&str>,
    expected_revision: Option<i64>,
    base_body: Option<&str>,
    collaboration: Option<(&[u8], i64)>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    require_document_capability(db, actor, doc_id, KnowledgeCapability::Edit).await?;
    if expected_revision.is_none() && base_body.is_none() {
        return Err(DomainError::validation(
            "Document writes require revision or baseBody",
        ));
    }
    let mut tx = db.begin_write().await?;
    let result = write_document_tx(
        &mut tx,
        actor,
        doc_id,
        title,
        body,
        expected_revision,
        base_body,
        collaboration,
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn write_document_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    doc_id: &str,
    title: Option<&str>,
    body: Option<&str>,
    expected_revision: Option<i64>,
    base_body: Option<&str>,
    collaboration: Option<(&[u8], i64)>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("knowledge:write")?;
    if document_capability_on(tx.conn(), actor, doc_id).await? < KnowledgeCapability::Edit {
        return Err(DomainError::forbidden("Document edit access required"));
    }
    let current: Option<(String, String, String, i64, Option<String>)> = sqlx::query_as(
        r#"SELECT "title", "body", "lifecycle", "revision", "projectId" FROM "Document" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL FOR UPDATE"#,
    )
    .bind(doc_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((cur_title, cur_body, cur_lifecycle, cur_rev, project_id)) = current else {
        return Err(DomainError::not_found("Document not found"));
    };

    if let Some(exp) = expected_revision
        && exp != cur_rev
    {
        return Err(DomainError::conflict(
            "Document changed since you last loaded it",
            Some(cur_rev),
        ));
    }
    if let Some(base) = base_body
        && base != cur_body
    {
        return Err(DomainError::conflict(
            "Document body conflict: baseBody does not match current body",
            Some(cur_rev),
        ));
    }

    let next_title = title
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&cur_title);
    let next_body = body.unwrap_or(&cur_body);
    let next_rev = cur_rev + 1;
    let rev_id = new_id();
    let now = now_ms();

    let updated = sqlx::query(
        r#"
        UPDATE "Document"
        SET "title" = $1, "body" = $2, "revision" = $3, "updatedById" = $4, "updatedAt" = $5,
            "collabEpoch" = COALESCE("collabEpoch", "revision"),
            "lifecycle" = CASE WHEN "lifecycle" IN ('APPROVED', 'IN_REVIEW') THEN 'DRAFT' ELSE "lifecycle" END,
            "reviewDueAt" = CASE WHEN "lifecycle" IN ('APPROVED', 'IN_REVIEW') THEN NULL ELSE "reviewDueAt" END
        WHERE "id" = $6 AND "teamId" = $7 AND "revision" = $8
        "#,
    )
    .bind(next_title)
    .bind(next_body)
    .bind(next_rev)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(doc_id)
    .bind(&actor.team_id)
    .bind(cur_rev)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if updated.rows_affected() != 1 {
        return Err(DomainError::conflict("Document changed during save", None));
    }

    sqlx::query(
        r#"
        INSERT INTO "DocumentRevision"
            ("id", "documentId", "title", "body", "authorId", "revisionNumber", "contentHash", "kind", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'AUTOSAVE', $8)
        "#,
    )
    .bind(&rev_id)
    .bind(doc_id)
    .bind(next_title)
    .bind(next_body)
    .bind(&actor.principal.user_id)
    .bind(next_rev)
    .bind(sha256_hex(next_body))
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(r#"UPDATE "Document" SET "currentRevisionId" = $1 WHERE "id" = $2"#)
        .bind(&rev_id)
        .bind(doc_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((state, epoch)) = collaboration {
        sqlx::query(r#"UPDATE "Document" SET "collabState"=$1, "collabEpoch"=$2 WHERE "id"=$3"#)
            .bind(state)
            .bind(epoch)
            .bind(doc_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        sqlx::query(
            r#"UPDATE "DocumentRevision" SET "changeSource"='COLLABORATION' WHERE "id"=$1"#,
        )
        .bind(&rev_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    } else if next_body != cur_body {
        sqlx::query(
            r#"UPDATE "Document" SET "collabState"=NULL, "collabEpoch"=NULL WHERE "id"=$1"#,
        )
        .bind(doc_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    crate::views_search::upsert_search_doc_in_tx(
        tx,
        &actor.team_id,
        "doc",
        doc_id,
        None,
        None,
        project_id.as_deref(),
        Some(&actor.principal.user_id),
        None,
        false,
        next_title,
        next_body,
        None,
    )
    .await?;

    Ok(serde_json::json!({
        "id": doc_id,
        "title": next_title,
        "body": next_body,
        "revision": next_rev,
        "lifecycle": if matches!(cur_lifecycle.as_str(), "APPROVED" | "IN_REVIEW") { "DRAFT" } else { cur_lifecycle.as_str() },
        "updatedAt": ms_to_iso(now),
    }))
}

// --- Knowledge Spaces & Share Links ---

pub async fn list_spaces(
    db: &Database,
    actor: &WorkspaceKnowledgeActor,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, Option<String>, String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "name", "slug", "description", "visibility", "defaultCapability", "createdAt"
        FROM "KnowledgeSpace"
        WHERE "workspaceId" = $1
        ORDER BY "name" ASC
        "#,
    )
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut spaces = Vec::new();
    for (id, team_id, name, slug, desc, vis, cap, created) in rows {
        if team_id
            .as_ref()
            .is_some_and(|team_id| !actor.team_ids.contains(team_id))
        {
            continue;
        }
        let granted: Option<i64> = sqlx::query_scalar(
            r#"
            SELECT 1::bigint FROM "KnowledgeSpaceGrant"
            WHERE "spaceId" = $1 AND ("expiresAt" IS NULL OR "expiresAt" > $2)
              AND (("subjectType" = 'USER' AND "subjectId" = $3)
                OR ("subjectType" = 'TEAM' AND "subjectId" IN (SELECT value FROM jsonb_array_elements_text($4::jsonb) AS elements(value)))
                OR ("subjectType" = 'SERVICE_ACCOUNT' AND "subjectId" = $5))
            LIMIT 1
            "#,
        )
        .bind(&id)
        .bind(now_ms())
        .bind(&actor.principal.user_id)
        .bind(serde_json::to_string(&actor.team_ids).unwrap_or_else(|_| "[]".to_string()))
        .bind(actor.principal.service_account_id.as_deref().unwrap_or(""))
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if vis == "RESTRICTED" && actor.role < Role::Admin && granted.is_none() {
            continue;
        }
        spaces.push(serde_json::json!({
            "id": id,
            "name": name,
            "slug": slug,
            "description": desc,
            "visibility": vis,
            "defaultCapability": cap,
            "createdAt": ms_to_iso(created),
        }));
    }
    Ok(spaces)
}

pub async fn create_space(
    db: &Database,
    actor: &WorkspaceKnowledgeActor,
    name: &str,
    description: Option<&str>,
    visibility: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Knowledge space name is required"));
    }
    let id = new_id();
    let slug = slugify(clean);
    let vis = visibility.unwrap_or("WORKSPACE").to_uppercase();
    if !matches!(vis.as_str(), "WORKSPACE" | "RESTRICTED") {
        return Err(DomainError::validation(
            "Space visibility must be WORKSPACE or RESTRICTED",
        ));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "KnowledgeSpace"
            ("id", "workspaceId", "teamId", "name", "slug", "description", "visibility", "defaultCapability", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'VIEW', $8, $9)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(actor.scoped_team_id.as_deref())
    .bind(clean)
    .bind(&slug)
    .bind(description.unwrap_or(""))
    .bind(&vis)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        INSERT INTO "KnowledgeSpaceGrant"
            ("id", "spaceId", "subjectType", "subjectId", "capability", "grantedById", "workspaceId", "createdAt")
        VALUES ($1, $2, 'USER', $3, 'MANAGE', $4, $5, $6)
        "#,
    )
    .bind(new_id())
    .bind(&id)
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .bind(&actor.workspace_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": clean,
        "slug": slug,
        "description": description.unwrap_or(""),
        "visibility": vis,
    }))
}

pub async fn create_share_link(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    scope: &str,
    expires_at: Option<i64>,
) -> DomainResult<Value> {
    require_document_capability(db, actor, document_id, KnowledgeCapability::Manage).await?;
    let scope = scope.to_uppercase();
    if !matches!(scope.as_str(), "VIEW" | "COMMENT") {
        return Err(DomainError::validation(
            "Share scope must be VIEW or COMMENT",
        ));
    }
    let now = now_ms();
    const MAX_SHARE_LIFETIME_MS: i64 = 365 * 86_400_000;
    if expires_at
        .is_some_and(|expires_at| expires_at <= now || expires_at > now + MAX_SHARE_LIFETIME_MS)
    {
        return Err(DomainError::validation(
            "Share expiry must be within the next 365 days",
        ));
    }

    let mut tx = db.begin_write().await?;
    let approved: Option<i64> = sqlx::query_scalar(
        r#"
        SELECT 1::bigint FROM "Document"
        WHERE "id" = $1 AND "teamId" = $2 AND "lifecycle" = 'APPROVED'
          AND "approvedRevisionId" IS NOT NULL AND "approvedRevisionId" = "currentRevisionId"
        "#,
    )
    .bind(document_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if approved.is_none() {
        return Err(DomainError::validation(
            "Only the current approved document revision can be shared",
        ));
    }
    let token = random_token(24);
    let hash = sha256_hex(&token);
    let prefix = token.chars().take(8).collect::<String>();
    let id = new_id();
    sqlx::query(
        r#"
        INSERT INTO "DocumentShareLink"
            ("id", "documentId", "tokenHash", "tokenPrefix", "scope", "expiresAt", "createdById", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(document_id)
    .bind(&hash)
    .bind(&prefix)
    .bind(&scope)
    .bind(expires_at)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "token": token,
        "prefix": prefix,
        "scope": scope,
        "expiresAt": expires_at.map(ms_to_iso),
    }))
}

pub async fn list_share_links(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
) -> DomainResult<Vec<Value>> {
    require_document_capability(db, actor, document_id, KnowledgeCapability::Manage).await?;
    let rows: Vec<(String, String, String, Option<i64>, Option<i64>, i64, Option<i64>, i64)> =
        sqlx::query_as(
            r#"
            SELECT "id", "tokenPrefix", "scope", "expiresAt", "revokedAt", "accessCount", "lastAccessAt", "createdAt"
            FROM "DocumentShareLink" WHERE "documentId" = $1 ORDER BY "createdAt" DESC
            "#,
        )
        .bind(document_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(
            |(id, prefix, scope, expires, revoked, count, last_access, created)| {
                serde_json::json!({
                    "id": id,
                    "prefix": prefix,
                    "scope": scope,
                    "expiresAt": expires.map(ms_to_iso),
                    "revokedAt": revoked.map(ms_to_iso),
                    "accessCount": count,
                    "lastAccessAt": last_access.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn revoke_share_link(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    link_id: &str,
) -> DomainResult<()> {
    require_document_capability(db, actor, document_id, KnowledgeCapability::Manage).await?;
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "DocumentShareLink" SET "revokedAt" = $1 WHERE "id" = $2 AND "documentId" = $3 AND "revokedAt" IS NULL"#,
    )
    .bind(now_ms())
    .bind(link_id)
    .bind(document_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Share link not found"));
    }
    tx.commit().await
}

/// Collaborative CRDT helper powered by `yrs` (Yjs in Rust): merges concurrent text edits
/// deterministically across multiple desktop windows.
pub fn merge_crdt_text(initial: &str, update_a: &str, update_b: &str) -> String {
    let doc_a = Doc::new();
    let doc_b = Doc::new();
    let text_a = doc_a.get_or_insert_text("body");
    let text_b = doc_b.get_or_insert_text("body");

    {
        let mut txn = doc_a.transact_mut();
        text_a.insert(&mut txn, 0, initial);
    }
    let state_init = doc_a
        .transact()
        .encode_state_as_update_v1(&Default::default());
    {
        let mut txn = doc_b.transact_mut();
        if let Ok(u) = yrs::Update::decode_v1(&state_init) {
            let _ = txn.apply_update(u);
        }
    }
    {
        let mut txn = doc_a.transact_mut();
        let len = text_a.len(&txn);
        text_a.insert(&mut txn, len, update_a);
    }
    {
        let mut txn = doc_b.transact_mut();
        let len = text_b.len(&txn);
        text_b.insert(&mut txn, len, update_b);
    }
    let diff_b = doc_b
        .transact()
        .encode_state_as_update_v1(&Default::default());
    {
        let mut txn = doc_a.transact_mut();
        if let Ok(u) = yrs::Update::decode_v1(&diff_b) {
            let _ = txn.apply_update(u);
        }
    }
    let txn = doc_a.transact();
    text_a.get_string(&txn)
}

/// A space archive includes every page, even those with independent grants.
pub async fn authorize_space_archive(
    db: &Database,
    principal: &Principal,
    space_id: &str,
) -> DomainResult<()> {
    let missing = || DomainError::not_found("File not found");
    if principal.via != verk_domain::AuthVia::Session {
        return Err(missing());
    }
    let allowed: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS (
            SELECT 1 FROM "KnowledgeSpace" s
            JOIN "WorkspaceMember" wm ON wm."workspaceId" = s."workspaceId"
            WHERE s."id" = $1 AND wm."userId" = $2 AND wm."role" IN ('OWNER','ADMIN')
              AND (s."teamId" IS NULL OR EXISTS (
                  SELECT 1 FROM "Membership" m WHERE m."teamId" = s."teamId"
                    AND m."userId" = wm."userId" AND m."role" IN ('OWNER','ADMIN')
              ))
        )
    "#,
    )
    .bind(space_id)
    .bind(&principal.user_id)
    .fetch_one(db.reader())
    .await
    .map_err(|_| DomainError::Internal("Could not check archive access".into()))?;
    if !allowed {
        return Err(missing());
    }
    Ok(())
}

/// Background job handler for `knowledge.export_space`: produces a deterministic Markdown ZIP.
pub async fn run_space_export_job(
    db: &Database,
    storage: &FileStorage,
    job_id: &str,
    payload: &Value,
) -> DomainResult<String> {
    let space_id = payload
        .get("spaceId")
        .and_then(|v| v.as_str())
        .ok_or_else(|| DomainError::validation("spaceId missing"))?;

    let pages: Vec<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "body"
        FROM "Document"
        WHERE "spaceId" = $1 AND "archivedAt" IS NULL
        ORDER BY "position" ASC, "title" ASC
        "#,
    )
    .bind(space_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        for (id, title, body) in pages {
            let filename = format!("{}-{}.md", slugify(&title), &id[..id.len().min(6)]);
            zip.start_file(filename, opts)
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            let content = format!("# {title}\n\n{body}\n");
            zip.write_all(content.as_bytes())
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
        zip.finish()
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    let key = format!("exports/knowledge/{space_id}/{job_id}.zip");
    storage.put(&key, &buf.into_inner()).await
}

#[derive(Debug, Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StaleDetectionResult {
    pub scanned: usize,
    pub events_created: usize,
    pub already_recorded: usize,
}

/// Records one `knowledge.review.overdue` fact per document and due period, then dispatches
/// its effects only after the fact commits. It never changes document lifecycle state.
pub async fn detect_stale_documents(
    db: &Database,
    team_id: &str,
    due_before_ms: i64,
    webhook_allow_private: bool,
) -> DomainResult<StaleDetectionResult> {
    let rows: Vec<(String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "workspaceId", "reviewDueAt"
        FROM "Document"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
          AND "reviewDueAt" IS NOT NULL AND "reviewDueAt" <= $2
        ORDER BY "id" ASC
        "#,
    )
    .bind(team_id)
    .bind(due_before_ms)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut result = StaleDetectionResult {
        scanned: rows.len(),
        ..Default::default()
    };
    for (document_id, workspace_id, review_due_at) in rows {
        let payload = serde_json::json!({ "reviewDueAt": review_due_at });
        let payload_text = serde_json::to_string(&payload).unwrap_or_default();
        let mut tx = db.begin_write().await?;
        let exists: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "DomainEvent" WHERE "teamId" = $1 AND "type" = 'knowledge.review.overdue' AND "resourceId" = $2 AND "payload" = $3"#,
        )
        .bind(team_id)
        .bind(&document_id)
        .bind(&payload_text)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if exists != 0 {
            tx.rollback().await?;
            result.already_recorded += 1;
            continue;
        }
        let event = crate::events::record_domain_event_tx(
            tx.conn(),
            team_id,
            workspace_id.as_deref(),
            "knowledge.review.overdue",
            None,
            "document",
            Some(&document_id),
            payload,
        )
        .await?;
        tx.commit().await?;
        result.events_created += 1;
        let _ = crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;
    }
    Ok(result)
}

pub struct CollabSnapshot {
    pub state: Vec<u8>,
    pub epoch: i64,
    pub revision: i64,
    pub body: String,
    pub title: String,
}

// Give an unedited baseline one stable client ID so simultaneous initial
// connections refer to exactly the same characters, even across restarts.
fn initial_state(body: &str) -> Vec<u8> {
    let doc = Doc::with_client_id(1);
    let text = doc.get_or_insert_text("content");
    text.push(&mut doc.transact_mut(), body);
    doc.transact()
        .encode_state_as_update_v1(&Default::default())
}

pub async fn collaboration_snapshot(
    db: &Database,
    actor: &TeamActor,
    id: &str,
) -> DomainResult<CollabSnapshot> {
    require_document_capability(db, actor, id, KnowledgeCapability::Edit).await?;
    let (body, title, revision, epoch, state): (String, String, i64, i64, Option<Vec<u8>>) =
        sqlx::query_as(
            r#"SELECT "body","title","revision",COALESCE("collabEpoch","revision"),"collabState"
        FROM "Document" WHERE "id"=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#,
        )
        .bind(id)
        .bind(&actor.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .ok_or_else(|| DomainError::not_found("Document not found"))?;
    let state = state.unwrap_or_else(|| initial_state(&body));
    Ok(CollabSnapshot {
        body,
        title,
        revision,
        epoch,
        state,
    })
}

fn merge_update(base: &[u8], incoming: &[u8]) -> DomainResult<(String, Vec<u8>)> {
    let doc = Doc::new();
    let text = doc.get_or_insert_text("content");
    {
        let mut tx = doc.transact_mut();
        for bytes in [base, incoming] {
            let update = yrs::Update::decode_v1(bytes)
                .map_err(|_| DomainError::validation("Invalid document update"))?;
            tx.apply_update(update)
                .map_err(|_| DomainError::validation("Cannot merge document update"))?;
        }
    }
    let tx = doc.transact();
    Ok((
        text.get_string(&tx),
        tx.encode_state_as_update_v1(&Default::default()),
    ))
}

pub async fn apply_collaboration_update(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    epoch: i64,
    incoming: &[u8],
) -> DomainResult<()> {
    for _ in 0..4 {
        let base = collaboration_snapshot(db, actor, id).await?;
        if base.epoch != epoch {
            return Err(DomainError::conflict(
                "Document was replaced",
                Some(base.revision),
            ));
        }
        let (body, state) = merge_update(&base.state, incoming)?;
        if state == base.state {
            return Ok(());
        }
        match write_document(
            db,
            actor,
            id,
            None,
            Some(&body),
            Some(base.revision),
            None,
            Some((&state, epoch)),
        )
        .await
        {
            Ok(_) => return Ok(()),
            Err(DomainError::Conflict { .. }) => continue,
            Err(error) => return Err(error),
        }
    }
    Err(DomainError::conflict(
        "Concurrent document changes. Reconnect to retry.",
        None,
    ))
}

fn graph_error(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Could not access document links".into())
}

#[derive(serde::Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum LinkChange {
    Move { parent: Option<String> },
    Embed { target: String },
    Remove { target: String },
}

pub async fn change_link(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    revision: i64,
    change: LinkChange,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("knowledge:write")?;
    let mut tx = db.begin_write().await?;
    let required = if matches!(&change, LinkChange::Move { .. }) {
        KnowledgeCapability::Manage
    } else {
        KnowledgeCapability::Edit
    };
    if document_capability_on(tx.conn(), actor, id).await? < required {
        return Err(DomainError::forbidden("Insufficient document access"));
    }
    let operation = match change {
        LinkChange::Move { parent } => {
            if let Some(ref target) = parent {
                if document_capability_on(tx.conn(), actor, target).await?
                    < KnowledgeCapability::Edit
                {
                    return Err(DomainError::forbidden("Parent edit access required"));
                }
                let compatible:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Document" a JOIN "Document" b ON a."teamId"=b."teamId" AND a."spaceId" IS NOT DISTINCT FROM b."spaceId" AND a."projectId" IS NOT DISTINCT FROM b."projectId" WHERE a.id=$1 AND b.id=$2)"#)
                    .bind(id).bind(target).fetch_one(tx.conn()).await.map_err(graph_error)?;
                if !compatible {
                    return Err(DomainError::validation(
                        "Choose a parent in the same space and project",
                    ));
                }
                let cycle:bool=sqlx::query_scalar(r#"WITH RECURSIVE path(id) AS (SELECT $1 UNION SELECT d."parentId" FROM "Document" d JOIN path p ON p.id=d.id WHERE d."parentId" IS NOT NULL) SELECT EXISTS(SELECT 1 FROM path WHERE id=$2)"#)
                    .bind(target).bind(id).fetch_one(tx.conn()).await.map_err(graph_error)?;
                if cycle {
                    return Err(DomainError::validation(
                        "A document cannot be moved inside itself",
                    ));
                }
            }
            sqlx::query(r#"UPDATE "Document" SET "parentId"=$1 WHERE id=$2"#)
                .bind(parent)
                .bind(id)
                .execute(tx.conn())
                .await
                .map_err(graph_error)?;
            "document.moved"
        }
        LinkChange::Embed { target } => {
            document_capability_on(tx.conn(), actor, &target).await?;
            let invalid:bool=sqlx::query_scalar(r#"WITH RECURSIVE path(id) AS (SELECT $1 UNION SELECT e."targetId" FROM "DocumentEmbed" e JOIN path p ON p.id=e."documentId")
              SELECT EXISTS(SELECT 1 FROM path WHERE id=$2) OR EXISTS(SELECT 1 FROM "DocumentEmbed" WHERE "documentId"=$3 AND "targetId"=$4) OR (SELECT count(*) FROM "DocumentEmbed" WHERE "documentId"=$5)>=16"#)
                .bind(&target).bind(id).bind(id).bind(&target).bind(id).fetch_one(tx.conn()).await.map_err(graph_error)?;
            if invalid {
                return Err(DomainError::validation(
                    "Choose up to 16 unique embeds without circular references",
                ));
            }
            sqlx::query(
                r#"INSERT INTO "DocumentEmbed"("documentId","targetId","addedBy","createdAt") VALUES($1,$2,$3,$4)"#,
            )
            .bind(id)
            .bind(&target)
            .bind(&actor.principal.user_id)
            .bind(now_ms())
            .execute(tx.conn())
            .await
            .map_err(graph_error)?;
            "document.embedded"
        }
        LinkChange::Remove { target } => {
            document_capability_on(tx.conn(), actor, &target).await?;
            if sqlx::query(r#"DELETE FROM "DocumentEmbed" WHERE "documentId"=$1 AND "targetId"=$2"#)
                .bind(id)
                .bind(target)
                .execute(tx.conn())
                .await
                .map_err(graph_error)?
                .rows_affected()
                == 0
            {
                return Err(DomainError::not_found("Embed not found"));
            }
            "document.unembedded"
        }
    };
    let result =
        write_document_tx(&mut tx, actor, id, None, None, Some(revision), None, None).await?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        operation,
        "Document",
        id,
        "Changed document links",
    )
    .await?;
    tx.commit().await?;
    Ok(result)
}

/// Materialize only direct embeds. No cached export may outlive the access decision.
pub async fn export_document(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<String> {
    actor.principal.require_scope("knowledge:read")?;
    let mut read = db.reader().begin().await.map_err(graph_error)?;
    document_capability_on(&mut read, actor, id).await?;
    let refs: Vec<String> = sqlx::query_scalar(
        r#"SELECT "targetId" FROM "DocumentEmbed" WHERE "documentId"=$1 ORDER BY "createdAt","targetId""#,
    )
    .bind(id)
    .fetch_all(&mut *read)
    .await
    .map_err(graph_error)?;
    let mut md = String::new();
    for doc in std::iter::once(id).chain(refs.iter().map(String::as_str)) {
        if doc != id {
            match document_capability_on(&mut read, actor, doc).await {
                Ok(_) => {}
                Err(DomainError::NotFound(_) | DomainError::Forbidden(_)) => continue,
                Err(e) => return Err(e),
            }
            md.push_str("\n---\n\n");
        }
        let (title, body): (String, String) = sqlx::query_as(
            r#"SELECT title,body FROM "Document" WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#,
        )
        .bind(doc)
        .bind(&actor.team_id)
        .fetch_one(&mut *read)
        .await
        .map_err(graph_error)?;
        if md.len() + body.len() + title.len() > 16 * 1024 * 1024 {
            return Err(DomainError::validation("Document export exceeds 16 MiB"));
        }
        md.push_str(&format!("# {title}\n\n{body}\n"));
    }
    Ok(md)
}
