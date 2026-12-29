use argon2::Argon2;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use verk_db::Database;
use verk_domain::{
    AuthVia, DomainError, DomainResult, Principal, Role, TeamActor, assert_role, constant_time_eq,
    ms_to_iso, new_id, now_ms, random_token, sha256_hex,
};

type HmacSha1 = Hmac<Sha1>;

pub const SESSION_COOKIE_NAME: &str = "verk_session";
const SESSION_TTL_MS: i64 = 30 * 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserPublic {
    pub id: String,
    pub email: String,
    pub name: Option<String>,
    pub image: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResult {
    pub user: UserPublic,
    pub session_token: String,
    pub expires_at: String,
}

pub fn hash_password(password: &str) -> DomainResult<String> {
    if password.len() < 8 {
        return Err(DomainError::validation(
            "Password must be at least 8 characters",
        ));
    }
    let salt = SaltString::generate(&mut argon2::password_hash::rand_core::OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| DomainError::Internal(format!("Password hash error: {e}")))
}

pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    if stored_hash.starts_with("$argon2") {
        let Ok(parsed) = PasswordHash::new(stored_hash) else {
            return false;
        };
        Argon2::default()
            .verify_password(password.as_bytes(), &parsed)
            .is_ok()
    } else if stored_hash.starts_with("$2") {
        bcrypt::verify(password, stored_hash).unwrap_or(false)
    } else {
        false
    }
}

/// Registers a new local account (never seeds; database starts empty per ADR 0016).
pub async fn register_user(
    db: &Database,
    name: &str,
    email: &str,
    password: &str,
) -> DomainResult<AuthResult> {
    let clean_email = email.trim().to_lowercase();
    let clean_name = name.trim();
    if clean_email.is_empty() || !clean_email.contains('@') {
        return Err(DomainError::validation("Valid email address is required"));
    }
    if clean_name.is_empty() {
        return Err(DomainError::validation("Name is required"));
    }

    let password_hash = hash_password(password)?;
    let now = now_ms();
    let user_id = new_id();
    let session_token = random_token(32);
    let session_hash = sha256_hex(&session_token);
    let expires_at = now + SESSION_TTL_MS;

    let mut tx = db.begin_write().await?;
    let existing: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "User" WHERE lower("email") = $1"#)
            .bind(&clean_email)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    if existing.is_some() {
        return Err(DomainError::conflict(
            "An account with that email already exists",
            None,
        ));
    }

    sqlx::query(
        r#"
        INSERT INTO "User"
            ("id", "name", "email", "emailVerified", "passwordHash", "disabled",
             "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 0, $6, $7)
        "#,
    )
    .bind(&user_id)
    .bind(clean_name)
    .bind(&clean_email)
    .bind(now)
    .bind(&password_hash)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to create user: {e}")))?;

    sqlx::query(
        r#"
        INSERT INTO "Session" ("id", "sessionToken", "userId", "expires")
        VALUES ($1, $2, $3, $4)
        "#,
    )
    .bind(new_id())
    .bind(&session_hash)
    .bind(&user_id)
    .bind(expires_at)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to create session: {e}")))?;

    tx.commit().await?;

    Ok(AuthResult {
        user: UserPublic {
            id: user_id,
            email: clean_email,
            name: Some(clean_name.to_string()),
            image: None,
            created_at: ms_to_iso(now),
        },
        session_token,
        expires_at: ms_to_iso(expires_at),
    })
}

/// Signs in with email + password (+ optional TOTP code when 2FA is enabled).
pub async fn login_with_password(
    db: &Database,
    email: &str,
    password: &str,
    totp_code: Option<&str>,
    user_agent: Option<&str>,
) -> DomainResult<AuthResult> {
    let clean_email = email.trim().to_lowercase();
    let row: Option<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "email", "name", "image", "passwordHash", "disabled", "createdAt"
        FROM "User"
        WHERE lower("email") = $1
        "#,
    )
    .bind(&clean_email)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, db_email, name, image, pw_hash, disabled, created_at)) = row else {
        return Err(DomainError::unauthorized("Invalid email or password"));
    };

    if disabled != 0 {
        return Err(DomainError::forbidden("Account is disabled"));
    }

    let Some(stored) = pw_hash else {
        return Err(DomainError::unauthorized("Invalid email or password"));
    };

    if !verify_password(password, &stored) {
        return Err(DomainError::unauthorized("Invalid email or password"));
    }

    let two_factor: Option<(String, Option<i64>, i64)> = sqlx::query_as(
        r#"SELECT "secret", "enabledAt", "lastStep" FROM "TwoFactor" WHERE "userId" = $1"#,
    )
    .bind(&id)
    .fetch_optional(db.reader())
    .await
    .ok()
    .flatten();

    let mut verified_totp_step = None;
    if let Some((secret, Some(_), last_step)) = two_factor {
        let code = totp_code
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| DomainError::unauthorized("Two-factor authentication code required"))?;
        let Some(step) = verify_totp_step(&secret, code) else {
            return Err(DomainError::unauthorized("Invalid two-factor code"));
        };
        if step <= last_step {
            return Err(DomainError::unauthorized(
                "Two-factor code was already used",
            ));
        }
        verified_totp_step = Some(step);
    }

    let _ = user_agent;
    let now = now_ms();
    let session_token = random_token(32);
    let session_hash = sha256_hex(&session_token);
    let expires_at = now + SESSION_TTL_MS;

    let mut tx = db.begin_write().await?;
    if let Some(step) = verified_totp_step {
        let updated = sqlx::query(
            r#"UPDATE "TwoFactor" SET "lastStep" = $1 WHERE "userId" = $2 AND "lastStep" < $3"#,
        )
        .bind(step)
        .bind(&id)
        .bind(step)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if updated.rows_affected() == 0 {
            return Err(DomainError::unauthorized(
                "Two-factor code was already used",
            ));
        }
    }
    sqlx::query(
        r#"INSERT INTO "Session" ("id", "sessionToken", "userId", "expires") VALUES ($1, $2, $3, $4)"#,
    )
    .bind(new_id())
    .bind(&session_hash)
    .bind(&id)
    .bind(expires_at)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    tx.commit().await?;

    Ok(AuthResult {
        user: UserPublic {
            id,
            email: db_email,
            name,
            image,
            created_at: ms_to_iso(created_at),
        },
        session_token,
        expires_at: ms_to_iso(expires_at),
    })
}

/// Issues a fresh session for an already-authenticated user (used by SAML, Passkey, and OIDC/Social sign-in).
pub async fn create_session_for_user(db: &Database, user_id: &str) -> DomainResult<AuthResult> {
    let row: Option<(String, String, Option<String>, Option<String>, i64, i64)> = sqlx::query_as(
        r#"SELECT "id", "email", "name", "image", "disabled", "createdAt" FROM "User" WHERE "id" = $1"#,
    )
    .bind(user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, db_email, name, image, disabled, created_at)) = row else {
        return Err(DomainError::unauthorized("User account not found"));
    };
    if disabled != 0 {
        return Err(DomainError::forbidden("Account is disabled"));
    }

    let now = now_ms();
    let session_token = random_token(32);
    let session_hash = sha256_hex(&session_token);
    let expires_at = now + SESSION_TTL_MS;

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "Session" ("id", "sessionToken", "userId", "expires") VALUES ($1, $2, $3, $4)"#,
    )
    .bind(new_id())
    .bind(&session_hash)
    .bind(&id)
    .bind(expires_at)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(AuthResult {
        user: UserPublic {
            id,
            email: db_email,
            name,
            image,
            created_at: ms_to_iso(created_at),
        },
        session_token,
        expires_at: ms_to_iso(expires_at),
    })
}

pub async fn logout_session(db: &Database, raw_token: &str) -> DomainResult<()> {
    let hash = sha256_hex(raw_token);
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "Session" WHERE "sessionToken" = $1"#)
        .bind(&hash)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

/// Resolves a session cookie token into a `Principal`.
pub async fn authenticate_session(db: &Database, raw_token: &str) -> DomainResult<Principal> {
    let hash = sha256_hex(raw_token);
    if !db.accepts_session(&hash) {
        return Err(DomainError::unauthorized("Sign in again on this device."));
    }
    let now = now_ms();
    let row: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT u."id", u."email", u."name", u."disabled"
        FROM "Session" s
        JOIN "User" u ON u."id" = s."userId"
        WHERE s."sessionToken" = $1 AND s."expires" > $2
        "#,
    )
    .bind(&hash)
    .bind(now)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((user_id, email, name, disabled)) = row else {
        return Err(DomainError::unauthorized("Not signed in"));
    };
    if disabled != 0 {
        return Err(DomainError::forbidden("Account is disabled"));
    }

    Ok(Principal {
        user_id,
        email,
        name,
        via: AuthVia::Session,
        api_key_id: None,
        service_account_id: None,
        scopes: vec!["*".to_string()],
    })
}

/// Resolves a Bearer API key (`verk_...`) or OAuth access token into `(Principal, Option<team_id>, Option<Role>)`.
pub async fn authenticate_bearer(
    db: &Database,
    token: &str,
) -> DomainResult<(Principal, Option<String>, Option<Role>)> {
    let hash = sha256_hex(token);
    let now = now_ms();

    // 1. Team-scoped API key (also backs OAuth bearer tokens when oauthAppId is set)
    let api_key_row: Option<(
        String,
        String,
        String,
        String,
        Option<String>,
        String,
        Option<i64>,
        Option<i64>,
        Option<String>,
        String,
    )> = sqlx::query_as(
        r#"
        SELECT k."id", k."teamId", k."role", u."id", u."name", u."email",
               k."revokedAt", k."expiresAt", k."oauthAppId", k."scopes"
        FROM "ApiKey" k
        JOIN "User" u ON u."id" = k."createdById"
        JOIN "Membership" m ON m."userId"=u.id AND m."teamId"=k."teamId"
        WHERE k."keyHash" = $1 AND u."disabled" = 0
        "#,
    )
    .bind(&hash)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((
        key_id,
        team_id,
        role_str,
        user_id,
        name,
        email,
        revoked_at,
        expires_at,
        oauth_app_id,
        scopes_json,
    )) = api_key_row
    {
        if revoked_at.is_some() || expires_at.is_some_and(|exp| exp <= now) {
            return Err(DomainError::unauthorized("API key is revoked or expired"));
        }
        let role: Role = role_str.parse()?;
        let db_clone = db.clone();
        let kid = key_id.clone();
        tokio::spawn(async move {
            if let Ok(mut tx) = db_clone.begin_write().await {
                let _ = sqlx::query(r#"UPDATE "ApiKey" SET "lastUsedAt" = $1 WHERE "id" = $2"#)
                    .bind(now_ms())
                    .bind(kid)
                    .execute(tx.conn())
                    .await;
                let _ = tx.commit().await;
            }
        });
        return Ok((
            Principal {
                user_id,
                email,
                name,
                via: if oauth_app_id.is_some() {
                    AuthVia::OAuth
                } else {
                    AuthVia::ApiKey
                },
                api_key_id: Some(key_id),
                service_account_id: None,
                scopes: serde_json::from_str(&scopes_json)
                    .map_err(|_| DomainError::unauthorized("Invalid credential scopes"))?,
            },
            Some(team_id),
            Some(role),
        ));
    }

    // 2. Workspace ServiceAccount token
    let sa_row: Option<(
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        String,
        String,
    )> = sqlx::query_as(
        r#"
        SELECT s."id", s."role", s."scopes", s."createdById", u."email",
               s."revokedAt", s."expiresAt", s."name", s."allowedTeamIds"
        FROM "ServiceAccount" s
        JOIN "User" u ON u."id" = s."createdById"
        WHERE s."tokenHash" = $1 AND u."disabled" = 0
        "#,
    )
    .bind(&hash)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((
        sa_id,
        role_str,
        scopes_json,
        user_id,
        email,
        revoked_at,
        expires_at,
        sa_name,
        allowed_teams_json,
    )) = sa_row
    {
        if revoked_at.is_some() || expires_at.is_some_and(|exp| exp <= now) {
            return Err(DomainError::unauthorized(
                "Service account token revoked or expired",
            ));
        }
        let scopes: Vec<String> = serde_json::from_str(&scopes_json).unwrap_or_default();
        let allowed_teams: Vec<String> = serde_json::from_str(&allowed_teams_json)
            .map_err(|_| DomainError::unauthorized("Invalid service account teams"))?;
        let default_team = allowed_teams
            .first()
            .ok_or_else(|| DomainError::forbidden("A service account needs an assigned team"))?;
        let permitted:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "ServiceAccount" s JOIN "Team" t ON t."workspaceId"=s."workspaceId" JOIN "Membership" m ON m."teamId"=t.id AND m."userId"=s."createdById" WHERE s.id=$1 AND t.id=$2)"#)
            .bind(&sa_id).bind(default_team).fetch_one(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        if !permitted {
            return Err(DomainError::forbidden("Invalid service account membership"));
        }
        let role: Role = role_str.parse()?;
        return Ok((
            Principal {
                user_id,
                email,
                name: Some(sa_name),
                via: AuthVia::ServiceAccount,
                api_key_id: None,
                service_account_id: Some(sa_id),
                scopes,
            },
            allowed_teams.first().cloned(),
            Some(role),
        ));
    }

    // 3. Fallback: raw session token passed as Bearer
    if let Ok(p) = authenticate_session(db, token).await {
        return Ok((p, None, None));
    }

    Err(DomainError::unauthorized("Invalid credentials"))
}

/// Resolves team membership, effective role, and guest project allowlist for a caller.
pub async fn resolve_team_actor(
    db: &Database,
    principal: Principal,
    team_id_or_slug: &str,
    min_role: Role,
    key_role_cap: Option<Role>,
) -> DomainResult<TeamActor> {
    let team_row: Option<(String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "slug", "key", "workspaceId"
        FROM "Team"
        WHERE "id" = $1 OR "slug" = $2
        LIMIT 1
        "#,
    )
    .bind(team_id_or_slug)
    .bind(team_id_or_slug)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((team_id, team_slug, team_key, workspace_id)) = team_row else {
        return Err(DomainError::not_found("Team not found"));
    };

    if let Some(ref sa_id) = principal.service_account_id {
        let allowed:Option<String>=sqlx::query_scalar(r#"SELECT "allowedTeamIds" FROM "ServiceAccount" WHERE id=$1 AND "workspaceId"=$2 AND "createdById"=$3 AND "revokedAt" IS NULL AND ("expiresAt" IS NULL OR "expiresAt">$4)"#)
            .bind(sa_id).bind(&workspace_id).bind(&principal.user_id).bind(now_ms()).fetch_optional(db.reader()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        if !allowed
            .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok())
            .is_some_and(|ids| ids.contains(&team_id))
        {
            return Err(DomainError::forbidden(
                "Service account is not permitted to access this team",
            ));
        }
    }

    let member_row: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "role", "guestProjectIds" FROM "Membership" WHERE "teamId" = $1 AND "userId" = $2"#,
    )
    .bind(&team_id)
    .bind(&principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((role_str, guest_projects_json)) = member_row else {
        return Err(DomainError::forbidden("Not a member of this team"));
    };

    let mut role: Role = role_str.parse()?;
    if let Some(cap) = key_role_cap
        && cap.rank() < role.rank()
    {
        role = cap;
    }

    assert_role(role, min_role)?;

    let guest_project_ids: Vec<String> = if role == Role::Guest {
        serde_json::from_str(&guest_projects_json).unwrap_or_default()
    } else {
        Vec::new()
    };

    Ok(TeamActor {
        principal,
        workspace_id,
        team_id,
        team_slug,
        team_key,
        role,
        guest_project_ids,
    })
}

/// Resolves workspace-level membership and enforces minimum workspace role (`OWNER`/`ADMIN`/`MEMBER`/`GUEST`).
pub async fn resolve_workspace_role(
    db: &Database,
    user_id: &str,
    workspace_id_or_slug: &str,
    min_role: Role,
) -> DomainResult<(String, Role)> {
    let row: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT w."id", wm."role"
        FROM "WorkspaceMember" wm
        JOIN "Workspace" w ON w."id" = wm."workspaceId"
        WHERE wm."userId" = $1 AND (w."id" = $2 OR w."slug" = $3)
        LIMIT 1
        "#,
    )
    .bind(user_id)
    .bind(workspace_id_or_slug)
    .bind(workspace_id_or_slug)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((ws_id, role_str)) = row else {
        return Err(DomainError::forbidden("Not a member of this workspace"));
    };
    let role: Role = role_str.parse()?;
    assert_role(role, min_role)?;
    Ok((ws_id, role))
}

/// Creates a new team API key (`verk_<48 hex chars>`). Full plaintext returned once.
pub async fn create_api_key(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    role: Role,
) -> DomainResult<serde_json::Value> {
    assert_role(actor.role, Role::Admin)?;
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(DomainError::validation("API key name is required"));
    }
    let raw_key = format!("verk_{}", random_token(24));
    let prefix = raw_key.chars().take(12).collect::<String>();
    let hash = sha256_hex(&raw_key);
    let id = new_id();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ApiKey"
            ("id", "name", "prefix", "keyHash", "role", "createdById", "teamId", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(clean_name)
    .bind(&prefix)
    .bind(&hash)
    .bind(role.as_str())
    .bind(&actor.principal.user_id)
    .bind(&actor.team_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(serde_json::json!({
        "id": id,
        "name": clean_name,
        "prefix": prefix,
        "role": role.as_str(),
        "key": raw_key,
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn list_api_keys(
    db: &Database,
    actor: &TeamActor,
) -> DomainResult<Vec<serde_json::Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "prefix", "role", "lastUsedAt", "revokedAt", "createdAt"
            FROM "ApiKey"
            WHERE "teamId" = $1 AND "revokedAt" IS NULL
            ORDER BY "createdAt" DESC
            "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, prefix, role, last_used, revoked, created)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "prefix": prefix,
                "role": role,
                "lastUsedAt": last_used.map(ms_to_iso),
                "revokedAt": revoked.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn revoke_api_key(db: &Database, actor: &TeamActor, key_id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let res =
        sqlx::query(r#"UPDATE "ApiKey" SET "revokedAt" = $1 WHERE "id" = $2 AND "teamId" = $3"#)
            .bind(now_ms())
            .bind(key_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("API key not found"));
    }
    tx.commit().await?;
    Ok(())
}

/// Pure RFC 6238 TOTP verification (30s step, ±1 window, Base32 secret).
pub fn verify_totp(secret_b32: &str, code: &str) -> bool {
    verify_totp_step(secret_b32, code).is_some()
}

pub fn verify_totp_step(secret_b32: &str, code: &str) -> Option<i64> {
    let secret_bytes = decode_base32(secret_b32)?;
    let clean_code = code.trim();
    if clean_code.len() != 6 || !clean_code.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let step = (now_ms() / 1000) / 30;
    for offset in [-1i64, 0, 1] {
        let counter = (step + offset).max(0) as u64;
        let expected = hotp_sha1(&secret_bytes, counter);
        if constant_time_eq(expected.as_bytes(), clean_code.as_bytes()) {
            return Some(counter as i64);
        }
    }
    None
}

fn hotp_sha1(secret: &[u8], counter: u64) -> String {
    let mut mac = HmacSha1::new_from_slice(secret).expect("HMAC key");
    mac.update(&counter.to_be_bytes());
    let hash = mac.finalize().into_bytes();
    let offset = (hash[19] & 0x0f) as usize;
    let bin_code = ((hash[offset] as u32 & 0x7f) << 24)
        | ((hash[offset + 1] as u32) << 16)
        | ((hash[offset + 2] as u32) << 8)
        | (hash[offset + 3] as u32);
    format!("{:06}", bin_code % 1_000_000)
}

fn decode_base32(input: &str) -> Option<Vec<u8>> {
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut bits = 0u32;
    let mut bit_count = 0u32;
    let mut out = Vec::new();
    for ch in input.trim().to_uppercase().bytes() {
        if ch == b'=' || ch == b' ' || ch == b'-' {
            continue;
        }
        let val = ALPHABET.iter().position(|&c| c == ch)? as u32;
        bits = (bits << 5) | val;
        bit_count += 5;
        if bit_count >= 8 {
            bit_count -= 8;
            out.push(((bits >> bit_count) & 0xff) as u8);
        }
    }
    Some(out)
}

pub async fn list_user_sessions(
    db: &Database,
    user_id: &str,
) -> DomainResult<Vec<serde_json::Value>> {
    let rows: Vec<(String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "expires"
        FROM "Session"
        WHERE "userId" = $1 AND "expires" > $2
        ORDER BY "expires" DESC
        "#,
    )
    .bind(user_id)
    .bind(now_ms())
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, expires)| {
            serde_json::json!({
                "id": id,
                "expiresAt": ms_to_iso(expires),
            })
        })
        .collect())
}

pub async fn revoke_all_user_sessions(db: &Database, user_id: &str) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "Session" WHERE "userId" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

pub async fn change_password(
    db: &Database,
    user_id: &str,
    current_password: &str,
    new_password: &str,
) -> DomainResult<()> {
    let stored: Option<(Option<String>,)> =
        sqlx::query_as(r#"SELECT "passwordHash" FROM "User" WHERE "id" = $1"#)
            .bind(user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((Some(hash),)) = stored else {
        return Err(DomainError::not_found("User not found"));
    };
    if !verify_password(current_password, &hash) {
        return Err(DomainError::unauthorized("Current password is incorrect"));
    }
    let next_hash = hash_password(new_password)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "User" SET "passwordHash" = $1, "passwordChangedAt" = $2, "updatedAt" = $3 WHERE "id" = $4"#,
    )
    .bind(&next_hash)
    .bind(now)
    .bind(now)
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}
