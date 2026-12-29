//! Explicit Rust replacements for all 9 PostgreSQL database triggers
//! (from 8 functions in 7 migrations), executed inside the caller's `WriteTx`.

use sqlx::PgConnection;
use verk_domain::{DomainError, DomainResult, new_uuid, now_ms};

/// Trigger 1 (`recordIssueWorkflowChange`):
/// When an issue's coarse `status` or `workflowStatusId` changes, close the open
/// `IssueStateHistory` span and open a new one with monotonic timestamps.
pub async fn record_issue_workflow_change(
    conn: &mut PgConnection,
    issue_id: &str,
    team_id: &str,
    new_status: &str,
    new_workflow_status_id: Option<&str>,
    replaying_history: bool,
) -> DomainResult<()> {
    if replaying_history {
        return Ok(());
    }

    let bounds: (Option<i64>, Option<i64>) = sqlx::query_as(
        r#"SELECT max("startedAt"), max("endedAt") FROM "IssueStateHistory" WHERE "issueId" = $1"#,
    )
    .bind(issue_id)
    .fetch_one(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut changed_at = now_ms();
    if let Some(max_start) = bounds.0 {
        changed_at = changed_at.max(max_start + 1);
    }
    if let Some(max_end) = bounds.1 {
        changed_at = changed_at.max(max_end);
    }

    sqlx::query(
        r#"UPDATE "IssueStateHistory" SET "endedAt" = $1 WHERE "issueId" = $2 AND "endedAt" IS NULL"#,
    )
    .bind(changed_at)
    .bind(issue_id)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let wf: Option<(String, String)> = if let Some(wf_id) = new_workflow_status_id {
        sqlx::query_as(
            r#"SELECT "name", "type" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(wf_id)
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
    } else {
        None
    };

    let default_type = match new_status {
        "TODO" => "unstarted",
        "IN_PROGRESS" => "started",
        "DONE" => "completed",
        "CANCELLED" => "canceled",
        _ => "backlog",
    };
    let (state_name, state_type) = match wf {
        Some((n, t)) => (n, t),
        None => (new_status.to_string(), default_type.to_string()),
    };

    let span_id = new_uuid();
    let source_id = format!("verk:{span_id}");
    sqlx::query(
        r#"
        INSERT INTO "IssueStateHistory"
            ("id", "issueId", "sourceId", "stateId", "name", "type", "startedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&span_id)
    .bind(issue_id)
    .bind(&source_id)
    .bind(new_workflow_status_id)
    .bind(&state_name)
    .bind(&state_type)
    .bind(changed_at)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(())
}

/// Snapshot of issue fields monitored by the cycle scope trigger.
#[derive(Debug, Clone)]
pub struct CycleIssueSnapshot {
    pub id: String,
    pub team_id: String,
    pub number: i64,
    pub cycle_id: Option<String>,
    pub estimate: String,
    pub status: String,
    pub assignee_id: Option<String>,
    pub archived_at: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
    pub started_at: Option<i64>,
    pub completed_at: Option<i64>,
    pub canceled_at: Option<i64>,
}

/// Explicit arguments replacing PostgreSQL session settings (`verk.cycle_advance_id`,
/// `verk.cycle_scope_reason`, `verk.replaying_history`).
#[derive(Debug, Clone, Default)]
pub struct CycleScopeContext {
    pub advance_id: Option<String>,
    pub override_reason: Option<String>,
    pub replaying: bool,
}

#[allow(clippy::too_many_arguments)]
async fn write_cycle_scope_event(
    conn: &mut PgConnection,
    cycle_id: &str,
    team_id: &str,
    issue_id: &str,
    issue_number: i64,
    kind: &str,
    at: i64,
    estimate: Option<&str>,
    previous_estimate: Option<&str>,
    status: Option<&str>,
    assignee_id: Option<&str>,
    reason: Option<&str>,
    advance_id: Option<&str>,
) -> DomainResult<()> {
    let cycle_exists: Option<(i64,)> =
        sqlx::query_as(r#"SELECT 1::bigint FROM "Cycle" WHERE "id" = $1"#)
            .bind(cycle_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if cycle_exists.is_none() {
        return Ok(());
    }
    let team_exists: Option<(i64,)> =
        sqlx::query_as(r#"SELECT 1::bigint FROM "Team" WHERE "id" = $1"#)
            .bind(team_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if team_exists.is_none() {
        return Ok(());
    }

    sqlx::query(
        r#"
        INSERT INTO "CycleScopeEvent"
            ("id", "cycleId", "teamId", "issueId", "issueNumber", "kind", "at",
             "estimate", "previousEstimate", "status", "assigneeId", "reason", "advanceId")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
        "#,
    )
    .bind(new_uuid())
    .bind(cycle_id)
    .bind(team_id)
    .bind(issue_id)
    .bind(issue_number)
    .bind(kind)
    .bind(at)
    .bind(estimate)
    .bind(previous_estimate)
    .bind(status)
    .bind(assignee_id)
    .bind(reason)
    .bind(advance_id)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(())
}

/// Trigger 2 (`recordCycleScopeChange`):
/// Records `CycleScopeEvent` rows whenever an issue joins/leaves a cycle, is archived/restored,
/// deleted, or has its estimate, status, or assignee changed while in a cycle.
pub async fn record_cycle_scope_change(
    conn: &mut PgConnection,
    old: Option<&CycleIssueSnapshot>,
    new: Option<&CycleIssueSnapshot>,
    ctx: &CycleScopeContext,
) -> DomainResult<()> {
    let now_at = now_ms();
    let advance_id = ctx.advance_id.as_deref();

    match (old, new) {
        // DELETE
        (Some(o), None) => {
            if let Some(cid) = o.cycle_id.as_deref() {
                write_cycle_scope_event(
                    conn,
                    cid,
                    &o.team_id,
                    &o.id,
                    o.number,
                    "removed",
                    now_at,
                    Some(&o.estimate),
                    Some(&o.estimate),
                    Some(&o.status),
                    o.assignee_id.as_deref(),
                    Some("deleted"),
                    advance_id,
                )
                .await?;
            }
            Ok(())
        }
        // INSERT
        (None, Some(n)) => {
            let Some(cid) = n.cycle_id.as_deref() else {
                return Ok(());
            };
            let state_at = match n.status.as_str() {
                "DONE" => n.completed_at.unwrap_or(now_at),
                "CANCELLED" => n.canceled_at.unwrap_or(now_at),
                "IN_PROGRESS" => n.started_at.unwrap_or(now_at),
                _ => now_at,
            };
            let has_prior: Option<(i64,)> = sqlx::query_as(
                r#"SELECT 1::bigint FROM "CycleScopeEvent" WHERE "issueId" = $1 LIMIT 1"#,
            )
            .bind(&n.id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            let (mut reason, event_at) = if has_prior.is_some() {
                ("restored", now_at)
            } else if n.created_at < now_at - 60_000 {
                ("imported", n.created_at)
            } else {
                ("created", n.created_at)
            };
            if advance_id.is_some() {
                reason = "rollover";
            } else if let Some(ov) = ctx.override_reason.as_deref() {
                reason = ov;
            }

            write_cycle_scope_event(
                conn,
                cid,
                &n.team_id,
                &n.id,
                n.number,
                "added",
                event_at,
                Some(&n.estimate),
                None,
                Some(&n.status),
                n.assignee_id.as_deref(),
                Some(reason),
                advance_id,
            )
            .await?;

            if matches!(n.status.as_str(), "DONE" | "CANCELLED" | "IN_PROGRESS") {
                write_cycle_scope_event(
                    conn,
                    cid,
                    &n.team_id,
                    &n.id,
                    n.number,
                    "state",
                    state_at.max(event_at),
                    Some(&n.estimate),
                    None,
                    Some(&n.status),
                    n.assignee_id.as_deref(),
                    Some(reason),
                    advance_id,
                )
                .await?;
            }
            Ok(())
        }
        // UPDATE
        (Some(o), Some(n)) => {
            let event_at = if ctx.replaying { n.updated_at } else { now_at };
            let reason = if advance_id.is_some() {
                "rollover"
            } else if let Some(ov) = ctx.override_reason.as_deref() {
                ov
            } else if ctx.replaying {
                "imported"
            } else {
                "edit"
            };
            let state_at = match n.status.as_str() {
                "DONE" => n.completed_at.unwrap_or(now_at),
                "CANCELLED" => n.canceled_at.unwrap_or(now_at),
                "IN_PROGRESS" => n.started_at.unwrap_or(now_at),
                _ => now_at,
            };

            if n.cycle_id != o.cycle_id {
                if let Some(old_cid) = o.cycle_id.as_deref() {
                    write_cycle_scope_event(
                        conn,
                        old_cid,
                        &o.team_id,
                        &o.id,
                        o.number,
                        "removed",
                        event_at,
                        Some(&o.estimate),
                        Some(&o.estimate),
                        Some(&o.status),
                        o.assignee_id.as_deref(),
                        Some(reason),
                        advance_id,
                    )
                    .await?;
                }
                if let Some(new_cid) = n.cycle_id.as_deref() {
                    write_cycle_scope_event(
                        conn,
                        new_cid,
                        &n.team_id,
                        &n.id,
                        n.number,
                        "added",
                        event_at,
                        Some(&n.estimate),
                        None,
                        Some(&n.status),
                        n.assignee_id.as_deref(),
                        Some(reason),
                        advance_id,
                    )
                    .await?;
                }
                return Ok(());
            }

            let Some(cid) = n.cycle_id.as_deref() else {
                return Ok(());
            };

            if n.archived_at != o.archived_at {
                if n.archived_at.is_some() {
                    write_cycle_scope_event(
                        conn,
                        cid,
                        &n.team_id,
                        &n.id,
                        n.number,
                        "removed",
                        event_at,
                        Some(&n.estimate),
                        Some(&n.estimate),
                        Some(&n.status),
                        n.assignee_id.as_deref(),
                        Some("archived"),
                        advance_id,
                    )
                    .await?;
                } else {
                    write_cycle_scope_event(
                        conn,
                        cid,
                        &n.team_id,
                        &n.id,
                        n.number,
                        "added",
                        event_at,
                        Some(&n.estimate),
                        None,
                        Some(&n.status),
                        n.assignee_id.as_deref(),
                        Some("restored"),
                        advance_id,
                    )
                    .await?;
                }
                return Ok(());
            }

            if n.estimate != o.estimate {
                write_cycle_scope_event(
                    conn,
                    cid,
                    &n.team_id,
                    &n.id,
                    n.number,
                    "estimate",
                    event_at,
                    Some(&n.estimate),
                    Some(&o.estimate),
                    Some(&n.status),
                    n.assignee_id.as_deref(),
                    Some(reason),
                    advance_id,
                )
                .await?;
            }
            if n.status != o.status {
                write_cycle_scope_event(
                    conn,
                    cid,
                    &n.team_id,
                    &n.id,
                    n.number,
                    "state",
                    state_at.max(event_at),
                    Some(&n.estimate),
                    None,
                    Some(&n.status),
                    n.assignee_id.as_deref(),
                    Some(reason),
                    advance_id,
                )
                .await?;
            } else if n.assignee_id != o.assignee_id {
                write_cycle_scope_event(
                    conn,
                    cid,
                    &n.team_id,
                    &n.id,
                    n.number,
                    "assignee",
                    event_at,
                    Some(&n.estimate),
                    None,
                    Some(&n.status),
                    n.assignee_id.as_deref(),
                    Some(reason),
                    advance_id,
                )
                .await?;
            }
            Ok(())
        }
        (None, None) => Ok(()),
    }
}

/// Trigger 3 (`resetTriageClock`):
/// Resets triage clock fields when entering/leaving triage, moving teams, or unarchiving.
#[derive(Debug, Clone)]
pub struct TriageClockFields {
    pub triage_at: Option<i64>,
    pub triage_elapsed_hours: f64,
    pub triage_escalated_at: Option<i64>,
    pub triage_snoozed_at: Option<i64>,
}

pub fn apply_triage_clock_reset(
    old_triage_at: Option<i64>,
    old_team_id: &str,
    old_archived_at: Option<i64>,
    new_team_id: &str,
    new_archived_at: Option<i64>,
    mut fields: TriageClockFields,
) -> TriageClockFields {
    let unarchived = old_archived_at.is_some() && new_archived_at.is_none();
    if fields.triage_at.is_none()
        || old_triage_at.is_none()
        || new_team_id != old_team_id
        || unarchived
    {
        fields.triage_elapsed_hours = 0.0;
        fields.triage_escalated_at = None;
        fields.triage_snoozed_at = None;
        if unarchived && fields.triage_at.is_some() {
            fields.triage_at = Some(now_ms());
        }
    }
    fields
}

/// Trigger 4 (`notificationThread`):
/// Computes canonical `threadKey` and `surfacedAt` for a notification.
pub fn compute_notification_thread(
    notification_id: &str,
    issue_id: Option<&str>,
    created_at: i64,
    old_unsnoozed_at: Option<i64>,
    new_unsnoozed_at: Option<i64>,
    existing_surfaced_at: Option<i64>,
) -> (String, i64) {
    let thread_key = match issue_id {
        Some(iid) if !iid.is_empty() => format!("issue:{iid}"),
        _ => format!("notice:{notification_id}"),
    };
    let surfaced_at = match existing_surfaced_at {
        None => created_at,
        Some(prev) => {
            if new_unsnoozed_at != old_unsnoozed_at {
                new_unsnoozed_at.unwrap_or(prev)
            } else {
                prev
            }
        }
    };
    (thread_key, surfaced_at)
}

/// Trigger 5 (`revokeLinkedProgress` + `clearProgressLink`):
/// Revokes shared progress links on `CustomerRequest` when an Issue, Project, or Customer
/// is archived or deleted. Restoring the target never restores a bearer link.
pub enum ProgressTarget {
    Issue,
    Project,
    Customer,
}

pub async fn revoke_linked_progress(
    conn: &mut PgConnection,
    target: ProgressTarget,
    target_id: &str,
) -> DomainResult<()> {
    let col = match target {
        ProgressTarget::Issue => "issueId",
        ProgressTarget::Project => "projectId",
        ProgressTarget::Customer => "customerId",
    };
    let sql = format!(
        r#"
        UPDATE "CustomerRequest"
        SET "shareDigest" = NULL,
            "shareExpiresAt" = NULL,
            "revision" = "revision" + 1,
            "updatedAt" = $1
        WHERE "shareDigest" IS NOT NULL AND "{col}" = $2
        "#
    );
    sqlx::query(&sql)
        .bind(now_ms())
        .bind(target_id)
        .execute(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(())
}

/// Trigger 5b (`clearProgressLink` on `CustomerRequest` UPDATE):
/// Returns `true` (and callers must clear `shareDigest` / `shareExpiresAt`) when a request is
/// archived, detached, or repointed to a different issue, project, or customer.
#[allow(clippy::too_many_arguments)]
pub fn should_clear_progress_link(
    old_issue_id: Option<&str>,
    new_issue_id: Option<&str>,
    old_project_id: Option<&str>,
    new_project_id: Option<&str>,
    old_customer_id: &str,
    new_customer_id: &str,
    new_archived_at: Option<i64>,
    new_detached_issue_id: Option<&str>,
) -> bool {
    new_archived_at.is_some()
        || new_detached_issue_id.is_some()
        || old_issue_id != new_issue_id
        || old_project_id != new_project_id
        || old_customer_id != new_customer_id
}

/// Trigger 6 (`search_document_vector_update` -> PostgreSQL text search):
/// Keeps `SearchDocumentFts` synchronized on every insert/update of `SearchDocument`.
pub async fn sync_search_document_fts(
    conn: &mut PgConnection,
    doc_id: &str,
    team_id: &str,
    kind: &str,
    title: &str,
    body: &str,
) -> DomainResult<()> {
    sqlx::query(r#"DELETE FROM "SearchDocumentFts" WHERE doc_id = $1"#)
        .bind(doc_id)
        .execute(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        INSERT INTO "SearchDocumentFts" (doc_id, team_id, kind, title, body)
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(doc_id)
    .bind(team_id)
    .bind(kind)
    .bind(title)
    .bind(body)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(())
}

pub async fn remove_search_document_fts(conn: &mut PgConnection, doc_id: &str) -> DomainResult<()> {
    sqlx::query(r#"DELETE FROM "SearchDocumentFts" WHERE doc_id = $1"#)
        .bind(doc_id)
        .execute(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(())
}
