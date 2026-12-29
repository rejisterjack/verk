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
            WHERE "teamId" = $1 AND "archivedAt" IS NULL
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
        sqlx::query_as(r#"SELECT max("number") FROM "Cycle" WHERE "teamId" = $1"#)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .unwrap_or((None,));
    let number = max_num.unwrap_or(0) + 1;

    if is_active {
        let _ = sqlx::query(r#"UPDATE "Cycle" SET "isActive" = 0 WHERE "teamId" = $1"#)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await;
    }

    sqlx::query(
        r#"
        INSERT INTO "Cycle"
            ("id", "teamId", "name", "number", "startDate", "endDate", "isActive",
             "exceptionDates", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, '[]', $8, $9)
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
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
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
            WHERE "cycleId" = $1 AND "teamId" = $2
            AND EXISTS(SELECT 1 FROM "Issue" i WHERE i.id="CycleScopeEvent"."issueId" AND i."teamId"="CycleScopeEvent"."teamId"
            AND ($3 OR i.visibility!='RESTRICTED' OR i."creatorId"=$4 OR i."assigneeId"=$5)
            AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL))
            ORDER BY "at" ASC, sequence_no ASC
            "#,
    )
    .bind(cycle_id)
    .bind(&actor.team_id)
    .bind(actor.role.satisfies(Role::Admin)).bind(&actor.principal.user_id).bind(&actor.principal.user_id)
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
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "summary", "status", "leadId", "startDate", "targetDate",
               "initiativeId", "createdAt", "revision"
        FROM "Project"
        WHERE "teamId" = $1 AND "archivedAt" IS NULL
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
            |(id, name, summary, status, lead, start, target, init_id, created, revision)| {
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
                    "revision": revision,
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
    if !matches!(
        st.as_str(),
        "BACKLOG" | "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED"
    ) {
        return Err(DomainError::validation("Invalid project status"));
    }
    let start_ms = start_date
        .map(|value| {
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid startDate"))
        })
        .transpose()?;
    let target_ms = target_date
        .map(|value| {
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid targetDate"))
        })
        .transpose()?;
    if start_ms
        .zip(target_ms)
        .is_some_and(|(start, target)| target < start)
    {
        return Err(DomainError::validation(
            "targetDate must not be before startDate",
        ));
    }

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Project"
            ("id", "teamId", "workspaceId", "name", "summary", "status",
             "startDate", "targetDate", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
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
        "revision": 0,
    }))
}

pub async fn update_project(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    patch: Value,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let result = update_project_tx(&mut tx, actor, project_id, patch, expected_revision).await?;
    tx.commit().await?;
    Ok(result)
}

pub(crate) async fn update_project_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    project_id: &str,
    patch: Value,
    expected_revision: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let current: Option<(String, String, String, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "name", "summary", "status", "targetDate", "revision"
        FROM "Project"
        WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL
        "#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((current_name, current_summary, current_status, current_target, current_revision)) =
        current
    else {
        return Err(DomainError::not_found("Project not found"));
    };
    if expected_revision.is_some_and(|revision| revision != current_revision) {
        return Err(DomainError::conflict(
            "Project was modified by another request",
            Some(current_revision),
        ));
    }

    let name = match patch.get("name") {
        Some(Value::String(value)) if !value.trim().is_empty() => value.trim().to_string(),
        Some(_) => return Err(DomainError::validation("Project name must not be empty")),
        None => current_name,
    };
    let summary = match patch.get("summary") {
        Some(Value::String(value)) => value.clone(),
        Some(_) => return Err(DomainError::validation("Project summary must be a string")),
        None => current_summary,
    };
    let mut status = match patch.get("status") {
        Some(Value::String(value)) => {
            let normalized = value.to_uppercase();
            if !matches!(
                normalized.as_str(),
                "BACKLOG" | "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED"
            ) {
                return Err(DomainError::validation("Invalid project status"));
            }
            normalized
        }
        Some(_) => return Err(DomainError::validation("Project status must be a string")),
        None => current_status,
    };
    let target_date = match patch.get("targetDate") {
        Some(Value::Null) => None,
        Some(Value::String(value)) => Some(
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid targetDate"))?,
        ),
        Some(_) => return Err(DomainError::validation("targetDate must be a date or null")),
        None => current_target,
    };
    if !patch.as_object().is_some_and(|object| {
        object.keys().any(|key| {
            matches!(
                key.as_str(),
                "name" | "summary" | "status" | "statusId" | "targetDate"
            )
        })
    }) {
        return Err(DomainError::validation(
            "No supported project fields provided",
        ));
    }

    let state = patch.get("statusId").and_then(Value::as_str);
    if patch
        .get("statusId")
        .is_some_and(|v| !v.is_null() && !v.is_string())
    {
        return Err(DomainError::validation("Invalid project state"));
    }
    if let Some(id) = state {
        let kind: String = sqlx::query_scalar(
            r#"SELECT type FROM "ProjectState" WHERE "workspaceId"=$1 AND id=$2 AND "archivedAt" IS NULL"#,
        )
        .bind(&actor.workspace_id)
        .bind(id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .ok_or_else(|| DomainError::not_found("State unavailable"))?;
        status = match kind.as_str() {
            "started" | "paused" => "IN_PROGRESS",
            "completed" => "COMPLETED",
            "canceled" => "CANCELLED",
            "planned" => "PLANNED",
            _ => "BACKLOG",
        }
        .to_owned();
    }
    let now = now_ms();
    let result = sqlx::query(
        r#"
        UPDATE "Project"
        SET "statusId"=CASE WHEN $1 THEN $2 ELSE "statusId" END, "name" = $3, "summary" = $4, "status" = $5, "targetDate" = $6,
            "revision" = "revision" + 1, "updatedAt" = $7
        WHERE "id" = $8 AND "teamId" = $9 AND "revision" = $10 AND "archivedAt" IS NULL
        "#,
    )
    .bind(patch.get("statusId").is_some() || patch.get("status").is_some()).bind(state)
    .bind(&name)
    .bind(&summary)
    .bind(&status)
    .bind(target_date)
    .bind(now)
    .bind(project_id)
    .bind(&actor.team_id)
    .bind(current_revision)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        let latest: Option<(i64,)> = sqlx::query_as(
            r#"SELECT "revision" FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "archivedAt" IS NULL"#,
        )
        .bind(project_id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        return match latest {
            Some((revision,)) => Err(DomainError::conflict(
                "Project was modified by another request",
                Some(revision),
            )),
            None => Err(DomainError::not_found("Project not found")),
        };
    }
    crate::views_search::upsert_search_doc_in_tx(
        tx,
        &actor.team_id,
        "project",
        project_id,
        None,
        None,
        Some(project_id),
        None,
        None,
        false,
        &name,
        &summary,
        None,
    )
    .await?;

    Ok(serde_json::json!({
        "id": project_id,
        "name": name,
        "summary": summary,
        "status": status,
        "targetDate": target_date.map(ms_to_iso),
        "revision": current_revision + 1,
        "updatedAt": ms_to_iso(now),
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
    let result = sqlx::query(
        r#"UPDATE "Project" SET "archivedAt" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
    )
    .bind(now)
    .bind(now)
    .bind(project_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Project not found"));
    }
    revoke_linked_progress(tx.conn(), ProgressTarget::Project, project_id).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn list_project_phases(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Vec<Value>> {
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

    let rows: Vec<(String, String, String, String, String, i64, i64, Option<i64>, Option<i64>)> =
        sqlx::query_as(
            r#"
            SELECT "id", "name", "slug", "goal", "status", "position", "revision", "startDate", "endDate"
            FROM "ProjectPhase"
            WHERE "projectId" = $1 AND "teamId" = $2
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
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("Phase name is required"));
    }
    let id = new_id();
    let slug = slugify(clean_name);
    if slug.is_empty() {
        return Err(DomainError::validation(
            "Phase name must contain a letter or number",
        ));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let project: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2 AND "workspaceId" = $3 AND "archivedAt" IS NULL"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if project.is_none() {
        return Err(DomainError::not_found("Project not found"));
    }
    let (max_pos,): (Option<i64>,) = sqlx::query_as(
        r#"SELECT max("position") FROM "ProjectPhase" WHERE "projectId" = $1 AND "teamId" = $2"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let pos = max_pos.unwrap_or(0) + 1;

    sqlx::query(
        r#"
        INSERT INTO "ProjectPhase"
            ("id", "projectId", "teamId", "name", "slug", "goal", "status", "position", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'PLANNED', $7, $8, $9)
        "#,
    )
    .bind(&id)
    .bind(project_id)
    .bind(&actor.team_id)
    .bind(clean_name)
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
        "name": clean_name,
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
        WHERE "teamId" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let links:Vec<(String,String)>=sqlx::query_as(
        r#"SELECT p."initiativeId",p.id FROM "Project" p WHERE p."teamId"=$1 AND p."archivedAt" IS NULL AND p."initiativeId" IS NOT NULL
         UNION SELECT pi."initiativeId",p.id FROM "ProjectInitiative" pi JOIN "Project" p ON p.id=pi."projectId" WHERE p."teamId"=$2 AND p."archivedAt" IS NULL"#)
        .bind(&actor.team_id).bind(&actor.team_id).fetch_all(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let mut projects = std::collections::HashMap::<String, Vec<String>>::new();
    for (initiative, project) in links {
        if guest_can_see_project(actor.role, &actor.guest_project_ids, Some(&project)) {
            projects.entry(initiative).or_default().push(project);
        }
    }
    Ok(rows
        .into_iter()
        .map(|(id, name, health, target, parent, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "health": health,
                "targetDate": target.map(ms_to_iso),
                "parentId": parent,
                    "projectIds":projects.remove(&id).unwrap_or_default(),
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
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("Initiative name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let target_ms = target_date
        .map(|value| {
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid targetDate"))
        })
        .transpose()?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Initiative"
            ("id", "teamId", "workspaceId", "name", "targetDate", "health", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 'ON_TRACK', $6, $7)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(clean_name)
    .bind(target_ms)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": clean_name,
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
            WHERE "teamId" = $1 AND "archivedAt" IS NULL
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
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("Release name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let target_ms = target_date
        .map(|value| {
            parse_iso_to_ms(value).ok_or_else(|| DomainError::validation("Invalid targetDate"))
        })
        .transpose()?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Release"
            ("id", "teamId", "name", "version", "targetDate", "creatorId", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(clean_name)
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
        "name": clean_name,
        "version": version,
        "targetDate": target_ms.map(ms_to_iso),
    }))
}
