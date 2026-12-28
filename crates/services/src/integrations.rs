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
        FROM "Webhook" WHERE "teamId" = $1 AND "id" = $2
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
            WHERE "teamId" = $1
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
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
        r#"SELECT "url", "label", "events", "format" FROM "Webhook" WHERE "teamId" = $1 AND "id" = $2"#,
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
        SET "url" = $1, "label" = $2, "events" = $3, "format" = $4, "updatedAt" = $5
        WHERE "teamId" = $6 AND "id" = $7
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
        UPDATE "Webhook" SET "disabledAt" = $1, "updatedAt" = $2
        WHERE "teamId" = $3 AND "id" = $4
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
        r#"UPDATE "Webhook" SET "secret" = $1, "updatedAt" = $2 WHERE "teamId" = $3 AND "id" = $4"#,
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
    let result = sqlx::query(r#"DELETE FROM "Webhook" WHERE "id" = $1 AND "teamId" = $2"#)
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
    let mut tx = db.begin_write().await?;
    let hooks:Vec<(String,String,String,String)>=sqlx::query_as(r#"SELECT id,events,format,"resourceTypes" FROM "Webhook" WHERE "teamId"=$1 AND "disabledAt" IS NULL ORDER BY id"#)
       .bind(&event.team_id).fetch_all(tx.conn()).await.map_err(delivery_sql)?;
    let mut queued = vec![];
    for (hook, events, format, resources) in hooks {
        let Ok(filters) = serde_json::from_str::<Vec<String>>(&events) else {
            continue;
        };
        let Ok(types) = serde_json::from_str::<Vec<String>>(&resources) else {
            continue;
        };
        if !filters.iter().any(|e| e == "*" || e == &event.event_type)
            || (!types.is_empty()
                && !types
                    .iter()
                    .any(|t| t == "*" || t.eq_ignore_ascii_case(&event.resource_type)))
        {
            continue;
        }
        let (body, linear) = build_webhook_body(
            &format,
            &event.event_type,
            &event.team_id,
            &hook,
            event.payload.clone(),
            event.payload.get("updatedFrom").cloned(),
            event.created_at,
        );
        let id = new_id();
        let now = now_ms();
        let result=sqlx::query(r#"INSERT INTO "WebhookDelivery"(id,"teamId","webhookId",event,body,"eventId","linearEvent","nextAttemptAt","createdAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT("webhookId","eventId") DO NOTHING"#)
            .bind(&id).bind(&event.team_id).bind(hook).bind(&event.event_type).bind(body).bind(&event.id).bind(linear).bind(now).bind(now)
            .execute(tx.conn()).await.map_err(delivery_sql)?;
        if result.rows_affected() == 1 {
            queued.push(id)
        }
    }
    tx.commit().await?;
    for id in queued {
        if deliver(db, &event.team_id, &id, allow_private, false)
            .await
            .is_err()
        {
            warn!(delivery_id=%id,"Webhook remains subject to outbox recovery");
        }
    }
    Ok(())
}
fn delivery_sql(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Unable to access webhook outbox".into())
}

pub async fn retry_due_webhook_deliveries(
    db: &Database,
    allow_private: bool,
    team: Option<&str>,
) -> DomainResult<usize> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"UPDATE "WebhookDelivery" SET status=CASE WHEN attempts>=6 THEN 'failed' ELSE 'pending' END,"lastError"='Interrupted attempt' WHERE status='processing' AND "nextAttemptAt"<=$1 AND ($2::text IS NULL OR "teamId"=$3)"#)
        .bind(now).bind(team).bind(team).execute(tx.conn()).await.map_err(delivery_sql)?;
    let rows:Vec<(String,String)>=sqlx::query_as(r#"SELECT d.id,d."teamId" FROM "WebhookDelivery" d JOIN "Webhook" w ON w.id=d."webhookId" AND w."teamId"=d."teamId" JOIN "Team" t ON t.id=w."teamId" LEFT JOIN "WorkspaceControl" c ON c."workspaceId"=t."workspaceId"
        WHERE d.status='pending' AND d."nextAttemptAt"<=$1 AND d.attempts<6 AND w."disabledAt" IS NULL AND COALESCE(c."outboundEffects",1)=1 AND ($2::text IS NULL OR d."teamId"=$3) ORDER BY d."nextAttemptAt",d.id LIMIT 50"#)
        .bind(now).bind(team).bind(team).fetch_all(tx.conn()).await.map_err(delivery_sql)?;
    tx.commit().await?;
    let mut count = 0;
    for (id, team) in rows {
        if deliver(db, &team, &id, allow_private, false).await.is_ok() {
            count += 1
        }
    }
    Ok(count)
}

pub async fn retry_webhook_delivery(
    db: &Database,
    actor: &TeamActor,
    delivery_id: &str,
    allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("webhooks:write")?;
    assert_role(actor.role, Role::Admin)?;
    deliver(db, &actor.team_id, delivery_id, allow_private, true).await
}

async fn deliver(
    db: &Database,
    team: &str,
    id: &str,
    allow_private: bool,
    manual: bool,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let now = now_ms();
    let row:Option<(String,String,String,String,String,Option<String>,i64)>=sqlx::query_as(r#"SELECT w.id,w.url,w.secret,d.event,d.body,d."linearEvent",d.attempts FROM "WebhookDelivery" d JOIN "Webhook" w ON w.id=d."webhookId" AND w."teamId"=d."teamId" JOIN "Team" t ON t.id=w."teamId" LEFT JOIN "WorkspaceControl" c ON c."workspaceId"=t."workspaceId"
        WHERE d.id=$1 AND d."teamId"=$2 AND w."disabledAt" IS NULL AND COALESCE(c."outboundEffects",1)=1 AND d.status IN ('pending','failed')
        AND ($3 OR (d.status='pending' AND d."nextAttemptAt"<=$4 AND d.attempts<6))
        AND EXISTS(SELECT 1 FROM jsonb_array_elements_text(w.events::jsonb) AS elements(value) WHERE value='*' OR value=d.event)"#)
        .bind(id).bind(team).bind(manual).bind(now).fetch_optional(tx.conn()).await.map_err(delivery_sql)?;
    let Some((hook, url, secret, event, body, linear, previous)) = row else {
        let exists: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "WebhookDelivery" WHERE id=$1 AND "teamId"=$2)"#,
        )
        .bind(id)
        .bind(team)
        .fetch_one(tx.conn())
        .await
        .map_err(delivery_sql)?;
        return Err(if exists {
            DomainError::conflict("Delivery unavailable or subscription inactive", None)
        } else {
            DomainError::not_found("Delivery unavailable")
        });
    };
    let attempts = previous + 1;
    sqlx::query(r#"UPDATE "WebhookDelivery" SET status='processing',attempts=$1,"nextAttemptAt"=$2 WHERE id=$3 AND "teamId"=$4"#)
        .bind(attempts).bind(now+60000).bind(id).bind(team).execute(tx.conn()).await.map_err(delivery_sql)?;
    tx.commit().await?;
    let target = resolve_webhook_target(&url, allow_private).await;
    let code = if let Ok(target) = target
        && let Ok(client) = webhook_client(&target)
    {
        let authorized:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "WebhookDelivery" d JOIN "Webhook" w ON w.id=d."webhookId" AND w."teamId"=d."teamId" JOIN "Team" t ON t.id=w."teamId" LEFT JOIN "WorkspaceControl" c ON c."workspaceId"=t."workspaceId" WHERE d.id=$1 AND d."teamId"=$2 AND d.status='processing' AND d.attempts=$3 AND w.url=$4 AND w.secret=$5 AND w."disabledAt" IS NULL AND COALESCE(c."outboundEffects",1)=1)"#)
          .bind(id).bind(team).bind(attempts).bind(&url).bind(&secret).fetch_one(db.reader()).await.map_err(delivery_sql)?;
        if !authorized {
            return Err(DomainError::conflict(
                "Subscription changed before delivery",
                None,
            ));
        }
        let sig = sign_webhook_payload(&secret, &body);
        let mut request = client
            .post(target.url.as_str())
            .header("Content-Type", "application/json")
            .header("X-Verk-Event", &event)
            .header("X-Verk-Delivery", id)
            .header("X-Verk-Signature", &sig)
            .header("Linear-Signature", sig.trim_start_matches("sha256="));
        if let Some(resource) = linear {
            request = request
                .header("Linear-Event", resource)
                .header("Linear-Delivery", id);
        }
        request
            .body(body)
            .send()
            .await
            .ok()
            .map(|r| i64::from(r.status().as_u16()))
    } else {
        None
    };
    let success = code.is_some_and(|n| (200..300).contains(&n));
    let status = if success {
        "delivered"
    } else if attempts >= 6 {
        "failed"
    } else {
        "pending"
    };
    let finished = now_ms();
    let next = (status == "pending").then(|| finished + 60000_i64 * (1_i64 << (attempts - 1)));
    let error = (!success).then(|| {
        code.map(|v| format!("HTTP {v}"))
            .unwrap_or_else(|| "Target unavailable or delivery blocked".into())
    });
    let mut tx = db.begin_write().await?;
    let updated=sqlx::query(r#"UPDATE "WebhookDelivery" SET status=$1,"lastCode"=$2,"lastError"=$3,"deliveredAt"=$4,"nextAttemptAt"=$5 WHERE id=$6 AND "teamId"=$7 AND status='processing' AND attempts=$8"#)
        .bind(status).bind(code).bind(&error).bind(success.then_some(finished)).bind(next).bind(id).bind(team).bind(attempts)
        .execute(tx.conn()).await.map_err(delivery_sql)?;
    if updated.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "Delivery changed during this attempt",
            None,
        ));
    }
    tx.commit().await?;
    Ok(
        serde_json::json!({"id":id,"webhookId":hook,"event":event,"status":status,"attempts":attempts,"lastCode":code,"lastError":error,"deliveredAt":success.then(||ms_to_iso(finished)),"retriedAt":ms_to_iso(now)}),
    )
}

// --- SCIM Users ---

pub async fn scim_list_users(db: &Database, workspace_id: &str) -> DomainResult<Value> {
    crate::webhooks_inbound::scim_list_users_page(db, workspace_id, None, 1, 200).await
}
