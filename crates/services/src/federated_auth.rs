use base64::Engine;
use openidconnect::{CsrfToken, Nonce, PkceCodeChallenge};
use saml_rs::{
    AcsEndpoint, EntityId, FormField, IdpDescriptor, InMemoryReplayCache, MetadataTrustPolicy,
    ServiceProvider, SpConfig,
};
use serde::{Deserialize, Serialize};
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
// SAML 2.0 Login, ACS (X.509 XML-DSIG via saml-rs + HMAC test IdP + replay protection)
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SamlAcsInput {
    pub saml_response: String,
    #[serde(default)]
    pub relay_state: Option<String>,
    /// Optional explicit HMAC-SHA256 signature hex for local/test IdP verification
    /// when X.509 IdP certificates are not configured.
    #[serde(default)]
    pub signature: Option<String>,
}

#[derive(Debug, Clone)]
enum SamlTrustConfig {
    /// Real X.509 IdP verification using `saml-rs` (XML-DSIG + Audience + Destination + Conditions).
    X509 {
        idp_entity_id: String,
        idp_metadata_xml: String,
    },
    /// Symmetric HMAC-SHA256 verification for local/test IdP harnesses.
    HmacSecret(String),
}

fn check_private_host_guard() -> DomainResult<()> {
    if std::env::var("AUTH_ALLOWED_GITHUB").is_ok_and(|v| !v.trim().is_empty()) {
        return Err(DomainError::forbidden(
            "SAML sign-in is disabled when AUTH_ALLOWED_GITHUB private-host restriction is active",
        ));
    }
    Ok(())
}

fn check_allowed_domains(email: &str, env_var: &str) -> DomainResult<()> {
    let Ok(raw) = std::env::var(env_var) else {
        return Ok(());
    };
    let domains: Vec<String> = raw
        .split(',')
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if domains.is_empty() {
        return Ok(());
    }
    let domain = email
        .rsplit_once('@')
        .map(|(_, d)| d.to_ascii_lowercase())
        .unwrap_or_default();
    if !domains.iter().any(|allowed| allowed == &domain) {
        return Err(DomainError::forbidden(
            "Email domain is not allowed for this sign-in provider",
        ));
    }
    Ok(())
}

fn strip_pem_cert_body(cert_pem: &str) -> String {
    cert_pem
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("-----"))
        .collect::<Vec<_>>()
        .join("")
}

fn build_idp_metadata_xml(entity_id: &str, sso_url: &str, cert_pem: &str) -> String {
    let cert_b64 = strip_pem_cert_body(cert_pem);
    format!(
        r#"<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" xmlns:ds="http://www.w3.org/2000/09/xmldsig#" entityID="{entity_id}"><md:IDPSSODescriptor protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><md:KeyDescriptor use="signing"><ds:KeyInfo><ds:X509Data><ds:X509Certificate>{cert_b64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo></md:KeyDescriptor><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect" Location="{sso_url}"/><md:SingleSignOnService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="{sso_url}"/></md:IDPSSODescriptor></md:EntityDescriptor>"#
    )
}

/// Starts a SAML 2.0 SP-initiated login flow, persisting the AuthnRequest ID in
/// `"SamlSeen"` and `"AuthCeremony"` with a 10-minute TTL to bind the response.
pub async fn begin_saml_login(
    db: &Database,
    config: &AppConfig,
    workspace_slug: Option<&str>,
) -> DomainResult<Value> {
    check_private_host_guard()?;
    let idp_sso_url = std::env::var("SAML_IDP_SSO_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| format!("{}/api/auth/saml/idp-mock", config.base_url));
    let request_id = format!("_verk_{}", random_token(16));
    let relay_state = workspace_slug.unwrap_or("default").trim().to_string();
    let now = now_ms();
    let expires_at = now + 10 * 60 * 1000;

    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES ($1, $2, $3)"#)
        .bind(format!("req:{request_id}"))
        .bind(&relay_state)
        .bind(expires_at)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    sqlx::query(
        r#"INSERT INTO "AuthCeremony" ("digest", "kind", "userId", "state", "expiresAt") VALUES ($1, 'saml', NULL, $2, $3) ON CONFLICT ("digest") DO UPDATE SET "kind"=EXCLUDED."kind","userId"=EXCLUDED."userId","state"=EXCLUDED."state","expiresAt"=EXCLUDED."expiresAt""#,
    )
    .bind(sha256_hex(&request_id))
    .bind(json!({ "requestId": request_id, "relayState": relay_state }).to_string())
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
/// When an IdP X.509 certificate or metadata XML is configured (`SAML_IDP_CERT` / workspace
/// `saml_cert` / JSON `idpCert`), validates XML-DSIG signatures, audience, recipient/destination,
/// and time conditions via `saml-rs`. Falls back to constant-time HMAC-SHA256 only when
/// symmetric `SAML_SIGNING_SECRET` is configured without X.509 metadata.
pub async fn process_saml_acs(
    db: &Database,
    secrets: &SecretStore,
    input: SamlAcsInput,
) -> DomainResult<Value> {
    check_private_host_guard()?;
    let config = AppConfig::from_env();
    let trust = resolve_saml_trust(db, secrets, &config).await?;

    let (assertion_id, email, name, in_response_to) = match trust {
        SamlTrustConfig::X509 {
            idp_entity_id,
            idp_metadata_xml,
        } => {
            let sp_entity =
                EntityId::try_new(format!("{}/api/auth/saml/metadata", config.base_url))
                    .map_err(|_| DomainError::Internal("Invalid SP entity ID".into()))?;
            let acs = AcsEndpoint::post(format!("{}/api/auth/saml/acs", config.base_url))
                .map_err(|_| DomainError::Internal("Invalid SP ACS URL".into()))?;
            let sp_config = SpConfig::builder(sp_entity, acs)
                .build()
                .map_err(|e| DomainError::Internal(format!("Invalid SAML SP config: {e}")))?;
            let sp = ServiceProvider::new(sp_config);
            let idp_id = EntityId::try_new(idp_entity_id)
                .map_err(|_| DomainError::unauthorized("Invalid SAML IdP entity ID"))?;
            let idp = IdpDescriptor::from_metadata_xml(
                idp_id,
                &idp_metadata_xml,
                MetadataTrustPolicy::Unverified,
            )
            .map_err(|_| DomainError::unauthorized("Invalid SAML IdP X.509 metadata"))?;

            let mut fields = vec![FormField::new("SAMLResponse", input.saml_response.trim())];
            if let Some(relay) = input.relay_state.as_deref() {
                fields.push(FormField::new("RelayState", relay));
            }
            let mut replay_cache = InMemoryReplayCache::new();
            let session = sp
                .identity_provider(&idp)
                .accept_unsolicited_login()
                .post(fields, &mut replay_cache)
                .map_err(|e| {
                    DomainError::unauthorized(format!(
                        "SAML XML-DSIG assertion verification failed: {e}"
                    ))
                })?;

            let assertion_id = session.assertion_id().as_str().to_string();
            let email = session
                .name_id_value()
                .map(|s| s.trim().to_lowercase())
                .filter(|s| s.contains('@'))
                .ok_or_else(|| DomainError::unauthorized("SAML NameID must be a valid email"))?;
            let name = session
                .attributes()
                .iter()
                .find(|a| {
                    matches!(
                        a.name(),
                        "displayName"
                            | "name"
                            | "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name"
                    )
                })
                .and_then(|a| a.values().first())
                .and_then(|v| v.as_str())
                .map(str::to_owned);
            let in_response_to = session.in_response_to().map(|id| id.as_str().to_string());
            (assertion_id, email, name, in_response_to)
        }
        SamlTrustConfig::HmacSecret(signing_secret) => {
            let raw_bytes = base64::engine::general_purpose::STANDARD
                .decode(input.saml_response.trim())
                .map_err(|_| DomainError::unauthorized("Invalid base64 SAMLResponse"))?;
            let payload_str = String::from_utf8(raw_bytes)
                .map_err(|_| DomainError::unauthorized("SAMLResponse is not valid UTF-8"))?;

            let (
                assertion_id,
                email,
                name,
                in_response_to,
                not_on_or_after_ms,
                provided_sig,
                signed_body,
            ) = if payload_str.trim_start().starts_with('{') {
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
                    .ok_or_else(|| {
                        DomainError::unauthorized("Unsigned SAML XML assertion rejected")
                    })?;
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
            (assertion_id, email, name, in_response_to)
        }
    };

    if !email.contains('@') {
        return Err(DomainError::unauthorized("Invalid SAML NameID email"));
    }
    check_allowed_domains(&email, "SAML_ALLOWED_DOMAINS")?;

    let now = now_ms();
    let mut tx = db.begin_write().await?;

    // If InResponseTo is present, verify the AuthnRequest was issued by this SP and consume it.
    if let Some(req_id) = &in_response_to {
        let req_key = format!("req:{req_id}");
        let req_row: Option<(i64,)> =
            sqlx::query_as(r#"SELECT "expiresAt" FROM "SamlSeen" WHERE "key" = $1"#)
                .bind(&req_key)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        let Some((req_exp,)) = req_row else {
            return Err(DomainError::unauthorized(
                "Unknown or already-consumed SAML InResponseTo request",
            ));
        };
        sqlx::query(r#"DELETE FROM "SamlSeen" WHERE "key" = $1"#)
            .bind(&req_key)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        sqlx::query(r#"DELETE FROM "AuthCeremony" WHERE "digest" = $1 AND "kind" = 'saml'"#)
            .bind(sha256_hex(req_id))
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
        sqlx::query_as(r#"SELECT "key" FROM "SamlSeen" WHERE "key" = $1"#)
            .bind(&seen_key)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if already_seen.is_some() {
        return Err(DomainError::unauthorized(
            "SAML assertion replay detected and rejected",
        ));
    }

    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES ($1, $2, $3)"#)
        .bind(&seen_key)
        .bind(&email)
        .bind(now + 24 * 60 * 60 * 1000)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Find or provision user by email, rejecting SCIM-deactivated accounts.
    let existing_user: Option<(String, i64)> =
        sqlx::query_as(r#"SELECT "id", "disabled" FROM "User" WHERE lower("email") = $1"#)
            .bind(&email)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let user_id = if let Some((uid, disabled)) = existing_user {
        if disabled != 0 {
            tx.commit().await?;
            return Err(DomainError::forbidden("Account is disabled"));
        }
        uid
    } else {
        let uid = new_id();
        let display = name
            .clone()
            .unwrap_or_else(|| email.split('@').next().unwrap_or("User").to_string());
        sqlx::query(
            r#"INSERT INTO "User" ("id", "name", "email", "emailVerified", "disabled", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 0, $5, $6)"#,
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
    sqlx::query(r#"INSERT INTO "SamlSeen" ("key", "value", "expiresAt") VALUES ($1, $2, $3)"#)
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
        sqlx::query_as(r#"SELECT "value", "expiresAt" FROM "SamlSeen" WHERE "key" = $1"#)
            .bind(&ticket_key)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    let Some((user_id, expires_at)) = row else {
        return Err(DomainError::unauthorized(
            "Invalid or already-used SAML completion ticket",
        ));
    };
    sqlx::query(r#"DELETE FROM "SamlSeen" WHERE "key" = $1"#)
        .bind(&ticket_key)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    if expires_at <= now {
        return Err(DomainError::unauthorized("SAML completion ticket expired"));
    }

    let disabled: Option<(i64,)> =
        sqlx::query_as(r#"SELECT "disabled" FROM "User" WHERE "id" = $1"#)
            .bind(&user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if disabled.map(|(d,)| d).unwrap_or(1) != 0 {
        return Err(DomainError::forbidden("Account is disabled"));
    }

    create_session_for_user(db, &user_id).await
}

async fn resolve_saml_trust(
    db: &Database,
    secrets: &SecretStore,
    config: &AppConfig,
) -> DomainResult<SamlTrustConfig> {
    if let Ok(cert) = std::env::var("SAML_IDP_CERT")
        && !cert.trim().is_empty()
    {
        let sso_url = std::env::var("SAML_IDP_SSO_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| format!("{}/api/auth/saml/idp-mock", config.base_url));
        let entity_id = std::env::var("SAML_IDP_ISSUER")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| sso_url.clone());
        let xml = build_idp_metadata_xml(&entity_id, &sso_url, &cert);
        return Ok(SamlTrustConfig::X509 {
            idp_entity_id: entity_id,
            idp_metadata_xml: xml,
        });
    }
    if let Ok(env_secret) = std::env::var("SAML_SIGNING_SECRET")
        && !env_secret.trim().is_empty()
    {
        return Ok(SamlTrustConfig::HmacSecret(env_secret));
    }
    let row: Option<(String,)> = sqlx::query_as(
        r#"SELECT "ciphertext" FROM "IntegrationCredential" WHERE lower("provider") IN ('saml', 'saml_cert') ORDER BY "updatedAt" DESC LIMIT 1"#,
    )
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((ciphertext,)) = row {
        let plain = secrets.decrypt(&ciphertext)?;
        if plain
            .trim_start()
            .starts_with("-----BEGIN CERTIFICATE-----")
        {
            let sso_url = std::env::var("SAML_IDP_SSO_URL")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| format!("{}/api/auth/saml/idp-mock", config.base_url));
            let entity_id = std::env::var("SAML_IDP_ISSUER")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .unwrap_or_else(|| sso_url.clone());
            return Ok(SamlTrustConfig::X509 {
                idp_entity_id: entity_id.clone(),
                idp_metadata_xml: build_idp_metadata_xml(&entity_id, &sso_url, &plain),
            });
        }
        if plain.trim_start().starts_with('{')
            && let Ok(v) = serde_json::from_str::<Value>(&plain)
        {
            if let Some(meta) = v.get("idpMetadataXml").and_then(Value::as_str) {
                let entity_id = v
                    .get("idpEntityId")
                    .and_then(Value::as_str)
                    .unwrap_or("https://idp.verk.local")
                    .to_string();
                return Ok(SamlTrustConfig::X509 {
                    idp_entity_id: entity_id,
                    idp_metadata_xml: meta.to_string(),
                });
            }
            if let Some(cert) = v.get("idpCert").and_then(Value::as_str) {
                let sso_url = v
                    .get("idpSsoUrl")
                    .and_then(Value::as_str)
                    .unwrap_or("https://idp.verk.local/sso");
                let entity_id = v
                    .get("idpEntityId")
                    .and_then(Value::as_str)
                    .unwrap_or(sso_url);
                return Ok(SamlTrustConfig::X509 {
                    idp_entity_id: entity_id.to_string(),
                    idp_metadata_xml: build_idp_metadata_xml(entity_id, sso_url, cert),
                });
            }
            if let Some(secret) = v.get("signingSecret").and_then(Value::as_str) {
                return Ok(SamlTrustConfig::HmacSecret(secret.to_string()));
            }
        }
        return Ok(SamlTrustConfig::HmacSecret(plain));
    }

    Err(DomainError::unauthorized(
        "SAML IdP signing certificate or secret is not configured",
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
    /// Real OAuth2/OIDC authorization code exchanged against provider token endpoint.
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub provider_account_id: Option<String>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
    /// Optional HMAC-SHA256 signature for local/test IdP harnesses when `code` is omitted.
    #[serde(default)]
    pub signature: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SsoCeremonyState {
    provider: String,
    pkce_verifier: String,
    nonce: String,
    redirect_uri: String,
}

#[derive(Debug, Clone)]
struct SsoProviderConfig {
    client_id: String,
    client_secret: String,
    authorize_url: String,
    token_url: String,
    userinfo_url: String,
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
        r#"SELECT DISTINCT lower("provider") FROM "IntegrationCredential" WHERE lower("provider") IN ('github', 'google', 'oidc', 'saml', 'saml_cert')"#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut enabled: Vec<String> = stored
        .into_iter()
        .map(|(p,)| if p == "saml_cert" { "saml".into() } else { p })
        .collect();

    for (provider, env_key) in [
        ("github", "GITHUB_OAUTH_CLIENT_SECRET"),
        ("google", "GOOGLE_OAUTH_CLIENT_SECRET"),
        ("oidc", "OIDC_CLIENT_SECRET"),
        ("saml", "SAML_SIGNING_SECRET"),
        ("saml", "SAML_IDP_CERT"),
    ] {
        if std::env::var(env_key).is_ok_and(|v| !v.trim().is_empty())
            && !enabled.iter().any(|p| p == provider)
        {
            enabled.push(provider.to_string());
        }
    }
    enabled.sort();
    enabled.dedup();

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
    let cfg = resolve_sso_provider_config(db, secrets, config, provider).await?;

    let state = CsrfToken::new_random().secret().to_string();
    let nonce = Nonce::new_random().secret().to_string();
    let (pkce_challenge, pkce_verifier) = PkceCodeChallenge::new_random_sha256();
    let state_hash = sha256_hex(&state);
    let now = now_ms();
    let expires = now + 10 * 60 * 1000;
    let redirect_uri = format!("{}/api/auth/sso/{provider}/callback", config.base_url);

    let ceremony = SsoCeremonyState {
        provider: provider.to_string(),
        pkce_verifier: pkce_verifier.secret().to_string(),
        nonce: nonce.clone(),
        redirect_uri: redirect_uri.clone(),
    };

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "AuthCeremony" ("digest", "kind", "userId", "state", "expiresAt") VALUES ($1, $2, NULL, $3, $4)"#,
    )
    .bind(&state_hash)
    .bind(provider)
    .bind(serde_json::to_string(&ceremony).map_err(|e| DomainError::Internal(e.to_string()))?)
    .bind(expires)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let scope = match provider {
        "github" => "read:user user:email",
        _ => "openid email profile",
    };
    let authorization_url = format!(
        "{}?response_type=code&client_id={}&state={}&redirect_uri={}&scope={}&code_challenge={}&code_challenge_method=S256&nonce={}",
        cfg.authorize_url,
        urlencoding_minimal(&cfg.client_id),
        urlencoding_minimal(&state),
        urlencoding_minimal(&redirect_uri),
        urlencoding_minimal(scope),
        urlencoding_minimal(pkce_challenge.as_str()),
        urlencoding_minimal(&nonce),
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
    let config = AppConfig::from_env();
    let cfg = resolve_sso_provider_config(db, secrets, &config, provider).await?;

    let state_hash = sha256_hex(input.state.trim());
    let now = now_ms();

    // Atomically consume AuthCeremony state BEFORE any network I/O.
    let mut tx = db.begin_write().await?;
    let row: Option<(String, i64)> = sqlx::query_as(
        r#"DELETE FROM "AuthCeremony" WHERE "digest" = $1 AND "kind" = $2 RETURNING "state", "expiresAt""#,
    )
    .bind(&state_hash)
    .bind(provider)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let Some((raw_state, expires)) = row else {
        return Err(DomainError::unauthorized(
            "Invalid or already-consumed SSO state parameter",
        ));
    };
    if expires <= now {
        return Err(DomainError::unauthorized("SSO state parameter expired"));
    }
    let ceremony: SsoCeremonyState = serde_json::from_str(&raw_state)
        .map_err(|_| DomainError::unauthorized("Corrupted SSO ceremony state"))?;

    // Resolve verified identity either via real OAuth2/OIDC code exchange (outside PostgreSQL write tx)
    // or signed test-IdP callback payload when `code` is omitted.
    let (provider_account_id, clean_email, display_name) = if let Some(code) = input
        .code
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        exchange_oauth_code_for_identity(provider, &cfg, &ceremony, code).await?
    } else {
        let email = input.email.as_deref().unwrap_or("").trim().to_lowercase();
        let account_id = input
            .provider_account_id
            .as_deref()
            .unwrap_or("")
            .trim()
            .to_string();
        let sig = input
            .signature
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| {
                DomainError::unauthorized("Authorization code or signed identity payload required")
            })?;
        if !email.contains('@') || account_id.is_empty() {
            return Err(DomainError::unauthorized(
                "Invalid SSO identity claims (email and providerAccountId required)",
            ));
        }
        let signed_payload = format!("{provider}|{}|{account_id}|{email}", input.state.trim());
        if !verify_webhook_signature(&cfg.client_secret, &signed_payload, sig) {
            return Err(DomainError::unauthorized(
                "SSO callback signature verification failed",
            ));
        }
        (account_id, email, input.name.clone())
    };

    let mut tx = db.begin_write().await?;
    let linked_user: Option<(String,)> = sqlx::query_as(
        r#"SELECT "userId" FROM "Account" WHERE "provider" = $1 AND "providerAccountId" = $2"#,
    )
    .bind(provider)
    .bind(&provider_account_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let user_id = if let Some((uid,)) = linked_user {
        uid
    } else {
        let by_email: Option<(String,)> =
            sqlx::query_as(r#"SELECT "id" FROM "User" WHERE lower("email") = $1"#)
                .bind(&clean_email)
                .fetch_optional(tx.conn())
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        let uid = if let Some((existing_uid,)) = by_email {
            existing_uid
        } else {
            let new_uid = new_id();
            let display = display_name
                .clone()
                .unwrap_or_else(|| clean_email.split('@').next().unwrap_or("User").to_string());
            sqlx::query(
                r#"INSERT INTO "User" ("id", "name", "email", "emailVerified", "disabled", "createdAt", "updatedAt") VALUES ($1, $2, $3, $4, 0, $5, $6)"#,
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

        sqlx::query(
            r#"INSERT INTO "Account" ("id", "userId", "type", "provider", "providerAccountId") VALUES ($1, $2, 'oauth', $3, $4)"#,
        )
        .bind(new_id())
        .bind(&uid)
        .bind(provider)
        .bind(&provider_account_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        uid
    };

    let disabled: (i64,) = sqlx::query_as(r#"SELECT "disabled" FROM "User" WHERE "id" = $1"#)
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

async fn exchange_oauth_code_for_identity(
    provider: &str,
    cfg: &SsoProviderConfig,
    ceremony: &SsoCeremonyState,
    code: &str,
) -> DomainResult<(String, String, Option<String>)> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let token_res = client
        .post(&cfg.token_url)
        .header("Accept", "application/json")
        .form(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("redirect_uri", ceremony.redirect_uri.as_str()),
            ("client_id", cfg.client_id.as_str()),
            ("client_secret", cfg.client_secret.as_str()),
            ("code_verifier", ceremony.pkce_verifier.as_str()),
        ])
        .send()
        .await
        .map_err(|_| DomainError::unauthorized("SSO token exchange request failed"))?;

    if !token_res.status().is_success() {
        return Err(DomainError::unauthorized(
            "SSO provider rejected authorization code exchange",
        ));
    }
    let token_body: Value = token_res
        .json()
        .await
        .map_err(|_| DomainError::unauthorized("Malformed SSO token response"))?;

    // If an OIDC ID token is present, verify its nonce & audience claims.
    if let Some(id_token) = token_body.get("id_token").and_then(Value::as_str) {
        let parts: Vec<&str> = id_token.split('.').collect();
        if parts.len() == 3
            && let Ok(raw) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(parts[1])
            && let Ok(claims) = serde_json::from_slice::<Value>(&raw)
        {
            if let Some(nonce) = claims.get("nonce").and_then(Value::as_str)
                && nonce != ceremony.nonce
            {
                return Err(DomainError::unauthorized("OIDC ID token nonce mismatch"));
            }
            if let Some(aud) = claims.get("aud").and_then(Value::as_str)
                && !cfg.client_id.is_empty()
                && aud != cfg.client_id
            {
                return Err(DomainError::unauthorized("OIDC ID token audience mismatch"));
            }
            if let Some(exp) = claims.get("exp").and_then(Value::as_i64)
                && exp * 1000 <= now_ms()
            {
                return Err(DomainError::unauthorized("OIDC ID token expired"));
            }
        }
    }

    let access_token = token_body
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::unauthorized("SSO token response missing access_token"))?;

    let user_res = client
        .get(&cfg.userinfo_url)
        .bearer_auth(access_token)
        .header("User-Agent", "Verk-Desktop/0.2")
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|_| DomainError::unauthorized("SSO userinfo request failed"))?;

    if !user_res.status().is_success() {
        return Err(DomainError::unauthorized("SSO userinfo endpoint failed"));
    }
    let user_body: Value = user_res
        .json()
        .await
        .map_err(|_| DomainError::unauthorized("Malformed SSO userinfo response"))?;

    let account_id = user_body
        .get("sub")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned)
        .or_else(|| {
            user_body.get("id").and_then(|v| {
                v.as_str()
                    .map(ToOwned::to_owned)
                    .or_else(|| v.as_i64().map(|n| n.to_string()))
            })
        })
        .ok_or_else(|| DomainError::unauthorized("SSO userinfo missing subject/id"))?;

    let name = user_body
        .get("name")
        .and_then(Value::as_str)
        .or_else(|| user_body.get("login").and_then(Value::as_str))
        .map(ToOwned::to_owned);

    let mut email = user_body
        .get("email")
        .and_then(Value::as_str)
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.contains('@'));

    if provider == "github" && email.is_none() {
        let emails_url = format!("{}/emails", cfg.userinfo_url.trim_end_matches('/'));
        if let Ok(resp) = client
            .get(&emails_url)
            .bearer_auth(access_token)
            .header("User-Agent", "Verk-Desktop/0.2")
            .header("Accept", "application/json")
            .send()
            .await
            && let Ok(list) = resp.json::<Vec<Value>>().await
        {
            email = list
                .iter()
                .find(|e| {
                    e["verified"].as_bool() == Some(true) && e["primary"].as_bool() == Some(true)
                })
                .or_else(|| list.iter().find(|e| e["verified"].as_bool() == Some(true)))
                .and_then(|e| e["email"].as_str())
                .map(|s| s.trim().to_lowercase());
        }
    }

    let email = email.ok_or_else(|| {
        DomainError::unauthorized("SSO provider did not return a verified email address")
    })?;
    Ok((account_id, email, name))
}

async fn resolve_sso_provider_config(
    db: &Database,
    secrets: &SecretStore,
    config: &AppConfig,
    provider: &str,
) -> DomainResult<SsoProviderConfig> {
    let (default_auth, default_token, default_userinfo, id_env, secret_env) = match provider {
        "github" => (
            std::env::var("GITHUB_OAUTH_AUTHORIZE_URL")
                .unwrap_or_else(|_| "https://github.com/login/oauth/authorize".to_string()),
            std::env::var("GITHUB_OAUTH_TOKEN_URL")
                .unwrap_or_else(|_| "https://github.com/login/oauth/access_token".to_string()),
            std::env::var("GITHUB_OAUTH_USERINFO_URL")
                .unwrap_or_else(|_| "https://api.github.com/user".to_string()),
            "GITHUB_OAUTH_CLIENT_ID",
            "GITHUB_OAUTH_CLIENT_SECRET",
        ),
        "google" => (
            std::env::var("GOOGLE_OAUTH_AUTHORIZE_URL")
                .unwrap_or_else(|_| "https://accounts.google.com/o/oauth2/v2/auth".to_string()),
            std::env::var("GOOGLE_OAUTH_TOKEN_URL")
                .unwrap_or_else(|_| "https://oauth2.googleapis.com/token".to_string()),
            std::env::var("GOOGLE_OAUTH_USERINFO_URL")
                .unwrap_or_else(|_| "https://openidconnect.googleapis.com/v1/userinfo".to_string()),
            "GOOGLE_OAUTH_CLIENT_ID",
            "GOOGLE_OAUTH_CLIENT_SECRET",
        ),
        "oidc" => (
            std::env::var("OIDC_AUTHORIZE_URL")
                .unwrap_or_else(|_| format!("{}/api/auth/sso/oidc/mock-idp", config.base_url)),
            std::env::var("OIDC_TOKEN_URL")
                .unwrap_or_else(|_| format!("{}/api/auth/sso/oidc/token", config.base_url)),
            std::env::var("OIDC_USERINFO_URL")
                .unwrap_or_else(|_| format!("{}/api/auth/sso/oidc/userinfo", config.base_url)),
            "OIDC_CLIENT_ID",
            "OIDC_CLIENT_SECRET",
        ),
        _ => unreachable!(),
    };

    if let Ok(secret) = std::env::var(secret_env)
        && !secret.trim().is_empty()
    {
        return Ok(SsoProviderConfig {
            client_id: std::env::var(id_env).unwrap_or_else(|_| format!("verk-{provider}")),
            client_secret: secret,
            authorize_url: default_auth,
            token_url: default_token,
            userinfo_url: default_userinfo,
        });
    }

    let row: Option<(String,)> = sqlx::query_as(
        r#"SELECT "ciphertext" FROM "IntegrationCredential" WHERE lower("provider") = $1 ORDER BY "updatedAt" DESC LIMIT 1"#,
    )
    .bind(provider)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some((ciphertext,)) = row {
        let plain = secrets.decrypt(&ciphertext)?;
        if plain.trim_start().starts_with('{')
            && let Ok(v) = serde_json::from_str::<Value>(&plain)
        {
            let client_secret = v
                .get("clientSecret")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if client_secret.is_empty() {
                return Err(DomainError::validation(format!(
                    "SSO provider '{provider}' credential is missing clientSecret"
                )));
            }
            return Ok(SsoProviderConfig {
                client_id: v
                    .get("clientId")
                    .and_then(Value::as_str)
                    .unwrap_or(&format!("verk-{provider}"))
                    .to_string(),
                client_secret,
                authorize_url: v
                    .get("authorizeUrl")
                    .and_then(Value::as_str)
                    .unwrap_or(&default_auth)
                    .to_string(),
                token_url: v
                    .get("tokenUrl")
                    .and_then(Value::as_str)
                    .unwrap_or(&default_token)
                    .to_string(),
                userinfo_url: v
                    .get("userinfoUrl")
                    .and_then(Value::as_str)
                    .unwrap_or(&default_userinfo)
                    .to_string(),
            });
        }
        return Ok(SsoProviderConfig {
            client_id: std::env::var(id_env).unwrap_or_else(|_| format!("verk-{provider}")),
            client_secret: plain,
            authorize_url: default_auth,
            token_url: default_token,
            userinfo_url: default_userinfo,
        });
    }

    Err(DomainError::validation(format!(
        "SSO provider '{provider}' is not configured in workspace credentials"
    )))
}
