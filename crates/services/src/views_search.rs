use serde_json::Value;
use verk_db::{Database, remove_search_document_fts, sync_search_document_fts};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, can_see_issue, ms_to_iso, new_id,
    now_ms, parse_search_query, to_fts5_match,
};

use crate::events::DomainEventRecord;

// --- Saved Views ---

pub async fn list_views(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        String,
        String,
        i64,
        i64,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "filterJson", "layout", "pinned", "shared", "ownerId", "createdAt"
            FROM "SavedView"
            WHERE "teamId" = ? AND ("shared" = 1 OR "ownerId" = ?)
            ORDER BY "pinned" DESC, "name" ASC
            "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, filter_json, layout, pinned, shared, owner, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "filter": serde_json::from_str::<Value>(&filter_json).unwrap_or_else(|_| serde_json::json!({})),
                "filterJson": filter_json,
                "layout": layout,
                "pinned": pinned != 0,
                "shared": shared != 0,
                "ownerId": owner,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_view(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    filter: Value,
    layout: Option<&str>,
    pinned: bool,
    shared: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let layout_val = match layout.unwrap_or("LIST").to_uppercase().as_str() {
        "BOARD" => "BOARD",
        _ => "LIST",
    };
    let filter_str = serde_json::to_string(&filter).unwrap_or_else(|_| "{}".to_string());
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "SavedView"
            ("id", "teamId", "name", "filterJson", "layout", "pinned", "shared", "ownerId", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(&filter_str)
    .bind(layout_val)
    .bind(if pinned { 1 } else { 0 })
    .bind(if shared { 1 } else { 0 })
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name.trim(),
        "filter": filter,
        "layout": layout_val,
        "pinned": pinned,
        "shared": shared,
    }))
}

pub async fn delete_view(db: &Database, actor: &TeamActor, view_id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "SavedView" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(view_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

// --- Favorites ---

pub async fn list_favorites(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, f64)> = sqlx::query_as(
        r#"
        SELECT "id", "kind", "targetId", "folder", "position"
        FROM "Favorite"
        WHERE "teamId" = ? AND "userId" = ?
        ORDER BY "position" ASC, "createdAt" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, kind, target_id, folder, pos)| {
            serde_json::json!({
                "id": id,
                "kind": kind,
                "targetId": target_id,
                "folder": folder,
                "position": pos,
            })
        })
        .collect())
}

pub async fn toggle_favorite(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let existing: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Favorite" WHERE "teamId" = ? AND "userId" = ? AND "kind" = ? AND "targetId" = ?"#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(kind)
    .bind(target_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let favorited = if let Some((fid,)) = existing {
        sqlx::query(r#"DELETE FROM "Favorite" WHERE "id" = ?"#)
            .bind(&fid)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        false
    } else {
        sqlx::query(
            r#"
            INSERT INTO "Favorite" ("id", "userId", "teamId", "kind", "targetId", "position", "createdAt")
            VALUES (?, ?, ?, ?, ?, 0, ?)
            "#,
        )
        .bind(new_id())
        .bind(&actor.principal.user_id)
        .bind(&actor.team_id)
        .bind(kind)
        .bind(target_id)
        .bind(now_ms())
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        true
    };
    tx.commit().await?;
    Ok(serde_json::json!({ "favorited": favorited }))
}

// --- Full-Text Search (SQLite FTS5) ---

pub async fn search_team(
    db: &Database,
    actor: &TeamActor,
    raw_query: &str,
    limit: i64,
) -> DomainResult<Vec<Value>> {
    let parsed = parse_search_query(raw_query);
    let lim = limit.clamp(1, 100);

    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        Option<i64>,
        Option<String>,
        Option<String>,
        Option<String>,
        i64,
        String,
        String,
        Option<i64>,
    )> = if let Some(fts_expr) = to_fts5_match(&parsed) {
        sqlx::query_as(
            r#"
            SELECT d."id", d."kind", d."resourceId", d."issueId", d."issueNumber",
                   d."projectId", d."creatorId", d."assigneeId", d."isRestricted",
                   d."title", d."body", d."archivedAt"
            FROM "SearchDocumentFts" f
            JOIN "SearchDocument" d ON d."id" = f.doc_id
            WHERE f.team_id = ? AND "SearchDocumentFts" MATCH ?
            ORDER BY bm25("SearchDocumentFts", 0.0, 0.0, 0.0, 5.0, 1.0) ASC, d."updatedAt" DESC
            LIMIT ?
            "#,
        )
        .bind(&actor.team_id)
        .bind(&fts_expr)
        .bind(lim)
        .fetch_all(db.reader())
        .await
        .unwrap_or_default()
    } else {
        sqlx::query_as(
            r#"
            SELECT "id", "kind", "resourceId", "issueId", "issueNumber",
                   "projectId", "creatorId", "assigneeId", "isRestricted",
                   "title", "body", "archivedAt"
            FROM "SearchDocument"
            WHERE "teamId" = ?
            ORDER BY "updatedAt" DESC
            LIMIT ?
            "#,
        )
        .bind(&actor.team_id)
        .bind(lim)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
    };

    let mut out = Vec::new();
    for (
        id,
        kind,
        resource_id,
        issue_id,
        issue_number,
        project_id,
        creator_id,
        assignee_id,
        is_restricted,
        title,
        body,
        archived_at,
    ) in rows
    {
        if !parsed.kind.is_empty() && !parsed.kind.contains(&kind) {
            continue;
        }
        if let Some(want_arch) = parsed.is_archived
            && want_arch != archived_at.is_some()
        {
            continue;
        }
        let vis = if is_restricted != 0 {
            "RESTRICTED"
        } else {
            "TEAM"
        };
        if !can_see_issue(
            actor.role,
            &actor.principal.user_id,
            &actor.guest_project_ids,
            vis,
            project_id.as_deref(),
            creator_id.as_deref().unwrap_or(""),
            assignee_id.as_deref(),
        ) {
            continue;
        }
        out.push(serde_json::json!({
            "id": id,
            "kind": kind,
            "resourceId": resource_id,
            "issueId": issue_id,
            "issueNumber": issue_number,
            "identifier": issue_number.map(|n| format!("{}-{n}", actor.team_key)),
            "title": title,
            "snippet": body.chars().take(180).collect::<String>(),
            "archivedAt": archived_at.map(ms_to_iso),
        }));
    }

    Ok(out)
}

#[allow(clippy::too_many_arguments)]
pub async fn upsert_search_doc(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
    issue_id: Option<&str>,
    issue_number: Option<i64>,
    project_id: Option<&str>,
    creator_id: Option<&str>,
    assignee_id: Option<&str>,
    is_restricted: bool,
    title: &str,
    body: &str,
    archived_at: Option<i64>,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let existing: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "SearchDocument" WHERE "teamId" = ? AND "kind" = ? AND "resourceId" = ?"#,
    )
    .bind(team_id)
    .bind(kind)
    .bind(resource_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let doc_id = if let Some((eid,)) = existing {
        sqlx::query(
            r#"
            UPDATE "SearchDocument"
            SET "issueId" = ?, "issueNumber" = ?, "projectId" = ?, "creatorId" = ?,
                "assigneeId" = ?, "isRestricted" = ?, "title" = ?, "body" = ?,
                "archivedAt" = ?, "updatedAt" = ?
            WHERE "id" = ?
            "#,
        )
        .bind(issue_id)
        .bind(issue_number)
        .bind(project_id)
        .bind(creator_id)
        .bind(assignee_id)
        .bind(if is_restricted { 1 } else { 0 })
        .bind(title)
        .bind(body)
        .bind(archived_at)
        .bind(now)
        .bind(&eid)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        eid
    } else {
        let fresh = new_id();
        sqlx::query(
            r#"
            INSERT INTO "SearchDocument"
                ("id", "teamId", "kind", "resourceId", "issueId", "issueNumber", "projectId",
                 "creatorId", "assigneeId", "isRestricted", "title", "body", "archivedAt",
                 "createdAt", "updatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&fresh)
        .bind(team_id)
        .bind(kind)
        .bind(resource_id)
        .bind(issue_id)
        .bind(issue_number)
        .bind(project_id)
        .bind(creator_id)
        .bind(assignee_id)
        .bind(if is_restricted { 1 } else { 0 })
        .bind(title)
        .bind(body)
        .bind(archived_at)
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        fresh
    };

    // Trigger 6: sync FTS5 table inside the same write transaction
    sync_search_document_fts(tx.conn(), &doc_id, team_id, kind, title, body).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn remove_search_doc(
    db: &Database,
    team_id: &str,
    kind: &str,
    resource_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let ids: Vec<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "SearchDocument" WHERE "teamId" = ? AND "kind" = ? AND "resourceId" = ?"#,
    )
    .bind(team_id)
    .bind(kind)
    .bind(resource_id)
    .fetch_all(tx.conn())
    .await
    .unwrap_or_default();

    for (doc_id,) in ids {
        remove_search_document_fts(tx.conn(), &doc_id).await?;
        let _ = sqlx::query(r#"DELETE FROM "SearchDocument" WHERE "id" = ?"#)
            .bind(&doc_id)
            .execute(tx.conn())
            .await;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn handle_search_event(db: &Database, event: &DomainEventRecord) -> DomainResult<()> {
    let Some(res_id) = event.resource_id.as_deref() else {
        return Ok(());
    };
    match event.event_type.as_str() {
        "issue.created" | "issue.updated" | "issue.archived" | "issue.restored" => {
            let row: Option<(
                i64,
                String,
                String,
                String,
                Option<String>,
                String,
                Option<String>,
                Option<i64>,
            )> = sqlx::query_as(
                r#"
                SELECT "number", "title", "description", "visibility", "projectId",
                       "creatorId", "assigneeId", "archivedAt"
                FROM "Issue" WHERE "id" = ?
                "#,
            )
            .bind(res_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            if let Some((num, title, desc, vis, proj, creator, assignee, archived)) = row {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "issue",
                    res_id,
                    Some(res_id),
                    Some(num),
                    proj.as_deref(),
                    Some(&creator),
                    assignee.as_deref(),
                    vis == "RESTRICTED",
                    &title,
                    &desc,
                    archived,
                )
                .await?;
            }
        }
        "issue.deleted" => {
            remove_search_doc(db, &event.team_id, "issue", res_id).await?;
        }
        "comment.created" | "comment.updated" => {
            if let Some(issue_id) = event.payload.get("issueId").and_then(|v| v.as_str()) {
                let body = event
                    .payload
                    .get("body")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let title = event
                    .payload
                    .get("issueTitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Comment");
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "comment",
                    res_id,
                    Some(issue_id),
                    None,
                    None,
                    event.actor_id.as_deref(),
                    None,
                    false,
                    title,
                    body,
                    None,
                )
                .await?;
            }
        }
        "project.created" | "project.updated" => {
            let row: Option<(String, String)> =
                sqlx::query_as(r#"SELECT "name", "summary" FROM "Project" WHERE "id" = ?"#)
                    .bind(res_id)
                    .fetch_optional(db.reader())
                    .await
                    .ok()
                    .flatten();
            if let Some((name, summary)) = row {
                upsert_search_doc(
                    db,
                    &event.team_id,
                    "project",
                    res_id,
                    None,
                    None,
                    Some(res_id),
                    None,
                    None,
                    false,
                    &name,
                    &summary,
                    None,
                )
                .await?;
            }
        }
        "project.deleted" => {
            remove_search_doc(db, &event.team_id, "project", res_id).await?;
        }
        _ => {}
    }
    Ok(())
}

pub async fn reindex_team(db: &Database, team_id: &str) -> DomainResult<usize> {
    let issues: Vec<(
        String,
        i64,
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "number", "title", "description", "visibility", "projectId",
               "creatorId", "assigneeId", "archivedAt"
        FROM "Issue" WHERE "teamId" = ?
        "#,
    )
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let count = issues.len();
    for (id, num, title, desc, vis, proj, creator, assignee, archived) in issues {
        upsert_search_doc(
            db,
            team_id,
            "issue",
            &id,
            Some(&id),
            Some(num),
            proj.as_deref(),
            Some(&creator),
            assignee.as_deref(),
            vis == "RESTRICTED",
            &title,
            &desc,
            archived,
        )
        .await?;
    }
    Ok(count)
}
