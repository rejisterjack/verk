use serde_json::{Value, json};
use verk_db::{CycleIssueSnapshot, CycleScopeContext, Database, record_cycle_scope_change};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, guest_can_see_project, ms_to_iso,
    new_id, now_ms, parse_iso_to_ms,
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
    sqlx::query(r#"UPDATE "Cycle" SET "isActive" = 0 WHERE "teamId" = $1"#)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let res = sqlx::query(
        r#"UPDATE "Cycle" SET "isActive" = 1, "updatedAt" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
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
        r#"SELECT "pausedAt", "pausedMs" FROM "Cycle" WHERE "id" = $1 AND "teamId" = $2"#,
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
        sqlx::query(r#"UPDATE "Cycle" SET "pausedAt" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(now)
            .bind(now)
            .bind(cycle_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    } else {
        let extra = paused_at.map(|p| (now - p).max(0)).unwrap_or(0);
        sqlx::query(
            r#"UPDATE "Cycle" SET "pausedAt" = NULL, "pausedMs" = $1, "updatedAt" = $2 WHERE "id" = $3"#,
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
    let source:Option<(i64,i64,String,i64,i64,Option<i64>)>=sqlx::query_as(r#"SELECT c."startDate",c."endDate",t.timezone,t."cycleCooldownDays",c."skipWeeks",c."pausedAt" FROM "Cycle" c JOIN "Team" t ON t.id=c."teamId" WHERE c.id=$1 AND c."teamId"=$2 AND c."archivedAt" IS NULL AND c."completedAt" IS NULL"#)
        .bind(source_cycle_id).bind(&actor.team_id).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let Some((start_ms, end_ms, zone, cooldown, skip, paused)) = source else {
        return Err(DomainError::conflict(
            "Cycle missing or already advanced",
            None,
        ));
    };
    if paused.is_some() {
        return Err(DomainError::validation(
            "Resume this cycle before advancing",
        ));
    }
    let next_num: i64 =
        sqlx::query_scalar(r#"SELECT COALESCE(MAX(number),0)+1 FROM "Cycle" WHERE "teamId"=$1"#)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let target_id = new_id();
    let (next_start, next_end) =
        crate::capacity::next_window(start_ms, end_ms, &zone, cooldown, skip)?;
    sqlx::query(
        r#"UPDATE "Cycle" SET "isActive"=0,"updatedAt"=$1 WHERE "teamId"=$2 AND "isActive"=1"#,
    )
    .bind(now)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"UPDATE "Cycle" SET "isActive" = 0, "completedAt" = $1, "updatedAt" = $2 WHERE "id" = $3"#,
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
        VALUES ($1, $2, $3, $4, $5, $6, 1, '[]', 1, $7, $8)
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
        WHERE "cycleId" = $1 AND "teamId"=$2 AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL) AND "archivedAt" IS NULL AND "status" NOT IN ('DONE', 'CANCELLED')
        "#,
    )
    .bind(source_cycle_id).bind(&actor.team_id)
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
            r#"UPDATE "Issue" SET "cycleId" = $1, "revision" = "revision" + 1, "updatedAt" = $2 WHERE "id" = $3"#,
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
        VALUES ($1, $2, $3, $4, 'advance', 'carry', $5, $6, '[]', '[]')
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

async fn require_visible_project(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<()> {
    let project: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if project.is_none()
        || !guest_can_see_project(actor.role, &actor.guest_project_ids, Some(project_id))
    {
        return Err(DomainError::not_found("Project not found"));
    }
    Ok(())
}

pub async fn list_project_milestones(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Vec<Value>> {
    require_visible_project(db, actor, project_id).await?;
    let rows: Vec<(String, String, Option<i64>, i64, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "targetDate", "sortOrder", "phaseId"
        FROM "Milestone" WHERE "projectId" = $1 ORDER BY "sortOrder" ASC, "createdAt" ASC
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
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("Milestone name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let target_ms = target_date
        .map(|value| {
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid targetDate"))
        })
        .transpose()?;
    let mut tx = db.begin_write().await?;
    let project: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if project.is_none()
        || !guest_can_see_project(actor.role, &actor.guest_project_ids, Some(project_id))
    {
        return Err(DomainError::not_found("Project not found"));
    }
    sqlx::query(
        r#"
        INSERT INTO "Milestone" ("id", "projectId", "name", "targetDate", "sortOrder", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, 0, $5, $6)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(clean_name)
    .bind(target_ms)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": clean_name, "targetDate": target_ms.map(ms_to_iso) }))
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
    let clean_body = body.trim();
    if clean_body.is_empty() {
        return Err(DomainError::validation("Project update body is required"));
    }
    let id = new_id();
    let now = now_ms();
    let h = match health.unwrap_or("ON_TRACK").to_uppercase().as_str() {
        "ON_TRACK" => "ON_TRACK",
        "AT_RISK" => "AT_RISK",
        "OFF_TRACK" => "OFF_TRACK",
        _ => return Err(DomainError::validation("Invalid project health")),
    };
    let mut tx = db.begin_write().await?;
    let project: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if project.is_none() {
        return Err(DomainError::not_found("Project not found"));
    }
    sqlx::query(
        r#"
        INSERT INTO "ProjectUpdate"
            ("id", "projectId", "authorId", "body", "health", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(&actor.principal.user_id)
    .bind(clean_body)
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
        json!({ "id": id, "projectId": project_id, "health": h, "body": clean_body }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(
        json!({ "id": id, "projectId": project_id, "health": h, "body": clean_body, "createdAt": ms_to_iso(now) }),
    )
}

pub async fn list_project_updates(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Vec<Value>> {
    require_visible_project(db, actor, project_id).await?;
    let rows: Vec<(String, String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT pu."id", pu."body", pu."health", u."id", u."name", pu."createdAt"
        FROM "ProjectUpdate" pu
        JOIN "User" u ON u."id" = pu."authorId"
        WHERE pu."projectId" = $1 AND pu."archivedAt" IS NULL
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

pub async fn evaluate_phase_gate(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
) -> DomainResult<Value> {
    let phase: Option<(String,)> = sqlx::query_as(
        r#"SELECT "projectId" FROM "ProjectPhase" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(phase_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if phase.as_ref().is_none_or(|(project_id,)| {
        !guest_can_see_project(actor.role, &actor.guest_project_ids, Some(project_id))
    }) {
        return Err(DomainError::not_found("Phase not found"));
    }
    let reqs: Vec<(String, String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "type", "label", "satisfiedAt" FROM "PhaseRequirement" WHERE "phaseId" = $1"#,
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

#[allow(clippy::too_many_arguments)]
pub async fn add_phase_requirement(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
    req_type: &str,
    label: &str,
    issue_id: Option<&str>,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let requirement_type = req_type.to_uppercase();
    let clean_label = label.trim();
    if clean_label.is_empty() {
        return Err(DomainError::validation(
            "Phase requirement label is required",
        ));
    }
    match requirement_type.as_str() {
        "EVIDENCE" if issue_id.is_none() => {}
        "ISSUE" | "FEATURE" if issue_id.is_some() => {}
        "EVIDENCE" => {
            return Err(DomainError::validation(
                "Evidence requirements cannot reference an issue",
            ));
        }
        "ISSUE" | "FEATURE" => {
            return Err(DomainError::validation(
                "Issue requirements require an issueId",
            ));
        }
        _ => {
            return Err(DomainError::validation(
                "Unsupported phase requirement type for this endpoint",
            ));
        }
    }

    let mut tx = db.begin_write().await?;
    let phase: Option<(i64,)> = sqlx::query_as(
        r#"SELECT "revision" FROM "ProjectPhase" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(phase_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((current_revision,)) = phase else {
        return Err(DomainError::not_found("Phase not found"));
    };
    if expected_revision.is_some_and(|revision| revision != current_revision) {
        return Err(DomainError::conflict(
            "Phase was modified by another request",
            Some(current_revision),
        ));
    }
    if let Some(issue_id) = issue_id {
        let issue: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "Issue" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(issue_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if issue.is_none() {
            return Err(DomainError::not_found("Issue not found"));
        }
    }

    let id = new_id();
    let now = now_ms();
    let inserted = sqlx::query(
        r#"
        INSERT INTO "PhaseRequirement" ("id", "phaseId", "type", "issueId", "label", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6)
        "#,
    )
    .bind(&id)
    .bind(phase_id)
    .bind(&requirement_type)
    .bind(issue_id)
    .bind(clean_label)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if inserted.rows_affected() != 1 {
        return Err(DomainError::Internal(
            "Phase requirement was not created".to_string(),
        ));
    }
    advance_phase_revision(tx.conn(), &actor.team_id, phase_id, current_revision, now).await?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "phaseId": phase_id,
        "type": requirement_type,
        "issueId": issue_id,
        "label": clean_label,
        "phaseRevision": current_revision + 1,
    }))
}

pub async fn satisfy_phase_requirement(
    db: &Database,
    actor: &TeamActor,
    requirement_id: &str,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let requirement: Option<(String, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT r."phaseId", r."satisfiedAt", p."revision"
        FROM "PhaseRequirement" r
        JOIN "ProjectPhase" p ON p."id" = r."phaseId"
        WHERE r."id" = $1 AND p."teamId" = $2
        "#,
    )
    .bind(requirement_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((phase_id, satisfied_at, current_revision)) = requirement else {
        return Err(DomainError::not_found("Phase requirement not found"));
    };
    if expected_revision.is_some_and(|revision| revision != current_revision) {
        return Err(DomainError::conflict(
            "Phase was modified by another request",
            Some(current_revision),
        ));
    }
    if let Some(satisfied_at) = satisfied_at {
        return Ok(json!({
            "id": requirement_id,
            "satisfiedAt": ms_to_iso(satisfied_at),
            "phaseRevision": current_revision,
        }));
    }

    let now = now_ms();
    let result = sqlx::query(
        r#"
        UPDATE "PhaseRequirement"
        SET "satisfiedAt" = $1
        WHERE "id" = $2 AND "phaseId" = $3 AND "satisfiedAt" IS NULL
        "#,
    )
    .bind(now)
    .bind(requirement_id)
    .bind(&phase_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::conflict(
            "Phase requirement was modified by another request",
            Some(current_revision),
        ));
    }
    advance_phase_revision(tx.conn(), &actor.team_id, &phase_id, current_revision, now).await?;
    tx.commit().await?;

    Ok(json!({
        "id": requirement_id,
        "satisfiedAt": ms_to_iso(now),
        "phaseRevision": current_revision + 1,
    }))
}

async fn advance_phase_revision(
    conn: &mut sqlx::PgConnection,
    team_id: &str,
    phase_id: &str,
    current_revision: i64,
    now: i64,
) -> DomainResult<()> {
    let result = sqlx::query(
        r#"
        UPDATE "ProjectPhase"
        SET "revision" = "revision" + 1, "updatedAt" = $1
        WHERE "id" = $2 AND "teamId" = $3 AND "revision" = $4
        "#,
    )
    .bind(now)
    .bind(phase_id)
    .bind(team_id)
    .bind(current_revision)
    .execute(&mut *conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        let latest: Option<(i64,)> = sqlx::query_as(
            r#"SELECT "revision" FROM "ProjectPhase" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(phase_id)
        .bind(team_id)
        .fetch_optional(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return match latest {
            Some((revision,)) => Err(DomainError::conflict(
                "Phase was modified by another request",
                Some(revision),
            )),
            None => Err(DomainError::not_found("Phase not found")),
        };
    }
    Ok(())
}

pub async fn transition_phase(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
    to_status: &str,
    override_gate: bool,
) -> DomainResult<Value> {
    transition_phase_checked(
        db,
        actor,
        phase_id,
        to_status,
        None,
        override_gate,
        None,
        false,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn transition_phase_checked(
    db: &Database,
    actor: &TeamActor,
    phase_id: &str,
    to_status: &str,
    expected_revision: Option<i64>,
    override_gate: bool,
    override_reason: Option<&str>,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let target = to_status.to_uppercase();
    if !matches!(
        target.as_str(),
        "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELLED"
    ) {
        return Err(DomainError::validation("Invalid phase status"));
    }
    let reason = override_reason
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if override_gate {
        assert_role(actor.role, Role::Admin)?;
        if reason.is_none() {
            return Err(DomainError::validation(
                "A reason is required to override a phase gate",
            ));
        }
    } else if override_reason.is_some() {
        return Err(DomainError::validation(
            "overrideReason requires override=true",
        ));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let phase: Option<(String, i64)> = sqlx::query_as(
        r#"SELECT "status", "revision" FROM "ProjectPhase" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(phase_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((current_status, current_revision)) = phase else {
        return Err(DomainError::not_found("Phase not found"));
    };
    if expected_revision.is_some_and(|revision| revision != current_revision) {
        return Err(DomainError::conflict(
            "Phase was modified by another request",
            Some(current_revision),
        ));
    }
    if current_status == target {
        return Ok(json!({ "id": phase_id, "status": target, "revision": current_revision }));
    }
    let valid_transition = matches!(
        (current_status.as_str(), target.as_str()),
        ("PLANNED", "ACTIVE")
            | ("PLANNED", "COMPLETED")
            | ("PLANNED", "CANCELLED")
            | ("ACTIVE", "COMPLETED")
            | ("ACTIVE", "CANCELLED")
    );
    if !valid_transition {
        return Err(DomainError::validation(format!(
            "Cannot transition phase from {current_status} to {target}"
        )));
    }

    if target == "COMPLETED" && !override_gate {
        let (blocking,): (i64,) = sqlx::query_as(
            r#"SELECT count(*) FROM "PhaseRequirement" WHERE "phaseId" = $1 AND "satisfiedAt" IS NULL"#,
        )
        .bind(phase_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if blocking > 0 {
            return Err(DomainError::conflict(
                "Phase gate has unsatisfied requirements",
                Some(current_revision),
            ));
        }
    }
    let result = sqlx::query(
        r#"UPDATE "ProjectPhase" SET "status" = $1, "revision" = "revision" + 1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4 AND "revision" = $5"#,
    )
    .bind(&target)
    .bind(now)
    .bind(phase_id)
    .bind(&actor.team_id)
    .bind(current_revision)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        let latest: Option<(i64,)> = sqlx::query_as(
            r#"SELECT "revision" FROM "ProjectPhase" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(phase_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return Err(DomainError::conflict(
            "Phase was modified by another request",
            latest.map(|row| row.0),
        ));
    }
    let revision = current_revision + 1;
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "phase.transitioned",
        Some(&actor.principal.user_id),
        "phase",
        Some(phase_id),
        json!({
            "id": phase_id,
            "from": current_status,
            "to": target,
            "revision": revision,
            "gateOverride": override_gate,
            "overrideReason": reason,
        }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(json!({ "id": phase_id, "status": target, "revision": revision }))
}
