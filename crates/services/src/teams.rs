use serde::{Deserialize, Serialize};
use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, default_team_key,
    ms_to_iso, new_id, now_ms, random_token, sha256_hex, slugify,
};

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
        WHERE m."userId" = ?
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
        WHERE wm."userId" = ?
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
        sqlx::query_as(r#"SELECT "id" FROM "Team" WHERE "slug" = ?"#)
            .bind(&slug)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if existing_slug.is_some() {
        return Err(DomainError::conflict("Team slug already in use", None));
    }

    // Resolve or create workspace
    let workspace_id = if let Some(ws_id) = input.workspace_id {
        ws_id
    } else {
        let existing_ws: Option<(String,)> = sqlx::query_as(
            r#"SELECT "workspaceId" FROM "WorkspaceMember" WHERE "userId" = ? LIMIT 1"#,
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
                VALUES (?, ?, ?, ?, ?)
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
                VALUES (?, ?, ?, 'OWNER', ?)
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
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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

    sqlx::query(
        r#"
        INSERT INTO "Team"
            ("id", "name", "slug", "key", "workspaceId", "triageEnabled", "cyclesEnabled",
             "estimateScale", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, 1, 1, 'fibonacci', ?, ?)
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
        VALUES (?, ?, ?, 'OWNER', '[]', ?, ?)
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
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(new_id())
        .bind(&team_id)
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

pub async fn update_team(db: &Database, actor: &TeamActor, patch: Value) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    if let Some(name) = patch.get("name").and_then(|v| v.as_str())
        && !name.trim().is_empty()
    {
        sqlx::query(r#"UPDATE "Team" SET "name" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(name.trim())
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(key) = patch.get("key").and_then(|v| v.as_str()) {
        let clean = key.trim().to_uppercase();
        if !clean.is_empty() && clean.len() <= 10 {
            sqlx::query(r#"UPDATE "Team" SET "key" = ?, "updatedAt" = ? WHERE "id" = ?"#)
                .bind(&clean)
                .bind(now)
                .bind(&actor.team_id)
                .execute(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }
    if let Some(triage) = patch.get("triageEnabled").and_then(|v| v.as_bool()) {
        sqlx::query(r#"UPDATE "Team" SET "triageEnabled" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(if triage { 1 } else { 0 })
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(cycles) = patch.get("cyclesEnabled").and_then(|v| v.as_bool()) {
        sqlx::query(r#"UPDATE "Team" SET "cyclesEnabled" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(if cycles { 1 } else { 0 })
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(scale) = patch.get("estimateScale").and_then(|v| v.as_str()) {
        sqlx::query(r#"UPDATE "Team" SET "estimateScale" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(scale)
            .bind(now)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    tx.commit().await?;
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
    )> = sqlx::query_as(
        r#"
        SELECT "id", "name", "slug", "key", "workspaceId", "triageEnabled",
               "cyclesEnabled", "estimateScale", "timezone", "createdAt"
        FROM "Team" WHERE "id" = ?
        "#,
    )
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, name, slug, key, ws, triage, cycles, scale, tz, created)) = row else {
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
        WHERE m."teamId" = ?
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
    assert_role(actor.role, Role::Admin)?;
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
    sqlx::query(
        r#"
        INSERT INTO "Invite"
            ("id", "teamId", "email", "role", "tokenHash", "expiresAt", "invitedById", "createdAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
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

    Ok(serde_json::json!({
        "id": id,
        "email": clean,
        "role": role.as_str(),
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
    if new_role == Role::Owner && actor.role != Role::Owner {
        return Err(DomainError::forbidden("Only owners may assign OWNER role"));
    }
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "Membership" SET "role" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
    )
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
    Ok(())
}

pub async fn set_guest_projects(
    db: &Database,
    actor: &TeamActor,
    membership_id: &str,
    project_ids: Vec<String>,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let encoded = serde_json::to_string(&project_ids).unwrap_or_else(|_| "[]".to_string());
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "Membership" SET "guestProjectIds" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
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
    Ok(())
}

pub async fn get_preferences(
    db: &Database,
    workspace_id: &str,
    user_id: &str,
) -> DomainResult<Value> {
    let ws_def: Option<(String,)> =
        sqlx::query_as(r#"SELECT "defaults" FROM "WorkspacePreference" WHERE "workspaceId" = ?"#)
            .bind(workspace_id)
            .fetch_optional(db.reader())
            .await
            .ok()
            .flatten();

    let member_ov: Option<(String,)> = sqlx::query_as(
        r#"SELECT "values" FROM "WorkspaceMemberPreference" WHERE "workspaceId" = ? AND "userId" = ?"#,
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
        VALUES (?, ?, ?, ?)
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
