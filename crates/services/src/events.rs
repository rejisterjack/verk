use std::future::Future;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgConnection;
use tracing::{error, info};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, new_id, now_ms};

tokio::task_local! {
    static EFFECTS_HELD: bool;
}

/// Event names currently produced or consumed by the Rust service layer.
/// This is a contract inventory, not a claim that every legacy event exists.
pub const DOMAIN_EVENT_TYPES: &[&str] = &[
    "attachment.created",
    "comment.created",
    "comment.deleted",
    "comment.updated",
    "cycle.activated",
    "cycle.advanced",
    "cycle.paused",
    "cycle.resumed",
    "document.archived",
    "document.created",
    "document.deleted",
    "document.updated",
    "issue.archived",
    "issue.created",
    "issue.deleted",
    "issue.labeled",
    "issue.restored",
    "issue.transferred_in",
    "issue.transferred_out",
    "issue.updated",
    "knowledge.review.overdue",
    "phase.transitioned",
    "phaseTemplate.instantiated",
    "project.created",
    "project.deleted",
    "project.updated",
    "projectUpdate.created",
    "release.deployment",
];

/// Event names that can currently be selected for outbound webhooks.
/// This is limited to events emitted by the current service layer.
pub const WEBHOOK_EVENT_TYPES: &[&str] = &[
    "attachment.created",
    "comment.created",
    "cycle.activated",
    "cycle.advanced",
    "cycle.paused",
    "cycle.resumed",
    "issue.archived",
    "issue.created",
    "issue.deleted",
    "issue.restored",
    "issue.transferred_in",
    "issue.transferred_out",
    "issue.updated",
    "knowledge.review.overdue",
    "phase.transitioned",
    "phaseTemplate.instantiated",
    "project.created",
    "projectUpdate.created",
    "release.deployment",
];

/// Subscription used when webhook creation omits an explicit event list.
pub const DEFAULT_WEBHOOK_EVENTS: &[&str] = &[
    "comment.created",
    "issue.created",
    "issue.deleted",
    "issue.updated",
];

pub fn is_supported_event(event_type: &str) -> bool {
    DOMAIN_EVENT_TYPES.binary_search(&event_type).is_ok()
}

pub fn is_supported_webhook_event(event_type: &str) -> bool {
    WEBHOOK_EVENT_TYPES.binary_search(&event_type).is_ok()
}

pub fn validate_webhook_event_names(events: &[String]) -> DomainResult<()> {
    let mut invalid: Vec<&str> = events
        .iter()
        .map(String::as_str)
        .filter(|event| *event != "*" && !is_supported_webhook_event(event))
        .collect();
    invalid.sort_unstable();
    invalid.dedup();

    if invalid.is_empty() {
        Ok(())
    } else {
        Err(DomainError::validation(format!(
            "Unsupported webhook event(s): {}",
            invalid.join(", ")
        )))
    }
}

/// Runs an async block with all outbound event effects held (webhooks, notifications, automations),
/// keeping only internal index/activity updates — matching `lib/services/event-handlers.ts::runWithoutEffects`.
pub async fn run_without_effects<F, T>(fut: F) -> T
where
    F: Future<Output = T>,
{
    EFFECTS_HELD.scope(true, fut).await
}

fn effects_held_by_caller() -> bool {
    EFFECTS_HELD.try_with(|v| *v).unwrap_or(false)
}

/// Recorded domain fact matching `lib/services/domain-events.ts`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DomainEventRecord {
    pub id: String,
    pub team_id: String,
    pub workspace_id: Option<String>,
    pub event_type: String,
    pub schema_version: i64,
    pub actor_id: Option<String>,
    pub resource_type: String,
    pub resource_id: Option<String>,
    pub payload: Value,
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandlerOutcome {
    pub handler: String,
    pub ok: bool,
    pub duration_ms: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DispatchResult {
    pub event_id: String,
    pub event_type: String,
    pub automations_ran: usize,
    pub handlers: Vec<HandlerOutcome>,
}

/// Records a `DomainEvent` inside an open `WriteTx` so the fact commits atomically
/// with the mutation that produced it.
#[allow(clippy::too_many_arguments)]
pub async fn record_domain_event_tx(
    conn: &mut PgConnection,
    team_id: &str,
    workspace_id: Option<&str>,
    event_type: &str,
    actor_id: Option<&str>,
    resource_type: &str,
    resource_id: Option<&str>,
    payload: Value,
) -> DomainResult<DomainEventRecord> {
    let id = new_id();
    let created_at = now_ms();
    let resolved_ws: Option<String> = match workspace_id {
        Some(w) => Some(w.to_string()),
        None => sqlx::query_scalar(r#"SELECT "workspaceId" FROM "Team" WHERE "id" = $1"#)
            .bind(team_id)
            .fetch_optional(&mut *conn)
            .await
            .ok()
            .flatten(),
    };

    let payload_str = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
    sqlx::query(
        r#"
        INSERT INTO "DomainEvent"
            ("id", "teamId", "workspaceId", "type", "schemaVersion", "actorId",
             "resourceType", "resourceId", "payload", "createdAt")
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9)
        "#,
    )
    .bind(&id)
    .bind(team_id)
    .bind(&resolved_ws)
    .bind(event_type)
    .bind(actor_id)
    .bind(resource_type)
    .bind(resource_id)
    .bind(&payload_str)
    .bind(created_at)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to record domain event: {e}")))?;

    Ok(DomainEventRecord {
        id,
        team_id: team_id.to_string(),
        workspace_id: resolved_ws,
        event_type: event_type.to_string(),
        schema_version: 1,
        actor_id: actor_id.map(ToOwned::to_owned),
        resource_type: resource_type.to_string(),
        resource_id: resource_id.map(ToOwned::to_owned),
        payload,
        created_at,
    })
}

/// Dispatches ordered, isolated event handlers after a transaction commits:
/// 1. `search-index` (updates full-text index)
/// 2. `webhooks` (enqueues/dispatches matching outbound webhooks)
/// 3. `notifications` (creates inbox notifications for subscribers/mentions)
/// 4. `automations` (runs LAST and synchronously, matching AGENTS.md invariant)
pub async fn dispatch_domain_event(
    db: &Database,
    webhook_allow_private: bool,
    event: &DomainEventRecord,
) -> DispatchResult {
    let mut outcomes = Vec::new();
    let mut automations_ran = 0usize;

    // 1. Search index sync
    let started = now_ms();
    let search_res = crate::views_search::handle_search_event(db, event).await;
    outcomes.push(record_outcome(db, event, "search-index", started, search_res).await);

    // Respect caller suppression (`run_without_effects`) and `WorkspaceControl` outbound switch
    let caller_held = effects_held_by_caller();
    let outbound_enabled = if let Some(ws_id) = event.workspace_id.as_deref() {
        let row: Option<(i64,)> = sqlx::query_as(
            r#"SELECT "outboundEffects" FROM "WorkspaceControl" WHERE "workspaceId" = $1"#,
        )
        .bind(ws_id)
        .fetch_optional(db.reader())
        .await
        .ok()
        .flatten();
        row.map(|(v,)| v != 0).unwrap_or(true)
    } else {
        true
    };

    if caller_held || !outbound_enabled {
        let reason = if caller_held {
            "suppressed:held-by-caller"
        } else {
            "suppressed:workspace-control"
        };
        for name in ["webhooks", "notifications", "automations"] {
            outcomes.push(HandlerOutcome {
                handler: name.to_string(),
                ok: true,
                duration_ms: 0,
                error: Some(reason.to_string()),
            });
        }
    } else {
        // 2. Outbound webhooks
        let started = now_ms();
        let wh_res =
            crate::integrations::dispatch_webhooks_for_event(db, event, webhook_allow_private)
                .await;
        outcomes.push(record_outcome(db, event, "webhooks", started, wh_res).await);

        // 3. Notifications
        let started = now_ms();
        let notif_res = crate::customers_inbox::handle_notification_event(db, event).await;
        outcomes.push(record_outcome(db, event, "notifications", started, notif_res).await);

        // 4. Automations (always last, synchronous)
        if event.payload["automated"] != true
            && matches!(
                event.event_type.as_str(),
                "issue.created" | "issue.updated" | "comment.created" | "issue.labeled"
            )
        {
            let started = now_ms();
            match crate::workflow::run_automations_for_event(db, event).await {
                Ok(ran) => {
                    automations_ran = ran;
                    outcomes.push(record_outcome(db, event, "automations", started, Ok(())).await);
                }
                Err(e) => {
                    outcomes.push(record_outcome(db, event, "automations", started, Err(e)).await);
                }
            }
        }
    }

    info!(
        event_id = %event.id,
        event_type = %event.event_type,
        automations_ran,
        "domain event dispatched"
    );

    DispatchResult {
        event_id: event.id.clone(),
        event_type: event.event_type.clone(),
        automations_ran,
        handlers: outcomes,
    }
}

async fn record_outcome(
    db: &Database,
    event: &DomainEventRecord,
    handler: &str,
    started_ms: i64,
    res: DomainResult<()>,
) -> HandlerOutcome {
    let duration_ms = (now_ms() - started_ms).max(0);
    let (ok, err_msg) = match res {
        Ok(()) => (true, None),
        Err(e) => {
            error!(
                event_id = %event.id,
                event_type = %event.event_type,
                handler,
                error = %e,
                "event.handler.failed"
            );
            (false, Some(e.to_string()))
        }
    };

    if !event.id.starts_with("unrecorded-")
        && let Ok(mut tx) = db.begin_write().await
    {
        let _ = sqlx::query(
                r#"
                INSERT INTO "EventHandlerRun"
                    ("id", "eventId", "teamId", "type", "handler", "ok", "durationMs", "error", "createdAt")
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                "#,
            )
            .bind(new_id())
            .bind(&event.id)
            .bind(&event.team_id)
            .bind(&event.event_type)
            .bind(handler)
            .bind(if ok { 1 } else { 0 })
            .bind(duration_ms)
            .bind(&err_msg)
            .bind(now_ms())
            .execute(tx.conn())
            .await;
        let _ = tx.commit().await;
    }

    HandlerOutcome {
        handler: handler.to_string(),
        ok,
        duration_ms,
        error: err_msg,
    }
}

pub async fn list_recent_events(
    db: &Database,
    team_id: &str,
    limit: i64,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "type", "actorId", "resourceType", "resourceId", "payload", "createdAt"
            FROM "DomainEvent"
            WHERE "teamId" = $1
            ORDER BY "createdAt" DESC
            LIMIT $2
            "#,
    )
    .bind(team_id)
    .bind(limit.clamp(1, 200))
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, event_type, actor_id, resource_type, resource_id, payload, created_at)| {
                serde_json::json!({
                    "id": id,
                    "type": event_type,
                    "actorId": actor_id,
                    "resourceType": resource_type,
                    "resourceId": resource_id,
                    "payload": serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null),
                    "createdAt": verk_domain::ms_to_iso(created_at),
                })
            },
        )
        .collect())
}
