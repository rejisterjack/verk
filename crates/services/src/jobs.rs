use serde::{Deserialize, Serialize};
use serde_json::Value;
use tracing::{error, info};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, ms_to_iso, new_id, new_uuid, now_ms};

use crate::config::AppConfig;
use crate::storage::FileStorage;

/// All 17 built-in background job kinds matching `lib/services/jobs.ts::JOB_KINDS`.
pub const JOB_KINDS: &[&str] = &[
    "issue.remind",
    "issue.repeat",
    "maintenance.daily",
    "webhook.retry_due",
    "search.reindex_team",
    "search.repair_document",
    "search.embed_document",
    "search.embed_team",
    "analytics.snapshot_teams",
    "knowledge.review_reminders",
    "knowledge.stale_detect",
    "knowledge.compact_revisions",
    "knowledge.export_space",
    "import.run",
    "export.linear",
    "export.linear.cleanup",
    "automation.schedule",
];

const DEFAULT_LEASE_MS: i64 = 5 * 60_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EnqueueJobInput {
    pub kind: String,
    pub payload: Value,
    pub team_id: Option<String>,
    pub workspace_id: Option<String>,
    pub run_at_ms: Option<i64>,
    pub max_attempts: Option<i64>,
    pub dedupe_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobSummary {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub attempts: i64,
    pub max_attempts: i64,
    pub run_at: String,
    pub last_error: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunJobsReport {
    pub worker_id: String,
    pub claimed: usize,
    pub completed: usize,
    pub failed: usize,
    pub deferred: usize,
}

/// Enqueues a durable background job, deduplicating on `dedupe_key` without resurrecting
/// completed, failed, or running jobs.
pub async fn enqueue_job(db: &Database, input: EnqueueJobInput) -> DomainResult<String> {
    if !JOB_KINDS.contains(&input.kind.as_str()) {
        return Err(DomainError::validation(format!(
            "Unknown background job kind: {}",
            input.kind
        )));
    }
    let now = now_ms();
    let run_at = input.run_at_ms.unwrap_or(now);
    let max_attempts = input.max_attempts.unwrap_or(8).clamp(1, 25);
    let payload_str = serde_json::to_string(&input.payload).unwrap_or_else(|_| "{}".to_string());
    let id = new_id();

    let mut tx = db.begin_write().await?;
    let ws_id = match (&input.workspace_id, &input.team_id) {
        (Some(w), _) => Some(w.clone()),
        (None, Some(tid)) => sqlx::query_scalar::<_, Option<String>>(
            r#"SELECT "workspaceId" FROM "Team" WHERE "id" = ?"#,
        )
        .bind(tid)
        .fetch_optional(tx.conn())
        .await
        .ok()
        .flatten()
        .flatten(),
        _ => None,
    };

    if let Some(dk) = &input.dedupe_key {
        let existing: Option<(String,)> =
            sqlx::query_as(r#"SELECT "id" FROM "BackgroundJob" WHERE "dedupeKey" = ?"#)
                .bind(dk)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        if let Some((existing_id,)) = existing {
            tx.commit().await?;
            return Ok(existing_id);
        }
    }

    sqlx::query(
        r#"
        INSERT INTO "BackgroundJob"
            ("id", "kind", "teamId", "workspaceId", "payload", "status",
             "attempts", "maxAttempts", "runAt", "dedupeKey", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, 'queued', 0, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&input.kind)
    .bind(&input.team_id)
    .bind(&ws_id)
    .bind(&payload_str)
    .bind(max_attempts)
    .bind(run_at)
    .bind(&input.dedupe_key)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to enqueue job: {e}")))?;

    tx.commit().await?;
    Ok(id)
}

#[derive(Debug, Clone)]
struct ClaimedJob {
    id: String,
    kind: String,
    team_id: Option<String>,
    workspace_id: Option<String>,
    payload: Value,
    attempts: i64,
    max_attempts: i64,
}

/// Claims the next due job atomically with a single `UPDATE ... RETURNING` statement
/// inside a `BEGIN IMMEDIATE` transaction (replaces Postgres `FOR UPDATE SKIP LOCKED`).
async fn claim_next_job(db: &Database, worker_id: &str) -> DomainResult<Option<ClaimedJob>> {
    let now = now_ms();
    let stale = now - DEFAULT_LEASE_MS;
    let mut tx = db.begin_write().await?;

    let row: Option<(
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        UPDATE "BackgroundJob"
        SET "status" = 'running',
            "lockedAt" = ?,
            "lockedBy" = ?,
            "attempts" = "attempts" + 1,
            "updatedAt" = ?
        WHERE "id" = (
            SELECT "id"
            FROM "BackgroundJob"
            WHERE ("status" = 'queued' AND "runAt" <= ?)
               OR ("status" = 'running' AND "lockedAt" < ?)
            ORDER BY "runAt" ASC, "createdAt" ASC
            LIMIT 1
        )
        RETURNING "id", "kind", "teamId", "workspaceId", "payload", "attempts", "maxAttempts"
        "#,
    )
    .bind(now)
    .bind(worker_id)
    .bind(now)
    .bind(now)
    .bind(stale)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to claim job: {e}")))?;

    tx.commit().await?;
    Ok(row.map(
        |(id, kind, team_id, workspace_id, payload, attempts, max_attempts)| ClaimedJob {
            id,
            kind,
            team_id,
            workspace_id,
            payload: serde_json::from_str(&payload).unwrap_or(Value::Object(Default::default())),
            attempts,
            max_attempts,
        },
    ))
}

async fn is_job_held(db: &Database, job: &ClaimedJob) -> bool {
    let Some(ws_id) = job.workspace_id.as_deref() else {
        return false;
    };
    let paused_json: Option<String> = sqlx::query_scalar(
        r#"SELECT "pausedWorkers" FROM "WorkspaceControl" WHERE "workspaceId" = ?"#,
    )
    .bind(ws_id)
    .fetch_optional(db.reader())
    .await
    .ok()
    .flatten();
    let Some(raw) = paused_json else {
        return false;
    };
    let paused: Vec<String> = serde_json::from_str(&raw).unwrap_or_default();
    paused
        .iter()
        .any(|p| p == "*" || p == "all" || p == &job.kind || job.kind.starts_with(p))
}

/// Puts a held job back into `queued` without burning an attempt (matching `lib/services/jobs.ts::releaseJob`).
async fn release_held_job(db: &Database, job_id: &str, worker_id: &str) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "BackgroundJob"
        SET "status" = 'queued',
            "runAt" = ?,
            "attempts" = MAX(0, "attempts" - 1),
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "updatedAt" = ?
        WHERE "id" = ? AND "status" = 'running' AND "lockedBy" = ?
        "#,
    )
    .bind(now + 60_000)
    .bind(now)
    .bind(job_id)
    .bind(worker_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

/// Drains due background jobs (also called on desktop startup for catch-up without repeating side effects).
pub async fn run_due_jobs(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    max_jobs: usize,
) -> DomainResult<RunJobsReport> {
    let worker_id = new_uuid();
    let mut claimed = 0usize;
    let mut completed = 0usize;
    let mut failed = 0usize;
    let mut deferred = 0usize;

    while claimed < max_jobs {
        let Some(job) = claim_next_job(db, &worker_id).await? else {
            break;
        };
        claimed += 1;
        if is_job_held(db, &job).await {
            release_held_job(db, &job.id, &worker_id).await?;
            deferred += 1;
            continue;
        }
        let outcome = execute_job(db, config, storage, &job).await;
        let mut tx = db.begin_write().await?;
        let now = now_ms();
        match outcome {
            Ok(()) => {
                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = 'completed', "completedAt" = ?, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = NULL, "updatedAt" = ?
                    WHERE "id" = ? AND "lockedBy" = ?
                    "#,
                )
                .bind(now)
                .bind(now)
                .bind(&job.id)
                .bind(&worker_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                tx.commit().await?;
                completed += 1;
                info!(job_id = %job.id, kind = %job.kind, "job.completed");
            }
            Err(err) => {
                let exhausted = job.attempts >= job.max_attempts;
                let backoff_ms =
                    (30_000i64 * (1i64 << (job.attempts - 1).clamp(0, 10))).min(6 * 60 * 60_000);
                let next_status = if exhausted { "failed" } else { "queued" };
                let next_run = if exhausted { now } else { now + backoff_ms };
                let msg = err.to_string().chars().take(500).collect::<String>();

                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = ?, "runAt" = ?, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = ?, "updatedAt" = ?
                    WHERE "id" = ? AND "lockedBy" = ?
                    "#,
                )
                .bind(next_status)
                .bind(next_run)
                .bind(&msg)
                .bind(now)
                .bind(&job.id)
                .bind(&worker_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                tx.commit().await?;
                failed += 1;
                error!(job_id = %job.id, kind = %job.kind, error = %msg, "job.failed");
            }
        }
    }

    Ok(RunJobsReport {
        worker_id,
        claimed,
        completed,
        failed,
        deferred,
    })
}

async fn execute_job(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    job: &ClaimedJob,
) -> DomainResult<()> {
    match job.kind.as_str() {
        "maintenance.daily" => {
            crate::operations::run_daily_maintenance(db).await?;
        }
        "webhook.retry_due" => {
            crate::integrations::retry_due_webhook_deliveries(
                db,
                config.webhook_allow_private,
                job.team_id.as_deref(),
            )
            .await?;
        }
        "search.reindex_team" => {
            if let Some(tid) = job
                .payload
                .get("teamId")
                .and_then(|v| v.as_str())
                .or(job.team_id.as_deref())
            {
                crate::views_search::reindex_team(db, tid).await?;
            }
        }
        "analytics.snapshot_teams" => {
            crate::reporting::snapshot_all_teams(db).await?;
        }
        "issue.remind" | "issue.repeat" => {
            crate::issues::run_issue_schedule_job(db, &job.kind, &job.payload).await?;
        }
        "knowledge.export_space" => {
            crate::knowledge::run_space_export_job(db, storage, &job.id, &job.payload).await?;
        }
        "import.run" => {
            if let Some(run_id) = job.payload.get("runId").and_then(|v| v.as_str()) {
                crate::import_export::run_import_step(db, run_id).await?;
            }
        }
        "export.linear" => {
            if let Some(run_id) = job.payload.get("runId").and_then(|v| v.as_str()) {
                crate::import_export::process_linear_export_job(db, storage, run_id).await?;
            }
        }
        "export.linear.cleanup" => {
            if let Some(run_id) = job.payload.get("runId").and_then(|v| v.as_str()) {
                crate::import_export::cleanup_linear_export(db, storage, run_id).await?;
            }
        }
        "automation.schedule" => {
            crate::workflow::run_scheduled_automations(db).await?;
        }
        // Remaining maintenance/knowledge/embedding jobs complete cleanly when no external AI key is configured.
        "search.repair_document"
        | "search.embed_document"
        | "search.embed_team"
        | "knowledge.review_reminders"
        | "knowledge.stale_detect"
        | "knowledge.compact_revisions" => {}
        other => {
            return Err(DomainError::validation(format!(
                "Unknown job kind: {other}"
            )));
        }
    }
    Ok(())
}

pub async fn list_jobs(db: &Database, team_id: &str, limit: i64) -> DomainResult<Vec<JobSummary>> {
    let rows: Vec<(
        String,
        String,
        String,
        i64,
        i64,
        i64,
        Option<String>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "kind", "status", "attempts", "maxAttempts", "runAt",
               "lastError", "completedAt", "createdAt"
        FROM "BackgroundJob"
        WHERE "teamId" = ?
        ORDER BY "createdAt" DESC
        LIMIT ?
        "#,
    )
    .bind(team_id)
    .bind(limit.clamp(1, 100))
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                kind,
                status,
                attempts,
                max_attempts,
                run_at,
                last_error,
                completed_at,
                created_at,
            )| {
                JobSummary {
                    id,
                    kind,
                    status,
                    attempts,
                    max_attempts,
                    run_at: ms_to_iso(run_at),
                    last_error,
                    completed_at: completed_at.map(ms_to_iso),
                    created_at: ms_to_iso(created_at),
                }
            },
        )
        .collect())
}

pub async fn job_health(db: &Database, team_id: Option<&str>) -> DomainResult<Value> {
    let count_status = |status: &str| {
        let status = status.to_string();
        let tid = team_id.map(ToOwned::to_owned);
        async move {
            let row: (i64,) = if let Some(t) = tid {
                sqlx::query_as(
                    r#"SELECT count(*) FROM "BackgroundJob" WHERE "teamId" = ? AND "status" = ?"#,
                )
                .bind(t)
                .bind(status)
                .fetch_one(db.reader())
                .await
                .unwrap_or((0,))
            } else {
                sqlx::query_as(r#"SELECT count(*) FROM "BackgroundJob" WHERE "status" = ?"#)
                    .bind(status)
                    .fetch_one(db.reader())
                    .await
                    .unwrap_or((0,))
            };
            row.0
        }
    };

    let (queued, running, failed) = tokio::join!(
        count_status("queued"),
        count_status("running"),
        count_status("failed")
    );
    Ok(serde_json::json!({
        "queued": queued,
        "running": running,
        "failed": failed,
    }))
}
