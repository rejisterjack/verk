use serde_json::{Value, json};
use sqlx::SqliteConnection;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::issues::{UpdateIssueInput, get_issue, update_issue};

// --- Approval Policies & Change Proposals ---

fn issue_update_from_proposal(
    payload: &Value,
    base_revision: i64,
) -> DomainResult<(String, UpdateIssueInput)> {
    let issue_id = payload
        .get("issueId")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| DomainError::validation("issue.update payload requires issueId"))?;
    let mut changes = payload
        .get("changes")
        .cloned()
        .unwrap_or_else(|| payload.clone());
    let object = changes
        .as_object_mut()
        .ok_or_else(|| DomainError::validation("issue.update changes must be an object"))?;
    object.remove("issueId");
    object.remove("baseRevision");
    if object.is_empty() {
        return Err(DomainError::validation(
            "issue.update requires at least one changed field",
        ));
    }
    const ALLOWED_FIELDS: &[&str] = &[
        "title",
        "description",
        "status",
        "workflowStatusId",
        "priority",
        "priorityValue",
        "estimate",
        "dueDate",
        "startDate",
        "visibility",
        "order",
        "assigneeId",
        "cycleId",
        "projectId",
        "parentId",
        "labelIds",
    ];
    if let Some(field) = object
        .keys()
        .find(|field| !ALLOWED_FIELDS.contains(&field.as_str()))
    {
        return Err(DomainError::validation(format!(
            "Unsupported issue update field: {field}"
        )));
    }
    let mut input: UpdateIssueInput = serde_json::from_value(changes)
        .map_err(|error| DomainError::validation(format!("Invalid issue update: {error}")))?;
    input.revision = Some(base_revision);
    Ok((issue_id.to_string(), input))
}

pub async fn list_proposals(
    db: &Database,
    actor: &TeamActor,
    status_filter: Option<&str>,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    // Filter before LIMIT so private proposals cannot obscure the review queue.
    // Older clients could submit an issue key as well as the canonical ID.
    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<i64>,
        Option<String>,
        i64,
        i64,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT p."id",p."kind",p."status",p."reason",p."payload",p."baseRevision",
               p."lastError",p."createdAt",i."number",i."title",i."revision"
        FROM "ChangeProposal" p
        JOIN "Issue" i ON i."teamId"=p."teamId"
            AND json_extract(p."payload",'$.issueId') IN (i."id", ? || '-' || i."number")
        WHERE p."workspaceId"=? AND p."teamId"=? AND p."kind"='issue.update'
          AND (? IS NULL OR p."status"=upper(?))
          AND (i."visibility"='TEAM' OR ? OR i."creatorId"=? OR i."assigneeId"=?)
        ORDER BY p."createdAt" DESC, p."id" LIMIT 100
        "#,
    )
    .bind(&actor.team_key)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(status_filter)
    .bind(status_filter)
    .bind(actor.role >= Role::Admin)
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|_| DomainError::Internal("Could not load change proposals".into()))?;

    Ok(rows.into_iter().map(
        |(id, kind, status, reason, payload, base_revision, last_error, created, number, title, revision)| {
            json!({
                "id": id, "kind": kind, "status": status, "reason": reason,
                "payload": serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null),
                "baseRevision": base_revision, "lastError": last_error, "createdAt": ms_to_iso(created),
                "issue": { "identifier": format!("{}-{number}",actor.team_key), "title": title, "revision": revision }
            })
        }).collect())
}

pub async fn create_proposal(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    payload: Value,
    reason: Option<&str>,
    base_revision: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    if kind != "issue.update" {
        return Err(DomainError::validation(
            "Only issue.update proposals are currently executable",
        ));
    }
    let base_revision = base_revision
        .or_else(|| payload.get("baseRevision").and_then(Value::as_i64))
        .ok_or_else(|| DomainError::validation("issue.update requires baseRevision"))?;
    let (issue_id, _) = issue_update_from_proposal(&payload, base_revision)?;
    let issue = get_issue(db, actor, &issue_id).await?;
    if issue.revision != base_revision {
        return Err(DomainError::conflict(
            format!(
                "Revision mismatch: expected {base_revision}, current is {}",
                issue.revision
            ),
            Some(issue.revision),
        ));
    }
    // Bind review to the resolved issue even if the human-readable key changes later.
    let mut payload = payload;
    payload["issueId"] = json!(issue.id);
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ChangeProposal"
            ("id", "workspaceId", "teamId", "proposedById", "kind", "payload", "status",
             "reason", "baseRevision", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(kind)
    .bind(payload.to_string())
    .bind(reason)
    .bind(base_revision)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "kind": kind,
        "status": "PENDING",
        "baseRevision": base_revision,
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn review_proposal(
    db: &Database,
    actor: &TeamActor,
    proposal_id: &str,
    decision: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Admin)?;
    let approve = match decision.to_uppercase().as_str() {
        "APPROVE" | "APPROVED" => true,
        "REJECT" | "REJECTED" => false,
        _ => {
            return Err(DomainError::validation(
                "Decision must be APPROVED or REJECTED",
            ));
        }
    };
    let proposal: Option<(String, String, Option<i64>, String)> = sqlx::query_as(
        r#"
        SELECT "kind", "payload", "baseRevision", "status"
        FROM "ChangeProposal"
        WHERE "id" = ? AND "workspaceId" = ? AND "teamId" = ?
        "#,
    )
    .bind(proposal_id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (kind, payload_json, base_revision, current_status) =
        proposal.ok_or_else(|| DomainError::not_found("Proposal not found"))?;
    if current_status != "PENDING" {
        return Err(DomainError::conflict(
            format!("Proposal is already {current_status}"),
            None,
        ));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ChangeProposal"
        SET "status" = ?, "reviewedById" = ?, "reviewedAt" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "workspaceId" = ? AND "teamId" = ? AND "status" = 'PENDING'
        "#,
    )
    .bind(if approve { "APPROVED" } else { "REJECTED" })
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .bind(proposal_id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::conflict("Proposal is no longer pending", None));
    }
    tx.commit().await?;
    if !approve {
        return Ok(json!({ "id": proposal_id, "status": "REJECTED" }));
    }

    let execution = async {
        if kind != "issue.update" {
            return Err(DomainError::validation("Unsupported proposal kind"));
        }
        let payload: Value = serde_json::from_str(&payload_json)
            .map_err(|_| DomainError::validation("Invalid proposal payload"))?;
        let base_revision = base_revision
            .ok_or_else(|| DomainError::validation("issue.update requires baseRevision"))?;
        let (issue_id, input) = issue_update_from_proposal(&payload, base_revision)?;
        update_issue(db, actor, &issue_id, input, false).await
    }
    .await;

    let finished = now_ms();
    let (status, error) = match execution {
        Ok(_) => ("APPLIED", None),
        Err(error) => ("FAILED", Some(error.to_string())),
    };
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "ChangeProposal"
        SET "status" = ?, "appliedAt" = ?, "lastError" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "workspaceId" = ? AND "teamId" = ? AND "status" = 'APPROVED'
        "#,
    )
    .bind(status)
    .bind((status == "APPLIED").then_some(finished))
    .bind(&error)
    .bind(finished)
    .bind(proposal_id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": proposal_id, "status": status, "error": error }))
}

const DEFAULT_IMPORT_RUN_RETENTION_DAYS: i64 = 180;
const MAX_IMPORT_RUNS_PER_SWEEP: i64 = 500;

fn import_run_retention_days(retention: Option<&str>) -> i64 {
    retention
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|value| value.get("importRuns").and_then(Value::as_i64))
        .filter(|days| (1..=3650).contains(days))
        .unwrap_or(DEFAULT_IMPORT_RUN_RETENTION_DAYS)
}

async fn prune_finished_import_runs(
    conn: &mut SqliteConnection,
    workspace_id: Option<&str>,
    cutoff: i64,
) -> DomainResult<u64> {
    let result = sqlx::query(
        r#"
        DELETE FROM "ImportRun"
        WHERE "id" IN (
            SELECT r."id"
            FROM "ImportRun" r
            JOIN "Team" t ON t."id" = r."teamId"
            WHERE (
                (? IS NOT NULL AND t."workspaceId" = ?)
                OR
                (? IS NULL AND NOT EXISTS (
                    SELECT 1 FROM "WorkspaceControl" c
                    WHERE c."workspaceId" = t."workspaceId"
                ))
            )
              AND r."status" IN ('failed', 'partial', 'completed', 'cancelled')
              AND COALESCE(r."finishedAt", r."updatedAt") < ?
              AND r."updatedAt" < ?
              AND NOT EXISTS (SELECT 1 FROM "ImportCheckpoint" c WHERE c."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "ImportManifest" m WHERE m."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "DeferredEdge" d WHERE d."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "ReconciliationItem" i WHERE i."runId" = r."id")
            ORDER BY r."updatedAt" ASC
            LIMIT ?
        )
        "#,
    )
    .bind(workspace_id)
    .bind(workspace_id)
    .bind(workspace_id)
    .bind(cutoff)
    .bind(cutoff)
    .bind(MAX_IMPORT_RUNS_PER_SWEEP)
    .execute(conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(result.rows_affected())
}

/// Enforces import-run retention without touching workspaces under a future recovery hold.
/// Runs referenced by a checkpoint, manifest, deferred edge, or reconciliation item are retained.
pub async fn enforce_retention(db: &Database, now: i64) -> DomainResult<Value> {
    let controls: Vec<(String, Option<String>, Option<i64>)> = sqlx::query_as(
        r#"SELECT "workspaceId", "retention", "recoveryHoldUntil" FROM "WorkspaceControl""#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut held_workspaces = 0_u64;
    let mut pruned_import_runs = 0_u64;
    let mut tx = db.begin_write().await?;
    for (workspace_id, retention, recovery_hold_until) in controls {
        if recovery_hold_until.is_some_and(|until| until > now) {
            held_workspaces += 1;
            continue;
        }
        let days = import_run_retention_days(retention.as_deref());
        let cutoff = now - days * 86_400_000;
        pruned_import_runs +=
            prune_finished_import_runs(tx.conn(), Some(&workspace_id), cutoff).await?;
    }
    let default_cutoff = now - DEFAULT_IMPORT_RUN_RETENTION_DAYS * 86_400_000;
    pruned_import_runs += prune_finished_import_runs(tx.conn(), None, default_cutoff).await?;
    tx.commit().await?;

    Ok(json!({
        "prunedImportRuns": pruned_import_runs,
        "heldWorkspaces": held_workspaces,
    }))
}

// --- Insight Reports & Dashboards ---

pub async fn list_insight_reports(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "measure", "dimension", "filter", "createdAt"
        FROM "InsightReport"
        WHERE "teamId" = ? AND ("shared" = 1 OR "ownerId" = ?)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, measure, dimension, filter, created)| {
            json!({
                "id": id, "name": name, "measure": measure,
                "dimension": dimension, "filter": filter, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_insight_report(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    measure: &str,
    dimension: &str,
    filter: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "InsightReport"
            ("id", "teamId", "ownerId", "name", "measure", "dimension", "filter", "shared", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(measure)
    .bind(dimension)
    .bind(filter.unwrap_or(""))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "measure": measure, "dimension": dimension }))
}

pub async fn list_dashboards(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "shared", "createdAt"
        FROM "Dashboard"
        WHERE "teamId" = ? AND ("shared" = 1 OR "ownerId" = ?)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, shared, created)| {
            json!({ "id": id, "name": name, "shared": shared != 0, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_dashboard(db: &Database, actor: &TeamActor, name: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Dashboard" ("id", "teamId", "ownerId", "name", "shared", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, 1, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "shared": true }))
}
