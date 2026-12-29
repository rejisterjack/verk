use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashSet;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, default_team_key,
    ms_to_iso, new_id, now_ms, random_token, sha256_hex, slugify,
};

use crate::reporting::record_audit;

async fn audit_team_action(
    db: &Database,
    actor: &TeamActor,
    action: &str,
    target_type: &str,
    target_id: Option<&str>,
    summary: &str,
) {
    let actor_label = actor
        .principal
        .name
        .as_deref()
        .unwrap_or(&actor.principal.email);
    let _ = record_audit(
        db,
        &actor.team_id,
        Some(&actor.workspace_id),
        Some(&actor.principal.user_id),
        actor_label,
        action,
        target_type,
        target_id,
        summary,
    )
    .await;
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTeamInput {
    pub name: String,
    pub slug: Option<String>,
    pub key: Option<String>,
    pub workspace_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamSummary {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub key: String,
    pub workspace_id: String,
    pub role: String,
    pub triage_enabled: bool,
    pub cycles_enabled: bool,
    pub estimate_scale: String,
    pub created_at: String,
}

/// Lists every team the signed-in user belongs to, along with their role.
pub async fn list_my_teams(db: &Database, user_id: &str) -> DomainResult<Vec<TeamSummary>> {
    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        String,
        String,
        i64,
        i64,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT t."id", t."name", t."slug", t."key", t."workspaceId", m."role",
               t."triageEnabled", t."cyclesEnabled", t."estimateScale", t."createdAt"
        FROM "Membership" m
        JOIN "Team" t ON t."id" = m."teamId"
        WHERE m."userId" = $1
        ORDER BY t."createdAt" ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, name, slug, key, ws, role, triage, cycles, scale, created)| TeamSummary {
                key: key.unwrap_or_else(|| default_team_key(&name)),
                id,
                name,
                slug,
                workspace_id: ws,
                role,
                triage_enabled: triage != 0,
                cycles_enabled: cycles != 0,
                estimate_scale: scale,
                created_at: ms_to_iso(created),
            },
        )
        .collect())
}

/// Lists every workspace the signed-in user belongs to with nested teams.
pub async fn list_my_workspaces(db: &Database, user_id: &str) -> DomainResult<Vec<Value>> {
    let ws_rows: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT w."id", w."name", w."slug", wm."role", w."createdAt"
        FROM "WorkspaceMember" wm
        JOIN "Workspace" w ON w."id" = wm."workspaceId"
        WHERE wm."userId" = $1
        ORDER BY w."createdAt" ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let teams = list_my_teams(db, user_id).await?;
    Ok(ws_rows
        .into_iter()
        .map(|(id, name, slug, role, created)| {
            let ws_teams: Vec<&TeamSummary> =
                teams.iter().filter(|t| t.workspace_id == id).collect();
            serde_json::json!({
                "id": id,
                "name": name,
                "slug": slug,
                "role": role,
                "createdAt": ms_to_iso(created),
                "teams": ws_teams,
            })
        })
        .collect())
}

/// Creates a team (and a workspace if the caller has none yet), seeds its default workflow
/// statuses and default project states, and grants the creator OWNER membership.
pub async fn create_team(
    db: &Database,
    principal: &Principal,
    input: CreateTeamInput,
) -> DomainResult<TeamSummary> {
    let clean_name = input.name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("Team name is required"));
    }
    let slug = slugify(
        input
            .slug
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(clean_name),
    );
    let key = input
        .key
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.trim().to_uppercase())
        .unwrap_or_else(|| default_team_key(clean_name));
    let now = now_ms();
    let team_id = new_id();

    let mut tx = db.begin_write().await?;

    let existing_slug: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "Team" WHERE "slug" = $1"#)
            .bind(&slug)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if existing_slug.is_some() {
        return Err(DomainError::conflict("Team slug already in use", None));
    }

    // Resolve an administrable workspace or create a new one. A caller's mere
    // knowledge of a workspace ID must never be enough to create a team in it.
    let workspace_id = if let Some(ws_id) = input.workspace_id {
        let role: Option<(String,)> = sqlx::query_as(
            r#"SELECT "role" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
        )
        .bind(&ws_id)
        .bind(&principal.user_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        let role = role
            .ok_or_else(|| DomainError::forbidden("Workspace administrator access required"))?
            .0
            .parse::<Role>()?;
        assert_role(role, Role::Admin)?;
        ws_id
    } else {
        let existing_ws: Option<(String,)> = sqlx::query_as(
            r#"
            SELECT "workspaceId" FROM "WorkspaceMember"
            WHERE "userId" = $1 AND "role" IN ('OWNER', 'ADMIN')
            ORDER BY "createdAt" ASC LIMIT 1
            "#,
        )
        .bind(&principal.user_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        if let Some((ws_id,)) = existing_ws {
            ws_id
        } else {
            let ws_id = new_id();
            let ws_slug = slug.clone();
            sqlx::query(
                r#"
                INSERT INTO "Workspace" ("id", "name", "slug", "createdAt", "updatedAt")
                VALUES ($1, $2, $3, $4, $5)
                "#,
            )
            .bind(&ws_id)
            .bind(clean_name)
            .bind(&ws_slug)
            .bind(now)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to create workspace: {e}")))?;

            sqlx::query(
                r#"
                INSERT INTO "WorkspaceMember" ("id", "workspaceId", "userId", "role", "createdAt")
                VALUES ($1, $2, $3, 'OWNER', $4)
                "#,
            )
            .bind(new_id())
            .bind(&ws_id)
            .bind(&principal.user_id)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            // Default project states for the workspace
            let default_project_states = [
                ("Backlog", "backlog", 0.0, "#94a3b8"),
                ("Planned", "planned", 1.0, "#64748b"),
                ("In Progress", "started", 2.0, "#0f766e"),
                ("Paused", "paused", 3.0, "#d97706"),
                ("Completed", "completed", 4.0, "#15803d"),
                ("Canceled", "canceled", 5.0, "#dc2626"),
            ];
            for (ps_name, ps_type, pos, color) in default_project_states {
                sqlx::query(
                    r#"
                    INSERT INTO "ProjectState"
                        ("id", "workspaceId", "name", "type", "position", "color", "createdAt", "updatedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                    "#,
                )
                .bind(new_id())
                .bind(&ws_id)
                .bind(ps_name)
                .bind(ps_type)
                .bind(pos)
                .bind(color)
                .bind(now)
                .bind(now)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }

            ws_id
        }
    };

    crate::entitlements::account(
        tx.conn(),
        &workspace_id,
        crate::entitlements::Resource::Team,
        &team_id,
    )
    .await?;
    sqlx::query(
        r#"
        INSERT INTO "Team"
            ("id", "name", "slug", "key", "workspaceId", "triageEnabled", "cyclesEnabled",
             "estimateScale", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 1, 1, 'fibonacci', $6, $7)
        "#,
    )
    .bind(&team_id)
    .bind(clean_name)
    .bind(&slug)
    .bind(&key)
    .bind(&workspace_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to create team: {e}")))?;

    sqlx::query(
        r#"
        INSERT INTO "Membership"
            ("id", "userId", "teamId", "role", "guestProjectIds", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, 'OWNER', '[]', $4, $5)
        "#,
    )
    .bind(new_id())
    .bind(&principal.user_id)
    .bind(&team_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    initialize_workflow(&mut tx, &team_id).await?;
    tx.commit().await?;

    Ok(TeamSummary {
        id: team_id,
        name: clean_name.to_string(),
        slug,
        key,
        workspace_id,
        role: "OWNER".to_string(),
        triage_enabled: true,
        cycles_enabled: true,
        estimate_scale: "fibonacci".to_string(),
        created_at: ms_to_iso(now),
    })
}

pub(crate) async fn initialize_workflow(
    tx: &mut verk_db::WriteTx,
    team_id: &str,
) -> DomainResult<()> {
    // Seed default workflow statuses (matching lib/services/workflow.ts)
    let statuses = [
        ("triage", "Triage", "triage", 0, "#d97706", 0),
        ("backlog", "Backlog", "backlog", 1, "#94a3b8", 1),
        ("todo", "Todo", "unstarted", 2, "#64748b", 0),
        ("in_progress", "In Progress", "started", 3, "#0f766e", 0),
        ("done", "Done", "completed", 4, "#15803d", 0),
        ("cancelled", "Cancelled", "canceled", 5, "#dc2626", 0),
        ("duplicate", "Duplicate", "duplicate", 6, "#71717a", 0),
    ];
    for (skey, sname, stype, pos, color, is_def) in statuses {
        sqlx::query(
            r#"
            INSERT INTO "WorkflowStatus"
                ("id", "teamId", "key", "name", "type", "position", "color", "isDefault")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            "#,
        )
        .bind(new_id())
        .bind(team_id)
        .bind(skey)
        .bind(sname)
        .bind(stype)
        .bind(pos)
        .bind(color)
        .bind(is_def)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    Ok(())
}

pub async fn update_team(db: &Database, actor: &TeamActor, patch: Value) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let patch = patch
        .as_object()
        .ok_or_else(|| DomainError::validation("Team patch must be an object"))?;
    let allowed = [
        "name",
        "key",
        "triageEnabled",
        "cyclesEnabled",
        "estimateScale",
        "isPrivate",
    ];
    if let Some(field) = patch
        .keys()
        .find(|field| !allowed.contains(&field.as_str()))
    {
        return Err(DomainError::validation(format!(
            "Unsupported team field: {field}"
        )));
    }
    if patch.is_empty() {
        return Err(DomainError::validation(
            "Team patch must include at least one supported field",
        ));
    }

    let name = match patch.get("name") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(value.trim().to_string()),
        Some(Value::String(_)) => return Err(DomainError::validation("Team name is required")),
        Some(_) => return Err(DomainError::validation("name must be a string")),
        None => None,
    };
    let key = match patch.get("key") {
        Some(Value::String(value)) => {
            let value = value.trim().to_uppercase();
            if value.is_empty() || value.len() > 10 {
                return Err(DomainError::validation(
                    "Team key must contain between 1 and 10 characters",
                ));
            }
            Some(value)
        }
        Some(_) => return Err(DomainError::validation("key must be a string")),
        None => None,
    };
    let triage = match patch.get("triageEnabled") {
        Some(Value::Bool(value)) => Some(*value),
        Some(_) => return Err(DomainError::validation("triageEnabled must be a boolean")),
        None => None,
    };
    let cycles = match patch.get("cyclesEnabled") {
        Some(Value::Bool(value)) => Some(*value),
        Some(_) => return Err(DomainError::validation("cyclesEnabled must be a boolean")),
        None => None,
    };
    let scale = match patch.get("estimateScale") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(value.trim().to_string()),
        Some(Value::String(_)) => {
            return Err(DomainError::validation("estimateScale is required"));
        }
        Some(_) => return Err(DomainError::validation("estimateScale must be a string")),
        None => None,
    };
    let is_private = match patch.get("isPrivate") {
        Some(Value::Bool(value)) => Some(*value),
        Some(_) => return Err(DomainError::validation("isPrivate must be a boolean")),
        None => None,
    };

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let current: Option<(String, Option<String>, i64, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT "name", "key", "triageEnabled", "cyclesEnabled", "estimateScale", "isPrivate"
        FROM "Team" WHERE "id" = $1
        "#,
    )
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        current_name,
        current_key,
        current_triage,
        current_cycles,
        current_scale,
        current_private,
    )) = current
    else {
        return Err(DomainError::not_found("Team not found"));
    };
    let changes = name.as_ref().is_some_and(|value| value != &current_name)
        || key
            .as_ref()
            .is_some_and(|value| current_key.as_ref() != Some(value))
        || triage.is_some_and(|value| value != (current_triage != 0))
        || cycles.is_some_and(|value| value != (current_cycles != 0))
        || scale.as_ref().is_some_and(|value| value != &current_scale)
        || is_private.is_some_and(|value| value != (current_private != 0));
    if !changes {
        return Err(DomainError::validation(
            "Team patch does not change any values",
        ));
    }

    if let Some(name) = name {
        sqlx::query(r#"UPDATE "Team" SET "name" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(name)
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(key) = key {
        sqlx::query(r#"UPDATE "Team" SET "key" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(key)
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(triage) = triage {
        sqlx::query(r#"UPDATE "Team" SET "triageEnabled" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(if triage { 1 } else { 0 })
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(cycles) = cycles {
        sqlx::query(r#"UPDATE "Team" SET "cyclesEnabled" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(if cycles { 1 } else { 0 })
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(scale) = scale {
        sqlx::query(r#"UPDATE "Team" SET "estimateScale" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(scale)
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(is_private) = is_private {
        crate::team_access::visibility(tx.conn(), &actor.team_id, is_private).await?;
        sqlx::query(r#"UPDATE "Team" SET "isPrivate" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(if is_private { 1 } else { 0 })
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    tx.commit().await?;
    audit_team_action(
        db,
        actor,
        "team.updated",
        "team",
        Some(&actor.team_id),
        "Updated team settings",
    )
    .await;
    get_team(db, actor).await
}

pub async fn get_team(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let row: Option<(
        String,
        String,
        String,
        Option<String>,
        String,
        i64,
        i64,
        String,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "slug", "key", "workspaceId", "triageEnabled",
               "cyclesEnabled", "estimateScale", "timezone", "isPrivate", "createdAt"
        FROM "Team" WHERE "id" = $1
        "#,
    )
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, name, slug, key, ws, triage, cycles, scale, tz, is_private, created)) = row
    else {
        return Err(DomainError::not_found("Team not found"));
    };

    Ok(serde_json::json!({
        "id": id,
        "name": name,
        "slug": slug,
        "key": key.unwrap_or_else(|| default_team_key(&name)),
        "workspaceId": ws,
        "triageEnabled": triage != 0,
        "cyclesEnabled": cycles != 0,
        "estimateScale": scale,
        "timezone": tz,
        "isPrivate": is_private != 0,
        "role": actor.role.as_str(),
        "createdAt": ms_to_iso(created),
    }))
}

pub async fn list_team_members(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT m."id", u."id", u."email", u."name", m."role", m."guestProjectIds", m."createdAt"
        FROM "Membership" m
        JOIN "User" u ON u."id" = m."userId"
        WHERE m."teamId" = $1
        ORDER BY m."createdAt" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(mid, uid, email, name, role, guest_json, created)| {
            let guest_projects: Vec<String> = serde_json::from_str(&guest_json).unwrap_or_default();
            serde_json::json!({
                "id": mid,
                "userId": uid,
                "email": email,
                "name": name,
                "role": role,
                "guestProjectIds": guest_projects,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn invite_team_member(
    db: &Database,
    actor: &TeamActor,
    email: &str,
    role: Role,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    if actor.role == Role::Member && actor.principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "Sign in to use delegated invitation access",
        ));
    }
    actor.principal.require_scope("members:write")?;
    if role == Role::Owner && actor.role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may invite another owner",
        ));
    }
    let clean = email.trim().to_lowercase();
    if !clean.contains('@') {
        return Err(DomainError::validation("Valid email address is required"));
    }
    let token = random_token(24);
    let token_hash = sha256_hex(&token);
    let now = now_ms();
    let expires = now + 7 * 86_400_000;
    let id = new_id();

    let mut tx = db.begin_write().await?;
    crate::team_access::authorize_inviter(
        tx.conn(),
        &actor.team_id,
        &actor.principal.user_id,
        role.as_str(),
    )
    .await?;
    crate::team_access::admission(tx.conn(), &actor.team_id, &clean).await?;
    let existing_member: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT m."id"
        FROM "Membership" m
        JOIN "User" u ON u."id" = m."userId"
        WHERE m."teamId" = $1 AND lower(u."email") = $2
        "#,
    )
    .bind(&actor.team_id)
    .bind(&clean)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if existing_member.is_some() {
        return Err(DomainError::conflict(
            "This email already belongs to a team member",
            None,
        ));
    }
    let pending_invite: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT "id" FROM "Invite"
        WHERE "teamId" = $1 AND lower("email") = $2 AND "acceptedAt" IS NULL AND "expiresAt" > $3
        LIMIT 1
        "#,
    )
    .bind(&actor.team_id)
    .bind(&clean)
    .bind(now)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if pending_invite.is_some() {
        return Err(DomainError::conflict(
            "A pending invite already exists for this email",
            None,
        ));
    }
    sqlx::query(
        r#"
        INSERT INTO "Invite"
            ("id", "teamId", "email", "role", "tokenHash", "expiresAt", "invitedById", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&clean)
    .bind(role.as_str())
    .bind(&token_hash)
    .bind(expires)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    audit_team_action(
        db,
        actor,
        "invite.sent",
        "invite",
        Some(&id),
        "Sent a team invite",
    )
    .await;

    Ok(serde_json::json!({
        "id": id,
        "email": clean,
        "role": role.as_str(),
        "token": token,
        "expiresAt": ms_to_iso(expires),
    }))
}

pub async fn list_team_invites(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(
        String,
        String,
        String,
        i64,
        Option<i64>,
        i64,
        String,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT i."id", i."email", i."role", i."expiresAt", i."acceptedAt", i."createdAt",
               u."email", u."name"
        FROM "Invite" i
        JOIN "User" u ON u."id" = i."invitedById"
        WHERE i."teamId" = $1
        ORDER BY i."createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, email, role, expires, accepted, created, inviter_email, inviter_name)| {
                serde_json::json!({
                    "id": id,
                    "email": email,
                    "role": role,
                    "expiresAt": ms_to_iso(expires),
                    "acceptedAt": accepted.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                    "invitedBy": {
                        "email": inviter_email,
                        "name": inviter_name,
                    },
                })
            },
        )
        .collect())
}

pub async fn resend_team_invite(
    db: &Database,
    actor: &TeamActor,
    invite_id: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let token = random_token(24);
    let token_hash = sha256_hex(&token);
    let now = now_ms();
    let expires = now + 7 * 86_400_000;
    let mut tx = db.begin_write().await?;
    let invite: Option<(String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "email", "role", "acceptedAt" FROM "Invite" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(invite_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((email, role, accepted_at)) = invite else {
        return Err(DomainError::not_found("Invite not found"));
    };
    if accepted_at.is_some() {
        return Err(DomainError::validation("Accepted invites cannot be resent"));
    }
    if role == Role::Owner.as_str() && actor.role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may resend an OWNER invite",
        ));
    }
    crate::team_access::authorize_inviter(
        tx.conn(),
        &actor.team_id,
        &actor.principal.user_id,
        &role,
    )
    .await?;
    crate::team_access::admission(tx.conn(), &actor.team_id, &email).await?;
    let result = sqlx::query(
        r#"
        UPDATE "Invite"
        SET "tokenHash" = $1, "expiresAt" = $2, "invitedById" = $3, "createdAt" = $4
        WHERE "id" = $5 AND "teamId" = $6 AND "acceptedAt" IS NULL
        "#,
    )
    .bind(&token_hash)
    .bind(expires)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(invite_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Invite not found"));
    }
    tx.commit().await?;

    audit_team_action(
        db,
        actor,
        "invite.resent",
        "invite",
        Some(invite_id),
        "Resent a team invite",
    )
    .await;
    Ok(serde_json::json!({
        "id": invite_id,
        "email": email,
        "role": role,
        "token": token,
        "expiresAt": ms_to_iso(expires),
    }))
}

pub async fn update_member_role(
    db: &Database,
    actor: &TeamActor,
    membership_id: &str,
    new_role: Role,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let target: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "role","userId" FROM "Membership" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(membership_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (role, user_id) = target.ok_or_else(|| DomainError::not_found("Membership not found"))?;
    let current_role = role.parse::<Role>()?;

    if (current_role == Role::Owner || new_role == Role::Owner) && actor.role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may change OWNER memberships",
        ));
    }
    if current_role == Role::Owner && new_role != Role::Owner {
        let owner_count: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "Membership" WHERE "teamId" = $1 AND "role" = 'OWNER'"#,
        )
        .bind(&actor.team_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if owner_count <= 1 {
            return Err(DomainError::validation(
                "Cannot demote the sole remaining OWNER",
            ));
        }
    }

    if new_role != current_role {
        crate::scim::revoke_team(&mut tx, &user_id, &actor.team_id).await?;
    }
    let res = sqlx::query(
        r#"
        UPDATE "Membership"
        SET "role" = $1,
            "guestProjectIds" = CASE WHEN $2 = 'GUEST' THEN "guestProjectIds" ELSE '[]' END,
            "updatedAt" = $3
        WHERE "id" = $4 AND "teamId" = $5
        "#,
    )
    .bind(new_role.as_str())
    .bind(new_role.as_str())
    .bind(now_ms())
    .bind(membership_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Membership not found"));
    }
    tx.commit().await?;
    audit_team_action(
        db,
        actor,
        "member.role_changed",
        "membership",
        Some(membership_id),
        "Changed a team member role",
    )
    .await;
    Ok(())
}

pub async fn remove_team_member(
    db: &Database,
    actor: &TeamActor,
    membership_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;

    let mut tx = db.begin_write().await?;
    let target: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "userId", "role" FROM "Membership" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(membership_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((user_id, role)) = target else {
        return Err(DomainError::not_found("Membership not found"));
    };
    let role = role.parse::<Role>()?;
    if role == Role::Owner && actor.role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may remove an OWNER membership",
        ));
    }
    if role == Role::Owner {
        let owner_count: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "Membership" WHERE "teamId" = $1 AND "role" = 'OWNER'"#,
        )
        .bind(&actor.team_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if owner_count <= 1 {
            return Err(DomainError::validation(
                "Cannot remove the sole remaining OWNER",
            ));
        }
    }

    crate::scim::revoke_team(&mut tx, &user_id, &actor.team_id).await?;
    let result = sqlx::query(r#"DELETE FROM "Membership" WHERE "id" = $1 AND "teamId" = $2"#)
        .bind(membership_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Membership not found"));
    }
    tx.commit().await?;

    audit_team_action(
        db,
        actor,
        "member.removed",
        "membership",
        Some(membership_id),
        "Removed a team member",
    )
    .await;
    Ok(())
}

pub async fn set_guest_projects(
    db: &Database,
    actor: &TeamActor,
    membership_id: &str,
    project_ids: Vec<String>,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let target_role: Option<(String,)> =
        sqlx::query_as(r#"SELECT "role" FROM "Membership" WHERE "id" = $1 AND "teamId" = $2"#)
            .bind(membership_id)
            .bind(&actor.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let target_role = target_role
        .ok_or_else(|| DomainError::not_found("Membership not found"))?
        .0
        .parse::<Role>()?;
    if target_role != Role::Guest {
        return Err(DomainError::validation(
            "Guest project scopes may only be assigned to GUEST members",
        ));
    }

    let mut seen = HashSet::new();
    let mut clean_project_ids = Vec::with_capacity(project_ids.len());
    for project_id in project_ids {
        if !seen.insert(project_id.clone()) {
            continue;
        }
        let exists: Option<(String,)> =
            sqlx::query_as(r#"SELECT "id" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#)
                .bind(&project_id)
                .bind(&actor.team_id)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        if exists.is_none() {
            return Err(DomainError::validation(
                "Guest projects must belong to the same team",
            ));
        }
        clean_project_ids.push(project_id);
    }
    let encoded = serde_json::to_string(&clean_project_ids)
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let res = sqlx::query(
        r#"UPDATE "Membership" SET "guestProjectIds" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
    )
    .bind(&encoded)
    .bind(now_ms())
    .bind(membership_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Membership not found"));
    }
    tx.commit().await?;
    audit_team_action(
        db,
        actor,
        "member.guest_projects_changed",
        "membership",
        Some(membership_id),
        "Changed a guest project scope",
    )
    .await;
    Ok(())
}

pub async fn get_preferences(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
) -> DomainResult<Value> {
    let ws_def: Option<(String,)> =
        sqlx::query_as(r#"SELECT "defaults" FROM "WorkspacePreference" WHERE "workspaceId" = $1"#)
            .bind(workspace_id)
            .fetch_optional(db.reader())
            .await
            .ok()
            .flatten();

    let member_ov: Option<(String,)> = sqlx::query_as(
        r#"SELECT "values" FROM "WorkspaceMemberPreference" WHERE "workspaceId" = $1 AND "userId" = $2"#,
    )
    .bind(workspace_id)
    .bind(user_id)
    .fetch_optional(db.reader())
    .await
    .ok()
    .flatten();

    Ok(serde_json::json!({
        "defaults": ws_def.and_then(|(s,)| serde_json::from_str::<Value>(&s).ok()).unwrap_or_else(|| serde_json::json!({})),
        "overrides": member_ov.and_then(|(s,)| serde_json::from_str::<Value>(&s).ok()).unwrap_or_else(|| serde_json::json!({})),
    }))
}

pub async fn save_member_preferences(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
    values: Value,
) -> DomainResult<Value> {
    let encoded = serde_json::to_string(&values).unwrap_or_else(|_| "{}".to_string());
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "WorkspaceMemberPreference" ("workspaceId", "userId", "values", "updatedAt")
        VALUES ($1, $2, $3, $4)
        ON CONFLICT ("workspaceId", "userId")
        DO UPDATE SET "values" = excluded."values", "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(workspace_id)
    .bind(user_id)
    .bind(&encoded)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    get_preferences(db, workspace_id, user_id).await
}
