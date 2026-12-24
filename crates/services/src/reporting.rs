use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

pub async fn get_team_analytics(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let by_status: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT "status", count(*)
        FROM "Issue"
        WHERE "teamId" = ? AND "archivedAt" IS NULL
        GROUP BY "status"
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let by_priority: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT "priority", count(*)
        FROM "Issue"
        WHERE "teamId" = ? AND "archivedAt" IS NULL
        GROUP BY "priority"
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let total: i64 = by_status.iter().map(|(_, c)| *c).sum();
    let done: i64 = by_status
        .iter()
        .find(|(s, _)| s == "DONE")
        .map(|(_, c)| *c)
        .unwrap_or(0);

    let status_map: serde_json::Map<String, Value> = by_status
        .into_iter()
        .map(|(k, v)| (k, Value::from(v)))
        .collect();
    let priority_map: serde_json::Map<String, Value> = by_priority
        .into_iter()
        .map(|(k, v)| (k, Value::from(v)))
        .collect();

    Ok(serde_json::json!({
        "teamId": actor.team_id,
        "totalIssues": total,
        "completedIssues": done,
        "completionRate": if total > 0 { (done as f64 / total as f64) * 100.0 } else { 0.0 },
        "byStatus": status_map,
        "byPriority": priority_map,
    }))
}

pub async fn get_flow_report(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let spans: Vec<(String, i64, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT h."type", h."startedAt", h."endedAt"
        FROM "IssueStateHistory" h
        JOIN "Issue" i ON i."id" = h."issueId"
        WHERE i."teamId" = ?
        ORDER BY h."startedAt" DESC
        LIMIT 1000
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut started_durations_ms = Vec::new();
    for (stype, start, end) in spans {
        if stype == "started"
            && let Some(end_ms) = end
        {
            started_durations_ms.push((end_ms - start).max(0));
        }
    }
    let avg_cycle_hours = if started_durations_ms.is_empty() {
        0.0
    } else {
        let sum: i64 = started_durations_ms.iter().sum();
        (sum as f64 / started_durations_ms.len() as f64) / 3_600_000.0
    };

    Ok(serde_json::json!({
        "teamId": actor.team_id,
        "completedCycleCount": started_durations_ms.len(),
        "averageCycleTimeHours": avg_cycle_hours,
    }))
}

pub async fn snapshot_all_teams(db: &Database) -> DomainResult<usize> {
    let teams: Vec<(String, String)> = sqlx::query_as(r#"SELECT "id", "workspaceId" FROM "Team""#)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let now = now_ms();
    let day = now - (now % 86_400_000);
    let mut written = 0usize;

    for (tid, ws_id) in teams {
        let count: (i64,) = sqlx::query_as(
            r#"SELECT count(*) FROM "Issue" WHERE "teamId" = ? AND "archivedAt" IS NULL"#,
        )
        .bind(&tid)
        .fetch_one(db.reader())
        .await
        .unwrap_or((0,));

        let data = serde_json::json!({ "totalIssues": count.0, "capturedAt": ms_to_iso(now) });
        let mut tx = db.begin_write().await?;
        let _ = sqlx::query(
            r#"
            INSERT INTO "AnalyticsSnapshot"
                ("id", "teamId", "workspaceId", "day", "data", "createdAt", "updatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(new_id())
        .bind(&tid)
        .bind(&ws_id)
        .bind(day)
        .bind(data.to_string())
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await;
        tx.commit().await?;
        written += 1;
    }

    Ok(written)
}

pub async fn record_audit(
    db: &Database,
    team_id: &str,
    workspace_id: Option<&str>,
    actor_id: Option<&str>,
    actor_label: &str,
    action: &str,
    target_type: &str,
    target_id: Option<&str>,
    summary: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(
        r#"
        INSERT INTO "AuditLog"
            ("id", "teamId", "workspaceId", "actorId", "actorLabel", "action",
             "targetType", "targetId", "summary", "createdAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(new_id())
    .bind(team_id)
    .bind(workspace_id)
    .bind(actor_id)
    .bind(actor_label)
    .bind(action)
    .bind(target_type)
    .bind(target_id)
    .bind(summary)
    .bind(now_ms())
    .execute(tx.conn())
    .await;
    tx.commit().await?;
    Ok(())
}

pub async fn list_audit_logs(
    db: &Database,
    actor: &TeamActor,
    limit: i64,
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, Option<String>, String, String, String, Option<String>, String, i64)> =
        sqlx::query_as(
            r#"
            SELECT "id", "actorId", "actorLabel", "action", "targetType", "targetId", "summary", "createdAt"
            FROM "AuditLog"
            WHERE "teamId" = ?
            ORDER BY "createdAt" DESC
            LIMIT ?
            "#,
        )
        .bind(&actor.team_id)
        .bind(limit.clamp(1, 500))
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, aid, alabel, action, ttype, tid, summary, created)| {
            serde_json::json!({
                "id": id,
                "actorId": aid,
                "actorLabel": alabel,
                "action": action,
                "targetType": ttype,
                "targetId": tid,
                "summary": summary,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn export_issues_csv(db: &Database, actor: &TeamActor) -> DomainResult<String> {
    let issues = crate::issues::list_issues(
        db,
        actor,
        crate::issues::ListIssuesFilter {
            limit: Some(500),
            ..Default::default()
        },
    )
    .await?;

    let mut wtr = csv::Writer::from_writer(Vec::new());
    wtr.write_record([
        "Identifier",
        "Number",
        "Title",
        "Status",
        "Priority",
        "Estimate",
        "AssigneeId",
        "ProjectId",
        "CreatedAt",
    ])
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    for i in issues {
        wtr.write_record([
            i.identifier,
            i.number.to_string(),
            i.title,
            i.status,
            i.priority,
            i.estimate,
            i.assignee_id.unwrap_or_default(),
            i.project_id.unwrap_or_default(),
            i.created_at,
        ])
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    let bytes = wtr
        .into_inner()
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    String::from_utf8(bytes).map_err(|e| DomainError::Internal(e.to_string()))
}
