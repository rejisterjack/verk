//! SCIM groups are existing Verk teams. A directory can grant membership, never ownership,
//! and never creates or deletes teams directly (see docs/integrations/saml-scim.md).
use serde_json::{Value, json};
use std::collections::BTreeSet;
use verk_db::{Database, WriteTx};
use verk_domain::{DomainError, DomainResult, new_id, now_ms};

fn invalid() -> DomainError {
    DomainError::validation("Invalid SCIM group operation or member")
}
fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Directory storage unavailable".into())
}

fn display_name(value: &Value) -> DomainResult<&str> {
    value
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 160)
        .ok_or_else(invalid)
}

async fn write_scim_audit(
    tx: &mut WriteTx,
    team_id: &str,
    action: &str,
    target_id: &str,
    metadata: Value,
) -> DomainResult<()> {
    sqlx::query(
        r#"INSERT INTO "AuditLog" (id,"teamId","workspaceId","actorLabel",action,"targetType","targetId",metadata,"createdAt")
         SELECT $1,id,"workspaceId",'SCIM',$2,'SCIM_GROUP',$3,$4,$5 FROM "Team" WHERE id=$6"#,
    )
    .bind(new_id())
    .bind(action)
    .bind(target_id)
    .bind(metadata.to_string())
    .bind(now_ms())
    .bind(team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    Ok(())
}

pub(crate) async fn revoke_team(tx: &mut WriteTx, user: &str, team: &str) -> DomainResult<()> {
    sqlx::query(r#"UPDATE "ApiKey" SET "revokedAt"=$1,"refreshTokenHash"=NULL WHERE "teamId"=$2 AND "createdById"=$3 AND "revokedAt" IS NULL"#)
        .bind(now_ms()).bind(team).bind(user).execute(tx.conn()).await.map_err(storage)?;
    sqlx::query(r#"UPDATE "ServiceAccount" SET "revokedAt"=$1,"updatedAt"=$2 WHERE "createdById"=$3 AND "revokedAt" IS NULL AND "workspaceId"=(SELECT "workspaceId" FROM "Team" WHERE id=$4) AND EXISTS (SELECT 1 FROM jsonb_array_elements_text("allowedTeamIds"::jsonb) AS elements(value) WHERE value=$5)"#)
        .bind(now_ms()).bind(now_ms()).bind(user).bind(team).bind(team).execute(tx.conn()).await.map_err(storage)?;
    sqlx::query(r#"DELETE FROM "OAuthCode" WHERE "userId"=$1 AND "teamId"=$2"#)
        .bind(user)
        .bind(team)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    Ok(())
}

pub(crate) async fn revoke_workspace(
    tx: &mut WriteTx,
    user: &str,
    workspace: &str,
) -> DomainResult<()> {
    let owner: bool = sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "WorkspaceMember" WHERE "userId"=$1 AND "workspaceId"=$2 AND role='OWNER' UNION ALL SELECT 1 FROM "Membership" m JOIN "Team" t ON t.id=m."teamId" WHERE t."workspaceId"=$3 AND m."userId"=$4 AND m.role='OWNER')"#)
        .bind(user).bind(workspace).bind(workspace).bind(user).fetch_one(tx.conn()).await.map_err(storage)?;
    if owner {
        return Err(DomainError::conflict(
            "Transfer ownership before deprovisioning",
            None,
        ));
    }
    revoke_workspace_credentials(tx, user, workspace).await
}

pub(crate) async fn revoke_workspace_credentials(
    tx: &mut WriteTx,
    user: &str,
    workspace: &str,
) -> DomainResult<()> {
    sqlx::query(
        r#"DELETE FROM "WorkspaceInvite" WHERE "workspaceId"=$1 AND "invitedById"=$2 AND "acceptedAt" IS NULL"#,
    )
    .bind(workspace)
    .bind(user)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    sqlx::query(r#"UPDATE "ServiceAccount" SET "revokedAt"=$1,"updatedAt"=$2 WHERE "workspaceId"=$3 AND "createdById"=$4 AND "revokedAt" IS NULL"#).bind(now_ms()).bind(now_ms()).bind(workspace).bind(user).execute(tx.conn()).await.map_err(storage)?;
    let teams: Vec<String> = sqlx::query_scalar(r#"SELECT id FROM "Team" WHERE "workspaceId"=$1"#)
        .bind(workspace)
        .fetch_all(tx.conn())
        .await
        .map_err(storage)?;
    for team in teams {
        revoke_team(tx, user, &team).await?;
    }
    Ok(())
}

pub(crate) async fn revoke_account(tx: &mut WriteTx, user: &str) -> DomainResult<()> {
    for query in [
        r#"DELETE FROM "Session" WHERE "userId"=$1"#,
        r#"DELETE FROM "OAuthCode" WHERE "userId"=$1"#,
        r#"DELETE FROM "AuthCeremony" WHERE "userId"=$1"#,
        r#"DELETE FROM "SamlSeen" WHERE value=$1 AND key LIKE 'ticket:%'"#,
    ] {
        sqlx::query(query)
            .bind(user)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    }
    Ok(())
}

/// Resolves the default role mapped from `Team.scimGroupRoles` for a group display name.
/// Only `MEMBER` or `ADMIN` are honored; `OWNER` is never assigned through SCIM.
async fn mapped_scim_group_role(tx: &mut WriteTx, team: &str) -> DomainResult<Option<String>> {
    let row: Option<(String, Option<String>)> =
        sqlx::query_as(r#"SELECT "name", "scimGroupRoles" FROM "Team" WHERE "id" = $1"#)
            .bind(team)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage)?;
    let Some((team_name, Some(raw_roles))) = row else {
        return Ok(None);
    };
    let Ok(map) = serde_json::from_str::<Value>(&raw_roles) else {
        return Ok(None);
    };
    let role = map
        .as_object()
        .and_then(|obj| {
            obj.iter()
                .find(|(k, _)| k.eq_ignore_ascii_case(&team_name))
                .and_then(|(_, v)| v.as_str())
        })
        .map(|r| r.trim().to_ascii_uppercase())
        .filter(|r| matches!(r.as_str(), "MEMBER" | "ADMIN"));
    Ok(role)
}

/// `POST /api/scim/Groups` — links to an existing team in the workspace by `externalId`
/// (team id, slug, or key) or case-insensitive `displayName`, then applies any supplied `members`.
/// Never creates an ownerless team (docs/integrations/saml-scim.md).
pub async fn scim_create_group(
    db: &Database,
    workspace: &str,
    body: &Value,
) -> DomainResult<Value> {
    let name = display_name(&body["displayName"])?;
    let external_id = body
        .get("externalId")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut tx = db.begin_write().await?;
    // Never fall through to an unrelated display-name match for an explicit team ID.
    let selector = external_id.unwrap_or(name);
    let candidates: Vec<String> = sqlx::query_scalar(
        r#"SELECT id FROM "Team" WHERE "workspaceId"=$1 AND
          (($2 AND (id=$3 OR lower(key)=lower($4))) OR lower(slug)=lower($5) OR
           (NOT $6 AND lower(name)=lower($7))) LIMIT 2"#,
    )
    .bind(workspace)
    .bind(external_id.is_some())
    .bind(selector)
    .bind(selector)
    .bind(selector)
    .bind(external_id.is_some())
    .bind(selector)
    .fetch_all(tx.conn())
    .await
    .map_err(storage)?;
    let team_id = match candidates.as_slice() {
        [] => {
            return Err(DomainError::not_found(
                "No existing team matches SCIM Group",
            ));
        }
        [id] => id.clone(),
        _ => {
            return Err(DomainError::conflict(
                "Ambiguous SCIM group. Use the team ID.",
                None,
            ));
        }
    };

    if let Some(members) = body.get("members") {
        change_members(&mut tx, workspace, &team_id, "add", members).await?;
    }
    write_scim_audit(
        &mut tx,
        &team_id,
        "scim.group.linked",
        &team_id,
        json!({ "displayName": name, "externalId": external_id }),
    )
    .await?;
    tx.commit().await?;
    scim_get_group(db, workspace, &team_id).await
}

pub async fn scim_get_group(db: &Database, workspace: &str, team: &str) -> DomainResult<Value> {
    let name: String =
        sqlx::query_scalar(r#"SELECT name FROM "Team" WHERE id=$1 AND "workspaceId"=$2"#)
            .bind(team)
            .bind(workspace)
            .fetch_optional(db.reader())
            .await
            .map_err(storage)?
            .ok_or_else(|| DomainError::not_found("SCIM Group not found"))?;
    let rows: Vec<(String, String, String)> = sqlx::query_as(r#"SELECT m."userId",u.email,m.role FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$1 ORDER BY m."userId""#)
        .bind(team).fetch_all(db.reader()).await.map_err(storage)?;
    Ok(
        json!({"schemas":["urn:ietf:params:scim:schemas:core:2.0:Group"],"id":team,"displayName":name,
        "members":rows.into_iter().map(|(id,email,role)|json!({"value":id,"display":email,"role":role})).collect::<Vec<_>>()}),
    )
}

async fn remove(tx: &mut WriteTx, team: &str, user: &str) -> DomainResult<()> {
    let role: Option<String> =
        sqlx::query_scalar(r#"SELECT role FROM "Membership" WHERE "teamId"=$1 AND "userId"=$2"#)
            .bind(team)
            .bind(user)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage)?;
    if role.as_deref() == Some("OWNER") {
        // Per docs/integrations/saml-scim.md: owners are never removed or demoted by SCIM.
        return Ok(());
    }
    revoke_team(tx, user, team).await?;
    sqlx::query(r#"DELETE FROM "Membership" WHERE "teamId"=$1 AND "userId"=$2"#)
        .bind(team)
        .bind(user)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    Ok(())
}

async fn resolve_member_user_id(
    tx: &mut WriteTx,
    workspace: &str,
    raw_value: &str,
) -> DomainResult<Option<(String, String)>> {
    let row: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT u."id", w."role"
        FROM "WorkspaceMember" w
        JOIN "User" u ON u."id" = w."userId"
        WHERE w."workspaceId" = $1
          AND u."disabled" = 0
          AND (u."id" = $2 OR lower(u."email") = lower($3))
        LIMIT 1
        "#,
    )
    .bind(workspace)
    .bind(raw_value)
    .bind(raw_value)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;
    Ok(row)
}

async fn change_members(
    tx: &mut WriteTx,
    workspace: &str,
    team: &str,
    op: &str,
    value: &Value,
) -> DomainResult<()> {
    let members = value.as_array().ok_or_else(invalid)?;
    let group_mapped_role = mapped_scim_group_role(tx, team).await?;
    let mut seen = BTreeSet::new();
    for member in members {
        let raw_val = member["value"]
            .as_str()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .ok_or_else(invalid)?;
        if member.get("role").is_some_and(|role| {
            !matches!(
                role.as_str().unwrap_or("").to_ascii_uppercase().as_str(),
                "GUEST" | "MEMBER" | "ADMIN"
            )
        }) {
            return Err(invalid());
        }
        if op == "remove" {
            let user_id = resolve_member_user_id(tx, workspace, raw_val)
                .await?
                .map(|(uid, _)| uid)
                .unwrap_or_else(|| raw_val.to_string());
            remove(tx, team, &user_id).await?;
            continue;
        }
        let Some((user, workspace_role)) = resolve_member_user_id(tx, workspace, raw_val).await?
        else {
            // Per docs/integrations/saml-scim.md: unknown users are skipped, not created.
            continue;
        };
        if !seen.insert(user.clone()) {
            continue;
        }
        let current: Option<String> = sqlx::query_scalar(
            r#"SELECT role FROM "Membership" WHERE "userId"=$1 AND "teamId"=$2"#,
        )
        .bind(&user)
        .bind(team)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage)?;
        if current.as_deref() == Some("OWNER") {
            // Owners are never demoted by SCIM.
            continue;
        }
        let default_role = if workspace_role == "GUEST" {
            "GUEST"
        } else if let Some(mapped) = group_mapped_role.as_deref() {
            if mapped == "ADMIN" && matches!(workspace_role.as_str(), "ADMIN" | "OWNER") {
                "ADMIN"
            } else {
                "MEMBER"
            }
        } else {
            "MEMBER"
        };
        let role = match member.get("role") {
            Some(v) => v.as_str().ok_or_else(invalid)?.to_ascii_uppercase(),
            None => current.as_deref().unwrap_or(default_role).to_owned(),
        };
        if current.as_deref() == Some(role.as_str()) {
            continue;
        }
        if !matches!(role.as_str(), "MEMBER" | "GUEST" | "ADMIN")
            || (workspace_role == "GUEST" && role != "GUEST")
            || (role == "ADMIN" && !matches!(workspace_role.as_str(), "ADMIN" | "OWNER"))
        {
            return Err(invalid());
        }
        if current.is_some() {
            revoke_team(tx, &user, team).await?;
        }
        if current.is_none() {
            let email: String =
                sqlx::query_scalar(r#"SELECT email FROM "User" WHERE id=$1 AND disabled=0"#)
                    .bind(&user)
                    .fetch_optional(tx.conn())
                    .await
                    .map_err(storage)?
                    .ok_or_else(invalid)?;
            crate::team_access::admission(tx.conn(), team, &email).await?;
        }
        sqlx::query(r#"INSERT INTO "Membership"(id,"userId","teamId",role,"guestProjectIds","updatedAt") VALUES($1,$2,$3,$4,'[]',$5) ON CONFLICT("userId","teamId") DO UPDATE SET role=excluded.role,"guestProjectIds"='[]',"updatedAt"=excluded."updatedAt""#)
            .bind(new_id()).bind(&user).bind(team).bind(role).bind(now_ms()).execute(tx.conn()).await.map_err(storage)?;
    }
    if op == "replace" {
        let current: Vec<String> =
            sqlx::query_scalar(r#"SELECT "userId" FROM "Membership" WHERE "teamId"=$1"#)
                .bind(team)
                .fetch_all(tx.conn())
                .await
                .map_err(storage)?;
        for user in current {
            if !seen.contains(&user) {
                remove(tx, team, &user).await?;
            }
        }
    }
    Ok(())
}

async fn apply(
    tx: &mut WriteTx,
    workspace: &str,
    team: &str,
    op: &str,
    path: &str,
    value: &Value,
) -> DomainResult<()> {
    match path.to_ascii_lowercase().as_str() {
        "displayname" if op != "remove" => {
            sqlx::query(
                r#"UPDATE "Team" SET name=$1, "updatedAt"=$2 WHERE id=$3 AND "workspaceId"=$4"#,
            )
            .bind(display_name(value)?)
            .bind(now_ms())
            .bind(team)
            .bind(workspace)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
        }
        "members" if op == "remove" && value.is_null() => {
            change_members(tx, workspace, team, "replace", &json!([])).await?
        }
        "members" => change_members(tx, workspace, team, op, value).await?,
        _ if op == "remove" => {
            let filter = regex::Regex::new(r#"(?i)^members\[\s*value\s+eq\s+"([^"]+)"\s*\]$"#)
                .map_err(|_| invalid())?;
            let captures = filter.captures(path).ok_or_else(invalid)?;
            change_members(
                tx,
                workspace,
                team,
                "remove",
                &json!([{"value":&captures[1]}]),
            )
            .await?;
        }
        _ => return Err(invalid()),
    }
    Ok(())
}

pub async fn scim_update_group(
    db: &Database,
    workspace: &str,
    team: &str,
    body: &Value,
    put: bool,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let exists: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE id=$1 AND "workspaceId"=$2)"#,
    )
    .bind(team)
    .bind(workspace)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    if !exists {
        return Err(DomainError::not_found("SCIM Group not found"));
    }
    if put {
        apply(
            &mut tx,
            workspace,
            team,
            "replace",
            "displayName",
            &body["displayName"],
        )
        .await?;
        change_members(
            &mut tx,
            workspace,
            team,
            "replace",
            body.get("members").unwrap_or(&json!([])),
        )
        .await?;
    } else if let Some(ops) = body.get("Operations").or_else(|| body.get("operations")) {
        for operation in ops
            .as_array()
            .filter(|a| !a.is_empty())
            .ok_or_else(invalid)?
        {
            let op = operation["op"]
                .as_str()
                .ok_or_else(invalid)?
                .to_ascii_lowercase();
            if !matches!(op.as_str(), "add" | "remove" | "replace") {
                return Err(invalid());
            }
            if let Some(path) = operation.get("path") {
                let path = path.as_str().ok_or_else(invalid)?;
                if operation.get("value").is_some_and(Value::is_null) {
                    return Err(invalid());
                }
                apply(&mut tx, workspace, team, &op, path, &operation["value"]).await?;
            } else {
                if op == "remove" {
                    return Err(invalid());
                }
                for (path, value) in operation["value"]
                    .as_object()
                    .filter(|o| !o.is_empty())
                    .ok_or_else(invalid)?
                {
                    apply(&mut tx, workspace, team, &op, path, value).await?;
                }
            }
        }
    } else {
        let fields = body
            .as_object()
            .filter(|o| !o.is_empty())
            .ok_or_else(invalid)?;
        for (path, value) in fields {
            apply(&mut tx, workspace, team, "replace", path, value).await?;
        }
    }
    write_scim_audit(
        &mut tx,
        team,
        if put {
            "scim.group.replaced"
        } else {
            "scim.group.patched"
        },
        team,
        json!({ "workspaceId": workspace }),
    )
    .await?;
    tx.commit().await?;
    scim_get_group(db, workspace, team).await
}

/// `DELETE /api/scim/Groups/{id}` — empties all non-owner memberships from the team
/// and revokes their team-scoped credentials without deleting the Team itself.
pub async fn scim_delete_group(db: &Database, workspace: &str, group_id: &str) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let exists: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE id=$1 AND "workspaceId"=$2)"#,
    )
    .bind(group_id)
    .bind(workspace)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    if !exists {
        return Err(DomainError::not_found("SCIM Group not found"));
    }
    let non_owners: Vec<String> = sqlx::query_scalar(
        r#"SELECT "userId" FROM "Membership" WHERE "teamId" = $1 AND "role" <> 'OWNER'"#,
    )
    .bind(group_id)
    .fetch_all(tx.conn())
    .await
    .map_err(storage)?;
    let removed_count = non_owners.len();
    for uid in non_owners {
        remove(&mut tx, group_id, &uid).await?;
    }
    write_scim_audit(
        &mut tx,
        group_id,
        "scim.group.emptied",
        group_id,
        json!({ "removedNonOwners": removed_count }),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}
