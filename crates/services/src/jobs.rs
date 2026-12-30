use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tracing::{error, info};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, ms_to_iso, new_id, new_uuid, now_ms};

use crate::config::{AppConfig, EmbeddingProviderKind};
use crate::storage::FileStorage;

/// All 17 built-in background job kinds matching `lib/services/jobs.ts::JOB_KINDS`.
pub const JOB_KINDS: &[&str] = &[
    "issue.remind",
    "issue.repeat",
    "maintenance.daily",
    "dashboard.digest",
    "triage.tick",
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
const DEFAULT_EMBED_BATCH_SIZE: usize = 100;
const DEFAULT_REVISION_RETENTION_DAYS: i64 = 7;

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SearchRepairPayload {
    pub team_id: String,
    pub kind: String,
    pub resource_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EmbedDocumentPayload {
    pub team_id: String,
    pub document_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EmbedTeamPayload {
    pub team_id: String,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub batch_size: Option<usize>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewRemindersPayload {
    pub team_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StaleDetectPayload {
    pub team_id: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CompactRevisionsPayload {
    pub team_id: String,
    #[serde(default)]
    pub retention_days: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TypedJobPayload {
    SearchRepair(SearchRepairPayload),
    EmbedDocument(EmbedDocumentPayload),
    EmbedTeam(EmbedTeamPayload),
    ReviewReminders(ReviewRemindersPayload),
    StaleDetect(StaleDetectPayload),
    CompactRevisions(CompactRevisionsPayload),
}

pub fn decode_job_payload(kind: &str, payload: &Value) -> DomainResult<Option<TypedJobPayload>> {
    fn decode<T: for<'de> Deserialize<'de>>(kind: &str, payload: &Value) -> DomainResult<T> {
        serde_json::from_value(payload.clone())
            .map_err(|e| DomainError::validation(format!("Invalid {kind} payload: {e}")))
    }
    let decoded = match kind {
        "search.repair_document" => TypedJobPayload::SearchRepair(decode(kind, payload)?),
        "search.embed_document" => TypedJobPayload::EmbedDocument(decode(kind, payload)?),
        "search.embed_team" => TypedJobPayload::EmbedTeam(decode(kind, payload)?),
        "knowledge.review_reminders" => TypedJobPayload::ReviewReminders(decode(kind, payload)?),
        "knowledge.stale_detect" => TypedJobPayload::StaleDetect(decode(kind, payload)?),
        "knowledge.compact_revisions" => TypedJobPayload::CompactRevisions(decode(kind, payload)?),
        _ => return Ok(None),
    };
    let team_id = match &decoded {
        TypedJobPayload::SearchRepair(v) => &v.team_id,
        TypedJobPayload::EmbedDocument(v) => &v.team_id,
        TypedJobPayload::EmbedTeam(v) => &v.team_id,
        TypedJobPayload::ReviewReminders(v) => &v.team_id,
        TypedJobPayload::StaleDetect(v) => &v.team_id,
        TypedJobPayload::CompactRevisions(v) => &v.team_id,
    };
    if team_id.trim().is_empty() {
        return Err(DomainError::validation(format!(
            "Invalid {kind} payload: teamId is required"
        )));
    }
    Ok(Some(decoded))
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum JobExecutionOutcome {
    Completed {
        details: Value,
    },
    Skipped {
        reason: String,
        details: Value,
    },
    Deferred {
        reason: String,
        run_at_ms: i64,
        details: Value,
    },
}

#[derive(Debug)]
struct JobRunError {
    error: DomainError,
    retryable: bool,
}

impl JobRunError {
    fn terminal(error: DomainError) -> Self {
        Self {
            error,
            retryable: false,
        }
    }
}

impl From<DomainError> for JobRunError {
    fn from(error: DomainError) -> Self {
        Self {
            error,
            retryable: true,
        }
    }
}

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
    pub skipped: usize,
    pub retried: usize,
    pub failed: usize,
    pub deferred: usize,
}

/// Enqueues a durable background job, deduplicating on `dedupe_key` without resurrecting
/// completed, failed, or running jobs.
pub async fn enqueue_job(db: &Database, input: EnqueueJobInput) -> DomainResult<String> {
    let mut tx = db.begin_write().await?;
    let id = enqueue_job_tx(&mut tx, input).await?;
    tx.commit().await?;
    Ok(id)
}

pub(crate) async fn enqueue_job_tx(
    tx: &mut verk_db::WriteTx,
    input: EnqueueJobInput,
) -> DomainResult<String> {
    if !JOB_KINDS.contains(&input.kind.as_str()) {
        return Err(DomainError::validation(format!(
            "Unknown background job kind: {}",
            input.kind
        )));
    }
    decode_job_payload(&input.kind, &input.payload)?;
    let now = now_ms();
    let run_at = input.run_at_ms.unwrap_or(now);
    let max_attempts = input.max_attempts.unwrap_or(8).clamp(1, 25);
    let payload_str = serde_json::to_string(&input.payload).unwrap_or_else(|_| "{}".to_string());
    let id = new_id();

    let ws_id = match (&input.workspace_id, &input.team_id) {
        (Some(w), _) => Some(w.clone()),
        (None, Some(tid)) => sqlx::query_scalar::<_, Option<String>>(
            r#"SELECT "workspaceId" FROM "Team" WHERE "id" = $1"#,
        )
        .bind(tid)
        .fetch_optional(tx.conn())
        .await
        .ok()
        .flatten()
        .flatten(),
        _ => None,
    };

    let inserted = sqlx::query(
        r#"
        INSERT INTO "BackgroundJob"
            ("id", "kind", "teamId", "workspaceId", "payload", "status",
             "attempts", "maxAttempts", "runAt", "dedupeKey", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 'queued', 0, $6, COALESCE($7, (extract(epoch FROM clock_timestamp())*1000)::bigint), $8, $9, $10)
        ON CONFLICT ("dedupeKey") DO NOTHING
        "#,
    )
    .bind(&id)
    .bind(&input.kind)
    .bind(&input.team_id)
    .bind(&ws_id)
    .bind(&payload_str)
    .bind(max_attempts)
    .bind((run_at > now).then_some(run_at))
    .bind(&input.dedupe_key)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to enqueue job: {e}")))?;

    if inserted.rows_affected() == 0 {
        return sqlx::query_scalar(r#"SELECT id FROM "BackgroundJob" WHERE "dedupeKey"=$1"#)
            .bind(&input.dedupe_key)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()));
    }
    if run_at <= now {
        tx.notify_jobs_on_commit();
    }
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

/// Concurrent devices skip rows already claimed by another worker.
async fn claim_next_job(db: &Database, worker_id: &str) -> DomainResult<Option<ClaimedJob>> {
    let now: i64 = sqlx::query_scalar("SELECT (extract(epoch FROM now())*1000)::bigint")
        .fetch_one(db.reader())
        .await
        .map_err(|_| DomainError::Unavailable("Cannot read database time".into()))?;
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
            "lockedAt" = $1,
            "lockedBy" = $2,
            "attempts" = "attempts" + 1,
            "updatedAt" = $3
        WHERE "id" = (
            SELECT "id"
            FROM "BackgroundJob"
            WHERE ("status" IN ('queued', 'deferred') AND "runAt" <= $4)
               OR ("status" = 'running' AND "lockedAt" < $5)
            ORDER BY "runAt" ASC, "createdAt" ASC
            LIMIT 1 FOR UPDATE SKIP LOCKED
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
        r#"SELECT "pausedWorkers" FROM "WorkspaceControl" WHERE "workspaceId" = $1"#,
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
            "runAt" = $1,
            "attempts" = GREATEST(0, "attempts" - 1),
            "lockedAt" = NULL,
            "lockedBy" = NULL,
            "updatedAt" = $2
        WHERE "id" = $3 AND "status" = 'running' AND "lockedBy" = $4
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
    let mut skipped = 0usize;
    let mut retried = 0usize;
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
            Ok(JobExecutionOutcome::Completed { .. }) => {
                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = 'completed', "completedAt" = $1, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = NULL, "updatedAt" = $2
                    WHERE "id" = $3 AND "lockedBy" = $4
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
            Ok(JobExecutionOutcome::Skipped { reason, .. }) => {
                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = 'skipped', "completedAt" = $1, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = NULL, "updatedAt" = $2
                    WHERE "id" = $3 AND "lockedBy" = $4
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
                skipped += 1;
                info!(job_id = %job.id, kind = %job.kind, reason, "job.skipped");
            }
            Ok(JobExecutionOutcome::Deferred {
                reason, run_at_ms, ..
            }) => {
                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = 'deferred', "runAt" = $1, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = NULL, "updatedAt" = $2
                    WHERE "id" = $3 AND "lockedBy" = $4
                    "#,
                )
                .bind(run_at_ms.max(now + 1))
                .bind(now)
                .bind(&job.id)
                .bind(&worker_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                tx.commit().await?;
                deferred += 1;
                info!(job_id = %job.id, kind = %job.kind, reason, "job.deferred");
            }
            Err(err) => {
                let exhausted = !err.retryable || job.attempts >= job.max_attempts;
                let backoff_ms =
                    (30_000i64 * (1i64 << (job.attempts - 1).clamp(0, 10))).min(6 * 60 * 60_000);
                let next_status = if exhausted { "failed" } else { "queued" };
                let next_run = if exhausted { now } else { now + backoff_ms };
                // Provider errors can contain credential-bearing URLs or message bodies.
                let msg = err.error.code();

                sqlx::query(
                    r#"
                    UPDATE "BackgroundJob"
                    SET "status" = $1, "runAt" = $2, "lockedAt" = NULL,
                        "lockedBy" = NULL, "lastError" = $3, "updatedAt" = $4
                    WHERE "id" = $5 AND "lockedBy" = $6
                    "#,
                )
                .bind(next_status)
                .bind(next_run)
                .bind(msg)
                .bind(now)
                .bind(&job.id)
                .bind(&worker_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                tx.commit().await?;
                if exhausted {
                    failed += 1;
                    error!(job_id = %job.id, kind = %job.kind, error = %msg, "job.failed");
                } else {
                    retried += 1;
                    error!(job_id = %job.id, kind = %job.kind, error = %msg, "job.retried");
                }
            }
        }
    }

    Ok(RunJobsReport {
        worker_id,
        claimed,
        completed,
        skipped,
        retried,
        failed,
        deferred,
    })
}

async fn execute_job(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    job: &ClaimedJob,
) -> Result<JobExecutionOutcome, JobRunError> {
    let completed = |details| JobExecutionOutcome::Completed { details };
    match job.kind.as_str() {
        "maintenance.daily" => {
            crate::operations::run_daily_maintenance(db).await?;
        }
        "dashboard.digest" => crate::dashboards::deliver(db).await?,
        "triage.tick" => {
            crate::triage::tick(db).await?;
            let _ = crate::isolated_runs::expire_stale_runs(db).await;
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
            let tid = job
                .payload
                .get("teamId")
                .and_then(|v| v.as_str())
                .or(job.team_id.as_deref())
                .ok_or_else(|| JobRunError::terminal(DomainError::validation("teamId missing")))?;
            let count = crate::views_search::reindex_team(db, tid).await?;
            return Ok(completed(json!({ "reindexed": count })));
        }
        "analytics.snapshot_teams" => {
            crate::reporting::snapshot_all_teams(db).await?;
        }
        "issue.remind" | "issue.repeat" => {
            let team_id = job
                .team_id
                .as_deref()
                .ok_or_else(|| DomainError::validation("Missing schedule team"))?;
            crate::schedules::execute(
                db,
                team_id,
                &job.kind,
                &job.payload,
                config.webhook_allow_private,
            )
            .await?;
        }
        "knowledge.export_space" => {
            let key =
                crate::knowledge::run_space_export_job(db, storage, &job.id, &job.payload).await?;
            return Ok(completed(json!({ "artifactKey": key })));
        }
        "import.run" => {
            let run_id = required_string(&job.payload, "runId", &job.kind)?;
            crate::import_export::run_import_step(db, run_id, storage).await?;
        }
        "export.linear" => {
            let run_id = required_string(&job.payload, "runId", &job.kind)?;
            crate::import_export::process_linear_export_job(db, storage, run_id).await?;
        }
        "export.linear.cleanup" => {
            let run_id = required_string(&job.payload, "runId", &job.kind)?;
            crate::import_export::cleanup_linear_export(db, storage, run_id).await?;
        }
        "automation.schedule" => {
            let team_id = required_string(&job.payload, "teamId", &job.kind)?;
            validate_job_team(job, team_id)?;
            crate::workflow::run_scheduled_automations(db, team_id).await?;
        }
        "search.repair_document" => {
            let TypedJobPayload::SearchRepair(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            let result = crate::views_search::repair_search_document(
                db,
                &payload.team_id,
                &payload.kind,
                &payload.resource_id,
            )
            .await?;
            return Ok(completed(json!({ "result": result })));
        }
        "search.embed_document" => {
            let TypedJobPayload::EmbedDocument(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            if config.embedding.provider == EmbeddingProviderKind::Disabled {
                return Ok(JobExecutionOutcome::Skipped {
                    reason: "embedding-provider-disabled".into(),
                    details: json!({ "documentId": payload.document_id }),
                });
            }
            let result = crate::embeddings::embed_document(
                db,
                &config.embedding,
                &payload.team_id,
                &payload.document_id,
            )
            .await?;
            if result == crate::embeddings::EmbedDocumentResult::SourceChanged {
                return Ok(JobExecutionOutcome::Deferred {
                    reason: "embedding-source-changed".into(),
                    run_at_ms: now_ms() + 1_000,
                    details: json!({ "documentId": payload.document_id }),
                });
            }
            return Ok(completed(json!({ "result": result })));
        }
        "search.embed_team" => {
            let TypedJobPayload::EmbedTeam(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            if config.embedding.provider == EmbeddingProviderKind::Disabled {
                return Ok(JobExecutionOutcome::Skipped {
                    reason: "embedding-provider-disabled".into(),
                    details: json!({ "teamId": payload.team_id }),
                });
            }
            let details = fan_out_team_embeddings(db, config, &payload).await?;
            return Ok(completed(details));
        }
        "knowledge.review_reminders" => {
            let TypedJobPayload::ReviewReminders(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            let result =
                crate::knowledge_extra::send_review_reminders(db, &payload.team_id, now_ms())
                    .await?;
            return Ok(completed(serde_json::to_value(result).unwrap_or_default()));
        }
        "knowledge.stale_detect" => {
            let TypedJobPayload::StaleDetect(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            let result = crate::knowledge::detect_stale_documents(
                db,
                &payload.team_id,
                now_ms(),
                config.webhook_allow_private,
            )
            .await?;
            return Ok(completed(serde_json::to_value(result).unwrap_or_default()));
        }
        "knowledge.compact_revisions" => {
            let TypedJobPayload::CompactRevisions(payload) = typed_payload(job)? else {
                unreachable!()
            };
            validate_job_team(job, &payload.team_id)?;
            let retention_days = payload
                .retention_days
                .unwrap_or(DEFAULT_REVISION_RETENTION_DAYS)
                .clamp(1, 3650);
            let cutoff = now_ms() - retention_days * 86_400_000;
            let result =
                crate::knowledge_extra::compact_document_revisions(db, &payload.team_id, cutoff)
                    .await?;
            return Ok(completed(serde_json::to_value(result).unwrap_or_default()));
        }
        other => {
            return Err(JobRunError::terminal(DomainError::validation(format!(
                "Unknown job kind: {other}"
            ))));
        }
    }
    Ok(completed(json!({})))
}

fn required_string<'a>(
    payload: &'a Value,
    field: &str,
    kind: &str,
) -> Result<&'a str, JobRunError> {
    payload
        .get(field)
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| {
            JobRunError::terminal(DomainError::validation(format!(
                "Invalid {kind} payload: {field} is required"
            )))
        })
}

fn typed_payload(job: &ClaimedJob) -> Result<TypedJobPayload, JobRunError> {
    decode_job_payload(&job.kind, &job.payload)
        .map_err(JobRunError::terminal)?
        .ok_or_else(|| {
            JobRunError::terminal(DomainError::validation(format!(
                "No typed payload decoder for {}",
                job.kind
            )))
        })
}

fn validate_job_team(job: &ClaimedJob, payload_team_id: &str) -> Result<(), JobRunError> {
    if job
        .team_id
        .as_deref()
        .is_some_and(|id| id != payload_team_id)
    {
        return Err(JobRunError::terminal(DomainError::validation(
            "Job teamId does not match payload teamId",
        )));
    }
    Ok(())
}

async fn fan_out_team_embeddings(
    db: &Database,
    config: &AppConfig,
    payload: &EmbedTeamPayload,
) -> DomainResult<Value> {
    let batch_size = payload
        .batch_size
        .unwrap_or(DEFAULT_EMBED_BATCH_SIZE)
        .clamp(1, 250);
    let rows: Vec<(String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "body"
        FROM "SearchDocument"
        WHERE "teamId" = $1 AND ($2::text IS NULL OR "id" > $3)
        ORDER BY "id" ASC
        LIMIT $4
        "#,
    )
    .bind(&payload.team_id)
    .bind(&payload.cursor)
    .bind(&payload.cursor)
    .bind((batch_size + 1) as i64)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let has_more = rows.len() > batch_size;
    let mut scanned = 0usize;
    let mut enqueued = 0usize;
    let mut already_current = 0usize;
    let mut deduped = 0usize;
    let mut last_id = None;

    for (document_id, title, body) in rows.into_iter().take(batch_size) {
        scanned += 1;
        last_id = Some(document_id.clone());
        let source = crate::embeddings::EmbeddingSource {
            document_id: document_id.clone(),
            team_id: payload.team_id.clone(),
            source_hash: crate::embeddings::content_hash(&title, &body),
            text: format!("{title}\n{body}"),
        };
        if crate::embeddings::embedding_is_current(db, &source, &config.embedding).await? {
            already_current += 1;
            continue;
        }
        let dedupe_key = format!(
            "embed:{}:{}:{}:{}",
            payload.team_id, document_id, source.source_hash, config.embedding.model
        );
        let exists: i64 =
            sqlx::query_scalar(r#"SELECT count(*) FROM "BackgroundJob" WHERE "dedupeKey" = $1"#)
                .bind(&dedupe_key)
                .fetch_one(db.reader())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        enqueue_job(
            db,
            EnqueueJobInput {
                kind: "search.embed_document".into(),
                payload: json!({ "teamId": payload.team_id, "documentId": document_id }),
                team_id: Some(payload.team_id.clone()),
                workspace_id: None,
                run_at_ms: None,
                max_attempts: None,
                dedupe_key: Some(dedupe_key),
            },
        )
        .await?;
        if exists == 0 {
            enqueued += 1;
        } else {
            deduped += 1;
        }
    }

    if has_more && let Some(cursor) = last_id.as_deref() {
        enqueue_job(
            db,
            EnqueueJobInput {
                kind: "search.embed_team".into(),
                payload: json!({
                    "teamId": payload.team_id,
                    "cursor": cursor,
                    "batchSize": batch_size,
                }),
                team_id: Some(payload.team_id.clone()),
                workspace_id: None,
                run_at_ms: None,
                max_attempts: None,
                dedupe_key: Some(format!(
                    "embed-team:{}:{}:{}",
                    payload.team_id, config.embedding.model, cursor
                )),
            },
        )
        .await?;
    }

    Ok(json!({
        "scanned": scanned,
        "enqueued": enqueued,
        "alreadyCurrent": already_current,
        "deduped": deduped,
        "continued": has_more,
    }))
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
        WHERE "teamId" = $1
        ORDER BY "createdAt" DESC
        LIMIT $2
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
                    // Older profiles may still contain provider text.
                    last_error: last_error.map(|value| match value.as_str() {
                        "UNAUTHORIZED"
                        | "FORBIDDEN"
                        | "NOT_FOUND"
                        | "VALIDATION_ERROR"
                        | "CONFLICT"
                        | "RATE_LIMITED"
                        | "SERVICE_UNAVAILABLE"
                        | "INTERNAL_ERROR" => value,
                        _ => "JOB_FAILED".to_string(),
                    }),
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
                    r#"SELECT count(*) FROM "BackgroundJob" WHERE "teamId" = $1 AND "status" = $2"#,
                )
                .bind(t)
                .bind(status)
                .fetch_one(db.reader())
                .await
                .unwrap_or((0,))
            } else {
                sqlx::query_as(r#"SELECT count(*) FROM "BackgroundJob" WHERE "status" = $1"#)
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
    let now = now_ms();
    let oldest_due_run_at: Option<i64> = if let Some(t) = team_id {
        sqlx::query_scalar(
            r#"SELECT min("runAt") FROM "BackgroundJob" WHERE "teamId" = $1 AND "status" = 'queued' AND "runAt" <= $2"#,
        )
        .bind(t)
        .bind(now)
        .fetch_one(db.reader())
        .await
        .ok()
        .flatten()
    } else {
        sqlx::query_scalar(
            r#"SELECT min("runAt") FROM "BackgroundJob" WHERE "status" = 'queued' AND "runAt" <= $1"#,
        )
        .bind(now)
        .fetch_one(db.reader())
        .await
        .ok()
        .flatten()
    };
    let oldest_due_age_ms = oldest_due_run_at.map(|ts| (now - ts).max(0));
    Ok(serde_json::json!({
        "queued": queued,
        "running": running,
        "failed": failed,
        "oldestDueAgeMs": oldest_due_age_ms,
    }))
}

/// Enqueues recurring maintenance, automation, analytics, webhook retry, and knowledge
/// upkeep jobs using deterministic UTC day/minute dedupe keys so startup catch-up and
/// periodic ticks are strictly idempotent.
pub async fn enqueue_periodic_jobs(db: &Database) -> DomainResult<usize> {
    let now = now_ms();
    let day_bucket = now / 86_400_000;
    let minute_bucket = now / 60_000;
    let mut rows = Vec::new();

    // Daily global maintenance & analytics snapshot
    let global_jobs = [
        (
            "dashboard.digest",
            format!("periodic:dashboard.digest:{minute_bucket}"),
            json!({}),
        ),
        (
            "triage.tick",
            format!("periodic:triage.tick:{minute_bucket}"),
            json!({}),
        ),
        (
            "maintenance.daily",
            format!("periodic:maintenance.daily:{day_bucket}"),
            json!({}),
        ),
        (
            "analytics.snapshot_teams",
            format!("periodic:analytics.snapshot_teams:{day_bucket}"),
            json!({}),
        ),
        (
            "webhook.retry_due",
            format!("periodic:webhook.retry_due:{minute_bucket}"),
            json!({}),
        ),
    ];
    for (kind, dedupe_key, payload) in global_jobs {
        rows.push((
            new_id(),
            kind,
            None::<String>,
            None::<String>,
            payload.to_string(),
            dedupe_key,
        ));
    }

    // Per-team periodic jobs (scheduled automations, knowledge reminders/staleness/compaction)
    let team_ids: Vec<(String, Option<String>, bool)> = sqlx::query_as(
        r#"SELECT t."id",t."workspaceId", EXISTS(SELECT 1 FROM "Automation" a
            WHERE a."teamId"=t."id" AND a."enabled"=1 AND a."trigger"='scheduled')
           FROM "Team" t"#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    for (team_id, workspace, has_schedules) in team_ids {
        let team_jobs = [
            (
                "automation.schedule",
                format!("periodic:automation.schedule:{team_id}:{minute_bucket}"),
                json!({ "teamId": team_id }),
            ),
            (
                "knowledge.review_reminders",
                format!("periodic:knowledge.review_reminders:{team_id}:{day_bucket}"),
                json!({ "teamId": team_id }),
            ),
            (
                "knowledge.stale_detect",
                format!("periodic:knowledge.stale_detect:{team_id}:{day_bucket}"),
                json!({ "teamId": team_id }),
            ),
            (
                "knowledge.compact_revisions",
                format!("periodic:knowledge.compact_revisions:{team_id}:{day_bucket}"),
                json!({ "teamId": team_id }),
            ),
        ];
        for (kind, dedupe_key, payload) in team_jobs {
            if kind == "automation.schedule" && !has_schedules {
                continue;
            }
            decode_job_payload(kind, &payload)?;
            rows.push((
                new_id(),
                kind,
                Some(team_id.clone()),
                workspace.clone(),
                payload.to_string(),
                dedupe_key,
            ));
        }
    }
    // A single transaction and bounded batches avoid a network round trip per
    // team and per duplicate when several desktops share one workspace.
    let mut tx = db.begin_write().await?;
    for batch in rows.chunks(1000) {
        let mut insert = sqlx::QueryBuilder::new(
            r#"INSERT INTO "BackgroundJob"
            (id,kind,"teamId","workspaceId",payload,"dedupeKey","maxAttempts","runAt","createdAt","updatedAt") "#,
        );
        insert.push_values(batch, |mut b, (id, kind, team, workspace, payload, key)| {
            b.push_bind(id)
                .push_bind(kind)
                .push_bind(team)
                .push_bind(workspace)
                .push_bind(payload)
                .push_bind(key)
                .push("3")
                .push_bind(now)
                .push_bind(now)
                .push_bind(now);
        });
        insert.push(r#" ON CONFLICT ("dedupeKey") DO NOTHING"#);
        let result = insert
            .build()
            .execute(tx.conn())
            .await
            .map_err(|_| DomainError::Unavailable("Unable to schedule maintenance.".into()))?;
        if result.rows_affected() > 0 {
            tx.notify_jobs_on_commit();
        }
    }
    tx.commit().await?;
    Ok(rows.len())
}
