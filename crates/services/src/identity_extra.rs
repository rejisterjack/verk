use rand::Rng;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::auth::verify_totp_step;
use crate::secrets::SecretStore;

const B32_ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

fn generate_base32_secret(len: usize) -> String {
    let mut rng = rand::rng();
    (0..len)
        .map(|_| {
            let idx = rng.random_range(0..B32_ALPHABET.len());
            B32_ALPHABET[idx] as char
        })
        .collect()
}

/// Step 1 of enabling TOTP 2FA: creates a pending secret and returns the `otpauth://` URI.
pub async fn begin_two_factor(db: &Database, principal: &Principal) -> DomainResult<Value> {
    let secret = generate_base32_secret(32);
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "TwoFactor" ("userId", "secret", "recoveryHashes", "enabledAt", "createdAt")
        VALUES ($1, $2, '[]', NULL, $3)
        ON CONFLICT ("userId") DO UPDATE SET "secret" = excluded."secret", "enabledAt" = NULL
        "#,
    )
    .bind(&principal.user_id)
    .bind(&secret)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let otpauth = format!(
        "otpauth://totp/Verk:{}?secret={secret}&issuer=Verk",
        principal.email
    );
    Ok(json!({ "secret": secret, "otpauthUrl": otpauth }))
}

/// Step 2 of enabling 2FA: verifies the first 6-digit TOTP code and returns one-time recovery codes.
pub async fn confirm_two_factor(
    db: &Database,
    principal: &Principal,
    code: &str,
) -> DomainResult<Value> {
    let row: Option<(String,)> =
        sqlx::query_as(r#"SELECT "secret" FROM "TwoFactor" WHERE "userId" = $1"#)
            .bind(&principal.user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((secret,)) = row else {
        return Err(DomainError::validation("Start 2FA setup first"));
    };
    let Some(step) = verify_totp_step(&secret, code) else {
        return Err(DomainError::validation(
            "Invalid 6-digit authenticator code",
        ));
    };

    let recovery_codes: Vec<String> = (0..8)
        .map(|_| format!("{}-{}", random_token(2), random_token(2)))
        .collect();
    let hashes: Vec<String> = recovery_codes.iter().map(|c| sha256_hex(c)).collect();
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "TwoFactor" SET "enabledAt" = $1, "recoveryHashes" = $2, "lastStep" = $3 WHERE "userId" = $4"#,
    )
    .bind(now)
    .bind(serde_json::to_string(&hashes).unwrap_or_else(|_| "[]".to_string()))
    .bind(step)
    .bind(&principal.user_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({ "enabled": true, "recoveryCodes": recovery_codes }))
}

pub async fn disable_two_factor(db: &Database, principal: &Principal) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "TwoFactor" WHERE "userId" = $1"#)
        .bind(&principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(())
}

// --- OAuth 2.0 Dynamic Client Registration (MCP clients) ---

pub async fn register_oauth_client(
    db: &Database,
    name: &str,
    redirect_uris: Vec<String>,
) -> DomainResult<Value> {
    if redirect_uris.len() > 32
        || redirect_uris
            .iter()
            .any(|uri| !crate::oauth_and_privacy::valid_callback(uri))
    {
        return Err(DomainError::validation(
            "Use an HTTPS callback or a loopback HTTP listener with a port.",
        ));
    }
    if redirect_uris.is_empty() {
        return Err(DomainError::validation(
            "At least one redirect_uri is required",
        ));
    }
    let id = new_id();
    let client_id = format!("verk_client_{}", random_token(12));
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "OAuthApp"
            ("id", "isDynamic", "name", "clientId", "redirectUris", "tokenEndpointAuthMethod", "createdAt")
        VALUES ($1, 1, $2, $3, $4, 'none', $5)
        "#,
    )
    .bind(&id)
    .bind(name.trim())
    .bind(&client_id)
    .bind(serde_json::to_string(&redirect_uris).unwrap_or_else(|_| "[]".to_string()))
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({
        "client_id": client_id,
        "client_name": name.trim(),
        "redirect_uris": redirect_uris,
        "token_endpoint_auth_method": "none",
        "grant_types": ["authorization_code", "refresh_token"],
        "response_types": ["code"],
    }))
}

// --- Encrypted Integration Credential Vault ---

pub async fn store_integration_credential(
    db: &Database,
    secrets: &SecretStore,
    actor: &TeamActor,
    provider: &str,
    name: &str,
    plaintext_secret: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let encrypted = secrets.encrypt(plaintext_secret)?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "IntegrationCredential"
            ("id", "workspaceId", "teamId", "provider", "name", "ciphertext", "iv", "authTag",
             "keyVersion", "createdById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'embedded', 'embedded', 1, $7, $8, $9)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(provider.trim())
    .bind(name.trim())
    .bind(&encrypted)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "provider": provider.trim(),
        "name": name.trim(),
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn list_integration_credentials(
    db: &Database,
    actor: &TeamActor,
) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, String, String, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "name", "lastUsedAt", "createdAt"
        FROM "IntegrationCredential"
        WHERE "workspaceId" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Never return ciphertext or plaintext values
    Ok(rows
        .into_iter()
        .map(|(id, provider, name, last_used, created)| {
            json!({
                "id": id,
                "provider": provider,
                "name": name,
                "lastUsedAt": last_used.map(ms_to_iso),
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

/// Public Customer Progress lookup by bearer share token (`POST /api/customer-progress`).
pub async fn lookup_customer_progress(db: &Database, token: &str) -> DomainResult<Value> {
    progress(db, token, None).await
}
pub async fn progress(db: &Database, token: &str, permission: Option<bool>) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let (id,body,status,issue,project,mut enabled):(String,String,String,Option<String>,Option<String>,bool)=sqlx::query_as(
        r#"SELECT r.id,r.body,r.status,i.status,p.status,r."updatesEnabled"<>0 FROM "CustomerRequest" r JOIN "Customer" c ON c.id=r."customerId"
         LEFT JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=c."teamId" AND i.visibility='TEAM' AND i."archivedAt" IS NULL
         LEFT JOIN "Project" p ON p.id=r."projectId" AND p."teamId"=c."teamId" AND p."archivedAt" IS NULL
         WHERE r."shareDigest"=$1 AND r."archivedAt" IS NULL AND c."archivedAt" IS NULL AND (r."shareExpiresAt" IS NULL OR r."shareExpiresAt">$2)
         AND (r."issueId" IS NULL OR (i.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)))
         AND (r."projectId" IS NULL OR p.id IS NOT NULL)"#)
        .bind(sha256_hex(token)).bind(now).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?.ok_or_else(||DomainError::not_found("Progress link expired or revoked"))?;
    if let Some(value) = permission
        && value != enabled
    {
        sqlx::query(r#"UPDATE "CustomerRequest" SET "updatesEnabled"=$1,revision=revision+1,"updatedAt"=$2 WHERE id=$3"#)
            .bind(i64::from(value)).bind(now).bind(&id).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        enabled = value;
    }
    let updates:Vec<(String,String,i64)>=sqlx::query_as(r#"SELECT status,body,"createdAt" FROM "CustomerRequestUpdate" WHERE "requestId"=$1 AND published=1 AND "withdrawnAt" IS NULL ORDER BY "createdAt" DESC,id DESC LIMIT 100"#)
      .bind(&id).fetch_all(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(
        json!({"id":id,"body":body,"status":status,"issueStatus":issue,"projectStatus":project,"updatesEnabled":enabled,
       "updates":updates.into_iter().map(|(status,body,created)|json!({"body":body,"status":status,"createdAt":ms_to_iso(created)})).collect::<Vec<_>>() }),
    )
}
