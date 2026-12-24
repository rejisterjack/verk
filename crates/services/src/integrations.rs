use serde_json::Value;
use tracing::warn;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, build_webhook_body, ms_to_iso, new_id,
    now_ms, random_token, sign_webhook_payload, validate_webhook_url,
};

use crate::events::DomainEventRecord;

pub async fn list_webhooks(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        Option<String>,
        String,
        String,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "url", "label", "events", "format", "disabledAt", "createdAt"
            FROM "Webhook"
            WHERE "teamId" = ?
            ORDER BY "createdAt" DESC
            "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, url, label, events, format, disabled, created)| {
            serde_json::json!({
                "id": id,
                "url": url,
                "label": label,
                "events": serde_json::from_str::<Value>(&events).unwrap_or_else(|_| serde_json::json!([])),
                "format": format,
                "enabled": disabled.is_none(),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_webhook(
    db: &Database,
    actor: &TeamActor,
    url: &str,
    label: Option<&str>,
    events: Vec<String>,
    format: Option<&str>,
    allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    validate_webhook_url(url, allow_private)?;
    let id = new_id();
    let secret = format!("whsec_{}", random_token(24));
    let fmt = if format == Some("linear") {
        "linear"
    } else {
        "verk"
    };
    let evs = if events.is_empty() {
        vec![
            "issue.created".to_string(),
            "issue.updated".to_string(),
            "issue.deleted".to_string(),
            "comment.created".to_string(),
        ]
    } else {
        events
    };
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Webhook"
            ("id", "teamId", "url", "label", "secret", "events", "format", "createdById", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(url)
    .bind(label)
    .bind(&secret)
    .bind(serde_json::to_string(&evs).unwrap_or_else(|_| "[]".to_string()))
    .bind(fmt)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "url": url,
        "label": label,
        "secret": secret,
        "events": evs,
        "format": fmt,
        "enabled": true,
    }))
}

pub async fn delete_webhook(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "Webhook" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(webhook_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

/// Dispatches matching outbound webhooks with HMAC-SHA256 signatures and records deliveries.
pub async fn dispatch_webhooks_for_event(
    db: &Database,
    event: &DomainEventRecord,
    allow_private: bool,
) -> DomainResult<()> {
    let hooks: Vec<(String, String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "url", "secret", "events", "format"
        FROM "Webhook"
        WHERE "teamId" = ? AND "disabledAt" IS NULL
        "#,
    )
    .bind(&event.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    for (wh_id, url, secret, events_json, format) in hooks {
        let subscribed: Vec<String> = serde_json::from_str(&events_json).unwrap_or_default();
        if !subscribed
            .iter()
            .any(|e| e == &event.event_type || e == "*")
        {
            continue;
        }
        if validate_webhook_url(&url, allow_private).is_err() {
            continue;
        }
        let now = now_ms();
        let (body, linear_type) = build_webhook_body(
            &format,
            &event.event_type,
            &event.team_id,
            &wh_id,
            event.payload.clone(),
            None,
            now,
        );
        let sig = sign_webhook_payload(&secret, &body);
        let mut req = client
            .post(&url)
            .header("Content-Type", "application/json")
            .header("X-Verk-Event", &event.event_type)
            .header("X-Verk-Signature", &sig)
            .header("Linear-Signature", sig.trim_start_matches("sha256="));
        if let Some(lt) = linear_type {
            req = req.header("Linear-Event", lt);
        }

        let (status_str, code, err_msg, delivered_at, next_attempt) =
            match req.body(body.clone()).send().await {
                Ok(resp) if resp.status().is_success() => (
                    "delivered",
                    Some(resp.status().as_u16() as i64),
                    None,
                    Some(now_ms()),
                    None,
                ),
                Ok(resp) => (
                    "pending",
                    Some(resp.status().as_u16() as i64),
                    Some(format!("HTTP {}", resp.status())),
                    None,
                    Some(now_ms() + 60_000),
                ),
                Err(e) => {
                    warn!(webhook_id = %wh_id, error = %e, "webhook delivery failed");
                    (
                        "pending",
                        None,
                        Some(e.to_string()),
                        None,
                        Some(now_ms() + 60_000),
                    )
                }
            };

        if let Ok(mut tx) = db.begin_write().await {
            let _ = sqlx::query(
                r#"
                INSERT INTO "WebhookDelivery"
                    ("id", "teamId", "webhookId", "event", "body", "status", "attempts",
                     "lastCode", "lastError", "nextAttemptAt", "deliveredAt", "createdAt")
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
                "#,
            )
            .bind(new_id())
            .bind(&event.team_id)
            .bind(&wh_id)
            .bind(&event.event_type)
            .bind(&body)
            .bind(status_str)
            .bind(code)
            .bind(&err_msg)
            .bind(next_attempt)
            .bind(delivered_at)
            .bind(now)
            .execute(tx.conn())
            .await;
            let _ = tx.commit().await;
        }
    }
    Ok(())
}

pub async fn retry_due_webhook_deliveries(
    db: &Database,
    allow_private: bool,
    team_id: Option<&str>,
) -> DomainResult<usize> {
    let now = now_ms();
    let due: Vec<(String, String, String, String, String, String, i64)> = if let Some(tid) = team_id
    {
        sqlx::query_as(
            r#"
            SELECT d."id", w."url", w."secret", d."event", d."body", w."format", d."attempts"
            FROM "WebhookDelivery" d
            JOIN "Webhook" w ON w."id" = d."webhookId"
            WHERE d."teamId" = ? AND d."status" = 'pending' AND d."nextAttemptAt" <= ? AND d."attempts" < 6
            LIMIT 50
            "#,
        )
        .bind(tid)
        .bind(now)
        .fetch_all(db.reader())
        .await
        .unwrap_or_default()
    } else {
        sqlx::query_as(
            r#"
            SELECT d."id", w."url", w."secret", d."event", d."body", w."format", d."attempts"
            FROM "WebhookDelivery" d
            JOIN "Webhook" w ON w."id" = d."webhookId"
            WHERE d."status" = 'pending' AND d."nextAttemptAt" <= ? AND d."attempts" < 6
            LIMIT 50
            "#,
        )
        .bind(now)
        .fetch_all(db.reader())
        .await
        .unwrap_or_default()
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut processed = 0usize;
    for (did, url, secret, event_name, body, _format, attempts) in due {
        if validate_webhook_url(&url, allow_private).is_err() {
            continue;
        }
        let sig = sign_webhook_payload(&secret, &body);
        let resp = client
            .post(&url)
            .header("Content-Type", "application/json")
            .header("X-Verk-Event", &event_name)
            .header("X-Verk-Signature", &sig)
            .body(body)
            .send()
            .await;

        let next_attempts = attempts + 1;
        let mut tx = db.begin_write().await?;
        match resp {
            Ok(r) if r.status().is_success() => {
                let _ = sqlx::query(
                    r#"UPDATE "WebhookDelivery" SET "status" = 'delivered', "attempts" = ?, "lastCode" = ?, "deliveredAt" = ?, "nextAttemptAt" = NULL WHERE "id" = ?"#,
                )
                .bind(next_attempts)
                .bind(r.status().as_u16() as i64)
                .bind(now_ms())
                .bind(&did)
                .execute(tx.conn())
                .await;
            }
            other => {
                let exhausted = next_attempts >= 6;
                let err_str = match other {
                    Ok(r) => format!("HTTP {}", r.status()),
                    Err(e) => e.to_string(),
                };
                let _ = sqlx::query(
                    r#"UPDATE "WebhookDelivery" SET "status" = ?, "attempts" = ?, "lastError" = ?, "nextAttemptAt" = ? WHERE "id" = ?"#,
                )
                .bind(if exhausted { "failed" } else { "pending" })
                .bind(next_attempts)
                .bind(&err_str)
                .bind((!exhausted).then_some(now_ms() + 120_000 * next_attempts))
                .bind(&did)
                .execute(tx.conn())
                .await;
            }
        }
        tx.commit().await?;
        processed += 1;
    }
    Ok(processed)
}

// --- SCIM Users ---

pub async fn scim_list_users(db: &Database) -> DomainResult<Value> {
    let rows: Vec<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"SELECT "id", "email", "name", "disabled" FROM "User" ORDER BY "createdAt" ASC LIMIT 200"#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let resources: Vec<Value> = rows
        .into_iter()
        .map(|(id, email, name, disabled)| {
            serde_json::json!({
                "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
                "id": id,
                "userName": email,
                "displayName": name.unwrap_or_else(|| email.clone()),
                "active": disabled == 0,
            })
        })
        .collect();

    Ok(serde_json::json!({
        "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        "totalResults": resources.len(),
        "startIndex": 1,
        "itemsPerPage": resources.len(),
        "Resources": resources,
    }))
}
