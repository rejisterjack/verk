use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::issues::{CreateIssueInput, create_issue};
use crate::storage::FileStorage;

/// Previews a CSV text payload and returns detected headers + sample rows.
pub fn preview_csv(csv_text: &str) -> DomainResult<Value> {
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(csv_text.as_bytes());
    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| DomainError::validation(format!("Invalid CSV header: {e}")))?
        .iter()
        .map(ToOwned::to_owned)
        .collect();
    let mut preview_rows = Vec::new();
    let mut total_rows = 0usize;
    for result in rdr.records() {
        let rec = result.map_err(|e| DomainError::validation(format!("CSV row error: {e}")))?;
        total_rows += 1;
        if preview_rows.len() < 10 {
            let mut obj = serde_json::Map::new();
            for (idx, h) in headers.iter().enumerate() {
                obj.insert(h.clone(), Value::from(rec.get(idx).unwrap_or("")));
            }
            preview_rows.push(Value::Object(obj));
        }
    }
    Ok(serde_json::json!({
        "headers": headers,
        "totalRows": total_rows,
        "sample": preview_rows,
    }))
}

/// Imports issues from CSV text (Linear or generic column names).
pub async fn import_csv_issues(
    db: &Database,
    actor: &TeamActor,
    csv_text: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut rdr = csv::ReaderBuilder::new()
        .flexible(true)
        .from_reader(csv_text.as_bytes());
    let headers: Vec<String> = rdr
        .headers()
        .map_err(|e| DomainError::validation(format!("Invalid CSV: {e}")))?
        .iter()
        .map(|h| h.trim().to_lowercase())
        .collect();

    let find_col = |names: &[&str]| -> Option<usize> {
        headers.iter().position(|h| names.iter().any(|n| h == n))
    };
    let title_idx = find_col(&["title", "summary", "name"])
        .ok_or_else(|| DomainError::validation("CSV must contain a Title column"))?;
    let desc_idx = find_col(&["description", "body", "details"]);
    let status_idx = find_col(&["status", "state"]);
    let priority_idx = find_col(&["priority"]);

    let mut created = 0usize;
    let mut skipped = 0usize;

    for record in rdr.records().flatten() {
        let title = record.get(title_idx).unwrap_or("").trim();
        if title.is_empty() {
            skipped += 1;
            continue;
        }
        let desc = desc_idx.and_then(|i| record.get(i)).map(ToOwned::to_owned);
        let status = status_idx
            .and_then(|i| record.get(i))
            .map(normalize_imported_status);
        let priority = priority_idx
            .and_then(|i| record.get(i))
            .map(normalize_imported_priority);

        create_issue(
            db,
            actor,
            CreateIssueInput {
                title: title.to_string(),
                description: desc,
                status,
                priority,
                ..Default::default()
            },
            webhook_allow_private,
        )
        .await?;
        created += 1;
    }

    Ok(serde_json::json!({
        "created": created,
        "skipped": skipped,
    }))
}

fn normalize_imported_status(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "todo" | "unstarted" | "open" => "TODO",
        "in progress" | "in_progress" | "started" | "doing" => "IN_PROGRESS",
        "done" | "completed" | "closed" => "DONE",
        "canceled" | "cancelled" | "duplicate" => "CANCELLED",
        _ => "BACKLOG",
    }
    .to_string()
}

fn normalize_imported_priority(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "urgent" | "1" => "URGENT",
        "high" | "2" => "HIGH",
        "medium" | "normal" | "3" => "MEDIUM",
        "low" | "4" => "LOW",
        _ => "NONE",
    }
    .to_string()
}

pub async fn run_import_step(db: &Database, run_id: &str) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "ImportRun" SET "status" = 'completed', "finishedAt" = ?, "updatedAt" = ? WHERE "id" = ?"#,
    )
    .bind(now)
    .bind(now)
    .bind(run_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

/// Exports a team's data as a Linear-compatible JSON snapshot stored in local FileStorage.
pub async fn process_linear_export_job(
    db: &Database,
    storage: &FileStorage,
    run_id: &str,
) -> DomainResult<String> {
    let issues: Vec<(String, i64, String, String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "number", "title", "description", "status", "priority", "createdAt" FROM "Issue" ORDER BY "number" ASC LIMIT 5000"#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let payload = serde_json::json!({
        "runId": run_id,
        "exportedAt": ms_to_iso(now_ms()),
        "issues": issues.into_iter().map(|(id, num, title, desc, status, priority, created)| {
            serde_json::json!({
                "id": id,
                "number": num,
                "title": title,
                "description": desc,
                "status": status,
                "priority": priority,
                "createdAt": ms_to_iso(created),
            })
        }).collect::<Vec<_>>(),
    });
    let key = format!("exports/linear/{run_id}.json");
    storage
        .put(
            &key,
            serde_json::to_string_pretty(&payload)
                .unwrap_or_default()
                .as_bytes(),
        )
        .await
}

pub async fn cleanup_linear_export(
    _db: &Database,
    storage: &FileStorage,
    run_id: &str,
) -> DomainResult<()> {
    let key = format!("exports/linear/{run_id}.json");
    storage.delete(&key).await
}

pub async fn list_import_runs(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, String, String, String, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "source", "status", "stage", "finishedAt", "createdAt"
        FROM "ImportRun"
        WHERE "teamId" = ?
        ORDER BY "createdAt" DESC
        LIMIT 50
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, source, status, stage, finished, created)| {
            serde_json::json!({
                "id": id,
                "source": source,
                "status": status,
                "stage": stage,
                "finishedAt": finished.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_import_run(
    db: &Database,
    actor: &TeamActor,
    source: &str,
) -> DomainResult<String> {
    assert_role(actor.role, Role::Admin)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ImportRun"
            ("id", "teamId", "workspaceId", "source", "status", "stage", "requestedById", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, 'queued', 'plan', ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .bind(source)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(id)
}
