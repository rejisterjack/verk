use serde_json::Value;
use verk_db::Database;
use verk_db::record_issue_workflow_change;
use verk_domain::{
    DomainError, DomainResult, IssueStatus, Priority, Role, TeamActor, WorkflowStatusType,
    assert_role, ms_to_iso, new_id, now_ms, slugify,
};

use crate::events::DomainEventRecord;

pub async fn list_workflow_statuses(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, i64, String, i64, String)> = sqlx::query_as(
        r#"
        SELECT "id", "key", "name", "type", "position", "color", "isDefault", "requiredFields"
        FROM "WorkflowStatus"
        WHERE "teamId" = $1
        ORDER BY "position" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, key, name, stype, pos, color, is_def, req)| {
            serde_json::json!({
                "id": id,
                "key": key,
                "name": name,
                "type": stype,
                "position": pos,
                "color": color,
                "isDefault": is_def != 0,
                "requiredFields": serde_json::from_str::<Value>(&req).unwrap_or_else(|_| serde_json::json!([])),
            })
        })
        .collect())
}

pub async fn create_workflow_status(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    status_type: &str,
    color: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let parsed_type: WorkflowStatusType = status_type.parse()?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Status name is required"));
    }
    let id = new_id();
    let key = slugify(clean).replace('-', "_");
    let mut tx = db.begin_write().await?;
    let (max_pos,): (Option<i64>,) =
        sqlx::query_as(r#"SELECT max("position") FROM "WorkflowStatus" WHERE "teamId" = $1"#)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .unwrap_or((None,));
    let pos = max_pos.unwrap_or(0) + 1;
    let col = color.unwrap_or("#64748b");

    sqlx::query(
        r#"
        INSERT INTO "WorkflowStatus"
            ("id", "teamId", "key", "name", "type", "position", "color", "isDefault")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&key)
    .bind(clean)
    .bind(parsed_type.as_str())
    .bind(pos)
    .bind(col)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "key": key,
        "name": clean,
        "type": parsed_type.as_str(),
        "position": pos,
        "color": col,
        "isDefault": false,
    }))
}

pub async fn delete_workflow_status(
    db: &Database,
    actor: &TeamActor,
    status_id: &str,
    move_to_id: Option<&str>,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let status: Option<(String, i64)> = sqlx::query_as(
        r#"SELECT "type", "isDefault" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(status_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((status_type, is_default)) = status else {
        return Err(DomainError::not_found("Workflow status not found"));
    };
    let status_count: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "WorkflowStatus" WHERE "teamId" = $1"#)
            .bind(&actor.team_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if status_count <= 1 {
        return Err(DomainError::validation(
            "Cannot delete the team's last workflow status",
        ));
    }

    let replacement: Option<(String,)> = if let Some(move_to_id) = move_to_id {
        sqlx::query_as(
            r#"
            SELECT "id" FROM "WorkflowStatus"
            WHERE "id" = $1 AND "teamId" = $2 AND "type" = $3 AND "id" <> $4
            "#,
        )
        .bind(move_to_id)
        .bind(&actor.team_id)
        .bind(&status_type)
        .bind(status_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
    } else {
        sqlx::query_as(
            r#"
            SELECT "id" FROM "WorkflowStatus"
            WHERE "teamId" = $1 AND "type" = $2 AND "id" <> $3
            ORDER BY "isDefault" DESC, "position" ASC LIMIT 1
            "#,
        )
        .bind(&actor.team_id)
        .bind(&status_type)
        .bind(status_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
    };
    if move_to_id.is_some() && replacement.is_none() {
        return Err(DomainError::validation(
            "moveTo must be another workflow status of the same team and type",
        ));
    }

    let issue_ids: Vec<String> = sqlx::query_scalar(
        r#"SELECT "id" FROM "Issue" WHERE "teamId" = $1 AND "workflowStatusId" = $2"#,
    )
    .bind(&actor.team_id)
    .bind(status_id)
    .fetch_all(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if (!issue_ids.is_empty() || is_default != 0) && replacement.is_none() {
        return Err(DomainError::validation(
            "A same-type replacement status is required",
        ));
    }

    if let Some((replacement_id,)) = replacement {
        if !issue_ids.is_empty() {
            sqlx::query(
                r#"
                UPDATE "Issue"
                SET "workflowStatusId" = $1, "revision" = "revision" + 1, "updatedAt" = $2
                WHERE "teamId" = $3 AND "workflowStatusId" = $4
                "#,
            )
            .bind(&replacement_id)
            .bind(now_ms())
            .bind(&actor.team_id)
            .bind(status_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            for issue_id in issue_ids {
                let coarse_status: String =
                    sqlx::query_scalar(r#"SELECT "status" FROM "Issue" WHERE "id" = $1"#)
                        .bind(&issue_id)
                        .fetch_one(tx.conn())
                        .await
                        .map_err(|e| DomainError::Internal(e.to_string()))?;
                record_issue_workflow_change(
                    tx.conn(),
                    &issue_id,
                    &actor.team_id,
                    &coarse_status,
                    Some(&replacement_id),
                    false,
                )
                .await?;
            }
        }
        if is_default != 0 {
            sqlx::query(
                r#"UPDATE "WorkflowStatus" SET "isDefault" = 1 WHERE "id" = $1 AND "teamId" = $2"#,
            )
            .bind(&replacement_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }

    let res = sqlx::query(r#"DELETE FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#)
        .bind(status_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() != 1 {
        return Err(DomainError::not_found("Workflow status not found"));
    }
    sqlx::query(
        r#"
        WITH ordered AS (
            SELECT "id", row_number() OVER (ORDER BY "position", "id") - 1 AS new_position
            FROM "WorkflowStatus" WHERE "teamId" = $1
        )
        UPDATE "WorkflowStatus"
        SET "position" = (SELECT new_position FROM ordered WHERE ordered."id" = "WorkflowStatus"."id")
        WHERE "teamId" = $2
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

// --- Triage queue ---

pub async fn list_triage_queue(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    triage_page(db, actor, false).await
}

pub async fn triage_page(
    db: &Database,
    actor: &TeamActor,
    snoozed: bool,
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:read")?;
    let rows:Vec<(String,i64,String,String,String,i64,i64,i64,Option<i64>,Option<String>)>=sqlx::query_as(
        r#"SELECT id,number,title,status,priority,revision,"triageAt","createdAt","triageEscalatedAt","assigneeId" FROM "Issue" i
         WHERE "teamId"=$1 AND "archivedAt" IS NULL AND "triageAt" IS NOT NULL AND ("triageAt">$2)=$3
         AND status NOT IN ('DONE','CANCELLED') AND ($4 OR visibility!='RESTRICTED' OR "creatorId"=$5 OR "assigneeId"=$6)
         AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
         ORDER BY "triageEscalatedAt" IS NULL,"triageAt",number LIMIT 200"#)
       .bind(&actor.team_id).bind(now_ms()).bind(snoozed).bind(actor.role.satisfies(Role::Admin)).bind(&actor.principal.user_id).bind(&actor.principal.user_id)
       .fetch_all(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    Ok(rows.into_iter().map(|(id,num,title,status,priority,revision,at,created,escalated,assignee)|serde_json::json!({
        "id":id,"number":num,"identifier":format!("{}-{num}",actor.team_key),"title":title,"status":status,"priority":priority,"revision":revision,
        "triageAt":ms_to_iso(at),"createdAt":ms_to_iso(created),"escalatedAt":escalated.map(ms_to_iso),"assigneeId":assignee
    })).collect())
}
pub async fn decide_triage_issue(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
    decision: &str,
    snooze_until_ms: Option<i64>,
) -> DomainResult<Value> {
    crate::triage::decide(db, actor, issue_id, decision, snooze_until_ms, None).await
}

// --- Automations ---

fn validate_predicate(
    value: &Value,
    scheduled: bool,
    depth: usize,
    count: &mut usize,
) -> DomainResult<()> {
    *count += 1;
    let invalid = || DomainError::validation("Invalid automation condition");
    let obj = value.as_object().ok_or_else(invalid)?;
    if depth > 6 || *count > 100 || (depth > 0 && obj.is_empty()) {
        return Err(invalid());
    }
    for (key, value) in obj {
        match key.as_str() {
            "all" | "any" => {
                let children = value
                    .as_array()
                    .filter(|v| !v.is_empty())
                    .ok_or_else(invalid)?;
                for child in children {
                    validate_predicate(child, scheduled, depth + 1, count)?
                }
            }
            "not" => validate_predicate(value, scheduled, depth + 1, count)?,
            "intervalMinutes"
                if scheduled
                    && depth == 0
                    && value.as_i64().is_some_and(|n| (1..=525600).contains(&n)) => {}
            "titleContains" | "status" | "priority" | "assigneeId"
                if value
                    .as_str()
                    .is_some_and(|s| !s.trim().is_empty() && s.len() <= 500) => {}
            _ => return Err(invalid()),
        }
    }
    Ok(())
}

fn validate_automation_definition(
    trigger: &str,
    conditions: Option<&Value>,
    actions: &Value,
) -> DomainResult<()> {
    if !matches!(
        trigger,
        "issue_created"
            | "status_changed"
            | "issue_updated"
            | "comment_created"
            | "label_added"
            | "scheduled"
    ) {
        return Err(DomainError::validation("Unsupported automation trigger"));
    }
    if let Some(value) = conditions {
        validate_predicate(value, trigger == "scheduled", 0, &mut 0)?;
    }
    if trigger == "scheduled" && conditions.and_then(|c| c.get("intervalMinutes")).is_none() {
        return Err(DomainError::validation(
            "Scheduled automations require intervalMinutes",
        ));
    }
    let actions = actions
        .as_array()
        .filter(|actions| !actions.is_empty() && actions.len() <= 20)
        .ok_or_else(|| DomainError::validation("Automation actions must be a non-empty list"))?;
    for action in actions {
        let action_type = action
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| DomainError::validation("Automation action type is required"))?;
        match action_type {
            "set_priority" => {
                action
                    .get("priority")
                    .and_then(Value::as_str)
                    .ok_or_else(|| DomainError::validation("set_priority requires priority"))?
                    .to_uppercase()
                    .parse::<Priority>()?;
            }
            "set_status" => {
                action
                    .get("status")
                    .and_then(Value::as_str)
                    .ok_or_else(|| DomainError::validation("set_status requires status"))?
                    .to_uppercase()
                    .parse::<IssueStatus>()?;
            }
            "set_assignee" => {
                if action.get("assigneeId").and_then(Value::as_str).is_none() {
                    return Err(DomainError::validation("set_assignee requires assigneeId"));
                }
            }
            "add_label" => {
                if action.get("labelId").and_then(Value::as_str).is_none() {
                    return Err(DomainError::validation("add_label requires labelId"));
                }
            }
            _ => return Err(DomainError::validation("Unsupported automation action")),
        }
    }
    Ok(())
}

fn automation_conditions_match(
    conditions: Option<&Value>,
    title: &str,
    status: &str,
    priority: &str,
    assignee_id: Option<&str>,
) -> DomainResult<bool> {
    let Some(conditions) = conditions else {
        return Ok(true);
    };
    let object = conditions
        .as_object()
        .ok_or_else(|| DomainError::validation("Automation conditions must be an object"))?;
    for (key, value) in object {
        let expected = value.as_str().unwrap_or_default();
        let matches =
            |v: &Value| automation_conditions_match(Some(v), title, status, priority, assignee_id);
        let ok = match key.as_str() {
            "any" | "all" => {
                let mut ok = key == "all";
                for v in value
                    .as_array()
                    .ok_or_else(|| DomainError::validation("Expected a group"))?
                {
                    if matches(v)? != ok {
                        ok = !ok;
                        break;
                    }
                }
                ok
            }
            "not" => !matches(value)?,
            "titleContains" => title.to_lowercase().contains(&expected.to_lowercase()),
            "status" => status.eq_ignore_ascii_case(expected),
            "priority" => priority.eq_ignore_ascii_case(expected),
            "assigneeId" => assignee_id == Some(expected),
            "intervalMinutes" => true,
            _ => false,
        };
        if !ok {
            return Ok(false);
        }
    }
    Ok(true)
}

pub async fn list_automations(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        i64,
        String,
        Option<String>,
        String,
        i64,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "enabled", "trigger", "conditions", "actions",
                   "runCount", "lastRunAt", "createdAt"
            FROM "Automation"
            WHERE "teamId" = $1
            ORDER BY "position" ASC, "createdAt" ASC,"id" ASC
            "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, enabled, trigger, cond, actions, runs, last_run, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "enabled": enabled != 0,
                "trigger": trigger,
                "conditions": cond.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
                "actions": serde_json::from_str::<Value>(&actions).unwrap_or_else(|_| serde_json::json!([])),
                "runCount": runs,
                "lastRunAt": last_run.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_automation(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    trigger: &str,
    conditions: Option<Value>,
    actions: Value,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    if name.trim().is_empty() {
        return Err(DomainError::validation("Automation name is required"));
    }
    validate_automation_definition(trigger, conditions.as_ref(), &actions)?;
    let id = new_id();
    let now = now_ms();
    let cond_str = conditions.as_ref().map(|v| v.to_string());
    let actions_str = actions.to_string();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Automation"
            ("id", "teamId", "name", "enabled", "trigger", "conditions", "actions",
             "createdById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, 1, $4, $5, $6, $7, $8, $9)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(trigger)
    .bind(&cond_str)
    .bind(&actions_str)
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
        "enabled": true,
        "trigger": trigger,
        "conditions": conditions,
        "actions": actions,
    }))
}

pub async fn update_automation(
    db: &Database,
    actor: &TeamActor,
    automation_id: &str,
    name: Option<&str>,
    trigger: Option<&str>,
    conditions: Option<Option<Value>>,
    actions: Option<Value>,
    enabled: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let current: Option<(String, String, Option<String>, String, i64)> = sqlx::query_as(
        r#"SELECT "name", "trigger", "conditions", "actions", "enabled"
           FROM "Automation" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(automation_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((current_name, current_trigger, current_conditions, current_actions, current_enabled)) =
        current
    else {
        return Err(DomainError::not_found("Automation not found"));
    };
    let next_name = name.unwrap_or(&current_name).trim().to_string();
    if next_name.is_empty() {
        return Err(DomainError::validation("Automation name is required"));
    }
    let next_trigger = trigger.unwrap_or(&current_trigger).to_string();
    let next_conditions = match conditions {
        Some(value) => value,
        None => current_conditions
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| DomainError::validation("Stored automation conditions are invalid"))?,
    };
    let next_actions = match actions {
        Some(value) => value,
        None => serde_json::from_str(&current_actions)
            .map_err(|_| DomainError::validation("Stored automation actions are invalid"))?,
    };
    validate_automation_definition(&next_trigger, next_conditions.as_ref(), &next_actions)?;
    let next_enabled = enabled.unwrap_or(current_enabled != 0);
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "Automation"
           SET "name" = $1, "trigger" = $2, "conditions" = $3, "actions" = $4, "enabled" = $5, "updatedAt" = $6,
               "lastRunAt" = CASE WHEN $2='scheduled' AND ("trigger"<>$2 OR "enabled"<>$5 OR "conditions" IS DISTINCT FROM $3 OR "actions"<>$4) THEN NULL ELSE "lastRunAt" END
           WHERE "id" = $7 AND "teamId" = $8"#,
    )
    .bind(&next_name)
    .bind(&next_trigger)
    .bind(next_conditions.as_ref().map(Value::to_string))
    .bind(next_actions.to_string())
    .bind(if next_enabled { 1 } else { 0 })
    .bind(now_ms())
    .bind(automation_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Automation not found"));
    }
    tx.commit().await?;
    Ok(serde_json::json!({
        "id": automation_id,
        "name": next_name,
        "trigger": next_trigger,
        "conditions": next_conditions,
        "actions": next_actions,
        "enabled": next_enabled,
    }))
}

pub async fn toggle_automation(
    db: &Database,
    actor: &TeamActor,
    automation_id: &str,
    enabled: bool,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"UPDATE "Automation" SET "enabled" = $1, "updatedAt" = $2, "lastRunAt"=CASE WHEN "trigger"='scheduled' AND "enabled"<>$1 THEN NULL ELSE "lastRunAt" END WHERE "id" = $3 AND "teamId" = $4"#,
    )
    .bind(if enabled { 1 } else { 0 })
    .bind(now_ms())
    .bind(automation_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Automation not found"));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn delete_automation(
    db: &Database,
    actor: &TeamActor,
    automation_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let result = sqlx::query(r#"DELETE FROM "Automation" WHERE "id" = $1 AND "teamId" = $2"#)
        .bind(automation_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Automation not found"));
    }
    tx.commit().await?;
    Ok(())
}

/// Runs matching enabled automations synchronously (idempotent per `event.id`).
pub async fn run_automations_for_event(
    db: &Database,
    event: &DomainEventRecord,
) -> DomainResult<usize> {
    let issue_ref = if event.event_type == "comment.created" {
        event.payload["issueId"].as_str()
    } else {
        event.resource_id.as_deref()
    };
    let Some(issue_id) = issue_ref else {
        return Ok(0);
    };
    let rules: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
        r#"
        SELECT "id", "trigger", "conditions", "actions"
        FROM "Automation"
        WHERE "teamId" = $1 AND "enabled" = 1
        ORDER BY "position" ASC,"createdAt" ASC,"id" ASC
        "#,
    )
    .bind(&event.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut ran = 0usize;
    for (rule_id, trigger, conditions_json, actions_json) in rules {
        let matches_trigger = matches!(
            (trigger.as_str(), event.event_type.as_str()),
            ("issue_created", "issue.created")
                | ("status_changed" | "issue_updated", "issue.updated")
                | ("comment_created", "comment.created")
                | ("label_added", "issue.labeled")
        ) || (trigger == "scheduled"
            && event.event_type == "automation.scheduled"
            && event.payload["automationId"].as_str() == Some(rule_id.as_str()));
        if !matches_trigger
            || (trigger == "status_changed"
                && event.payload["previousStatus"] == event.payload["status"])
        {
            continue;
        }

        let now = now_ms();
        let mut tx = db.begin_write().await?;
        let active:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Automation" WHERE id=$1 AND "teamId"=$2 AND enabled=1 AND "trigger"=$3 AND conditions IS NOT DISTINCT FROM $4 AND actions=$5 FOR UPDATE)"#)
            .bind(&rule_id).bind(&event.team_id).bind(&trigger).bind(&conditions_json).bind(&actions_json)
            .fetch_one(tx.conn()).await.map_err(automation_error)?;
        if !active {
            tx.commit().await?;
            continue;
        }
        let already: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "AutomationRun" WHERE "automationId" = $1 AND "eventId" = $2 LIMIT 1"#,
        )
        .bind(&rule_id)
        .bind(&event.id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if already.is_some() {
            tx.commit().await?;
            continue;
        }
        let conditions: Option<Value> = conditions_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| DomainError::validation("Invalid stored condition"))?;
        let actions: Value = serde_json::from_str(&actions_json)
            .map_err(|_| DomainError::validation("Invalid stored actions"))?;
        let Some(update) = apply_rule(
            &mut tx,
            &event.team_id,
            issue_id,
            &trigger,
            conditions.as_ref(),
            &actions,
        )
        .await?
        else {
            tx.commit().await?;
            continue;
        };
        sqlx::query(
            r#"
            INSERT INTO "AutomationRun"
                ("id", "automationId", "teamId", "issueId", "eventId", "trigger", "status", "createdAt")
            VALUES ($1, $2, $3, $4, $5, $6, 'applied', $7)
            "#,
        )
        .bind(new_id())
        .bind(&rule_id)
        .bind(&event.team_id)
        .bind(issue_id)
        .bind(&event.id)
        .bind(&trigger)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        sqlx::query(
            r#"UPDATE "Automation" SET "runCount" = "runCount" + 1, "lastRunAt" = CASE WHEN "trigger" = 'scheduled' THEN "lastRunAt" ELSE $1 END WHERE "id" = $2"#,
        )
        .bind(now)
        .bind(&rule_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        tx.commit().await?;
        // Derived updates still update search, webhooks and notifications. They
        // never start another automation chain.
        Box::pin(crate::events::dispatch_domain_event(db, false, &update)).await;
        ran += 1;
    }

    Ok(ran)
}

/// Advance a bounded number of intervals per tick. The next tick resumes at
/// the first outstanding interval. First activation starts at the rule edit.
pub async fn run_scheduled_automations(db: &Database, scheduled_team: &str) -> DomainResult<()> {
    let now = now_ms();
    let rules: Vec<String> = sqlx::query_scalar(
        r#"SELECT id FROM "Automation" WHERE enabled=1 AND "trigger"='scheduled'
             AND "teamId"=$1 ORDER BY "position","createdAt",id"#,
    )
    .bind(scheduled_team)
    .fetch_all(db.reader())
    .await
    .map_err(automation_error)?;
    for rule in rules {
        for _ in 0..32 {
            if !run_schedule_slot(db, scheduled_team, &rule, now).await? {
                break;
            }
        }
    }
    Ok(())
}

#[derive(sqlx::FromRow)]
struct Schedule {
    conditions: Option<String>,
    actions: String,
    last: Option<i64>,
    activated: i64,
    workspace: String,
}

async fn run_schedule_slot(db: &Database, team: &str, rule: &str, now: i64) -> DomainResult<bool> {
    let mut tx = db.begin_write().await?;
    let Some(schedule) = sqlx::query_as::<_, Schedule>(
        r#"SELECT a.conditions,a.actions,a."lastRunAt" AS last,a."updatedAt" AS activated,
            t."workspaceId" AS workspace FROM "Automation" a JOIN "Team" t ON t.id=a."teamId"
            WHERE a.id=$1 AND a."teamId"=$2 AND a.enabled=1 AND a."trigger"='scheduled'
            FOR UPDATE OF a"#,
    )
    .bind(rule)
    .bind(team)
    .fetch_optional(tx.conn())
    .await
    .map_err(automation_error)?
    else {
        return Ok(false);
    };
    let conditions: Value = serde_json::from_str(schedule.conditions.as_deref().unwrap_or("{}"))
        .map_err(|_| DomainError::validation("Stored automation conditions are invalid"))?;
    let interval = conditions["intervalMinutes"]
        .as_i64()
        .filter(|n| *n > 0)
        .and_then(|n| n.checked_mul(60_000))
        .ok_or_else(|| DomainError::validation("Scheduled automations require intervalMinutes"))?;
    let slot = schedule
        .last
        .map_or(schedule.activated, |last| last.saturating_add(interval));
    if slot > now {
        return Ok(false);
    }
    let receipt = sqlx::query(
        r#"INSERT INTO "EffectReceipt"
        (id,"workspaceId","effectKind","dedupeKey",status,"createdAt","updatedAt")
        VALUES ($1,$2,'automation.schedule',$3,'completed',$4,$4)
        ON CONFLICT ("workspaceId","effectKind","dedupeKey") DO NOTHING"#,
    )
    .bind(new_id())
    .bind(schedule.workspace)
    .bind(format!("{team}:{rule}:{slot}"))
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(automation_error)?;
    let mut events = Vec::new();
    if receipt.rows_affected() == 1 {
        let actions: Value = serde_json::from_str(&schedule.actions)
            .map_err(|_| DomainError::validation("Invalid stored actions"))?;
        let issues: Vec<String> = sqlx::query_scalar(
            r#"SELECT id FROM "Issue"
            WHERE "teamId"=$1 AND "archivedAt" IS NULL AND "createdAt" <= $2 ORDER BY id"#,
        )
        .bind(team)
        .bind(slot)
        .fetch_all(tx.conn())
        .await
        .map_err(automation_error)?;
        for id in issues {
            let event_id = format!("scheduled:{rule}:{}:{id}", slot / interval);
            // Recognize per-issue receipts left by an interrupted earlier version.
            let exists:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "AutomationRun" WHERE "automationId"=$1 AND "eventId"=$2)"#)
                .bind(rule).bind(&event_id).fetch_one(tx.conn()).await.map_err(automation_error)?;
            if exists {
                continue;
            }
            let Some(event) =
                apply_rule(&mut tx, team, &id, "scheduled", Some(&conditions), &actions).await?
            else {
                continue;
            };
            sqlx::query(r#"INSERT INTO "AutomationRun" (id,"automationId","teamId","issueId","eventId","trigger",status,"createdAt")
                VALUES ($1,$2,$3,$4,$5,'scheduled','applied',$6)"#)
                .bind(new_id()).bind(rule).bind(team).bind(id).bind(event_id).bind(now)
                .execute(tx.conn()).await.map_err(automation_error)?;
            events.push(event);
        }
    }
    sqlx::query(r#"UPDATE "Automation" SET "lastRunAt"=$1,"runCount"="runCount"+$2 WHERE id=$3 AND "teamId"=$4"#)
        .bind(slot).bind(events.len() as i64).bind(rule).bind(team)
        .execute(tx.conn()).await.map_err(automation_error)?;
    tx.commit().await?;
    for event in events {
        crate::events::dispatch_domain_event(db, false, &event).await;
    }
    Ok(true)
}

fn automation_error(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Could not process automation".into())
}

async fn apply_rule(
    tx: &mut verk_db::WriteTx,
    team: &str,
    id: &str,
    trigger: &str,
    conditions: Option<&Value>,
    actions: &Value,
) -> DomainResult<Option<DomainEventRecord>> {
    validate_automation_definition(trigger, conditions, actions)?;
    let row:Option<(String,String,String,Option<String>,i64)>=sqlx::query_as(r#"SELECT title,status,priority,"assigneeId",revision FROM "Issue" WHERE "teamId"=$1 AND id=$2 AND "archivedAt" IS NULL AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL)"#)
        .bind(team).bind(id).fetch_optional(tx.conn()).await.map_err(automation_error)?;
    let Some((title, status, priority, assigned, revision)) = row else {
        return Ok(None);
    };
    if !automation_conditions_match(conditions, &title, &status, &priority, assigned.as_deref())? {
        return Ok(None);
    }
    let mut patch = crate::issues::UpdateIssueInput {
        revision: Some(revision),
        ..Default::default()
    };
    for action in actions.as_array().expect("validated actions") {
        match action["type"].as_str() {
            Some("set_priority") => {
                patch.priority = action["priority"].as_str().map(str::to_uppercase)
            }
            Some("set_status") => patch.status = action["status"].as_str().map(str::to_uppercase),
            Some("set_assignee") => {
                let user = action["assigneeId"].as_str().unwrap_or_default();
                if !sqlx::query_scalar::<_,bool>(r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON m."userId"=u.id WHERE m."teamId"=$1 AND u.id=$2 AND u.disabled=0 AND m.role<>'GUEST')"#).bind(team).bind(user).fetch_one(tx.conn()).await.map_err(automation_error)?{
                    return Err(DomainError::validation("Select an active team member"))
                }
                patch.assignee_id = Some(Some(user.to_string()));
            }
            Some("add_label") => {
                let label = action["labelId"].as_str().unwrap_or_default();
                if !sqlx::query_scalar::<_, bool>(
                    r#"SELECT EXISTS(SELECT 1 FROM "Label" WHERE "teamId"=$1 AND id=$2)"#,
                )
                .bind(team)
                .bind(label)
                .fetch_one(tx.conn())
                .await
                .map_err(automation_error)?
                {
                    return Err(DomainError::validation("Select a team label"));
                }
                sqlx::query(r#"INSERT INTO "IssueLabel"("issueId","labelId") VALUES($1,$2) ON CONFLICT DO NOTHING"#)
                    .bind(id)
                    .bind(label)
                    .execute(tx.conn())
                    .await
                    .map_err(automation_error)?;
            }
            _ => return Err(DomainError::validation("Invalid automation action")),
        }
    }
    Ok(Some(
        crate::issues::automated_update_tx(tx, team, id, patch).await?,
    ))
}

pub async fn simulate(db: &Database, actor: &TeamActor, input: &Value) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let issue =
        crate::issues::get_issue(db, actor, input["issueId"].as_str().unwrap_or_default()).await?;
    let mut tx = db.begin_write().await?;
    let event = apply_rule(
        &mut tx,
        &actor.team_id,
        &issue.id,
        input["trigger"].as_str().unwrap_or_default(),
        input.get("conditions").filter(|v| !v.is_null()),
        &input["actions"],
    )
    .await?;
    tx.rollback().await?;
    Ok(
        serde_json::json!({"matched":event.is_some(),"identifier":issue.identifier,"preview":event.map(|e|e.payload),"actions":input["actions"]}),
    )
}

pub async fn order_automations(
    db: &Database,
    actor: &TeamActor,
    ids: &[String],
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let count: i64 = sqlx::query_scalar(r#"SELECT COUNT(*) FROM "Automation" WHERE "teamId"=$1"#)
        .bind(&actor.team_id)
        .fetch_one(tx.conn())
        .await
        .map_err(automation_error)?;
    if ids.len() != count as usize
        || ids.iter().collect::<std::collections::HashSet<_>>().len() != ids.len()
    {
        return Err(DomainError::conflict("Refresh automation order", None));
    }
    for (position, id) in ids.iter().enumerate() {
        if sqlx::query(
            r#"UPDATE "Automation" SET position=$1,"updatedAt"=$2 WHERE "teamId"=$3 AND id=$4"#,
        )
        .bind(position as i64)
        .bind(now_ms())
        .bind(&actor.team_id)
        .bind(id)
        .execute(tx.conn())
        .await
        .map_err(automation_error)?
        .rows_affected()
            != 1
        {
            return Err(DomainError::not_found("Rule unavailable"));
        }
    }
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "automation.reordered",
        "Team",
        &actor.team_id,
        "Changed automation priority",
    )
    .await?;
    tx.commit().await
}
