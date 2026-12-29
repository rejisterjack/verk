use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, IssueStatus, Principal, Priority, Role, TeamActor, assert_role,
    ms_to_iso, new_id, now_ms, verify_webhook_signature,
};

use crate::issues::{CreateIssueInput, UpdateIssueInput, create_issue_tx, update_issue};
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
        FROM "TriageRule" WHERE "id" = $1 AND "teamId" = $2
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
        SET "titleContains" = $1, "priority" = $2, "labelId" = $3, "setAssigneeId" = $4,
            "setStatus" = $5, "addLabelId" = $6, "position" = $7
        WHERE "id" = $8 AND "teamId" = $9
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
    let res = sqlx::query(r#"DELETE FROM "TriageRule" WHERE "id" = $1 AND "teamId" = $2"#)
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
        sqlx::query_as(r#"SELECT "id" FROM "TriageRule" WHERE "teamId" = $1"#)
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
        sqlx::query(r#"UPDATE "TriageRule" SET "position" = $1 WHERE "id" = $2 AND "teamId" = $3"#)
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
        WHERE "teamId" = $1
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
        FROM "Cycle" WHERE "id" = $1 AND "teamId" = $2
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
        r#"UPDATE "Cycle" SET "name" = $1, "capacityPoints" = $2, "updatedAt" = $3 WHERE "id" = $4 AND "teamId" = $5"#,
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
    let res = sqlx::query(r#"DELETE FROM "Cycle" WHERE "id" = $1 AND "teamId" = $2"#)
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
        r#"UPDATE "Cycle" SET "archivedAt" = $1, "isActive" = CASE WHEN $2::bigint IS NOT NULL THEN 0 ELSE "isActive" END, "updatedAt" = $3 WHERE "id" = $4 AND "teamId" = $5"#,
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
        FROM "Project" WHERE "id" = $1 AND "teamId" = $2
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
        r#"UPDATE "Project" SET "archivedAt" = NULL, "updatedAt" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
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
        WHERE "workspaceId" = $1 AND "archivedAt" IS NULL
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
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
        r#"UPDATE "ProjectState" SET "archivedAt" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "workspaceId" = $4"#,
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
    let patch = body
        .as_object()
        .ok_or_else(|| DomainError::validation("Expected an initiative patch"))?;
    if patch.is_empty()
        || patch.keys().any(|k| {
            !matches!(
                k.as_str(),
                "name" | "health" | "targetDate" | "parentId" | "projectIds"
            )
        })
    {
        return Err(DomainError::validation("Unsupported initiative change"));
    }
    let name = patch
        .get("name")
        .map(|v| {
            v.as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| DomainError::validation("Initiative name is required"))
        })
        .transpose()?;
    let health = patch
        .get("health")
        .map(|v| {
            v.as_str()
                .filter(|s| matches!(*s, "ON_TRACK" | "AT_RISK" | "OFF_TRACK"))
                .ok_or_else(|| DomainError::validation("Invalid initiative health"))
        })
        .transpose()?;
    let target = match patch.get("targetDate") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_str()
                .and_then(verk_domain::parse_iso_to_ms)
                .ok_or_else(|| DomainError::validation("Invalid targetDate"))?,
        ),
    };
    // Omitted dates are preserved, explicit null clears a date.
    let mut tx = db.begin_write().await?;
    let parent = match patch.get("parentId") {
        None | Some(Value::Null) => None,
        Some(value) => {
            let id = value
                .as_str()
                .ok_or_else(|| DomainError::validation("Invalid parent"))?;
            let (exists,cycle):(bool,bool)=sqlx::query_as(r#"WITH RECURSIVE ancestors(id,"parentId") AS (
                SELECT id,"parentId" FROM "Initiative" WHERE "teamId"=$1 AND id=$2
                UNION SELECT i.id,i."parentId" FROM "Initiative" i JOIN ancestors a ON i.id=a."parentId" WHERE i."teamId"=$3
            ) SELECT EXISTS(SELECT 1 FROM ancestors), EXISTS(SELECT 1 FROM ancestors WHERE id=$4)"#)
                .bind(&actor.team_id).bind(id).bind(&actor.team_id).bind(initiative_id)
                .fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
            if !exists || cycle {
                return Err(DomainError::validation(
                    "Choose a parent in this team outside this initiative's descendants",
                ));
            }
            Some(id)
        }
    };
    let (name, health, date, parent, created): (String, String, Option<i64>, Option<String>, i64) = sqlx::query_as(
        r#"UPDATE "Initiative" SET "name" = COALESCE($1, "name"),
           "health" = COALESCE($2, "health"), "targetDate" = CASE WHEN $3 THEN $4 ELSE "targetDate" END,
           "parentId"=CASE WHEN $5 THEN $6 ELSE "parentId" END,
           "updatedAt" = $7 WHERE "id" = $8 AND "teamId" = $9
           RETURNING "name", "health", "targetDate", "parentId", "createdAt""#,
    )
    .bind(name).bind(health).bind(patch.contains_key("targetDate")).bind(target)
    .bind(patch.contains_key("parentId")).bind(parent).bind(now_ms()).bind(initiative_id).bind(&actor.team_id)
    .fetch_optional(tx.conn()).await.map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::not_found("Initiative not found"))?;
    if let Some(values) = patch.get("projectIds") {
        let projects = values
            .as_array()
            .ok_or_else(|| DomainError::validation("Expected project IDs"))?;
        let mut desired = std::collections::BTreeSet::new();
        for project in projects {
            let id = project
                .as_str()
                .ok_or_else(|| DomainError::validation("Invalid project"))?;
            desired.insert(id.to_owned());
        }
        let current:Vec<String>=sqlx::query_scalar(r#"SELECT id FROM "Project" WHERE "teamId"=$1 AND "archivedAt" IS NULL AND
            ("initiativeId"=$2 OR EXISTS(SELECT 1 FROM "ProjectInitiative" pi WHERE pi."projectId"="Project".id AND pi."initiativeId"=$3))"#)
            .bind(&actor.team_id).bind(initiative_id).bind(initiative_id).fetch_all(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        for id in current {
            if desired.remove(&id) {
                continue;
            }
            sqlx::query(
                r#"DELETE FROM "ProjectInitiative" WHERE "projectId"=$1 AND "initiativeId"=$2"#,
            )
            .bind(&id)
            .bind(initiative_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            sqlx::query(r#"UPDATE "Project" SET "initiativeId"=CASE WHEN "initiativeId"=$1 THEN
                (SELECT pi."initiativeId" FROM "ProjectInitiative" pi JOIN "Initiative" i ON i.id=pi."initiativeId" WHERE pi."projectId"=$2 AND i."teamId"=$3 ORDER BY pi."sortOrder",pi."createdAt" LIMIT 1)
                ELSE "initiativeId" END,revision=revision+1,"updatedAt"=$4 WHERE id=$5 AND "teamId"=$6"#)
                .bind(initiative_id).bind(&id).bind(&actor.team_id).bind(now_ms()).bind(&id).bind(&actor.team_id)
                .execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        }
        for id in desired {
            let changed=sqlx::query(r#"UPDATE "Project" SET "initiativeId"=coalesce("initiativeId",$1),revision=revision+1,"updatedAt"=$2 WHERE id=$3 AND "teamId"=$4 AND "archivedAt" IS NULL"#)
                .bind(initiative_id).bind(now_ms()).bind(&id).bind(&actor.team_id).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
            if changed.rows_affected() == 0 {
                return Err(DomainError::not_found("Project not available in this team"));
            }
            sqlx::query(r#"INSERT INTO "ProjectInitiative"(id,"projectId","initiativeId") VALUES($1,$2,$3)"#)
                .bind(new_id())
                .bind(id)
                .bind(initiative_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }
    tx.commit().await?;
    Ok(json!({
        "id": initiative_id, "teamId": actor.team_id, "name": name, "health": health,
        "targetDate": date.map(ms_to_iso), "parentId": parent, "createdAt": ms_to_iso(created)
    }))
}

pub async fn delete_initiative(
    db: &Database,
    actor: &TeamActor,
    initiative_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Initiative" WHERE "id" = $1 AND "teamId" = $2"#)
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
        Option<String>,
        Option<i64>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "description", "version", "commitSha", "pipelineId", "stageId",
               "targetDate", "completedAt", "revision"
        FROM "Release" WHERE "id" = $1 AND "teamId" = $2
        "#,
    )
    .bind(release_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name, desc, version, commit, pipeline, stage, target, completed, rev)) = row
    else {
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
        "stageId":stage,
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
    let optional = |key: &str| -> DomainResult<Option<String>> {
        match body.get(key).unwrap_or(&cur[key]) {
            Value::Null => Ok(None),
            Value::String(v) => Ok(Some(v.trim().to_owned()).filter(|v| !v.is_empty())),
            _ => Err(DomainError::validation("Expected text or null")),
        }
    };
    let version = optional("version")?;
    let commit = optional("commitSha")?;
    let pipeline = optional("pipelineId")?;
    let stage = optional("stageId")?;
    let target = optional("targetDate")?
        .map(|date| {
            verk_domain::parse_iso_to_ms(&date)
                .ok_or_else(|| DomainError::validation("Invalid target date"))
        })
        .transpose()?;
    let revision = body
        .get("revision")
        .unwrap_or(&cur["revision"])
        .as_i64()
        .ok_or_else(|| DomainError::validation("Invalid revision"))?;
    if cur["revision"].as_i64() != Some(revision) {
        return Err(DomainError::conflict(
            "Release changed",
            cur["revision"].as_i64(),
        ));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(id) = &pipeline {
        let valid: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "Pipeline" WHERE id=$1 AND "teamId"=$2)"#,
        )
        .bind(id)
        .bind(&actor.team_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if !valid {
            return Err(DomainError::not_found("Pipeline unavailable"));
        }
    }
    let stage_type: Option<String> = if let Some(id) = &stage {
        Some(
            sqlx::query_scalar(
                r#"SELECT type FROM "PipelineStage" WHERE id=$1 AND "teamId"=$2 AND "pipelineId" IS NOT DISTINCT FROM $3"#,
            )
            .bind(id)
            .bind(&actor.team_id)
            .bind(&pipeline)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .ok_or_else(|| DomainError::validation("Choose a stage belonging to this pipeline"))?,
        )
    } else {
        None
    };
    let completed = if stage_type.is_some() {
        Some(stage_type.as_deref() == Some("completed"))
    } else {
        body.get("completed").and_then(Value::as_bool)
    };
    let changed=sqlx::query(r#"UPDATE "Release" SET name=$1,description=$2,version=$3,"commitSha"=$4,"pipelineId"=$5,"stageId"=$6,"targetDate"=$7,
        "completedAt"=CASE WHEN $8::boolean IS NULL THEN "completedAt" WHEN $9 THEN coalesce("completedAt",$10) ELSE NULL END,
        "startedAt"=CASE WHEN $11 THEN coalesce("startedAt",$12) ELSE "startedAt" END,
        "canceledAt"=CASE WHEN $13 THEN coalesce("canceledAt",$14) ELSE NULL END,
        revision=revision+1,"updatedAt"=$15 WHERE id=$16 AND "teamId"=$17 AND revision=$18"#)
        .bind(&name).bind(&desc).bind(&version).bind(&commit).bind(&pipeline).bind(&stage).bind(target)
        .bind(completed).bind(completed).bind(now)
        .bind(matches!(stage_type.as_deref(),Some("started"|"completed"))).bind(now)
        .bind(stage_type.as_deref()==Some("canceled")).bind(now)
        .bind(now).bind(release_id).bind(&actor.team_id).bind(revision)
        .execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::conflict("Release changed", None));
    }
    sqlx::query(r#"INSERT INTO "ReleaseHistory"(id,"releaseId","actorId",action,entries,"createdAt") VALUES($1,$2,$3,'updated',$4,$5)"#)
        .bind(new_id()).bind(release_id).bind(&actor.principal.user_id)
        .bind(json!({"stageId":stage,"version":version,"commitSha":commit,"revision":revision+1}).to_string())
        .bind(now).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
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
    let res = sqlx::query(r#"DELETE FROM "Release" WHERE "id" = $1 AND "teamId" = $2"#)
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
        r#"SELECT "role" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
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
        WHERE g."spaceId" = $1 AND s."workspaceId" = $2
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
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
        r#"DELETE FROM "KnowledgeSpaceGrant" WHERE "id" = $1 AND "spaceId" = $2 AND "workspaceId" = $3"#,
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

pub struct KnowledgeAccess {
    workspace: crate::knowledge::WorkspaceKnowledgeActor,
    role_cap: Option<Role>,
}

impl KnowledgeAccess {
    pub async fn resolve(
        db: &Database,
        principal: Principal,
        workspace_id: &str,
        scoped_team_id: Option<&str>,
        role_cap: Option<Role>,
    ) -> DomainResult<Self> {
        principal.require_scope("knowledge:read")?;
        let workspace = crate::knowledge::resolve_workspace_knowledge_actor(
            db,
            principal,
            workspace_id,
            scoped_team_id,
            role_cap,
        )
        .await?;
        Ok(Self {
            workspace,
            role_cap,
        })
    }

    async fn visible(&self, db: &Database, id: &str) -> DomainResult<bool> {
        use crate::knowledge::{
            KnowledgeCapability, require_document_capability, resolve_document_actor,
        };
        let workspace = &self.workspace;
        let result = async {
            let actor = resolve_document_actor(
                db,
                workspace.principal.clone(),
                &workspace.workspace_id,
                id,
                workspace.scoped_team_id.as_deref(),
                self.role_cap,
            )
            .await?;
            require_document_capability(db, &actor, id, KnowledgeCapability::View).await
        }
        .await;
        match result {
            Ok(()) => Ok(true),
            Err(DomainError::Forbidden(_) | DomainError::NotFound(_)) => Ok(false),
            Err(err) => Err(err),
        }
    }
}

pub async fn list_space_pages(
    db: &Database,
    access: &KnowledgeAccess,
    space_id: &str,
) -> DomainResult<Vec<Value>> {
    let workspace_id = &access.workspace.workspace_id;
    let rows: Vec<(String, String, Option<String>, f64, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "parentId", "position", "lifecycle", "revision", "updatedAt"
        FROM "Document"
        WHERE "workspaceId" = $1 AND "spaceId" = $2 AND "archivedAt" IS NULL
        ORDER BY "position" ASC, "updatedAt" DESC
        "#,
    )
    .bind(workspace_id)
    .bind(space_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut pages = Vec::new();
    for (id, title, parent_id, pos, lifecycle, rev, updated) in rows {
        if !access.visible(db, &id).await? {
            continue;
        }
        let parent_id = match parent_id {
            Some(parent) if access.visible(db, &parent).await? => Some(parent),
            _ => None,
        };
        pages.push(json!({
                "id": id,
                "spaceId": space_id,
                "title": title,
                "parentId": parent_id,
                "position": pos,
                "lifecycle": lifecycle,
                "revision": rev,
                "updatedAt": ms_to_iso(updated),
        }));
    }
    Ok(pages)
}

pub async fn export_knowledge_page_markdown(
    db: &Database,
    access: &KnowledgeAccess,
    page_id: &str,
) -> DomainResult<(String, String)> {
    let workspace_id = &access.workspace.workspace_id;
    if !access.visible(db, page_id).await? {
        return Err(DomainError::not_found("Document page not found"));
    }
    let row: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title", "body" FROM "Document" WHERE "id" = $1 AND "workspaceId" = $2 AND "archivedAt" IS NULL"#,
    )
    .bind(page_id)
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
    access: &KnowledgeAccess,
    q: &str,
) -> DomainResult<Vec<Value>> {
    let workspace_id = &access.workspace.workspace_id;
    let pattern = format!("%{}%", q.trim().to_lowercase());
    let mut results = Vec::new();
    let mut offset = 0_i64;
    loop {
        let rows: Vec<(String, String, Option<String>, String, i64)> = sqlx::query_as(
            r#"
        SELECT "id", "title", "spaceId", "lifecycle", "updatedAt"
        FROM "Document"
        WHERE "workspaceId" = $1 AND "archivedAt" IS NULL
          AND (lower("title") LIKE $2 OR lower("body") LIKE $3)
        ORDER BY "updatedAt" DESC, "id"
        LIMIT 100 OFFSET $4
        "#,
        )
        .bind(workspace_id)
        .bind(&pattern)
        .bind(&pattern)
        .bind(offset)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        let count = rows.len();
        for (id, title, space_id, lifecycle, updated) in rows {
            if !access.visible(db, &id).await? {
                continue;
            }
            results.push(json!({
                    "id": id,
                    "title": title,
                    "spaceId": space_id,
                    "lifecycle": lifecycle,
                    "updatedAt": ms_to_iso(updated),
            }));
            if results.len() == 50 {
                return Ok(results);
            }
        }
        if count < 100 {
            break;
        }
        offset += 100;
    }
    Ok(results)
}

// ---------------------------------------------------------------------------
// 4. Reports, Dashboards, Widgets, Analytics Export & Approval Policies
// ---------------------------------------------------------------------------

pub async fn run_insight_report(
    db: &Database,
    actor: &TeamActor,
    report_id: &str,
) -> DomainResult<Value> {
    crate::dashboards::run(db, actor, report_id).await
}

pub async fn delete_insight_report(
    db: &Database,
    actor: &TeamActor,
    report_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"DELETE FROM "InsightReport" WHERE "id" = $1 AND "teamId" = $2 AND "ownerId"=$3"#,
    )
    .bind(report_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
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
    let res = sqlx::query(
        r#"DELETE FROM "Dashboard" WHERE "id" = $1 AND "teamId" = $2 AND "ownerId"=$3"#,
    )
    .bind(dashboard_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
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
        WHERE "id" = $1 AND "dashboardId" = $2
          AND EXISTS (SELECT 1 FROM "Dashboard" WHERE "id" = $3 AND "teamId" = $4 AND "ownerId"=$5)
        "#,
    )
    .bind(widget_id)
    .bind(dashboard_id)
    .bind(dashboard_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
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
        WHERE "workspaceId" = $1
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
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
    let res = sqlx::query(r#"DELETE FROM "ApprovalPolicy" WHERE "id" = $1 AND "workspaceId" = $2"#)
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
    let (user_id, email, name): (String, String, Option<String>) = sqlx::query_as(
        r#"SELECT u.id,u.email,u.name FROM "Membership" m JOIN "User" u ON u.id=m."userId"
         WHERE m."teamId"=$1 AND u.disabled=0 AND m.role IN ('OWNER','ADMIN','MEMBER')
         ORDER BY CASE m.role WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END, u.id LIMIT 1"#,
    )
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(intake_storage)?
    .ok_or_else(|| DomainError::forbidden("No active team member for intake"))?;
    inbound_actor(db, team_id, user_id, email, name).await
}

async fn inbound_actor(
    db: &Database,
    team_id: &str,
    user_id: String,
    email: String,
    name: Option<String>,
) -> DomainResult<TeamActor> {
    let principal = Principal {
        user_id,
        email,
        name,
        via: verk_domain::AuthVia::ApiKey,
        api_key_id: None,
        service_account_id: None,
        scopes: vec!["issues:write".into()],
    };
    let actor =
        crate::auth::resolve_team_actor(db, principal, team_id, Role::Member, Some(Role::Member))
            .await?;
    if actor.team_id != team_id {
        return Err(DomainError::forbidden("Team mismatch"));
    }
    Ok(actor)
}

fn intake_storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Could not persist inbound delivery".into())
}

async fn lock_intake(tx: &mut verk_db::WriteTx, kind: &str, key: &str) -> DomainResult<()> {
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
        .bind(format!("verk:intake:{kind}:{key}"))
        .execute(tx.conn())
        .await
        .map_err(intake_storage)?;
    Ok(())
}

struct Delivery<'a> {
    actor: &'a TeamActor,
    kind: &'static str,
    key: String,
}

impl<'a> Delivery<'a> {
    fn new(actor: &'a TeamActor, kind: &'static str, id: &str) -> DomainResult<Self> {
        let id = id.trim();
        if id.is_empty() || id.len() > 512 {
            return Err(DomainError::validation("A delivery identifier is required"));
        }
        Ok(Self {
            actor,
            kind,
            key: format!("{}:{id}", actor.team_id),
        })
    }
    async fn replay(&self, tx: &mut verk_db::WriteTx) -> DomainResult<Option<Value>> {
        let provider = match self.kind {
            "email_intake" => "email",
            "sentry_intake" => "sentry",
            _ => "slack",
        };
        crate::connectors::allow_intake_tx(tx, &self.actor.workspace_id, provider, false).await?;
        let active:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON m."userId"=u.id JOIN "Team" t ON t.id=m."teamId" WHERE u.id=$1 AND u.disabled=0 AND t.id=$2 AND t."workspaceId"=$3 AND m.role IN ('OWNER','ADMIN','MEMBER'))"#)
        .bind(&self.actor.principal.user_id).bind(&self.actor.team_id).bind(&self.actor.workspace_id)
        .fetch_one(tx.conn()).await.map_err(intake_storage)?;
        if !active {
            return Err(DomainError::forbidden("Member no longer active"));
        }
        // Lock even when the receipt does not exist yet. A waiter sees either
        // a committed receipt or a rolled-back delivery at READ COMMITTED.
        lock_intake(tx, self.kind, &self.key).await?;
        let id:Option<String>=sqlx::query_scalar(r#"SELECT ("payloadJson"::jsonb->>'issueId') FROM "EffectReceipt" WHERE "workspaceId"=$1 AND "effectKind"=$2 AND "dedupeKey"=$3"#)
        .bind(&self.actor.workspace_id).bind(self.kind).bind(&self.key)
        .fetch_optional(tx.conn()).await.map_err(intake_storage)?;
        Ok(id.map(|id| json!({"ok":true,"deduplicated":true,"issueId":id})))
    }

    async fn commit(
        &self,
        db: &Database,
        mut tx: verk_db::WriteTx,
        id: &str,
        event: crate::events::DomainEventRecord,
    ) -> DomainResult<crate::issues::IssueDto> {
        let now = now_ms();
        sqlx::query(r#"INSERT INTO "EffectReceipt" (id,"workspaceId","effectKind","dedupeKey",status,"payloadJson","createdAt","updatedAt") VALUES($1,$2,$3,$4,'completed',$5,$6,$7)"#)
        .bind(new_id()).bind(&self.actor.workspace_id).bind(self.kind).bind(&self.key)
        .bind(json!({"issueId":id,"actorId":self.actor.principal.user_id}).to_string()).bind(now).bind(now)
        .execute(tx.conn()).await.map_err(intake_storage)?;
        tx.commit().await?;
        crate::events::dispatch_domain_event(db, false, &event).await;
        crate::issues::get_issue(db, self.actor, id).await
    }
}

async fn resolve_provider_secret_for_team(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    provider: &str,
    env_keys: &[&str],
) -> DomainResult<String> {
    for key in env_keys {
        if let Ok(val) = std::env::var(key)
            && !val.trim().is_empty()
        {
            return Ok(val);
        }
    }
    let row: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT ic."ciphertext"
        FROM "IntegrationCredential" ic
        INNER JOIN "Team" t ON t."workspaceId" = ic."workspaceId"
        WHERE t."id" = $1 AND lower(ic."provider") = $2
          AND (ic."teamId" IS NULL OR ic."teamId" = $3)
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
    Err(DomainError::not_found(format!(
        "Inbound {provider} integration secret is not configured"
    )))
}

fn is_email_auto_loop(payload: &Value, sender: &str) -> bool {
    let sender_lc = sender.to_ascii_lowercase();
    if sender_lc.contains("mailer-daemon@")
        || sender_lc.contains("postmaster@")
        || sender_lc.starts_with("noreply@")
        || sender_lc.starts_with("no-reply@")
    {
        return true;
    }
    let headers = payload.get("headers").and_then(Value::as_object);
    if let Some(h) = headers {
        for (k, v) in h {
            let kl = k.to_ascii_lowercase();
            let vl = v.as_str().unwrap_or("").trim().to_ascii_lowercase();
            if kl == "list-id" || kl == "list-unsubscribe" {
                return true;
            }
            if kl == "auto-submitted" && !vl.is_empty() && vl != "no" {
                return true;
            }
            if kl == "precedence" && matches!(vl.as_str(), "bulk" | "junk" | "auto_reply" | "list")
            {
                return true;
            }
            if kl == "x-auto-response-suppress" && !vl.is_empty() {
                return true;
            }
        }
    }
    false
}

fn email_subject(mut subject: &str) -> &str {
    subject = subject.trim();
    while let Some((prefix, rest)) = subject.split_once(':') {
        if !matches!(
            prefix.trim().to_ascii_lowercase().as_str(),
            "re" | "fw" | "fwd"
        ) {
            break;
        }
        subject = rest.trim_start();
    }
    subject
}

fn email_text(text: &str) -> String {
    text.lines()
        .take_while(|line| {
            let line = line.trim();
            !(line.starts_with('>')
                || line == "--"
                || line.eq_ignore_ascii_case("-----Original Message-----")
                || (line.starts_with("On ") && line.ends_with(" wrote:")))
        })
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

fn company_domain(domain: &str) -> Option<&str> {
    match domain {
        "gmail.com" | "googlemail.com" | "outlook.com" | "live.com" | "msn.com" | "hotmail.com"
        | "yahoo.com" | "icloud.com" | "me.com" | "protonmail.com" | "proton.me" | "aol.com"
        | "fastmail.com" | "mail.com" | "hey.com" => None,
        _ => Some(domain),
    }
}

/// Authenticated email-to-issue intake (`POST /api/teams/{teamId}/email`).
/// Supports both HMAC-SHA256 (`X-Verk-Signature`) and documented Bearer token (`Authorization: Bearer ...`),
/// suppresses auto-responder loops, deduplicates durably via `EffectReceipt`, and links matching Customers.
pub async fn ingest_email_to_issue(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    raw_body: &str,
    signature_header: Option<&str>,
) -> DomainResult<Value> {
    let secret = resolve_provider_secret_for_team(
        db,
        secrets,
        team_id,
        "email",
        &["EMAIL_INTAKE_TOKEN", "EMAIL_INTAKE_SECRET"],
    )
    .await?;
    let auth_val = signature_header
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            DomainError::unauthorized("Missing X-Verk-Signature or Authorization header")
        })?;
    let verified = if let Some(bearer) = auth_val
        .strip_prefix("Bearer ")
        .or_else(|| auth_val.strip_prefix("bearer "))
    {
        let a = verk_domain::sha256_hex(bearer.trim());
        let b = verk_domain::sha256_hex(secret.trim());
        verk_domain::constant_time_eq(a.as_bytes(), b.as_bytes())
    } else {
        verify_webhook_signature(&secret, raw_body, auth_val)
    };
    if !verified {
        return Err(DomainError::unauthorized(
            "Invalid email intake credentials",
        ));
    }

    let payload: Value = serde_json::from_str(raw_body)
        .map_err(|_| DomainError::validation("Invalid JSON email payload"))?;
    let sender = payload["from"].as_str().unwrap_or("").trim();
    let sender_email = sender
        .rsplit('<')
        .next()
        .unwrap_or(sender)
        .trim_end_matches('>')
        .trim()
        .to_ascii_lowercase();
    let domain = sender_email.rsplit_once('@').map(|(_, d)| d).unwrap_or("");
    if sender_email.matches('@').count() != 1
        || sender_email.chars().any(char::is_whitespace)
        || domain.is_empty()
        || sender_email.starts_with('@')
        || sender.is_empty()
        || payload["from"].as_str().is_none()
    {
        return Err(DomainError::validation("Sender email is required"));
    }
    if is_email_auto_loop(&payload, &sender_email) {
        return Ok(json!({ "suppressed": true, "reason": "auto_responder_loop" }));
    }
    let subject = email_subject(payload["subject"].as_str().unwrap_or(""));
    if subject.is_empty() {
        return Err(DomainError::validation("Email subject is required"));
    }
    let text = email_text(
        payload["text"]
            .as_str()
            .or_else(|| payload["body"].as_str())
            .unwrap_or(""),
    );
    let message_id = payload["messageId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let actor = resolve_team_inbound_actor(db, team_id).await?;
    let fallback = verk_domain::sha256_hex(raw_body);
    let delivery = Delivery::new(&actor, "email_intake", message_id.unwrap_or(&fallback))?;
    let mut tx = db.begin_write().await?;
    if let Some(prior) = delivery.replay(&mut tx).await? {
        return Ok(prior);
    }
    let (id, event) = create_issue_tx(
        &mut tx,
        &actor,
        CreateIssueInput {
            title: subject.to_owned(),
            description: Some(format!("**From:** {sender}\n\n{text}")),
            to_triage: Some(true),
            status: Some("BACKLOG".into()),
            ..Default::default()
        },
    )
    .await?;
    let company = company_domain(domain);
    lock_intake(
        &mut tx,
        "customer",
        &format!("{team_id}:{}", company.unwrap_or(&sender_email)),
    )
    .await?;
    let matched_customer:Option<String>=sqlx::query_scalar(
        r#"SELECT c.id FROM "Customer" c LEFT JOIN "CustomerContact" cc ON cc."customerId"=c.id
         WHERE c."teamId"=$1 AND c."archivedAt" IS NULL AND
          (lower(cc.email)=$2 OR lower(c.domain)=$3 OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.domains::jsonb) AS elements(value) WHERE lower(value)=$4))
         ORDER BY CASE WHEN lower(cc.email)=$5 THEN 0 ELSE 1 END,c.id LIMIT 1"#)
        .bind(team_id).bind(&sender_email).bind(company).bind(company).bind(&sender_email)
        .fetch_optional(tx.conn()).await.map_err(intake_storage)?;
    let now = now_ms();
    let customer = if let Some(existing) = matched_customer {
        existing
    } else {
        let id = new_id();
        sqlx::query(r#"INSERT INTO "Customer"(id,"teamId",name,domain,"createdAt","updatedAt") VALUES ($1,$2,$3,$4,$5,$5)"#)
            .bind(&id).bind(team_id).bind(company.unwrap_or(&sender_email)).bind(company.unwrap_or("")).bind(now)
            .execute(tx.conn()).await.map_err(intake_storage)?;
        sqlx::query(r#"INSERT INTO "CustomerContact"(id,"customerId",name,email,"createdAt","updatedAt") VALUES ($1,$2,$3,$3,$4,$4)"#)
            .bind(new_id()).bind(&id).bind(&sender_email).bind(now)
            .execute(tx.conn()).await.map_err(intake_storage)?;
        id
    };
    sqlx::query(r#"INSERT INTO "CustomerRequest"(id,"customerId","issueId",body,priority,"createdAt","updatedAt") VALUES($1,$2,$3,$4,'MEDIUM',$5,$6)"#)
            .bind(new_id()).bind(&customer).bind(&id).bind(format!("{subject}\n\n{text}")).bind(now).bind(now)
            .execute(tx.conn()).await.map_err(intake_storage)?;
    sqlx::query(r#"INSERT INTO "AuditLog"(id,"workspaceId","teamId","actorId",action,"targetType","targetId",metadata,"createdAt") VALUES($1,$2,$3,$4,'intake.email.ingested','ISSUE',$5,$6,$7)"#)
        .bind(new_id()).bind(&actor.workspace_id).bind(team_id).bind(&actor.principal.user_id).bind(&id)
        .bind(json!({"customerId":customer}).to_string()).bind(now)
        .execute(tx.conn()).await.map_err(intake_storage)?;
    let issue = delivery.commit(db, tx, &id, event).await?;
    Ok(json!({"deduplicated":false,"issue":issue,"customerId":customer}))
}

/// Authenticated Sentry alert/event intake (`POST /api/teams/{teamId}/sentry`).
/// Verifies HMAC-SHA256 `Sentry-Hook-Signature`, filters ignored classes, maps severity to priority,
/// and deduplicates durably via `EffectReceipt`.
pub async fn ingest_sentry_event_to_issue(
    db: &Database,
    secrets: &SecretStore,
    team_id: &str,
    raw_body: &str,
    signature_header: Option<&str>,
    resource: Option<&str>,
) -> DomainResult<Value> {
    let secret = resolve_provider_secret_for_team(
        db,
        secrets,
        team_id,
        "sentry",
        &["SENTRY_WEBHOOK_SECRET"],
    )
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
    let action = payload["action"].as_str().unwrap_or("");
    let data = &payload["data"];
    let issue_obj = match (resource, action) {
        (Some("issue") | None, "created") if data["issue"].is_object() => &data["issue"],
        (Some("event_alert") | None, "triggered") if data["event"].is_object() => &data["event"],
        _ => return Ok(json!({"filtered":true,"reason":"unsupported_resource_or_action"})),
    };
    let status = issue_obj["status"]
        .as_str()
        .unwrap_or("")
        .to_ascii_lowercase();
    let level = issue_obj["level"]
        .as_str()
        .or_else(|| payload["level"].as_str())
        .unwrap_or("error")
        .to_ascii_lowercase();

    if matches!(status.as_str(), "ignored" | "resolved" | "archived") || level == "debug" {
        return Ok(json!({ "filtered": true, "reason": "ignored_class_or_debug_level" }));
    }

    let priority = match level.as_str() {
        "fatal" => "URGENT",
        "error" => "HIGH",
        "warning" => "MEDIUM",
        _ => "LOW",
    };

    let title = issue_obj["title"]
        .as_str()
        .or_else(|| payload["message"].as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Sentry alert");
    let sentry_id = [
        &data["issue"]["id"],
        &issue_obj["issue_id"],
        &issue_obj["groupID"],
        &issue_obj["group_id"],
        &issue_obj["issue"]["id"],
    ]
    .into_iter()
    .find_map(|v| match v {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    })
    .ok_or_else(|| DomainError::validation("Sentry issue ID required"))?;
    let culprit = issue_obj["culprit"].as_str().unwrap_or("");
    let permalink = issue_obj["permalink"]
        .as_str()
        .or_else(|| issue_obj["web_url"].as_str())
        .unwrap_or("");
    let actor = resolve_team_inbound_actor(db, team_id).await?;
    let delivery = Delivery::new(&actor, "sentry_intake", &sentry_id)?;
    let mut tx = db.begin_write().await?;
    if let Some(prior) = delivery.replay(&mut tx).await? {
        return Ok(prior);
    }
    let (id, event) = create_issue_tx(
        &mut tx,
        &actor,
        CreateIssueInput {
            title: format!("[Sentry] {title}"),
            to_triage: Some(true),
            description: Some(format!(
                "**Sentry Alert ({level})**\n\n- Culprit: '{culprit}'\n- Link: {permalink}"
            )),
            priority: Some(priority.into()),
            ..Default::default()
        },
    )
    .await?;
    let issue = delivery.commit(db, tx, &id, event).await?;
    Ok(json!({"deduplicated":false,"issue":issue,"priority":priority}))
}

async fn check_slack_binding(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    team: &Value,
    user: &Value,
    channel: &Value,
) -> DomainResult<()> {
    let matches:bool=sqlx::query_scalar(r#"SELECT EXISTS(
        SELECT 1 FROM "SlackIdentityMapping" s JOIN "Team" t ON t.id=s."teamId" AND t."slackTeamId"=s."slackTeamId"
        WHERE s."teamId"=$1 AND s."workspaceId"=$2 AND s."userId"=$3 AND s."slackTeamId"=$4 AND s."slackUserId"=$5
        AND coalesce(t."slackChannelId",s."slackChannelId")=$6 AND (s."slackChannelId" IS NULL OR s."slackChannelId"=$7))"#)
        .bind(&actor.team_id).bind(&actor.workspace_id).bind(&actor.principal.user_id).bind(team.as_str()).bind(user.as_str())
        .bind(channel.as_str()).bind(channel.as_str()).fetch_one(tx.conn()).await.map_err(intake_storage)?;
    if !matches {
        return Err(DomainError::forbidden("Slack mapping no longer active"));
    }
    Ok(())
}

async fn resolve_slack_mapped_actor(
    db: &Database,
    slack_team_id: &str,
    user: Option<&str>,
    channel: Option<&str>,
) -> DomainResult<TeamActor> {
    let denied = || DomainError::forbidden("No authorized Slack member and channel mapping");
    let user = user.filter(|v| !v.trim().is_empty()).ok_or_else(denied)?;
    let channel = channel
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(denied)?;
    if slack_team_id.trim().is_empty() {
        return Err(denied());
    }
    let matches: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT t.id, u.id, u.email, u.name
           FROM "SlackIdentityMapping" sim
           JOIN "Team" t ON t.id = sim."teamId" AND t."workspaceId" = sim."workspaceId"
                      AND t."slackTeamId" = sim."slackTeamId"
           JOIN "User" u ON u.id = sim."userId" AND u.disabled = 0
           WHERE sim."slackTeamId" = $1 AND sim."slackUserId" = $2
             AND (t."slackChannelId" = $3 OR (t."slackChannelId" IS NULL AND sim."slackChannelId" = $4))
             AND (sim."slackChannelId" IS NULL OR sim."slackChannelId" = $5)
           LIMIT 2"#,
    )
    .bind(slack_team_id)
    .bind(user)
    .bind(channel)
    .bind(channel)
    .bind(channel)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let [(team_id, user_id, email, name)] = matches.as_slice() else {
        return Err(denied());
    };
    inbound_actor(db, team_id, user_id.clone(), email.clone(), name.clone()).await
}

pub async fn handle_slack_command_mapped(db: &Database, body: &Value) -> DomainResult<Value> {
    let actor = resolve_slack_mapped_actor(
        db,
        body["team_id"].as_str().unwrap_or(""),
        body["user_id"].as_str(),
        body["channel_id"].as_str(),
    )
    .await?;
    let text = body["text"].as_str().unwrap_or("").trim();
    if text.is_empty() || text.eq_ignore_ascii_case("help") {
        return Ok(json!({"response_type":"ephemeral","text":"Usage: /verk <issue title>"}));
    }
    let delivery = Delivery::new(
        &actor,
        "slack_command",
        body["trigger_id"].as_str().unwrap_or(""),
    )?;
    let mut tx = db.begin_write().await?;
    check_slack_binding(
        &mut tx,
        &actor,
        &body["team_id"],
        &body["user_id"],
        &body["channel_id"],
    )
    .await?;
    if let Some(prior) = delivery.replay(&mut tx).await? {
        return Ok(prior);
    }
    let (id, event) = create_issue_tx(
        &mut tx,
        &actor,
        CreateIssueInput {
            title: text.into(),
            description: Some("Created via Slack slash command".into()),
            ..Default::default()
        },
    )
    .await?;
    let issue = delivery.commit(db, tx, &id, event).await?;
    Ok(
        json!({"response_type":"in_channel","text":format!("Created {} ? {}",issue.identifier,issue.title)}),
    )
}

pub async fn handle_slack_interactivity(db: &Database, payload: &Value) -> DomainResult<Value> {
    let actor = resolve_slack_mapped_actor(
        db,
        payload["team"]["id"].as_str().unwrap_or(""),
        payload["user"]["id"].as_str(),
        payload["channel"]["id"].as_str(),
    )
    .await?;
    let action = &payload["actions"][0];
    let trigger = payload["trigger_id"]
        .as_str()
        .or_else(|| action["action_ts"].as_str())
        .or_else(|| payload["action_ts"].as_str())
        .unwrap_or("");
    let delivery = Delivery::new(&actor, "slack_interactivity", trigger)?;
    let mut tx = db.begin_write().await?;
    check_slack_binding(
        &mut tx,
        &actor,
        &payload["team"]["id"],
        &payload["user"]["id"],
        &payload["channel"]["id"],
    )
    .await?;
    if let Some(prior) = delivery.replay(&mut tx).await? {
        return Ok(prior);
    }
    let (id, event) = match payload["type"].as_str() {
        Some("message_action" | "shortcut") => {
            let title = payload["message"]["text"]
                .as_str()
                .or_else(|| payload["callback_id"].as_str())
                .ok_or_else(|| DomainError::validation("Missing shortcut text"))?;
            create_issue_tx(
                &mut tx,
                &actor,
                CreateIssueInput {
                    title: title.chars().take(200).collect(),
                    description: Some("Created from Slack shortcut".into()),
                    ..Default::default()
                },
            )
            .await?
        }
        Some("block_actions") => {
            let id = action["value"]
                .as_str()
                .ok_or_else(|| DomainError::validation("Missing issue ID"))?;
            let status = match action["action_id"].as_str() {
                Some("complete_issue") => "DONE",
                Some("start_issue") => "IN_PROGRESS",
                Some("accept_triage") => "TODO",
                Some("decline_triage") => "CANCELLED",
                _ => return Err(DomainError::validation("Unsupported Slack action")),
            };
            (
                id.to_owned(),
                crate::issues::update_inbound_status_tx(&mut tx, &actor, id, status).await?,
            )
        }
        _ => return Err(DomainError::validation("Unsupported interaction")),
    };
    let issue = delivery.commit(db, tx, &id, event).await?;
    Ok(json!({"ok":true,"issue":issue}))
}

pub use crate::scim::{scim_create_group, scim_delete_group, scim_get_group, scim_update_group};

/// Revokes one individual session owned by the authenticated user (`DELETE /api/account/sessions/{sessionId}`).
pub async fn revoke_single_session(
    db: &Database,
    principal: &Principal,
    session_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Session" WHERE "id" = $1 AND "userId" = $2"#)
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
