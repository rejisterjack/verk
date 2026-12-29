use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::auth::hash_password;

fn parse_redacted_json(raw: &str, fallback: Value) -> Value {
    fn contains_secret(key: &str) -> bool {
        let normalized = key
            .chars()
            .filter(|character| character.is_ascii_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect::<String>();
        normalized.contains("password")
            || normalized.contains("secret")
            || normalized.contains("token")
            || normalized.contains("hash")
            || normalized.contains("ciphertext")
            || normalized.contains("privatekey")
            || normalized.contains("recoverycode")
            || matches!(normalized.as_str(), "iv" | "authtag" | "sessionstate")
    }

    fn redact(value: Value) -> Value {
        match value {
            Value::Object(values) => Value::Object(
                values
                    .into_iter()
                    .filter_map(|(key, value)| {
                        (!contains_secret(&key)).then(|| (key, redact(value)))
                    })
                    .collect(),
            ),
            Value::Array(values) => Value::Array(values.into_iter().map(redact).collect()),
            other => other,
        }
    }

    serde_json::from_str(raw).map(redact).unwrap_or(fallback)
}

fn optional_iso(timestamp: Option<i64>) -> Option<String> {
    timestamp.map(ms_to_iso)
}

// --- OAuth 2.0 Apps, Authorization Codes & PKCE Token Exchange ---

pub async fn list_oauth_apps(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, String, String, String, i64, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "clientId", "redirectUris", "isDynamic", "lastUsedAt", "createdAt"
        FROM "OAuthApp"
        WHERE "teamId" = $1 OR "isDynamic" = 1
        ORDER BY "createdAt" DESC
        LIMIT 100
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, client_id, uris, dyn_flag, last_used, created)| {
            json!({
                "id": id,
                "name": name,
                "clientId": client_id,
                "redirectUris": serde_json::from_str::<Value>(&uris).unwrap_or_else(|_| json!([])),
                "isDynamic": dyn_flag != 0,
                "lastUsedAt": last_used.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn lookup_oauth_client(db: &Database, client_id: &str) -> DomainResult<Value> {
    let row: Option<(String, String, String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "clientId", "redirectUris", "isDynamic", "createdAt"
        FROM "OAuthApp"
        WHERE "clientId" = $1
        "#,
    )
    .bind(client_id.trim())
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, name, cid, uris_json, is_dynamic, created)) = row else {
        return Err(DomainError::not_found("Unknown OAuth client_id"));
    };
    let redirect_uris: Vec<String> = serde_json::from_str(&uris_json).unwrap_or_default();
    Ok(json!({
        "id": id,
        "name": name,
        "clientId": cid,
        "redirectUris": redirect_uris,
        "isDynamic": is_dynamic != 0,
        "createdAt": ms_to_iso(created),
    }))
}

/// Dynamic clients may receive codes on HTTPS or an HTTP loopback listener.
/// Never send a code into a script URL, embedded credentials or fragment.
pub(crate) fn valid_callback(raw: &str) -> bool {
    let Ok(uri) = url::Url::parse(raw) else {
        return false;
    };
    raw.len() <= 2048
        && raw.trim() == raw
        && !raw.chars().any(char::is_control)
        && !raw.contains('\\')
        && uri.username().is_empty()
        && uri.password().is_none()
        && uri.fragment().is_none()
        && (uri.scheme() == "https"
            || (uri.scheme() == "http"
                && matches!(uri.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
                && uri.port().is_some_and(|port| port > 0 && port != 23817)))
}

pub async fn issue_oauth_code(
    db: &Database,
    principal: &Principal,
    client_id: &str,
    redirect_uri: &str,
    code_challenge: &str,
    scope: &str,
    team_id: &str,
) -> DomainResult<String> {
    let requested_scopes = normalize_oauth_scopes(scope)?;
    if code_challenge.trim().is_empty() {
        return Err(DomainError::validation("PKCE code_challenge is required"));
    }
    let app_row: Option<(String, String)> =
        sqlx::query_as(r#"SELECT "id", "redirectUris" FROM "OAuthApp" WHERE "clientId" = $1"#)
            .bind(client_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((app_id, uris_json)) = app_row else {
        return Err(DomainError::not_found("Unknown OAuth client_id"));
    };
    let allowed: Vec<String> = serde_json::from_str(&uris_json).unwrap_or_default();
    if !valid_callback(redirect_uri) || !allowed.iter().any(|u| u == redirect_uri) {
        return Err(DomainError::validation(
            "redirect_uri does not match registered URIs",
        ));
    }

    let resolved_team_id = if team_id.trim().is_empty() {
        let teams: Vec<String> =
            sqlx::query_scalar(r#"SELECT "teamId" FROM "Membership" WHERE "userId" = $1 LIMIT 2"#)
                .bind(&principal.user_id)
                .fetch_all(db.reader())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        match teams.as_slice() {
            [team] => team.clone(),
            [] => {
                return Err(DomainError::validation(
                    "Create a team before authorizing an MCP client",
                ));
            }
            _ => {
                return Err(DomainError::validation(
                    "Choose a team before authorizing an MCP client",
                ));
            }
        }
    } else {
        let member: Option<(String,)> = sqlx::query_as(
            r#"SELECT "teamId" FROM "Membership" WHERE "userId" = $1 AND "teamId" = $2"#,
        )
        .bind(&principal.user_id)
        .bind(team_id.trim())
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        member
            .map(|(tid,)| tid)
            .ok_or_else(|| DomainError::forbidden("Not a member of the requested team"))?
    };

    let raw_code = random_token(24);
    let hash = sha256_hex(&raw_code);
    let expires = now_ms() + 10 * 60_000;

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "OAuthCode"
            ("codeHash", "appId", "userId", "redirectUri", "codeChallenge", "scope", "teamId", "expiresAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&hash)
    .bind(&app_id)
    .bind(&principal.user_id)
    .bind(redirect_uri)
    .bind(code_challenge)
    .bind(requested_scopes.join(" "))
    .bind(&resolved_team_id)
    .bind(expires)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(raw_code)
}

/// Exchanges an authorization code + PKCE `code_verifier` (S256) for a team-scoped Bearer token.
pub async fn exchange_oauth_token(
    db: &Database,
    code: &str,
    code_verifier: &str,
    redirect_uri: &str,
) -> DomainResult<Value> {
    let hash = sha256_hex(code);
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let row: Option<(String, String, String, String, String, Option<String>, i64)> =
        sqlx::query_as(
            r#"
        SELECT "appId", "userId", "redirectUri", "codeChallenge", "scope", "teamId", "expiresAt"
        FROM "OAuthCode"
        WHERE "codeHash" = $1
        "#,
        )
        .bind(&hash)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((app_id, user_id, stored_uri, challenge, scope, team_id, expires_at)) = row else {
        return Err(DomainError::unauthorized(
            "Invalid or already used authorization code",
        ));
    };

    // Single-use code: delete immediately
    let _ = sqlx::query(r#"DELETE FROM "OAuthCode" WHERE "codeHash" = $1"#)
        .bind(&hash)
        .execute(tx.conn())
        .await;

    if expires_at <= now || stored_uri != redirect_uri {
        tx.commit().await?;
        return Err(DomainError::unauthorized(
            "Authorization code expired or redirect_uri mismatch",
        ));
    }

    // Verify PKCE S256
    let mut dig = Sha256::new();
    dig.update(code_verifier.as_bytes());
    let computed = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(dig.finalize());
    if computed != challenge {
        tx.commit().await?;
        return Err(DomainError::unauthorized("PKCE code_verifier mismatch"));
    }

    let Some(tid) = team_id else {
        tx.commit().await?;
        return Err(DomainError::validation(
            "Authorization code has no team scope",
        ));
    };

    let app_name: String = sqlx::query_scalar(r#"SELECT "name" FROM "OAuthApp" WHERE "id" = $1"#)
        .bind(&app_id)
        .fetch_optional(tx.conn())
        .await
        .ok()
        .flatten()
        .unwrap_or_else(|| "MCP Client".to_string());
    let grant_label = format!("OAuth: {app_name}");

    let access_token = format!("verk_oa_{}", random_token(24));
    let refresh_token = format!("verk_rt_{}", random_token(24));
    let access_hash = sha256_hex(&access_token);
    let refresh_hash = sha256_hex(&refresh_token);
    let prefix = access_token.chars().take(14).collect::<String>();
    let access_exp = now + 24 * 60 * 60 * 1000;
    let refresh_exp = now + 30 * 86_400_000;
    let effective_scopes = expand_effective_oauth_scopes(&normalize_oauth_scopes(&scope)?);

    sqlx::query(
        r#"
        INSERT INTO "ApiKey"
            ("id", "teamId", "name", "keyHash", "prefix", "role", "createdById",
             "oauthAppId", "expiresAt", "refreshTokenHash", "refreshExpiresAt", "scopes", "createdAt")
        VALUES ($1, $2, $3, $4, $5, 'MEMBER', $6, $7, $8, $9, $10, $11, $12)
        "#,
    )
    .bind(new_id())
    .bind(&tid)
    .bind(&grant_label)
    .bind(&access_hash)
    .bind(&prefix)
    .bind(&user_id)
    .bind(&app_id)
    .bind(access_exp)
    .bind(&refresh_hash)
    .bind(refresh_exp)
    .bind(serde_json::to_string(&effective_scopes).map_err(|e| DomainError::Internal(e.to_string()))?)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let _ = sqlx::query(r#"UPDATE "OAuthApp" SET "lastUsedAt" = $1 WHERE "id" = $2"#)
        .bind(now)
        .bind(&app_id)
        .execute(tx.conn())
        .await;

    tx.commit().await?;

    Ok(json!({
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "Bearer",
        "expires_in": 86400,
        "scope": effective_scopes.join(" "),
    }))
}

/// Rotates an OAuth 2.1 refresh token into a fresh access token + refresh token pair.
pub async fn refresh_oauth_token(db: &Database, raw_refresh_token: &str) -> DomainResult<Value> {
    if raw_refresh_token.trim().is_empty() {
        return Err(DomainError::unauthorized("Missing refresh_token"));
    }
    let refresh_hash = sha256_hex(raw_refresh_token.trim());
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let row: Option<(String, Option<String>, Option<i64>, Option<i64>, String)> = sqlx::query_as(
        r#"
        SELECT "id", "oauthAppId", "revokedAt", "refreshExpiresAt", "scopes"
        FROM "ApiKey"
        WHERE "refreshTokenHash" = $1
        "#,
    )
    .bind(&refresh_hash)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((key_id, oauth_app_id, revoked_at, refresh_exp, scopes_json)) = row else {
        return Err(DomainError::unauthorized("Invalid refresh_token"));
    };
    if revoked_at.is_some() || refresh_exp.is_some_and(|exp| exp <= now) {
        return Err(DomainError::unauthorized(
            "Refresh token has been revoked or expired",
        ));
    }

    let next_access = format!("verk_oa_{}", random_token(24));
    let next_refresh = format!("verk_rt_{}", random_token(24));
    let next_access_hash = sha256_hex(&next_access);
    let next_refresh_hash = sha256_hex(&next_refresh);
    let next_prefix: String = next_access.chars().take(14).collect();
    let access_exp = now + 24 * 60 * 60 * 1000;
    let next_refresh_exp = now + 30 * 86_400_000;

    sqlx::query(
        r#"
        UPDATE "ApiKey"
        SET "keyHash" = $1, "prefix" = $2, "expiresAt" = $3,
            "refreshTokenHash" = $4, "refreshExpiresAt" = $5, "lastUsedAt" = $6
        WHERE "id" = $7
        "#,
    )
    .bind(&next_access_hash)
    .bind(&next_prefix)
    .bind(access_exp)
    .bind(&next_refresh_hash)
    .bind(next_refresh_exp)
    .bind(now)
    .bind(&key_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some(app_id) = oauth_app_id {
        let _ = sqlx::query(r#"UPDATE "OAuthApp" SET "lastUsedAt" = $1 WHERE "id" = $2"#)
            .bind(now)
            .bind(&app_id)
            .execute(tx.conn())
            .await;
    }

    tx.commit().await?;

    let scopes: Vec<String> =
        serde_json::from_str(&scopes_json).unwrap_or_else(|_| vec!["read".into()]);
    Ok(json!({
        "access_token": next_access,
        "refresh_token": next_refresh,
        "token_type": "Bearer",
        "expires_in": 86400,
        "scope": scopes.join(" "),
    }))
}

pub async fn list_connected_apps(db: &Database, principal: &Principal) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT k."id", COALESCE(a."name", k."name"), t."name", t."slug",
               k."scopes", k."lastUsedAt", k."expiresAt", k."createdAt"
        FROM "ApiKey" k
        INNER JOIN "Team" t ON t."id" = k."teamId"
        LEFT JOIN "OAuthApp" a ON a."id" = k."oauthAppId"
        WHERE k."createdById" = $1 AND k."oauthAppId" IS NOT NULL AND k."revokedAt" IS NULL
        ORDER BY k."createdAt" DESC
        "#,
    )
    .bind(&principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, app_name, team_name, team_slug, scopes_json, last_used, expires, created)| {
                let scopes: Vec<String> = serde_json::from_str(&scopes_json).unwrap_or_default();
                json!({
                    "id": id,
                    "appName": app_name,
                    "teamName": team_name,
                    "teamSlug": team_slug,
                    "scopes": scopes,
                    "lastUsedAt": last_used.map(ms_to_iso),
                    "expiresAt": expires.map(ms_to_iso),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect())
}

pub async fn revoke_connected_app(
    db: &Database,
    principal: &Principal,
    grant_id: &str,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "ApiKey"
        SET "revokedAt" = $1
        WHERE "id" = $2 AND "createdById" = $3 AND "oauthAppId" IS NOT NULL AND "revokedAt" IS NULL
        "#,
    )
    .bind(now)
    .bind(grant_id)
    .bind(&principal.user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Connected app grant not found"));
    }
    Ok(())
}

fn expand_effective_oauth_scopes(requested: &[String]) -> Vec<String> {
    let mut out = requested.to_vec();
    // MCP clients frequently request only `mcp`; grant standard read+write MCP capabilities.
    if requested.iter().any(|s| s == "mcp")
        && !requested.iter().any(|s| s == "read" || s == "write")
    {
        out.push("read".to_string());
        out.push("write".to_string());
    }
    out.sort();
    out.dedup();
    out
}

fn normalize_oauth_scopes(scope: &str) -> DomainResult<Vec<String>> {
    const ALLOWED: &[&str] = &[
        "read",
        "write",
        "mcp",
        "issues:read",
        "issues:write",
        "knowledge:read",
        "knowledge:write",
        "plans:read",
        "plans:write",
        "review",
    ];
    let mut scopes = scope
        .split_whitespace()
        .map(ToOwned::to_owned)
        .collect::<Vec<_>>();
    scopes.sort();
    scopes.dedup();
    if scopes.is_empty() {
        scopes.push("read".to_string());
        scopes.push("write".to_string());
    }
    if let Some(unknown) = scopes
        .iter()
        .find(|scope| !ALLOWED.contains(&scope.as_str()))
    {
        return Err(DomainError::validation(format!(
            "Unsupported OAuth scope: {unknown}"
        )));
    }
    Ok(scopes)
}

pub async fn revoke_oauth_token(db: &Database, token: &str) -> DomainResult<()> {
    let hash = sha256_hex(token);
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(
        r#"UPDATE "ApiKey" SET "revokedAt" = $1 WHERE "keyHash" = $2 OR "refreshTokenHash" = $3"#,
    )
    .bind(now)
    .bind(&hash)
    .bind(&hash)
    .execute(tx.conn())
    .await;
    tx.commit().await?;
    Ok(())
}

// --- Password Reset Tokens ---

pub async fn request_password_reset(app: &crate::AppServices, email: &str) -> DomainResult<Value> {
    issue_reset(&app.db, email, Some((&app.secrets, &app.config.base_url))).await?;
    Ok(json!({ "ok": true }))
}

/// Internal one-time issuance for a trusted caller. Never serialize this result publicly.
pub async fn issue_password_reset_token(
    db: &Database,
    email: &str,
) -> DomainResult<Option<String>> {
    issue_reset(db, email, None).await
}

async fn issue_reset(
    db: &Database,
    email: &str,
    delivery: Option<(&crate::SecretStore, &str)>,
) -> DomainResult<Option<String>> {
    let clean = email.trim().to_lowercase();
    let token = random_token(24);
    let hash = sha256_hex(&token);
    let now = now_ms();
    let payload = delivery
        .map(|(store, base)| {
            store.encrypt(
                &json!({"to":clean,"template":"password-reset",
            "resetUrl":format!("{base}/reset/{token}"),"expiresInMinutes":60})
                .to_string(),
            )
        })
        .transpose()?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"DELETE FROM "VerificationToken" WHERE "resetUserId" IS NOT NULL AND "expires"<=$1"#,
    )
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let inserted = sqlx::query(
        r#"INSERT INTO "VerificationToken" ("identifier", "token", "expires", "resetUserId")
           SELECT $1, $2, $3, "id" FROM "User" WHERE lower("email") = $4"#,
    )
    .bind(format!("reset:{clean}"))
    .bind(&hash)
    .bind(now + 3_600_000)
    .bind(&clean)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .rows_affected();
    if inserted == 1
        && let Some(payload) = payload
    {
        sqlx::query(r#"INSERT INTO "ResetDelivery" ("id","tokenHash","payload","nextAttempt") VALUES ($1,$2,$3,$4)"#)
            .bind(new_id()).bind(&hash).bind(payload).bind(now).execute(tx.conn()).await
            .map_err(|e|DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok((inserted == 1).then_some(token))
}

pub async fn complete_password_reset(
    db: &Database,
    raw_token: &str,
    new_password: &str,
) -> DomainResult<()> {
    let hash = sha256_hex(raw_token);
    let now = now_ms();
    let next_pw = hash_password(new_password)?;

    let mut tx = db.begin_write().await?;
    let user_id: Option<String> = sqlx::query_scalar(
        r#"SELECT u."id" FROM "VerificationToken" v JOIN "User" u ON u."id"=v."resetUserId"
           WHERE v."token"=$1 AND v."expires">$2 AND v."identifier"='reset:' || lower(u."email")"#,
    )
    .bind(hash)
    .bind(now)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let user_id =
        user_id.ok_or_else(|| DomainError::validation("Invalid or expired reset token"))?;
    sqlx::query(r#"DELETE FROM "VerificationToken" WHERE "resetUserId"=$1"#)
        .bind(&user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"UPDATE "User" SET "passwordHash" = $1, "passwordChangedAt" = $2, "updatedAt" = $3 WHERE "id" = $4"#,
    )
    .bind(&next_pw)
    .bind(now)
    .bind(now)
    .bind(&user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(r#"DELETE FROM "Session" WHERE "userId" = $1"#)
        .bind(&user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    tx.commit().await?;
    Ok(())
}

// --- Account Profile & Privacy Erasure ---

/// Everything Verk stores about one person, excluding password material, session tokens,
/// credential values, hashes, encrypted payloads, and passkey key material.
pub async fn export_account_data(db: &Database, user_id: &str) -> DomainResult<Value> {
    let user: Option<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<i64>,
        Option<i64>,
        i64,
        Option<String>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "email", "name", "image", "emailVerified", "passwordChangedAt",
               "disabled", "externalId", "createdAt", "updatedAt"
        FROM "User"
        WHERE "id" = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((
        id,
        email,
        name,
        image,
        email_verified,
        password_changed,
        disabled,
        external_id,
        created,
        updated,
    )) = user
    else {
        return Err(DomainError::not_found("User not found"));
    };

    let sessions: Vec<(String, i64)> = sqlx::query_as(
        r#"SELECT "id", "expires" FROM "Session" WHERE "userId" = $1 ORDER BY "expires" DESC"#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let sessions = sessions
        .into_iter()
        .map(|(id, expires)| json!({ "id": id, "expiresAt": ms_to_iso(expires) }))
        .collect::<Vec<_>>();

    let tracked_sessions: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        i64,
        i64,
        i64,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "userAgent", "browser", "os", "deviceType", "ip", "createdAt",
               "lastSeenAt", "expiresAt", "revokedAt"
        FROM "TrackedSession"
        WHERE "userId" = $1
        ORDER BY "lastSeenAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let tracked_sessions = tracked_sessions
        .into_iter()
        .map(
            |(
                id,
                user_agent,
                browser,
                os,
                device_type,
                ip,
                created,
                last_seen,
                expires,
                revoked,
            )| {
                json!({
                    "id": id,
                    "userAgent": user_agent,
                    "browser": browser,
                    "os": os,
                    "deviceType": device_type,
                    "ip": ip,
                    "createdAt": ms_to_iso(created),
                    "lastSeenAt": ms_to_iso(last_seen),
                    "expiresAt": ms_to_iso(expires),
                    "revokedAt": optional_iso(revoked),
                })
            },
        )
        .collect::<Vec<_>>();

    let team_memberships: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT m."id", m."teamId", t."name", t."slug", t."workspaceId", m."role",
               m."guestProjectIds", m."createdAt", m."updatedAt"
        FROM "Membership" m
        JOIN "Team" t ON t."id" = m."teamId"
        WHERE m."userId" = $1
        ORDER BY m."createdAt" ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let team_memberships = team_memberships
        .into_iter()
        .map(
            |(
                id,
                team_id,
                team_name,
                team_slug,
                workspace_id,
                role,
                guest_projects,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "teamId": team_id,
                    "teamName": team_name,
                    "teamSlug": team_slug,
                    "workspaceId": workspace_id,
                    "role": role,
                    "guestProjectIds": parse_redacted_json(&guest_projects, json!([])),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let workspace_memberships: Vec<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
            SELECT wm."id", wm."workspaceId", w."name", w."slug", wm."role", wm."createdAt"
            FROM "WorkspaceMember" wm
            JOIN "Workspace" w ON w."id" = wm."workspaceId"
            WHERE wm."userId" = $1
            ORDER BY wm."createdAt" ASC
            "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let workspace_memberships = workspace_memberships
        .into_iter()
        .map(|(id, workspace_id, name, slug, role, created)| {
            json!({
                "id": id,
                "workspaceId": workspace_id,
                "workspaceName": name,
                "workspaceSlug": slug,
                "role": role,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect::<Vec<_>>();

    let issues: Vec<(
        String,
        String,
        Option<String>,
        i64,
        String,
        String,
        String,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT i."id", t."slug", t."key", i."number", i."title", i."description",
               i."status", i."priority", i."createdAt", i."updatedAt"
        FROM "Issue" i
        JOIN "Team" t ON t."id" = i."teamId"
        WHERE i."creatorId" = $1
        ORDER BY i."createdAt" DESC
        LIMIT 20000
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let issues = issues
        .into_iter()
        .map(
            |(
                id,
                team_slug,
                team_key,
                number,
                title,
                description,
                status,
                priority,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "teamSlug": team_slug,
                    "identifier": format!("{}-{number}", team_key.unwrap_or_default()),
                    "title": title,
                    "description": description,
                    "status": status,
                    "priority": priority,
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let comments: Vec<(
        String,
        String,
        String,
        Option<String>,
        i64,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT c."id", c."issueId", t."slug", t."key", i."number", c."body",
                   c."createdAt", c."updatedAt"
            FROM "Comment" c
            JOIN "Issue" i ON i."id" = c."issueId"
            JOIN "Team" t ON t."id" = i."teamId"
            WHERE c."authorId" = $1
            ORDER BY c."createdAt" DESC
            LIMIT 20000
            "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let comments = comments
        .into_iter()
        .map(
            |(id, issue_id, team_slug, team_key, number, body, created, updated)| {
                json!({
                    "id": id,
                    "issueId": issue_id,
                    "teamSlug": team_slug,
                    "issueIdentifier": format!("{}-{number}", team_key.unwrap_or_default()),
                    "body": body,
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let drafts: Vec<(String, String, String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "title", "fields", "createdAt", "updatedAt"
        FROM "IssueDraft"
        WHERE "userId" = $1
        ORDER BY "updatedAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let drafts = drafts
        .into_iter()
        .map(|(id, team_id, title, fields, created, updated)| {
            json!({
                "id": id,
                "teamId": team_id,
                "title": title,
                "fields": parse_redacted_json(&fields, json!({})),
                "createdAt": ms_to_iso(created),
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect::<Vec<_>>();
    let document_revisions: Vec<(
        String,
        String,
        String,
        String,
        i64,
        String,
        String,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "documentId", "title", "body", "revisionNumber", "kind",
               "changeSource", "changeSummary", "createdAt"
        FROM "DocumentRevision"
        WHERE "authorId" = $1
        ORDER BY "createdAt" DESC
        LIMIT 20000
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let document_revisions = document_revisions
        .into_iter()
        .map(
            |(id, document_id, title, body, revision, kind, source, summary, created)| {
                json!({
                    "id": id,
                    "documentId": document_id,
                    "title": title,
                    "body": body,
                    "revisionNumber": revision,
                    "kind": kind,
                    "changeSource": source,
                    "changeSummary": summary,
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect::<Vec<_>>();
    let document_comments: Vec<(String, String, String, i64, Option<i64>, Option<String>)> =
        sqlx::query_as(
            r#"
            SELECT "id", "documentId", "body", "createdAt", "resolvedAt", "anchor"
            FROM "DocumentComment"
            WHERE "authorId" = $1
            ORDER BY "createdAt" DESC
            LIMIT 20000
            "#,
        )
        .bind(user_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let document_comments = document_comments
        .into_iter()
        .map(|(id, document_id, body, created, resolved, anchor)| {
            json!({
                "id": id,
                "documentId": document_id,
                "body": body,
                "anchor": anchor.and_then(|raw| serde_json::from_str::<Value>(&raw).ok()),
                "createdAt": ms_to_iso(created),
                "resolvedAt": optional_iso(resolved),
            })
        })
        .collect::<Vec<_>>();
    let initiative_updates: Vec<(
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "initiativeId", "body", "health", "editedAt", "archivedAt",
                   "createdAt", "updatedAt"
            FROM "InitiativeUpdate"
            WHERE "authorId" = $1
            ORDER BY "createdAt" DESC
            LIMIT 20000
            "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let initiative_updates = initiative_updates
        .into_iter()
        .map(
            |(id, initiative_id, body, health, edited, archived, created, updated)| {
                json!({
                    "id": id,
                    "initiativeId": initiative_id,
                    "body": body,
                    "health": health,
                    "editedAt": optional_iso(edited),
                    "archivedAt": optional_iso(archived),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let project_updates: Vec<(
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "projectId", "body", "health", "editedAt", "archivedAt",
                   "createdAt", "updatedAt"
            FROM "ProjectUpdate"
            WHERE "authorId" = $1
            ORDER BY "createdAt" DESC
            LIMIT 20000
            "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let project_updates = project_updates
        .into_iter()
        .map(
            |(id, project_id, body, health, edited, archived, created, updated)| {
                json!({
                    "id": id,
                    "projectId": project_id,
                    "body": body,
                    "health": health,
                    "editedAt": optional_iso(edited),
                    "archivedAt": optional_iso(archived),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();

    let notifications: Vec<(
        String,
        String,
        Option<String>,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "issueId", "type", "title", "body", "readAt",
               "snoozedUntil", "archivedAt", "createdAt", "updatedAt"
        FROM "Notification"
        WHERE "userId" = $1
        ORDER BY "createdAt" DESC
        LIMIT 20000
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let notifications = notifications
        .into_iter()
        .map(
            |(
                id,
                team_id,
                issue_id,
                kind,
                title,
                body,
                read,
                snoozed,
                archived,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "teamId": team_id,
                    "issueId": issue_id,
                    "type": kind,
                    "title": title,
                    "body": body,
                    "readAt": optional_iso(read),
                    "snoozedUntil": optional_iso(snoozed),
                    "archivedAt": optional_iso(archived),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": optional_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let notification_preference: Option<(String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "mutedTypes", "emailMuted", "browserMuted", "updatedAt"
        FROM "NotificationPreference"
        WHERE "userId" = $1
        "#,
    )
    .bind(user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let notification_preference =
        notification_preference.map(|(muted, email, browser, updated)| {
            json!({
                "mutedTypes": parse_redacted_json(&muted, json!([])),
                "emailMuted": parse_redacted_json(&email, json!([])),
                "browserMuted": parse_redacted_json(&browser, json!([])),
                "updatedAt": ms_to_iso(updated),
            })
        });
    let workspace_preferences: Vec<(String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "workspaceId", "values", "updatedAt"
        FROM "WorkspaceMemberPreference"
        WHERE "userId" = $1
        ORDER BY "workspaceId" ASC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let workspace_preferences = workspace_preferences
        .into_iter()
        .map(|(workspace_id, values, updated)| {
            json!({
                "workspaceId": workspace_id,
                "values": parse_redacted_json(&values, json!({})),
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect::<Vec<_>>();

    let api_keys: Vec<(
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<String>,
        Option<i64>,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "name", "role", "lastUsedAt", "revokedAt", "oauthAppId",
               "expiresAt", "scopes", "createdAt"
        FROM "ApiKey"
        WHERE "createdById" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let api_keys = api_keys
        .into_iter()
        .map(
            |(
                id,
                team_id,
                name,
                role,
                last_used,
                revoked,
                oauth_app_id,
                expires,
                scopes,
                created,
            )| {
                json!({
                    "id": id,
                    "teamId": team_id,
                    "name": name,
                    "role": role,
                    "oauthAppId": oauth_app_id,
                    "scopes": parse_redacted_json(&scopes, json!([])),
                    "lastUsedAt": optional_iso(last_used),
                    "revokedAt": optional_iso(revoked),
                    "expiresAt": optional_iso(expires),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect::<Vec<_>>();
    let integration_credentials: Vec<(
        String,
        String,
        Option<String>,
        String,
        String,
        i64,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "workspaceId", "teamId", "provider", "name", "keyVersion",
               "lastUsedAt", "rotatedAt", "createdAt", "updatedAt"
        FROM "IntegrationCredential"
        WHERE "createdById" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let integration_credentials = integration_credentials
        .into_iter()
        .map(
            |(
                id,
                workspace_id,
                team_id,
                provider,
                name,
                key_version,
                last_used,
                rotated,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "workspaceId": workspace_id,
                    "teamId": team_id,
                    "provider": provider,
                    "name": name,
                    "keyVersion": key_version,
                    "lastUsedAt": optional_iso(last_used),
                    "rotatedAt": optional_iso(rotated),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let service_accounts: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "workspaceId", "name", "role", "scopes", "allowedTeamIds",
               "allowedSpaceIds", "expiresAt", "lastUsedAt", "revokedAt", "createdAt", "updatedAt"
        FROM "ServiceAccount"
        WHERE "createdById" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let service_accounts = service_accounts
        .into_iter()
        .map(
            |(
                id,
                workspace_id,
                name,
                role,
                scopes,
                teams,
                spaces,
                expires,
                last_used,
                revoked,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "workspaceId": workspace_id,
                    "name": name,
                    "role": role,
                    "scopes": parse_redacted_json(&scopes, json!([])),
                    "allowedTeamIds": parse_redacted_json(&teams, json!([])),
                    "allowedSpaceIds": parse_redacted_json(&spaces, json!([])),
                    "expiresAt": optional_iso(expires),
                    "lastUsedAt": optional_iso(last_used),
                    "revokedAt": optional_iso(revoked),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();
    let oauth_apps: Vec<(
        String,
        Option<String>,
        i64,
        String,
        String,
        String,
        String,
        String,
        String,
        Option<i64>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "teamId", "isDynamic", "name", "clientId", "redirectUris",
               "grantTypes", "responseTypes", "tokenEndpointAuthMethod", "lastUsedAt", "createdAt"
        FROM "OAuthApp"
        WHERE "createdById" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let oauth_apps = oauth_apps
        .into_iter()
        .map(
            |(
                id,
                team_id,
                dynamic,
                name,
                client_id,
                redirects,
                grants,
                responses,
                auth_method,
                last_used,
                created,
            )| {
                json!({
                    "id": id,
                    "teamId": team_id,
                    "isDynamic": dynamic != 0,
                    "name": name,
                    "clientId": client_id,
                    "redirectUris": parse_redacted_json(&redirects, json!([])),
                    "grantTypes": parse_redacted_json(&grants, json!([])),
                    "responseTypes": parse_redacted_json(&responses, json!([])),
                    "authenticationMethod": auth_method,
                    "lastUsedAt": optional_iso(last_used),
                    "createdAt": ms_to_iso(created),
                })
            },
        )
        .collect::<Vec<_>>();
    let two_factor: Option<(Option<i64>, i64)> =
        sqlx::query_as(r#"SELECT "enabledAt", "createdAt" FROM "TwoFactor" WHERE "userId" = $1"#)
            .bind(user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let two_factor = two_factor.map(|(enabled, created)| {
        json!({
            "enabled": enabled.is_some(),
            "enabledAt": optional_iso(enabled),
            "createdAt": ms_to_iso(created),
        })
    });

    let passkeys: Vec<(String, String, String, String, i64, i64, Option<i64>)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "transports", "deviceType", "backedUp", "createdAt", "lastUsedAt"
        FROM "Passkey"
        WHERE "userId" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let passkeys = passkeys
        .into_iter()
        .map(
            |(id, name, transports, device_type, backed_up, created, last_used)| {
                json!({
                    "id": id,
                    "name": name,
                    "transports": parse_redacted_json(&transports, json!([])),
                    "deviceType": device_type,
                    "backedUp": backed_up != 0,
                    "createdAt": ms_to_iso(created),
                    "lastUsedAt": optional_iso(last_used),
                })
            },
        )
        .collect::<Vec<_>>();
    let external_accounts: Vec<(String, String, String, String, Option<i64>, Option<String>)> =
        sqlx::query_as(
            r#"
            SELECT "id", "type", "provider", "providerAccountId", "expires_at", "scope"
            FROM "Account"
            WHERE "userId" = $1
            ORDER BY "provider" ASC
            "#,
        )
        .bind(user_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let external_accounts = external_accounts
        .into_iter()
        .map(
            |(id, kind, provider, provider_account_id, expires, scope)| {
                json!({
                    "id": id,
                    "type": kind,
                    "provider": provider,
                    "providerAccountId": provider_account_id,
                    "expiresAt": optional_iso(expires),
                    "scope": scope,
                })
            },
        )
        .collect::<Vec<_>>();

    let proposals: Vec<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        String,
        String,
        String,
        Option<String>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "workspaceId", "teamId", "proposedById", "reviewedById", "kind",
               "payload", "status", "reason", "baseRevision", "reviewedAt", "appliedAt",
               "createdAt", "updatedAt"
        FROM "ChangeProposal"
        WHERE "proposedById" = $1 OR "reviewedById" = $2
        ORDER BY "createdAt" DESC
        LIMIT 20000
        "#,
    )
    .bind(user_id)
    .bind(user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let proposals = proposals
        .into_iter()
        .map(
            |(
                id,
                workspace_id,
                team_id,
                proposed_by,
                reviewed_by,
                kind,
                payload,
                status,
                reason,
                base_revision,
                reviewed,
                applied,
                created,
                updated,
            )| {
                json!({
                    "id": id,
                    "workspaceId": workspace_id,
                    "teamId": team_id,
                    "relationship": {
                        "proposed": proposed_by.as_deref() == Some(user_id),
                        "reviewed": reviewed_by.as_deref() == Some(user_id),
                    },
                    "kind": kind,
                    "payload": parse_redacted_json(&payload, Value::Null),
                    "status": status,
                    "reason": reason,
                    "baseRevision": base_revision,
                    "reviewedAt": optional_iso(reviewed),
                    "appliedAt": optional_iso(applied),
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect::<Vec<_>>();

    let teams = crate::teams::list_my_teams(db, user_id).await?;
    Ok(json!({
        "exportedAt": ms_to_iso(now_ms()),
        "user": {
            "id": id,
            "email": email,
            "name": name,
            "image": image,
            "emailVerifiedAt": optional_iso(email_verified),
            "passwordChangedAt": optional_iso(password_changed),
            "disabled": disabled != 0,
            "externalId": external_id,
            "createdAt": ms_to_iso(created),
            "updatedAt": ms_to_iso(updated),
        },
        "teams": teams,
        "sessions": sessions,
        "trackedSessions": tracked_sessions,
        "memberships": {
            "teams": team_memberships,
            "workspaces": workspace_memberships,
        },
        "authoredContent": {
            "issues": issues,
            "comments": comments,
            "drafts": drafts,
            "documentRevisions": document_revisions,
            "documentComments": document_comments,
            "initiativeUpdates": initiative_updates,
            "projectUpdates": project_updates,
        },
        "notifications": notifications,
        "notificationPreferences": {
            "global": notification_preference,
            "workspaces": workspace_preferences,
        },
        "credentials": {
            "apiKeys": api_keys,
            "integrationCredentials": integration_credentials,
            "serviceAccounts": service_accounts,
            "oauthApplications": oauth_apps,
            "twoFactor": two_factor,
        },
        "passkeys": passkeys,
        "externalAccounts": external_accounts,
        "proposals": proposals,
    }))
}

pub async fn update_profile(
    db: &Database,
    user_id: &str,
    name: Option<&str>,
    image: Option<&str>,
) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(r#"UPDATE "User" SET "name" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(n)
            .bind(now)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(img) = image {
        sqlx::query(r#"UPDATE "User" SET "image" = $1, "updatedAt" = $2 WHERE "id" = $3"#)
            .bind(img)
            .bind(now)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(json!({ "ok": true, "updatedAt": ms_to_iso(now) }))
}

pub async fn erase_account(
    db: &Database,
    user_id: &str,
    confirmation: &str,
    password: &str,
) -> DomainResult<Value> {
    if confirmation.trim() != "DELETE MY ACCOUNT" {
        return Err(DomainError::validation(
            "Type 'DELETE MY ACCOUNT' to confirm account erasure",
        ));
    }
    let identity: Option<(String, Option<String>)> =
        sqlx::query_as(r#"SELECT "email", "passwordHash" FROM "User" WHERE "id" = $1"#)
            .bind(user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((email, password_hash)) = identity else {
        return Err(DomainError::not_found("User not found"));
    };
    let reauthenticated = match password_hash {
        Some(password_hash) => crate::auth::verify_password(password, &password_hash),
        None => password.trim().eq_ignore_ascii_case(&email),
    };
    if !reauthenticated {
        return Err(DomainError::unauthorized(
            "Current authentication confirmation is invalid",
        ));
    }

    // Serialize the last-owner check with membership removal. Two owners
    // erasing concurrently must never leave a team or workspace ownerless.
    let mut tx = db.begin_write().await?;
    let sole_team_ownerships: Vec<(String,)> = sqlx::query_as(
        r#"
        SELECT t."name"
        FROM "Membership" m
        JOIN "Team" t ON t."id" = m."teamId"
        WHERE m."userId" = $1 AND m."role" = 'OWNER'
          AND NOT EXISTS (
            SELECT 1 FROM "Membership" other JOIN "User" u ON u."id" = other."userId" AND u."disabled" = 0
            WHERE other."teamId" = m."teamId"
              AND other."role" = 'OWNER'
              AND other."userId" <> m."userId"
          )
        ORDER BY t."name"
        "#,
    )
    .bind(user_id)
    .fetch_all(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let sole_workspace_ownerships: Vec<(String,)> = sqlx::query_as(
        r#"
        SELECT w."name"
        FROM "WorkspaceMember" wm
        JOIN "Workspace" w ON w."id" = wm."workspaceId"
        WHERE wm."userId" = $1 AND wm."role" = 'OWNER'
          AND NOT EXISTS (
            SELECT 1 FROM "WorkspaceMember" other JOIN "User" u ON u."id" = other."userId" AND u."disabled" = 0
            WHERE other."workspaceId" = wm."workspaceId"
              AND other."role" = 'OWNER'
              AND other."userId" <> wm."userId"
          )
        ORDER BY w."name"
        "#,
    )
    .bind(user_id)
    .fetch_all(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if !sole_team_ownerships.is_empty() || !sole_workspace_ownerships.is_empty() {
        tx.rollback().await?;
        return Err(DomainError::conflict(
            "Transfer sole team and workspace ownership before erasing this account",
            None,
        ));
    }

    let now = now_ms();

    for table in [
        "OAuthCode",
        "Session",
        "TrackedSession",
        "Account",
        "Passkey",
        "TwoFactor",
    ] {
        let statement = format!(r#"DELETE FROM "{table}" WHERE "userId" = $1"#);
        sqlx::query(&statement)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    sqlx::query(r#"DELETE FROM "ApiKey" WHERE "createdById" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        DELETE FROM "WorkspaceApiKey"
        WHERE "membershipId" IN (SELECT "id" FROM "WorkspaceMember" WHERE "userId" = $1)
        "#,
    )
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(r#"UPDATE "ServiceAccount" SET "revokedAt" = $1, "updatedAt" = $2 WHERE "createdById" = $3 AND "revokedAt" IS NULL"#)
        .bind(now)
        .bind(now)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    for table in [
        "WorkspaceMemberPreference",
        "NotificationPreference",
        "Notification",
        "IssueDraft",
        "Favorite",
        "PendingUpload",
        "IssueSubscription",
        "PlanningSubscription",
        "DocumentView",
        "IssuePresence",
        "IssueReader",
        "CommentReaction",
        "CycleCapacity",
        "AgentRun",
        "Reminder",
        "RecurringIssue",
        "LinearExportRun",
    ] {
        let statement = format!(r#"DELETE FROM "{table}" WHERE "userId" = $1"#);
        sqlx::query(&statement)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    sqlx::query(r#"DELETE FROM "AgentClaim" WHERE "agentUserId" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    for table in ["KnowledgeSpaceGrant", "DocumentGrant"] {
        let statement =
            format!(r#"DELETE FROM "{table}" WHERE "subjectType" = 'USER' AND "subjectId" = $1"#);
        sqlx::query(&statement)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    sqlx::query(r#"DELETE FROM "Membership" WHERE "userId" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(r#"DELETE FROM "WorkspaceMember" WHERE "userId" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        UPDATE "ChangeProposal"
        SET "proposedById" = CASE WHEN "proposedById" = $1 THEN NULL ELSE "proposedById" END,
            "reviewedById" = CASE WHEN "reviewedById" = $2 THEN NULL ELSE "reviewedById" END,
            "updatedAt" = $3
        WHERE "proposedById" = $4 OR "reviewedById" = $5
        "#,
    )
    .bind(user_id)
    .bind(user_id)
    .bind(now)
    .bind(user_id)
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        UPDATE "ExternalIdentity"
        SET "userId" = CASE WHEN "userId" = $1 THEN NULL ELSE "userId" END,
            "matchedById" = CASE WHEN "matchedById" = $2 THEN NULL ELSE "matchedById" END,
            "updatedAt" = $3
        WHERE "userId" = $4 OR "matchedById" = $5
        "#,
    )
    .bind(user_id)
    .bind(user_id)
    .bind(now)
    .bind(user_id)
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(r#"UPDATE "OAuthApp" SET "createdById" = NULL WHERE "createdById" = $1"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"UPDATE "AuditLog" SET "actorLabel" = 'Deleted User', "metadata" = NULL WHERE "actorId" = $1"#,
    )
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    for table in ["SavedView", "InsightReport", "Dashboard"] {
        let delete_statement =
            format!(r#"DELETE FROM "{table}" WHERE "ownerId" = $1 AND "shared" = 0"#);
        sqlx::query(&delete_statement)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        let anonymize_statement =
            format!(r#"UPDATE "{table}" SET "ownerId" = NULL WHERE "ownerId" = $1"#);
        sqlx::query(&anonymize_statement)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    sqlx::query(r#"DELETE FROM "VerificationToken" WHERE "identifier" IN ($1, $2)"#)
        .bind(&email)
        .bind(format!("reset:{}", email.to_lowercase()))
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"
        UPDATE "User"
        SET "email" = $1, "name" = 'Deleted User', "image" = NULL,
            "emailVerified" = NULL, "passwordHash" = NULL, "passwordChangedAt" = NULL,
            "externalId" = NULL, "disabled" = 1, "updatedAt" = $2
        WHERE "id" = $3
        "#,
    )
    .bind(format!("deleted-{user_id}@invalid"))
    .bind(now)
    .bind(user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({
        "erased": true,
        "identity": "anonymized",
        "retainedRecords": [
            "authored content attributed to Deleted User",
            "organization-owned resources created by the account",
            "redacted audit history"
        ]
    }))
}
