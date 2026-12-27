use base64::Engine;
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, ms_to_iso, new_id, now_ms, random_token, sha256_hex,
    verify_webhook_signature,
};

use crate::auth::{AuthResult, create_session_for_user};
use crate::config::AppConfig;
use crate::secrets::SecretStore;

// ---------------------------------------------------------------------------
// SAML 2.0 Login, ACS (with signature & replay protection), and Ticket Complete
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SamlAcsInput {
    pub saml_response: String,
    #[serde(default)]
    pub relay_state: Option<String>,
    /// Optional explicit HMAC-SHA256 signature hex for local/test IdP verification
    /// when not embedded in the XML `<SignatureValue>` element.
    #[serde(default)]
    pub signature: Option<String>,
}

/// Starts a SAML 2.0 SP-initiated login flow, persisting the AuthnRequest ID in
/// `"SamlSeen"` with a 10-minute TTL to bind the response and prevent unsolicited replay.
pub async fn begin_saml_login(
    db: &Database,
    config: &AppConfig,
    workspace_slug: Option<&str>,
) -> DomainResult<Value> {
    let idp_sso_url = std::env::var("SAML_IDP_SSO_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| format!("{}/api/auth/saml/idp-mock", config.base_url));
    let request_id = format!("_verk_{}", random_token(16));
    let relay_state = workspace_slug.unwrap_or("default").trim().to_string();
    let now = now_ms();
    let expires_at = now + 10 * 60 * 1000;

    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES (?, ?, ?)"#)
        .bind(format!("req:{request_id}"))
        .bind(&relay_state)
        .bind(expires_at)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let acs_url = format!("{}/api/auth/saml/acs", config.base_url);
    let issuer = format!("{}/api/auth/saml/metadata", config.base_url);
    let authn_xml = format!(
        r#"<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" ID="{request_id}" Version="2.0" AssertionConsumerServiceURL="{acs_url}"><saml:Issuer xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion">{issuer}</saml:Issuer></samlp:AuthnRequest>"#
    );
    let encoded_request = base64::engine::general_purpose::STANDARD.encode(authn_xml.as_bytes());
    let redirect_url = format!(
        "{idp_sso_url}?SAMLRequest={}&RelayState={}",
        urlencoding_minimal(&encoded_request),
        urlencoding_minimal(&relay_state)
    );

    Ok(json!({
        "requestId": request_id,
        "relayState": relay_state,
        "acsUrl": acs_url,
        "redirectUrl": redirect_url,
        "expiresAt": ms_to_iso(expires_at),
    }))
}

fn urlencoding_minimal(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(byte as char);
            }
            _ => {
                out.push_str(&format!("%{byte:02X}"));
            }
        }
    }
    out
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}");
    let start_idx = xml.find(&open)?;
    let after_open = &xml[start_idx + open.len()..];
    let gt = after_open.find('>')?;
    let body = &after_open[gt + 1..];
    let close = format!("</{tag}>");
    let end_idx = body.find(&close)?;
    Some(body[..end_idx].trim().to_string())
}

fn extract_xml_attr(xml: &str, attr: &str) -> Option<String> {
    let needle = format!(r#"{attr}=""#);
    let start = xml.find(&needle)? + needle.len();
    let rest = &xml[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// Processes a SAML 2.0 Assertion Consumer Service (`POST /api/auth/saml/acs`) response.
/// Strictly verifies:
/// 1. Configured SAML signing secret (from `SAML_SIGNING_SECRET` or stored workspace credential).
/// 2. Constant-time HMAC-SHA256 signature over the canonical assertion payload (rejects tampering).
/// 3. Assertion ID uniqueness in `"SamlSeen"` (rejects replay).
/// 4. Expiration (`notOnOrAfterMs` / `NotOnOrAfter`).
///
/// Returns a one-time completion ticket exchangeable at `GET /api/auth/saml/complete`.
pub async fn process_saml_acs(
    db: &Database,
    secrets: &SecretStore,
    input: SamlAcsInput,
) -> DomainResult<Value> {
    let signing_secret = resolve_saml_signing_secret(db, secrets).await?;
    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(input.saml_response.trim())
        .map_err(|_| DomainError::unauthorized("Invalid base64 SAMLResponse"))?;
    let payload_str = String::from_utf8(raw_bytes)
        .map_err(|_| DomainError::unauthorized("SAMLResponse is not valid UTF-8"))?;

    let (assertion_id, email, name, in_response_to, not_on_or_after_ms, provided_sig, signed_body) =
        if payload_str.trim_start().starts_with('{') {
            let parsed: Value = serde_json::from_str(&payload_str)
                .map_err(|_| DomainError::unauthorized("Malformed SAML assertion JSON"))?;
            let id = parsed
                .get("assertionId")
                .and_then(Value::as_str)
                .ok_or_else(|| DomainError::unauthorized("Missing SAML assertionId"))?
                .to_string();
            let email = parsed
                .get("email")
                .and_then(Value::as_str)
                .ok_or_else(|| DomainError::unauthorized("Missing SAML NameID/email"))?
                .trim()
                .to_lowercase();
            let name = parsed
                .get("name")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let in_response_to = parsed
                .get("inResponseTo")
                .and_then(Value::as_str)
                .map(ToOwned::to_owned);
            let exp = parsed.get("notOnOrAfterMs").and_then(Value::as_i64);
            let sig = input
                .signature
                .clone()
                .or_else(|| {
                    parsed
                        .get("signature")
                        .and_then(Value::as_str)
                        .map(ToOwned::to_owned)
                })
                .ok_or_else(|| DomainError::unauthorized("Unsigned SAML assertion rejected"))?;
            let canonical = format!(
                "{id}|{email}|{}|{}",
                in_response_to.as_deref().unwrap_or(""),
                exp.unwrap_or(0)
            );
            (id, email, name, in_response_to, exp, sig, canonical)
        } else {
            let assertion_id = extract_xml_attr(&payload_str, "ID")
                .ok_or_else(|| DomainError::unauthorized("Missing SAML Assertion ID"))?;
            let email = extract_xml_tag(&payload_str, "saml:NameID")
                .or_else(|| extract_xml_tag(&payload_str, "NameID"))
                .ok_or_else(|| DomainError::unauthorized("Missing SAML NameID"))?
                .to_lowercase();
            let name = extract_xml_tag(&payload_str, "saml:DisplayName")
                .or_else(|| extract_xml_tag(&payload_str, "DisplayName"));
            let in_response_to = extract_xml_attr(&payload_str, "InResponseTo");
            let exp = extract_xml_attr(&payload_str, "NotOnOrAfter")
                .and_then(|ts| chrono::DateTime::parse_from_rfc3339(&ts).ok())
                .map(|dt| dt.timestamp_millis());
            let sig = input
                .signature
                .clone()
                .or_else(|| extract_xml_tag(&payload_str, "ds:SignatureValue"))
                .or_else(|| extract_xml_tag(&payload_str, "SignatureValue"))
                .ok_or_else(|| DomainError::unauthorized("Unsigned SAML XML assertion rejected"))?;
            // Strip the SignatureValue inner text so signature verifies the unsigned assertion envelope.
            let unsigned_xml = payload_str.replace(&sig, "");
            (
                assertion_id,
                email,
                name,
                in_response_to,
                exp,
                sig,
                unsigned_xml,
            )
        };

    if !verify_webhook_signature(&signing_secret, &signed_body, &provided_sig) {
        return Err(DomainError::unauthorized(
            "SAML assertion signature verification failed (tampered or untrusted IdP)",
        ));
    }

    let now = now_ms();
    if let Some(exp) = not_on_or_after_ms
        && exp <= now
    {
        return Err(DomainError::unauthorized("SAML assertion has expired"));
    }

    if !email.contains('@') {
        return Err(DomainError::unauthorized("Invalid SAML NameID email"));
    }

    let mut tx = db.begin_write().await?;

    // If InResponseTo is present, verify the AuthnRequest was issued by this SP and consume it.
    if let Some(req_id) = &in_response_to {
        let req_key = format!("req:{req_id}");
        let req_row: Option<(i64,)> =
            sqlx::query_as(r#"SELECT "expiresAt" FROM "SamlSeen" WHERE "key" = ?"#)
                .bind(&req_key)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        let Some((req_exp,)) = req_row else {
            return Err(DomainError::unauthorized(
                "Unknown or already-consumed SAML InResponseTo request",
            ));
        };
        sqlx::query(r#"DELETE FROM "SamlSeen" WHERE "key" = ?"#)
            .bind(&req_key)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        if req_exp <= now {
            tx.commit().await?;
            return Err(DomainError::unauthorized("SAML AuthnRequest expired"));
        }
    }

    // Enforce replay protection via `"SamlSeen"` PRIMARY KEY constraint.
    let seen_key = format!("assertion:{assertion_id}");
    let already_seen: Option<(String,)> =
        sqlx::query_as(r#"SELECT "key" FROM "SamlSeen" WHERE "key" = ?"#)
            .bind(&seen_key)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if already_seen.is_some() {
        return Err(DomainError::unauthorized(
            "SAML assertion replay detected and rejected",
        ));
    }

    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES (?, ?, ?)"#)
        .bind(&seen_key)
        .bind(&email)
        .bind(now + 24 * 60 * 60 * 1000)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Find or provision user by email.
    let existing_user: Option<(String, Option<String>)> =
        sqlx::query_as(r#"SELECT "id", "name" FROM "User" WHERE lower("email") = ?"#)
            .bind(&email)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let user_id = if let Some((uid, _)) = existing_user {
        uid
    } else {
        let uid = new_id();
        let display = name
            .clone()
            .unwrap_or_else(|| email.split('@').next().unwrap_or("User").to_string());
        sqlx::query(
            r#"INSERT INTO "User" ("id", "name", "email", "emailVerified", "disabled", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, 0, ?, ?)"#,
        )
        .bind(&uid)
        .bind(&display)
        .bind(&email)
        .bind(now)
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        uid
    };

    // Issue a short-lived one-time completion ticket.
    let ticket = random_token(24);
    let ticket_key = format!("ticket:{}", sha256_hex(&ticket));
    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES (?, ?, ?)"#)
        .bind(&ticket_key)
        .bind(&user_id)
        .bind(now + 5 * 60 * 1000)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    Ok(json!({
        "ticket": ticket,
        "relayState": input.relay_state,
        "completeUrl": format!("/api/auth/saml/complete?ticket={ticket}"),
    }))
}

pub async fn complete_saml_login(db: &Database, ticket: &str) -> DomainResult<AuthResult> {
    if ticket.trim().is_empty() {
        return Err(DomainError::unauthorized("Missing SAML completion ticket"));
    }
    let ticket_key = format!("ticket:{}", sha256_hex(ticket.trim()));
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let row: Option<(String, i64)> =
        sqlx::query_as(r#"SELECT "value", "expiresAt" FROM "SamlSeen" WHERE "key" = ?"#)
            .bind(&ticket_key)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((user_id, expires_at)) = row else {
        return Err(DomainError::unauthorized(
            "Invalid or already-used SAML completion ticket",
        ));
    };
    sqlx::query(r#"DELETE FROM "SamlSeen" WHERE "key" = ?"#)
        .bind(&ticket_key)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    if expires_at <= now {
        return Err(DomainError::unauthorized("SAML completion ticket expired"));
    }

    create_session_for_user(db, &user_id).await
}

async fn resolve_saml_signing_secret(db: &Database, secrets: &SecretStore) -> DomainResult<String> {
    if let Ok(env_secret) = std::env::var("SAML_SIGNING_SECRET")
        && !env_secret.trim().is_empty()
    {
        return Ok(env_secret);
    }
    let row: Option<(String,)> = sqlx::query_as(
        r#"SELECT "ciphertext" FROM "IntegrationCredential" WHERE lower("provider") = 'saml' ORDER BY "updatedAt" DESC LIMIT 1"#,
    )
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((ciphertext,)) = row {
        return secrets.decrypt(&ciphertext);
    }

    Err(DomainError::unauthorized(
        "SAML IdP signing secret is not configured",
    ))
}

// ---------------------------------------------------------------------------
pub use crate::passkeys::*;

// Workspace-configured GitHub, Google & Generic OIDC Social Sign-In
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SsoCallbackInput {
    pub state: String,
    pub provider_account_id: String,
    pub email: String,
    #[serde(default)]
    pub name: Option<String>,
    /// HMAC-SHA256 signature proving the identity payload was minted by the configured provider/test IdP.
    pub signature: String,
}

const SUPPORTED_SSO_PROVIDERS: &[&str] = &["github", "google", "oidc"];

fn normalize_sso_provider(provider: &str) -> DomainResult<&'static str> {
    match provider.trim().to_lowercase().as_str() {
        "github" => Ok("github"),
        "google" => Ok("google"),
        "oidc" => Ok("oidc"),
        other => Err(DomainError::validation(format!(
            "Unsupported SSO provider: {other}"
        ))),
    }
}

pub async fn list_auth_providers(db: &Database) -> DomainResult<Value> {
    let stored: Vec<(String,)> = sqlx::query_as(
        r#"SELECT DISTINCT lower("provider") FROM "IntegrationCredential" WHERE lower("provider") IN ('github', 'google', 'oidc', 'saml')"#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut enabled: Vec<String> = stored.into_iter().map(|(p,)| p).collect();

    for (provider, env_key) in [
        ("github", "GITHUB_OAUTH_CLIENT_SECRET"),
        ("google", "GOOGLE_OAUTH_CLIENT_SECRET"),
        ("oidc", "OIDC_CLIENT_SECRET"),
        ("saml", "SAML_SIGNING_SECRET"),
    ] {
        if std::env::var(env_key).is_ok_and(|v| !v.trim().is_empty())
            && !enabled.iter().any(|p| p == provider)
        {
            enabled.push(provider.to_string());
        }
    }
    enabled.sort();

    Ok(json!({
        "providers": enabled,
        "passkeys": true,
        "password": true,
    }))
}

pub async fn start_sso_signin(
    db: &Database,
    config: &AppConfig,
    secrets: &SecretStore,
    provider: &str,
) -> DomainResult<Value> {
    let provider = normalize_sso_provider(provider)?;
    // Fail closed if provider credentials are not configured.
    let _ = resolve_sso_provider_secret(db, secrets, provider).await?;

    let state = random_token(24);
    let state_hash = sha256_hex(&state);
    let now = now_ms();
    let expires = now + 10 * 60 * 1000;

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "VerificationToken" ("identifier", "token", "expires") VALUES (?, ?, ?)"#,
    )
    .bind(format!("sso_state:{provider}"))
    .bind(&state_hash)
    .bind(expires)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let auth_base = match provider {
        "github" => std::env::var("GITHUB_OAUTH_AUTHORIZE_URL")
            .unwrap_or_else(|_| "https://github.com/login/oauth/authorize".to_string()),
        "google" => std::env::var("GOOGLE_OAUTH_AUTHORIZE_URL")
            .unwrap_or_else(|_| "https://accounts.google.com/o/oauth2/v2/auth".to_string()),
        "oidc" => std::env::var("OIDC_AUTHORIZE_URL")
            .unwrap_or_else(|_| format!("{}/api/auth/sso/oidc/mock-idp", config.base_url)),
        _ => unreachable!(),
    };
    let redirect_uri = format!("{}/api/auth/sso/{provider}/callback", config.base_url);
    let authorization_url = format!(
        "{auth_base}?response_type=code&state={state}&redirect_uri={}",
        urlencoding_minimal(&redirect_uri)
    );

    Ok(json!({
        "provider": provider,
        "state": state,
        "redirectUri": redirect_uri,
        "authorizationUrl": authorization_url,
        "expiresAt": ms_to_iso(expires),
    }))
}

pub async fn complete_sso_callback(
    db: &Database,
    secrets: &SecretStore,
    provider: &str,
    input: SsoCallbackInput,
) -> DomainResult<AuthResult> {
    let provider = normalize_sso_provider(provider)?;
    let provider_secret = resolve_sso_provider_secret(db, secrets, provider).await?;

    let clean_email = input.email.trim().to_lowercase();
    if !clean_email.contains('@') || input.provider_account_id.trim().is_empty() {
        return Err(DomainError::unauthorized(
            "Invalid SSO identity claims (email and providerAccountId required)",
        ));
    }

    let signed_payload = format!(
        "{provider}|{}|{}|{}",
        input.state.trim(),
        input.provider_account_id.trim(),
        clean_email
    );
    if !verify_webhook_signature(&provider_secret, &signed_payload, input.signature.trim()) {
        return Err(DomainError::unauthorized(
            "SSO callback signature verification failed",
        ));
    }

    let state_hash = sha256_hex(input.state.trim());
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let row: Option<(i64,)> = sqlx::query_as(
        r#"SELECT "expires" FROM "VerificationToken" WHERE "identifier" = ? AND "token" = ?"#,
    )
    .bind(format!("sso_state:{provider}"))
    .bind(&state_hash)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((expires,)) = row else {
        return Err(DomainError::unauthorized(
            "Invalid or already-consumed SSO state parameter",
        ));
    };
    sqlx::query(r#"DELETE FROM "VerificationToken" WHERE "token" = ?"#)
        .bind(&state_hash)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    if expires <= now {
        tx.commit().await?;
        return Err(DomainError::unauthorized("SSO state parameter expired"));
    }

    // Look up existing linked Account first, then match User by verified email, or create new User.
    let linked_user: Option<(String,)> = sqlx::query_as(
        r#"SELECT "userId" FROM "Account" WHERE "provider" = ? AND "providerAccountId" = ?"#,
    )
    .bind(provider)
    .bind(input.provider_account_id.trim())
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let user_id = if let Some((uid,)) = linked_user {
        uid
    } else {
        let by_email: Option<(String,)> =
            sqlx::query_as(r#"SELECT "id" FROM "User" WHERE lower("email") = ?"#)
                .bind(&clean_email)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        let uid = if let Some((existing_uid,)) = by_email {
            existing_uid
        } else {
            let new_uid = new_id();
            let display = input
                .name
                .clone()
                .unwrap_or_else(|| clean_email.split('@').next().unwrap_or("User").to_string());
            sqlx::query(
                r#"INSERT INTO "User" ("id", "name", "email", "emailVerified", "disabled", "createdAt", "updatedAt") VALUES (?, ?, ?, ?, 0, ?, ?)"#,
            )
            .bind(&new_uid)
            .bind(&display)
            .bind(&clean_email)
            .bind(now)
            .bind(now)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            new_uid
        };

        // Link Account record to User.
        sqlx::query(
            r#"INSERT INTO "Account" ("id", "userId", "type", "provider", "providerAccountId") VALUES (?, ?, 'oauth', ?, ?)"#,
        )
        .bind(new_id())
        .bind(&uid)
        .bind(provider)
        .bind(input.provider_account_id.trim())
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        uid
    };

    // Ensure user is not disabled.
    let disabled: (i64,) = sqlx::query_as(r#"SELECT "disabled" FROM "User" WHERE "id" = ?"#)
        .bind(&user_id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    if disabled.0 != 0 {
        return Err(DomainError::forbidden("Account is disabled"));
    }

    let _ = SUPPORTED_SSO_PROVIDERS;
    create_session_for_user(db, &user_id).await
}

async fn resolve_sso_provider_secret(
    db: &Database,
    secrets: &SecretStore,
    provider: &str,
) -> DomainResult<String> {
    let env_name = match provider {
        "github" => "GITHUB_OAUTH_CLIENT_SECRET",
        "google" => "GOOGLE_OAUTH_CLIENT_SECRET",
        "oidc" => "OIDC_CLIENT_SECRET",
        _ => "",
    };
    if !env_name.is_empty()
        && let Ok(v) = std::env::var(env_name)
        && !v.trim().is_empty()
    {
        return Ok(v);
    }
    let row: Option<(String,)> = sqlx::query_as(
        r#"SELECT "ciphertext" FROM "IntegrationCredential" WHERE lower("provider") = ? ORDER BY "updatedAt" DESC LIMIT 1"#,
    )
    .bind(provider)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((ciphertext,)) = row {
        return secrets.decrypt(&ciphertext);
    }

    Err(DomainError::validation(format!(
        "SSO provider '{provider}' is not configured in workspace credentials"
    )))
}
