//! Multi-provider SCM authorization (OAuth 2.0 + PKCE loopback & Device Code Flow),
//! AES-256-GCM encrypted workspace token store, coordinated PostgreSQL multi-device
//! token rotation, pause/resume, disconnect, and backup-restore credential reset.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use openidconnect::PkceCodeChallenge;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, ScmProviderKind, constant_time_eq, ms_to_iso, new_id,
    now_ms, random_token, validate_scm_instance_url,
};

use crate::secrets::SecretStore;

use super::client::{NormalizedUser, ScmClient, ScmEndpoints};
use super::{ScmProviderConfig, require_owner, sanitize_err, storage_err};

const REFRESH_CLAIM_TTL_MS: i64 = 30_000;
const REFRESH_AHEAD_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ScmEncryptedGrant {
    pub version: u8,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub token_type: String,
    pub scope: String,
}

#[derive(Debug, Clone)]
enum ScmAttemptStage {
    PendingOAuthPkce {
        oauth_state: String,
        code_verifier: String,
        authorize_url: String,
        redirect_uri: String,
    },
    PendingDeviceCode {
        device_code: String,
        user_code: String,
        verification_uri: String,
        interval_secs: i64,
        next_poll_at_ms: i64,
    },
    AwaitingConfirmation {
        user: Box<NormalizedUser>,
        grant: Box<ScmEncryptedGrant>,
        access_expires_at: Option<i64>,
        account_mismatch_login: Option<String>,
    },
    Denied,
    Expired,
    Cancelled,
}

#[derive(Debug, Clone)]
struct ScmAuthAttempt {
    attempt_id: String,
    provider: ScmProviderKind,
    workspace_id: String,
    owner_user_id: String,
    owner_google_sub: Option<String>,
    session_fingerprint: String,
    instance_url: String,
    organization_name: Option<String>,
    client_id: String,
    client_secret: Option<String>,
    endpoints: ScmEndpoints,
    expires_at_ms: i64,
    stage: ScmAttemptStage,
}

static SCM_ATTEMPTS: LazyLock<Mutex<HashMap<String, ScmAuthAttempt>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn prune_attempts(map: &mut HashMap<String, ScmAuthAttempt>, now: i64) {
    map.retain(|_, a| a.expires_at_ms + 15 * 60 * 1000 > now);
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScmStartAttemptInput {
    /// `"oauth_pkce"` (default) or `"device_code"` (supported for Azure DevOps & GitLab).
    #[serde(default)]
    pub auth_mode: Option<String>,
    /// Optional self-hosted HTTPS instance URL (GitLab).
    #[serde(default)]
    pub instance_url: Option<String>,
    /// Required for Azure DevOps (e.g. `myorg` from `https://dev.azure.com/myorg`).
    #[serde(default)]
    pub organization_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmAuthAttemptView {
    pub attempt_id: String,
    pub provider: String,
    pub auth_mode: String,
    pub status: String,
    pub authorize_url: Option<String>,
    pub user_code: Option<String>,
    pub verification_uri: Option<String>,
    pub expires_at: String,
    pub interval_secs: i64,
    pub next_poll_in_secs: i64,
    pub account: Option<Value>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmConfirmAttemptInput {
    pub confirm: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmConnectionStatusView {
    pub provider: String,
    pub display_name: String,
    pub change_request_label: String,
    pub configured: bool,
    pub supports_device_flow: bool,
    pub default_instance_url: String,
    pub revoke_url: String,
    pub connection: Option<Value>,
    pub repositories: Vec<Value>,
    pub sync_health: Value,
    pub legacy_suggestions: Vec<Value>,
}

/// Starts a new OAuth 2.0 PKCE or Device Code authorization attempt for GitLab,
/// Bitbucket, or Azure DevOps bound strictly to the owner session & workspace.
pub async fn start_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    provider: ScmProviderKind,
    input: ScmStartAttemptInput,
    config: &ScmProviderConfig,
) -> DomainResult<ScmAuthAttemptView> {
    let owner_google_sub = require_owner(db, principal, workspace_id).await?;
    let client_id = config.require_client_id()?.to_string();

    let org_name = input
        .organization_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if provider == ScmProviderKind::AzureDevOps && org_name.is_none() {
        return Err(DomainError::validation(
            "Enter your Azure DevOps organization name (from https://dev.azure.com/<organization>).",
        ));
    }

    let raw_instance = input
        .instance_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&config.default_instance_url);
    let instance_url =
        validate_scm_instance_url(provider, raw_instance, config.endpoints.allow_loopback_http)?;

    let endpoints = if config.endpoints.allow_loopback_http {
        config.endpoints.clone()
    } else {
        ScmEndpoints::production(provider, &instance_url, config.tenant_id.as_deref())
    };
    let client = ScmClient::new(provider, endpoints.clone())?;

    let mode = input
        .auth_mode
        .as_deref()
        .unwrap_or(if provider == ScmProviderKind::AzureDevOps {
            "device_code"
        } else {
            "oauth_pkce"
        })
        .to_ascii_lowercase();

    let now = now_ms();
    let attempt_id = format!("scm_{}_{}", provider.as_str(), random_token(14));

    let (stage, expires_at_ms, view) = if mode == "device_code" {
        let dev = client
            .start_device_flow(&client_id, config.scopes())
            .await
            .map_err(|e| DomainError::Unavailable(sanitize_err(&e.message())))?;
        let expires_in = dev.expires_in.clamp(60, 1800);
        let interval = dev.interval.clamp(1, 30);
        let exp = now + expires_in * 1000;
        let view = ScmAuthAttemptView {
            attempt_id: attempt_id.clone(),
            provider: provider.as_str().to_string(),
            auth_mode: "device_code".to_string(),
            status: "pending".to_string(),
            authorize_url: Some(dev.verification_uri.clone()),
            user_code: Some(dev.user_code.clone()),
            verification_uri: Some(dev.verification_uri.clone()),
            expires_at: ms_to_iso(exp),
            interval_secs: interval,
            next_poll_in_secs: interval,
            account: None,
            message: Some(format!(
                "Enter this code on {} in your browser, then return here.",
                provider.display_name()
            )),
        };
        (
            ScmAttemptStage::PendingDeviceCode {
                device_code: dev.device_code,
                user_code: dev.user_code,
                verification_uri: dev.verification_uri,
                interval_secs: interval,
                next_poll_at_ms: now + interval * 1000,
            },
            exp,
            view,
        )
    } else {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let oauth_state = random_token(24);
        let redirect_uri = config.redirect_uri();
        let authorize_url = client.build_authorize_url(
            &client_id,
            &redirect_uri,
            config.scopes(),
            &oauth_state,
            challenge.as_str(),
        )?;
        let exp = now + 10 * 60 * 1000;
        let view = ScmAuthAttemptView {
            attempt_id: attempt_id.clone(),
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: "pending".to_string(),
            authorize_url: Some(authorize_url.clone()),
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(exp),
            interval_secs: 2,
            next_poll_in_secs: 2,
            account: None,
            message: Some(format!(
                "Approve access on {} in your browser, then return here to confirm your account.",
                provider.display_name()
            )),
        };
        (
            ScmAttemptStage::PendingOAuthPkce {
                oauth_state,
                code_verifier: verifier.secret().clone(),
                authorize_url,
                redirect_uri,
            },
            exp,
            view,
        )
    };

    let attempt = ScmAuthAttempt {
        attempt_id: attempt_id.clone(),
        provider,
        workspace_id: workspace_id.to_string(),
        owner_user_id: principal.user_id.clone(),
        owner_google_sub,
        session_fingerprint: session_fingerprint.to_string(),
        instance_url,
        organization_name: org_name,
        client_id,
        client_secret: config.client_secret.clone(),
        endpoints,
        expires_at_ms,
        stage,
    };

    let mut guard = SCM_ATTEMPTS
        .lock()
        .map_err(|_| DomainError::Internal("SCM attempt store poisoned".into()))?;
    prune_attempts(&mut guard, now);
    guard.retain(|_, existing| {
        !(existing.workspace_id == workspace_id
            && existing.provider == provider
            && existing.owner_user_id == principal.user_id
            && existing.session_fingerprint == session_fingerprint)
    });
    guard.insert(attempt_id, attempt);
    Ok(view)
}

/// Handles the local loopback OAuth 2.0 callback (`GET /api/integrations/scm/{provider}/callback`),
/// verifies CSRF `state`, exchanges the authorization code using PKCE in Rust memory,
/// fetches the provider account identity, and transitions the attempt to `awaiting_confirmation`.
pub async fn complete_oauth_callback(
    db: &Database,
    provider: ScmProviderKind,
    state: &str,
    code: Option<&str>,
    oauth_error: Option<&str>,
) -> DomainResult<String> {
    let now = now_ms();
    let matched = {
        let mut guard = SCM_ATTEMPTS
            .lock()
            .map_err(|_| DomainError::Internal("SCM attempt store poisoned".into()))?;
        prune_attempts(&mut guard, now);
        guard
            .values()
            .find(|a| {
                a.provider == provider
                    && a.expires_at_ms > now
                    && matches!(
                        &a.stage,
                        ScmAttemptStage::PendingOAuthPkce { oauth_state, .. }
                        if constant_time_eq(oauth_state.as_bytes(), state.as_bytes())
                    )
            })
            .cloned()
    };

    let Some(attempt) = matched else {
        return Err(DomainError::forbidden(
            "OAuth callback state is invalid or expired. Start again in Verk.",
        ));
    };

    if oauth_error.is_some() || code.is_none_or(|c| c.trim().is_empty()) {
        if let Ok(mut guard) = SCM_ATTEMPTS.lock()
            && let Some(a) = guard.get_mut(&attempt.attempt_id)
        {
            a.stage = ScmAttemptStage::Denied;
        }
        return Ok(format!(
            "{} authorization was cancelled. Return to Verk.",
            provider.display_name()
        ));
    }

    let ScmAttemptStage::PendingOAuthPkce {
        code_verifier,
        redirect_uri,
        ..
    } = attempt.stage.clone()
    else {
        return Err(DomainError::validation("Attempt is no longer pending"));
    };

    let client = ScmClient::new(provider, attempt.endpoints.clone())?;
    let token_res = client
        .exchange_oauth_code(
            &attempt.client_id,
            attempt.client_secret.as_deref(),
            &redirect_uri,
            code.unwrap().trim(),
            &code_verifier,
        )
        .await
        .map_err(|e| DomainError::Unavailable(sanitize_err(&e.message())))?;

    finalize_attempt_token(db, &attempt, &client, token_res).await?;
    Ok(format!(
        "{} authorized. Close this tab and return to Verk to confirm your account.",
        provider.display_name()
    ))
}

async fn finalize_attempt_token(
    db: &Database,
    attempt: &ScmAuthAttempt,
    client: &ScmClient,
    token_res: super::client::ScmTokenResponse,
) -> DomainResult<(NormalizedUser, Option<String>)> {
    let access_token = token_res
        .access_token
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            DomainError::Unavailable(format!(
                "{} did not return an access token.",
                attempt.provider.display_name()
            ))
        })?;
    let user = client
        .get_authenticated_user(&access_token, attempt.organization_name.as_deref())
        .await
        .map_err(|e| DomainError::Unavailable(sanitize_err(&e.message())))?;

    let existing: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "externalUserId", "externalLogin", "state"
           FROM "ScmConnection"
           WHERE "workspaceId" = $1 AND "provider" = $2"#,
    )
    .bind(&attempt.workspace_id)
    .bind(attempt.provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let mismatch = existing.and_then(|(saved_id, saved_login, state)| {
        if state != "disconnected" && saved_id != user.external_id {
            Some(saved_login)
        } else {
            None
        }
    });

    let access_expires_at = token_res
        .expires_in
        .filter(|s| *s > 0)
        .map(|s| now_ms() + s * 1000);
    let grant = ScmEncryptedGrant {
        version: 1,
        access_token,
        refresh_token: token_res.refresh_token.filter(|s| !s.is_empty()),
        token_type: token_res.token_type.unwrap_or_else(|| "bearer".to_string()),
        scope: token_res.scope.unwrap_or_default(),
    };

    if let Ok(mut guard) = SCM_ATTEMPTS.lock()
        && let Some(a) = guard.get_mut(&attempt.attempt_id)
    {
        a.stage = ScmAttemptStage::AwaitingConfirmation {
            user: Box::new(user.clone()),
            grant: Box::new(grant),
            access_expires_at,
            account_mismatch_login: mismatch.clone(),
        };
    }

    Ok((user, mismatch))
}

/// Polls an active OAuth PKCE or Device Code authorization attempt.
pub async fn poll_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    provider: ScmProviderKind,
    attempt_id: &str,
) -> DomainResult<ScmAuthAttemptView> {
    require_owner(db, principal, workspace_id).await?;
    let now = now_ms();

    let snapshot = {
        let mut guard = SCM_ATTEMPTS
            .lock()
            .map_err(|_| DomainError::Internal("SCM attempt store poisoned".into()))?;
        prune_attempts(&mut guard, now);
        let attempt = guard
            .get_mut(attempt_id)
            .filter(|a| {
                a.provider == provider
                    && a.workspace_id == workspace_id
                    && a.owner_user_id == principal.user_id
                    && a.session_fingerprint == session_fingerprint
            })
            .ok_or_else(|| DomainError::not_found("Authorization attempt not found or expired"))?;
        if now >= attempt.expires_at_ms
            && matches!(
                attempt.stage,
                ScmAttemptStage::PendingOAuthPkce { .. }
                    | ScmAttemptStage::PendingDeviceCode { .. }
            )
        {
            attempt.stage = ScmAttemptStage::Expired;
        }
        attempt.clone()
    };

    match snapshot.stage.clone() {
        ScmAttemptStage::PendingOAuthPkce { authorize_url, .. } => Ok(ScmAuthAttemptView {
            attempt_id: snapshot.attempt_id,
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: "pending".to_string(),
            authorize_url: Some(authorize_url),
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 2,
            next_poll_in_secs: 2,
            account: None,
            message: Some(format!(
                "Waiting for browser authorization on {}…",
                provider.display_name()
            )),
        }),
        ScmAttemptStage::Cancelled => Ok(ScmAuthAttemptView {
            attempt_id: snapshot.attempt_id,
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: "cancelled".to_string(),
            authorize_url: None,
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            account: None,
            message: Some("Authorization cancelled.".to_string()),
        }),
        ScmAttemptStage::Expired => Ok(ScmAuthAttemptView {
            attempt_id: snapshot.attempt_id,
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: "expired".to_string(),
            authorize_url: None,
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            account: None,
            message: Some("Authorization expired. Start again.".to_string()),
        }),
        ScmAttemptStage::Denied => Ok(ScmAuthAttemptView {
            attempt_id: snapshot.attempt_id,
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: "denied".to_string(),
            authorize_url: None,
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            account: None,
            message: Some(format!("{} authorization was declined.", provider.display_name())),
        }),
        ScmAttemptStage::AwaitingConfirmation {
            user,
            account_mismatch_login,
            ..
        } => Ok(ScmAuthAttemptView {
            attempt_id: snapshot.attempt_id,
            provider: provider.as_str().to_string(),
            auth_mode: "oauth_pkce".to_string(),
            status: if account_mismatch_login.is_some() {
                "account_mismatch".to_string()
            } else {
                "awaiting_confirmation".to_string()
            },
            authorize_url: None,
            user_code: None,
            verification_uri: None,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            account: Some(json!({
                "id": user.external_id,
                "login": user.login,
                "displayName": user.display_name,
            })),
            message: account_mismatch_login.map(|expected| {
                format!(
                    "This workspace is connected to {} account @{expected}. Sign in as @{expected}, or disconnect first to switch accounts.",
                    provider.display_name()
                )
            }),
        }),
        ScmAttemptStage::PendingDeviceCode {
            device_code,
            user_code,
            verification_uri,
            interval_secs,
            next_poll_at_ms,
        } => {
            if now < next_poll_at_ms {
                let wait = ((next_poll_at_ms - now) + 999) / 1000;
                return Ok(ScmAuthAttemptView {
                    attempt_id: snapshot.attempt_id,
                    provider: provider.as_str().to_string(),
                    auth_mode: "device_code".to_string(),
                    status: "pending".to_string(),
                    authorize_url: Some(verification_uri.clone()),
                    user_code: Some(user_code),
                    verification_uri: Some(verification_uri),
                    expires_at: ms_to_iso(snapshot.expires_at_ms),
                    interval_secs,
                    next_poll_in_secs: wait.max(1),
                    account: None,
                    message: Some(format!(
                        "Waiting for authorization on {}…",
                        provider.display_name()
                    )),
                });
            }

            let client = ScmClient::new(provider, snapshot.endpoints.clone())?;
            let exchange = client
                .poll_device_token(&snapshot.client_id, &device_code)
                .await
                .map_err(|e| DomainError::Unavailable(sanitize_err(&e.message())))?;

            if let Some(err_code) = exchange.error.as_deref() {
                match err_code {
                    "authorization_pending" => {
                        let next_at = now_ms() + interval_secs * 1000;
                        if let Ok(mut guard) = SCM_ATTEMPTS.lock()
                            && let Some(a) = guard.get_mut(attempt_id)
                        {
                            a.stage = ScmAttemptStage::PendingDeviceCode {
                                device_code,
                                user_code: user_code.clone(),
                                verification_uri: verification_uri.clone(),
                                interval_secs,
                                next_poll_at_ms: next_at,
                            };
                        }
                        return Ok(ScmAuthAttemptView {
                            attempt_id: snapshot.attempt_id,
                            provider: provider.as_str().to_string(),
                            auth_mode: "device_code".to_string(),
                            status: "pending".to_string(),
                            authorize_url: Some(verification_uri.clone()),
                            user_code: Some(user_code),
                            verification_uri: Some(verification_uri),
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs,
                            next_poll_in_secs: interval_secs,
                            account: None,
                            message: Some(format!(
                                "Waiting for authorization on {}…",
                                provider.display_name()
                            )),
                        });
                    }
                    "slow_down" => {
                        let new_interval = exchange
                            .interval
                            .unwrap_or(interval_secs + 5)
                            .clamp(interval_secs + 5, 60);
                        let next_at = now_ms() + new_interval * 1000;
                        if let Ok(mut guard) = SCM_ATTEMPTS.lock()
                            && let Some(a) = guard.get_mut(attempt_id)
                        {
                            a.stage = ScmAttemptStage::PendingDeviceCode {
                                device_code,
                                user_code: user_code.clone(),
                                verification_uri: verification_uri.clone(),
                                interval_secs: new_interval,
                                next_poll_at_ms: next_at,
                            };
                        }
                        return Ok(ScmAuthAttemptView {
                            attempt_id: snapshot.attempt_id,
                            provider: provider.as_str().to_string(),
                            auth_mode: "device_code".to_string(),
                            status: "slow_down".to_string(),
                            authorize_url: Some(verification_uri.clone()),
                            user_code: Some(user_code),
                            verification_uri: Some(verification_uri),
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: new_interval,
                            next_poll_in_secs: new_interval,
                            account: None,
                            message: Some("Provider asked Verk to slow down polling.".to_string()),
                        });
                    }
                    "expired_token" => {
                        if let Ok(mut guard) = SCM_ATTEMPTS.lock()
                            && let Some(a) = guard.get_mut(attempt_id)
                        {
                            a.stage = ScmAttemptStage::Expired;
                        }
                        return Ok(ScmAuthAttemptView {
                            attempt_id: snapshot.attempt_id,
                            provider: provider.as_str().to_string(),
                            auth_mode: "device_code".to_string(),
                            status: "expired".to_string(),
                            authorize_url: None,
                            user_code: Some(user_code),
                            verification_uri: Some(verification_uri),
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: 0,
                            next_poll_in_secs: 0,
                            account: None,
                            message: Some("Device code expired. Start again.".to_string()),
                        });
                    }
                    "access_denied" | "authorization_declined" => {
                        if let Ok(mut guard) = SCM_ATTEMPTS.lock()
                            && let Some(a) = guard.get_mut(attempt_id)
                        {
                            a.stage = ScmAttemptStage::Denied;
                        }
                        return Ok(ScmAuthAttemptView {
                            attempt_id: snapshot.attempt_id,
                            provider: provider.as_str().to_string(),
                            auth_mode: "device_code".to_string(),
                            status: "denied".to_string(),
                            authorize_url: None,
                            user_code: Some(user_code),
                            verification_uri: Some(verification_uri),
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: 0,
                            next_poll_in_secs: 0,
                            account: None,
                            message: Some("Authorization declined.".to_string()),
                        });
                    }
                    other => {
                        return Err(DomainError::Unavailable(sanitize_err(&format!(
                            "{} authorization error: {other}",
                            provider.display_name()
                        ))));
                    }
                }
            }

            let (user, mismatch) = finalize_attempt_token(db, &snapshot, &client, exchange).await?;
            Ok(ScmAuthAttemptView {
                attempt_id: snapshot.attempt_id,
                provider: provider.as_str().to_string(),
                auth_mode: "device_code".to_string(),
                status: if mismatch.is_some() {
                    "account_mismatch".to_string()
                } else {
                    "awaiting_confirmation".to_string()
                },
                authorize_url: None,
                user_code: Some(user_code),
                verification_uri: Some(verification_uri),
                expires_at: ms_to_iso(snapshot.expires_at_ms),
                interval_secs: 0,
                next_poll_in_secs: 0,
                account: Some(json!({
                    "id": user.external_id,
                    "login": user.login,
                    "displayName": user.display_name,
                })),
                message: mismatch.map(|expected| {
                    format!(
                        "This workspace is connected to {} account @{expected}. Disconnect first to switch accounts.",
                        provider.display_name()
                    )
                }),
            })
        }
    }
}

pub async fn cancel_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    provider: ScmProviderKind,
    attempt_id: &str,
) -> DomainResult<Value> {
    require_owner(db, principal, workspace_id).await?;
    let mut guard = SCM_ATTEMPTS
        .lock()
        .map_err(|_| DomainError::Internal("SCM attempt store poisoned".into()))?;
    if let Some(a) = guard.get_mut(attempt_id)
        && a.provider == provider
        && a.workspace_id == workspace_id
        && a.owner_user_id == principal.user_id
        && a.session_fingerprint == session_fingerprint
    {
        a.stage = ScmAttemptStage::Cancelled;
    }
    Ok(json!({ "ok": true, "attemptId": attempt_id, "status": "cancelled" }))
}

/// Explicitly confirms the returned provider account, encrypts the token pair via
/// `SecretStore::encrypt`, and persists `"ScmConnection"`.
pub async fn confirm_attempt(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    provider: ScmProviderKind,
    attempt_id: &str,
    input: ScmConfirmAttemptInput,
    config: &ScmProviderConfig,
) -> DomainResult<ScmConnectionStatusView> {
    let owner_google_sub = require_owner(db, principal, workspace_id).await?;
    if !input.confirm {
        cancel_attempt(
            db,
            principal,
            workspace_id,
            session_fingerprint,
            provider,
            attempt_id,
        )
        .await?;
        return get_connection_status(db, principal, workspace_id, provider, config).await;
    }

    let attempt = {
        let mut guard = SCM_ATTEMPTS
            .lock()
            .map_err(|_| DomainError::Internal("SCM attempt store poisoned".into()))?;
        let candidate = guard
            .get(attempt_id)
            .filter(|a| {
                a.provider == provider
                    && a.workspace_id == workspace_id
                    && a.owner_user_id == principal.user_id
                    && a.session_fingerprint == session_fingerprint
            })
            .cloned()
            .ok_or_else(|| DomainError::not_found("Authorization attempt not found or expired"))?;
        guard.remove(attempt_id);
        candidate
    };

    let ScmAttemptStage::AwaitingConfirmation {
        user,
        grant,
        access_expires_at,
        account_mismatch_login,
    } = attempt.stage
    else {
        return Err(DomainError::validation(
            "Complete provider authorization in your browser before confirming.",
        ));
    };

    if let Some(expected) = account_mismatch_login {
        return Err(DomainError::conflict(
            format!(
                "Reconnect requires {} account @{expected}. Disconnect first to switch accounts.",
                provider.display_name()
            ),
            None,
        ));
    }

    let ciphertext = secrets.encrypt(
        &serde_json::to_string(&*grant)
            .map_err(|e| DomainError::Internal(format!("Failed to serialize SCM grant: {e}")))?,
    )?;

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let existing: Option<(String, String, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "externalUserId", "state", "generation"
           FROM "ScmConnection"
           WHERE "workspaceId" = $1 AND "provider" = $2
           FOR UPDATE"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;

    if let Some((existing_id, saved_uid, saved_state, saved_gen)) = existing {
        if saved_state != "disconnected" && saved_uid != user.external_id {
            return Err(DomainError::conflict(
                "Disconnect the existing account before connecting a different user.",
                None,
            ));
        }
        sqlx::query(
            r#"
            UPDATE "ScmConnection"
            SET "ownerUserId" = $1,
                "ownerGoogleSub" = COALESCE($2, "ownerGoogleSub"),
                "instanceUrl" = $3,
                "organizationName" = $4,
                "externalUserId" = $5,
                "externalLogin" = $6,
                "externalDisplayName" = $7,
                "credentialNamespace" = $8,
                "encryptedGrant" = $9,
                "accessTokenExpiresAt" = $10,
                "generation" = $11,
                "refreshClaimId" = NULL,
                "refreshClaimedBy" = NULL,
                "refreshClaimExpiresAt" = NULL,
                "state" = 'connected',
                "lastValidatedAt" = $12,
                "lastErrorCode" = NULL,
                "lastErrorMessage" = NULL,
                "updatedAt" = $12
            WHERE "id" = $13
            "#,
        )
        .bind(&principal.user_id)
        .bind(
            owner_google_sub
                .as_deref()
                .or(attempt.owner_google_sub.as_deref()),
        )
        .bind(&attempt.instance_url)
        .bind(&attempt.organization_name)
        .bind(&user.external_id)
        .bind(&user.login)
        .bind(&user.display_name)
        .bind(provider.credential_namespace())
        .bind(&ciphertext)
        .bind(access_expires_at)
        .bind(saved_gen + 1)
        .bind(now)
        .bind(&existing_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    } else {
        sqlx::query(
            r#"
            INSERT INTO "ScmConnection"
                ("id", "workspaceId", "provider", "ownerUserId", "ownerGoogleSub",
                 "instanceUrl", "organizationName", "externalUserId", "externalLogin",
                 "externalDisplayName", "credentialNamespace", "encryptedGrant",
                 "accessTokenExpiresAt", "generation", "state", "lastValidatedAt",
                 "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 1, 'connected', $14, $14, $14)
            "#,
        )
        .bind(new_id())
        .bind(workspace_id)
        .bind(provider.as_str())
        .bind(&principal.user_id)
        .bind(owner_google_sub.as_deref().or(attempt.owner_google_sub.as_deref()))
        .bind(&attempt.instance_url)
        .bind(&attempt.organization_name)
        .bind(&user.external_id)
        .bind(&user.login)
        .bind(&user.display_name)
        .bind(provider.credential_namespace())
        .bind(&ciphertext)
        .bind(access_expires_at)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }

    sqlx::query(
        r#"UPDATE "ScmChangeRequest" SET "hiddenByRevocation" = 0, "updatedAt" = $1
           WHERE "workspaceId" = $2 AND "provider" = $3"#,
    )
    .bind(now)
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;
    get_connection_status(db, principal, workspace_id, provider, config).await
}

/// Acquires a valid decrypted access token for an SCM connection, coordinating token
/// rotation across devices when near expiry or after a 401.
pub(crate) async fn acquire_scm_access_token(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &ScmProviderConfig,
    worker_id: &str,
    force_refresh: bool,
    seen_generation: Option<i64>,
) -> DomainResult<(String, i64)> {
    let row: Option<(String, Option<String>, Option<i64>, i64)> = sqlx::query_as(
        r#"SELECT "state", "encryptedGrant", "accessTokenExpiresAt", "generation"
           FROM "ScmConnection" WHERE "id" = $1"#,
    )
    .bind(connection_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let (state, encrypted_opt, expires_at, generation) =
        row.ok_or_else(|| DomainError::not_found("SCM connection not found"))?;
    if state != "connected" {
        return Err(DomainError::Unavailable(format!(
            "{} connection is {state}. Reconnect or resume in Settings.",
            config.provider.display_name()
        )));
    }
    let encrypted = encrypted_opt.ok_or_else(|| {
        DomainError::Unavailable("Provider credentials missing. Reconnect in Settings.".into())
    })?;

    if let Some(prev) = seen_generation
        && generation > prev
    {
        let grant: ScmEncryptedGrant = serde_json::from_str(&secrets.decrypt(&encrypted)?)
            .map_err(|_| DomainError::Internal("Corrupted SCM credential payload".into()))?;
        return Ok((grant.access_token, generation));
    }

    let db_now: i64 =
        sqlx::query_scalar("SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint")
            .fetch_one(db.reader())
            .await
            .map_err(storage_err)?;

    if !force_refresh && !expires_at.is_some_and(|exp| exp <= db_now + REFRESH_AHEAD_MS) {
        let grant: ScmEncryptedGrant = serde_json::from_str(&secrets.decrypt(&encrypted)?)
            .map_err(|_| DomainError::Internal("Corrupted SCM credential payload".into()))?;
        return Ok((grant.access_token, generation));
    }

    coordinated_refresh_scm_token(db, secrets, connection_id, config, worker_id, generation).await
}

/// Atomic multi-device token rotation using PostgreSQL `clock_timestamp()`, exclusive
/// refresh claims, and generation fencing so two racing devices produce exactly one successor.
pub async fn coordinated_refresh_scm_token(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &ScmProviderConfig,
    worker_id: &str,
    expected_generation: i64,
) -> DomainResult<(String, i64)> {
    let claim_id = format!("scmref_{}", random_token(12));

    let mut tx = db.begin_write().await?;
    let claimed: Option<(Option<String>, i64, String)> = sqlx::query_as(
        r#"
        UPDATE "ScmConnection"
        SET "refreshClaimId" = $1,
            "refreshClaimedBy" = $2,
            "refreshClaimExpiresAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $3,
            "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
        WHERE "id" = $4
          AND "state" = 'connected'
          AND "generation" = $5
          AND ("refreshClaimExpiresAt" IS NULL
               OR "refreshClaimExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)
        RETURNING "encryptedGrant", "generation", "instanceUrl"
        "#,
    )
    .bind(&claim_id)
    .bind(worker_id)
    .bind(REFRESH_CLAIM_TTL_MS)
    .bind(connection_id)
    .bind(expected_generation)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;

    let Some((encrypted_opt, claimed_gen, instance_url)) = claimed else {
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let current: Option<(String, Option<String>, i64, Option<i64>)> = sqlx::query_as(
                r#"SELECT "state", "encryptedGrant", "generation", "refreshClaimExpiresAt"
                   FROM "ScmConnection" WHERE "id" = $1"#,
            )
            .bind(connection_id)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?;
            let Some((state, enc, current_gen, claim_exp)) = current else {
                return Err(DomainError::not_found("SCM connection removed"));
            };
            if state != "connected" {
                return Err(DomainError::Unavailable(format!(
                    "Provider connection is {state}."
                )));
            }
            if current_gen > expected_generation
                && let Some(c) = enc
            {
                let grant: ScmEncryptedGrant = serde_json::from_str(&secrets.decrypt(&c)?)
                    .map_err(|_| {
                        DomainError::Internal("Corrupted SCM credential payload".into())
                    })?;
                return Ok((grant.access_token, current_gen));
            }
            let db_now: i64 =
                sqlx::query_scalar("SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint")
                    .fetch_one(db.reader())
                    .await
                    .map_err(storage_err)?;
            if claim_exp.is_none_or(|exp| exp < db_now) {
                break;
            }
        }
        return Err(DomainError::Unavailable(
            "Token refresh is in progress on another device. Retry shortly.".into(),
        ));
    };

    let ciphertext = encrypted_opt
        .ok_or_else(|| DomainError::Unavailable("Provider grant missing. Reconnect.".into()))?;
    let current_grant: ScmEncryptedGrant = serde_json::from_str(&secrets.decrypt(&ciphertext)?)
        .map_err(|_| DomainError::Internal("Corrupted SCM credential payload".into()))?;

    let Some(refresh_token) = current_grant.refresh_token.as_deref() else {
        mark_scm_reconnect_required(
            db,
            connection_id,
            "MISSING_REFRESH_TOKEN",
            "Access token expired and no refresh token is available. Reconnect in Settings.",
        )
        .await?;
        return Err(DomainError::unauthorized("Provider session expired."));
    };

    let client_id = config.require_client_id()?;
    let endpoints = if config.endpoints.allow_loopback_http {
        config.endpoints.clone()
    } else {
        ScmEndpoints::production(config.provider, &instance_url, config.tenant_id.as_deref())
    };
    let client = ScmClient::new(config.provider, endpoints)?;

    match client
        .refresh_token(
            client_id,
            config.client_secret.as_deref(),
            refresh_token,
            config.scopes(),
        )
        .await
    {
        Ok(exchange) => {
            if let Some(err_code) = exchange.error.as_deref() {
                mark_scm_reconnect_required(
                    db,
                    connection_id,
                    "REFRESH_REJECTED",
                    &format!("Token refresh failed ({err_code}). Reconnect in Settings."),
                )
                .await?;
                return Err(DomainError::unauthorized("Provider authorization expired."));
            }
            let Some(new_access) = exchange.access_token.filter(|s| !s.is_empty()) else {
                mark_scm_reconnect_required(
                    db,
                    connection_id,
                    "REFRESH_EMPTY",
                    "Provider did not return a refreshed token. Reconnect in Settings.",
                )
                .await?;
                return Err(DomainError::unauthorized("Provider authorization expired."));
            };

            let new_grant = ScmEncryptedGrant {
                version: 1,
                access_token: new_access.clone(),
                refresh_token: exchange
                    .refresh_token
                    .filter(|s| !s.is_empty())
                    .or(current_grant.refresh_token),
                token_type: exchange.token_type.unwrap_or(current_grant.token_type),
                scope: exchange.scope.unwrap_or(current_grant.scope),
            };
            let new_cipher = secrets.encrypt(
                &serde_json::to_string(&new_grant)
                    .map_err(|e| DomainError::Internal(e.to_string()))?,
            )?;

            let mut tx = db.begin_write().await?;
            let updated: Option<(i64,)> = sqlx::query_as(
                r#"
                UPDATE "ScmConnection"
                SET "encryptedGrant" = $1,
                    "accessTokenExpiresAt" = CASE WHEN $2::bigint IS NOT NULL
                        THEN (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2 * 1000
                        ELSE NULL END,
                    "generation" = "generation" + 1,
                    "refreshClaimId" = NULL,
                    "refreshClaimedBy" = NULL,
                    "refreshClaimExpiresAt" = NULL,
                    "lastValidatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                    "lastErrorCode" = NULL,
                    "lastErrorMessage" = NULL,
                    "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
                WHERE "id" = $3
                  AND "state" = 'connected'
                  AND "generation" = $4
                  AND "refreshClaimId" = $5
                RETURNING "generation"
                "#,
            )
            .bind(&new_cipher)
            .bind(exchange.expires_in.filter(|s| *s > 0))
            .bind(connection_id)
            .bind(claimed_gen)
            .bind(&claim_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage_err)?;
            tx.commit().await?;

            if let Some((new_gen,)) = updated {
                Ok((new_access, new_gen))
            } else {
                Err(DomainError::Unavailable(
                    "Connection changed while refreshing credentials.".into(),
                ))
            }
        }
        Err(api_err) => {
            mark_scm_reconnect_required(db, connection_id, api_err.code(), &api_err.message())
                .await?;
            Err(DomainError::Unavailable(sanitize_err(&api_err.message())))
        }
    }
}

pub(crate) async fn mark_scm_reconnect_required(
    db: &Database,
    connection_id: &str,
    code: &str,
    message: &str,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "ScmConnection"
        SET "state" = 'reconnect_required',
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "lastErrorCode" = $1,
            "lastErrorMessage" = $2,
            "updatedAt" = $3
        WHERE "id" = $4 AND "state" <> 'disconnected'
        "#,
    )
    .bind(code)
    .bind(sanitize_err(message))
    .bind(now)
    .bind(connection_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}

pub async fn pause_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    config: &ScmProviderConfig,
) -> DomainResult<ScmConnectionStatusView> {
    require_owner(db, principal, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let updated = sqlx::query(
        r#"
        UPDATE "ScmConnection"
        SET "state" = 'paused',
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "updatedAt" = $1
        WHERE "workspaceId" = $2 AND "provider" = $3 AND "state" IN ('connected', 'error')
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if updated.rows_affected() == 0 {
        return Err(DomainError::validation(
            "Connection is not active to pause.",
        ));
    }
    sqlx::query(
        r#"UPDATE "ScmSyncState"
           SET "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "leaseGeneration" = "leaseGeneration" + 1, "updatedAt" = $1
           WHERE "workspaceId" = $2 AND "provider" = $3"#,
    )
    .bind(now)
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    get_connection_status(db, principal, workspace_id, provider, config).await
}

pub async fn resume_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    config: &ScmProviderConfig,
) -> DomainResult<ScmConnectionStatusView> {
    require_owner(db, principal, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let updated = sqlx::query(
        r#"
        UPDATE "ScmConnection"
        SET "state" = 'connected',
            "lastErrorCode" = NULL,
            "lastErrorMessage" = NULL,
            "updatedAt" = $1
        WHERE "workspaceId" = $2 AND "provider" = $3 AND "state" = 'paused' AND "encryptedGrant" IS NOT NULL
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if updated.rows_affected() == 0 {
        return Err(DomainError::validation(
            "Connection cannot be resumed; reconnect instead.",
        ));
    }
    sqlx::query(
        r#"UPDATE "ScmSyncState"
           SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
               "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
           WHERE "workspaceId" = $1 AND "provider" = $2"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    get_connection_status(db, principal, workspace_id, provider, config).await
}

pub async fn disconnect_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    config: &ScmProviderConfig,
) -> DomainResult<Value> {
    require_owner(db, principal, workspace_id).await?;
    let now = now_ms();
    if let Ok(mut guard) = SCM_ATTEMPTS.lock() {
        guard.retain(|_, a| !(a.workspace_id == workspace_id && a.provider == provider));
    }

    let instance_url: String = sqlx::query_scalar(
        r#"SELECT "instanceUrl" FROM "ScmConnection" WHERE "workspaceId" = $1 AND "provider" = $2"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?
    .unwrap_or_else(|| config.default_instance_url.clone());

    let mut tx = db.begin_write().await?;
    let p = provider.as_str();
    sqlx::query(r#"DELETE FROM "ScmIssueReference" WHERE "workspaceId" = $1 AND "provider" = $2"#)
        .bind(workspace_id)
        .bind(p)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "ScmChangeRequest" WHERE "workspaceId" = $1 AND "provider" = $2"#)
        .bind(workspace_id)
        .bind(p)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "ScmSyncState" WHERE "workspaceId" = $1 AND "provider" = $2"#)
        .bind(workspace_id)
        .bind(p)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "ScmRepository" WHERE "workspaceId" = $1 AND "provider" = $2"#)
        .bind(workspace_id)
        .bind(p)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

    sqlx::query(
        r#"
        UPDATE "ScmConnection"
        SET "encryptedGrant" = NULL,
            "accessTokenExpiresAt" = NULL,
            "refreshTokenExpiresAt" = NULL,
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "generation" = "generation" + 1,
            "state" = 'disconnected',
            "lastErrorCode" = NULL,
            "lastErrorMessage" = NULL,
            "updatedAt" = $1
        WHERE "workspaceId" = $2 AND "provider" = $3
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .bind(p)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;

    let revoke_url = provider.revoke_url(&instance_url);
    Ok(json!({
        "ok": true,
        "provider": p,
        "state": "disconnected",
        "revokeUrl": revoke_url,
        "message": format!(
            "{} disconnected and private synced data removed. To revoke access on {} as well, remove Verk in your provider application settings.",
            provider.display_name(),
            provider.display_name()
        )
    }))
}

/// Called inside `backup::restore` so restored archives preserve mappings & policies
/// while disabling restored GitLab/Bitbucket/Azure DevOps credentials until reconnect.
pub async fn reset_restored_scm_credentials(tx: &mut verk_db::WriteTx) -> DomainResult<()> {
    let has_table: bool =
        sqlx::query_scalar(r#"SELECT to_regclass('"ScmConnection"') IS NOT NULL"#)
            .fetch_one(tx.conn())
            .await
            .unwrap_or(false);
    if !has_table {
        return Ok(());
    }
    let now = now_ms();
    sqlx::query(
        r#"
        UPDATE "ScmConnection"
        SET "encryptedGrant" = NULL,
            "accessTokenExpiresAt" = NULL,
            "refreshTokenExpiresAt" = NULL,
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "generation" = "generation" + 1,
            "state" = 'reconnect_required',
            "lastErrorCode" = 'RESTORED_BACKUP',
            "lastErrorMessage" = 'Reconnect this provider after restoring your workspace from backup.',
            "updatedAt" = $1
        WHERE "state" <> 'disconnected'
        "#,
    )
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    sqlx::query(
        r#"
        UPDATE "ScmSyncState"
        SET "leaseOwner" = NULL,
            "leaseExpiresAt" = NULL,
            "leaseGeneration" = "leaseGeneration" + 1,
            "updatedAt" = $1
        "#,
    )
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    Ok(())
}

pub async fn get_connection_status(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    config: &ScmProviderConfig,
) -> DomainResult<ScmConnectionStatusView> {
    require_owner(db, principal, workspace_id).await?;
    let p = provider.as_str();

    #[derive(sqlx::FromRow)]
    struct ConnRow {
        id: String,
        instance_url: String,
        organization_name: Option<String>,
        external_user_id: String,
        external_login: String,
        external_display_name: Option<String>,
        state: String,
        generation: i64,
        access_token_expires_at: Option<i64>,
        last_validated_at: Option<i64>,
        last_error_code: Option<String>,
        last_error_message: Option<String>,
        updated_at: i64,
    }

    let conn_row: Option<ConnRow> = sqlx::query_as(
        r#"
        SELECT "id" AS id,
               "instanceUrl" AS instance_url,
               "organizationName" AS organization_name,
               "externalUserId" AS external_user_id,
               "externalLogin" AS external_login,
               "externalDisplayName" AS external_display_name,
               "state" AS state,
               "generation" AS generation,
               "accessTokenExpiresAt" AS access_token_expires_at,
               "lastValidatedAt" AS last_validated_at,
               "lastErrorCode" AS last_error_code,
               "lastErrorMessage" AS last_error_message,
               "updatedAt" AS updated_at
        FROM "ScmConnection"
        WHERE "workspaceId" = $1 AND "provider" = $2
        "#,
    )
    .bind(workspace_id)
    .bind(p)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let effective_instance = conn_row
        .as_ref()
        .map(|c| c.instance_url.clone())
        .unwrap_or_else(|| config.default_instance_url.clone());

    let connection = conn_row.map(|c| {
        json!({
            "id": c.id,
            "provider": p,
            "instanceUrl": c.instance_url,
            "organizationName": c.organization_name,
            "externalUserId": c.external_user_id,
            "externalLogin": c.external_login,
            "externalDisplayName": c.external_display_name,
            "state": c.state,
            "generation": c.generation,
            "accessTokenExpiresAt": c.access_token_expires_at.map(ms_to_iso),
            "lastValidatedAt": c.last_validated_at.map(ms_to_iso),
            "lastErrorCode": c.last_error_code,
            "lastErrorMessage": c.last_error_message,
            "updatedAt": ms_to_iso(c.updated_at),
        })
    });

    #[derive(sqlx::FromRow)]
    struct RepoRow {
        id: String,
        external_repo_id: String,
        owner_namespace: String,
        name: String,
        full_name: String,
        private_repo: i64,
        default_branch: String,
        html_url: String,
        team_id: String,
        team_name: String,
        project_id: Option<String>,
        project_name: Option<String>,
        enabled: i64,
        paused_reason: Option<String>,
        mapping_generation: i64,
        baseline_completed_at: Option<i64>,
        backfill_days: i64,
        muted: i64,
        last_success_at: Option<i64>,
        next_run_at: Option<i64>,
        last_error_message: Option<String>,
    }

    let repo_rows: Vec<RepoRow> = sqlx::query_as(
        r#"
        SELECT r."id" AS id,
               r."externalRepoId" AS external_repo_id,
               r."ownerNamespace" AS owner_namespace,
               r."name" AS name,
               r."fullName" AS full_name,
               r."privateRepo" AS private_repo,
               r."defaultBranch" AS default_branch,
               r."htmlUrl" AS html_url,
               r."teamId" AS team_id,
               t."name" AS team_name,
               r."projectId" AS project_id,
               proj."name" AS project_name,
               r."enabled" AS enabled,
               r."pausedReason" AS paused_reason,
               r."mappingGeneration" AS mapping_generation,
               r."baselineCompletedAt" AS baseline_completed_at,
               r."backfillDays" AS backfill_days,
               r."muted" AS muted,
               s."lastSuccessAt" AS last_success_at,
               s."nextRunAt" AS next_run_at,
               s."lastErrorMessage" AS last_error_message
        FROM "ScmRepository" r
        JOIN "Team" t ON t."id" = r."teamId"
        LEFT JOIN "Project" proj ON proj."id" = r."projectId"
        LEFT JOIN "ScmSyncState" s ON s."repositoryId" = r."id" AND s."resource" = 'change_requests'
        WHERE r."workspaceId" = $1 AND r."provider" = $2
        ORDER BY lower(r."fullName") ASC
        "#,
    )
    .bind(workspace_id)
    .bind(p)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let now = now_ms();
    let repositories: Vec<Value> = repo_rows
        .into_iter()
        .map(|r| {
            let stale = r.enabled != 0
                && r.last_success_at
                    .is_some_and(|ts| now - ts > 30 * 60 * 1000);
            json!({
                "id": r.id,
                "provider": p,
                "externalRepoId": r.external_repo_id,
                "ownerNamespace": r.owner_namespace,
                "name": r.name,
                "fullName": r.full_name,
                "private": r.private_repo != 0,
                "defaultBranch": r.default_branch,
                "htmlUrl": r.html_url,
                "teamId": r.team_id,
                "teamName": r.team_name,
                "projectId": r.project_id,
                "projectName": r.project_name,
                "enabled": r.enabled != 0,
                "pausedReason": r.paused_reason,
                "mappingGeneration": r.mapping_generation,
                "baselineCompletedAt": r.baseline_completed_at.map(ms_to_iso),
                "backfillDays": r.backfill_days,
                "muted": r.muted != 0,
                "lastSyncAt": r.last_success_at.map(ms_to_iso),
                "nextRunAt": r.next_run_at.map(ms_to_iso),
                "lastErrorMessage": r.last_error_message,
                "stale": stale,
            })
        })
        .collect();

    let legacy_suggestions: Vec<Value> = if provider == ScmProviderKind::GitLab {
        let rows: Vec<(String, String, String, String)> = sqlx::query_as(
            r#"SELECT "id", "name", "key", "gitlabProject"
               FROM "Team"
               WHERE "workspaceId" = $1 AND "gitlabProject" IS NOT NULL AND trim("gitlabProject") <> ''
               ORDER BY "name" ASC"#,
        )
        .bind(workspace_id)
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?;
        rows.into_iter()
            .map(|(tid, name, key, proj)| {
                json!({
                    "teamId": tid,
                    "teamName": name,
                    "teamKey": key,
                    "repository": proj,
                })
            })
            .collect()
    } else {
        Vec::new()
    };

    let (last_success, next_run, rate_rem): (Option<i64>, Option<i64>, Option<i64>) =
        sqlx::query_as(
            r#"SELECT max("lastSuccessAt"), min("nextRunAt"), min("rateLimitRemaining")
               FROM "ScmSyncState" WHERE "workspaceId" = $1 AND "provider" = $2"#,
        )
        .bind(workspace_id)
        .bind(p)
        .fetch_one(db.reader())
        .await
        .unwrap_or((None, None, None));

    let open_crs: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "ScmChangeRequest"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "state" = 'open' AND "hiddenByRevocation" = 0"#,
    )
    .bind(workspace_id)
    .bind(p)
    .fetch_one(db.reader())
    .await
    .unwrap_or(0);

    let suggested_links: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "ScmIssueReference"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "status" = 'suggested'"#,
    )
    .bind(workspace_id)
    .bind(p)
    .fetch_one(db.reader())
    .await
    .unwrap_or(0);

    Ok(ScmConnectionStatusView {
        provider: p.to_string(),
        display_name: provider.display_name().to_string(),
        change_request_label: provider.change_request_label().to_string(),
        configured: config.is_configured(),
        supports_device_flow: config.supports_device_flow(),
        default_instance_url: config.default_instance_url.clone(),
        revoke_url: provider.revoke_url(&effective_instance),
        connection,
        repositories,
        sync_health: json!({
            "lastSuccessAt": last_success.map(ms_to_iso),
            "nextRunAt": next_run.map(ms_to_iso),
            "rateLimitRemaining": rate_rem,
            "openChangeRequests": open_crs,
            "suggestedLinks": suggested_links,
            "stale": last_success.is_some_and(|ts| now - ts > 30 * 60 * 1000),
        }),
        legacy_suggestions,
    })
}
