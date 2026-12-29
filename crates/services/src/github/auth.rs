//! GitHub App device authorization, encrypted workspace token store,
//! coordinated multi-device token refresh, pause/resume, disconnect, and restore reset.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GITHUB_CREDENTIAL_NAMESPACE, GITHUB_MAX_NAME_LEN, Principal,
    ms_to_iso, new_id, now_ms, random_token, sanitize_provider_text,
};

use crate::secrets::SecretStore;

use super::client::{GitHubApiError, GitHubClient, GitHubUser};
use super::{
    GitHubAppConfig, GitHubFeatureFlags, require_workspace_owner_session, sanitize_error_message,
    storage_err,
};

const REFRESH_CLAIM_TTL_MS: i64 = 30_000;
const REFRESH_AHEAD_MS: i64 = 5 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EncryptedGrantPayload {
    pub version: u8,
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub token_type: String,
    pub scope: String,
}

#[derive(Debug, Clone)]
enum AttemptStage {
    Pending {
        device_code: String,
        interval_secs: i64,
        next_poll_at_ms: i64,
    },
    AwaitingConfirmation {
        user: Box<GitHubUser>,
        grant: Box<EncryptedGrantPayload>,
        access_expires_at: Option<i64>,
        refresh_expires_at: Option<i64>,
        account_mismatch_login: Option<String>,
    },
    Denied,
    Expired,
    Cancelled,
}

#[derive(Debug, Clone)]
struct DeviceAttempt {
    attempt_id: String,
    workspace_id: String,
    owner_user_id: String,
    owner_google_sub: Option<String>,
    session_fingerprint: String,
    app_id: String,
    app_slug: String,
    client_id: String,
    user_code: String,
    verification_uri: String,
    expires_at_ms: i64,
    stage: AttemptStage,
}

static DEVICE_ATTEMPTS: LazyLock<Mutex<HashMap<String, DeviceAttempt>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn prune_expired_attempts(map: &mut HashMap<String, DeviceAttempt>, now: i64) {
    // Drop completed/cancelled attempts older than 15 minutes past expiry.
    map.retain(|_, attempt| attempt.expires_at_ms + 15 * 60 * 1000 > now);
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStartView {
    pub attempt_id: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_at: String,
    pub interval_secs: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceAttemptView {
    pub attempt_id: String,
    pub status: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_at: String,
    pub interval_secs: i64,
    pub next_poll_in_secs: i64,
    pub github_account: Option<Value>,
    pub message: Option<String>,
}

pub type DevicePollView = DeviceAttemptView;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfirmAttemptInput {
    pub confirm: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubConnectionStatusView {
    pub configured: bool,
    pub app_slug: String,
    pub install_app_url: String,
    pub manage_access_url: String,
    pub revoke_url: String,
    pub connection: Option<Value>,
    pub installations: Vec<Value>,
    pub repositories: Vec<Value>,
    pub sync_health: Value,
    pub legacy_suggestions: Vec<Value>,
    pub feature_flags: GitHubFeatureFlags,
}

/// Starts a new GitHub App Device Authorization attempt bound to the workspace owner
/// and current local session. Enforces one active attempt per owner/workspace.
pub async fn start_device_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    config: &GitHubAppConfig,
) -> DomainResult<DeviceFlowStartView> {
    let owner_google_sub = require_workspace_owner_session(db, principal, workspace_id).await?;
    let client_id = config.require_client_id()?.to_string();
    let client = GitHubClient::new(config.endpoints.clone())?;

    let device = client.start_device_flow(&client_id).await.map_err(|err| {
        DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
    })?;

    let verification_uri = if config.endpoints.allow_loopback_http {
        device.verification_uri.clone()
    } else {
        verk_domain::validate_github_web_url(&device.verification_uri)
            .unwrap_or_else(|_| "https://github.com/login/device".to_string())
    };

    let now = now_ms();
    let expires_in = device.expires_in.clamp(60, 1800);
    let interval_secs = device.interval.clamp(1, 30);
    let expires_at_ms = now + expires_in * 1000;
    let attempt_id = format!("ghdev_{}", random_token(16));

    let attempt = DeviceAttempt {
        attempt_id: attempt_id.clone(),
        workspace_id: workspace_id.to_string(),
        owner_user_id: principal.user_id.clone(),
        owner_google_sub,
        session_fingerprint: session_fingerprint.to_string(),
        app_id: config.app_id.clone(),
        app_slug: config.app_slug.clone(),
        client_id,
        user_code: device.user_code.clone(),
        verification_uri: verification_uri.clone(),
        expires_at_ms,
        stage: AttemptStage::Pending {
            device_code: device.device_code,
            interval_secs,
            next_poll_at_ms: now + interval_secs * 1000,
        },
    };

    let mut guard = DEVICE_ATTEMPTS
        .lock()
        .map_err(|_| DomainError::Internal("Device attempt store lock poisoned".into()))?;
    prune_expired_attempts(&mut guard, now);
    // Enforce strictly one active attempt per (owner_user_id, workspace_id, session_fingerprint).
    guard.retain(|_, existing| {
        !(existing.workspace_id == workspace_id
            && existing.owner_user_id == principal.user_id
            && existing.session_fingerprint == session_fingerprint)
    });
    guard.insert(attempt_id.clone(), attempt);

    Ok(DeviceFlowStartView {
        attempt_id,
        user_code: device.user_code,
        verification_uri,
        expires_at: ms_to_iso(expires_at_ms),
        interval_secs,
    })
}

/// Polls an in-memory GitHub Device Authorization attempt. Enforces GitHub's polling
/// interval, handles `slow_down`, `access_denied`, timeout, cancellation, and moves
/// to `awaiting_confirmation` after fetching the returned GitHub account via `GET /user`.
pub async fn poll_device_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    attempt_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<DevicePollView> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let now = now_ms();

    let snapshot = {
        let mut guard = DEVICE_ATTEMPTS
            .lock()
            .map_err(|_| DomainError::Internal("Device attempt store lock poisoned".into()))?;
        prune_expired_attempts(&mut guard, now);
        let attempt = guard
            .get_mut(attempt_id)
            .filter(|a| {
                a.workspace_id == workspace_id
                    && a.owner_user_id == principal.user_id
                    && a.session_fingerprint == session_fingerprint
            })
            .ok_or_else(|| {
                DomainError::not_found("GitHub authorization attempt not found or expired")
            })?;

        if now >= attempt.expires_at_ms && matches!(attempt.stage, AttemptStage::Pending { .. }) {
            attempt.stage = AttemptStage::Expired;
        }
        attempt.clone()
    };

    match snapshot.stage {
        AttemptStage::Cancelled => Ok(DevicePollView {
            attempt_id: snapshot.attempt_id,
            status: "cancelled".to_string(),
            user_code: snapshot.user_code,
            verification_uri: snapshot.verification_uri,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            github_account: None,
            message: Some("GitHub connection cancelled.".to_string()),
        }),
        AttemptStage::Expired => Ok(DevicePollView {
            attempt_id: snapshot.attempt_id,
            status: "expired".to_string(),
            user_code: snapshot.user_code,
            verification_uri: snapshot.verification_uri,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            github_account: None,
            message: Some("The device code expired. Start a new GitHub connection.".to_string()),
        }),
        AttemptStage::Denied => Ok(DevicePollView {
            attempt_id: snapshot.attempt_id,
            status: "denied".to_string(),
            user_code: snapshot.user_code,
            verification_uri: snapshot.verification_uri,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            github_account: None,
            message: Some("GitHub authorization was declined.".to_string()),
        }),
        AttemptStage::AwaitingConfirmation {
            user,
            account_mismatch_login,
            ..
        } => Ok(DevicePollView {
            attempt_id: snapshot.attempt_id,
            status: if account_mismatch_login.is_some() {
                "account_mismatch".to_string()
            } else {
                "awaiting_confirmation".to_string()
            },
            user_code: snapshot.user_code,
            verification_uri: snapshot.verification_uri,
            expires_at: ms_to_iso(snapshot.expires_at_ms),
            interval_secs: 0,
            next_poll_in_secs: 0,
            github_account: Some(json!({
                "id": user.id,
                "login": sanitize_provider_text(&user.login, GITHUB_MAX_NAME_LEN),
                "name": user.name.as_deref().map(|n| sanitize_provider_text(n, GITHUB_MAX_NAME_LEN)),
                "avatarUrl": user.avatar_url,
            })),
            message: account_mismatch_login.map(|expected| {
                format!(
                    "This workspace is connected to GitHub account @{expected}. Sign in as @{expected}, or disconnect GitHub first to switch accounts."
                )
            }),
        }),
        AttemptStage::Pending {
            device_code,
            interval_secs,
            next_poll_at_ms,
        } => {
            if now < next_poll_at_ms {
                let wait_secs = ((next_poll_at_ms - now) + 999) / 1000;
                return Ok(DevicePollView {
                    attempt_id: snapshot.attempt_id,
                    status: "pending".to_string(),
                    user_code: snapshot.user_code,
                    verification_uri: snapshot.verification_uri,
                    expires_at: ms_to_iso(snapshot.expires_at_ms),
                    interval_secs,
                    next_poll_in_secs: wait_secs.max(1),
                    github_account: None,
                    message: Some("Waiting for authorization on GitHub…".to_string()),
                });
            }

            let client = GitHubClient::new(config.endpoints.clone())?;
            let exchange = client
                .poll_device_token(&snapshot.client_id, &device_code)
                .await
                .map_err(|err| {
                    DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
                })?;

            if let Some(err_code) = exchange.error.as_deref() {
                match err_code {
                    "authorization_pending" => {
                        let next_at = now_ms() + interval_secs * 1000;
                        if let Ok(mut guard) = DEVICE_ATTEMPTS.lock()
                            && let Some(attempt) = guard.get_mut(attempt_id)
                        {
                            attempt.stage = AttemptStage::Pending {
                                device_code,
                                interval_secs,
                                next_poll_at_ms: next_at,
                            };
                        }
                        return Ok(DevicePollView {
                            attempt_id: snapshot.attempt_id,
                            status: "pending".to_string(),
                            user_code: snapshot.user_code,
                            verification_uri: snapshot.verification_uri,
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs,
                            next_poll_in_secs: interval_secs,
                            github_account: None,
                            message: Some("Waiting for authorization on GitHub…".to_string()),
                        });
                    }
                    "slow_down" => {
                        let new_interval = exchange
                            .interval
                            .unwrap_or(interval_secs + 5)
                            .clamp(interval_secs + 5, 60);
                        let next_at = now_ms() + new_interval * 1000;
                        if let Ok(mut guard) = DEVICE_ATTEMPTS.lock()
                            && let Some(attempt) = guard.get_mut(attempt_id)
                        {
                            attempt.stage = AttemptStage::Pending {
                                device_code,
                                interval_secs: new_interval,
                                next_poll_at_ms: next_at,
                            };
                        }
                        return Ok(DevicePollView {
                            attempt_id: snapshot.attempt_id,
                            status: "slow_down".to_string(),
                            user_code: snapshot.user_code,
                            verification_uri: snapshot.verification_uri,
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: new_interval,
                            next_poll_in_secs: new_interval,
                            github_account: None,
                            message: Some("GitHub asked Verk to poll more slowly.".to_string()),
                        });
                    }
                    "expired_token" => {
                        if let Ok(mut guard) = DEVICE_ATTEMPTS.lock()
                            && let Some(attempt) = guard.get_mut(attempt_id)
                        {
                            attempt.stage = AttemptStage::Expired;
                        }
                        return Ok(DevicePollView {
                            attempt_id: snapshot.attempt_id,
                            status: "expired".to_string(),
                            user_code: snapshot.user_code,
                            verification_uri: snapshot.verification_uri,
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: 0,
                            next_poll_in_secs: 0,
                            github_account: None,
                            message: Some(
                                "The device code expired. Start a new GitHub connection."
                                    .to_string(),
                            ),
                        });
                    }
                    "access_denied" => {
                        if let Ok(mut guard) = DEVICE_ATTEMPTS.lock()
                            && let Some(attempt) = guard.get_mut(attempt_id)
                        {
                            attempt.stage = AttemptStage::Denied;
                        }
                        return Ok(DevicePollView {
                            attempt_id: snapshot.attempt_id,
                            status: "denied".to_string(),
                            user_code: snapshot.user_code,
                            verification_uri: snapshot.verification_uri,
                            expires_at: ms_to_iso(snapshot.expires_at_ms),
                            interval_secs: 0,
                            next_poll_in_secs: 0,
                            github_account: None,
                            message: Some("GitHub authorization was declined.".to_string()),
                        });
                    }
                    other => {
                        return Err(DomainError::Unavailable(sanitize_error_message(&format!(
                            "GitHub authorization error: {other}"
                        ))));
                    }
                }
            }

            let access_token = exchange.access_token.filter(|s| !s.is_empty()).ok_or_else(|| {
                DomainError::Unavailable("GitHub did not return an access token.".to_string())
            })?;

            // Verify account identity via GET /user before requesting user confirmation.
            let user = client
                .get_authenticated_user(&access_token)
                .await
                .map_err(|err| {
                    DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
                })?;

            // Reconnect must match the saved immutable numeric GitHub user ID.
            let existing: Option<(i64, String, String)> = sqlx::query_as(
                r#"SELECT "githubUserId", "githubLogin", "state" FROM "GitHubConnection" WHERE "workspaceId" = $1"#,
            )
            .bind(workspace_id)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?;

            let mismatch = existing.and_then(|(saved_id, saved_login, state)| {
                if state != "disconnected" && saved_id != user.id {
                    Some(saved_login)
                } else {
                    None
                }
            });

            let now_after = now_ms();
            let access_expires_at = exchange
                .expires_in
                .filter(|s| *s > 0)
                .map(|s| now_after + s * 1000);
            let refresh_expires_at = exchange
                .refresh_token_expires_in
                .filter(|s| *s > 0)
                .map(|s| now_after + s * 1000);

            let grant = EncryptedGrantPayload {
                version: 1,
                access_token,
                refresh_token: exchange.refresh_token.filter(|s| !s.is_empty()),
                token_type: exchange.token_type.unwrap_or_else(|| "bearer".to_string()),
                scope: exchange.scope.unwrap_or_default(),
            };

            let status = if mismatch.is_some() {
                "account_mismatch".to_string()
            } else {
                "awaiting_confirmation".to_string()
            };
            let message = mismatch.as_ref().map(|expected| {
                format!(
                    "This workspace is connected to GitHub account @{expected}. Sign in as @{expected}, or disconnect GitHub first to switch accounts."
                )
            });

            let account_json = json!({
                "id": user.id,
                "login": sanitize_provider_text(&user.login, GITHUB_MAX_NAME_LEN),
                "name": user.name.as_deref().map(|n| sanitize_provider_text(n, GITHUB_MAX_NAME_LEN)),
                "avatarUrl": user.avatar_url,
            });

            if let Ok(mut guard) = DEVICE_ATTEMPTS.lock()
                && let Some(attempt) = guard.get_mut(attempt_id)
            {
                attempt.stage = AttemptStage::AwaitingConfirmation {
                    user: Box::new(user),
                    grant: Box::new(grant),
                    access_expires_at,
                    refresh_expires_at,
                    account_mismatch_login: mismatch,
                };
            }

            Ok(DevicePollView {
                attempt_id: snapshot.attempt_id,
                status,
                user_code: snapshot.user_code,
                verification_uri: snapshot.verification_uri,
                expires_at: ms_to_iso(snapshot.expires_at_ms),
                interval_secs: 0,
                next_poll_in_secs: 0,
                github_account: Some(account_json),
                message,
            })
        }
    }
}

/// Cancels an active in-memory GitHub Device Authorization attempt.
pub async fn cancel_device_attempt(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    attempt_id: &str,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let mut guard = DEVICE_ATTEMPTS
        .lock()
        .map_err(|_| DomainError::Internal("Device attempt store lock poisoned".into()))?;
    if let Some(attempt) = guard.get_mut(attempt_id)
        && attempt.workspace_id == workspace_id
        && attempt.owner_user_id == principal.user_id
        && attempt.session_fingerprint == session_fingerprint
    {
        attempt.stage = AttemptStage::Cancelled;
    }
    Ok(json!({ "ok": true, "attemptId": attempt_id, "status": "cancelled" }))
}

/// Explicitly confirms the returned GitHub account, encrypts the token pair with
/// `SecretStore::encrypt`, persists `"GitHubConnection"`, and kicks off installation discovery.
pub async fn confirm_device_attempt(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    session_fingerprint: &str,
    attempt_id: &str,
    input: ConfirmAttemptInput,
    config: &GitHubAppConfig,
) -> DomainResult<GitHubConnectionStatusView> {
    let owner_google_sub = require_workspace_owner_session(db, principal, workspace_id).await?;
    if !input.confirm {
        cancel_device_attempt(db, principal, workspace_id, session_fingerprint, attempt_id).await?;
        return get_connection_status(db, principal, workspace_id, config).await;
    }

    let attempt = {
        let mut guard = DEVICE_ATTEMPTS
            .lock()
            .map_err(|_| DomainError::Internal("Device attempt store lock poisoned".into()))?;
        let candidate = guard
            .get(attempt_id)
            .filter(|a| {
                a.workspace_id == workspace_id
                    && a.owner_user_id == principal.user_id
                    && a.session_fingerprint == session_fingerprint
            })
            .cloned()
            .ok_or_else(|| {
                DomainError::not_found("GitHub authorization attempt not found or expired")
            })?;
        // Consume attempt once confirmed.
        guard.remove(attempt_id);
        candidate
    };

    let AttemptStage::AwaitingConfirmation {
        user,
        grant,
        access_expires_at,
        refresh_expires_at,
        account_mismatch_login,
    } = attempt.stage
    else {
        return Err(DomainError::validation(
            "Complete GitHub authorization in your browser before confirming.",
        ));
    };

    if let Some(expected) = account_mismatch_login {
        return Err(DomainError::conflict(
            format!(
                "Reconnect requires GitHub account @{expected}. Disconnect GitHub first to switch accounts."
            ),
            None,
        ));
    }

    let plaintext = serde_json::to_string(&grant)
        .map_err(|e| DomainError::Internal(format!("Failed to serialize GitHub grant: {e}")))?;
    let ciphertext = secrets.encrypt(&plaintext)?;

    let login = sanitize_provider_text(&user.login, GITHUB_MAX_NAME_LEN);
    let display_name = user
        .name
        .as_deref()
        .map(|n| sanitize_provider_text(n, GITHUB_MAX_NAME_LEN));
    let avatar_url = user.avatar_url.filter(|u| {
        url::Url::parse(u)
            .map(|p| {
                p.scheme() == "https"
                    && p.host_str()
                        .is_some_and(|h| h.ends_with(".githubusercontent.com") || h == "github.com")
            })
            .unwrap_or(false)
    });

    let now = now_ms();
    let new_conn_id = new_id();
    let mut tx = db.begin_write().await?;

    let existing: Option<(String, i64, String, i64)> = sqlx::query_as(
        r#"SELECT "id", "githubUserId", "state", "generation" FROM "GitHubConnection" WHERE "workspaceId" = $1 FOR UPDATE"#,
    )
    .bind(workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;

    let conn_id = if let Some((existing_id, saved_user_id, saved_state, saved_gen)) = existing {
        if saved_state != "disconnected" && saved_user_id != user.id {
            return Err(DomainError::conflict(
                "Disconnect the existing GitHub account before connecting a different GitHub user.",
                None,
            ));
        }
        sqlx::query(
            r#"
            UPDATE "GitHubConnection"
            SET "ownerUserId" = $1,
                "ownerGoogleSub" = COALESCE($2, "ownerGoogleSub"),
                "githubUserId" = $3,
                "githubLogin" = $4,
                "githubName" = $5,
                "githubAvatarUrl" = $6,
                "appId" = $7,
                "appSlug" = $8,
                "credentialNamespace" = $9,
                "encryptedGrant" = $10,
                "accessTokenExpiresAt" = $11,
                "refreshTokenExpiresAt" = $12,
                "generation" = $13,
                "refreshClaimId" = NULL,
                "refreshClaimedBy" = NULL,
                "refreshClaimExpiresAt" = NULL,
                "state" = 'connected',
                "lastValidatedAt" = $14,
                "lastErrorCode" = NULL,
                "lastErrorMessage" = NULL,
                "updatedAt" = $14
            WHERE "id" = $15
            "#,
        )
        .bind(&principal.user_id)
        .bind(
            owner_google_sub
                .as_deref()
                .or(attempt.owner_google_sub.as_deref()),
        )
        .bind(user.id)
        .bind(&login)
        .bind(&display_name)
        .bind(&avatar_url)
        .bind(&attempt.app_id)
        .bind(&attempt.app_slug)
        .bind(GITHUB_CREDENTIAL_NAMESPACE)
        .bind(&ciphertext)
        .bind(access_expires_at)
        .bind(refresh_expires_at)
        .bind(saved_gen + 1)
        .bind(now)
        .bind(&existing_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
        existing_id
    } else {
        sqlx::query(
            r#"
            INSERT INTO "GitHubConnection"
                ("id", "workspaceId", "ownerUserId", "ownerGoogleSub",
                 "githubUserId", "githubLogin", "githubName", "githubAvatarUrl",
                 "appId", "appSlug", "credentialNamespace", "encryptedGrant",
                 "accessTokenExpiresAt", "refreshTokenExpiresAt", "generation",
                 "state", "lastValidatedAt", "featureFlagsJson", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 1, 'connected', $15, $16, $15, $15)
            "#,
        )
        .bind(&new_conn_id)
        .bind(workspace_id)
        .bind(&principal.user_id)
        .bind(owner_google_sub.as_deref().or(attempt.owner_google_sub.as_deref()))
        .bind(user.id)
        .bind(&login)
        .bind(&display_name)
        .bind(&avatar_url)
        .bind(&attempt.app_id)
        .bind(&attempt.app_slug)
        .bind(GITHUB_CREDENTIAL_NAMESPACE)
        .bind(&ciphertext)
        .bind(access_expires_at)
        .bind(refresh_expires_at)
        .bind(now)
        .bind(serde_json::to_string(&GitHubFeatureFlags::default()).unwrap_or_else(|_| "{}".into()))
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
        new_conn_id
    };

    // Un-hide previously hidden PRs on successful reconnect of the same account.
    sqlx::query(
        r#"UPDATE "GitHubPullRequest" SET "hiddenByRevocation" = 0, "updatedAt" = $1 WHERE "workspaceId" = $2"#,
    )
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;

    // Best-effort initial installation discovery right after confirming (outside any write tx).
    let _ =
        super::sync::refresh_installations_internal(db, secrets, workspace_id, &conn_id, config)
            .await;

    get_connection_status(db, principal, workspace_id, config).await
}

/// Loads a valid decrypted access token for a connected workspace, transparently
/// coordinating token rotation across devices when the token is near expiry or when
/// `force_refresh` is requested after a 401.
pub(crate) async fn acquire_access_token(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &GitHubAppConfig,
    worker_id: &str,
    force_refresh: bool,
    seen_generation: Option<i64>,
) -> DomainResult<(String, i64)> {
    let row: Option<(String, Option<String>, Option<i64>, i64)> = sqlx::query_as(
        r#"SELECT "state", "encryptedGrant", "accessTokenExpiresAt", "generation"
           FROM "GitHubConnection" WHERE "id" = $1"#,
    )
    .bind(connection_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let (state, encrypted_opt, expires_at, generation) =
        row.ok_or_else(|| DomainError::not_found("GitHub connection not found"))?;

    if state != "connected" {
        return Err(DomainError::Unavailable(format!(
            "GitHub connection is {state}. Reconnect or resume in Settings."
        )));
    }

    let encrypted = encrypted_opt.ok_or_else(|| {
        DomainError::Unavailable("GitHub credentials are not present. Reconnect GitHub.".into())
    })?;

    // If another device already refreshed past seen_generation, just return the newer token!
    if let Some(prev_gen) = seen_generation
        && generation > prev_gen
    {
        let grant: EncryptedGrantPayload = serde_json::from_str(&secrets.decrypt(&encrypted)?)
            .map_err(|_| DomainError::Internal("Corrupted GitHub credential payload".into()))?;
        return Ok((grant.access_token, generation));
    }

    let db_now: i64 =
        sqlx::query_scalar("SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint")
            .fetch_one(db.reader())
            .await
            .map_err(storage_err)?;

    let needs_refresh =
        force_refresh || expires_at.is_some_and(|exp| exp <= db_now + REFRESH_AHEAD_MS);

    if !needs_refresh {
        let grant: EncryptedGrantPayload = serde_json::from_str(&secrets.decrypt(&encrypted)?)
            .map_err(|_| DomainError::Internal("Corrupted GitHub credential payload".into()))?;
        return Ok((grant.access_token, generation));
    }

    coordinated_refresh_token(db, secrets, connection_id, config, worker_id, generation).await
}

/// Coordinates GitHub user token rotation across multiple Verk desktop devices sharing
/// the same PostgreSQL database:
/// 1. Atomically acquires a short exclusive refresh claim using database time.
/// 2. Commits the claim, then calls GitHub outside any database transaction.
/// 3. Atomically replaces the encrypted token pair and increments `generation` ONLY IF
///    the claim ID, generation, and connected state still match.
/// 4. Concurrent workers wait briefly and reload the persisted successor generation.
pub async fn coordinated_refresh_token(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &GitHubAppConfig,
    worker_id: &str,
    expected_generation: i64,
) -> DomainResult<(String, i64)> {
    let claim_id = format!("ghref_{}", random_token(12));

    // Step 1: Attempt to acquire exclusive refresh claim using PostgreSQL clock_timestamp().
    let mut tx = db.begin_write().await?;
    let claimed: Option<(Option<String>, i64)> = sqlx::query_as(
        r#"
        UPDATE "GitHubConnection"
        SET "refreshClaimId" = $1,
            "refreshClaimedBy" = $2,
            "refreshClaimExpiresAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $3,
            "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
        WHERE "id" = $4
          AND "state" = 'connected'
          AND "generation" = $5
          AND ("refreshClaimExpiresAt" IS NULL
               OR "refreshClaimExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)
        RETURNING "encryptedGrant", "generation"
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

    let Some((encrypted_opt, claimed_gen)) = claimed else {
        // Another worker holds the claim or already rotated the generation. Wait and reload.
        for _ in 0..20 {
            tokio::time::sleep(Duration::from_millis(100)).await;
            let current: Option<(String, Option<String>, i64, Option<i64>)> = sqlx::query_as(
                r#"SELECT "state", "encryptedGrant", "generation", "refreshClaimExpiresAt"
                   FROM "GitHubConnection" WHERE "id" = $1"#,
            )
            .bind(connection_id)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?;

            let Some((state, enc, current_gen, claim_exp)) = current else {
                return Err(DomainError::not_found("GitHub connection removed"));
            };
            if state != "connected" {
                return Err(DomainError::Unavailable(format!(
                    "GitHub connection is {state}. Reconnect GitHub."
                )));
            }
            if current_gen > expected_generation
                && let Some(ciphertext) = enc
            {
                let grant: EncryptedGrantPayload =
                    serde_json::from_str(&secrets.decrypt(&ciphertext)?).map_err(|_| {
                        DomainError::Internal("Corrupted GitHub credential payload".into())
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
            "GitHub token refresh is in progress on another device. Retry shortly.".into(),
        ));
    };

    let ciphertext = encrypted_opt.ok_or_else(|| {
        DomainError::Unavailable("GitHub grant missing. Reconnect GitHub.".into())
    })?;
    let current_grant: EncryptedGrantPayload = serde_json::from_str(&secrets.decrypt(&ciphertext)?)
        .map_err(|_| DomainError::Internal("Corrupted GitHub credential payload".into()))?;

    let Some(refresh_token) = current_grant.refresh_token.as_deref() else {
        // Non-expiring token or missing refresh token -> mark reconnect required.
        mark_reconnect_required(
            db,
            connection_id,
            "MISSING_REFRESH_TOKEN",
            "GitHub token expired and no refresh token is available. Reconnect GitHub.",
        )
        .await?;
        return Err(DomainError::unauthorized(
            "GitHub session expired. Reconnect GitHub.",
        ));
    };

    let client_id = config.require_client_id()?;
    let client = GitHubClient::new(config.endpoints.clone())?;

    // Step 2: Refresh token outside any database write transaction!
    let exchange_result = client.refresh_user_token(client_id, refresh_token).await;

    match exchange_result {
        Ok(exchange) => {
            if let Some(err_code) = exchange.error.as_deref() {
                // GitHub rejected the refresh token (revoked/expired/consumed). Stop retries.
                mark_reconnect_required(
                    db,
                    connection_id,
                    "REFRESH_REJECTED",
                    &format!("GitHub refresh failed ({err_code}). Reconnect GitHub."),
                )
                .await?;
                return Err(DomainError::unauthorized(
                    "GitHub authorization expired. Reconnect GitHub.",
                ));
            }
            let Some(new_access) = exchange.access_token.filter(|s| !s.is_empty()) else {
                mark_reconnect_required(
                    db,
                    connection_id,
                    "REFRESH_EMPTY",
                    "GitHub did not return a refreshed token. Reconnect GitHub.",
                )
                .await?;
                return Err(DomainError::unauthorized(
                    "GitHub authorization expired. Reconnect GitHub.",
                ));
            };

            let new_grant = EncryptedGrantPayload {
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

            // Step 3: Atomically swap token pair ONLY IF claim and generation still match and not disconnected.
            let mut tx = db.begin_write().await?;
            let updated: Option<(i64,)> = sqlx::query_as(
                r#"
                UPDATE "GitHubConnection"
                SET "encryptedGrant" = $1,
                    "accessTokenExpiresAt" = CASE WHEN $2::bigint IS NOT NULL
                        THEN (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2 * 1000
                        ELSE NULL END,
                    "refreshTokenExpiresAt" = CASE WHEN $3::bigint IS NOT NULL
                        THEN (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $3 * 1000
                        ELSE "refreshTokenExpiresAt" END,
                    "generation" = "generation" + 1,
                    "refreshClaimId" = NULL,
                    "refreshClaimedBy" = NULL,
                    "refreshClaimExpiresAt" = NULL,
                    "lastValidatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                    "lastErrorCode" = NULL,
                    "lastErrorMessage" = NULL,
                    "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
                WHERE "id" = $4
                  AND "state" = 'connected'
                  AND "generation" = $5
                  AND "refreshClaimId" = $6
                RETURNING "generation"
                "#,
            )
            .bind(&new_cipher)
            .bind(exchange.expires_in.filter(|s| *s > 0))
            .bind(exchange.refresh_token_expires_in.filter(|s| *s > 0))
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
                // Connection was disconnected or superseded while refresh was in-flight; never revive it!
                Err(DomainError::Unavailable(
                    "GitHub connection changed while refreshing credentials.".into(),
                ))
            }
        }
        Err(api_err) => {
            // If an exchange may have consumed the refresh token (e.g., dropped response / protocol),
            // stop retries and offer Reconnect GitHub rather than burning loops.
            let (code, msg) = match api_err {
                GitHubApiError::Transient { status: 0, message } => (
                    "REFRESH_LOST_RESPONSE",
                    format!("{message} Reconnect GitHub if retries fail."),
                ),
                other => (other.code(), other.sanitized_message()),
            };
            mark_reconnect_required(db, connection_id, code, &msg).await?;
            Err(DomainError::Unavailable(sanitize_error_message(&msg)))
        }
    }
}

pub(crate) async fn mark_reconnect_required(
    db: &Database,
    connection_id: &str,
    error_code: &str,
    message: &str,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "GitHubConnection"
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
    .bind(error_code)
    .bind(sanitize_error_message(message))
    .bind(now)
    .bind(connection_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}

/// Pauses GitHub sync across all devices while preserving repository mappings and tokens.
pub async fn pause_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<GitHubConnectionStatusView> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let updated = sqlx::query(
        r#"
        UPDATE "GitHubConnection"
        SET "state" = 'paused',
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "updatedAt" = $1
        WHERE "workspaceId" = $2 AND "state" IN ('connected', 'error')
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if updated.rows_affected() == 0 {
        return Err(DomainError::validation(
            "GitHub connection is not active to pause.",
        ));
    }
    sqlx::query(
        r#"UPDATE "GitHubSyncState"
           SET "leaseOwner" = NULL, "leaseExpiresAt" = NULL, "leaseGeneration" = "leaseGeneration" + 1, "updatedAt" = $1
           WHERE "workspaceId" = $2"#,
    )
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    get_connection_status(db, principal, workspace_id, config).await
}

/// Resumes a paused GitHub connection and reschedules due sync.
pub async fn resume_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<GitHubConnectionStatusView> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let updated = sqlx::query(
        r#"
        UPDATE "GitHubConnection"
        SET "state" = 'connected',
            "lastErrorCode" = NULL,
            "lastErrorMessage" = NULL,
            "updatedAt" = $1
        WHERE "workspaceId" = $2 AND "state" = 'paused' AND "encryptedGrant" IS NOT NULL
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if updated.rows_affected() == 0 {
        return Err(DomainError::validation(
            "GitHub connection cannot be resumed; reconnect GitHub instead.",
        ));
    }
    sqlx::query(
        r#"UPDATE "GitHubSyncState"
           SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
               "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
           WHERE "workspaceId" = $1"#,
    )
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    get_connection_status(db, principal, workspace_id, config).await
}

/// Disconnects GitHub for the workspace: invalidates claims, removes encrypted tokens,
/// cancels pending GitHub jobs, and deletes provider-derived private cache and links across
/// devices while keeping user-written issue content and completed activity history.
pub async fn disconnect_connection(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let now = now_ms();

    // Clear any in-memory device attempts for this workspace.
    if let Ok(mut guard) = DEVICE_ATTEMPTS.lock() {
        guard.retain(|_, a| a.workspace_id != workspace_id);
    }

    let mut tx = db.begin_write().await?;

    // Delete derived private provider data across devices; keep Issue content & IssueActivity history!
    sqlx::query(r#"DELETE FROM "GitHubIssueReference" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "GitHubDeliverySignal" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "GitHubPullRequest" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "GitHubSyncState" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "GitHubRepository" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "GitHubInstallation" WHERE "workspaceId" = $1"#)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

    // Cancel any queued or running GitHub background jobs for this workspace.
    sqlx::query(
        r#"DELETE FROM "BackgroundJob"
           WHERE "workspaceId" = $1 AND "kind" LIKE 'github.%' AND "status" IN ('queued', 'running')"#,
    )
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    // Invalidate claims, erase token ciphertext, bump generation so stale workers cannot revive it.
    sqlx::query(
        r#"
        UPDATE "GitHubConnection"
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
        WHERE "workspaceId" = $2
        "#,
    )
    .bind(now)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;

    Ok(json!({
        "ok": true,
        "state": "disconnected",
        "revokeUrl": config.revoke_url(),
        "manageAccessUrl": config.manage_access_url(),
        "message": "GitHub disconnected and private synced data removed. To revoke access on GitHub as well, uninstall or revoke the Verk app in GitHub settings."
    }))
}

/// Called inside `backup::restore` on a freshly restored PostgreSQL database.
/// Preserves repository mappings and policies, clears active claims/leases/queued jobs,
/// and disables restored GitHub credentials until reconnect so source and restored
/// workspaces never compete over the same refresh token.
pub async fn reset_restored_credentials(tx: &mut verk_db::WriteTx) -> DomainResult<()> {
    let has_table: bool =
        sqlx::query_scalar(r#"SELECT to_regclass('"GitHubConnection"') IS NOT NULL"#)
            .fetch_one(tx.conn())
            .await
            .unwrap_or(false);
    if !has_table {
        return Ok(());
    }
    let now = now_ms();
    sqlx::query(
        r#"
        UPDATE "GitHubConnection"
        SET "encryptedGrant" = NULL,
            "accessTokenExpiresAt" = NULL,
            "refreshTokenExpiresAt" = NULL,
            "refreshClaimId" = NULL,
            "refreshClaimedBy" = NULL,
            "refreshClaimExpiresAt" = NULL,
            "generation" = "generation" + 1,
            "state" = 'reconnect_required',
            "lastErrorCode" = 'RESTORED_BACKUP',
            "lastErrorMessage" = 'Reconnect GitHub after restoring this workspace from backup.',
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
        UPDATE "GitHubSyncState"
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

    sqlx::query(
        r#"DELETE FROM "BackgroundJob" WHERE "kind" LIKE 'github.%' AND "status" IN ('queued', 'running')"#,
    )
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    Ok(())
}

/// Returns complete sanitized GitHub integration status for Settings -> Integrations -> GitHub.
/// Never returns credentials, ciphertexts, or raw payloads.
pub async fn get_connection_status(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<GitHubConnectionStatusView> {
    require_workspace_owner_session(db, principal, workspace_id).await?;

    let conn_row: Option<(
        String,
        i64,
        String,
        Option<String>,
        Option<String>,
        String,
        String,
        String,
        i64,
        Option<i64>,
        Option<i64>,
        Option<String>,
        Option<String>,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "githubUserId", "githubLogin", "githubName", "githubAvatarUrl",
               "appId", "appSlug", "state", "generation",
               "accessTokenExpiresAt", "lastValidatedAt", "lastErrorCode", "lastErrorMessage",
               "featureFlagsJson", "updatedAt"
        FROM "GitHubConnection"
        WHERE "workspaceId" = $1
        "#,
    )
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let mut feature_flags = GitHubFeatureFlags::default();
    let connection = conn_row.as_ref().map(
        |(
            id,
            gh_uid,
            login,
            name,
            avatar,
            app_id,
            app_slug,
            state,
            generation,
            access_exp,
            last_val,
            err_code,
            err_msg,
            flags_json,
            updated,
        )| {
            if let Ok(parsed) = serde_json::from_str::<GitHubFeatureFlags>(flags_json) {
                feature_flags = parsed;
            }
            json!({
                "id": id,
                "githubUserId": gh_uid,
                "githubLogin": login,
                "githubName": name,
                "githubAvatarUrl": avatar,
                "appId": app_id,
                "appSlug": app_slug,
                "state": state,
                "generation": generation,
                "accessTokenExpiresAt": access_exp.map(ms_to_iso),
                "lastValidatedAt": last_val.map(ms_to_iso),
                "lastErrorCode": err_code,
                "lastErrorMessage": err_msg,
                "updatedAt": ms_to_iso(*updated),
            })
        },
    );

    let inst_rows: Vec<(
        String,
        i64,
        i64,
        String,
        String,
        String,
        String,
        Option<i64>,
        i64,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "installationId", "accountId", "accountLogin", "accountType",
               "repositorySelection", "permissionsJson", "suspendedAt", "approvalPending", "lastVerifiedAt"
        FROM "GitHubInstallation"
        WHERE "workspaceId" = $1
        ORDER BY "accountLogin" ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let installations: Vec<Value> = inst_rows
        .into_iter()
        .map(
            |(id, inst_id, acc_id, login, acc_type, sel, perms, suspended, pending, verified)| {
                json!({
                    "id": id,
                    "installationId": inst_id,
                    "accountId": acc_id,
                    "accountLogin": login,
                    "accountType": acc_type,
                    "repositorySelection": sel,
                    "permissions": serde_json::from_str::<Value>(&perms).unwrap_or_else(|_| json!({})),
                    "suspendedAt": suspended.map(ms_to_iso),
                    "approvalPending": pending != 0,
                    "lastVerifiedAt": verified.map(ms_to_iso),
                })
            },
        )
        .collect();

    #[derive(sqlx::FromRow)]
    struct RepoStatusRow {
        id: String,
        installation_id: String,
        github_repo_id: i64,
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
        owner_transfer_pending: i64,
        mapping_generation: i64,
        baseline_completed_at: Option<i64>,
        backfill_days: i64,
        muted: i64,
        last_success_at: Option<i64>,
        next_run_at: Option<i64>,
        last_error_message: Option<String>,
    }

    let repo_rows: Vec<RepoStatusRow> = sqlx::query_as(
        r#"
        SELECT r."id" AS id,
               r."installationId" AS installation_id,
               r."githubRepoId" AS github_repo_id,
               r."fullName" AS full_name,
               r."privateRepo" AS private_repo,
               r."defaultBranch" AS default_branch,
               r."htmlUrl" AS html_url,
               r."teamId" AS team_id,
               t."name" AS team_name,
               r."projectId" AS project_id,
               p."name" AS project_name,
               r."enabled" AS enabled,
               r."pausedReason" AS paused_reason,
               r."ownerTransferPending" AS owner_transfer_pending,
               r."mappingGeneration" AS mapping_generation,
               r."baselineCompletedAt" AS baseline_completed_at,
               r."backfillDays" AS backfill_days,
               r."muted" AS muted,
               s."lastSuccessAt" AS last_success_at,
               s."nextRunAt" AS next_run_at,
               s."lastErrorMessage" AS last_error_message
        FROM "GitHubRepository" r
        JOIN "Team" t ON t."id" = r."teamId"
        LEFT JOIN "Project" p ON p."id" = r."projectId"
        LEFT JOIN "GitHubSyncState" s ON s."repositoryId" = r."id" AND s."resource" = 'pull_requests'
        WHERE r."workspaceId" = $1
        ORDER BY lower(r."fullName") ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let now = now_ms();
    let repositories: Vec<Value> = repo_rows
        .into_iter()
        .map(|row| {
            let stale = row.enabled != 0
                && row
                    .last_success_at
                    .is_some_and(|ts| now - ts > 30 * 60 * 1000);
            json!({
                "id": row.id,
                "installationId": row.installation_id,
                "githubRepoId": row.github_repo_id,
                "fullName": row.full_name,
                "private": row.private_repo != 0,
                "defaultBranch": row.default_branch,
                "htmlUrl": row.html_url,
                "teamId": row.team_id,
                "teamName": row.team_name,
                "projectId": row.project_id,
                "projectName": row.project_name,
                "enabled": row.enabled != 0,
                "pausedReason": row.paused_reason,
                "ownerTransferPending": row.owner_transfer_pending != 0,
                "mappingGeneration": row.mapping_generation,
                "baselineCompletedAt": row.baseline_completed_at.map(ms_to_iso),
                "backfillDays": row.backfill_days,
                "muted": row.muted != 0,
                "lastSyncAt": row.last_success_at.map(ms_to_iso),
                "nextRunAt": row.next_run_at.map(ms_to_iso),
                "lastErrorMessage": row.last_error_message,
                "stale": stale,
            })
        })
        .collect();

    // Legacy Team.githubRepo suggestions for reconciliation during setup.
    let legacy_rows: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "key", "githubRepo", "githubMergeCompletes"
        FROM "Team"
        WHERE "workspaceId" = $1 AND "githubRepo" IS NOT NULL AND trim("githubRepo") <> ''
        ORDER BY "name" ASC
        "#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let legacy_suggestions: Vec<Value> = legacy_rows
        .into_iter()
        .map(|(team_id, name, key, repo, merge_completes)| {
            json!({
                "teamId": team_id,
                "teamName": name,
                "teamKey": key,
                "githubRepo": repo,
                "legacyMergeCompletes": merge_completes != 0,
            })
        })
        .collect();

    let (last_success, next_run, min_rate_remaining, rate_reset): (
        Option<i64>,
        Option<i64>,
        Option<i64>,
        Option<i64>,
    ) = sqlx::query_as(
        r#"
        SELECT max("lastSuccessAt"), min("nextRunAt"), min("rateLimitRemaining"), max("rateLimitResetAt")
        FROM "GitHubSyncState"
        WHERE "workspaceId" = $1
        "#,
    )
    .bind(workspace_id)
    .fetch_one(db.reader())
    .await
    .unwrap_or((None, None, None, None));

    let open_pr_count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "GitHubPullRequest"
           WHERE "workspaceId" = $1 AND "state" = 'open' AND "hiddenByRevocation" = 0"#,
    )
    .bind(workspace_id)
    .fetch_one(db.reader())
    .await
    .unwrap_or(0);

    let suggested_link_count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "GitHubIssueReference"
           WHERE "workspaceId" = $1 AND "status" = 'suggested'"#,
    )
    .bind(workspace_id)
    .fetch_one(db.reader())
    .await
    .unwrap_or(0);

    let sync_health = json!({
        "lastSuccessAt": last_success.map(ms_to_iso),
        "nextRunAt": next_run.map(ms_to_iso),
        "rateLimitRemaining": min_rate_remaining,
        "rateLimitResetAt": rate_reset.map(ms_to_iso),
        "openPullRequests": open_pr_count,
        "suggestedLinks": suggested_link_count,
        "stale": last_success.is_some_and(|ts| now - ts > 30 * 60 * 1000),
    });

    Ok(GitHubConnectionStatusView {
        configured: config.is_configured(),
        app_slug: config.app_slug.clone(),
        install_app_url: config.install_app_url(),
        manage_access_url: config.manage_access_url(),
        revoke_url: config.revoke_url(),
        connection,
        installations,
        repositories,
        sync_health,
        legacy_suggestions,
        feature_flags,
    })
}
