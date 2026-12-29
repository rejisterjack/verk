use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    slugify,
};

use crate::auth::resolve_workspace_role;
use crate::events::{dispatch_domain_event, record_domain_event_tx};

const MAX_TEMPLATE_PHASES: usize = 50;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PhaseTemplatePhaseInput {
    pub name: String,
    #[serde(default)]
    pub goal: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreatePhaseTemplateInput {
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub phases: Vec<PhaseTemplatePhaseInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdatePhaseTemplateInput {
    pub name: Option<String>,
    pub description: Option<String>,
    pub phases: Option<Vec<PhaseTemplatePhaseInput>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InstantiatePhaseTemplateInput {
    pub template_id: String,
}

fn validate_name(name: &str, field: &str) -> DomainResult<String> {
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation(format!("{field} is required")));
    }
    if clean.chars().count() > 200 {
        return Err(DomainError::validation(format!(
            "{field} must be 200 characters or fewer"
        )));
    }
    Ok(clean.to_string())
}

fn validate_phases(
    phases: Vec<PhaseTemplatePhaseInput>,
) -> DomainResult<Vec<PhaseTemplatePhaseInput>> {
    if phases.is_empty() {
        return Err(DomainError::validation(
            "A phase template must contain at least one phase",
        ));
    }
    if phases.len() > MAX_TEMPLATE_PHASES {
        return Err(DomainError::validation(format!(
            "A phase template may contain at most {MAX_TEMPLATE_PHASES} phases"
        )));
    }

    let mut clean = Vec::with_capacity(phases.len());
    for phase in phases {
        let name = validate_name(&phase.name, "Phase name")?;
        if slugify(&name).is_empty() {
            return Err(DomainError::validation(
                "Phase name must contain a letter or number",
            ));
        }
        let goal = phase.goal.trim().to_string();
        if goal.chars().count() > 10_000 {
            return Err(DomainError::validation(
                "Phase goal must be 10000 characters or fewer",
            ));
        }
        clean.push(PhaseTemplatePhaseInput { name, goal });
    }
    Ok(clean)
}

fn decode_phases(raw: &str) -> DomainResult<Vec<PhaseTemplatePhaseInput>> {
    let phases: Vec<PhaseTemplatePhaseInput> = serde_json::from_str(raw)
        .map_err(|_| DomainError::validation("Phase template contains invalid phase data"))?;
    validate_phases(phases)
}

fn map_unique_error(error: sqlx::Error) -> DomainError {
    if error
        .to_string()
        .contains("PhaseTemplate_workspaceId_name_key")
        || error.to_string().contains("UNIQUE constraint failed")
    {
        DomainError::conflict("A phase template with this name already exists", None)
    } else {
        DomainError::Internal(error.to_string())
    }
}

pub async fn list_phase_templates(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    principal.require_scope("plans:read")?;
    let (workspace_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Guest).await?;
    let rows: Vec<(String, String, String, String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "description", "phases", "createdById", "createdAt", "updatedAt"
        FROM "PhaseTemplate"
        WHERE "workspaceId" = $1
        ORDER BY lower("name") ASC, "createdAt" ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    rows.into_iter()
        .map(
            |(id, name, description, phases, created_by, created_at, updated_at)| {
                let phases = decode_phases(&phases)?;
                Ok(json!({
                    "id": id,
                    "name": name,
                    "description": description,
                    "phases": phases,
                    "createdById": created_by,
                    "createdAt": ms_to_iso(created_at),
                    "updatedAt": ms_to_iso(updated_at),
                }))
            },
        )
        .collect()
}

pub async fn create_phase_template(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    input: CreatePhaseTemplateInput,
) -> DomainResult<Value> {
    if principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "Workspace template changes require an administrator session",
        ));
    }
    principal.require_scope("plans:write")?;
    let (workspace_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let name = validate_name(&input.name, "Template name")?;
    let phases = validate_phases(input.phases)?;
    let phases_json = serde_json::to_string(&phases)
        .map_err(|e| DomainError::Internal(format!("Failed to encode phase template: {e}")))?;
    let id = new_id();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "PhaseTemplate"
            ("id", "workspaceId", "name", "description", "phases", "createdById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&workspace_id)
    .bind(&name)
    .bind(input.description.trim())
    .bind(phases_json)
    .bind(&principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(map_unique_error)?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "workspaceId": workspace_id,
        "name": name,
        "description": input.description.trim(),
        "phases": phases,
        "createdById": principal.user_id,
        "createdAt": ms_to_iso(now),
        "updatedAt": ms_to_iso(now),
    }))
}

pub async fn update_phase_template(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    template_id: &str,
    input: UpdatePhaseTemplateInput,
) -> DomainResult<Value> {
    if principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "Workspace template changes require an administrator session",
        ));
    }
    principal.require_scope("plans:write")?;
    let (workspace_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    if input.name.is_none() && input.description.is_none() && input.phases.is_none() {
        return Err(DomainError::validation(
            "At least one template field must be provided",
        ));
    }

    let name = input
        .name
        .as_deref()
        .map(|value| validate_name(value, "Template name"))
        .transpose()?;
    let phases = input.phases.map(validate_phases).transpose()?;
    let phases_json = phases
        .as_ref()
        .map(serde_json::to_string)
        .transpose()
        .map_err(|e| DomainError::Internal(format!("Failed to encode phase template: {e}")))?;
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let result = sqlx::query(
        r#"
        UPDATE "PhaseTemplate"
        SET "name" = COALESCE($1, "name"),
            "description" = COALESCE($2, "description"),
            "phases" = COALESCE($3, "phases"),
            "updatedAt" = $4
        WHERE "id" = $5 AND "workspaceId" = $6
        "#,
    )
    .bind(name)
    .bind(input.description.as_deref().map(str::trim))
    .bind(phases_json)
    .bind(now)
    .bind(template_id)
    .bind(&workspace_id)
    .execute(tx.conn())
    .await
    .map_err(map_unique_error)?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Phase template not found"));
    }

    let row: (String, String, String, String, String, i64, i64) = sqlx::query_as(
        r#"
        SELECT "id", "name", "description", "phases", "createdById", "createdAt", "updatedAt"
        FROM "PhaseTemplate" WHERE "id" = $1 AND "workspaceId" = $2
        "#,
    )
    .bind(template_id)
    .bind(workspace_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({
        "id": row.0,
        "name": row.1,
        "description": row.2,
        "phases": decode_phases(&row.3)?,
        "createdById": row.4,
        "createdAt": ms_to_iso(row.5),
        "updatedAt": ms_to_iso(row.6),
    }))
}

pub async fn delete_phase_template(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    template_id: &str,
) -> DomainResult<()> {
    if principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "Workspace template changes require an administrator session",
        ));
    }
    principal.require_scope("plans:write")?;
    let (workspace_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let result =
        sqlx::query(r#"DELETE FROM "PhaseTemplate" WHERE "id" = $1 AND "workspaceId" = $2"#)
            .bind(template_id)
            .bind(workspace_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() == 0 {
        return Err(DomainError::not_found("Phase template not found"));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn instantiate_phase_template(
    db: &Database,
    actor: &TeamActor,
    project_id: &str,
    template_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("plans:write")?;
    assert_role(actor.role, Role::Member)?;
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

    let template: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "name", "phases" FROM "PhaseTemplate" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(template_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((template_name, phases_json)) = template else {
        return Err(DomainError::not_found("Phase template not found"));
    };
    let phases = decode_phases(&phases_json)?;

    let (max_position,): (Option<i64>,) = sqlx::query_as(
        r#"SELECT max("position") FROM "ProjectPhase" WHERE "projectId" = $1 AND "teamId" = $2"#,
    )
    .bind(project_id)
    .bind(&actor.team_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut position = max_position.unwrap_or(0);
    let mut phase_ids = Vec::with_capacity(phases.len());
    let mut created = Vec::with_capacity(phases.len());

    for phase in phases {
        position += 1;
        let phase_id = new_id();
        let base_slug = slugify(&phase.name);
        let mut slug = base_slug.clone();
        let mut suffix = 2_i64;
        while sqlx::query_as::<_, (i64,)>(
            r#"SELECT 1::bigint FROM "ProjectPhase" WHERE "projectId" = $1 AND "slug" = $2 LIMIT 1"#,
        )
        .bind(project_id)
        .bind(&slug)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .is_some()
        {
            slug = format!("{base_slug}-{suffix}");
            suffix += 1;
        }

        sqlx::query(
            r#"
            INSERT INTO "ProjectPhase"
                ("id", "projectId", "teamId", "name", "slug", "goal", "status", "position",
                 "revision", "templateOrigin", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, 'PLANNED', $7, 0, $8, $9, $10)
            "#,
        )
        .bind(&phase_id)
        .bind(project_id)
        .bind(&actor.team_id)
        .bind(&phase.name)
        .bind(&slug)
        .bind(&phase.goal)
        .bind(position)
        .bind(template_id)
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        phase_ids.push(phase_id.clone());
        created.push(json!({
            "id": phase_id,
            "name": phase.name,
            "slug": slug,
            "goal": phase.goal,
            "status": "PLANNED",
            "position": position,
            "revision": 0,
            "templateOrigin": template_id,
        }));
    }

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "phaseTemplate.instantiated",
        Some(&actor.principal.user_id),
        "project",
        Some(project_id),
        json!({
            "projectId": project_id,
            "templateId": template_id,
            "templateName": template_name,
            "phaseIds": phase_ids,
        }),
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;

    Ok(json!({ "templateId": template_id, "phaseIds": phase_ids, "phases": created }))
}
