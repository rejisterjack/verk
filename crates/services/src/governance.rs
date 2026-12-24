use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

// --- Approval Policies & Change Proposals ---

pub async fn list_proposals(
    db: &Database,
    actor: &TeamActor,
    status_filter: Option<&str>,
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, String, String, Option<String>, String, i64)> =
        if let Some(st) = status_filter {
            sqlx::query_as(
                r#"
                SELECT "id", "kind", "status", "reason", "payload", "createdAt"
                FROM "ChangeProposal"
                WHERE "workspaceId" = ? AND "status" = ?
                ORDER BY "createdAt" DESC
                LIMIT 100
                "#,
            )
            .bind(&actor.workspace_id)
            .bind(st.to_uppercase())
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
        } else {
            sqlx::query_as(
                r#"
                SELECT "id", "kind", "status", "reason", "payload", "createdAt"
                FROM "ChangeProposal"
                WHERE "workspaceId" = ?
                ORDER BY "createdAt" DESC
                LIMIT 100
                "#,
            )
            .bind(&actor.workspace_id)
            .fetch_all(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
        };

    Ok(rows
        .into_iter()
        .map(|(id, kind, status, reason, payload, created)| {
            json!({
                "id": id,
                "kind": kind,
                "status": status,
                "reason": reason,
                "payload": serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_proposal(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    payload: Value,
    reason: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ChangeProposal"
            ("id", "workspaceId", "teamId", "proposedById", "kind", "payload", "status", "reason", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(kind)
    .bind(payload.to_string())
    .bind(reason)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "kind": kind, "status": "PENDING", "createdAt": ms_to_iso(now) }))
}

pub async fn review_proposal(
    db: &Database,
    actor: &TeamActor,
    proposal_id: &str,
    decision: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let status = match decision.to_uppercase().as_str() {
        "APPROVE" | "APPROVED" => "APPROVED",
        "REJECT" | "REJECTED" => "REJECTED",
        _ => {
            return Err(DomainError::validation(
                "Decision must be APPROVED or REJECTED",
            ));
        }
    };
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ChangeProposal"
        SET "status" = ?, "reviewedById" = ?, "reviewedAt" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "workspaceId" = ?
        "#,
    )
    .bind(status)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .bind(proposal_id)
    .bind(&actor.workspace_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Proposal not found"));
    }
    tx.commit().await?;
    Ok(json!({ "id": proposal_id, "status": status }))
}

// --- Insight Reports & Dashboards ---

pub async fn list_insight_reports(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "measure", "dimension", "filter", "createdAt"
        FROM "InsightReport"
        WHERE "teamId" = ? AND ("shared" = 1 OR "ownerId" = ?)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, measure, dimension, filter, created)| {
            json!({
                "id": id, "name": name, "measure": measure,
                "dimension": dimension, "filter": filter, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_insight_report(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    measure: &str,
    dimension: &str,
    filter: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "InsightReport"
            ("id", "teamId", "ownerId", "name", "measure", "dimension", "filter", "shared", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(measure)
    .bind(dimension)
    .bind(filter.unwrap_or(""))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "measure": measure, "dimension": dimension }))
}

pub async fn list_dashboards(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "shared", "createdAt"
        FROM "Dashboard"
        WHERE "teamId" = ? AND ("shared" = 1 OR "ownerId" = ?)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, shared, created)| {
            json!({ "id": id, "name": name, "shared": shared != 0, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_dashboard(db: &Database, actor: &TeamActor, name: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Dashboard" ("id", "teamId", "ownerId", "name", "shared", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, 1, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "shared": true }))
}
