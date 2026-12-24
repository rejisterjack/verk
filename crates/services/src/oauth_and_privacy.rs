use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::auth::hash_password;

// --- OAuth 2.0 Apps, Authorization Codes & PKCE Token Exchange ---

pub async fn list_oauth_apps(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, String, String, String, i64, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "clientId", "redirectUris", "isDynamic", "lastUsedAt", "createdAt"
        FROM "OAuthApp"
        WHERE "teamId" = ? OR "isDynamic" = 1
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

pub async fn issue_oauth_code(
    db: &Database,
    principal: &Principal,
    client_id: &str,
    redirect_uri: &str,
    code_challenge: &str,
    scope: &str,
    team_id: &str,
) -> DomainResult<String> {
    let app_row: Option<(String, String)> =
        sqlx::query_as(r#"SELECT "id", "redirectUris" FROM "OAuthApp" WHERE "clientId" = ?"#)
            .bind(client_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((app_id, uris_json)) = app_row else {
        return Err(DomainError::not_found("Unknown OAuth client_id"));
    };
    let allowed: Vec<String> = serde_json::from_str(&uris_json).unwrap_or_default();
    if !allowed.iter().any(|u| u == redirect_uri) {
        return Err(DomainError::validation(
            "redirect_uri does not match registered URIs",
        ));
    }

    let raw_code = random_token(24);
    let hash = sha256_hex(&raw_code);
    let expires = now_ms() + 10 * 60_000;

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "OAuthCode"
            ("codeHash", "appId", "userId", "redirectUri", "codeChallenge", "scope", "teamId", "expiresAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&hash)
    .bind(&app_id)
    .bind(&principal.user_id)
    .bind(redirect_uri)
    .bind(code_challenge)
    .bind(scope)
    .bind(team_id)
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
        WHERE "codeHash" = ?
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
    let _ = sqlx::query(r#"DELETE FROM "OAuthCode" WHERE "codeHash" = ?"#)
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

    let access_token = format!("verk_oa_{}", random_token(24));
    let refresh_token = format!("verk_rt_{}", random_token(24));
    let access_hash = sha256_hex(&access_token);
    let refresh_hash = sha256_hex(&refresh_token);
    let prefix = access_token.chars().take(14).collect::<String>();
    let access_exp = now + 24 * 60 * 60 * 1000;
    let refresh_exp = now + 30 * 86_400_000;

    sqlx::query(
        r#"
        INSERT INTO "ApiKey"
            ("id", "teamId", "name", "keyHash", "prefix", "role", "createdById",
             "oauthAppId", "expiresAt", "refreshTokenHash", "refreshExpiresAt", "createdAt")
        VALUES (?, ?, 'OAuth Token', ?, ?, 'MEMBER', ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(new_id())
    .bind(&tid)
    .bind(&access_hash)
    .bind(&prefix)
    .bind(&user_id)
    .bind(&app_id)
    .bind(access_exp)
    .bind(&refresh_hash)
    .bind(refresh_exp)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    tx.commit().await?;

    Ok(json!({
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "Bearer",
        "expires_in": 86400,
        "scope": scope,
    }))
}

pub async fn revoke_oauth_token(db: &Database, token: &str) -> DomainResult<()> {
    let hash = sha256_hex(token);
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(
        r#"UPDATE "ApiKey" SET "revokedAt" = ? WHERE "keyHash" = ? OR "refreshTokenHash" = ?"#,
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

pub async fn request_password_reset(db: &Database, email: &str) -> DomainResult<Value> {
    let clean = email.trim().to_lowercase();
    let user_exists: Option<(String,)> =
        sqlx::query_as(r#"SELECT "id" FROM "User" WHERE lower("email") = ?"#)
            .bind(&clean)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    if user_exists.is_none() {
        // Never reveal whether an email exists
        return Ok(json!({ "ok": true }));
    }

    let token = random_token(24);
    let hash = sha256_hex(&token);
    let expires = now_ms() + 60 * 60 * 1000;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "VerificationToken" ("identifier", "token", "expires") VALUES (?, ?, ?)"#,
    )
    .bind(format!("reset:{clean}"))
    .bind(&hash)
    .bind(expires)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({ "ok": true, "localResetToken": token }))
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
    let row: Option<(String, i64)> = sqlx::query_as(
        r#"SELECT "identifier", "expires" FROM "VerificationToken" WHERE "token" = ?"#,
    )
    .bind(&hash)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((ident, expires)) = row else {
        return Err(DomainError::validation("Invalid or expired reset token"));
    };
    let _ = sqlx::query(r#"DELETE FROM "VerificationToken" WHERE "token" = ?"#)
        .bind(&hash)
        .execute(tx.conn())
        .await;

    if expires <= now {
        tx.commit().await?;
        return Err(DomainError::validation("Reset token expired"));
    }
    let Some(email) = ident.strip_prefix("reset:") else {
        tx.commit().await?;
        return Err(DomainError::validation("Invalid reset token"));
    };

    sqlx::query(
        r#"UPDATE "User" SET "passwordHash" = ?, "passwordChangedAt" = ?, "updatedAt" = ? WHERE lower("email") = ?"#,
    )
    .bind(&next_pw)
    .bind(now)
    .bind(now)
    .bind(email)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    tx.commit().await?;
    Ok(())
}

// --- Account Profile & Privacy Erasure ---

pub async fn update_profile(
    db: &Database,
    user_id: &str,
    name: Option<&str>,
    image: Option<&str>,
) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(r#"UPDATE "User" SET "name" = ?, "updatedAt" = ? WHERE "id" = ?"#)
            .bind(n)
            .bind(now)
            .bind(user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(img) = image {
        sqlx::query(r#"UPDATE "User" SET "image" = ?, "updatedAt" = ? WHERE "id" = ?"#)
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

pub async fn erase_account(db: &Database, user_id: &str, confirmation: &str) -> DomainResult<()> {
    if confirmation.trim() != "DELETE MY ACCOUNT" {
        return Err(DomainError::validation(
            "Type 'DELETE MY ACCOUNT' to confirm account erasure",
        ));
    }
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(r#"DELETE FROM "Session" WHERE "userId" = ?"#)
        .bind(user_id)
        .execute(tx.conn())
        .await;
    sqlx::query(r#"DELETE FROM "User" WHERE "id" = ?"#)
        .bind(user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}
