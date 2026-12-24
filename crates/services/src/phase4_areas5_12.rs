use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    parse_iso_to_ms,
};

use crate::auth::resolve_workspace_role;

// ============================================================================
// AREA 5: Planning Updates/Deletes, Release Notes & Phase Requirements
// ============================================================================

pub async fn update_project(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    patch: Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    db.with_write_tx(|conn| {
        let pid = project_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            if let Some(name) = patch.get("name").and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty()) {
                sqlx::query(r#"UPDATE "Project" SET "name" = ?, "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#)
                    .bind(name).bind(now).bind(&pid).bind(&tid).execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(summary) = patch.get("summary").and_then(|v| v.as_str()) {
                sqlx::query(r#"UPDATE "Project" SET "summary" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#)
                    .bind(summary).bind(now).bind(&pid).bind(&tid).execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(status) = patch.get("status").and_then(|v| v.as_str()) {
                sqlx::query(r#"UPDATE "Project" SET "status" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#)
                    .bind(status.to_uppercase()).bind(now).bind(&pid).bind(&tid).execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(target) = patch.get("targetDate").and_then(|v| v.as_str()).and_then(parse_iso_to_ms) {
                sqlx::query(r#"UPDATE "Project" SET "targetDate" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#)
                    .bind(target).bind(now).bind(&pid).bind(&tid).execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(json!({ "id": pid, "updatedAt": ms_to_iso(now) }))
        })
    })
    .await
}

pub async fn add_phase_requirement(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
    req_type: &str,
    label: &str,
    issue_id: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let rtype = req_type.to_uppercase();
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let pid = phase_id.to_string();
        let label = label.trim().to_string();
        let iid = issue_id.map(ToOwned::to_owned);
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO "PhaseRequirement" ("id","phaseId","type","issueId","label","createdAt")
                VALUES (?, ?, ?, ?, ?, ?)
                "#,
            )
            .bind(&id)
            .bind(&pid)
            .bind(&rtype)
            .bind(&iid)
            .bind(&label)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::validation(format!("Invalid phase requirement: {e}")))?;
            Ok(json!({ "id": id, "phaseId": pid, "type": rtype, "label": label }))
        })
    })
    .await
}

pub async fn satisfy_phase_requirement(
    db: &Database,
    actor: &TeamActor,
    requirement_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    db.with_write_tx(|conn| {
        let rid = requirement_id.to_string();
        Box::pin(async move {
            sqlx::query(r#"UPDATE "PhaseRequirement" SET "satisfiedAt" = ? WHERE "id" = ?"#)
                .bind(now)
                .bind(&rid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": rid, "satisfiedAt": ms_to_iso(now) }))
        })
    })
    .await
}

pub async fn create_release_note(
    db: &Database,
    actor: &TeamActor,
    pipeline_id: &str,
    title: &str,
    content: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let pid = pipeline_id.to_string();
        let title = title.trim().to_string();
        let content = content.to_string();
        let uid = actor.principal.user_id.clone();
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO "ReleaseNote"
                    ("id","title","content","pipelineId","authorId","createdAt","updatedAt")
                VALUES (?, ?, ?, ?, ?, ?, ?)
                "#,
            )
            .bind(&id)
            .bind(&title)
            .bind(&content)
            .bind(&pid)
            .bind(&uid)
            .bind(now)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "title": title, "content": content, "pipelineId": pid }))
        })
    })
    .await
}

// ============================================================================
// AREA 6: Document Comments, Grants & Archive
// ============================================================================

pub async fn list_document_comments(db: &Database, document_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT c."id", c."body", u."id", u."name", c."resolvedAt", c."createdAt"
        FROM "DocumentComment" c
        JOIN "User" u ON u."id" = c."authorId"
        WHERE c."documentId" = ?
        ORDER BY c."createdAt" ASC
        "#,
    )
    .bind(document_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, body, uid, uname, resolved, created)| {
            json!({
                "id": id, "body": body, "author": { "id": uid, "name": uname },
                "resolvedAt": resolved.map(ms_to_iso), "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn add_document_comment(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
    body: &str,
) -> DomainResult<Value> {
    let clean = body.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Comment body is required"));
    }
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let did = document_id.to_string();
        let uid = actor.principal.user_id.clone();
        let body = clean.to_string();
        Box::pin(async move {
            sqlx::query(
                r#"INSERT INTO "DocumentComment" ("id","documentId","authorId","body","createdAt") VALUES (?,?,?,?,?)"#,
            )
            .bind(&id).bind(&did).bind(&uid).bind(&body).bind(now)
            .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "documentId": did, "body": body, "createdAt": ms_to_iso(now) }))
        })
    })
    .await
}

pub async fn archive_document(
    db: &Database,
    actor: &TeamActor,
    document_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    db.with_write_tx(|conn| {
        let did = document_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            sqlx::query(
                r#"UPDATE "Document" SET "archivedAt" = ?, "lifecycle" = 'ARCHIVED', "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
            )
            .bind(now).bind(now).bind(&did).bind(&tid)
            .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(())
        })
    })
    .await
}

// ============================================================================
// AREA 7: Customer Contacts & Request Updates
// ============================================================================

pub async fn list_customer_contacts(db: &Database, customer_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"SELECT "id","name","email","title","createdAt" FROM "CustomerContact" WHERE "customerId" = ? ORDER BY "name" ASC"#,
    )
    .bind(customer_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, email, title, created)| {
            json!({ "id": id, "name": name, "email": email, "title": title, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_customer_contact(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    name: &str,
    email: &str,
    title: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let cid = customer_id.to_string();
        let name = name.trim().to_string();
        let email = email.trim().to_lowercase();
        let title = title.map(ToOwned::to_owned);
        Box::pin(async move {
            sqlx::query(
                r#"INSERT INTO "CustomerContact" ("id","customerId","name","email","title","createdAt","updatedAt") VALUES (?,?,?,?,?,?,?)"#,
            )
            .bind(&id).bind(&cid).bind(&name).bind(&email).bind(&title).bind(now).bind(now)
            .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "customerId": cid, "name": name, "email": email, "title": title }))
        })
    })
    .await
}

// ============================================================================
// AREA 8 & 11 & 12: Dashboard Widgets, Webhook Deliveries, Workspace Controls
// ============================================================================

pub async fn add_dashboard_widget(
    db: &Database,
    actor: &TeamActor,
    dashboard_id: &str,
    kind: &str,
    title: &str,
    body: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let did = dashboard_id.to_string();
        let kind = kind.to_string();
        let title = title.trim().to_string();
        let body = body.to_string();
        Box::pin(async move {
            sqlx::query(
                r#"INSERT INTO "DashboardWidget" ("id","dashboardId","kind","title","body","position") VALUES (?,?,?,?,?,0)"#,
            )
            .bind(&id).bind(&did).bind(&kind).bind(&title).bind(&body)
            .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "dashboardId": did, "kind": kind, "title": title }))
        })
    })
    .await
}

pub async fn list_webhook_deliveries(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        String,
        i64,
        Option<i64>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id","event","status","attempts","lastCode","lastError","createdAt"
        FROM "WebhookDelivery"
        WHERE "teamId" = ? AND "webhookId" = ?
        ORDER BY "createdAt" DESC
        LIMIT 50
        "#,
    )
    .bind(&actor.team_id)
    .bind(webhook_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, ev, status, attempts, code, err, created)| {
            json!({
                "id": id, "event": ev, "status": status, "attempts": attempts,
                "lastCode": code, "lastError": err, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn get_workspace_controls(
    db: &Database,
    user_id: &str,
    workspace_id: &str,
) -> DomainResult<Value> {
    let (ws_id, _) = resolve_workspace_role(db, user_id, workspace_id, Role::Admin).await?;
    let row: Option<(String, i64, String, i64)> = sqlx::query_as(
        r#"SELECT "pausedWorkers","outboundEffects","flags","revision" FROM "WorkspaceControl" WHERE "workspaceId" = ?"#,
    )
    .bind(&ws_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    match row {
        Some((paused, outbound, flags, rev)) => Ok(json!({
            "workspaceId": ws_id,
            "pausedWorkers": serde_json::from_str::<Value>(&paused).unwrap_or_else(|_| json!([])),
            "outboundEffects": outbound != 0,
            "flags": serde_json::from_str::<Value>(&flags).unwrap_or_else(|_| json!({})),
            "revision": rev,
        })),
        None => Ok(json!({
            "workspaceId": ws_id,
            "pausedWorkers": [],
            "outboundEffects": true,
            "flags": {},
            "revision": 0,
        })),
    }
}

pub async fn save_workspace_controls(
    db: &Database,
    user_id: &str,
    workspace_id: &str,
    paused_workers: Vec<String>,
    outbound_effects: bool,
    reason: Option<&str>,
) -> DomainResult<Value> {
    let (ws_id, _) = resolve_workspace_role(db, user_id, workspace_id, Role::Admin).await?;
    let now = now_ms();
    let paused_str = serde_json::to_string(&paused_workers).unwrap_or_else(|_| "[]".to_string());
    db.with_write_tx(|conn| {
        let ws_id = ws_id.clone();
        let uid = user_id.to_string();
        let reason = reason.map(ToOwned::to_owned);
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO "WorkspaceControl"
                    ("workspaceId","pausedWorkers","outboundEffects","reason","updatedById","revision","updatedAt","createdAt")
                VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                ON CONFLICT ("workspaceId") DO UPDATE SET
                    "pausedWorkers" = excluded."pausedWorkers",
                    "outboundEffects" = excluded."outboundEffects",
                    "reason" = excluded."reason",
                    "updatedById" = excluded."updatedById",
                    "revision" = "WorkspaceControl"."revision" + 1,
                    "updatedAt" = excluded."updatedAt"
                "#,
            )
            .bind(&ws_id)
            .bind(&paused_str)
            .bind(if outbound_effects { 1 } else { 0 })
            .bind(&reason)
            .bind(&uid)
            .bind(now)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(())
        })
    })
    .await?;

    get_workspace_controls(db, user_id, &ws_id).await
}
