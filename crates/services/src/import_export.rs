use std::collections::{HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use verk_db::{
    CycleIssueSnapshot, CycleScopeContext, Database, record_cycle_scope_change,
    record_issue_workflow_change,
};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::events::{
    DomainEventRecord, dispatch_domain_event, record_domain_event_tx, run_without_effects,
};
use crate::storage::FileStorage;

pub mod archive;
pub mod linear;
mod linear_media;
pub mod restore;

pub const MAX_CSV_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_CSV_ROWS: usize = 5_000;
const MAX_CSV_COLUMNS: usize = 64;
const MAX_TITLE_CHARS: usize = 1_024;
const MAX_DESCRIPTION_CHARS: usize = 100_000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvColumnMapping {
    pub title: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub source_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvRowError {
    pub row: usize,
    pub field: String,
    pub code: &'static str,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvSourceMetadata {
    pub kind: &'static str,
    pub sha256: String,
    pub byte_size: usize,
    pub row_limit: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvImportPlan {
    pub headers: Vec<String>,
    pub mapping: CsvColumnMapping,
    pub source: CsvSourceMetadata,
    pub total_rows: usize,
    pub valid_rows: usize,
    pub errors: Vec<CsvRowError>,
    pub sample: Vec<Value>,
    pub ready: bool,
    #[serde(skip)]
    rows: Vec<PlannedIssue>,
}

#[derive(Debug, Clone)]
struct PlannedIssue {
    row: usize,
    source_id: String,
    title: String,
    description: String,
    status: String,
    priority: String,
}

#[derive(Debug, Clone, Copy)]
struct ResolvedCsvMapping {
    title: usize,
    description: Option<usize>,
    status: Option<usize>,
    priority: Option<usize>,
    source_id: Option<usize>,
}

fn normalized_header(value: &str) -> String {
    value.trim().to_lowercase()
}

fn infer_column(headers: &[String], aliases: &[&str]) -> Option<String> {
    headers
        .iter()
        .find(|header| {
            let normalized = normalized_header(header);
            aliases.iter().any(|alias| normalized == *alias)
        })
        .cloned()
}

fn infer_mapping(headers: &[String]) -> DomainResult<CsvColumnMapping> {
    let title = infer_column(headers, &["title", "summary", "name"]).ok_or_else(|| {
        DomainError::validation(
            "CSV must contain a Title column or provide an explicit title mapping",
        )
    })?;
    Ok(CsvColumnMapping {
        title,
        description: infer_column(headers, &["description", "body", "details"]),
        status: infer_column(headers, &["status", "state"]),
        priority: infer_column(headers, &["priority"]),
        source_id: infer_column(headers, &["id", "source id", "source_id", "identifier"]),
    })
}

fn resolve_mapping(
    headers: &[String],
    mapping: &CsvColumnMapping,
) -> DomainResult<ResolvedCsvMapping> {
    let mut indexes = HashMap::new();
    for (index, header) in headers.iter().enumerate() {
        let normalized = normalized_header(header);
        if normalized.is_empty() {
            return Err(DomainError::validation(format!(
                "CSV column {} has an empty header",
                index + 1
            )));
        }
        if indexes.insert(normalized.clone(), index).is_some() {
            return Err(DomainError::validation(format!(
                "CSV contains duplicate header '{normalized}'"
            )));
        }
    }
    let resolve = |field: &str, header: &str| {
        indexes
            .get(&normalized_header(header))
            .copied()
            .ok_or_else(|| {
                DomainError::validation(format!(
                    "CSV {field} mapping references missing column '{header}'"
                ))
            })
    };
    let optional = |field: &str, header: &Option<String>| {
        header
            .as_deref()
            .map(|value| resolve(field, value))
            .transpose()
    };
    let resolved = ResolvedCsvMapping {
        title: resolve("title", &mapping.title)?,
        description: optional("description", &mapping.description)?,
        status: optional("status", &mapping.status)?,
        priority: optional("priority", &mapping.priority)?,
        source_id: optional("sourceId", &mapping.source_id)?,
    };
    let mut targets = HashSet::new();
    for (field, index) in [
        ("title", Some(resolved.title)),
        ("description", resolved.description),
        ("status", resolved.status),
        ("priority", resolved.priority),
        ("sourceId", resolved.source_id),
    ] {
        if let Some(index) = index
            && !targets.insert(index)
        {
            return Err(DomainError::validation(format!(
                "CSV column '{}' is mapped to more than one field (including {field})",
                headers[index]
            )));
        }
    }
    Ok(resolved)
}

fn parse_imported_status(raw: &str) -> Result<String, String> {
    let normalized = match raw.trim().to_lowercase().as_str() {
        "" | "backlog" | "triage" => "BACKLOG",
        "todo" | "unstarted" | "open" => "TODO",
        "in progress" | "in_progress" | "started" | "doing" | "in review" => "IN_PROGRESS",
        "done" | "completed" | "closed" => "DONE",
        "canceled" | "cancelled" | "duplicate" => "CANCELLED",
        other => return Err(format!("Unknown issue status '{other}'")),
    };
    Ok(normalized.to_string())
}

fn parse_imported_priority(raw: &str) -> Result<String, String> {
    let normalized = match raw.trim().to_lowercase().as_str() {
        "" | "none" | "no priority" | "0" => "NONE",
        "urgent" | "1" => "URGENT",
        "high" | "2" => "HIGH",
        "medium" | "normal" | "3" => "MEDIUM",
        "low" | "4" => "LOW",
        other => return Err(format!("Unknown issue priority '{other}'")),
    };
    Ok(normalized.to_string())
}

/// Parses and validates every row without writing. A returned plan is safe to show as a dry run.
pub fn plan_csv_import(
    csv_text: &str,
    mapping: Option<CsvColumnMapping>,
) -> DomainResult<CsvImportPlan> {
    if csv_text.len() > MAX_CSV_BYTES {
        return Err(DomainError::validation(format!(
            "CSV exceeds the hard size limit of {MAX_CSV_BYTES} bytes"
        )));
    }
    if csv_text.trim().is_empty() {
        return Err(DomainError::validation("CSV is empty"));
    }
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(csv_text.as_bytes());
    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| DomainError::validation(format!("Invalid CSV header: {e}")))?
        .iter()
        .map(|header| header.trim().to_string())
        .collect();
    if headers.is_empty() {
        return Err(DomainError::validation("CSV header is empty"));
    }
    if headers.len() > MAX_CSV_COLUMNS {
        return Err(DomainError::validation(format!(
            "CSV exceeds the hard column limit of {MAX_CSV_COLUMNS}"
        )));
    }
    let mapping = mapping.map_or_else(|| infer_mapping(&headers), Ok)?;
    let resolved = resolve_mapping(&headers, &mapping)?;
    let digest = format!("{:x}", Sha256::digest(csv_text.as_bytes()));
    let mut rows = Vec::new();
    let mut errors = Vec::new();
    let mut sample = Vec::new();
    let mut seen_source_ids = HashSet::new();
    let mut total_rows = 0;
    for (index, result) in rdr.records().enumerate() {
        if index >= MAX_CSV_ROWS {
            return Err(DomainError::validation(format!(
                "CSV exceeds the hard row limit of {MAX_CSV_ROWS}"
            )));
        }
        let row_number = index + 2;
        total_rows += 1;
        let record = match result {
            Ok(record) => record,
            Err(error) => {
                errors.push(CsvRowError {
                    row: row_number,
                    field: "row".to_string(),
                    code: "malformed_csv",
                    message: error.to_string(),
                });
                continue;
            }
        };
        if sample.len() < 10 {
            let mut obj = serde_json::Map::new();
            for (idx, h) in headers.iter().enumerate() {
                obj.insert(h.clone(), Value::from(record.get(idx).unwrap_or("")));
            }
            sample.push(Value::Object(obj));
        }
        if record.len() != headers.len() {
            errors.push(CsvRowError {
                row: row_number,
                field: "row".to_string(),
                code: "column_count",
                message: format!(
                    "Expected {} columns but found {}",
                    headers.len(),
                    record.len()
                ),
            });
            continue;
        }
        let title = record.get(resolved.title).unwrap_or("").trim();
        if title.is_empty() {
            errors.push(CsvRowError {
                row: row_number,
                field: "title".to_string(),
                code: "required",
                message: "Title is required".to_string(),
            });
        } else if title.chars().count() > MAX_TITLE_CHARS {
            errors.push(CsvRowError {
                row: row_number,
                field: "title".to_string(),
                code: "too_long",
                message: format!("Title exceeds {MAX_TITLE_CHARS} characters"),
            });
        }
        let description = resolved
            .description
            .and_then(|column| record.get(column))
            .unwrap_or("")
            .to_string();
        if description.chars().count() > MAX_DESCRIPTION_CHARS {
            errors.push(CsvRowError {
                row: row_number,
                field: "description".to_string(),
                code: "too_long",
                message: format!("Description exceeds {MAX_DESCRIPTION_CHARS} characters"),
            });
        }
        let status = resolved
            .status
            .and_then(|column| record.get(column))
            .map(parse_imported_status)
            .unwrap_or_else(|| Ok("BACKLOG".to_string()));
        let status = match status {
            Ok(status) => Some(status),
            Err(message) => {
                errors.push(CsvRowError {
                    row: row_number,
                    field: "status".to_string(),
                    code: "invalid_value",
                    message,
                });
                None
            }
        };
        let priority = resolved
            .priority
            .and_then(|column| record.get(column))
            .map(parse_imported_priority)
            .unwrap_or_else(|| Ok("NONE".to_string()));
        let priority = match priority {
            Ok(priority) => Some(priority),
            Err(message) => {
                errors.push(CsvRowError {
                    row: row_number,
                    field: "priority".to_string(),
                    code: "invalid_value",
                    message,
                });
                None
            }
        };
        let mapped_source_id = resolved
            .source_id
            .and_then(|column| record.get(column))
            .map(str::trim)
            .filter(|value| !value.is_empty());
        let source_id = mapped_source_id
            .map(|value| format!("csv:id:{value}"))
            .unwrap_or_else(|| format!("csv:sha256:{digest}:row:{row_number}"));
        if !seen_source_ids.insert(source_id.clone()) {
            errors.push(CsvRowError {
                row: row_number,
                field: "sourceId".to_string(),
                code: "duplicate",
                message: "Source ID is duplicated in this CSV".to_string(),
            });
        }
        let row_has_errors = errors.iter().any(|error| error.row == row_number);
        if !row_has_errors {
            rows.push(PlannedIssue {
                row: row_number,
                source_id,
                title: title.to_string(),
                description,
                status: status.expect("validated status"),
                priority: priority.expect("validated priority"),
            });
        }
    }
    let valid_rows = rows.len();
    let ready = errors.is_empty();
    Ok(CsvImportPlan {
        headers,
        mapping,
        source: CsvSourceMetadata {
            kind: "csv",
            sha256: digest,
            byte_size: csv_text.len(),
            row_limit: MAX_CSV_ROWS,
        },
        total_rows,
        valid_rows,
        errors,
        sample,
        ready,
        rows,
    })
}

/// Previews a CSV text payload and returns its complete dry-run plan.
pub fn preview_csv(csv_text: &str) -> DomainResult<Value> {
    serde_json::to_value(plan_csv_import(csv_text, None)?)
        .map_err(|error| DomainError::Internal(error.to_string()))
}

#[derive(Debug)]
struct CsvExecution {
    created: usize,
    skipped: usize,
    checkpoint_id: String,
    events: Vec<DomainEventRecord>,
}

async fn create_csv_run(
    db: &Database,
    actor: &TeamActor,
    plan: &CsvImportPlan,
) -> DomainResult<String> {
    let id = new_id();
    let now = now_ms();
    let counts = serde_json::json!({
        "total": plan.total_rows,
        "validated": plan.valid_rows,
        "created": 0,
        "skipped": 0,
        "failed": 0,
    });
    let report = serde_json::json!({
        "dryRun": false,
        "source": plan.source,
        "mapping": plan.mapping,
        "restartable": false,
        "idempotentReplay": true,
        "restartReason": "The CSV payload is not persisted; replay the same source to resume idempotently",
    });
    let cursor = serde_json::json!({
        "version": 1,
        "sourceSha256": plan.source.sha256,
        "nextRow": 2,
        "complete": false,
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "ImportRun"
            ("id", "teamId", "workspaceId", "source", "status", "stage", "cursor", "counts", "report", "requestedById", "createdAt", "updatedAt")
           VALUES (?, ?, ?, 'csv', 'queued', 'validated', ?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(cursor.to_string())
    .bind(counts.to_string())
    .bind(report.to_string())
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|error| DomainError::Internal(error.to_string()))?;
    tx.commit().await?;
    Ok(id)
}

// Keep both importers on the same numbering, workflow, trigger and event path.
// The caller persists the corresponding cursor in this same transaction.
async fn apply_issue_batch(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    run_id: &str,
    rows: &[PlannedIssue],
    csv_digest: Option<&str>,
    reserved: Option<&HashMap<String, String>>,
) -> DomainResult<(usize, usize, Vec<DomainEventRecord>)> {
    let now = now_ms();
    let source = if csv_digest.is_some() {
        "csv"
    } else {
        "linear"
    };
    let mut pending = Vec::new();
    let mut skipped = 0;
    for row in rows {
        let existing: Option<(String, Option<String>)> = sqlx::query_as(
            r#"SELECT sm."targetId", i."teamId"
                   FROM "SourceMapping" sm
                   LEFT JOIN "Issue" i ON i."id" = sm."targetId"
                   WHERE sm."workspaceId" = ? AND sm."source" = ?
                     AND sm."resourceType" = 'issue' AND sm."sourceId" = ?"#,
        )
        .bind(&actor.workspace_id)
        .bind(source)
        .bind(&row.source_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|error| DomainError::Internal(error.to_string()))?;
        if let Some((target_id, target_team_id)) = existing {
            if target_team_id.as_deref() != Some(actor.team_id.as_str()) {
                return Err(DomainError::validation(format!(
                    "{source} row {} source ID is already mapped outside this team or its target no longer exists",
                    row.row
                )));
            }
            sqlx::query(
                    r#"INSERT INTO "ImportMapping" ("id", "runId", "sourceId", "targetType", "targetId", "createdAt")
                       VALUES (?, ?, ?, 'issue', ?, ?) ON CONFLICT(runId,sourceId) DO NOTHING"#,
                )
                .bind(new_id())
                .bind(run_id)
                .bind(&row.source_id)
                .bind(target_id)
                .bind(now)
                .execute(tx.conn())
                .await
                .map_err(|error| DomainError::Internal(error.to_string()))?;
            skipped += 1;
        } else {
            pending.push(row);
        }
    }

    let first_number = if pending.is_empty() {
        0
    } else {
        let (last_number,): (i64,) = sqlx::query_as(
                r#"UPDATE "Team" SET "issueCounter" = "issueCounter" + ?, "updatedAt" = ? WHERE "id" = ? RETURNING "issueCounter""#,
            )
            .bind(pending.len() as i64)
            .bind(now)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(format!("Failed to reserve issue numbers: {error}")))?;
        last_number - pending.len() as i64 + 1
    };

    let mut orders: HashMap<String, f64> = HashMap::new();
    let mut events = Vec::with_capacity(pending.len());
    for (offset, row) in pending.iter().enumerate() {
        let number = first_number + offset as i64;
        let issue_id = reserved
            .and_then(|ids| ids.get(&row.source_id))
            .cloned()
            .unwrap_or_else(new_id);
        let workflow_status_id: Option<String> = sqlx::query_scalar(
            r#"SELECT "id" FROM "WorkflowStatus"
                   WHERE "teamId" = ? AND "type" = ?
                   ORDER BY "isDefault" DESC, "position" ASC LIMIT 1"#,
        )
        .bind(&actor.team_id)
        .bind(match row.status.as_str() {
            "TODO" => "unstarted",
            "IN_PROGRESS" => "started",
            "DONE" => "completed",
            "CANCELLED" => "canceled",
            _ => "backlog",
        })
        .fetch_optional(tx.conn())
        .await
        .map_err(|error| DomainError::Internal(error.to_string()))?;
        let order = if let Some(order) = orders.get_mut(&row.status) {
            *order += 1_000.0;
            *order
        } else {
            let maximum: Option<f64> = sqlx::query_scalar(
                r#"SELECT max("order") FROM "Issue" WHERE "teamId" = ? AND "status" = ?"#,
            )
            .bind(&actor.team_id)
            .bind(&row.status)
            .fetch_one(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(error.to_string()))?;
            let order = maximum.unwrap_or(0.0) + 1_000.0;
            orders.insert(row.status.clone(), order);
            order
        };
        let started_at = (row.status == "IN_PROGRESS").then_some(now);
        let completed_at = (row.status == "DONE").then_some(now);
        let canceled_at = (row.status == "CANCELLED").then_some(now);
        crate::entitlements::account(
            tx.conn(),
            &actor.workspace_id,
            crate::entitlements::Resource::Issue,
            &issue_id,
        )
        .await?;
        sqlx::query(
                r#"INSERT INTO "Issue"
                    ("id", "teamId", "number", "title", "description", "status", "workflowStatusId", "priority",
                     "estimate", "visibility", "order", "revision", "creatorId", "externalCreator",
                     "startedAt", "completedAt", "canceledAt", "createdAt", "updatedAt")
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'NONE', 'TEAM', ?, 0, ?, ?, ?, ?, ?, ?, ?)"#,
            )
            .bind(&issue_id)
            .bind(&actor.team_id)
            .bind(number)
            .bind(&row.title)
            .bind(&row.description)
            .bind(&row.status)
            .bind(&workflow_status_id)
            .bind(&row.priority)
            .bind(order)
            .bind(&actor.principal.user_id)
            .bind(match csv_digest {
                Some(hash) => format!("csv:sha256:{hash}:row:{}", row.row),
                None => format!("linear:{}", row.source_id),
            })
            .bind(started_at)
            .bind(completed_at)
            .bind(canceled_at)
            .bind(now)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(format!("Failed to insert {source} row {}: {error}", row.row)))?;
        sqlx::query(
                r#"INSERT INTO "IssueSubscription" ("id", "issueId", "userId", "createdAt") VALUES (?, ?, ?, ?)"#,
            )
            .bind(new_id())
            .bind(&issue_id)
            .bind(&actor.principal.user_id)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(error.to_string()))?;
        sqlx::query(
                r#"INSERT INTO "IssueActivity" ("id", "issueId", "actorId", "field", "fromValue", "toValue", "createdAt")
                   VALUES (?, ?, ?, 'imported', '', ?, ?)"#,
            )
            .bind(new_id())
            .bind(&issue_id)
            .bind(&actor.principal.user_id)
            .bind(&row.source_id)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(error.to_string()))?;
        record_issue_workflow_change(
            tx.conn(),
            &issue_id,
            &actor.team_id,
            &row.status,
            workflow_status_id.as_deref(),
            false,
        )
        .await?;
        let snapshot = CycleIssueSnapshot {
            id: issue_id.clone(),
            team_id: actor.team_id.clone(),
            number,
            cycle_id: None,
            estimate: "NONE".to_string(),
            status: row.status.clone(),
            assignee_id: None,
            archived_at: None,
            created_at: now,
            updated_at: now,
            started_at,
            completed_at,
            canceled_at,
        };
        record_cycle_scope_change(
            tx.conn(),
            None,
            Some(&snapshot),
            &CycleScopeContext::default(),
        )
        .await?;
        sqlx::query(
                r#"INSERT INTO "ImportMapping" ("id", "runId", "sourceId", "targetType", "targetId", "createdAt")
                   VALUES (?, ?, ?, 'issue', ?, ?) ON CONFLICT(runId,sourceId) DO NOTHING"#,
            )
            .bind(new_id())
            .bind(run_id)
            .bind(&row.source_id)
            .bind(&issue_id)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(error.to_string()))?;
        sqlx::query(
                r#"INSERT INTO "SourceMapping"
                    ("id", "workspaceId", "source", "resourceType", "sourceId", "targetId", "createdAt", "updatedAt")
                   VALUES (?, ?, ?, 'issue', ?, ?, ?, ?)"#,
            )
            .bind(new_id())
            .bind(&actor.workspace_id)
            .bind(source)
            .bind(&row.source_id)
            .bind(&issue_id)
            .bind(now)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|error| DomainError::Internal(error.to_string()))?;
        events.push(
            record_domain_event_tx(
                tx.conn(),
                &actor.team_id,
                Some(&actor.workspace_id),
                "issue.created",
                Some(&actor.principal.user_id),
                "issue",
                Some(&issue_id),
                serde_json::json!({
                    "id": issue_id,
                    "number": number,
                    "title": row.title,
                    "status": row.status,
                    "priority": row.priority,
                    "import": { "runId": run_id, "sourceId": row.source_id },
                }),
            )
            .await?,
        );
    }

    let created = pending.len();
    Ok((created, skipped, events))
}

async fn execute_csv_import(
    db: &Database,
    actor: &TeamActor,
    run_id: &str,
    plan: &CsvImportPlan,
) -> DomainResult<CsvExecution> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let result: DomainResult<CsvExecution> = async {
        let claimed = sqlx::query(
            r#"UPDATE "ImportRun"
               SET "status" = 'running', "stage" = 'issues', "startedAt" = coalesce("startedAt", ?),
                   "finishedAt" = NULL, "error" = NULL, "updatedAt" = ?
               WHERE "id" = ? AND "teamId" = ? AND "status" IN ('queued', 'failed')"#,
        )
        .bind(now)
        .bind(now)
        .bind(run_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|error| DomainError::Internal(error.to_string()))?;
        if claimed.rows_affected() != 1 {
            return Err(DomainError::conflict("CSV import run is not restartable from its current state", None));
        }

        let (created, skipped, events) = apply_issue_batch(&mut tx,actor,run_id,&plan.rows,Some(&plan.source.sha256),None).await?;
        let checkpoint_id = new_id();
        let streams = serde_json::json!({
            "version": 1,
            "source": plan.source,
            "mapping": plan.mapping,
            "cursor": { "nextRow": plan.total_rows + 2, "complete": true },
        });
        sqlx::query(
            r#"INSERT INTO "ImportCheckpoint"
                ("id", "teamId", "workspaceId", "runId", "streams", "checkedAt", "sourceIssues", "imported", "createdAt")
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
        )
        .bind(&checkpoint_id)
        .bind(&actor.team_id)
        .bind(&actor.workspace_id)
        .bind(run_id)
        .bind(streams.to_string())
        .bind(now)
        .bind(plan.total_rows as i64)
        .bind(created as i64)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|error| DomainError::Internal(error.to_string()))?;
        let counts = serde_json::json!({
            "total": plan.total_rows,
            "validated": plan.valid_rows,
            "created": created,
            "skipped": skipped,
            "failed": 0,
        });
        let cursor = serde_json::json!({
            "version": 1,
            "sourceSha256": plan.source.sha256,
            "nextRow": plan.total_rows + 2,
            "complete": true,
            "checkpointId": checkpoint_id,
        });
        sqlx::query(
            r#"UPDATE "ImportRun"
               SET "status" = 'completed', "stage" = 'done', "cursor" = ?, "counts" = ?, "error" = NULL,
                   "finishedAt" = ?, "lockedAt" = NULL, "lockedBy" = NULL, "updatedAt" = ?
               WHERE "id" = ? AND "status" = 'running'"#,
        )
        .bind(cursor.to_string())
        .bind(counts.to_string())
        .bind(now)
        .bind(now)
        .bind(run_id)
        .execute(tx.conn())
        .await
        .map_err(|error| DomainError::Internal(error.to_string()))?;
        Ok(CsvExecution {
            created,
            skipped,
            checkpoint_id,
            events,
        })
    }
    .await;
    match result {
        Ok(execution) => {
            tx.commit().await?;
            Ok(execution)
        }
        Err(error) => {
            let _ = tx.rollback().await;
            Err(error)
        }
    }
}

async fn record_csv_failure(db: &Database, run_id: &str, message: &str) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "ImportRun"
           SET "status" = 'failed', "stage" = 'issues', "error" = ?, "finishedAt" = ?, "updatedAt" = ?
           WHERE "id" = ? AND "status" IN ('queued', 'running')"#,
    )
    .bind(message)
    .bind(now)
    .bind(now)
    .bind(run_id)
    .execute(tx.conn())
    .await
    .map_err(|error| DomainError::Internal(error.to_string()))?;
    tx.commit().await
}

/// Imports a validated CSV plan. Invalid rows are returned before an ImportRun or issue is written.
pub async fn import_csv_issues_with_mapping(
    db: &Database,
    actor: &TeamActor,
    csv_text: &str,
    mapping: Option<CsvColumnMapping>,
    dry_run: bool,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Admin)?;
    let plan = plan_csv_import(csv_text, mapping)?;
    if dry_run || !plan.ready {
        return serde_json::to_value(&plan)
            .map_err(|error| DomainError::Internal(error.to_string()));
    }
    let run_id = create_csv_run(db, actor, &plan).await?;
    let execution = match execute_csv_import(db, actor, &run_id, &plan).await {
        Ok(execution) => execution,
        Err(error) => {
            record_csv_failure(db, &run_id, &error.to_string()).await?;
            return Err(error);
        }
    };
    for event in &execution.events {
        run_without_effects(dispatch_domain_event(db, webhook_allow_private, event)).await;
    }
    Ok(serde_json::json!({
        "runId": run_id,
        "dryRun": false,
        "created": execution.created,
        "skipped": execution.skipped,
        "checkpointId": execution.checkpoint_id,
        "source": plan.source,
        "mapping": plan.mapping,
        "errors": [],
    }))
}

/// Imports issues from CSV text using deterministic header inference.
pub async fn import_csv_issues(
    db: &Database,
    actor: &TeamActor,
    csv_text: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    import_csv_issues_with_mapping(db, actor, csv_text, None, false, webhook_allow_private).await
}

pub async fn run_import_step(
    db: &Database,
    run_id: &str,
    data_dir: &std::path::Path,
) -> DomainResult<()> {
    let run: Option<(String, String)> =
        sqlx::query_as(r#"SELECT "source", "status" FROM "ImportRun" WHERE "id" = ?"#)
            .bind(run_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((source, status)) = run else {
        return Err(DomainError::not_found("Import run not found"));
    };
    if status != "queued" && status != "failed" {
        return Err(DomainError::conflict(
            format!("Import run cannot execute from status '{status}'"),
            None,
        ));
    }

    if source == "linear" && linear::has_source(db, run_id).await? {
        return linear::advance(
            db,
            &crate::SecretStore::open(data_dir, false)?,
            run_id,
            &FileStorage::new(data_dir.join("files"))?,
        )
        .await;
    }
    let message = format!("Missing source configuration for {source} import");
    let now = now_ms();
    let report = serde_json::json!({
        "implemented": false,
        "restartable": false,
        "retryable": true,
        "requiredInput": if source == "linear" { "Linear API key and source team ID" } else { "persisted CSV payload" },
        "limitations": ["No import payload or credentials were supplied"],
    });
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "ImportRun"
           SET "status" = 'failed', "stage" = 'source_required', "report" = ?, "error" = ?,
               "startedAt" = coalesce("startedAt", ?), "finishedAt" = ?, "lockedAt" = NULL,
               "lockedBy" = NULL, "updatedAt" = ?
           WHERE "id" = ? AND "status" IN ('queued', 'failed')"#,
    )
    .bind(report.to_string())
    .bind(&message)
    .bind(now)
    .bind(now)
    .bind(now)
    .bind(run_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::conflict(
            "Import run state changed or is already executing",
            None,
        ));
    }
    tx.commit().await?;
    Err(DomainError::Unavailable(message))
}

async fn resolve_linear_export_team(db: &Database, run_id: &str) -> DomainResult<String> {
    let rows: Vec<(Option<String>, String)> = sqlx::query_as(
        r#"
        SELECT "teamId", "payload"
        FROM "BackgroundJob"
        WHERE "kind" = 'export.linear'
          AND json_extract("payload", '$.runId') = ?
        ORDER BY "createdAt" ASC
        LIMIT 2
        "#,
    )
    .bind(run_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let [(team_id, payload)] = rows.as_slice() else {
        return if rows.is_empty() {
            Err(DomainError::not_found("Linear export run not found"))
        } else {
            Err(DomainError::conflict(
                "Linear export run ID is not unique",
                None,
            ))
        };
    };
    let team_id = team_id
        .as_deref()
        .ok_or_else(|| DomainError::validation("Linear export job is missing a team scope"))?;
    let payload: Value = serde_json::from_str(payload)
        .map_err(|_| DomainError::validation("Linear export job payload is invalid"))?;
    if let Some(payload_team_id) = payload.get("teamId").and_then(Value::as_str)
        && payload_team_id != team_id
    {
        return Err(DomainError::forbidden(
            "Linear export job team scope does not match its payload",
        ));
    }
    Ok(team_id.to_string())
}

/// Exports a team's data as a Linear-compatible JSON snapshot stored in local FileStorage.
pub async fn process_linear_export_job(
    db: &Database,
    storage: &FileStorage,
    run_id: &str,
) -> DomainResult<String> {
    let team_id = resolve_linear_export_team(db, run_id).await?;
    if archive::exists(db, &team_id, run_id).await? {
        return archive::build(db, storage, &team_id, run_id).await;
    }
    // Previously scheduled jobs only have the legacy JSON payload.
    let issues: Vec<(String, i64, String, String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "number", "title", "description", "status", "priority", "createdAt" FROM "Issue" WHERE "teamId" = ? ORDER BY "number" ASC"#,
    )
    .bind(&team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let payload = serde_json::json!({
        "runId": run_id,
        "teamId": team_id,
        "exportedAt": ms_to_iso(now_ms()),
        "issues": issues.into_iter().map(|(id, num, title, desc, status, priority, created)| {
            serde_json::json!({
                "id": id,
                "number": num,
                "title": title,
                "description": desc,
                "status": status,
                "priority": priority,
                "createdAt": ms_to_iso(created),
            })
        }).collect::<Vec<_>>(),
    });
    let key = format!("exports/linear/{team_id}/{run_id}.json");
    let bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|e| DomainError::Internal(format!("Failed to serialize Linear export: {e}")))?;
    storage.put(&key, &bytes).await
}

pub async fn cleanup_linear_export(
    db: &Database,
    storage: &FileStorage,
    run_id: &str,
) -> DomainResult<()> {
    let team_id = resolve_linear_export_team(db, run_id).await?;
    if archive::exists(db, &team_id, run_id).await? {
        return archive::expire(db, storage, &team_id, run_id).await;
    }
    let key = format!("exports/linear/{team_id}/{run_id}.json");
    storage.delete(&key).await
}

pub async fn list_import_runs(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "source", "status", "stage", "error", "cursor", "counts", "report",
               "startedAt", "finishedAt", "createdAt", "updatedAt"
        FROM "ImportRun"
        WHERE "teamId" = ?
        ORDER BY "createdAt" DESC
        LIMIT 50
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                source,
                status,
                stage,
                error,
                cursor,
                counts,
                report,
                started,
                finished,
                created,
                updated,
            )| {
                let parse_json = |value: Option<String>| {
                    value
                        .and_then(|raw| serde_json::from_str(&raw).ok())
                        .unwrap_or(Value::Null)
                };
                serde_json::json!({
                    "id": id,
                    "source": source,
                    "status": status,
                    "stage": stage,
                    "error": error,
                    "cursor": parse_json(cursor),
                    "counts": parse_json(counts),
                    "report": parse_json(report),
                    "startedAt": started.map(ms_to_iso),
                    "finishedAt": finished.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect())
}

pub async fn create_import_run(
    db: &Database,
    actor: &TeamActor,
    source: &str,
) -> DomainResult<String> {
    assert_role(actor.role, Role::Admin)?;
    actor.principal.require_scope("issues:write")?;
    let source = source.trim().to_lowercase();
    if !matches!(source.as_str(), "csv" | "linear") {
        return Err(DomainError::validation(
            "Import source must be 'csv' or 'linear'",
        ));
    }
    let id = new_id();
    let now = now_ms();
    let cursor = serde_json::json!({
        "version": 1,
        "nextStage": "source_required",
        "complete": false,
    });
    let counts = serde_json::json!({
        "total": 0,
        "created": 0,
        "skipped": 0,
        "failed": 0,
    });
    let report = serde_json::json!({
        "implemented": false,
        "restartable": false,
        "retryable": true,
        "limitations": ["Creating a run does not provide or persist a live source payload"],
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ImportRun"
            ("id", "teamId", "workspaceId", "source", "status", "stage", "cursor", "counts", "report", "requestedById", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, 'queued', 'source_required', ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(&source)
    .bind(cursor.to_string())
    .bind(counts.to_string())
    .bind(report.to_string())
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(id)
}
