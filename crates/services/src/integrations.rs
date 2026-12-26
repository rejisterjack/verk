use std::net::{IpAddr, SocketAddr};
use std::time::Duration;

use serde_json::Value;
use tracing::warn;
use url::Url;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, build_webhook_body, ms_to_iso, new_id,
    now_ms, random_token, sign_webhook_payload, validate_webhook_url,
};

use crate::events::{DEFAULT_WEBHOOK_EVENTS, DomainEventRecord, validate_webhook_event_names};

struct ResolvedWebhookTarget {
    url: Url,
    host: String,
    addresses: Vec<SocketAddr>,
}

fn is_public_webhook_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            !(ip.is_private()
                || ip.is_loopback()
                || ip.is_link_local()
                || ip.is_broadcast()
                || ip.is_documentation()
                || ip.is_multicast()
                || ip.is_unspecified()
                || a == 0
                || a >= 240
                || (a == 100 && (64..=127).contains(&b))
                || (a == 192 && b == 0)
                || (a == 198 && (18..=19).contains(&b)))
        }
        IpAddr::V6(ip) => {
            if let Some(mapped) = ip.to_ipv4_mapped() {
                return is_public_webhook_ip(IpAddr::V4(mapped));
            }
            let first = ip.segments()[0];
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                || (first & 0xfe00) == 0xfc00
                || (first & 0xffc0) == 0xfe80
                || (ip.segments()[0] == 0x2001 && ip.segments()[1] == 0x0db8))
        }
    }
}

async fn resolve_webhook_target(
    raw: &str,
    allow_private: bool,
) -> DomainResult<ResolvedWebhookTarget> {
    let url = validate_webhook_url(raw, allow_private)?;
    let host = url
        .host_str()
        .ok_or_else(|| DomainError::validation("Webhook URL missing host"))?
        .trim_matches(['[', ']'])
        .to_string();
    let port = url
        .port_or_known_default()
        .ok_or_else(|| DomainError::validation("Webhook URL missing port"))?;
    let addresses: Vec<SocketAddr> = if let Ok(ip) = host.parse::<IpAddr>() {
        vec![SocketAddr::new(ip, port)]
    } else {
        tokio::net::lookup_host((host.as_str(), port))
            .await
            .map_err(|_| DomainError::validation("Webhook URL host could not be resolved"))?
            .collect()
    };
    if addresses.is_empty() {
        return Err(DomainError::validation(
            "Webhook URL host did not resolve to an address",
        ));
    }
    if !allow_private
        && addresses
            .iter()
            .any(|address| !is_public_webhook_ip(address.ip()))
    {
        return Err(DomainError::validation(
            "Webhook URL cannot resolve to private or reserved IP addresses",
        ));
    }
    Ok(ResolvedWebhookTarget {
        url,
        host,
        addresses,
    })
}

fn webhook_client(target: &ResolvedWebhookTarget) -> DomainResult<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy();
    if target.host.parse::<IpAddr>().is_err() {
        let pinned: Vec<SocketAddr> = target
            .addresses
            .iter()
            .map(|address| SocketAddr::new(address.ip(), 0))
            .collect();
        builder = builder.resolve_to_addrs(&target.host, &pinned);
    }
    builder
        .build()
        .map_err(|e| DomainError::Internal(e.to_string()))
}

pub async fn validate_webhook_url_resolved(raw: &str, allow_private: bool) -> DomainResult<()> {
    resolve_webhook_target(raw, allow_private).await.map(|_| ())
}

async fn webhook_json(db: &Database, team_id: &str, webhook_id: &str) -> DomainResult<Value> {
    let row: Option<(
        String,
        String,
        Option<String>,
        String,
        String,
        Option<i64>,
        i64,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "url", "label", "events", "format", "disabledAt", "createdAt", "updatedAt"
        FROM "Webhook" WHERE "teamId" = ? AND "id" = ?
        "#,
    )
    .bind(team_id)
    .bind(webhook_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, url, label, events, format, disabled_at, created_at, updated_at)) = row else {
        return Err(DomainError::not_found("Webhook not found"));
    };
    Ok(serde_json::json!({
        "id": id,
        "url": url,
        "label": label,
        "events": serde_json::from_str::<Value>(&events).unwrap_or_else(|_| serde_json::json!([])),
        "format": format,
        "enabled": disabled_at.is_none(),
        "createdAt": ms_to_iso(created_at),
        "updatedAt": updated_at.map(ms_to_iso),
    }))
}

pub async fn list_webhooks(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("webhooks:read")?;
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
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    resolve_webhook_target(url, allow_private).await?;
    let id = new_id();
    let secret = format!("whsec_{}", random_token(24));
    let fmt = if format == Some("linear") {
        "linear"
    } else {
        "verk"
    };
    let evs = if events.is_empty() {
        DEFAULT_WEBHOOK_EVENTS
            .iter()
            .map(|event| (*event).to_string())
            .collect()
    } else {
        events
    };
    validate_webhook_event_names(&evs)?;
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

#[allow(clippy::too_many_arguments)]
pub async fn update_webhook(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
    url: Option<&str>,
    label: Option<Option<&str>>,
    events: Option<Vec<String>>,
    format: Option<&str>,
    allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    if url.is_none() && label.is_none() && events.is_none() && format.is_none() {
        return Err(DomainError::validation("No webhook fields to update"));
    }
    if let Some(url) = url {
        resolve_webhook_target(url, allow_private).await?;
    }
    if let Some(events) = events.as_ref() {
        if events.is_empty() {
            return Err(DomainError::validation(
                "Webhook events cannot be empty when supplied",
            ));
        }
        validate_webhook_event_names(events)?;
    }
    if let Some(format) = format
        && format != "verk"
        && format != "linear"
    {
        return Err(DomainError::validation(
            "Webhook format must be verk or linear",
        ));
    }

    let current: Option<(String, Option<String>, String, String)> = sqlx::query_as(
        r#"SELECT "url", "label", "events", "format" FROM "Webhook" WHERE "teamId" = ? AND "id" = ?"#,
    )
    .bind(&actor.team_id)
    .bind(webhook_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((current_url, current_label, current_events, current_format)) = current else {
        return Err(DomainError::not_found("Webhook not found"));
    };
    let next_url = url.unwrap_or(&current_url);
    let next_label = label.unwrap_or(current_label.as_deref());
    let next_events = events
        .map(|value| serde_json::to_string(&value).unwrap_or_else(|_| "[]".to_string()))
        .unwrap_or(current_events);
    let next_format = format.unwrap_or(&current_format);
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "Webhook"
        SET "url" = ?, "label" = ?, "events" = ?, "format" = ?, "updatedAt" = ?
        WHERE "teamId" = ? AND "id" = ?
        "#,
    )
    .bind(next_url)
    .bind(next_label)
    .bind(next_events)
    .bind(next_format)
    .bind(now)
    .bind(&actor.team_id)
    .bind(webhook_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Webhook not found"));
    }
    tx.commit().await?;
    webhook_json(db, &actor.team_id, webhook_id).await
}

pub async fn set_webhook_enabled(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
    enabled: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "Webhook" SET "disabledAt" = ?, "updatedAt" = ?
        WHERE "teamId" = ? AND "id" = ?
        "#,
    )
    .bind((!enabled).then_some(now))
    .bind(now)
    .bind(&actor.team_id)
    .bind(webhook_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Webhook not found"));
    }
    tx.commit().await?;
    webhook_json(db, &actor.team_id, webhook_id).await
}

pub async fn rotate_webhook_secret(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    let secret = format!("whsec_{}", random_token(24));
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "Webhook" SET "secret" = ?, "updatedAt" = ? WHERE "teamId" = ? AND "id" = ?"#,
    )
    .bind(&secret)
    .bind(now)
    .bind(&actor.team_id)
    .bind(webhook_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Webhook not found"));
    }
    tx.commit().await?;
    Ok(serde_json::json!({ "id": webhook_id, "secret": secret }))
}

pub async fn delete_webhook(
    db: &Database,
    actor: &TeamActor,
    webhook_id: &str,
) -> DomainResult<()> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(r#"DELETE FROM "Webhook" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(webhook_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Webhook not found"));
    }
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

    for (wh_id, url, secret, events_json, format) in hooks {
        let subscribed: Vec<String> = serde_json::from_str(&events_json).unwrap_or_default();
        if !subscribed
            .iter()
            .any(|e| e == &event.event_type || e == "*")
        {
            continue;
        }
        let target = match resolve_webhook_target(&url, allow_private).await {
            Ok(target) => target,
            Err(error) => {
                warn!(webhook_id = %wh_id, error = %error, "webhook target validation failed");
                continue;
            }
        };
        let client = webhook_client(&target)?;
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
            .post(target.url.as_str())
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

    let mut processed = 0usize;
    for (did, url, secret, event_name, body, _format, attempts) in due {
        let target = match resolve_webhook_target(&url, allow_private).await {
            Ok(target) => target,
            Err(error) => {
                warn!(delivery_id = %did, error = %error, "webhook retry target validation failed");
                continue;
            }
        };
        let client = webhook_client(&target)?;
        let sig = sign_webhook_payload(&secret, &body);
        let resp = client
            .post(target.url.as_str())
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

pub async fn retry_webhook_delivery(
    db: &Database,
    actor: &TeamActor,
    delivery_id: &str,
    allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    let delivery: Option<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT d."webhookId", w."url", w."secret", d."event", d."body", d."attempts"
        FROM "WebhookDelivery" d
        JOIN "Webhook" w ON w."id" = d."webhookId" AND w."teamId" = d."teamId"
        WHERE d."id" = ? AND d."teamId" = ? AND d."status" != 'delivered'
        "#,
    )
    .bind(delivery_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((webhook_id, url, secret, event, body, attempts)) = delivery else {
        let exists: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "WebhookDelivery" WHERE "id" = ? AND "teamId" = ?)"#,
        )
        .bind(delivery_id)
        .bind(&actor.team_id)
        .fetch_one(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return Err(if exists {
            DomainError::conflict("Delivered webhook deliveries cannot be retried", None)
        } else {
            DomainError::not_found("Webhook delivery not found")
        });
    };

    let target = resolve_webhook_target(&url, allow_private).await?;
    let client = webhook_client(&target)?;
    let next_attempts = attempts + 1;
    let claimed_at = now_ms();
    let mut claim_tx = db.begin_write().await?;
    let claim = sqlx::query(
        r#"
        UPDATE "WebhookDelivery"
        SET "status" = 'processing', "attempts" = ?, "lastError" = NULL, "nextAttemptAt" = NULL
        WHERE "id" = ? AND "teamId" = ? AND "status" != 'delivered' AND "status" != 'processing'
        "#,
    )
    .bind(next_attempts)
    .bind(delivery_id)
    .bind(&actor.team_id)
    .execute(claim_tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if claim.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "Webhook delivery is already being retried",
            None,
        ));
    }
    claim_tx.commit().await?;

    let signature = sign_webhook_payload(&secret, &body);
    let response = client
        .post(target.url.as_str())
        .header("Content-Type", "application/json")
        .header("X-Verk-Event", &event)
        .header("X-Verk-Signature", &signature)
        .header("Linear-Signature", signature.trim_start_matches("sha256="))
        .body(body)
        .send()
        .await;

    let (status, last_code, last_error, delivered_at, next_attempt_at) = match response {
        Ok(response) if response.status().is_success() => (
            "delivered",
            Some(response.status().as_u16() as i64),
            None,
            Some(now_ms()),
            None,
        ),
        Ok(response) => (
            "pending",
            Some(response.status().as_u16() as i64),
            Some(format!("HTTP {}", response.status())),
            None,
            Some(now_ms() + 60_000),
        ),
        Err(error) => (
            "pending",
            None,
            Some(error.to_string()),
            None,
            Some(now_ms() + 60_000),
        ),
    };
    let mut finish_tx = db.begin_write().await?;
    let finish = sqlx::query(
        r#"
        UPDATE "WebhookDelivery"
        SET "status" = ?, "lastCode" = ?, "lastError" = ?, "deliveredAt" = ?, "nextAttemptAt" = ?
        WHERE "id" = ? AND "teamId" = ? AND "status" = 'processing' AND "attempts" = ?
        "#,
    )
    .bind(status)
    .bind(last_code)
    .bind(&last_error)
    .bind(delivered_at)
    .bind(next_attempt_at)
    .bind(delivery_id)
    .bind(&actor.team_id)
    .bind(next_attempts)
    .execute(finish_tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if finish.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "Webhook delivery changed while retrying",
            None,
        ));
    }
    finish_tx.commit().await?;

    Ok(serde_json::json!({
        "id": delivery_id,
        "webhookId": webhook_id,
        "event": event,
        "status": status,
        "attempts": next_attempts,
        "lastCode": last_code,
        "lastError": last_error,
        "deliveredAt": delivered_at.map(ms_to_iso),
        "retriedAt": ms_to_iso(claimed_at),
    }))
}

// --- SCIM Users ---

pub async fn scim_list_users(db: &Database, workspace_id: &str) -> DomainResult<Value> {
    crate::webhooks_inbound::scim_list_users_page(db, workspace_id, None, 1, 200).await
}
