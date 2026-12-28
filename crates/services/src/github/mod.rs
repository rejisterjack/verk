//! GitHub for Verk Desktop: read-only GitHub App device authorization, encrypted
//! workspace credential storage, coordinated multi-device token rotation, efficient
//! polling sync, issue development linking, review/check summaries, opt-in workflow
//! automation, delivery dashboard, and one-way GitHub Issues import.

pub mod auth;
pub mod client;
pub mod linking;
pub mod policy;
pub mod reporting;
pub mod sync;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    AuthVia, DomainError, DomainResult, GITHUB_MAX_ERROR_LEN, Principal, TeamActor,
    sanitize_provider_text,
};

pub use auth::{
    ConfirmAttemptInput, DeviceAttemptView, DeviceFlowStartView, DevicePollView,
    GitHubConnectionStatusView, cancel_device_attempt, confirm_device_attempt,
    disconnect_connection, get_connection_status, pause_connection, poll_device_attempt,
    reset_restored_credentials, resume_connection, start_device_attempt,
};
pub use client::{GitHubClient, GitHubEndpoints};
pub use linking::{
    IssueDevelopmentView, LinkPrManualInput, PullRequestDevelopmentCard, UpdateReferenceFlagsInput,
    confirm_reference, get_issue_development, ignore_reference, link_pr_manual, set_issue_opt_out,
    unlink_reference, update_reference_flags,
};
pub use policy::{
    GitHubPolicyPreviewItem, GitHubPolicyPreviewResponse, GitHubTeamPolicyView,
    UpdateTeamPolicyInput, get_team_policy, preview_team_policy, update_team_policy,
};
pub use reporting::{
    GitHubImportIssuePreview, GitHubImportPreviewResponse, GitHubImportRunResponse,
    ImportIssuesInput, get_development_dashboard, preview_issue_import, run_issue_import,
};
pub use sync::{
    ManualSyncInput, PreviewRepositoryMappingInput, UpsertRepositoryMappingInput,
    claim_and_run_due_sync, list_installation_repositories, preview_repository_mapping,
    refresh_installations, remove_repository_mapping, trigger_manual_sync,
    upsert_repository_mapping,
};

/// Public GitHub App registration configuration shipped in desktop builds.
/// Never contains a private key, confidential client secret, PAT, or webhook secret.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubAppConfig {
    pub client_id: Option<String>,
    pub app_slug: String,
    pub app_id: String,
    pub endpoints: GitHubEndpoints,
}

impl GitHubAppConfig {
    pub fn from_env() -> Self {
        let non_empty = |key: &str| {
            std::env::var(key)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let client_id = non_empty("VERK_GITHUB_APP_CLIENT_ID")
            .or_else(|| option_env!("VERK_GITHUB_APP_CLIENT_ID").map(str::to_owned))
            .filter(|v| !v.is_empty());
        let app_slug = non_empty("VERK_GITHUB_APP_SLUG")
            .or_else(|| option_env!("VERK_GITHUB_APP_SLUG").map(str::to_owned))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "verk-desktop".to_string());
        let app_id = non_empty("VERK_GITHUB_APP_ID")
            .or_else(|| option_env!("VERK_GITHUB_APP_ID").map(str::to_owned))
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "0".to_string());
        Self {
            client_id,
            app_slug,
            app_id,
            endpoints: GitHubEndpoints::production(),
        }
    }

    pub fn is_configured(&self) -> bool {
        self.client_id
            .as_deref()
            .is_some_and(|id| !id.trim().is_empty())
    }

    pub fn require_client_id(&self) -> DomainResult<&str> {
        self.client_id
            .as_deref()
            .filter(|id| !id.trim().is_empty())
            .ok_or_else(|| {
                DomainError::Unavailable(
                    "GitHub App registration is not configured in this build. Set VERK_GITHUB_APP_CLIENT_ID to enable GitHub connections."
                        .to_string(),
                )
            })
    }

    pub fn install_app_url(&self) -> String {
        format!(
            "https://github.com/apps/{}/installations/new",
            self.app_slug
        )
    }

    pub fn manage_access_url(&self) -> String {
        "https://github.com/settings/installations".to_string()
    }

    pub fn revoke_url(&self) -> String {
        "https://github.com/settings/connections/applications".to_string()
    }
}

/// Phase-based rollout feature flags stored on the workspace GitHub connection.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubFeatureFlags {
    #[serde(default = "default_true")]
    pub connect: bool,
    #[serde(default = "default_true")]
    pub read_and_link: bool,
    #[serde(default = "default_true")]
    pub reviews_and_checks: bool,
    #[serde(default = "default_true")]
    pub opt_in_automation: bool,
    #[serde(default = "default_true")]
    pub development_dashboard: bool,
    #[serde(default = "default_true")]
    pub issue_import: bool,
}

fn default_true() -> bool {
    true
}

impl Default for GitHubFeatureFlags {
    fn default() -> Self {
        Self {
            connect: true,
            read_and_link: true,
            reviews_and_checks: true,
            opt_in_automation: true,
            development_dashboard: true,
            issue_import: true,
        }
    }
}

pub(crate) fn storage_err(e: sqlx::Error) -> DomainError {
    DomainError::Internal(format!("Database error: {e}"))
}

pub(crate) fn sanitize_error_message(raw: &str) -> String {
    let sanitized = sanitize_provider_text(raw, GITHUB_MAX_ERROR_LEN);
    // Strip any accidental token-shaped substrings before storing or returning.
    let redacted = redact_secret_tokens(&sanitized);
    if redacted.is_empty() {
        "GitHub operation failed".to_string()
    } else {
        redacted
    }
}

/// Redacts GitHub token prefixes (`ghu_`, `ghr_`, `gho_`, `ghp_`, `ghs_`, `github_pat_`)
/// and Bearer values so provider secrets can never enter logs, DB errors, or diagnostics.
pub fn redact_secret_tokens(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for word in input.split_whitespace() {
        if !out.is_empty() {
            out.push(' ');
        }
        let lower = word.to_ascii_lowercase();
        if lower.starts_with("ghu_")
            || lower.starts_with("ghr_")
            || lower.starts_with("gho_")
            || lower.starts_with("ghp_")
            || lower.starts_with("ghs_")
            || lower.starts_with("github_pat_")
            || lower.starts_with("bearer_")
        {
            out.push_str("[REDACTED]");
        } else {
            out.push_str(word);
        }
    }
    out
}

/// Strictly enforces that the caller is an authenticated human session belonging to the
/// workspace owner (and when an installation Google owner exists, matches that Google subject).
/// Rejects API keys, OAuth tokens, service accounts, guests, and non-owner workspace members.
pub async fn require_workspace_owner_session(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Option<String>> {
    if principal.via != AuthVia::Session {
        return Err(DomainError::forbidden(
            "A signed-in workspace owner session is required to manage GitHub.",
        ));
    }
    let role: Option<String> = sqlx::query_scalar(
        r#"SELECT "role" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
    )
    .bind(workspace_id)
    .bind(&principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    if role.as_deref() != Some("OWNER") {
        return Err(DomainError::forbidden(
            "Only the workspace owner can manage GitHub connections and private repository data.",
        ));
    }

    // If a personal Google installation is bound, enforce Google owner subject binding.
    let install_owner: Option<String> =
        sqlx::query_scalar("SELECT owner_sub FROM installation WHERE ready LIMIT 1")
            .fetch_optional(db.reader())
            .await
            .ok()
            .flatten();
    if let Some(expected_sub) = install_owner {
        let matches_google: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(
                SELECT 1 FROM "Account"
                WHERE "userId" = $1 AND provider = 'google' AND "providerAccountId" = $2
            )"#,
        )
        .bind(&principal.user_id)
        .bind(&expected_sub)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;
        if !matches_google {
            return Err(DomainError::forbidden(
                "Only the authenticated Google workspace owner can access GitHub settings.",
            ));
        }
        return Ok(Some(expected_sub));
    }

    let google_sub: Option<String> = sqlx::query_scalar(
        r#"SELECT "providerAccountId" FROM "Account" WHERE "userId" = $1 AND provider = 'google' LIMIT 1"#,
    )
    .bind(&principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    Ok(google_sub)
}

/// Checks whether a team actor is permitted to view private GitHub provider metadata
/// on an issue or team surface. In v1, guests, API keys, OAuth tokens, and service
/// accounts receive no private provider metadata; human session owners are permitted.
pub async fn require_github_private_access(db: &Database, actor: &TeamActor) -> DomainResult<()> {
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden(
            "Private GitHub development metadata is not exposed to API keys, OAuth apps, or agents.",
        ));
    }
    if actor.role == verk_domain::Role::Guest {
        return Err(DomainError::forbidden(
            "Guests cannot view private GitHub development metadata.",
        ));
    }
    require_workspace_owner_session(db, &actor.principal, &actor.workspace_id).await?;
    Ok(())
}

/// Returns a sanitized diagnostics summary of GitHub sync health (never credentials or raw payloads).
pub async fn sanitized_diagnostics_summary(
    db: &Database,
    team_id: Option<&str>,
) -> DomainResult<Value> {
    let conn_row: Option<(String, i64, Option<i64>, Option<String>)> = if let Some(tid) = team_id {
        sqlx::query_as(
            r#"SELECT c."state", c."generation", c."lastValidatedAt", c."lastErrorCode"
               FROM "GitHubConnection" c
               JOIN "Team" t ON t."workspaceId" = c."workspaceId"
               WHERE t."id" = $1
               LIMIT 1"#,
        )
        .bind(tid)
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    } else {
        sqlx::query_as(
            r#"SELECT "state", "generation", "lastValidatedAt", "lastErrorCode"
               FROM "GitHubConnection"
               LIMIT 1"#,
        )
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    };

    let repo_count: i64 = if let Some(tid) = team_id {
        sqlx::query_scalar(
            r#"SELECT count(*) FROM "GitHubRepository" WHERE "teamId" = $1 AND "enabled" = 1"#,
        )
        .bind(tid)
        .fetch_one(db.reader())
        .await
        .unwrap_or(0)
    } else {
        sqlx::query_scalar(r#"SELECT count(*) FROM "GitHubRepository" WHERE "enabled" = 1"#)
            .fetch_one(db.reader())
            .await
            .unwrap_or(0)
    };

    let last_sync: Option<i64> = if let Some(tid) = team_id {
        sqlx::query_scalar(
            r#"SELECT max(s."lastSuccessAt")
               FROM "GitHubSyncState" s
               JOIN "GitHubRepository" r ON r."id" = s."repositoryId"
               WHERE r."teamId" = $1"#,
        )
        .bind(tid)
        .fetch_one(db.reader())
        .await
        .ok()
        .flatten()
    } else {
        sqlx::query_scalar(r#"SELECT max("lastSuccessAt") FROM "GitHubSyncState""#)
            .fetch_one(db.reader())
            .await
            .ok()
            .flatten()
    };

    Ok(match conn_row {
        Some((state, generation, last_validated, error_code)) => json!({
            "connected": state == "connected",
            "state": state,
            "generation": generation,
            "mappedRepositories": repo_count,
            "lastValidatedAt": last_validated.map(verk_domain::ms_to_iso),
            "lastSyncAt": last_sync.map(verk_domain::ms_to_iso),
            "lastErrorCode": error_code,
        }),
        None => json!({
            "connected": false,
            "state": "disconnected",
            "mappedRepositories": 0,
        }),
    })
}
