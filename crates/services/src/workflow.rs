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
        WHERE "teamId" = ?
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
        sqlx::query_as(r#"SELECT max("position") FROM "WorkflowStatus" WHERE "teamId" = ?"#)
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
        VALUES (?, ?, ?, ?, ?, ?, ?, 0)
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
        r#"SELECT "type", "isDefault" FROM "WorkflowStatus" WHERE "id" = ? AND "teamId" = ?"#,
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
        sqlx::query_scalar(r#"SELECT count(*) FROM "WorkflowStatus" WHERE "teamId" = ?"#)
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
            WHERE "id" = ? AND "teamId" = ? AND "type" = ? AND "id" <> ?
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
            WHERE "teamId" = ? AND "type" = ? AND "id" <> ?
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
        r#"SELECT "id" FROM "Issue" WHERE "teamId" = ? AND "workflowStatusId" = ?"#,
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
                SET "workflowStatusId" = ?, "revision" = "revision" + 1, "updatedAt" = ?
                WHERE "teamId" = ? AND "workflowStatusId" = ?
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
                    sqlx::query_scalar(r#"SELECT "status" FROM "Issue" WHERE "id" = ?"#)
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
                r#"UPDATE "WorkflowStatus" SET "isDefault" = 1 WHERE "id" = ? AND "teamId" = ?"#,
            )
            .bind(&replacement_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }

    let res = sqlx::query(r#"DELETE FROM "WorkflowStatus" WHERE "id" = ? AND "teamId" = ?"#)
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
            FROM "WorkflowStatus" WHERE "teamId" = ?
        )
        UPDATE "WorkflowStatus"
        SET "position" = (SELECT new_position FROM ordered WHERE ordered."id" = "WorkflowStatus"."id")
        WHERE "teamId" = ?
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
    let now = now_ms();
    let rows: Vec<(String, i64, String, String, String, i64, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "number", "title", "status", "priority", "revision", "triageAt", "createdAt"
        FROM "Issue"
        WHERE "teamId" = ?
          AND "archivedAt" IS NULL
          AND "triageAt" IS NOT NULL
          AND "triageAt" <= ?
        ORDER BY "triageAt" ASC
        LIMIT 200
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
            |(id, num, title, status, priority, revision, triage_at, created)| {
                serde_json::json!({
                    "id": id,
                    "number": num,
                    "identifier": format!("{}-{num}", actor.team_key),
                    "title": title,
                    "status": status,
                    "priority": priority,
                    "revision": revision,
                    "triageAt": triage_at.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn decide_triage_issue(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
    decision: &str,
    snooze_until_ms: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    match decision {
        "accept" => {
            let result = sqlx::query(
                r#"
                UPDATE "Issue"
                SET "triageAt" = NULL, "status" = 'TODO', "triageElapsedHours" = 0,
                    "triageEscalatedAt" = NULL, "triageSnoozedAt" = NULL,
                    "revision" = "revision" + 1, "updatedAt" = ?
                WHERE "id" = ? AND "teamId" = ?
                "#,
            )
            .bind(now)
            .bind(issue_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if result.rows_affected() == 0 {
                return Err(DomainError::not_found("Issue not found"));
            }
        }
        "decline" | "duplicate" => {
            let result = sqlx::query(
                r#"
                UPDATE "Issue"
                SET "triageAt" = NULL, "status" = 'CANCELLED', "canceledAt" = ?,
                    "triageElapsedHours" = 0, "triageEscalatedAt" = NULL, "triageSnoozedAt" = NULL,
                    "revision" = "revision" + 1, "updatedAt" = ?
                WHERE "id" = ? AND "teamId" = ?
                "#,
            )
            .bind(now)
            .bind(now)
            .bind(issue_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if result.rows_affected() == 0 {
                return Err(DomainError::not_found("Issue not found"));
            }
        }
        "snooze" => {
            let until = snooze_until_ms.unwrap_or(now + 24 * 60 * 60 * 1000);
            let result = sqlx::query(
                r#"
                UPDATE "Issue"
                SET "triageAt" = ?, "triageSnoozedAt" = ?, "revision" = "revision" + 1, "updatedAt" = ?
                WHERE "id" = ? AND "teamId" = ?
                "#,
            )
            .bind(until)
            .bind(now)
            .bind(now)
            .bind(issue_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if result.rows_affected() == 0 {
                return Err(DomainError::not_found("Issue not found"));
            }
        }
        other => {
            return Err(DomainError::validation(format!(
                "Unknown triage decision: {other}"
            )));
        }
    }

    tx.commit().await?;
    Ok(serde_json::json!({ "ok": true, "issueId": issue_id, "decision": decision }))
}

// --- Automations ---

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
    if let Some(conditions) = conditions {
        let object = conditions
            .as_object()
            .ok_or_else(|| DomainError::validation("Automation conditions must be an object"))?;
        for (key, value) in object {
            if key == "intervalMinutes" {
                if trigger != "scheduled" || value.as_i64().is_none_or(|minutes| minutes < 1) {
                    return Err(DomainError::validation(
                        "Scheduled automations require a positive intervalMinutes",
                    ));
                }
                continue;
            }
            if !matches!(
                key.as_str(),
                "titleContains" | "status" | "priority" | "assigneeId"
            ) || !value.is_string()
            {
                return Err(DomainError::validation("Invalid automation condition"));
            }
        }
        if trigger == "scheduled" && !object.contains_key("intervalMinutes") {
            return Err(DomainError::validation(
                "Scheduled automations require intervalMinutes",
            ));
        }
    } else if trigger == "scheduled" {
        return Err(DomainError::validation(
            "Scheduled automations require conditions",
        ));
    }
    let actions = actions
        .as_array()
        .filter(|actions| !actions.is_empty())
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
    Ok(object.iter().all(|(key, expected)| {
        let expected = expected.as_str().unwrap_or_default();
        match key.as_str() {
            "titleContains" => title.to_lowercase().contains(&expected.to_lowercase()),
            "status" => status.eq_ignore_ascii_case(expected),
            "priority" => priority.eq_ignore_ascii_case(expected),
            "assigneeId" => assignee_id == Some(expected),
            "intervalMinutes" => true,
            _ => false,
        }
    }))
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
            WHERE "teamId" = ?
            ORDER BY "position" ASC, "createdAt" ASC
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
        VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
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
           FROM "Automation" WHERE "id" = ? AND "teamId" = ?"#,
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
           SET "name" = ?, "trigger" = ?, "conditions" = ?, "actions" = ?, "enabled" = ?, "updatedAt" = ?
           WHERE "id" = ? AND "teamId" = ?"#,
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
        r#"UPDATE "Automation" SET "enabled" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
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
    let result = sqlx::query(r#"DELETE FROM "Automation" WHERE "id" = ? AND "teamId" = ?"#)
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
    let Some(issue_id) = event.resource_id.as_deref() else {
        return Ok(0);
    };
    let rules: Vec<(String, String, Option<String>, String)> = sqlx::query_as(
        r#"
        SELECT "id", "trigger", "conditions", "actions"
        FROM "Automation"
        WHERE "teamId" = ? AND "enabled" = 1
        ORDER BY "position" ASC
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
        if !matches_trigger {
            continue;
        }

        // Deduplicate by (automationId, eventId)
        let issue: Option<(String, String, String, Option<String>)> = sqlx::query_as(
            r#"SELECT "title", "status", "priority", "assigneeId"
               FROM "Issue" WHERE "id" = ? AND "teamId" = ?"#,
        )
        .bind(issue_id)
        .bind(&event.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        let Some((title, status, priority, assignee_id)) = issue else {
            return Err(DomainError::not_found("Automation issue not found"));
        };
        let conditions: Option<Value> = conditions_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| DomainError::validation("Stored automation conditions are invalid"))?;
        let actions: Value = serde_json::from_str(&actions_json)
            .map_err(|_| DomainError::validation("Stored automation actions are invalid"))?;
        validate_automation_definition(&trigger, conditions.as_ref(), &actions)?;
        if !automation_conditions_match(
            conditions.as_ref(),
            &title,
            &status,
            &priority,
            assignee_id.as_deref(),
        )? {
            continue;
        }

        let now = now_ms();
        let mut tx = db.begin_write().await?;
        let already: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "AutomationRun" WHERE "automationId" = ? AND "eventId" = ? LIMIT 1"#,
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
        let mut changed = false;
        for action in actions.as_array().expect("validated action list") {
            if let Some(t) = action.get("type").and_then(|v| v.as_str()) {
                match t {
                    "set_priority" => {
                        let p = action["priority"].as_str().expect("validated priority");
                        sqlx::query(
                                r#"UPDATE "Issue" SET "priority" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
                            )
                            .bind(p.to_uppercase())
                            .bind(now)
                            .bind(issue_id)
                            .bind(&event.team_id)
                            .execute(tx.conn())
                            .await
                            .map_err(|e| DomainError::Internal(e.to_string()))?;
                        changed = true;
                    }
                    "set_status" => {
                        let status = action["status"]
                            .as_str()
                            .expect("validated status")
                            .to_uppercase()
                            .parse::<IssueStatus>()?;
                        let workflow_id: Option<String> = sqlx::query_scalar(
                            r#"SELECT "id" FROM "WorkflowStatus"
                               WHERE "teamId" = ? AND "type" = ?
                               ORDER BY "isDefault" DESC, "position" ASC LIMIT 1"#,
                        )
                        .bind(&event.team_id)
                        .bind(status.default_workflow_type().as_str())
                        .fetch_optional(tx.conn())
                        .await
                        .map_err(|e| DomainError::Internal(e.to_string()))?;
                        sqlx::query(
                                r#"UPDATE "Issue" SET "status" = ?, "workflowStatusId" = ?, "updatedAt" = ?
                                   WHERE "id" = ? AND "teamId" = ?"#,
                            )
                            .bind(status.as_str())
                            .bind(&workflow_id)
                            .bind(now)
                            .bind(issue_id)
                            .bind(&event.team_id)
                            .execute(tx.conn())
                            .await
                            .map_err(|e| DomainError::Internal(e.to_string()))?;
                        changed = true;
                    }
                    "set_assignee" => {
                        let uid = action["assigneeId"].as_str().expect("validated assignee");
                        let member: Option<(String,)> = sqlx::query_as(
                            r#"SELECT "userId" FROM "Membership" WHERE "teamId" = ? AND "userId" = ?"#,
                        )
                        .bind(&event.team_id)
                        .bind(uid)
                        .fetch_optional(tx.conn())
                        .await
                        .map_err(|e| DomainError::Internal(e.to_string()))?;
                        if member.is_none() {
                            return Err(DomainError::validation(
                                "Automation assignee must belong to the team",
                            ));
                        }
                        sqlx::query(
                                r#"UPDATE "Issue" SET "assigneeId" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
                            )
                            .bind(uid)
                            .bind(now)
                            .bind(issue_id)
                            .bind(&event.team_id)
                            .execute(tx.conn())
                            .await
                            .map_err(|e| DomainError::Internal(e.to_string()))?;
                        changed = true;
                    }
                    "add_label" => {
                        let label_id = action["labelId"].as_str().expect("validated label");
                        let label: Option<(String,)> = sqlx::query_as(
                            r#"SELECT "id" FROM "Label" WHERE "id" = ? AND "teamId" = ?"#,
                        )
                        .bind(label_id)
                        .bind(&event.team_id)
                        .fetch_optional(tx.conn())
                        .await
                        .map_err(|e| DomainError::Internal(e.to_string()))?;
                        if label.is_none() {
                            return Err(DomainError::validation(
                                "Automation label must belong to the team",
                            ));
                        }
                        sqlx::query(
                                r#"INSERT OR IGNORE INTO "IssueLabel" ("issueId", "labelId") VALUES (?, ?)"#,
                            )
                            .bind(issue_id)
                            .bind(label_id)
                            .execute(tx.conn())
                            .await
                            .map_err(|e| DomainError::Internal(e.to_string()))?;
                        changed = true;
                    }
                    _ => return Err(DomainError::validation("Unsupported automation action")),
                }
            }
        }

        if changed {
            let (coarse_status, workflow_id): (String, Option<String>) = sqlx::query_as(
                r#"UPDATE "Issue" SET "revision" = "revision" + 1, "updatedAt" = ?
                   WHERE "id" = ? AND "teamId" = ?
                   RETURNING "status", "workflowStatusId""#,
            )
            .bind(now)
            .bind(issue_id)
            .bind(&event.team_id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            record_issue_workflow_change(
                tx.conn(),
                issue_id,
                &event.team_id,
                &coarse_status,
                workflow_id.as_deref(),
                false,
            )
            .await?;
        }

        sqlx::query(
            r#"
            INSERT INTO "AutomationRun"
                ("id", "automationId", "teamId", "issueId", "eventId", "trigger", "status", "createdAt")
            VALUES (?, ?, ?, ?, ?, ?, 'applied', ?)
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
            r#"UPDATE "Automation" SET "runCount" = "runCount" + 1, "lastRunAt" = CASE WHEN "trigger" = 'scheduled' THEN "lastRunAt" ELSE ? END WHERE "id" = ?"#,
        )
        .bind(now)
        .bind(&rule_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        tx.commit().await?;
        ran += 1;
    }

    Ok(ran)
}

pub async fn run_scheduled_automations(db: &Database, scheduled_team: &str) -> DomainResult<()> {
    let now = now_ms();
    let rules: Vec<(String, String, Option<String>, Option<i64>)> = sqlx::query_as(
        r#"SELECT "id", "teamId", "conditions", "lastRunAt"
           FROM "Automation" WHERE "enabled" = 1 AND "trigger" = 'scheduled'
             AND "teamId" = ?
           ORDER BY "position", "id""#,
    )
    .bind(scheduled_team)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    for (rule_id, team_id, conditions_json, last_run_at) in rules {
        let conditions: Value = conditions_json
            .as_deref()
            .map(serde_json::from_str)
            .transpose()
            .map_err(|_| DomainError::validation("Stored automation conditions are invalid"))?
            .unwrap_or_else(|| serde_json::json!({}));
        let interval_minutes = conditions["intervalMinutes"]
            .as_i64()
            .filter(|minutes| *minutes > 0)
            .ok_or_else(|| {
                DomainError::validation("Scheduled automations require intervalMinutes")
            })?;
        let interval_ms = interval_minutes.saturating_mul(60_000);
        if last_run_at.is_some_and(|last| now.saturating_sub(last) < interval_ms) {
            continue;
        }
        let workspace_id: Option<String> =
            sqlx::query_scalar(r#"SELECT "workspaceId" FROM "Team" WHERE "id" = ?"#)
                .bind(&team_id)
                .fetch_optional(db.reader())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        let issue_ids: Vec<String> = sqlx::query_scalar(
            r#"SELECT "id" FROM "Issue"
               WHERE "teamId" = ? AND "archivedAt" IS NULL ORDER BY "id""#,
        )
        .bind(&team_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        let bucket = now / interval_ms;
        for issue_id in issue_ids {
            run_automations_for_event(
                db,
                &DomainEventRecord {
                    id: format!("scheduled:{rule_id}:{bucket}:{issue_id}"),
                    team_id: team_id.clone(),
                    workspace_id: workspace_id.clone(),
                    event_type: "automation.scheduled".to_string(),
                    schema_version: 1,
                    actor_id: None,
                    resource_type: "issue".to_string(),
                    resource_id: Some(issue_id),
                    payload: serde_json::json!({ "automationId": rule_id }),
                    created_at: now,
                },
            )
            .await?;
        }
        let mut tx = db.begin_write().await?;
        sqlx::query(
            r#"UPDATE "Automation" SET "lastRunAt" = ?, "updatedAt" = ?
               WHERE "id" = ? AND "teamId" = ?"#,
        )
        .bind(now)
        .bind(now)
        .bind(&rule_id)
        .bind(&team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        tx.commit().await?;
    }
    Ok(())
}
