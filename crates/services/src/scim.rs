//! SCIM groups are teams. A directory can grant membership, never ownership.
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

pub(crate) async fn revoke_team(tx: &mut WriteTx, user: &str, team: &str) -> DomainResult<()> {
    sqlx::query("UPDATE ApiKey SET revokedAt=?,refreshTokenHash=NULL WHERE teamId=? AND createdById=? AND revokedAt IS NULL")
        .bind(now_ms()).bind(team).bind(user).execute(tx.conn()).await.map_err(storage)?;
    sqlx::query("UPDATE ServiceAccount SET revokedAt=?,updatedAt=? WHERE createdById=? AND revokedAt IS NULL AND workspaceId=(SELECT workspaceId FROM Team WHERE id=?) AND EXISTS (SELECT 1 FROM json_each(allowedTeamIds) WHERE value=?)")
        .bind(now_ms()).bind(now_ms()).bind(user).bind(team).bind(team).execute(tx.conn()).await.map_err(storage)?;
    sqlx::query("DELETE FROM OAuthCode WHERE userId=? AND teamId=?")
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
    let owner:bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM WorkspaceMember WHERE userId=? AND workspaceId=? AND role='OWNER' UNION ALL SELECT 1 FROM Membership m JOIN Team t ON t.id=m.teamId WHERE t.workspaceId=? AND m.userId=? AND m.role='OWNER')")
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
        "DELETE FROM WorkspaceInvite WHERE workspaceId=? AND invitedById=? AND acceptedAt IS NULL",
    )
    .bind(workspace)
    .bind(user)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    sqlx::query("UPDATE ServiceAccount SET revokedAt=?,updatedAt=? WHERE workspaceId=? AND createdById=? AND revokedAt IS NULL").bind(now_ms()).bind(now_ms()).bind(workspace).bind(user).execute(tx.conn()).await.map_err(storage)?;
    let teams: Vec<String> = sqlx::query_scalar("SELECT id FROM Team WHERE workspaceId=?")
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
        "DELETE FROM Session WHERE userId=?",
        "DELETE FROM OAuthCode WHERE userId=?",
        "DELETE FROM AuthCeremony WHERE userId=?",
        "DELETE FROM SamlSeen WHERE value=? AND key GLOB 'ticket:*'",
    ] {
        sqlx::query(query)
            .bind(user)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    }
    Ok(())
}

pub async fn scim_create_group(
    db: &Database,
    workspace: &str,
    body: &Value,
) -> DomainResult<Value> {
    let name = display_name(&body["displayName"])?;
    let id = new_id();
    let slug = format!("directory-{id}");
    let key = format!("G{}", id[id.len() - 7..].to_ascii_uppercase());
    let mut tx = db.begin_write().await?;
    sqlx::query("INSERT INTO Team(id,name,slug,key,workspaceId,updatedAt) VALUES(?,?,?,?,?,?)")
        .bind(&id)
        .bind(name)
        .bind(slug)
        .bind(key)
        .bind(workspace)
        .bind(now_ms())
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    crate::teams::initialize_workflow(&mut tx, &id).await?;
    if let Some(members) = body.get("members") {
        change_members(&mut tx, workspace, &id, "add", members).await?;
    }
    tx.commit().await?;
    scim_get_group(db, workspace, &id).await
}

pub async fn scim_get_group(db: &Database, workspace: &str, team: &str) -> DomainResult<Value> {
    let name: String = sqlx::query_scalar("SELECT name FROM Team WHERE id=? AND workspaceId=?")
        .bind(team)
        .bind(workspace)
        .fetch_optional(db.reader())
        .await
        .map_err(storage)?
        .ok_or_else(|| DomainError::not_found("SCIM Group not found"))?;
    let rows:Vec<(String,String,String)>=sqlx::query_as("SELECT m.userId,u.email,m.role FROM Membership m JOIN User u ON u.id=m.userId WHERE m.teamId=? ORDER BY m.userId")
        .bind(team).fetch_all(db.reader()).await.map_err(storage)?;
    Ok(
        json!({"schemas":["urn:ietf:params:scim:schemas:core:2.0:Group"],"id":team,"displayName":name,
        "members":rows.into_iter().map(|(id,email,role)|json!({"value":id,"display":email,"role":role})).collect::<Vec<_>>()}),
    )
}

async fn remove(tx: &mut WriteTx, team: &str, user: &str) -> DomainResult<()> {
    let role: Option<String> =
        sqlx::query_scalar("SELECT role FROM Membership WHERE teamId=? AND userId=?")
            .bind(team)
            .bind(user)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage)?;
    if role.as_deref() == Some("OWNER") {
        return Err(DomainError::conflict(
            "Transfer team ownership before removing this member",
            None,
        ));
    }
    revoke_team(tx, user, team).await?;
    sqlx::query("DELETE FROM Membership WHERE teamId=? AND userId=?")
        .bind(team)
        .bind(user)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    Ok(())
}

async fn change_members(
    tx: &mut WriteTx,
    workspace: &str,
    team: &str,
    op: &str,
    value: &Value,
) -> DomainResult<()> {
    let members = value.as_array().ok_or_else(invalid)?;
    let mut seen = BTreeSet::new();
    for member in members {
        let user = member["value"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or_else(invalid)?;
        if !seen.insert(user) {
            return Err(invalid());
        }
        if op == "remove" {
            remove(tx, team, user).await?;
            continue;
        }
        let (workspace_role,current):(String,Option<String>)=sqlx::query_as(
            "SELECT w.role,m.role FROM WorkspaceMember w JOIN User u ON u.id=w.userId LEFT JOIN Membership m ON m.userId=u.id AND m.teamId=? WHERE w.workspaceId=? AND w.userId=? AND u.disabled=0")
            .bind(team).bind(workspace).bind(user).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(invalid)?;
        let default = if workspace_role == "GUEST" {
            "GUEST"
        } else {
            "MEMBER"
        };
        let role = match member.get("role") {
            Some(v) => v.as_str().ok_or_else(invalid)?.to_ascii_uppercase(),
            None => current.as_deref().unwrap_or(default).to_owned(),
        };
        if current.as_deref() == Some(role.as_str()) {
            continue;
        }
        if current.as_deref() == Some("OWNER")
            || !matches!(role.as_str(), "MEMBER" | "GUEST" | "ADMIN")
            || (workspace_role == "GUEST" && role != "GUEST")
            || (role == "ADMIN" && !matches!(workspace_role.as_str(), "ADMIN" | "OWNER"))
        {
            return Err(invalid());
        }
        if current.is_some() {
            revoke_team(tx, user, team).await?;
        }
        sqlx::query("INSERT INTO Membership(id,userId,teamId,role,guestProjectIds,updatedAt) VALUES(?,?,?,?,'[]',?) ON CONFLICT(userId,teamId) DO UPDATE SET role=excluded.role,guestProjectIds='[]',updatedAt=excluded.updatedAt")
            .bind(new_id()).bind(user).bind(team).bind(role).bind(now_ms()).execute(tx.conn()).await.map_err(storage)?;
    }
    if op == "replace" {
        let current: Vec<String> =
            sqlx::query_scalar("SELECT userId FROM Membership WHERE teamId=?")
                .bind(team)
                .fetch_all(tx.conn())
                .await
                .map_err(storage)?;
        for user in current {
            if !seen.contains(user.as_str()) {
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
            sqlx::query("UPDATE Team SET name=?, updatedAt=? WHERE id=? AND workspaceId=?")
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
            remove(tx, team, &captures[1]).await?;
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
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM Team WHERE id=? AND workspaceId=?)")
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
        // Keep the existing direct PATCH form for clients without a PatchOp wrapper.
        let fields = body
            .as_object()
            .filter(|o| !o.is_empty())
            .ok_or_else(invalid)?;
        for (path, value) in fields {
            apply(&mut tx, workspace, team, "replace", path, value).await?;
        }
    }
    tx.commit().await?;
    scim_get_group(db, workspace, team).await
}
