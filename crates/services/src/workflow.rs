use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, WorkflowStatusType, assert_role, ms_to_iso, new_id,
    now_ms, slugify,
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
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "WorkflowStatus" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(status_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Workflow status not found"));
    }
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
            sqlx::query(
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
        }
        "decline" | "duplicate" => {
            sqlx::query(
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
        }
        "snooze" => {
            let until = snooze_until_ms.unwrap_or(now + 24 * 60 * 60 * 1000);
            sqlx::query(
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

pub async fn toggle_automation(
    db: &Database,
    actor: &TeamActor,
    automation_id: &str,
    enabled: bool,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Automation" SET "enabled" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(if enabled { 1 } else { 0 })
    .bind(now_ms())
    .bind(automation_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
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
    sqlx::query(r#"DELETE FROM "Automation" WHERE "id" = ? AND "teamId" = ?"#)
        .bind(automation_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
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
    for (rule_id, trigger, _cond, actions_json) in rules {
        let matches_trigger = matches!(
            (trigger.as_str(), event.event_type.as_str()),
            ("issue_created", "issue.created")
                | ("status_changed" | "issue_updated", "issue.updated")
                | ("comment_created", "comment.created")
                | ("label_added", "issue.labeled")
        );
        if !matches_trigger {
            continue;
        }

        // Deduplicate by (automationId, eventId)
        let already: Option<(String,)> = sqlx::query_as(
            r#"SELECT "id" FROM "AutomationRun" WHERE "automationId" = ? AND "eventId" = ? LIMIT 1"#,
        )
        .bind(&rule_id)
        .bind(&event.id)
        .fetch_optional(db.reader())
        .await
        .ok()
        .flatten();
        if already.is_some() {
            continue;
        }

        let actions: Vec<Value> = serde_json::from_str(&actions_json).unwrap_or_default();
        let now = now_ms();
        let mut tx = db.begin_write().await?;
        for action in &actions {
            if let Some(t) = action.get("type").and_then(|v| v.as_str()) {
                match t {
                    "set_priority" => {
                        if let Some(p) = action.get("priority").and_then(|v| v.as_str()) {
                            let _ = sqlx::query(
                                r#"UPDATE "Issue" SET "priority" = ?, "updatedAt" = ? WHERE "id" = ?"#,
                            )
                            .bind(p.to_uppercase())
                            .bind(now)
                            .bind(issue_id)
                            .execute(tx.conn())
                            .await;
                        }
                    }
                    "set_status" => {
                        if let Some(s) = action.get("status").and_then(|v| v.as_str()) {
                            let _ = sqlx::query(
                                r#"UPDATE "Issue" SET "status" = ?, "updatedAt" = ? WHERE "id" = ?"#,
                            )
                            .bind(s.to_uppercase())
                            .bind(now)
                            .bind(issue_id)
                            .execute(tx.conn())
                            .await;
                        }
                    }
                    "set_assignee" => {
                        if let Some(uid) = action.get("assigneeId").and_then(|v| v.as_str()) {
                            let _ = sqlx::query(
                                r#"UPDATE "Issue" SET "assigneeId" = ?, "updatedAt" = ? WHERE "id" = ?"#,
                            )
                            .bind(uid)
                            .bind(now)
                            .bind(issue_id)
                            .execute(tx.conn())
                            .await;
                        }
                    }
                    "add_label" => {
                        if let Some(lid) = action.get("labelId").and_then(|v| v.as_str()) {
                            let _ = sqlx::query(
                                r#"INSERT OR IGNORE INTO "IssueLabel" ("issueId", "labelId") VALUES (?, ?)"#,
                            )
                            .bind(issue_id)
                            .bind(lid)
                            .execute(tx.conn())
                            .await;
                        }
                    }
                    _ => {}
                }
            }
        }

        let _ = sqlx::query(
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
        .await;

        let _ = sqlx::query(
            r#"UPDATE "Automation" SET "runCount" = "runCount" + 1, "lastRunAt" = ? WHERE "id" = ?"#,
        )
        .bind(now)
        .bind(&rule_id)
        .execute(tx.conn())
        .await;

        tx.commit().await?;
        ran += 1;
    }

    Ok(ran)
}

pub async fn run_scheduled_automations(_db: &Database) -> DomainResult<()> {
    Ok(())
}
