use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

const DEFAULT_LEASE_MINUTES: i64 = 30;

/// Lists all active coding-agent claims in the team.
pub async fn list_claims(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let now = now_ms();
    let rows: Vec<(String, String, String, i64, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "issueId", "agentUserId", "state", "leaseExpiresAt", "note", "resultUrl", "claimedAt"
        FROM "AgentClaim"
        WHERE "teamId" = ? AND "state" = 'active' AND "leaseExpiresAt" > ?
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
    assert_role(actor.role, Role::Member)?;
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let lease_ms = lease_minutes.unwrap_or(DEFAULT_LEASE_MINUTES).clamp(5, 240) * 60_000;
    let expires = now + lease_ms;

    let mut tx = db.begin_write().await?;
    let existing: Option<(String, String, i64)> = sqlx::query_as(
        r#"SELECT "agentUserId", "state", "leaseExpiresAt" FROM "AgentClaim" WHERE "issueId" = ?"#,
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
        return Err(DomainError::conflict(
            "Issue is already claimed by another agent",
            Some(issue.revision),
        ));
    }

    sqlx::query(
        r#"
        INSERT INTO "AgentClaim"
            ("issueId", "teamId", "agentUserId", "state", "leaseExpiresAt", "note", "resultUrl", "claimedAt", "updatedAt")
        VALUES (?, ?, ?, 'active', ?, ?, '', ?, ?)
        ON CONFLICT ("issueId") DO UPDATE SET
            "agentUserId" = excluded."agentUserId",
            "state" = 'active',
            "leaseExpiresAt" = excluded."leaseExpiresAt",
            "note" = excluded."note",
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

    let _ = sqlx::query(
        r#"
        UPDATE "Issue"
        SET "status" = 'IN_PROGRESS', "startedAt" = COALESCE("startedAt", ?),
            "revision" = "revision" + 1, "updatedAt" = ?
        WHERE "id" = ?
        "#,
    )
    .bind(now)
    .bind(now)
    .bind(&issue.id)
    .execute(tx.conn())
    .await;

    tx.commit().await?;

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
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let expires = now + lease_minutes.unwrap_or(DEFAULT_LEASE_MINUTES).clamp(5, 240) * 60_000;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "AgentClaim"
        SET "leaseExpiresAt" = ?, "note" = COALESCE(?, "note"), "updatedAt" = ?
        WHERE "issueId" = ? AND "agentUserId" = ? AND "state" = 'active'
        "#,
    )
    .bind(expires)
    .bind(note)
    .bind(now)
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found(
            "Active claim not found for this agent",
        ));
    }
    tx.commit().await?;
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
    if force {
        assert_role(actor.role, Role::Admin)?;
    }
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let sql = if force {
        r#"UPDATE "AgentClaim" SET "state" = 'released', "updatedAt" = ? WHERE "issueId" = ? AND "teamId" = ?"#
    } else {
        r#"UPDATE "AgentClaim" SET "state" = 'released', "updatedAt" = ? WHERE "issueId" = ? AND "teamId" = ? AND "agentUserId" = ?"#
    };
    let mut q = sqlx::query(sql)
        .bind(now)
        .bind(&issue.id)
        .bind(&actor.team_id);
    if !force {
        q = q.bind(&actor.principal.user_id);
    }
    q.execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let _ = sqlx::query(
        r#"UPDATE "Issue" SET "status" = 'TODO', "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ?"#,
    )
    .bind(now)
    .bind(&issue.id)
    .execute(tx.conn())
    .await;

    tx.commit().await?;
    Ok(())
}

pub async fn submit_claim_result(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    result_url: Option<&str>,
    summary: &str,
    complete: bool,
) -> DomainResult<Value> {
    let issue = crate::issues::get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "AgentClaim"
        SET "state" = 'completed', "resultUrl" = ?, "note" = ?, "updatedAt" = ?
        WHERE "issueId" = ? AND "teamId" = ?
        "#,
    )
    .bind(result_url.unwrap_or(""))
    .bind(summary)
    .bind(now)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if complete {
        let _ = sqlx::query(
            r#"UPDATE "Issue" SET "status" = 'DONE', "completedAt" = ?, "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ?"#,
        )
        .bind(now)
        .bind(now)
        .bind(&issue.id)
        .execute(tx.conn())
        .await;
    }
    tx.commit().await?;
    Ok(serde_json::json!({ "ok": true, "issueId": issue.id, "completed": complete }))
}

/// Checks or stores an MCP tool idempotency record (`ToolIdempotencyKey`).
pub async fn check_tool_idempotency(
    db: &Database,
    team_id: &str,
    tool: &str,
    key: &str,
    args_hash: &str,
) -> DomainResult<Option<Value>> {
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "argsHash", "status", "result"
        FROM "ToolIdempotencyKey"
        WHERE "teamId" = ? AND "tool" = ? AND "key" = ? AND "expiresAt" > ?
        "#,
    )
    .bind(team_id)
    .bind(tool)
    .bind(key)
    .bind(now_ms())
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((stored_hash, status, result)) = row {
        if stored_hash != args_hash {
            return Err(DomainError::conflict(
                "Idempotency key reused with different arguments",
                None,
            ));
        }
        if status == "completed"
            && let Some(res_str) = result
        {
            return Ok(serde_json::from_str(&res_str).ok());
        }
    }
    Ok(None)
}

pub async fn save_tool_idempotency(
    db: &Database,
    team_id: &str,
    tool: &str,
    key: &str,
    args_hash: &str,
    result: &Value,
) -> DomainResult<()> {
    let now = now_ms();
    let expires = now + 24 * 60 * 60 * 1000;
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(
        r#"
        INSERT OR REPLACE INTO "ToolIdempotencyKey"
            ("id", "teamId", "tool", "key", "argsHash", "status", "result", "createdAt", "expiresAt")
        VALUES (?, ?, ?, ?, ?, 'completed', ?, ?, ?)
        "#,
    )
    .bind(new_id())
    .bind(team_id)
    .bind(tool)
    .bind(key)
    .bind(args_hash)
    .bind(result.to_string())
    .bind(now)
    .bind(expires)
    .execute(tx.conn())
    .await;
    tx.commit().await?;
    Ok(())
}

// --- Service Accounts & Change Proposals ---

pub async fn create_service_account(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    role: Role,
    scopes: Vec<String>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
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
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(name.trim())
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
        "name": name.trim(),
        "role": role.as_str(),
        "prefix": prefix,
        "token": raw,
    }))
}

pub async fn create_context_snapshot(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    target_id: &str,
    token_budget: i64,
) -> DomainResult<Value> {
    let issues = crate::issues::list_issues(
        db,
        actor,
        crate::issues::ListIssuesFilter {
            limit: Some(50),
            ..Default::default()
        },
    )
    .await?;

    let mut md = format!("# Context Snapshot ({kind}: {target_id})\n\n");
    for i in &issues {
        md.push_str(&format!(
            "- **{}** [{} / {}]: {}\n",
            i.identifier, i.status, i.priority, i.title
        ));
    }
    let id = new_id();
    let now = now_ms();
    let content_hash = sha256_hex(&md);
    let token_estimate = (md.len() / 4) as i64;
    let manifest =
        serde_json::json!({ "kind": kind, "targetId": target_id, "issueCount": issues.len() });

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ContextSnapshot"
            ("id", "teamId", "workspaceId", "kind", "targetId", "createdById",
             "tokenBudget", "tokenEstimate", "contentHash", "manifest", "markdown", "createdAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "kind": kind,
        "targetId": target_id,
        "contentHash": content_hash,
        "tokenBudget": token_budget,
        "tokenEstimate": token_estimate,
        "markdown": md,
        "createdAt": ms_to_iso(now),
    }))
}
