use serde_json::{Value, json};
use sqlx::PgConnection;
use verk_db::{
    CycleIssueSnapshot, CycleScopeContext, Database, record_cycle_scope_change,
    record_issue_workflow_change,
};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::events::{DomainEventRecord, dispatch_domain_event, record_domain_event_tx};

const DEFAULT_LEASE_MINUTES: i64 = 30;

#[derive(sqlx::FromRow)]
struct ClaimIssueRow {
    id: String,
    #[sqlx(rename = "teamId")]
    team_id: String,
    number: i64,
    title: String,
    status: String,
    #[sqlx(rename = "workflowStatusId")]
    workflow_status_id: Option<String>,
    priority: String,
    estimate: String,
    revision: i64,
    #[sqlx(rename = "assigneeId")]
    assignee_id: Option<String>,
    #[sqlx(rename = "cycleId")]
    cycle_id: Option<String>,
    #[sqlx(rename = "archivedAt")]
    archived_at: Option<i64>,
    #[sqlx(rename = "createdAt")]
    created_at: i64,
    #[sqlx(rename = "updatedAt")]
    updated_at: i64,
    #[sqlx(rename = "startedAt")]
    started_at: Option<i64>,
    #[sqlx(rename = "completedAt")]
    completed_at: Option<i64>,
    #[sqlx(rename = "canceledAt")]
    canceled_at: Option<i64>,
}

impl ClaimIssueRow {
    fn cycle_snapshot(&self) -> CycleIssueSnapshot {
        CycleIssueSnapshot {
            id: self.id.clone(),
            team_id: self.team_id.clone(),
            number: self.number,
            cycle_id: self.cycle_id.clone(),
            estimate: self.estimate.clone(),
            status: self.status.clone(),
            assignee_id: self.assignee_id.clone(),
            archived_at: self.archived_at,
            created_at: self.created_at,
            updated_at: self.updated_at,
            started_at: self.started_at,
            completed_at: self.completed_at,
            canceled_at: self.canceled_at,
        }
    }
}

async fn transition_claimed_issue_tx(
    conn: &mut PgConnection,
    actor: &TeamActor,
    issue_id: &str,
    status: &str,
    now: i64,
) -> DomainResult<Option<DomainEventRecord>> {
    let old: ClaimIssueRow = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "number", "title", "status", "workflowStatusId",
               "priority", "estimate", "revision", "assigneeId", "cycleId",
               "archivedAt", "createdAt", "updatedAt", "startedAt", "completedAt", "canceledAt"
        FROM "Issue" WHERE "id" = $1 AND "teamId" = $2
        "#,
    )
    .bind(issue_id)
    .bind(&actor.team_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::not_found("Issue not found"))?;

    let workflow_type = match status {
        "TODO" => "unstarted",
        "IN_PROGRESS" => "started",
        "DONE" => "completed",
        _ => return Err(DomainError::validation("Unsupported claim issue status")),
    };
    let workflow_status_id: Option<String> = sqlx::query_scalar(
        r#"
        SELECT "id" FROM "WorkflowStatus"
        WHERE "teamId" = $1 AND "type" = $2
        ORDER BY "isDefault" DESC, "position" ASC LIMIT 1
        "#,
    )
    .bind(&actor.team_id)
    .bind(workflow_type)
    .fetch_optional(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if old.status == status && old.workflow_status_id == workflow_status_id {
        return Ok(None);
    }

    let started_at = if status == "IN_PROGRESS" && old.started_at.is_none() {
        Some(now)
    } else {
        old.started_at
    };
    let completed_at = if status == "DONE" {
        old.completed_at.or(Some(now))
    } else {
        None
    };
    let canceled_at = None::<i64>;
    let next_revision = old.revision + 1;
    sqlx::query(
        r#"
        UPDATE "Issue"
        SET "status" = $1, "workflowStatusId" = $2, "revision" = $3,
            "startedAt" = $4, "completedAt" = $5, "canceledAt" = $6, "updatedAt" = $7
        WHERE "id" = $8 AND "teamId" = $9 AND "revision" = $10
        "#,
    )
    .bind(status)
    .bind(&workflow_status_id)
    .bind(next_revision)
    .bind(started_at)
    .bind(completed_at)
    .bind(canceled_at)
    .bind(now)
    .bind(issue_id)
    .bind(&actor.team_id)
    .bind(old.revision)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if old.status != status {
        sqlx::query(
            r#"
            INSERT INTO "IssueActivity"
                ("id", "issueId", "actorId", "field", "fromValue", "toValue", "createdAt")
            VALUES ($1, $2, $3, 'status', $4, $5, $6)
            "#,
        )
        .bind(new_id())
        .bind(issue_id)
        .bind(&actor.principal.user_id)
        .bind(&old.status)
        .bind(status)
        .bind(now)
        .execute(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    record_issue_workflow_change(
        &mut *conn,
        issue_id,
        &actor.team_id,
        status,
        workflow_status_id.as_deref(),
        false,
    )
    .await?;
    let mut new_cycle = old.cycle_snapshot();
    new_cycle.status = status.to_string();
    new_cycle.updated_at = now;
    new_cycle.started_at = started_at;
    new_cycle.completed_at = completed_at;
    new_cycle.canceled_at = canceled_at;
    record_cycle_scope_change(
        &mut *conn,
        Some(&old.cycle_snapshot()),
        Some(&new_cycle),
        &CycleScopeContext::default(),
    )
    .await?;

    let event = record_domain_event_tx(
        &mut *conn,
        &actor.team_id,
        Some(&actor.workspace_id),
        "issue.updated",
        Some(&actor.principal.user_id),
        "issue",
        Some(issue_id),
        json!({
            "id": issue_id,
            "number": old.number,
            "title": old.title,
            "status": status,
            "previousStatus": old.status,
            "priority": old.priority,
            "revision": next_revision,
        }),
    )
    .await?;
    Ok(Some(event))
}

/// Lists all active coding-agent claims in the team.
pub async fn list_claims(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let rows: Vec<(String, String, String, i64, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "issueId", "agentUserId", "state", "leaseExpiresAt", "note", "resultUrl", "claimedAt"
        FROM "AgentClaim"
        WHERE "teamId" = $1 AND "state" = 'active' AND "leaseExpiresAt" > $2
        ORDER BY "claimedAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(now)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(issue_id, agent_id, state, expires, note, result_url, claimed)| {
                serde_json::json!({
                    "issueId": issue_id,
                    "agentUserId": agent_id,
                    "state": state,
                    "leaseExpiresAt": ms_to_iso(expires),
                    "note": note,
                    "resultUrl": result_url,
                    "claimedAt": ms_to_iso(claimed),
                })
            },
        )
        .collect())
}

/// Claims an issue for a coding agent (transitions to IN_PROGRESS and holds a lease).
pub async fn claim_issue(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    lease_minutes: Option<i64>,
    note: Option<&str>,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let lease_ms = lease_minutes.unwrap_or(DEFAULT_LEASE_MINUTES).clamp(5, 240) * 60_000;
    let expires = now + lease_ms;

    let mut tx = db.begin_write().await?;
    let existing: Option<(String, String, i64)> = sqlx::query_as(
        r#"SELECT "agentUserId", "state", "leaseExpiresAt" FROM "AgentClaim" WHERE "issueId" = $1"#,
    )
    .bind(&issue.id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((owner, state, exp)) = existing
        && state == "active"
        && exp > now
        && owner != actor.principal.user_id
    {
        let error = DomainError::conflict(
            "Issue is already claimed by another agent",
            Some(issue.revision),
        );
        tx.rollback().await?;
        return Err(error);
    }

    sqlx::query(
        r#"
        INSERT INTO "AgentClaim"
            ("issueId", "teamId", "agentUserId", "state", "leaseExpiresAt", "note", "resultUrl", "claimedAt", "updatedAt")
        VALUES ($1, $2, $3, 'active', $4, $5, '', $6, $7)
        ON CONFLICT ("issueId") DO UPDATE SET
            "agentUserId" = excluded."agentUserId",
            "state" = 'active',
            "leaseExpiresAt" = excluded."leaseExpiresAt",
            "note" = excluded."note",
            "resultUrl" = '',
            "result" = NULL,
            "contextSnapshotId" = NULL,
            "claimedAt" = excluded."claimedAt",
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(&issue.id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(expires)
    .bind(note.unwrap_or(""))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event =
        match transition_claimed_issue_tx(tx.conn(), actor, &issue.id, "IN_PROGRESS", now).await {
            Ok(event) => event,
            Err(error) => {
                tx.rollback().await?;
                return Err(error);
            }
        };
    tx.commit().await?;
    if let Some(event) = event {
        dispatch_domain_event(db, false, &event).await;
    }

    Ok(serde_json::json!({
        "issueId": issue.id,
        "identifier": issue.identifier,
        "agentUserId": actor.principal.user_id,
        "state": "active",
        "leaseExpiresAt": ms_to_iso(expires),
    }))
}

pub async fn heartbeat_claim(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    lease_minutes: Option<i64>,
    note: Option<&str>,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let expires = now + lease_minutes.unwrap_or(DEFAULT_LEASE_MINUTES).clamp(5, 240) * 60_000;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "AgentClaim"
        SET "leaseExpiresAt" = $1, "note" = COALESCE($2, "note"), "updatedAt" = $3
        WHERE "issueId" = $4 AND "teamId" = $5 AND "agentUserId" = $6
          AND "state" = 'active' AND "leaseExpiresAt" > $7
        "#,
    )
    .bind(expires)
    .bind(note)
    .bind(now)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::not_found(
            "Active claim not found for this agent",
        ));
    }
    let event =
        match transition_claimed_issue_tx(tx.conn(), actor, &issue.id, "IN_PROGRESS", now).await {
            Ok(event) => event,
            Err(error) => {
                tx.rollback().await?;
                return Err(error);
            }
        };
    tx.commit().await?;
    if let Some(event) = event {
        dispatch_domain_event(db, false, &event).await;
    }
    Ok(serde_json::json!({
        "issueId": issue.id,
        "leaseExpiresAt": ms_to_iso(expires),
    }))
}

pub async fn release_claim(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    force: bool,
) -> DomainResult<()> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    if force {
        assert_role(actor.role, Role::Admin)?;
    }
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let sql = if force {
        r#"UPDATE "AgentClaim" SET "state" = 'released', "updatedAt" = $1 WHERE "issueId" = $2 AND "teamId" = $3 AND "state" = 'active' AND "leaseExpiresAt" > $4"#
    } else {
        r#"UPDATE "AgentClaim" SET "state" = 'released', "updatedAt" = $1 WHERE "issueId" = $2 AND "teamId" = $3 AND "agentUserId" = $4 AND "state" = 'active' AND "leaseExpiresAt" > $5"#
    };
    let mut q = sqlx::query(sql)
        .bind(now)
        .bind(&issue.id)
        .bind(&actor.team_id);
    if !force {
        q = q.bind(&actor.principal.user_id);
    }
    let res = q
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::not_found(
            "Active claim not found for this agent",
        ));
    }

    let event = match transition_claimed_issue_tx(tx.conn(), actor, &issue.id, "TODO", now).await {
        Ok(event) => event,
        Err(error) => {
            tx.rollback().await?;
            return Err(error);
        }
    };
    tx.commit().await?;
    if let Some(event) = event {
        dispatch_domain_event(db, false, &event).await;
    }
    Ok(())
}

pub async fn submit_claim_result(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    result_url: Option<&str>,
    summary: &str,
    complete: bool,
    force: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    if force {
        assert_role(actor.role, Role::Admin)?;
    }
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let claim_state = if complete { "completed" } else { "released" };
    let sql = if force {
        r#"
        UPDATE "AgentClaim"
        SET "state" = $1, "resultUrl" = $2, "note" = $3, "result" = $4, "updatedAt" = $5
        WHERE "issueId" = $6 AND "teamId" = $7
          AND "state" = 'active' AND "leaseExpiresAt" > $8
        "#
    } else {
        r#"
        UPDATE "AgentClaim"
        SET "state" = $1, "resultUrl" = $2, "note" = $3, "result" = $4, "updatedAt" = $5
        WHERE "issueId" = $6 AND "teamId" = $7 AND "agentUserId" = $8
          AND "state" = 'active' AND "leaseExpiresAt" > $9
        "#
    };
    let result = json!({ "summary": summary, "resultUrl": result_url, "complete": complete });
    let mut q = sqlx::query(sql)
        .bind(claim_state)
        .bind(result_url.unwrap_or(""))
        .bind(summary)
        .bind(result.to_string())
        .bind(now)
        .bind(&issue.id)
        .bind(&actor.team_id);
    if !force {
        q = q.bind(&actor.principal.user_id);
    }
    let res = q
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::not_found(
            "Active claim not found for this agent",
        ));
    }
    let target_status = if complete { "DONE" } else { "TODO" };
    let event =
        match transition_claimed_issue_tx(tx.conn(), actor, &issue.id, target_status, now).await {
            Ok(event) => event,
            Err(error) => {
                tx.rollback().await?;
                return Err(error);
            }
        };
    tx.commit().await?;
    if let Some(event) = event {
        dispatch_domain_event(db, false, &event).await;
    }
    Ok(serde_json::json!({ "ok": true, "issueId": issue.id, "completed": complete }))
}

/// A transaction owns the reservation until the caller commits. Expired
/// reservations get a new id so a delayed worker cannot complete a newer call.
pub enum ToolReceipt {
    Reserved(String),
    Completed(Value),
    IssueCommitted(String, String),
}

pub async fn reserve_tool(
    tx: &mut verk_db::WriteTx,
    team_id: &str,
    tool: &str,
    key: &str,
    args_hash: &str,
) -> DomainResult<ToolReceipt> {
    let now = now_ms();
    let id = new_id();
    let inserted = sqlx::query(
        r#"
        INSERT INTO "ToolIdempotencyKey" AS current
            (id, "teamId", tool, key, "argsHash", "createdAt", "expiresAt")
        VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT ("teamId",tool,key) DO UPDATE SET id=EXCLUDED.id,
            "argsHash"=EXCLUDED."argsHash", "createdAt"=EXCLUDED."createdAt",
            "expiresAt"=EXCLUDED."expiresAt",status='pending',result=NULL
        WHERE current."expiresAt" <= EXCLUDED."createdAt"
    "#,
    )
    .bind(&id)
    .bind(team_id)
    .bind(tool)
    .bind(key)
    .bind(args_hash)
    .bind(now)
    .bind(now + 86_400_000)
    .execute(tx.conn())
    .await
    .map_err(receipt_error)?;
    if inserted.rows_affected() == 1 {
        return Ok(ToolReceipt::Reserved(id));
    }
    let (id, hash, status, result): (String, String, String, Option<String>) = sqlx::query_as(
        r#"SELECT id,"argsHash",status,result FROM "ToolIdempotencyKey"
           WHERE "teamId"=$1 AND tool=$2 AND key=$3"#,
    )
    .bind(team_id)
    .bind(tool)
    .bind(key)
    .fetch_one(tx.conn())
    .await
    .map_err(receipt_error)?;
    if hash != args_hash {
        return Err(DomainError::conflict(
            "Idempotency key reused with different arguments",
            None,
        ));
    }
    match (status.as_str(), result) {
        ("completed", Some(body)) => serde_json::from_str(&body)
            .map(ToolReceipt::Completed)
            .map_err(|_| DomainError::Internal("Unreadable tool receipt".into())),
        ("issue_committed", Some(issue)) => Ok(ToolReceipt::IssueCommitted(id, issue)),
        _ => Err(DomainError::conflict(
            "Tool execution in progress or outcome not confirmed",
            None,
        )),
    }
}

fn receipt_error(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Tool receipt unavailable".into())
}

pub async fn complete_tool(db: &Database, id: &str, result: &Value) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let saved = sqlx::query(
        r#"UPDATE "ToolIdempotencyKey" SET result=$2,status='completed'
        WHERE id=$1 AND status IN ('pending','issue_committed')"#,
    )
    .bind(id)
    .bind(result.to_string())
    .execute(tx.conn())
    .await
    .map_err(receipt_error)?;
    if saved.rows_affected() != 1 {
        // Another client may already have recovered the committed issue.
        let finished:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ToolIdempotencyKey" WHERE id=$1 AND status='completed')"#)
            .bind(id).fetch_one(tx.conn()).await.map_err(receipt_error)?;
        if !finished {
            return Err(DomainError::conflict("Tool reservation expired", None));
        }
    }
    tx.commit().await
}

/// Keep the issue and the replay pointer in the same transaction. A crash
/// before commit rolls back both. After commit a retry can re-read the issue.
pub async fn create_reserved_issue(
    db: &Database,
    mut tx: verk_db::WriteTx,
    actor: &TeamActor,
    input: crate::issues::CreateIssueInput,
    webhook_allow_private: bool,
    receipt: &str,
) -> DomainResult<crate::issues::IssueDto> {
    let (issue, event) = crate::issues::create_issue_tx(&mut tx, actor, input).await?;
    let updated = sqlx::query(r#"UPDATE "ToolIdempotencyKey" SET result=$2,status='issue_committed'
        WHERE id=$1 AND status='pending' AND "teamId"=$3 AND tool IN ('create_issue','save_issue')"#)
        .bind(receipt).bind(&issue).bind(&actor.team_id).execute(tx.conn()).await.map_err(receipt_error)?;
    if updated.rows_affected() != 1 {
        return Err(DomainError::conflict("Tool reservation missing", None));
    }
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;
    crate::issues::get_issue(db, actor, &issue).await
}

// --- Service Accounts & Change Proposals ---

pub async fn create_service_account(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    role: Role,
    scopes: Vec<String>,
) -> DomainResult<Value> {
    actor.principal.require_scope("service-accounts:write")?;
    assert_role(actor.role, Role::Admin)?;
    if role > actor.role {
        return Err(DomainError::forbidden(
            "Cannot create a service account above your role",
        ));
    }
    let name = name.trim();
    if name.is_empty() {
        return Err(DomainError::validation("Service account name is required"));
    }
    if scopes.iter().any(|scope| scope.trim().is_empty()) {
        return Err(DomainError::validation(
            "Service account scopes cannot be empty",
        ));
    }
    let raw = format!("verk_sa_{}", random_token(24));
    let prefix = raw.chars().take(14).collect::<String>();
    let hash = sha256_hex(&raw);
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ServiceAccount"
            ("id", "workspaceId", "name", "role", "scopes", "allowedTeamIds",
             "tokenHash", "tokenPrefix", "createdById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(name)
    .bind(role.as_str())
    .bind(serde_json::to_string(&scopes).unwrap_or_else(|_| "[]".to_string()))
    .bind(serde_json::to_string(&vec![&actor.team_id]).unwrap_or_else(|_| "[]".to_string()))
    .bind(&hash)
    .bind(&prefix)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name,
        "role": role.as_str(),
        "prefix": prefix,
        "token": raw,
    }))
}

type ServiceAccountRow = (
    String,
    String,
    String,
    String,
    String,
    Option<i64>,
    Option<i64>,
    Option<i64>,
    i64,
    i64,
);

fn service_account_value(row: ServiceAccountRow) -> Option<Value> {
    let (id, name, role, scopes, prefix, expires, last_used, revoked, created, updated) = row;
    Some(json!({
        "id": id,
        "name": name,
        "role": role,
        "scopes": serde_json::from_str::<Vec<String>>(&scopes).ok()?,
        "prefix": prefix,
        "expiresAt": expires.map(ms_to_iso),
        "lastUsedAt": last_used.map(ms_to_iso),
        "revokedAt": revoked.map(ms_to_iso),
        "createdAt": ms_to_iso(created),
        "updatedAt": ms_to_iso(updated),
    }))
}

pub async fn list_service_accounts(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("service-accounts:read")?;
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
        String,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "role", "scopes", "tokenPrefix", "expiresAt", "lastUsedAt",
               "revokedAt", "createdAt", "updatedAt", "allowedTeamIds"
        FROM "ServiceAccount" WHERE "workspaceId" = $1 ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .filter_map(
            |(
                id,
                name,
                role,
                scopes,
                prefix,
                expires,
                last_used,
                revoked,
                created,
                updated,
                team_ids,
            )| {
                let allowed = serde_json::from_str::<Vec<String>>(&team_ids).ok()?;
                let row = (
                    id, name, role, scopes, prefix, expires, last_used, revoked, created, updated,
                );
                if allowed.iter().any(|id| id == &actor.team_id) {
                    service_account_value(row)
                } else {
                    None
                }
            },
        )
        .collect())
}

async fn ensure_service_account_team(
    db: &Database,
    actor: &TeamActor,
    account_id: &str,
) -> DomainResult<()> {
    let row: Option<String> = sqlx::query_scalar(
        r#"SELECT "allowedTeamIds" FROM "ServiceAccount" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(account_id)
    .bind(&actor.workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    row.and_then(|value| serde_json::from_str::<Vec<String>>(&value).ok())
        .filter(|ids| ids.iter().any(|id| id == &actor.team_id))
        .ok_or_else(|| DomainError::not_found("Service account not found"))?;
    Ok(())
}

pub async fn update_service_account(
    db: &Database,
    actor: &TeamActor,
    account_id: &str,
    name: Option<&str>,
    role: Option<Role>,
    scopes: Option<Vec<String>>,
) -> DomainResult<Value> {
    actor.principal.require_scope("service-accounts:write")?;
    assert_role(actor.role, Role::Admin)?;
    if role.is_some_and(|requested| requested > actor.role) {
        return Err(DomainError::forbidden(
            "Cannot grant a service account above your role",
        ));
    }
    ensure_service_account_team(db, actor, account_id).await?;
    if name.is_some_and(|value| value.trim().is_empty()) {
        return Err(DomainError::validation("Service account name is required"));
    }
    if scopes
        .as_ref()
        .is_some_and(|values| values.iter().any(|scope| scope.trim().is_empty()))
    {
        return Err(DomainError::validation(
            "Service account scopes cannot be empty",
        ));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ServiceAccount"
        SET "name" = COALESCE($1, "name"), "role" = COALESCE($2, "role"),
            "scopes" = COALESCE($3, "scopes"), "updatedAt" = $4
        WHERE "id" = $5 AND "workspaceId" = $6
        "#,
    )
    .bind(name.map(str::trim))
    .bind(role.map(Role::as_str))
    .bind(
        scopes
            .as_ref()
            .map(|values| serde_json::to_string(values).unwrap_or_else(|_| "[]".to_string())),
    )
    .bind(now)
    .bind(account_id)
    .bind(&actor.workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::not_found("Service account not found"));
    }
    tx.commit().await?;

    let row: ServiceAccountRow = sqlx::query_as(
        r#"
        SELECT "id", "name", "role", "scopes", "tokenPrefix", "expiresAt", "lastUsedAt",
               "revokedAt", "createdAt", "updatedAt"
        FROM "ServiceAccount" WHERE "id" = $1 AND "workspaceId" = $2
        "#,
    )
    .bind(account_id)
    .bind(&actor.workspace_id)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    service_account_value(row).ok_or_else(|| DomainError::Internal("Invalid scopes JSON".into()))
}

pub async fn revoke_service_account(
    db: &Database,
    actor: &TeamActor,
    account_id: &str,
) -> DomainResult<()> {
    actor.principal.require_scope("service-accounts:write")?;
    assert_role(actor.role, Role::Admin)?;
    ensure_service_account_team(db, actor, account_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ServiceAccount" SET "revokedAt" = COALESCE("revokedAt", $1), "updatedAt" = $2
        WHERE "id" = $3 AND "workspaceId" = $4
        "#,
    )
    .bind(now)
    .bind(now)
    .bind(account_id)
    .bind(&actor.workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        tx.rollback().await?;
        return Err(DomainError::not_found("Service account not found"));
    }
    tx.commit().await
}

fn token_estimate(value: &str) -> i64 {
    ((value.chars().count() as i64) + 3) / 4
}

fn truncate_to_tokens(value: &str, tokens: i64) -> String {
    value.chars().take((tokens.max(0) * 4) as usize).collect()
}

pub async fn create_context_snapshot(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
    token_budget: i64,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    if !(256..=128_000).contains(&token_budget) {
        return Err(DomainError::validation(
            "tokenBudget must be between 256 and 128000",
        ));
    }

    let filter = match kind {
        "team" if target_id == actor.team_id => crate::issues::ListIssuesFilter::default(),
        "project" => {
            let exists: Option<i64> = sqlx::query_scalar(
                r#"SELECT 1::bigint FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
            )
            .bind(target_id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if exists.is_none() {
                return Err(DomainError::not_found("Snapshot project target not found"));
            }
            crate::issues::ListIssuesFilter {
                project_id: Some(target_id.to_string()),
                ..Default::default()
            }
        }
        "cycle" => {
            let exists: Option<i64> = sqlx::query_scalar(
                r#"SELECT 1::bigint FROM "Cycle" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
            )
            .bind(target_id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if exists.is_none() {
                return Err(DomainError::not_found("Snapshot cycle target not found"));
            }
            crate::issues::ListIssuesFilter {
                cycle_id: Some(target_id.to_string()),
                ..Default::default()
            }
        }
        "issue" => {
            let issue = crate::issues::get_issue(db, actor, target_id).await?;
            let mut md = format!("# Context Snapshot (issue: {})\n\n", issue.id);
            let content = format!(
                "## {}: {}\n\nStatus: {}\nPriority: {}\nRevision: {}\n\n{}\n",
                issue.identifier,
                issue.title,
                issue.status,
                issue.priority,
                issue.revision,
                issue.description
            );
            let remaining = token_budget - token_estimate(&md);
            let included = truncate_to_tokens(&content, remaining);
            md.push_str(&included);
            let item_hash = sha256_hex(&content);
            return persist_context_snapshot(
                db,
                actor,
                kind,
                &issue.id,
                token_budget,
                md,
                vec![SnapshotItem {
                    source_type: "issue".into(),
                    source_id: issue.id.clone(),
                    revision: Some(issue.revision.to_string()),
                    content_hash: item_hash,
                    reason: "requested issue".into(),
                    token_estimate: token_estimate(&included),
                    elided: included.chars().count() < content.chars().count(),
                    content: included,
                }],
            )
            .await;
        }
        "team" => {
            return Err(DomainError::validation(
                "A team snapshot targetId must match the authenticated team",
            ));
        }
        _ => {
            return Err(DomainError::validation(
                "Snapshot kind must be team, project, cycle, or issue",
            ));
        }
    };
    let issues = crate::issues::list_issues(
        db,
        actor,
        crate::issues::ListIssuesFilter {
            limit: Some(50),
            ..filter
        },
    )
    .await?;
    let mut md = format!("# Context Snapshot ({kind}: {target_id})\n\n");
    let mut items = Vec::with_capacity(issues.len());
    for issue in issues {
        let content = format!(
            "- **{}** [{} / {} / r{}]: {}\n  {}\n",
            issue.identifier,
            issue.status,
            issue.priority,
            issue.revision,
            issue.title,
            issue.description.replace('\n', " ")
        );
        let remaining = token_budget - token_estimate(&md);
        let included = truncate_to_tokens(&content, remaining);
        md.push_str(&included);
        items.push(SnapshotItem {
            source_type: "issue".into(),
            source_id: issue.id,
            revision: Some(issue.revision.to_string()),
            content_hash: sha256_hex(&content),
            reason: format!("included by {kind} target"),
            token_estimate: token_estimate(&included),
            elided: included.chars().count() < content.chars().count(),
            content: included,
        });
    }
    persist_context_snapshot(db, actor, kind, target_id, token_budget, md, items).await
}

struct SnapshotItem {
    source_type: String,
    source_id: String,
    revision: Option<String>,
    content_hash: String,
    reason: String,
    token_estimate: i64,
    elided: bool,
    content: String,
}

async fn persist_context_snapshot(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
    token_budget: i64,
    md: String,
    items: Vec<SnapshotItem>,
) -> DomainResult<Value> {
    let id = new_id();
    let now = now_ms();
    let content_hash = sha256_hex(&md);
    let token_estimate = token_estimate(&md);
    let manifest_items: Vec<Value> = items
        .iter()
        .enumerate()
        .map(|(rank, item)| {
            json!({
                "rank": rank,
                "sourceType": item.source_type,
                "sourceId": item.source_id,
                "revision": item.revision,
                "contentHash": item.content_hash,
                "tokenEstimate": item.token_estimate,
                "elided": item.elided,
            })
        })
        .collect();
    let manifest = json!({ "kind": kind, "targetId": target_id, "items": manifest_items });

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ContextSnapshot"
            ("id", "teamId", "workspaceId", "kind", "targetId", "createdById",
             "tokenBudget", "tokenEstimate", "contentHash", "manifest", "markdown", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(kind)
    .bind(target_id)
    .bind(&actor.principal.user_id)
    .bind(token_budget)
    .bind(token_estimate)
    .bind(&content_hash)
    .bind(manifest.to_string())
    .bind(&md)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for (rank, item) in items.iter().enumerate() {
        sqlx::query(
            r#"
            INSERT INTO "ContextSnapshotItem"
                ("id", "snapshotId", "rank", "sourceType", "sourceId", "revisionId",
                 "contentHash", "reason", "tokenEstimate", "elided", "content")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            "#,
        )
        .bind(new_id())
        .bind(&id)
        .bind(rank as i64)
        .bind(&item.source_type)
        .bind(&item.source_id)
        .bind(&item.revision)
        .bind(&item.content_hash)
        .bind(&item.reason)
        .bind(item.token_estimate)
        .bind(i64::from(item.elided))
        .bind(&item.content)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "kind": kind,
        "targetId": target_id,
        "contentHash": content_hash,
        "tokenBudget": token_budget,
        "tokenEstimate": token_estimate,
        "manifest": manifest,
        "markdown": md,
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn get_context_snapshot(
    db: &Database,
    actor: &TeamActor,
    snapshot_id: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let row: Option<(
        String,
        String,
        String,
        i64,
        i64,
        String,
        String,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "kind", "targetId", "tokenBudget", "tokenEstimate", "contentHash",
                   "manifest", COALESCE("markdown", ''), "createdAt"
            FROM "ContextSnapshot" s WHERE s."id" = $1 AND s."teamId" = $2
            AND NOT EXISTS (
                SELECT 1 FROM "ContextSnapshotItem" item
                LEFT JOIN "Issue" i ON i."id"=item."sourceId" AND i."teamId"=s."teamId"
                WHERE item."snapshotId"=s."id" AND item."sourceType"='issue'
                  AND (i."id" IS NULL OR (i."visibility"='RESTRICTED' AND NOT $3
                    AND i."creatorId" != $4 AND coalesce(i."assigneeId", '') != $5))
            )
            "#,
    )
    .bind(snapshot_id)
    .bind(&actor.team_id)
    .bind(actor.role >= Role::Admin)
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (id, kind, target_id, budget, estimate, hash, manifest, markdown, created) =
        row.ok_or_else(|| DomainError::not_found("Context snapshot not found"))?;
    let item_rows: Vec<(
        i64,
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        i64,
        i64,
        Option<String>,
    )> = sqlx::query_as(
        r#"
            SELECT "rank", "sourceType", "sourceId", "revisionId", "contentHash", "reason",
                   "tokenEstimate", "elided", "content"
            FROM "ContextSnapshotItem" WHERE "snapshotId" = $1 ORDER BY "rank" ASC
            "#,
    )
    .bind(&id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let items: Vec<Value> = item_rows
        .into_iter()
        .map(
            |(
                rank,
                source_type,
                source_id,
                revision,
                content_hash,
                reason,
                tokens,
                elided,
                content,
            )| {
                json!({
                    "rank": rank,
                    "sourceType": source_type,
                    "sourceId": source_id,
                    "revision": revision,
                    "contentHash": content_hash,
                    "reason": reason,
                    "tokenEstimate": tokens,
                    "elided": elided != 0,
                    "content": content,
                })
            },
        )
        .collect();
    Ok(json!({
        "id": id,
        "kind": kind,
        "targetId": target_id,
        "tokenBudget": budget,
        "tokenEstimate": estimate,
        "contentHash": hash,
        "manifest": serde_json::from_str::<Value>(&manifest).unwrap_or(Value::Null),
        "markdown": markdown,
        "items": items,
        "createdAt": ms_to_iso(created),
    }))
}
