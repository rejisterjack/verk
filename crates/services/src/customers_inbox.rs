use serde_json::Value;
use verk_db::{Database, ProgressTarget, compute_notification_thread, revoke_linked_progress};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::events::DomainEventRecord;

// --- Customers & Customer Requests ---

pub async fn list_customers(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, String, String, String, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "domain", "tier", "arr", "status", "createdAt"
        FROM "Customer"
        WHERE "teamId" = ? AND "archivedAt" IS NULL
        ORDER BY "arr" DESC, "name" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, domain, tier, arr, status, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "domain": domain,
                "tier": tier,
                "arr": arr,
                "status": status,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_customer(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    domain: Option<&str>,
    tier: Option<&str>,
    arr: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Customer name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let dom = domain.unwrap_or("").trim();
    let tr = tier.unwrap_or("").trim();
    let arr_val = arr.unwrap_or(0).max(0);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Customer"
            ("id", "teamId", "name", "domain", "tier", "arr", "status", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(clean)
    .bind(dom)
    .bind(tr)
    .bind(arr_val)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": clean,
        "domain": dom,
        "tier": tr,
        "arr": arr_val,
        "status": "active",
    }))
}

pub async fn archive_customer(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Customer" SET "archivedAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(now)
    .bind(now)
    .bind(customer_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    // Trigger 5: revoke shared customer progress links
    revoke_linked_progress(tx.conn(), ProgressTarget::Customer, customer_id).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn create_customer_request(
    db: &Database,
    actor: &TeamActor,
    customer_id: &str,
    body: &str,
    issue_id: Option<&str>,
    project_id: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "CustomerRequest"
            ("id", "customerId", "issueId", "projectId", "creatorId", "body", "priority", "status", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'NONE', 'OPEN', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(customer_id)
    .bind(issue_id)
    .bind(project_id)
    .bind(&actor.principal.user_id)
    .bind(body.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "customerId": customer_id,
        "issueId": issue_id,
        "projectId": project_id,
        "body": body.trim(),
        "status": "OPEN",
    }))
}

pub async fn share_customer_request_progress(
    db: &Database,
    actor: &TeamActor,
    request_id: &str,
    expires_in_days: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let token = random_token(24);
    let digest = sha256_hex(&token);
    let now = now_ms();
    let expires = expires_in_days.map(|d| now + d * 86_400_000);
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "CustomerRequest"
        SET "shareDigest" = ?, "shareExpiresAt" = ?, "revision" = "revision" + 1, "updatedAt" = ?
        WHERE "id" = ?
        "#,
    )
    .bind(&digest)
    .bind(expires)
    .bind(now)
    .bind(request_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "requestId": request_id,
        "token": token,
        "expiresAt": expires.map(ms_to_iso),
    }))
}

// --- Public Ask Links ---

pub async fn rotate_ask_link(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let token = random_token(20);
    let hash = sha256_hex(&token);
    let prefix = token.chars().take(8).collect::<String>();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "AskLink" ("teamId", "tokenHash", "prefix", "enabled", "heading", "createdAt", "rotatedAt")
        VALUES (?, ?, ?, 1, '', ?, ?)
        ON CONFLICT ("teamId") DO UPDATE SET
            "tokenHash" = excluded."tokenHash",
            "prefix" = excluded."prefix",
            "rotatedAt" = excluded."rotatedAt"
        "#,
    )
    .bind(&actor.team_id)
    .bind(&hash)
    .bind(&prefix)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({ "token": token, "prefix": prefix, "enabled": true }))
}

// --- Inbox Notifications (Trigger 4: threadKey + surfacedAt) ---

pub async fn create_notification(
    db: &Database,
    user_id: &str,
    team_id: &str,
    issue_id: Option<&str>,
    notif_type: &str,
    title: &str,
    body: &str,
) -> DomainResult<String> {
    let id = new_id();
    let now = now_ms();
    let (thread_key, surfaced_at) =
        compute_notification_thread(&id, issue_id, now, None, None, None);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Notification"
            ("id", "userId", "teamId", "issueId", "type", "title", "body",
             "threadKey", "surfacedAt", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(user_id)
    .bind(team_id)
    .bind(issue_id)
    .bind(notif_type)
    .bind(title)
    .bind(body)
    .bind(&thread_key)
    .bind(surfaced_at)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(id)
}

pub async fn list_inbox(
    db: &Database,
    actor: &TeamActor,
    include_archived: bool,
) -> DomainResult<Vec<Value>> {
    let sql = if include_archived {
        r#"
        SELECT "id", "issueId", "type", "title", "body", "threadKey",
               "readAt", "snoozedUntil", "archivedAt", "surfacedAt", "createdAt"
        FROM "Notification"
        WHERE "userId" = ? AND "teamId" = ?
        ORDER BY "surfacedAt" DESC
        LIMIT 100
        "#
    } else {
        r#"
        SELECT "id", "issueId", "type", "title", "body", "threadKey",
               "readAt", "snoozedUntil", "archivedAt", "surfacedAt", "createdAt"
        FROM "Notification"
        WHERE "userId" = ? AND "teamId" = ? AND "archivedAt" IS NULL
        ORDER BY "surfacedAt" DESC
        LIMIT 100
        "#
    };

    let rows: Vec<(
        String,
        Option<String>,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(sql)
        .bind(&actor.principal.user_id)
        .bind(&actor.team_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                issue_id,
                ntype,
                title,
                body,
                thread_key,
                read_at,
                snoozed,
                archived,
                surfaced,
                created,
            )| {
                serde_json::json!({
                    "id": id,
                    "issueId": issue_id,
                    "type": ntype,
                    "title": title,
                    "body": body,
                    "threadKey": thread_key,
                    "readAt": read_at.map(ms_to_iso),
                    "snoozedUntil": snoozed.map(ms_to_iso),
                    "archivedAt": archived.map(ms_to_iso),
                    "surfacedAt": ms_to_iso(surfaced),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn mark_notification(
    db: &Database,
    actor: &TeamActor,
    notification_id: &str,
    read: Option<bool>,
    archive: Option<bool>,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(is_read) = read {
        let val = is_read.then_some(now);
        sqlx::query(
            r#"UPDATE "Notification" SET "readAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "userId" = ?"#,
        )
        .bind(val)
        .bind(now)
        .bind(notification_id)
        .bind(&actor.principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(is_arch) = archive {
        let val = is_arch.then_some(now);
        sqlx::query(
            r#"UPDATE "Notification" SET "archivedAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "userId" = ?"#,
        )
        .bind(val)
        .bind(now)
        .bind(notification_id)
        .bind(&actor.principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn handle_notification_event(
    db: &Database,
    event: &DomainEventRecord,
) -> DomainResult<()> {
    match event.event_type.as_str() {
        "issue.created" | "issue.updated" => {
            if let Some(assignee) = event.payload.get("assigneeId").and_then(|v| v.as_str())
                && event.actor_id.as_deref() != Some(assignee)
            {
                let title = event
                    .payload
                    .get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Issue");
                create_notification(
                    db,
                    assignee,
                    &event.team_id,
                    event.resource_id.as_deref(),
                    "ASSIGNED",
                    &format!("Assigned: {title}"),
                    "",
                )
                .await?;
            }
        }
        "comment.created" => {
            if let Some(issue_id) = event.payload.get("issueId").and_then(|v| v.as_str()) {
                let subs: Vec<(String,)> = sqlx::query_as(
                    r#"SELECT "userId" FROM "IssueSubscription" WHERE "issueId" = ?"#,
                )
                .bind(issue_id)
                .fetch_all(db.reader())
                .await
                .unwrap_or_default();
                let title = event
                    .payload
                    .get("issueTitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Issue");
                let body = event
                    .payload
                    .get("body")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                for (uid,) in subs {
                    if event.actor_id.as_deref() == Some(uid.as_str()) {
                        continue;
                    }
                    let _ = create_notification(
                        db,
                        &uid,
                        &event.team_id,
                        Some(issue_id),
                        "COMMENTED",
                        &format!("New comment on {title}"),
                        &body.chars().take(200).collect::<String>(),
                    )
                    .await;
                }
            }
        }
        _ => {}
    }
    Ok(())
}
