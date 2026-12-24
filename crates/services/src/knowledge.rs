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

// --- Team Documents ---

pub async fn list_documents(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, i64, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "body", "lifecycle", "revision", "projectId", "updatedAt"
        FROM "Document"
        WHERE "teamId" = ? AND "archivedAt" IS NULL
        ORDER BY "updatedAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, title, body, lifecycle, rev, project_id, updated)| {
            serde_json::json!({
                "id": id,
                "title": title,
                "body": body,
                "lifecycle": lifecycle,
                "revision": rev,
                "projectId": project_id,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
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
    let id = new_id();
    let rev_id = new_id();
    let slug = slugify(clean);
    let now = now_ms();
    let hash = sha256_hex(body);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Document"
            ("id", "teamId", "workspaceId", "spaceId", "projectId", "title", "slug", "body",
             "updatedById", "ownerId", "lifecycle", "revision", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', 1, ?, ?)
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
        VALUES (?, ?, ?, ?, ?, 1, ?, 'CHECKPOINT', ?)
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

    let _ = sqlx::query(r#"UPDATE "Document" SET "currentRevisionId" = ? WHERE "id" = ?"#)
        .bind(&rev_id)
        .bind(&id)
        .execute(tx.conn())
        .await;

    tx.commit().await?;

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
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let current: Option<(String, String, i64)> = sqlx::query_as(
        r#"SELECT "title", "body", "revision" FROM "Document" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(doc_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((cur_title, cur_body, cur_rev)) = current else {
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

    sqlx::query(
        r#"
        UPDATE "Document"
        SET "title" = ?, "body" = ?, "revision" = ?, "updatedById" = ?, "updatedAt" = ?
        WHERE "id" = ?
        "#,
    )
    .bind(next_title)
    .bind(next_body)
    .bind(next_rev)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(doc_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        INSERT INTO "DocumentRevision"
            ("id", "documentId", "title", "body", "authorId", "revisionNumber", "contentHash", "kind", "createdAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, 'AUTOSAVE', ?)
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

    let _ = sqlx::query(r#"UPDATE "Document" SET "currentRevisionId" = ? WHERE "id" = ?"#)
        .bind(&rev_id)
        .bind(doc_id)
        .execute(tx.conn())
        .await;

    tx.commit().await?;

    Ok(serde_json::json!({
        "id": doc_id,
        "title": next_title,
        "body": next_body,
        "revision": next_rev,
        "updatedAt": ms_to_iso(now),
    }))
}

// --- Knowledge Spaces & Share Links ---

pub async fn list_spaces(db: &Database, workspace_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "slug", "description", "visibility", "defaultCapability", "createdAt"
        FROM "KnowledgeSpace"
        WHERE "workspaceId" = ?
        ORDER BY "name" ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, slug, desc, vis, cap, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "slug": slug,
                "description": desc,
                "visibility": vis,
                "defaultCapability": cap,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_space(
    db: &Database,
    workspace_id: &str,
    name: &str,
    description: Option<&str>,
    visibility: Option<&str>,
) -> DomainResult<Value> {
    let id = new_id();
    let slug = slugify(name);
    let vis = visibility.unwrap_or("WORKSPACE").to_uppercase();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "KnowledgeSpace"
            ("id", "workspaceId", "name", "slug", "description", "visibility", "defaultCapability", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'EDIT', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(workspace_id)
    .bind(name.trim())
    .bind(&slug)
    .bind(description.unwrap_or(""))
    .bind(&vis)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name.trim(),
        "slug": slug,
        "description": description.unwrap_or(""),
        "visibility": vis,
    }))
}

pub async fn create_share_link(
    db: &Database,
    principal: &Principal,
    document_id: &str,
    expires_in_days: Option<i64>,
) -> DomainResult<Value> {
    let token = random_token(24);
    let hash = sha256_hex(&token);
    let prefix = token.chars().take(8).collect::<String>();
    let id = new_id();
    let now = now_ms();
    let expires_at = expires_in_days.map(|d| now + d * 86_400_000);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "DocumentShareLink"
            ("id", "documentId", "tokenHash", "tokenPrefix", "scope", "expiresAt", "createdById", "createdAt")
        VALUES (?, ?, ?, ?, 'VIEW', ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(document_id)
    .bind(&hash)
    .bind(&prefix)
    .bind(expires_at)
    .bind(&principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "token": token,
        "prefix": prefix,
        "expiresAt": expires_at.map(ms_to_iso),
    }))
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
        WHERE "spaceId" = ? AND "archivedAt" IS NULL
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
