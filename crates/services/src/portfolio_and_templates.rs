use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

// --- Project Dependencies & Cycle-Detection Report ---

pub async fn list_project_dependencies(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let rows: Vec<(String, String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT d."id", d."projectId", p1."name", d."dependsOnId", p2."name"
        FROM "ProjectDependency" d
        JOIN "Project" p1 ON p1."id" = d."projectId"
        JOIN "Project" p2 ON p2."id" = d."dependsOnId"
        WHERE d."teamId" = $1
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut graph: HashMap<String, Vec<String>> = HashMap::new();
    let mut deps_json = Vec::with_capacity(rows.len());
    for (id, pid, pname, dep_id, dep_name) in &rows {
        graph.entry(pid.clone()).or_default().push(dep_id.clone());
        deps_json.push(json!({
            "id": id,
            "projectId": pid,
            "projectName": pname,
            "dependsOnId": dep_id,
            "dependsOnName": dep_name,
        }));
    }

    // Detect dependency cycles via DFS
    let mut conflicts = Vec::new();
    for (start, neighbors) in &graph {
        for next in neighbors {
            let mut visited = HashSet::new();
            let mut stack = vec![next.clone()];
            while let Some(curr) = stack.pop() {
                if &curr == start {
                    conflicts.push(json!({
                        "projectId": start,
                        "dependsOnId": next,
                        "kind": "cycle",
                        "message": "Circular project dependency detected",
                    }));
                    break;
                }
                if visited.insert(curr.clone())
                    && let Some(children) = graph.get(&curr)
                {
                    stack.extend(children.iter().cloned());
                }
            }
        }
    }

    Ok(json!({
        "dependencies": deps_json,
        "conflicts": conflicts,
    }))
}

pub async fn add_project_dependency(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    depends_on_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    if project_id == depends_on_id {
        return Err(DomainError::validation("A project cannot depend on itself"));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let project_count: (i64,) = sqlx::query_as(
        r#"SELECT count(*) FROM "Project" WHERE "teamId" = $1 AND "archivedAt" IS NULL AND "id" IN ($2, $3)"#,
    )
    .bind(&actor.team_id)
    .bind(project_id)
    .bind(depends_on_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if project_count.0 != 2 {
        return Err(DomainError::not_found("Project not found"));
    }
    sqlx::query(
        r#"
        INSERT INTO "ProjectDependency" ("id", "teamId", "projectId", "dependsOnId", "createdAt")
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(project_id)
    .bind(depends_on_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "projectId": project_id, "dependsOnId": depends_on_id }))
}

// --- Roadmap & Portfolio Summary ---

pub async fn get_roadmap(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let projects = crate::planning::list_projects(db, actor).await?;
    let cycles = crate::planning::list_cycles(db, actor).await?;
    let initiatives = crate::planning::list_initiatives(db, actor).await?;
    let deps = list_project_dependencies(db, actor).await?;
    Ok(json!({
        "projects": projects,
        "cycles": cycles,
        "initiatives": initiatives,
        "dependencies": deps["dependencies"],
        "conflicts": deps["conflicts"],
    }))
}

// --- Initiative Updates & Release Notes & Pipelines ---

pub async fn list_initiative_updates(
    db: &Database,
    actor: &TeamActor,
    initiative_id: &str,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT iu."id", iu."body", iu."health", iu."createdAt"
        FROM "InitiativeUpdate" iu
        JOIN "Initiative" i ON i."id" = iu."initiativeId"
        WHERE iu."initiativeId" = $1 AND i."teamId" = $2 AND iu."archivedAt" IS NULL
        ORDER BY iu."createdAt" DESC
        "#,
    )
    .bind(initiative_id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, body, health, created)| {
            json!({ "id": id, "body": body, "health": health, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_initiative_update(
    db: &Database,
    actor: &TeamActor,
    initiative_id: &str,
    body: &str,
    health: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean_body = body.trim();
    if clean_body.is_empty() {
        return Err(DomainError::validation(
            "Initiative update body is required",
        ));
    }
    let h = match health.unwrap_or("ON_TRACK").to_uppercase().as_str() {
        "ON_TRACK" => "ON_TRACK",
        "AT_RISK" => "AT_RISK",
        "OFF_TRACK" => "OFF_TRACK",
        _ => return Err(DomainError::validation("Invalid initiative health")),
    };
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let initiative: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Initiative" WHERE "id" = $1 AND "teamId" = $2"#)
            .bind(initiative_id)
            .bind(&actor.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if initiative.is_none() {
        return Err(DomainError::not_found("Initiative not found"));
    }
    sqlx::query(
        r#"
        INSERT INTO "InitiativeUpdate"
            ("id", "initiativeId", "authorId", "body", "health", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(initiative_id)
    .bind(&actor.principal.user_id)
    .bind(clean_body)
    .bind(h)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let result = sqlx::query(
        r#"UPDATE "Initiative" SET "health" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
    )
    .bind(h)
    .bind(now)
    .bind(initiative_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Initiative not found"));
    }

    tx.commit().await?;
    Ok(json!({ "id": id, "body": clean_body, "health": h, "createdAt": ms_to_iso(now) }))
}

pub async fn list_pipelines(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "type", "production", "createdAt"
        FROM "Pipeline" WHERE "teamId" = $1 ORDER BY "position" ASC, "createdAt" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let rows_stages:Vec<(String,String,String,String)>=sqlx::query_as(
        r#"SELECT "pipelineId",id,name,type FROM "PipelineStage" WHERE "teamId"=$1 AND "pipelineId" IS NOT NULL ORDER BY position,id"#)
        .bind(&actor.team_id).fetch_all(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let mut stages = std::collections::HashMap::<String, Vec<Value>>::new();
    for (pipeline, id, name, kind) in rows_stages {
        stages
            .entry(pipeline)
            .or_default()
            .push(json!({"id":id,"name":name,"type":kind}));
    }
    Ok(rows
        .into_iter()
        .map(|(id, name, ptype, prod, created)| {
            json!({
                "id": id, "name": name, "type": ptype, "stages":stages.remove(&id).unwrap_or_default(),
                "production": prod != 0, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_pipeline(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    ptype: Option<&str>,
    production: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let kind = if ptype == Some("continuous") {
        "continuous"
    } else {
        "scheduled"
    };
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Pipeline" ("id", "teamId", "name", "type", "production", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(kind)
    .bind(if production { 1 } else { 0 })
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for (position, (stage, kind)) in [
        ("Planned", "planned"),
        ("In progress", "started"),
        ("Released", "completed"),
        ("Canceled", "canceled"),
    ]
    .into_iter()
    .enumerate()
    {
        sqlx::query(r#"INSERT INTO "PipelineStage"(id,"teamId","pipelineId",name,type,position) VALUES($1,$2,$3,$4,$5,$6)"#)
            .bind(new_id()).bind(&actor.team_id).bind(&id).bind(stage).bind(kind).bind(position as i64)
            .execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "type": kind, "production": production }))
}

// --- Page Templates & Phase Templates ---

pub async fn list_page_templates(db: &Database, workspace_id: &str) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "name", "description", "markdown", "createdAt" FROM "PageTemplate" WHERE "workspaceId" = $1 ORDER BY "name" ASC"#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, desc, md, created)| {
            json!({ "id": id, "name": name, "description": desc, "markdown": md, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_page_template(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    description: &str,
    markdown: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "PageTemplate" ("id", "workspaceId", "name", "description", "markdown", "createdById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(name.trim())
    .bind(description)
    .bind(markdown)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "description": description, "markdown": markdown }))
}

// --- Audit Log CSV Export ---

pub async fn export_audit_csv(db: &Database, actor: &TeamActor) -> DomainResult<String> {
    let entries = crate::reporting::list_audit_logs(db, actor, 500).await?;
    let mut wtr = csv::Writer::from_writer(Vec::new());
    wtr.write_record([
        "Timestamp",
        "Actor",
        "Action",
        "TargetType",
        "TargetId",
        "Summary",
    ])
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for e in entries {
        wtr.write_record([
            e["createdAt"].as_str().unwrap_or(""),
            e["actorLabel"].as_str().unwrap_or(""),
            e["action"].as_str().unwrap_or(""),
            e["targetType"].as_str().unwrap_or(""),
            e["targetId"].as_str().unwrap_or(""),
            e["summary"].as_str().unwrap_or(""),
        ])
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    let bytes = wtr
        .into_inner()
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    String::from_utf8(bytes).map_err(|e| DomainError::Internal(e.to_string()))
}
