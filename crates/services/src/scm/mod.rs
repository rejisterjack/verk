//! Unified multi-provider SCM desktop integrations for GitLab, Bitbucket, and Azure DevOps.
//! Shares the same security, privacy, multi-device token rotation, fenced PostgreSQL polling,
//! linking trust boundaries, and opt-in workflow automation guarantees as GitHub Desktop.

pub mod auth;
pub mod client;
pub mod linking;
pub mod policy;
pub mod sync;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, ScmProviderKind};

use crate::github::{
    require_github_private_access, require_workspace_owner_session, sanitize_error_message,
};

pub use auth::{
    ScmAuthAttemptView, ScmConfirmAttemptInput, ScmConnectionStatusView, ScmStartAttemptInput,
    cancel_attempt, complete_oauth_callback, confirm_attempt, disconnect_connection,
    get_connection_status, pause_connection, poll_attempt, reset_restored_scm_credentials,
    resume_connection, start_attempt,
};
pub use client::{ScmClient, ScmEndpoints};
pub use linking::{
    LinkScmChangeRequestInput, confirm_scm_reference, ignore_scm_reference,
    link_scm_change_request_manual, load_issue_scm_cards, unlink_scm_reference,
    update_scm_reference_flags,
};
pub use policy::{
    ScmPolicyPreviewResponse, ScmTeamPolicyView, UpdateScmTeamPolicyInput, get_scm_team_policy,
    preview_scm_team_policy, update_scm_team_policy,
};
pub use sync::{
    ManualScmSyncInput, PreviewScmMappingInput, ScmSyncRunSummary, UpsertScmMappingInput,
    claim_and_run_due_scm_sync, discover_repositories, preview_repository_mapping,
    remove_repository_mapping, trigger_manual_scm_sync, upsert_repository_mapping,
};

/// Public OAuth / Device-Code client registration for GitLab, Bitbucket, or Azure DevOps.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmProviderConfig {
    pub provider: ScmProviderKind,
    pub client_id: Option<String>,
    /// Optional client secret only where the provider's OAuth consumer requires it (e.g. Bitbucket Cloud).
    #[serde(skip_serializing)]
    pub client_secret: Option<String>,
    pub default_instance_url: String,
    pub tenant_id: Option<String>,
    pub callback_base_url: String,
    pub endpoints: ScmEndpoints,
}

impl ScmProviderConfig {
    pub fn from_env(provider: ScmProviderKind) -> Self {
        let non_empty = |key: &str| {
            std::env::var(key)
                .ok()
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let callback_base_url = "http://127.0.0.1:23817".to_string();
        match provider {
            ScmProviderKind::GitLab => {
                let instance = non_empty("VERK_GITLAB_INSTANCE_URL")
                    .unwrap_or_else(|| provider.default_instance_url().to_string());
                Self {
                    provider,
                    client_id: non_empty("VERK_GITLAB_CLIENT_ID")
                        .or_else(|| option_env!("VERK_GITLAB_CLIENT_ID").map(str::to_owned))
                        .filter(|v| !v.is_empty()),
                    client_secret: non_empty("VERK_GITLAB_CLIENT_SECRET"),
                    default_instance_url: instance.clone(),
                    tenant_id: None,
                    callback_base_url,
                    endpoints: ScmEndpoints::production(provider, &instance, None),
                }
            }
            ScmProviderKind::Bitbucket => Self {
                provider,
                client_id: non_empty("VERK_BITBUCKET_CLIENT_ID")
                    .or_else(|| option_env!("VERK_BITBUCKET_CLIENT_ID").map(str::to_owned))
                    .filter(|v| !v.is_empty()),
                client_secret: non_empty("VERK_BITBUCKET_CLIENT_SECRET"),
                default_instance_url: provider.default_instance_url().to_string(),
                tenant_id: None,
                callback_base_url,
                endpoints: ScmEndpoints::production(
                    provider,
                    provider.default_instance_url(),
                    None,
                ),
            },
            ScmProviderKind::AzureDevOps => {
                let tenant = non_empty("VERK_AZURE_DEVOPS_TENANT_ID")
                    .unwrap_or_else(|| "organizations".to_string());
                Self {
                    provider,
                    client_id: non_empty("VERK_AZURE_DEVOPS_CLIENT_ID")
                        .or_else(|| option_env!("VERK_AZURE_DEVOPS_CLIENT_ID").map(str::to_owned))
                        .filter(|v| !v.is_empty()),
                    client_secret: non_empty("VERK_AZURE_DEVOPS_CLIENT_SECRET"),
                    default_instance_url: provider.default_instance_url().to_string(),
                    tenant_id: Some(tenant.clone()),
                    callback_base_url,
                    endpoints: ScmEndpoints::production(
                        provider,
                        provider.default_instance_url(),
                        Some(&tenant),
                    ),
                }
            }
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
                let env_hint = match self.provider {
                    ScmProviderKind::GitLab => "VERK_GITLAB_CLIENT_ID",
                    ScmProviderKind::Bitbucket => "VERK_BITBUCKET_CLIENT_ID",
                    ScmProviderKind::AzureDevOps => "VERK_AZURE_DEVOPS_CLIENT_ID",
                };
                DomainError::Unavailable(format!(
                    "{} OAuth client is not configured in this build. Set {env_hint} to enable connections.",
                    self.provider.display_name()
                ))
            })
    }

    pub fn redirect_uri(&self) -> String {
        format!(
            "{}/api/integrations/scm/{}/callback",
            self.callback_base_url.trim_end_matches('/'),
            self.provider.as_str()
        )
    }

    pub fn scopes(&self) -> &'static str {
        match self.provider {
            ScmProviderKind::GitLab => "read_api",
            ScmProviderKind::Bitbucket => "account repository pullrequest",
            ScmProviderKind::AzureDevOps => {
                "499b84ac-1321-427f-aa17-267ca6975798/vso.code 499b84ac-1321-427f-aa17-267ca6975798/vso.build offline_access"
            }
        }
    }

    pub fn supports_device_flow(&self) -> bool {
        matches!(
            self.provider,
            ScmProviderKind::GitLab | ScmProviderKind::AzureDevOps
        )
    }
}

pub(crate) fn storage_err(e: sqlx::Error) -> DomainError {
    DomainError::Internal(format!("Database error: {e}"))
}

pub(crate) async fn require_owner(
    db: &Database,
    principal: &verk_domain::Principal,
    workspace_id: &str,
) -> DomainResult<Option<String>> {
    require_workspace_owner_session(db, principal, workspace_id).await
}

pub(crate) async fn require_private_access(
    db: &Database,
    actor: &verk_domain::TeamActor,
) -> DomainResult<()> {
    require_github_private_access(db, actor).await
}

pub(crate) fn sanitize_err(raw: &str) -> String {
    sanitize_error_message(raw)
}

/// Returns a redacted diagnostics summary for GitLab, Bitbucket, and Azure DevOps
/// (connection states, mapped repo counts, last sync timestamps — zero credentials).
pub async fn sanitized_scm_diagnostics_summary(
    db: &Database,
    team_id: Option<&str>,
) -> DomainResult<Value> {
    let mut map = serde_json::Map::new();
    for provider in ScmProviderKind::ALL {
        let p = provider.as_str();
        let conn: Option<(String, i64, Option<i64>, Option<String>)> = if let Some(tid) = team_id {
            sqlx::query_as(
                r#"SELECT c."state", c."generation", c."lastValidatedAt", c."lastErrorCode"
                   FROM "ScmConnection" c
                   JOIN "Team" t ON t."workspaceId" = c."workspaceId"
                   WHERE t."id" = $1 AND c."provider" = $2
                   LIMIT 1"#,
            )
            .bind(tid)
            .bind(p)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?
        } else {
            sqlx::query_as(
                r#"SELECT "state", "generation", "lastValidatedAt", "lastErrorCode"
                   FROM "ScmConnection" WHERE "provider" = $1 LIMIT 1"#,
            )
            .bind(p)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?
        };
        let repo_count: i64 = if let Some(tid) = team_id {
            sqlx::query_scalar(
                r#"SELECT count(*) FROM "ScmRepository" WHERE "teamId" = $1 AND "provider" = $2 AND "enabled" = 1"#,
            )
            .bind(tid)
            .bind(p)
            .fetch_one(db.reader())
            .await
            .unwrap_or(0)
        } else {
            sqlx::query_scalar(
                r#"SELECT count(*) FROM "ScmRepository" WHERE "provider" = $1 AND "enabled" = 1"#,
            )
            .bind(p)
            .fetch_one(db.reader())
            .await
            .unwrap_or(0)
        };
        let last_sync: Option<i64> = if let Some(tid) = team_id {
            sqlx::query_scalar(
                r#"SELECT max(s."lastSuccessAt")
                   FROM "ScmSyncState" s
                   JOIN "ScmRepository" r ON r."id" = s."repositoryId"
                   WHERE r."teamId" = $1 AND s."provider" = $2"#,
            )
            .bind(tid)
            .bind(p)
            .fetch_one(db.reader())
            .await
            .ok()
            .flatten()
        } else {
            sqlx::query_scalar(
                r#"SELECT max("lastSuccessAt") FROM "ScmSyncState" WHERE "provider" = $1"#,
            )
            .bind(p)
            .fetch_one(db.reader())
            .await
            .ok()
            .flatten()
        };

        map.insert(
            p.to_string(),
            match conn {
                Some((state, generation, validated, err_code)) => json!({
                    "connected": state == "connected",
                    "state": state,
                    "generation": generation,
                    "mappedRepositories": repo_count,
                    "lastValidatedAt": validated.map(verk_domain::ms_to_iso),
                    "lastSyncAt": last_sync.map(verk_domain::ms_to_iso),
                    "lastErrorCode": err_code,
                }),
                None => json!({
                    "connected": false,
                    "state": "disconnected",
                    "mappedRepositories": 0,
                }),
            },
        );
    }
    Ok(Value::Object(map))
}
