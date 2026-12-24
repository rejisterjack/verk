use serde_json::Value;
use verk_db::{Database, ProgressTarget, revoke_linked_progress};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, guest_can_see_project, ms_to_iso,
    new_id, now_ms, parse_iso_to_ms, slugify,
};

use crate::events::{dispatch_domain_event, record_domain_event_tx};

// --- Cycles ---

pub async fn list_cycles(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, i64, i64, i64, Option<i64>, Option<i64>, Option<i64>)> =
        sqlx::query_as(
            r#"
            SELECT "id", "name", "startDate", "endDate", "isActive", "number", "pausedAt", "archivedAt"
            FROM "Cycle"
            WHERE "teamId" = ? AND "archivedAt" IS NULL
            ORDER BY "startDate" DESC
            "#,
        )
        .bind(&actor.team_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, start, end, active, num, paused, archived)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "number": num,
                "startDate": ms_to_iso(start),
                "endDate": ms_to_iso(end),
                "isActive": active != 0,
                "pausedAt": paused.map(ms_to_iso),
                "archivedAt": archived.map(ms_to_iso),
            })
        })
        .collect())
}

pub async fn create_cycle(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    start_date: &str,
    end_date: &str,
    is_active: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let start_ms =
        parse_iso_to_ms(start_date).ok_or_else(|| DomainError::validation("Invalid startDate"))?;
    let end_ms =
        parse_iso_to_ms(end_date).ok_or_else(|| DomainError::validation("Invalid endDate"))?;
    if end_ms <= start_ms {
        return Err(DomainError::validation("endDate must be after startDate"));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let (max_num,): (Option<i64>,) =
        sqlx::query_as(r#"SELECT max("number") FROM "Cycle" WHERE "teamId" = ?"#)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .unwrap_or((None,));
    let number = max_num.unwrap_or(0) + 1;

    if is_active {
        let _ = sqlx::query(r#"UPDATE "Cycle" SET "isActive" = 0 WHERE "teamId" = ?"#)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await;
    }

    sqlx::query(
        r#"
        INSERT INTO "Cycle"
            ("id", "teamId", "name", "number", "startDate", "endDate", "isActive",
             "exceptionDates", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(number)
    .bind(start_ms)
    .bind(end_ms)
    .bind(if is_active { 1 } else { 0 })
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name.trim(),
        "number": number,
        "startDate": ms_to_iso(start_ms),
        "endDate": ms_to_iso(end_ms),
        "isActive": is_active,
    }))
}

pub async fn get_cycle_history(
    db: &Database,
    actor: &TeamActor,
    cycle_id: &str,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        i64,
        String,
        i64,
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "issueId", "issueNumber", "kind", "at", "estimate", "status", "reason"
            FROM "CycleScopeEvent"
            WHERE "cycleId" = ? AND "teamId" = ?
            ORDER BY "at" ASC
            "#,
    )
    .bind(cycle_id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, issue_id, num, kind, at, estimate, status, reason)| {
            serde_json::json!({
                "id": id,
                "issueId": issue_id,
                "issueNumber": num,
                "kind": kind,
                "at": ms_to_iso(at),
                "estimate": estimate,
                "status": status,
                "reason": reason,
            })
        })
        .collect())
}

// --- Projects, Milestones, Updates, Phases ---

pub async fn list_projects(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<i64>,
        Option<i64>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "summary", "status", "leadId", "startDate", "targetDate",
               "initiativeId", "createdAt"
        FROM "Project"
        WHERE "teamId" = ? AND "archivedAt" IS NULL
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .filter(|r| guest_can_see_project(actor.role, &actor.guest_project_ids, Some(&r.0)))
        .map(
            |(id, name, summary, status, lead, start, target, init_id, created)| {
                serde_json::json!({
                    "id": id,
                    "name": name,
                    "summary": summary,
                    "status": status,
                    "leadId": lead,
                    "startDate": start.map(ms_to_iso),
                    "targetDate": target.map(ms_to_iso),
                    "initiativeId": init_id,
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn create_project(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    summary: Option<&str>,
    status: Option<&str>,
    start_date: Option<&str>,
    target_date: Option<&str>,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Project name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let st = status.unwrap_or("PLANNED").to_uppercase();
    let start_ms = start_date.and_then(parse_iso_to_ms);
    let target_ms = target_date.and_then(parse_iso_to_ms);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Project"
            ("id", "teamId", "workspaceId", "name", "summary", "status",
             "startDate", "targetDate", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(clean)
    .bind(summary.unwrap_or(""))
    .bind(&st)
    .bind(start_ms)
    .bind(target_ms)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "project.created",
        Some(&actor.principal.user_id),
        "project",
        Some(&id),
        serde_json::json!({ "id": id, "name": clean, "status": st }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;

    Ok(serde_json::json!({
        "id": id,
        "name": clean,
        "summary": summary.unwrap_or(""),
        "status": st,
        "startDate": start_ms.map(ms_to_iso),
        "targetDate": target_ms.map(ms_to_iso),
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn archive_project(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Project" SET "archivedAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(now)
    .bind(now)
    .bind(project_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    revoke_linked_progress(tx.conn(), ProgressTarget::Project, project_id).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn list_project_phases(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, String, i64, i64, Option<i64>, Option<i64>)> =
        sqlx::query_as(
            r#"
            SELECT "id", "name", "slug", "goal", "status", "position", "revision", "startDate", "endDate"
            FROM "ProjectPhase"
            WHERE "projectId" = ? AND "teamId" = ?
            ORDER BY "position" ASC
            "#,
        )
        .bind(project_id)
        .bind(&actor.team_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, slug, goal, status, pos, rev, start, end)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "slug": slug,
                "goal": goal,
                "status": status,
                "position": pos,
                "revision": rev,
                "startDate": start.map(ms_to_iso),
                "endDate": end.map(ms_to_iso),
            })
        })
        .collect())
}

pub async fn create_project_phase(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    name: &str,
    goal: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let slug = slugify(name);
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let (max_pos,): (Option<i64>,) =
        sqlx::query_as(r#"SELECT max("position") FROM "ProjectPhase" WHERE "projectId" = ?"#)
            .bind(project_id)
            .fetch_one(tx.conn())
            .await
            .unwrap_or((None,));
    let pos = max_pos.unwrap_or(0) + 1;

    sqlx::query(
        r#"
        INSERT INTO "ProjectPhase"
            ("id", "projectId", "teamId", "name", "slug", "goal", "status", "position", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'PLANNED', ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(&slug)
    .bind(goal.unwrap_or(""))
    .bind(pos)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name.trim(),
        "slug": slug,
        "goal": goal.unwrap_or(""),
        "status": "PLANNED",
        "position": pos,
    }))
}

// --- Initiatives ---

pub async fn list_initiatives(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<i64>, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "health", "targetDate", "parentId", "createdAt"
        FROM "Initiative"
        WHERE "teamId" = ?
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, health, target, parent, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "health": health,
                "targetDate": target.map(ms_to_iso),
                "parentId": parent,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_initiative(
    db: &Database,
    actor: &TeamActor,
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
        INSERT INTO "Initiative"
            ("id", "teamId", "workspaceId", "name", "targetDate", "health", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, 'ON_TRACK', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(name.trim())
    .bind(target_ms)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": name.trim(),
        "health": "ON_TRACK",
        "targetDate": target_ms.map(ms_to_iso),
    }))
}

// --- Releases ---

pub async fn list_releases(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        Option<String>,
        Option<i64>,
        Option<String>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "version", "targetDate", "pipelineId", "stageId", "createdAt"
            FROM "Release"
            WHERE "teamId" = ? AND "archivedAt" IS NULL
            ORDER BY "createdAt" DESC
            "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, name, version, target, pipeline_id, stage_id, created)| {
                serde_json::json!({
                    "id": id,
                    "name": name,
                    "version": version,
                    "targetDate": target.map(ms_to_iso),
                    "pipelineId": pipeline_id,
                    "stageId": stage_id,
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn create_release(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    version: Option<&str>,
    target_date: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let target_ms = target_date.and_then(parse_iso_to_ms);
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Release"
            ("id", "teamId", "name", "version", "targetDate", "creatorId", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(version)
    .bind(target_ms)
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
        "version": version,
        "targetDate": target_ms.map(ms_to_iso),
    }))
}
