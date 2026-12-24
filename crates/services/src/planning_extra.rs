use serde_json::{Value, json};
use verk_db::{CycleIssueSnapshot, CycleScopeContext, Database, record_cycle_scope_change};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    parse_iso_to_ms,
};

use crate::events::{dispatch_domain_event, record_domain_event_tx};

// --- Cycle lifecycle: activate, pause, resume, advance (rollover) ---

pub async fn set_cycle_active(
    db: &Database,
    actor: &TeamActor,
    cycle_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"UPDATE "Cycle" SET "isActive" = 0 WHERE "teamId" = ?"#)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let res = sqlx::query(
        r#"UPDATE "Cycle" SET "isActive" = 1, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(now)
    .bind(cycle_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Cycle not found"));
    }
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "cycle.activated",
        Some(&actor.principal.user_id),
        "cycle",
        Some(cycle_id),
        json!({ "cycleId": cycle_id }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(json!({ "id": cycle_id, "isActive": true }))
}

pub async fn pause_or_resume_cycle(
    db: &Database,
    actor: &TeamActor,
    cycle_id: &str,
    pause: bool,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let row: Option<(Option<i64>, i64)> = sqlx::query_as(
        r#"SELECT "pausedAt", "pausedMs" FROM "Cycle" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(cycle_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((paused_at, paused_ms)) = row else {
        return Err(DomainError::not_found("Cycle not found"));
    };

    if pause {
        sqlx::query(r#"UPDATE "Cycle" SET "pausedAt" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(now)
            .bind(now)
            .bind(cycle_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    } else {
        let extra = paused_at.map(|p| (now - p).max(0)).unwrap_or(0);
        sqlx::query(
            r#"UPDATE "Cycle" SET "pausedAt" = NULL, "pausedMs" = ?, "updatedAt" = ? WHERE "id" = ?"#,
        )
        .bind(paused_ms + extra)
        .bind(now)
        .bind(cycle_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    let ev_type = if pause {
        "cycle.paused"
    } else {
        "cycle.resumed"
    };
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        ev_type,
        Some(&actor.principal.user_id),
        "cycle",
        Some(cycle_id),
        json!({ "cycleId": cycle_id }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(json!({ "id": cycle_id, "paused": pause }))
}

/// Advances a cycle: completes the source cycle, creates/activates the next cycle,
/// carries unfinished issues over, writes `CycleRollover` + `CycleScopeEvent` rows with `advanceId`.
pub async fn advance_cycle(
    db: &Database,
    actor: &TeamActor,
    source_cycle_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let advance_id = new_id();

    let mut tx = db.begin_write().await?;
    let source: Option<(String, i64, i64, Option<i64>)> = sqlx::query_as(
        r#"SELECT "name", "startDate", "endDate", "number" FROM "Cycle" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(source_cycle_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((_sname, start_ms, end_ms, snum)) = source else {
        return Err(DomainError::not_found("Source cycle not found"));
    };

    let duration = (end_ms - start_ms).max(7 * 86_400_000);
    let next_num = snum.unwrap_or(1) + 1;
    let target_id = new_id();
    let next_start = end_ms;
    let next_end = end_ms + duration;

    sqlx::query(
        r#"UPDATE "Cycle" SET "isActive" = 0, "completedAt" = ?, "updatedAt" = ? WHERE "id" = ?"#,
    )
    .bind(now)
    .bind(now)
    .bind(source_cycle_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        INSERT INTO "Cycle"
            ("id", "teamId", "name", "number", "startDate", "endDate", "isActive",
             "exceptionDates", "generated", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 1, '[]', 1, ?, ?)
        "#,
    )
    .bind(&target_id)
    .bind(&actor.team_id)
    .bind(format!("Cycle {next_num}"))
    .bind(next_num)
    .bind(next_start)
    .bind(next_end)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Carry incomplete issues forward
    let unfinished: Vec<(String, i64, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "number", "estimate", "status", "assigneeId", "createdAt"
        FROM "Issue"
        WHERE "cycleId" = ? AND "archivedAt" IS NULL AND "status" NOT IN ('DONE', 'CANCELLED')
        "#,
    )
    .bind(source_cycle_id)
    .fetch_all(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut carried_ids = Vec::with_capacity(unfinished.len());
    let ctx = CycleScopeContext {
        advance_id: Some(advance_id.clone()),
        override_reason: Some("rollover".to_string()),
        replaying: false,
    };

    for (iid, num, est, st, assignee, created) in unfinished {
        sqlx::query(
            r#"UPDATE "Issue" SET "cycleId" = ?, "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ?"#,
        )
        .bind(&target_id)
        .bind(now)
        .bind(&iid)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        let old_snap = CycleIssueSnapshot {
            id: iid.clone(),
            team_id: actor.team_id.clone(),
            number: num,
            cycle_id: Some(source_cycle_id.to_string()),
            estimate: est.clone(),
            status: st.clone(),
            assignee_id: assignee.clone(),
            archived_at: None,
            created_at: created,
            updated_at: now,
            started_at: None,
            completed_at: None,
            canceled_at: None,
        };
        let mut new_snap = old_snap.clone();
        new_snap.cycle_id = Some(target_id.clone());
        record_cycle_scope_change(tx.conn(), Some(&old_snap), Some(&new_snap), &ctx).await?;
        carried_ids.push(iid);
    }

    sqlx::query(
        r#"
        INSERT INTO "CycleRollover"
            ("id", "sourceCycleId", "targetCycleId", "teamId", "kind", "policy", "at",
             "carriedIssueIds", "droppedIssueIds", "closedIssueIds")
        VALUES (?, ?, ?, ?, 'advance', 'carry', ?, ?, '[]', '[]')
        "#,
    )
    .bind(&advance_id)
    .bind(source_cycle_id)
    .bind(&target_id)
    .bind(&actor.team_id)
    .bind(now)
    .bind(serde_json::to_string(&carried_ids).unwrap_or_else(|_| "[]".to_string()))
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "cycle.advanced",
        Some(&actor.principal.user_id),
        "cycle",
        Some(source_cycle_id),
        json!({
            "cycleId": source_cycle_id,
            "targetCycleId": target_id,
            "advanceId": advance_id,
            "carried": carried_ids.len(),
        }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;

    Ok(json!({
        "advanceId": advance_id,
        "sourceCycleId": source_cycle_id,
        "targetCycleId": target_id,
        "carried": carried_ids.len(),
    }))
}

// --- Project Milestones, Updates, Dependencies & Phase Gates ---

pub async fn list_project_milestones(db: &Database, project_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, Option<i64>, i64, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "targetDate", "sortOrder", "phaseId"
        FROM "Milestone" WHERE "projectId" = ? ORDER BY "sortOrder" ASC, "createdAt" ASC
        "#,
    )
    .bind(project_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, target, order, phase)| {
            json!({
                "id": id, "name": name, "targetDate": target.map(ms_to_iso),
                "sortOrder": order, "phaseId": phase,
            })
        })
        .collect())
}

pub async fn create_project_milestone(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    name: &str,
    target_date: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let target_ms = target_date.and_then(parse_iso_to_ms);
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Milestone" ("id", "projectId", "name", "targetDate", "sortOrder", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, 0, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(name.trim())
    .bind(target_ms)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "targetDate": target_ms.map(ms_to_iso) }))
}

pub async fn create_project_update(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    body: &str,
    health: Option<&str>,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let h = match health.unwrap_or("ON_TRACK").to_uppercase().as_str() {
        "AT_RISK" => "AT_RISK",
        "OFF_TRACK" => "OFF_TRACK",
        _ => "ON_TRACK",
    };
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ProjectUpdate"
            ("id", "projectId", "authorId", "body", "health", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(&actor.principal.user_id)
    .bind(body.trim())
    .bind(h)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "projectUpdate.created",
        Some(&actor.principal.user_id),
        "projectUpdate",
        Some(&id),
        json!({ "id": id, "projectId": project_id, "health": h, "body": body.trim() }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(
        json!({ "id": id, "projectId": project_id, "health": h, "body": body.trim(), "createdAt": ms_to_iso(now) }),
    )
}

pub async fn list_project_updates(db: &Database, project_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT pu."id", pu."body", pu."health", u."id", u."name", pu."createdAt"
        FROM "ProjectUpdate" pu
        JOIN "User" u ON u."id" = pu."authorId"
        WHERE pu."projectId" = ? AND pu."archivedAt" IS NULL
        ORDER BY pu."createdAt" DESC
        "#,
    )
    .bind(project_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, body, health, uid, uname, created)| {
            json!({
                "id": id, "body": body, "health": health,
                "author": { "id": uid, "name": uname }, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn evaluate_phase_gate(db: &Database, phase_id: &str) -> DomainResult<Value> {
    let reqs: Vec<(String, String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "type", "label", "satisfiedAt" FROM "PhaseRequirement" WHERE "phaseId" = ?"#,
    )
    .bind(phase_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let total = reqs.len();
    let satisfied = reqs.iter().filter(|r| r.3.is_some()).count();
    let blocking: Vec<Value> = reqs
        .into_iter()
        .filter(|r| r.3.is_none())
        .map(|(id, rtype, label, _)| json!({ "id": id, "type": rtype, "label": label }))
        .collect();

    Ok(json!({
        "phaseId": phase_id,
        "ready": blocking.is_empty(),
        "total": total,
        "satisfied": satisfied,
        "blocking": blocking,
    }))
}

pub async fn transition_phase(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
    to_status: &str,
    override_gate: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let target = to_status.to_uppercase();
    if target == "COMPLETED" && !override_gate {
        let gate = evaluate_phase_gate(db, phase_id).await?;
        if gate["ready"] == false {
            return Err(DomainError::conflict(
                "Phase gate has unsatisfied requirements",
                None,
            ));
        }
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "ProjectPhase" SET "status" = ?, "revision" = "revision" + 1, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(&target)
    .bind(now)
    .bind(phase_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": phase_id, "status": target }))
}
