use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, IssueStatus, Principal, Priority, Role, TeamActor, assert_role,
    ms_to_iso, new_id, now_ms, verify_webhook_signature,
};

use crate::issues::{CreateIssueInput, UpdateIssueInput, create_issue, update_issue};
use crate::reporting::{get_flow_report, get_team_analytics};
use crate::secrets::SecretStore;

// ---------------------------------------------------------------------------
// 1. Triage Rules CRUD, Reorder, and Rule Application
// ---------------------------------------------------------------------------

pub async fn update_triage_rule(
    db: &Database,
    actor: &TeamActor,
    rule_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let existing: Option<(
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "titleContains", "priority", "labelId", "setAssigneeId", "setStatus", "addLabelId", "position"
        FROM "TriageRule" WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(rule_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((cur_title, cur_prio, cur_label, cur_assignee, cur_status, cur_add_label, cur_pos)) =
        existing
    else {
        return Err(DomainError::not_found("Triage rule not found"));
    };

    let title_contains = body
        .get("titleContains")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .unwrap_or(cur_title);
    let priority = if body.get("priority").is_some() {
        body["priority"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.parse::<Priority>().map(|p| p.as_str().to_string()))
            .transpose()?
    } else {
        cur_prio
    };
    let label_id = if body.get("labelId").is_some() {
        body["labelId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    } else {
        cur_label
    };
    let set_assignee_id = if body.get("setAssigneeId").is_some() {
        body["setAssigneeId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    } else {
        cur_assignee
    };
    let set_status = if body.get("setStatus").is_some() {
        body["setStatus"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.parse::<IssueStatus>().map(|st| st.as_str().to_string()))
            .transpose()?
    } else {
        cur_status
    };
    let add_label_id = if body.get("addLabelId").is_some() {
        body["addLabelId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
    } else {
        cur_add_label
    };
    let position = body
        .get("position")
        .and_then(Value::as_i64)
        .unwrap_or(cur_pos);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "TriageRule"
        SET "titleContains" = ?, "priority" = ?, "labelId" = ?, "setAssigneeId" = ?,
            "setStatus" = ?, "addLabelId" = ?, "position" = ?
        WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(&title_contains)
    .bind(&priority)
    .bind(&label_id)
    .bind(&set_assignee_id)
    .bind(&set_status)
    .bind(&add_label_id)
    .bind(position)
    .bind(rule_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({
        "id": rule_id,
        "teamId": actor.team_id,
        "position": position,
        "titleContains": title_contains,
        "priority": priority,
        "labelId": label_id,
        "setAssigneeId": set_assignee_id,
        "setStatus": set_status,
        "addLabelId": add_label_id,
    }))
}

pub async fn delete_triage_rule(
    db: &Database,
    actor: &TeamActor,
    rule_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "TriageRule" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(rule_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Triage rule not found"));
    }
    Ok(())
}

pub async fn reorder_triage_rules(
    db: &Database,
    actor: &TeamActor,
    ordered_ids: &[String],
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    if ordered_ids.is_empty() {
        return Err(DomainError::validation("ruleIds must not be empty"));
    }
    let existing: Vec<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "TriageRule" WHERE "teamId" = ?"#)
            .bind(&actor.team_id)
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let existing_set: std::collections::HashSet<&str> =
        existing.iter().map(|(id,)| id.as_str()).collect();
    for id in ordered_ids {
        if !existing_set.contains(id.as_str()) {
            return Err(DomainError::validation(format!(
                "Triage rule {id} does not belong to this team"
            )));
        }
    }
    let mut tx = db.begin_write().await?;
    for (idx, id) in ordered_ids.iter().enumerate() {
        sqlx::query(r#"UPDATE "TriageRule" SET "position" = ? WHERE "id" = ? AND "teamId" = ?"#)
            .bind(idx as i64)
            .bind(id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(ordered_ids
        .iter()
        .enumerate()
        .map(|(i, id)| json!({ "id": id, "position": i }))
        .collect())
}

pub async fn apply_triage_rules_to_issue(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let issue = crate::issues::get_issue(db, actor, issue_id).await?;
    let rules: Vec<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "titleContains", "priority", "labelId", "setAssigneeId", "setStatus", "addLabelId"
        FROM "TriageRule"
        WHERE "teamId" = ?
        ORDER BY "position" ASC, "createdAt" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut matched_rule_ids = Vec::new();
    let mut target_assignee: Option<String> = None;
    let mut target_status: Option<IssueStatus> = None;
    let mut target_label: Option<String> = None;

    let title_lower = issue.title.to_lowercase();
    for (id, title_contains, req_prio, req_label, set_assignee, set_status, add_label) in rules {
        if !title_contains.trim().is_empty()
            && !title_lower.contains(&title_contains.trim().to_lowercase())
        {
            continue;
        }
        if let Some(p) = req_prio
            && p != issue.priority.as_str()
        {
            continue;
        }
        if let Some(l) = req_label
            && !issue
                .labels
                .iter()
                .any(|lbl| lbl.get("id").and_then(Value::as_str) == Some(l.as_str()))
        {
            continue;
        }
        matched_rule_ids.push(id);
        if target_assignee.is_none() {
            target_assignee = set_assignee;
        }
        if target_status.is_none()
            && let Some(st) = set_status
            && let Ok(parsed) = st.parse::<IssueStatus>()
        {
            target_status = Some(parsed);
        }
        if target_label.is_none() {
            target_label = add_label;
        }
    }

    if matched_rule_ids.is_empty() {
        return Ok(json!({ "matchedRuleIds": [], "applied": false, "issue": issue }));
    }

    let next_label_ids = target_label.map(|lid| {
        let mut ids: Vec<String> = issue
            .labels
            .iter()
            .filter_map(|v| v.get("id").and_then(Value::as_str).map(ToOwned::to_owned))
            .collect();
        if !ids.iter().any(|x| x == &lid) {
            ids.push(lid);
        }
        ids
    });

    let updated = update_issue(
        db,
        actor,
        issue_id,
        UpdateIssueInput {
            status: target_status.map(|s| s.as_str().to_string()),
            assignee_id: target_assignee.map(Some),
            label_ids: next_label_ids,
            revision: Some(issue.revision),
            ..Default::default()
        },
        false,
    )
    .await?;

    Ok(json!({
        "matchedRuleIds": matched_rule_ids,
        "applied": true,
        "issue": updated,
    }))
}

// ---------------------------------------------------------------------------
// 2. Cycle, Project, ProjectState, Phase, Initiative, Release, Pipeline CRUD
// ---------------------------------------------------------------------------

pub async fn get_cycle(db: &Database, actor: &TeamActor, cycle_id: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Guest)?;
    let row: Option<(
        String,
        String,
        i64,
        i64,
        i64,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "startDate", "endDate", "isActive", "number",
               "capacityPoints", "pausedAt", "completedAt", "archivedAt"
        FROM "Cycle" WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(cycle_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, name, start, end, active, number, capacity, paused, completed, archived)) = row
    else {
        return Err(DomainError::not_found("Cycle not found"));
    };
    Ok(json!({
        "id": id,
        "teamId": actor.team_id,
        "name": name,
        "startDate": ms_to_iso(start),
        "endDate": ms_to_iso(end),
        "isActive": active != 0,
        "number": number,
        "capacityPoints": capacity,
        "pausedAt": paused.map(ms_to_iso),
        "completedAt": completed.map(ms_to_iso),
        "archivedAt": archived.map(ms_to_iso),
    }))
}

pub async fn update_cycle(
    db: &Database,
    actor: &TeamActor,
    cycle_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let current = get_cycle(db, actor, cycle_id).await?;
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| current["name"].as_str().unwrap_or("Cycle").to_string());
    let capacity = body
        .get("capacityPoints")
        .and_then(Value::as_i64)
        .or_else(|| current["capacityPoints"].as_i64());
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Cycle" SET "name" = ?, "capacityPoints" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(&name)
    .bind(capacity)
    .bind(now)
    .bind(cycle_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    get_cycle(db, actor, cycle_id).await
}

pub async fn delete_cycle(db: &Database, actor: &TeamActor, cycle_id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Cycle" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(cycle_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Cycle not found"));
    }
    Ok(())
}

pub async fn set_cycle_archived(
    db: &Database,
    actor: &TeamActor,
    cycle_id: &str,
    archived: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let _ = get_cycle(db, actor, cycle_id).await?;
    let now = now_ms();
    let archived_at = if archived { Some(now) } else { None };
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Cycle" SET "archivedAt" = ?, "isActive" = CASE WHEN ? IS NOT NULL THEN 0 ELSE "isActive" END, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(archived_at)
    .bind(archived_at)
    .bind(now)
    .bind(cycle_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    get_cycle(db, actor, cycle_id).await
}

pub async fn get_project_detail(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Guest)?;
    if actor.role == Role::Guest && !actor.guest_project_ids.iter().any(|p| p == project_id) {
        return Err(DomainError::forbidden("Project outside guest scope"));
    }
    let row: Option<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "summary", "status", "initiativeId",
               "startDate", "targetDate", "archivedAt", "revision"
        FROM "Project" WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name, summary, status, init_id, start, target, archived, rev)) = row else {
        return Err(DomainError::not_found("Project not found"));
    };
    Ok(json!({
        "id": id,
        "teamId": actor.team_id,
        "name": name,
        "summary": summary,
        "status": status,
        "initiativeId": init_id,
        "startDate": start.map(ms_to_iso),
        "targetDate": target.map(ms_to_iso),
        "archivedAt": archived.map(ms_to_iso),
        "revision": rev,
    }))
}

pub async fn unarchive_project(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let _ = get_project_detail(db, actor, project_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Project" SET "archivedAt" = NULL, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(now)
    .bind(project_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    get_project_detail(db, actor, project_id).await
}

pub async fn list_project_states(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Guest)?;
    let rows: Vec<(String, String, String, f64, String, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "type", "position", "color", "archivedAt"
        FROM "ProjectState"
        WHERE "workspaceId" = ? AND "archivedAt" IS NULL
        ORDER BY "position" ASC, "createdAt" ASC
        "#,
    )
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(id, name, state_type, position, color, archived)| {
            json!({
                "id": id,
                "name": name,
                "type": state_type,
                "position": position,
                "color": color,
                "archivedAt": archived.map(ms_to_iso),
            })
        })
        .collect())
}

pub async fn create_project_state(
    db: &Database,
    actor: &TeamActor,
    body: &Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let name = body["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("Project state name is required"))?;
    let state_type = body["type"].as_str().unwrap_or("planned");
    if !matches!(
        state_type,
        "backlog" | "planned" | "started" | "paused" | "completed" | "canceled"
    ) {
        return Err(DomainError::validation("Invalid project state type"));
    }
    let color = body["color"].as_str().unwrap_or("#64748b");
    let position = body["position"].as_f64().unwrap_or(0.0);
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ProjectState" ("id", "workspaceId", "name", "type", "position", "color", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(name)
    .bind(state_type)
    .bind(position)
    .bind(color)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "name": name,
        "type": state_type,
        "position": position,
        "color": color,
    }))
}

pub async fn delete_project_state(
    db: &Database,
    actor: &TeamActor,
    state_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "ProjectState" SET "archivedAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "workspaceId" = ?"#,
    )
    .bind(now)
    .bind(now)
    .bind(state_id)
    .bind(&actor.workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Project state not found"));
    }
    Ok(())
}

pub async fn update_initiative(
    db: &Database,
    actor: &TeamActor,
    initiative_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let existing: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "name", "description", "status" FROM "Initiative" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(initiative_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((cur_name, cur_desc, cur_status)) = existing else {
        return Err(DomainError::not_found("Initiative not found"));
    };
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&cur_name)
        .to_string();
    let description = body
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or(&cur_desc)
        .to_string();
    let status = body
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or(&cur_status)
        .to_string();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Initiative" SET "name" = ?, "description" = ?, "status" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(&name)
    .bind(&description)
    .bind(&status)
    .bind(now)
    .bind(initiative_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": initiative_id,
        "teamId": actor.team_id,
        "name": name,
        "description": description,
        "status": status,
    }))
}

pub async fn delete_initiative(
    db: &Database,
    actor: &TeamActor,
    initiative_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Initiative" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(initiative_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Initiative not found"));
    }
    Ok(())
}

pub async fn get_release(
    db: &Database,
    actor: &TeamActor,
    release_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Guest)?;
    let row: Option<(
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<i64>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "description", "version", "commitSha", "pipelineId",
               "targetDate", "completedAt", "revision"
        FROM "Release" WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(release_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name, desc, version, commit, pipeline, target, completed, rev)) = row else {
        return Err(DomainError::not_found("Release not found"));
    };
    Ok(json!({
        "id": id,
        "teamId": actor.team_id,
        "name": name,
        "description": desc,
        "version": version,
        "commitSha": commit,
        "pipelineId": pipeline,
        "targetDate": target.map(ms_to_iso),
        "completedAt": completed.map(ms_to_iso),
        "revision": rev,
    }))
}

pub async fn update_release(
    db: &Database,
    actor: &TeamActor,
    release_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let cur = get_release(db, actor, release_id).await?;
    let name = body
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| cur["name"].as_str().unwrap_or("Release"))
        .to_string();
    let desc = body
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or_else(|| cur["description"].as_str().unwrap_or(""))
        .to_string();
    let version = body
        .get("version")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .or_else(|| cur["version"].as_str().map(ToOwned::to_owned));
    let commit_sha = body
        .get("commitSha")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .or_else(|| cur["commitSha"].as_str().map(ToOwned::to_owned));
    let completed = if body.get("completed").and_then(Value::as_bool) == Some(true) {
        Some(now_ms())
    } else {
        None
    };
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "Release"
        SET "name" = ?, "description" = ?, "version" = ?, "commitSha" = ?,
            "completedAt" = COALESCE(?, "completedAt"), "revision" = "revision" + 1, "updatedAt" = ?
        WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(&name)
    .bind(&desc)
    .bind(&version)
    .bind(&commit_sha)
    .bind(completed)
    .bind(now)
    .bind(release_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    get_release(db, actor, release_id).await
}

pub async fn delete_release(
    db: &Database,
    actor: &TeamActor,
    release_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Release" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(release_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Release not found"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 3. Knowledge Space/Page Grants, Pages Tree, Search & Page Export
// ---------------------------------------------------------------------------

async fn assert_workspace_member(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    min_role: Role,
) -> DomainResult<Role> {
    let role_str: Option<(String,)> = sqlx::query_as(
        r#"SELECT "role" FROM "WorkspaceMember" WHERE "workspaceId" = ? AND "userId" = ?"#,
    )
    .bind(workspace_id)
    .bind(&principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((role_s,)) = role_str else {
        return Err(DomainError::forbidden("Not a member of this workspace"));
    };
    let role: Role = role_s.parse().unwrap_or(Role::Guest);
    assert_role(role, min_role)?;
    Ok(role)
}

pub async fn list_space_grants(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    space_id: &str,
) -> DomainResult<Vec<Value>> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let rows: Vec<(String, String, String, String, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT g."id", g."subjectType", g."subjectId", g."capability", g."expiresAt", g."createdAt"
        FROM "KnowledgeSpaceGrant" g
        INNER JOIN "KnowledgeSpace" s ON s."id" = g."spaceId"
        WHERE g."spaceId" = ? AND s."workspaceId" = ?
        ORDER BY g."createdAt" DESC
        "#,
    )
    .bind(space_id)
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(id, st, sid, cap, exp, created)| {
            json!({
                "id": id,
                "spaceId": space_id,
                "subjectType": st,
                "subjectId": sid,
                "capability": cap,
                "expiresAt": exp.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_space_grant(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    space_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let subject_type = body["subjectType"].as_str().unwrap_or("USER");
    let subject_id = body["subjectId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("subjectId is required"))?;
    let capability = body["capability"].as_str().unwrap_or("VIEW");
    if !matches!(subject_type, "USER" | "TEAM" | "SERVICE_ACCOUNT")
        || !matches!(capability, "VIEW" | "COMMENT" | "EDIT" | "MANAGE")
    {
        return Err(DomainError::validation(
            "Invalid grant subjectType or capability",
        ));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "KnowledgeSpaceGrant"
            ("id", "spaceId", "subjectType", "subjectId", "capability", "grantedById", "createdAt", "workspaceId")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(space_id)
    .bind(subject_type)
    .bind(subject_id)
    .bind(capability)
    .bind(&principal.user_id)
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "spaceId": space_id,
        "subjectType": subject_type,
        "subjectId": subject_id,
        "capability": capability,
    }))
}

pub async fn delete_space_grant(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    space_id: &str,
    grant_id: &str,
) -> DomainResult<()> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"DELETE FROM "KnowledgeSpaceGrant" WHERE "id" = ? AND "spaceId" = ? AND "workspaceId" = ?"#,
    )
    .bind(grant_id)
    .bind(space_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Space grant not found"));
    }
    Ok(())
}

pub async fn list_space_pages(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    space_id: &str,
) -> DomainResult<Vec<Value>> {
    assert_workspace_member(db, principal, workspace_id, Role::Guest).await?;
    let rows: Vec<(String, String, Option<String>, f64, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "parentId", "position", "lifecycle", "revision", "updatedAt"
        FROM "Document"
        WHERE "workspaceId" = ? AND "spaceId" = ? AND "archivedAt" IS NULL
        ORDER BY "position" ASC, "updatedAt" DESC
        "#,
    )
    .bind(workspace_id)
    .bind(space_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(id, title, parent_id, pos, lifecycle, rev, updated)| {
            json!({
                "id": id,
                "spaceId": space_id,
                "title": title,
                "parentId": parent_id,
                "position": pos,
                "lifecycle": lifecycle,
                "revision": rev,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

pub async fn export_knowledge_page_markdown(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    page_id: &str,
) -> DomainResult<(String, String)> {
    assert_workspace_member(db, principal, workspace_id, Role::Guest).await?;
    let row: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title", "body" FROM "Document" WHERE "id" = ? AND ("workspaceId" = ? OR "teamId" IN (SELECT "id" FROM "Team" WHERE "workspaceId" = ?))"#,
    )
    .bind(page_id)
    .bind(workspace_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((title, body)) = row else {
        return Err(DomainError::not_found("Document page not found"));
    };
    let md = format!("# {title}\n\n{body}\n");
    Ok((title, md))
}

pub async fn search_knowledge_workspace(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    q: &str,
) -> DomainResult<Vec<Value>> {
    assert_workspace_member(db, principal, workspace_id, Role::Guest).await?;
    let pattern = format!("%{}%", q.trim().to_lowercase());
    let rows: Vec<(String, String, Option<String>, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "spaceId", "lifecycle", "updatedAt"
        FROM "Document"
        WHERE ("workspaceId" = ? OR "teamId" IN (SELECT "id" FROM "Team" WHERE "workspaceId" = ?))
          AND "archivedAt" IS NULL
          AND (lower("title") LIKE ? OR lower("body") LIKE ?)
        ORDER BY "updatedAt" DESC
        LIMIT 50
        "#,
    )
    .bind(workspace_id)
    .bind(workspace_id)
    .bind(&pattern)
    .bind(&pattern)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(id, title, space_id, lifecycle, updated)| {
            json!({
                "id": id,
                "title": title,
                "spaceId": space_id,
                "lifecycle": lifecycle,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

// ---------------------------------------------------------------------------
// 4. Reports, Dashboards, Widgets, Analytics Export & Approval Policies
// ---------------------------------------------------------------------------

pub async fn run_insight_report(
    db: &Database,
    actor: &TeamActor,
    report_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Guest)?;
    let row: Option<(String, String, String, String)> = sqlx::query_as(
        r#"SELECT "id", "name", "metric", "dimension" FROM "InsightReport" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(report_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name, metric, dimension)) = row else {
        return Err(DomainError::not_found("Insight report not found"));
    };
    let analytics = get_team_analytics(db, actor).await?;
    let flow = get_flow_report(db, actor).await?;
    Ok(json!({
        "report": { "id": id, "name": name, "metric": metric, "dimension": dimension },
        "analytics": analytics,
        "flow": flow,
        "executedAt": ms_to_iso(now_ms()),
    }))
}

pub async fn delete_insight_report(
    db: &Database,
    actor: &TeamActor,
    report_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "InsightReport" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(report_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Insight report not found"));
    }
    Ok(())
}

pub async fn delete_dashboard(
    db: &Database,
    actor: &TeamActor,
    dashboard_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Dashboard" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(dashboard_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Dashboard not found"));
    }
    Ok(())
}

pub async fn delete_dashboard_widget(
    db: &Database,
    actor: &TeamActor,
    dashboard_id: &str,
    widget_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        DELETE FROM "DashboardWidget"
        WHERE "id" = ? AND "dashboardId" = ?
          AND EXISTS (SELECT 1 FROM "Dashboard" WHERE "id" = ? AND "teamId" = ?)
        "#,
    )
    .bind(widget_id)
    .bind(dashboard_id)
    .bind(dashboard_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Dashboard widget not found"));
    }
    Ok(())
}

pub async fn export_analytics_report(
    db: &Database,
    actor: &TeamActor,
    window_days: i64,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Guest)?;
    let clamped_days = window_days.clamp(1, 365);
    let analytics = get_team_analytics(db, actor).await?;
    let flow = get_flow_report(db, actor).await?;
    Ok(json!({
        "teamId": actor.team_id,
        "windowDays": clamped_days,
        "generatedAt": ms_to_iso(now_ms()),
        "analytics": analytics,
        "flow": flow,
    }))
}

pub async fn list_approval_policies(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let rows: Vec<(String, String, String, String, i64, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "actionPattern", "minimumRole", "requiresApproval", "enabled", "createdAt"
        FROM "ApprovalPolicy"
        WHERE "workspaceId" = ?
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(|(id, name, pattern, min_role, req, enabled, created)| {
            json!({
                "id": id,
                "workspaceId": workspace_id,
                "name": name,
                "actionPattern": pattern,
                "minimumRole": min_role,
                "requiresApproval": req != 0,
                "enabled": enabled != 0,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_approval_policy(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let name = body["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("Policy name is required"))?;
    let action_pattern = body["actionPattern"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("actionPattern is required"))?;
    let min_role: Role = body["minimumRole"]
        .as_str()
        .unwrap_or("ADMIN")
        .parse()
        .map_err(|_| DomainError::validation("Invalid minimumRole"))?;
    let requires_approval = body["requiresApproval"].as_bool().unwrap_or(true);
    let enabled = body["enabled"].as_bool().unwrap_or(true);
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ApprovalPolicy"
            ("id", "workspaceId", "name", "actionPattern", "minimumRole", "requiresApproval",
             "enabled", "createdById", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(workspace_id)
    .bind(name)
    .bind(action_pattern)
    .bind(min_role.as_str())
    .bind(if requires_approval { 1 } else { 0 })
    .bind(if enabled { 1 } else { 0 })
    .bind(&principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "workspaceId": workspace_id,
        "name": name,
        "actionPattern": action_pattern,
        "minimumRole": min_role.as_str(),
        "requiresApproval": requires_approval,
        "enabled": enabled,
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn delete_approval_policy(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    policy_id: &str,
) -> DomainResult<()> {
    assert_workspace_member(db, principal, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "ApprovalPolicy" WHERE "id" = ? AND "workspaceId" = ?"#)
        .bind(policy_id)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Approval policy not found"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 5. Inbound Email, Sentry, Slack Commands/Interactivity, SCIM Groups, Session Revoke
// ---------------------------------------------------------------------------

async fn resolve_team_inbound_actor(db: &Database, team_id: &str) -> DomainResult<TeamActor> {
    let row: Option<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
    )> = sqlx::query_as(
        r#"
            SELECT tm."userId", u."email", t."workspaceId", u."name", t."slug", t."key"
            FROM "Membership" tm
            INNER JOIN "User" u ON u."id" = tm."userId"
            INNER JOIN "Team" t ON t."id" = tm."teamId"
            WHERE tm."teamId" = ?
            ORDER BY CASE tm."role" WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END ASC
            LIMIT 1
            "#,
    )
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((user_id, email, workspace_id, name, team_slug, team_key)) = row else {
        return Err(DomainError::not_found("Team not found"));
    };
    Ok(TeamActor {
        principal: Principal {
            user_id,
            email,
            name,
            via: verk_domain::AuthVia::ApiKey,
            api_key_id: None,
            service_account_id: None,
            scopes: vec!["*".to_string()],
        },
        team_id: team_id.to_string(),
        team_slug,
        team_key: team_key.unwrap_or_else(|| "TEAM".to_string()),
        workspace_id,
        role: Role::Admin,
        guest_project_ids: Vec::new(),
    })
}

async fn resolve_provider_secret_for_team(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    provider: &str,
    env_key: &str,
) -> DomainResult<String> {
    if let Ok(val) = std::env::var(env_key)
        && !val.trim().is_empty()
    {
        return Ok(val);
    }
    let row: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT ic."ciphertext"
        FROM "IntegrationCredential" ic
        INNER JOIN "Team" t ON t."workspaceId" = ic."workspaceId"
        WHERE t."id" = ? AND lower(ic."provider") = ?
          AND (ic."teamId" IS NULL OR ic."teamId" = ?)
        ORDER BY ic."updatedAt" DESC
        LIMIT 1
        "#,
    )
    .bind(team_id)
    .bind(provider)
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if let Some((ciphertext,)) = row {
        return secrets.decrypt(&ciphertext);
    }
    Err(DomainError::unauthorized(format!(
        "Inbound {provider} integration secret is not configured"
    )))
}

/// Authenticated email-to-issue intake (`POST /api/teams/{teamId}/email`).
/// Verifies HMAC-SHA256 signature and deduplicates by `messageId`.
pub async fn ingest_email_to_issue(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    raw_body: &str,
    signature_header: Option<&str>,
) -> DomainResult<Value> {
    let secret =
        resolve_provider_secret_for_team(db, secrets, team_id, "email", "EMAIL_INTAKE_SECRET")
            .await?;
    let sig = signature_header
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| DomainError::unauthorized("Missing X-Verk-Signature header"))?;
    if !verify_webhook_signature(&secret, raw_body, sig) {
        return Err(DomainError::unauthorized("Invalid email intake signature"));
    }
    let payload: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid JSON email payload"))?;
    let subject = payload["subject"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("Email subject is required"))?;
    let sender = payload["from"].as_str().unwrap_or("unknown@sender");
    let text = payload["text"]
        .as_str()
        .or_else(|| payload["body"].as_str())
        .unwrap_or("");
    let message_id = payload["messageId"].as_str().map(str::trim);

    // Deduplicate repeated webhook deliveries by messageId using SamlSeen/DomainEvent key.
    if let Some(mid) = message_id
        && !mid.is_empty()
    {
        let existing: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "Issue" WHERE "teamId" = ? AND "description" LIKE ? LIMIT 1"#,
        )
        .bind(team_id)
        .bind(format!("%[email:{mid}]%"))
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if let Some((existing_id,)) = existing {
            return Ok(json!({ "deduplicated": true, "issueId": existing_id }));
        }
    }

    let actor = resolve_team_inbound_actor(db, team_id).await?;
    let marker = message_id
        .filter(|m| !m.is_empty())
        .map(|m| format!("\n\n<!-- [email:{m}] -->"))
        .unwrap_or_default();
    let description = format!("**From:** {sender}\n\n{text}{marker}");
    let created = create_issue(
        db,
        &actor,
        CreateIssueInput {
            title: subject.to_string(),
            description: Some(description),
            status: Some("BACKLOG".to_string()),
            ..Default::default()
        },
        false,
    )
    .await?;

    Ok(json!({ "deduplicated": false, "issue": created }))
}

/// Authenticated Sentry alert/event intake (`POST /api/teams/{teamId}/sentry`).
/// Verifies HMAC-SHA256 `Sentry-Hook-Signature` and deduplicates by Sentry issue/event fingerprint.
pub async fn ingest_sentry_event_to_issue(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    raw_body: &str,
    signature_header: Option<&str>,
) -> DomainResult<Value> {
    let secret =
        resolve_provider_secret_for_team(db, secrets, team_id, "sentry", "SENTRY_WEBHOOK_SECRET")
            .await?;
    let sig = signature_header
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| DomainError::unauthorized("Missing Sentry-Hook-Signature header"))?;
    if !verify_webhook_signature(&secret, raw_body, sig) {
        return Err(DomainError::unauthorized(
            "Invalid Sentry webhook signature",
        ));
    }
    let payload: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid JSON Sentry payload"))?;
    let data = payload.get("data").unwrap_or(&payload);
    let issue_obj = data
        .get("issue")
        .or_else(|| data.get("event"))
        .unwrap_or(data);
    let title = issue_obj["title"]
        .as_str()
        .or_else(|| payload["message"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Sentry alert");
    let sentry_id = issue_obj["id"]
        .as_str()
        .or_else(|| payload["event_id"].as_str())
        .unwrap_or("");
    let culprit = issue_obj["culprit"].as_str().unwrap_or("");
    let permalink = issue_obj["permalink"].as_str().unwrap_or("");

    if !sentry_id.is_empty() {
        let existing: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "Issue" WHERE "teamId" = ? AND "description" LIKE ? LIMIT 1"#,
        )
        .bind(team_id)
        .bind(format!("%[sentry:{sentry_id}]%"))
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if let Some((existing_id,)) = existing {
            return Ok(json!({ "deduplicated": true, "issueId": existing_id }));
        }
    }

    let actor = resolve_team_inbound_actor(db, team_id).await?;
    let description = format!(
        "**Sentry Alert**\n\n- Culprit: `{culprit}`\n- Link: {permalink}\n\n<!-- [sentry:{sentry_id}] -->"
    );
    let created = create_issue(
        db,
        &actor,
        CreateIssueInput {
            title: format!("[Sentry] {title}"),
            description: Some(description),
            priority: Some("HIGH".to_string()),
            ..Default::default()
        },
        false,
    )
    .await?;

    Ok(json!({ "deduplicated": false, "issue": created }))
}

/// Handles Slack slash commands (`POST /api/slack/command`) and creates issues for the mapped team.
pub async fn handle_slack_command(
    db: &Database,
    slack_team_id: &str,
    text: &str,
) -> DomainResult<Value> {
    let team_row: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Team" WHERE "slackTeamId" = ? LIMIT 1"#)
            .bind(slack_team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((team_id,)) = team_row else {
        return Err(DomainError::not_found(
            "No Verk team configured for this Slack workspace",
        ));
    };
    let clean = text.trim();
    if clean.is_empty() {
        return Ok(json!({
            "response_type": "ephemeral",
            "text": "Usage: /verk <issue title>",
        }));
    }
    let actor = resolve_team_inbound_actor(db, &team_id).await?;
    let created = create_issue(
        db,
        &actor,
        CreateIssueInput {
            title: clean.to_string(),
            description: Some("Created via Slack slash command".to_string()),
            ..Default::default()
        },
        false,
    )
    .await?;
    Ok(json!({
        "response_type": "in_channel",
        "text": format!("Created {} — {}", created.identifier, created.title),
        "issue": created,
    }))
}

/// Handles Slack interactive block actions (`POST /api/slack/interactivity`).
pub async fn handle_slack_interactivity(db: &Database, payload: &Value) -> DomainResult<Value> {
    let slack_team_id = payload["team"]["id"].as_str().unwrap_or("");
    let action = payload["actions"]
        .as_array()
        .and_then(|arr| arr.first())
        .ok_or_else(|| DomainError::validation("Missing Slack action"))?;
    let issue_id = action["value"]
        .as_str()
        .ok_or_else(|| DomainError::validation("Missing issueId in Slack action value"))?;
    let action_id = action["action_id"].as_str().unwrap_or("");

    let team_row: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Team" WHERE "slackTeamId" = ? LIMIT 1"#)
            .bind(slack_team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((team_id,)) = team_row else {
        return Err(DomainError::not_found("Mapped Slack team not found"));
    };
    let actor = resolve_team_inbound_actor(db, &team_id).await?;
    let next_status = match action_id {
        "complete_issue" => Some("DONE".to_string()),
        "start_issue" => Some("IN_PROGRESS".to_string()),
        "accept_triage" => Some("TODO".to_string()),
        _ => None,
    };
    let updated = update_issue(
        db,
        &actor,
        issue_id,
        UpdateIssueInput {
            status: next_status,
            ..Default::default()
        },
        false,
    )
    .await?;
    Ok(json!({ "ok": true, "issue": updated }))
}

/// SCIM Groups CRUD (`POST /api/scim/Groups`, `GET/PATCH/DELETE /api/scim/Groups/{id}`).
/// Groups map directly to workspace Teams for workspace-scoped directory provisioning.
pub async fn scim_create_group(
    db: &Database,
    workspace_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    let display_name = body["displayName"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("SCIM Group displayName is required"))?;
    let id = new_id();
    let slug_base: String = display_name
        .to_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let slug = format!("{}-{}", slug_base.trim_matches('-'), &id[..6]);
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "Team" ("id", "name", "slug", "workspaceId", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(display_name)
    .bind(&slug)
    .bind(workspace_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"],
        "id": id,
        "displayName": display_name,
        "members": [],
    }))
}

pub async fn scim_get_group(
    db: &Database,
    workspace_id: &str,
    group_id: &str,
) -> DomainResult<Value> {
    let row: Option<(String, String)> =
        sqlx::query_as(r#"SELECT "id", "name" FROM "Team" WHERE "id" = ? AND "workspaceId" = ?"#)
            .bind(group_id)
            .bind(workspace_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name)) = row else {
        return Err(DomainError::not_found("SCIM Group not found"));
    };
    let members: Vec<(String, String)> = sqlx::query_as(
        r#"
        SELECT u."id", u."email"
        FROM "Membership" tm
        INNER JOIN "User" u ON u."id" = tm."userId"
        WHERE tm."teamId" = ?
        "#,
    )
    .bind(&id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:Group"],
        "id": id,
        "displayName": name,
        "members": members.into_iter().map(|(uid, email)| json!({ "value": uid, "display": email })).collect::<Vec<_>>(),
    }))
}

pub async fn scim_update_group(
    db: &Database,
    workspace_id: &str,
    group_id: &str,
    body: &Value,
) -> DomainResult<Value> {
    let _ = scim_get_group(db, workspace_id, group_id).await?;
    let display_name = body["displayName"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(name) = display_name {
        sqlx::query(
            r#"UPDATE "Team" SET "name" = ?, "updatedAt" = ? WHERE "id" = ? AND "workspaceId" = ?"#,
        )
        .bind(name)
        .bind(now)
        .bind(group_id)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    scim_get_group(db, workspace_id, group_id).await
}

pub async fn scim_delete_group(
    db: &Database,
    workspace_id: &str,
    group_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Team" WHERE "id" = ? AND "workspaceId" = ?"#)
        .bind(group_id)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("SCIM Group not found"));
    }
    Ok(())
}

/// Revokes one individual session owned by the authenticated user (`DELETE /api/account/sessions/{sessionId}`).
pub async fn revoke_single_session(
    db: &Database,
    principal: &Principal,
    session_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Session" WHERE "id" = ? AND "userId" = ?"#)
        .bind(session_id)
        .bind(&principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Session not found"));
    }
    Ok(())
}
