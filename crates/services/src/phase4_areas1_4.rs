use serde_json::{Value, json};
use std::collections::HashSet;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, default_team_key,
    ms_to_iso, new_id, now_ms, random_token, sha256_hex,
};

use crate::auth::resolve_workspace_role;
use crate::issues::{CreateIssueInput, create_issue_tx, get_issue};

use crate::reporting::record_audit;

// ============================================================================
// AREA 1: Complete Teams, Invites, Leave, Delete & Workspace Members/Invites
// ============================================================================

pub async fn accept_team_invite(
    db: &Database,
    principal: &Principal,
    raw_token: &str,
) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let now = now_ms();
    let principal_email = principal.email.trim().to_lowercase();
    db.with_write_tx(|conn| {
        let hash = hash.clone();
        let uid = principal.user_id.clone();
        let principal_email = principal_email.clone();
        Box::pin(async move {
            let row: Option<(String, String, String, String, i64, Option<i64>)> = sqlx::query_as(
                r#"SELECT "id","teamId","email","role","expiresAt","acceptedAt" FROM "Invite" WHERE "tokenHash" = $1"#,
            )
            .bind(&hash)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            let Some((inv_id, team_id, email, role, expires, accepted)) = row else {
                return Err(DomainError::not_found("Invite not found"));
            };
            if accepted.is_some() || expires <= now {
                return Err(DomainError::forbidden("Invite expired or already accepted"));
            }
            if !email.eq_ignore_ascii_case(&principal_email) {
                return Err(DomainError::forbidden(
                    "Invite belongs to a different email address",
                ));
            }

            crate::team_access::admission(conn,&team_id,&principal_email).await?;
            let inviter:Option<String>=sqlx::query_scalar(r#"SELECT "invitedById" FROM "Invite" WHERE id=$1 AND "teamId"=$2"#).bind(&inv_id).bind(&team_id).fetch_one(&mut *conn).await.map_err(|e|DomainError::Internal(e.to_string()))?;
            crate::team_access::authorize_inviter(conn,&team_id,inviter.as_deref().unwrap_or_default(),&role).await?;
            let ws_id: Option<String> =
                sqlx::query_scalar(r#"SELECT "workspaceId" FROM "Team" WHERE "id" = $1"#)
                    .bind(&team_id)
                    .fetch_optional(&mut *conn)
                    .await
                    .ok()
                    .flatten();

            let existing: Option<(String,)> = sqlx::query_as(
                r#"SELECT "id" FROM "Membership" WHERE "teamId" = $1 AND "userId" = $2"#,
            )
            .bind(&team_id)
            .bind(&uid)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            if existing.is_none() {
                sqlx::query(
                    r#"
                    INSERT INTO "Membership" ("id","userId","teamId","role","guestProjectIds","createdAt","updatedAt")
                    VALUES ($1, $2, $3, $4, '[]', $5, $6)
                    "#,
                )
                .bind(new_id())
                .bind(&uid)
                .bind(&team_id)
                .bind(&role)
                .bind(now)
                .bind(now)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }

            if let Some(ws) = ws_id {
                let ws_exists: Option<(String,)> = sqlx::query_as(
                    r#"SELECT "id" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
                )
                .bind(&ws)
                .bind(&uid)
                .fetch_optional(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                if ws_exists.is_none() {
                    let membership_id = new_id();
                    crate::entitlements::account(&mut *conn,&ws,crate::entitlements::Resource::Member,&membership_id).await?;
                    sqlx::query(
                        r#"INSERT INTO "WorkspaceMember" ("id","workspaceId","userId","role","createdAt") VALUES ($1,$2,$3,'MEMBER',$4)"#,
                    )
                    .bind(&membership_id)
                    .bind(&ws)
                    .bind(&uid)
                    .bind(now)
                    .execute(&mut *conn)
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
                }
            }

            let accepted = sqlx::query(
                r#"UPDATE "Invite" SET "acceptedAt" = $1 WHERE "id" = $2 AND "acceptedAt" IS NULL"#,
            )
                .bind(now)
                .bind(&inv_id)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            if accepted.rows_affected() != 1 {
                return Err(DomainError::forbidden("Invite already accepted"));
            }

            Ok(json!({ "ok": true, "teamId": team_id, "role": role }))
        })
    })
    .await
}

pub async fn revoke_team_invite(
    db: &Database,
    actor: &TeamActor,
    invite_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let actor_role = actor.role;
    db.with_write_tx(|conn| {
        let iid = invite_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let role: Option<String> = sqlx::query_scalar(
                r#"SELECT "role" FROM "Invite" WHERE "id" = $1 AND "teamId" = $2"#,
            )
            .bind(&iid)
            .bind(&tid)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            let Some(role) = role else {
                return Err(DomainError::not_found("Invite not found"));
            };
            if role == Role::Owner.as_str() && actor_role != Role::Owner {
                return Err(DomainError::forbidden(
                    "Only owners may revoke an OWNER invite",
                ));
            }
            let res = sqlx::query(r#"DELETE FROM "Invite" WHERE "id" = $1 AND "teamId" = $2"#)
                .bind(&iid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Invite not found"));
            }
            Ok(())
        })
    })
    .await?;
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
        "invite.revoked",
        "invite",
        Some(invite_id),
        "Revoked a team invite",
    )
    .await;
    Ok(())
}

/// Leaves a team; refuses if the caller is the team's sole remaining OWNER.
pub async fn leave_team(db: &Database, actor: &TeamActor) -> DomainResult<()> {
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        let uid = actor.principal.user_id.clone();
        let is_owner = actor.role == Role::Owner;
        Box::pin(async move {
            if is_owner {
                let owners: (i64,) = sqlx::query_as(
                    r#"SELECT count(*) FROM "Membership" WHERE "teamId" = $1 AND "role" = 'OWNER'"#,
                )
                .bind(&tid)
                .fetch_one(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                if owners.0 <= 1 {
                    return Err(DomainError::validation(
                        "Cannot leave team as the sole remaining OWNER",
                    ));
                }
            }
            let res =
                sqlx::query(r#"DELETE FROM "Membership" WHERE "teamId" = $1 AND "userId" = $2"#)
                    .bind(&tid)
                    .bind(&uid)
                    .execute(&mut *conn)
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Membership not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn delete_team(db: &Database, actor: &TeamActor, confirm_slug: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Owner)?;
    if confirm_slug.trim() != actor.team_slug {
        return Err(DomainError::validation(format!(
            "Confirmation must match team slug '{}'",
            actor.team_slug
        )));
    }
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(r#"DELETE FROM "Team" WHERE "id" = $1"#)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Team not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn list_workspace_members(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    let (ws_id, caller_role) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Guest).await?;
    let rows: Vec<(String, String, String, Option<String>, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT wm."id", u."id", u."email", u."name", wm."role", wm."createdAt",wm.revision
        FROM "WorkspaceMember" wm
        JOIN "User" u ON u."id" = wm."userId"
        WHERE wm."workspaceId" = $1
        ORDER BY wm."createdAt" ASC
        "#,
    )
    .bind(&ws_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, uid, email, name, role, created, revision)| {
            let visible_email = if caller_role.satisfies(Role::Admin) || uid == principal.user_id {
                Some(email)
            } else {
                None
            };
            json!({
                "id": id, "revision": revision, "userId": uid, "email": visible_email, "name": name,
                "role": role, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn get_workspace(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Value> {
    let (ws_id, workspace_role) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Guest).await?;
    let workspace: Option<(String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "name", "slug", "createdAt" FROM "Workspace" WHERE "id" = $1"#,
    )
    .bind(&ws_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((id, name, slug, created_at)) = workspace else {
        return Err(DomainError::not_found("Workspace not found"));
    };

    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        i64,
        i64,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT t."id", t."name", t."slug", t."key", t."isPrivate", t."createdAt", m."role"
        FROM "Team" t
        LEFT JOIN "Membership" m ON m."teamId" = t."id" AND m."userId" = $1
        WHERE t."workspaceId" = $2
        ORDER BY t."createdAt" ASC
        "#,
    )
    .bind(&principal.user_id)
    .bind(&ws_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let can_manage = workspace_role.satisfies(Role::Admin);
    let teams = rows
        .into_iter()
        .filter(|(_, _, _, _, is_private, _, membership_role)| {
            can_manage || *is_private == 0 || membership_role.is_some()
        })
        .map(
            |(id, name, slug, key, is_private, created_at, membership_role)| {
                let key = key.unwrap_or_else(|| default_team_key(&name));
                json!({
                    "id": id,
                    "name": name,
                    "slug": slug,
                    "key": key,
                    "isPrivate": is_private != 0,
                    "role": membership_role,
                    "createdAt": ms_to_iso(created_at),
                })
            },
        )
        .collect::<Vec<_>>();

    Ok(json!({
        "id": id,
        "name": name,
        "slug": slug,
        "role": workspace_role.as_str(),
        "createdAt": ms_to_iso(created_at),
        "teams": teams,
    }))
}

pub async fn list_workspace_invites(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    let (ws_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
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
        FROM "WorkspaceInvite" i
        JOIN "User" u ON u."id" = i."invitedById"
        WHERE i."workspaceId" = $1
        ORDER BY i."createdAt" DESC
        "#,
    )
    .bind(&ws_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .map(
            |(id, email, role, expires, accepted, created, inviter_email, inviter_name)| {
                json!({
                    "id": id,
                    "email": email,
                    "role": role,
                    "expiresAt": ms_to_iso(expires),
                    "acceptedAt": accepted.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                    "invitedBy": { "email": inviter_email, "name": inviter_name },
                })
            },
        )
        .collect())
}

pub async fn invite_workspace_member(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    email: &str,
    role: Role,
) -> DomainResult<Value> {
    let (ws_id, caller_role) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    if role == Role::Owner && caller_role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may invite another workspace owner",
        ));
    }
    let email = email.trim().to_lowercase();
    if !email.contains('@') {
        return Err(DomainError::validation("Valid email address is required"));
    }
    let id = new_id();
    let token = random_token(24);
    let token_hash = sha256_hex(&token);
    let now = now_ms();
    let expires_at = now + 7 * 86_400_000;
    let mut tx = db.begin_write().await?;
    let existing_member: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT wm."id" FROM "WorkspaceMember" wm
        JOIN "User" u ON u."id" = wm."userId"
        WHERE wm."workspaceId" = $1 AND lower(u."email") = $2
        "#,
    )
    .bind(&ws_id)
    .bind(&email)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if existing_member.is_some() {
        return Err(DomainError::conflict(
            "This email already belongs to a workspace member",
            None,
        ));
    }
    let pending: Option<(String,)> = sqlx::query_as(
        r#"
        SELECT "id" FROM "WorkspaceInvite"
        WHERE "workspaceId" = $1 AND lower("email") = $2 AND "acceptedAt" IS NULL AND "expiresAt" > $3
        LIMIT 1
        "#,
    )
    .bind(&ws_id)
    .bind(&email)
    .bind(now)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if pending.is_some() {
        return Err(DomainError::conflict(
            "A pending workspace invite already exists for this email",
            None,
        ));
    }
    sqlx::query(
        r#"
        INSERT INTO "WorkspaceInvite"
            ("id", "workspaceId", "email", "role", "tokenHash", "expiresAt", "invitedById", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&ws_id)
    .bind(&email)
    .bind(role.as_str())
    .bind(&token_hash)
    .bind(expires_at)
    .bind(&principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "email": email,
        "role": role.as_str(),
        "token": token,
        "expiresAt": ms_to_iso(expires_at),
    }))
}

pub async fn resend_workspace_invite(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    invite_id: &str,
) -> DomainResult<Value> {
    let (ws_id, caller_role) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let token = random_token(24);
    let token_hash = sha256_hex(&token);
    let now = now_ms();
    let expires_at = now + 7 * 86_400_000;
    let mut tx = db.begin_write().await?;
    let invite: Option<(String, String, Option<i64>)> = sqlx::query_as(
        r#"SELECT "email", "role", "acceptedAt" FROM "WorkspaceInvite" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(invite_id)
    .bind(&ws_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((email, role, accepted_at)) = invite else {
        return Err(DomainError::not_found("Workspace invite not found"));
    };
    if accepted_at.is_some() {
        return Err(DomainError::validation("Accepted invites cannot be resent"));
    }
    if role == Role::Owner.as_str() && caller_role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may resend an OWNER workspace invite",
        ));
    }
    let result = sqlx::query(
        r#"
        UPDATE "WorkspaceInvite"
        SET "tokenHash" = $1, "expiresAt" = $2, "invitedById" = $3, "createdAt" = $4
        WHERE "id" = $5 AND "workspaceId" = $6 AND "acceptedAt" IS NULL
        "#,
    )
    .bind(&token_hash)
    .bind(expires_at)
    .bind(&principal.user_id)
    .bind(now)
    .bind(invite_id)
    .bind(&ws_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Workspace invite not found"));
    }
    tx.commit().await?;
    Ok(json!({
        "id": invite_id,
        "email": email,
        "role": role,
        "token": token,
        "expiresAt": ms_to_iso(expires_at),
    }))
}

pub async fn revoke_workspace_invite(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    invite_id: &str,
) -> DomainResult<()> {
    let (ws_id, caller_role) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let invite_role: Option<String> = sqlx::query_scalar(
        r#"SELECT "role" FROM "WorkspaceInvite" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(invite_id)
    .bind(&ws_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some(invite_role) = invite_role else {
        return Err(DomainError::not_found("Workspace invite not found"));
    };
    if invite_role == Role::Owner.as_str() && caller_role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may revoke an OWNER workspace invite",
        ));
    }
    let result =
        sqlx::query(r#"DELETE FROM "WorkspaceInvite" WHERE "id" = $1 AND "workspaceId" = $2"#)
            .bind(invite_id)
            .bind(&ws_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Workspace invite not found"));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn accept_workspace_invite(
    db: &Database,
    principal: &Principal,
    raw_token: &str,
) -> DomainResult<Value> {
    let token_hash = sha256_hex(raw_token);
    let now = now_ms();
    let principal_email = principal.email.trim().to_lowercase();
    db.with_write_tx(|conn| {
        let token_hash = token_hash.clone();
        let user_id = principal.user_id.clone();
        let principal_email = principal_email.clone();
        Box::pin(async move {
            let invite: Option<(String, String, String, String, i64, Option<i64>)> =
                sqlx::query_as(
                    r#"
                    SELECT "id", "workspaceId", "email", "role", "expiresAt", "acceptedAt"
                    FROM "WorkspaceInvite" WHERE "tokenHash" = $1
                    "#,
                )
                .bind(&token_hash)
                .fetch_optional(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            let Some((invite_id, workspace_id, email, role, expires_at, accepted_at)) = invite
            else {
                return Err(DomainError::not_found("Workspace invite not found"));
            };
            if accepted_at.is_some() || expires_at <= now {
                return Err(DomainError::forbidden(
                    "Workspace invite expired or already accepted",
                ));
            }
            if !email.eq_ignore_ascii_case(&principal_email) {
                return Err(DomainError::forbidden(
                    "Workspace invite belongs to a different email address",
                ));
            }
            let existing: Option<(String,)> = sqlx::query_as(
                r#"SELECT "id" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
            )
            .bind(&workspace_id)
            .bind(&user_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if existing.is_some() {
                return Err(DomainError::conflict(
                    "Already a member of this workspace",
                    None,
                ));
            }
            let membership_id = new_id();
            crate::entitlements::account(&mut *conn,&workspace_id,crate::entitlements::Resource::Member,&membership_id).await?;
            sqlx::query(
                r#"
                INSERT INTO "WorkspaceMember" ("id", "workspaceId", "userId", "role", "createdAt")
                VALUES ($1, $2, $3, $4, $5)
                "#,
            )
            .bind(&membership_id)
            .bind(&workspace_id)
            .bind(&user_id)
            .bind(&role)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            let result = sqlx::query(
                r#"UPDATE "WorkspaceInvite" SET "acceptedAt" = $1 WHERE "id" = $2 AND "acceptedAt" IS NULL"#,
            )
            .bind(now)
            .bind(&invite_id)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if result.rows_affected() != 1 {
                return Err(DomainError::forbidden("Workspace invite already accepted"));
            }
            Ok(json!({ "ok": true, "workspaceId": workspace_id, "role": role }))
        })
    })
    .await
}

// Check both participants under the same writer lock as the mutation.
async fn check_membership_write(
    tx: &mut verk_db::WriteTx,
    principal: &Principal,
    workspace: &str,
    membership: &str,
    expected: Option<i64>,
) -> DomainResult<Role> {
    let caller: Option<String> = sqlx::query_scalar(
        r#"SELECT role FROM "WorkspaceMember" WHERE "userId"=$1 AND "workspaceId"=$2"#,
    )
    .bind(&principal.user_id)
    .bind(workspace)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let role = caller
        .ok_or_else(|| DomainError::forbidden("Workspace membership required"))?
        .parse::<Role>()?;
    assert_role(role, Role::Admin)?;
    let current:i64=sqlx::query_scalar(r#"SELECT m.revision FROM "WorkspaceMember" m JOIN "User" u ON u.id=m."userId" WHERE m.id=$1 AND m."workspaceId"=$2"#)
        .bind(membership).bind(workspace).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?.ok_or_else(||DomainError::not_found("Workspace membership not found"))?;
    if expected.is_some_and(|v| v != current) {
        return Err(DomainError::conflict(
            "Workspace membership changed",
            Some(current),
        ));
    }
    Ok(role)
}

pub async fn update_workspace_member_role(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    membership_id: &str,
    expected: Option<i64>,
    new_role: Role,
    transfer: bool,
) -> DomainResult<()> {
    let (ws_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let caller_role =
        check_membership_write(&mut tx, principal, &ws_id, membership_id, expected).await?;
    let current_role: Option<String> = sqlx::query_scalar(
        r#"SELECT "role" FROM "WorkspaceMember" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(membership_id)
    .bind(&ws_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let current_role = current_role
        .ok_or_else(|| DomainError::not_found("Workspace membership not found"))?
        .parse::<Role>()?;
    if current_role == new_role {
        return Err(DomainError::validation(
            "Workspace member already has this role",
        ));
    }
    if (current_role == Role::Owner || new_role == Role::Owner) && caller_role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may change OWNER workspace memberships",
        ));
    }
    if current_role == Role::Owner && new_role != Role::Owner {
        let owner_count: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "role" = 'OWNER'"#,
        )
        .bind(&ws_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if owner_count <= 1 {
            return Err(DomainError::validation(
                "Cannot demote the sole remaining workspace OWNER",
            ));
        }
    }
    if new_role == Role::Owner {
        let disabled: bool = sqlx::query_scalar(
            r#"SELECT disabled <> 0 FROM "User" WHERE id=(SELECT "userId" FROM "WorkspaceMember" WHERE id=$1)"#,
        )
        .bind(membership_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if disabled {
            return Err(DomainError::validation("Choose an active member"));
        }
    }
    if transfer {
        if caller_role != Role::Owner || new_role != Role::Owner || expected.is_none() {
            return Err(DomainError::forbidden(
                "Ownership transfer requires a current owner and target revision",
            ));
        }
        let changed=sqlx::query(r#"UPDATE "WorkspaceMember" SET role='ADMIN' WHERE "workspaceId"=$1 AND "userId"=$2 AND role='OWNER'"#)
            .bind(&ws_id).bind(&principal.user_id).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        if changed.rows_affected() != 1 {
            return Err(DomainError::conflict("Ownership changed", None));
        }
        crate::scim::revoke_workspace_credentials(&mut tx, &principal.user_id, &ws_id).await?;
    }
    if new_role < current_role {
        let target: String =
            sqlx::query_scalar(r#"SELECT "userId" FROM "WorkspaceMember" WHERE id=$1"#)
                .bind(membership_id)
                .fetch_one(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        crate::scim::revoke_workspace_credentials(&mut tx, &target, &ws_id).await?;
    }
    let result = sqlx::query(
        r#"UPDATE "WorkspaceMember" SET "role" = $1 WHERE "id" = $2 AND "workspaceId" = $3"#,
    )
    .bind(new_role.as_str())
    .bind(membership_id)
    .bind(&ws_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Workspace membership not found"));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn remove_workspace_member(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    membership_id: &str,
    expected: Option<i64>,
) -> DomainResult<()> {
    let (ws_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Admin).await?;
    let mut tx = db.begin_write().await?;
    let caller_role =
        check_membership_write(&mut tx, principal, &ws_id, membership_id, expected).await?;
    let target: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "userId", "role" FROM "WorkspaceMember" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(membership_id)
    .bind(&ws_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((user_id, role)) = target else {
        return Err(DomainError::not_found("Workspace membership not found"));
    };
    let role = role.parse::<Role>()?;
    if role == Role::Owner && caller_role != Role::Owner {
        return Err(DomainError::forbidden(
            "Only owners may remove an OWNER workspace membership",
        ));
    }
    if role == Role::Owner {
        let owner_count: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "role" = 'OWNER'"#,
        )
        .bind(&ws_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if owner_count <= 1 {
            return Err(DomainError::validation(
                "Cannot remove the sole remaining workspace OWNER",
            ));
        }
    }
    let orphan:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "Team" t ON t.id=m."teamId" WHERE t."workspaceId"=$1 AND m."userId"=$2 AND m.role='OWNER' AND NOT EXISTS(SELECT 1 FROM "Membership" other WHERE other."teamId"=t.id AND other."userId"<>m."userId" AND other.role='OWNER'))"#)
        .bind(&ws_id).bind(&user_id).fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if orphan {
        return Err(DomainError::conflict(
            "Transfer team ownership before removing this member",
            None,
        ));
    }
    crate::scim::revoke_workspace_credentials(&mut tx, &user_id, &ws_id).await?;
    sqlx::query(
        r#"
        DELETE FROM "Membership"
        WHERE "userId" = $1 AND "teamId" IN (
            SELECT "id" FROM "Team" WHERE "workspaceId" = $2
        )
        "#,
    )
    .bind(&user_id)
    .bind(&ws_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let result =
        sqlx::query(r#"DELETE FROM "WorkspaceMember" WHERE "id" = $1 AND "workspaceId" = $2"#)
            .bind(membership_id)
            .bind(&ws_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if result.rows_affected() != 1 {
        return Err(DomainError::not_found("Workspace membership not found"));
    }
    tx.commit().await?;
    Ok(())
}

// ============================================================================
// AREA 2: Sub-issues, Draft Publish/Delete, Relation/Attachment Delete, Schedules
// ============================================================================

pub async fn list_sub_issues(
    db: &Database,
    actor: &TeamActor,
    parent_ref: &str,
) -> DomainResult<Vec<Value>> {
    let parent = get_issue(db, actor, parent_ref).await?;
    let rows: Vec<(String, i64, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id","number","title","status","priority","revision"
        FROM "Issue"
        WHERE "teamId" = $1 AND "parentId" = $2 AND "archivedAt" IS NULL
        ORDER BY "order" ASC, "number" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&parent.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, status, priority, rev)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "status": status,
                "priority": priority,
                "revision": rev,
            })
        })
        .collect())
}

pub async fn delete_relation(
    db: &Database,
    actor: &TeamActor,
    relation_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    db.with_write_tx(|conn| {
        let rid = relation_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(
                r#"
                DELETE FROM "IssueRelation"
                WHERE "id" = $1 AND "fromIssueId" IN (SELECT "id" FROM "Issue" WHERE "teamId" = $2)
                "#,
            )
            .bind(&rid)
            .bind(&tid)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Relation not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn delete_attachment(
    db: &Database,
    actor: &TeamActor,
    attachment_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    db.with_write_tx(|conn| {
        let aid = attachment_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(
                r#"
                DELETE FROM "Attachment"
                WHERE "id" = $1 AND "issueId" IN (SELECT "id" FROM "Issue" WHERE "teamId" = $2)
                "#,
            )
            .bind(&aid)
            .bind(&tid)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Attachment not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn delete_draft(db: &Database, actor: &TeamActor, draft_id: &str) -> DomainResult<()> {
    delete_draft_checked(db, actor, draft_id, None).await
}

pub async fn delete_draft_checked(
    db: &Database,
    actor: &TeamActor,
    draft_id: &str,
    expected: Option<i64>,
) -> DomainResult<()> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let changed=sqlx::query(r#"DELETE FROM "IssueDraft" WHERE id=$1 AND "teamId"=$2 AND "userId"=$3 AND ($4::bigint IS NULL OR "updatedAt"=$5)"#)
        .bind(draft_id).bind(&actor.team_id).bind(&actor.principal.user_id).bind(expected).bind(expected)
        .execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if changed.rows_affected() == 0 && expected.is_some() {
        return Err(DomainError::conflict("Draft changed", None));
    }
    tx.commit().await
}

pub async fn publish_draft(
    db: &Database,
    actor: &TeamActor,
    draft_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    publish_draft_checked(db, actor, draft_id, webhook_allow_private, None).await
}

pub async fn publish_draft_checked(
    db: &Database,
    actor: &TeamActor,
    draft_id: &str,
    webhook_allow_private: bool,
    expected: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let (title,raw,revision):(String,String,i64)=sqlx::query_as(r#"DELETE FROM "IssueDraft" WHERE id=$1 AND "teamId"=$2 AND "userId"=$3 RETURNING title,fields,"updatedAt""#)
        .bind(draft_id).bind(&actor.team_id).bind(&actor.principal.user_id)
        .fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?
        .ok_or_else(||DomainError::not_found("Draft not found"))?;
    if expected.is_some_and(|v| v != revision) {
        return Err(DomainError::conflict("Draft changed", Some(revision)));
    }
    let mut fields: Value =
        serde_json::from_str(&raw).map_err(|_| DomainError::validation("Invalid draft"))?;
    let object = fields
        .as_object_mut()
        .ok_or_else(|| DomainError::validation("Invalid draft fields"))?;
    object.retain(|key, _| {
        matches!(
            key.as_str(),
            "description"
                | "priority"
                | "status"
                | "workflowStatusId"
                | "assigneeId"
                | "cycleId"
                | "projectId"
                | "milestoneId"
                | "estimate"
                | "dueDate"
                | "startDate"
                | "visibility"
        )
    });
    object.insert("title".into(), Value::String(title));
    let input: CreateIssueInput = serde_json::from_value(fields)
        .map_err(|_| DomainError::validation("Invalid draft fields"))?;
    let (id, event) = create_issue_tx(&mut tx, actor, input).await?;
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(json!(get_issue(db, actor, &id).await?))
}

// ============================================================================
// AREA 3: Workflow Update/Reorder/Default + Triage & Status Rules
// ============================================================================

pub async fn update_workflow_status(
    db: &Database,
    actor: &TeamActor,
    status_id: &str,
    name: Option<&str>,
    color: Option<&str>,
    is_default: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    db.with_write_tx(|conn| {
        let sid = status_id.to_string();
        let tid = actor.team_id.clone();
        let name = name.map(|s| s.trim().to_string());
        let color = color.map(ToOwned::to_owned);
        Box::pin(async move {
            let exists: Option<(String,)> = sqlx::query_as(
                r#"SELECT "id" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
            )
            .bind(&sid)
            .bind(&tid)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if exists.is_none() {
                return Err(DomainError::not_found("Workflow status not found"));
            }
            if name.as_deref().is_some_and(str::is_empty) {
                return Err(DomainError::validation("Status name is required"));
            }
            if let Some(n) = name {
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "name" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
                )
                .bind(&n)
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(c) = color {
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "color" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
                )
                .bind(&c)
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if is_default == Some(true) {
                sqlx::query(r#"UPDATE "WorkflowStatus" SET "isDefault" = 0 WHERE "teamId" = $1"#)
                    .bind(&tid)
                    .execute(&mut *conn)
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "isDefault" = 1 WHERE "id" = $1 AND "teamId" = $2"#,
                )
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(json!({ "id": sid, "ok": true }))
        })
    })
    .await
}

pub async fn reorder_workflow_statuses(
    db: &Database,
    actor: &TeamActor,
    ordered_ids: Vec<String>,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let current_ids: Vec<String> =
                sqlx::query_scalar(r#"SELECT "id" FROM "WorkflowStatus" WHERE "teamId" = $1"#)
                    .bind(&tid)
                    .fetch_all(&mut *conn)
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
            let unique: HashSet<&str> = ordered_ids.iter().map(String::as_str).collect();
            let current: HashSet<&str> = current_ids.iter().map(String::as_str).collect();
            if ordered_ids.len() != current_ids.len()
                || unique.len() != ordered_ids.len()
                || unique != current
            {
                return Err(DomainError::validation(
                    "statusIds must contain every team workflow status exactly once",
                ));
            }
            for (idx, sid) in ordered_ids.iter().enumerate() {
                let result = sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "position" = $1 WHERE "id" = $2 AND "teamId" = $3"#,
                )
                .bind(idx as i64)
                .bind(sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                if result.rows_affected() != 1 {
                    return Err(DomainError::not_found("Workflow status not found"));
                }
            }
            Ok(())
        })
    })
    .await
}

pub async fn list_triage_rules(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT "id","titleContains","priority","setAssigneeId","setStatus"
        FROM "TriageRule" WHERE "teamId" = $1 ORDER BY "position" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, contains, prio, assignee, status)| {
            json!({
                "id": id, "titleContains": contains, "priority": prio,
                "setAssigneeId": assignee, "setStatus": status,
            })
        })
        .collect())
}

pub async fn create_triage_rule(
    db: &Database,
    actor: &TeamActor,
    title_contains: &str,
    set_status: Option<&str>,
    set_assignee_id: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let tid = actor.team_id.clone();
        let contains = title_contains.trim().to_string();
        let status = set_status.map(|s| s.to_uppercase());
        let assignee = set_assignee_id.map(ToOwned::to_owned);
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO "TriageRule"
                    ("id","teamId","titleContains","setStatus","setAssigneeId","createdAt")
                VALUES ($1, $2, $3, $4, $5, $6)
                "#,
            )
            .bind(&id)
            .bind(&tid)
            .bind(&contains)
            .bind(&status)
            .bind(&assignee)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "titleContains": contains, "setStatus": status }))
        })
    })
    .await
}

// ============================================================================
// AREA 4: My Issues, Saved View Update & Search Reindex
// ============================================================================

pub async fn list_my_issues(
    db: &Database,
    actor: &TeamActor,
    tab: &str,
) -> DomainResult<Vec<Value>> {
    let sql = match tab {
        "created" => {
            r#"
            SELECT "id","number","title","status","priority","revision","updatedAt"
            FROM "Issue"
            WHERE "teamId" = $1 AND "creatorId" = $2 AND "archivedAt" IS NULL
            ORDER BY "updatedAt" DESC LIMIT 100
            "#
        }
        "subscribed" => {
            r#"
            SELECT i."id",i."number",i."title",i."status",i."priority",i."revision",i."updatedAt"
            FROM "Issue" i
            JOIN "IssueSubscription" s ON s."issueId" = i."id"
            WHERE i."teamId" = $1 AND s."userId" = $2 AND i."archivedAt" IS NULL
            ORDER BY i."updatedAt" DESC LIMIT 100
            "#
        }
        _ => {
            r#"
            SELECT "id","number","title","status","priority","revision","updatedAt"
            FROM "Issue"
            WHERE "teamId" = $1 AND "assigneeId" = $2 AND "archivedAt" IS NULL
            ORDER BY "updatedAt" DESC LIMIT 100
            "#
        }
    };

    let rows: Vec<(String, i64, String, String, String, i64, i64)> = sqlx::query_as(sql)
        .bind(&actor.team_id)
        .bind(&actor.principal.user_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, status, priority, rev, updated)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "status": status,
                "priority": priority,
                "revision": rev,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

pub async fn update_view(
    db: &Database,
    actor: &TeamActor,
    view_id: &str,
    name: Option<&str>,
    filter: Option<Value>,
    pinned: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    db.with_write_tx(|conn| {
        let vid = view_id.to_string();
        let tid = actor.team_id.clone();
        let name = name.map(|s| s.trim().to_string());
        let filter_str = filter.map(|v| v.to_string());
        Box::pin(async move {
            if let Some(n) = name.filter(|s| !s.is_empty()) {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "name" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
                )
                .bind(&n).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(f) = filter_str {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "filterJson" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
                )
                .bind(&f).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(p) = pinned {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "pinned" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
                )
                .bind(if p { 1 } else { 0 }).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(json!({ "id": vid, "updatedAt": ms_to_iso(now) }))
        })
    })
    .await
}
