//! Installation/repository discovery, workspace repository mapping,
//! PostgreSQL SKIP LOCKED multi-device sync workers with fencing generations,
//! baseline/incremental PR polling, review/check summaries, and force-push invalidation.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GITHUB_MAX_NAME_LEN, GITHUB_MAX_REF_LEN, GITHUB_MAX_TITLE_LEN,
    GitHubCheckSummaryState, GitHubPullRequestState, GitHubReviewSummaryState, Principal,
    ms_to_iso, new_id, now_ms, sanitize_provider_text, validate_github_web_url,
};

use crate::secrets::SecretStore;

use super::auth::{acquire_access_token, mark_reconnect_required};
use super::client::{
    GitHubApiError, GitHubCheckRunDto, GitHubClient, GitHubCombinedStatusDto, GitHubPullRequestDto,
    GitHubReviewDto, parse_rfc3339_ms,
};
use super::linking::{PrLinkCandidate, reconcile_pr_issue_references_tx};
use super::policy::evaluate_and_apply_pr_policies;
use super::{
    GitHubAppConfig, require_workspace_owner_session, sanitize_error_message, storage_err,
};

const SYNC_LEASE_MS: i64 = 120_000;
const ACTIVE_POLL_INTERVAL_MS: i64 = 2 * 60 * 1000;
const IDLE_POLL_INTERVAL_MS: i64 = 15 * 60 * 1000;
const MAX_PR_PAGES_PER_TURN: usize = 3;
const MAX_HEAD_ENRICH_PER_TURN: usize = 15;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRepositoryMappingInput {
    pub installation_id: String,
    pub github_repo_id: i64,
    pub full_name: String,
    pub private: bool,
    pub default_branch: String,
    pub team_id: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub backfill_days: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertRepositoryMappingInput {
    pub installation_id: String,
    pub github_repo_id: i64,
    pub owner_id: i64,
    pub owner_login: String,
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub default_branch: String,
    pub html_url: String,
    pub team_id: String,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub enabled: Option<bool>,
    #[serde(default)]
    pub backfill_days: Option<i64>,
    #[serde(default)]
    pub muted: Option<bool>,
    #[serde(default)]
    pub confirm_owner_transfer: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManualSyncInput {
    #[serde(default)]
    pub repository_id: Option<String>,
    #[serde(default)]
    pub backfill_days: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunSummary {
    pub claimed: usize,
    pub repositories_synced: usize,
    pub pull_requests_upserted: usize,
    pub policy_transitions_applied: usize,
    pub errors: Vec<String>,
}

async fn run_with_auth_retry<T, F, Fut>(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &GitHubAppConfig,
    worker_id: &str,
    mut op: F,
) -> Result<T, GitHubApiError>
where
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<T, GitHubApiError>>,
{
    let (token, generation) =
        acquire_access_token(db, secrets, connection_id, config, worker_id, false, None)
            .await
            .map_err(|e| GitHubApiError::Protocol(e.to_string()))?;

    match op(token).await {
        Ok(val) => Ok(val),
        Err(GitHubApiError::Unauthorized) => {
            // Reload once in case another worker rotated, or perform one coordinated refresh.
            let (refreshed, _) = acquire_access_token(
                db,
                secrets,
                connection_id,
                config,
                worker_id,
                true,
                Some(generation),
            )
            .await
            .map_err(|_| GitHubApiError::Unauthorized)?;

            match op(refreshed).await {
                Ok(val) => Ok(val),
                Err(GitHubApiError::Unauthorized) => {
                    let _ = mark_reconnect_required(
                        db,
                        connection_id,
                        "GITHUB_UNAUTHORIZED",
                        "GitHub access was revoked or expired. Reconnect GitHub.",
                    )
                    .await;
                    Err(GitHubApiError::Unauthorized)
                }
                Err(other) => Err(other),
            }
        }
        Err(other) => Err(other),
    }
}

/// Refreshes accessible GitHub App installations from `GET /user/installations`.
pub async fn refresh_installations(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<Vec<Value>> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let conn_id: String = sqlx::query_scalar(
        r#"SELECT "id" FROM "GitHubConnection" WHERE "workspaceId" = $1 AND "state" = 'connected'"#,
    )
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?
    .ok_or_else(|| DomainError::validation("Connect GitHub before refreshing installations."))?;

    refresh_installations_internal(db, secrets, workspace_id, &conn_id, config).await
}

pub(crate) async fn refresh_installations_internal(
    db: &Database,
    secrets: &SecretStore,
    workspace_id: &str,
    connection_id: &str,
    config: &GitHubAppConfig,
) -> DomainResult<Vec<Value>> {
    let client = GitHubClient::new(config.endpoints.clone())?;
    let worker_id = format!("inst-{}", new_id());
    let (installations, _rate) =
        run_with_auth_retry(db, secrets, connection_id, config, &worker_id, |token| {
            let c = client.clone();
            async move { c.list_user_installations(&token, 5).await }
        })
        .await
        .map_err(|err| {
            DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
        })?;

    let now = now_ms();
    let mut tx = db.begin_write().await?;

    // Verify connection is still connected before committing.
    let state: Option<String> =
        sqlx::query_scalar(r#"SELECT "state" FROM "GitHubConnection" WHERE "id" = $1"#)
            .bind(connection_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage_err)?;
    if state.as_deref() != Some("connected") {
        return Err(DomainError::Unavailable(
            "GitHub connection is no longer active.".into(),
        ));
    }

    let mut seen_ids = Vec::with_capacity(installations.len());
    for inst in &installations {
        seen_ids.push(inst.id);
        let account_type = match inst.account.r#type.as_deref() {
            Some("Organization") => "Organization",
            _ => "User",
        };
        let target_type = inst
            .target_type
            .as_deref()
            .unwrap_or(account_type)
            .to_string();
        let selection = inst
            .repository_selection
            .as_deref()
            .unwrap_or("selected")
            .to_string();
        let suspended_at = inst.suspended_at.as_deref().and_then(parse_rfc3339_ms);
        let perms_json = serde_json::to_string(&inst.permissions).unwrap_or_else(|_| "{}".into());

        sqlx::query(
            r#"
            INSERT INTO "GitHubInstallation"
                ("id", "connectionId", "workspaceId", "installationId", "accountId",
                 "accountLogin", "accountType", "targetType", "repositorySelection",
                 "permissionsJson", "suspendedAt", "approvalPending", "lastVerifiedAt",
                 "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12, $12, $12)
            ON CONFLICT ("connectionId", "installationId") DO UPDATE SET
                "accountId" = excluded."accountId",
                "accountLogin" = excluded."accountLogin",
                "accountType" = excluded."accountType",
                "targetType" = excluded."targetType",
                "repositorySelection" = excluded."repositorySelection",
                "permissionsJson" = excluded."permissionsJson",
                "suspendedAt" = excluded."suspendedAt",
                "approvalPending" = 0,
                "lastVerifiedAt" = excluded."lastVerifiedAt",
                "updatedAt" = excluded."updatedAt"
            "#,
        )
        .bind(new_id())
        .bind(connection_id)
        .bind(workspace_id)
        .bind(inst.id)
        .bind(inst.account.id)
        .bind(sanitize_provider_text(
            &inst.account.login,
            GITHUB_MAX_NAME_LEN,
        ))
        .bind(account_type)
        .bind(&target_type)
        .bind(&selection)
        .bind(&perms_json)
        .bind(suspended_at)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

        // Pause repositories under a suspended installation and hide protected PR data.
        if suspended_at.is_some() {
            sqlx::query(
                r#"
                UPDATE "GitHubRepository" r
                SET "enabled" = 0, "pausedReason" = 'installation_suspended', "updatedAt" = $1
                FROM "GitHubInstallation" i
                WHERE r."installationId" = i."id" AND i."connectionId" = $2 AND i."installationId" = $3
                "#,
            )
            .bind(now)
            .bind(connection_id)
            .bind(inst.id)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
        }
    }

    sqlx::query(
        r#"UPDATE "GitHubConnection" SET "lastValidatedAt" = $1, "updatedAt" = $1 WHERE "id" = $2"#,
    )
    .bind(now)
    .bind(connection_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;

    let rows: Vec<(
        String,
        i64,
        i64,
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "installationId", "accountId", "accountLogin", "accountType",
                   "repositorySelection", "permissionsJson", "suspendedAt", "lastVerifiedAt"
            FROM "GitHubInstallation"
            WHERE "connectionId" = $1
            ORDER BY "accountLogin" ASC
            "#,
    )
    .bind(connection_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    Ok(rows
        .into_iter()
        .map(
            |(id, inst_id, acc_id, login, acc_type, sel, perms, suspended, verified)| {
                json!({
                    "id": id,
                    "installationId": inst_id,
                    "accountId": acc_id,
                    "accountLogin": login,
                    "accountType": acc_type,
                    "repositorySelection": sel,
                    "permissions": serde_json::from_str::<Value>(&perms).unwrap_or_else(|_| json!({})),
                    "suspendedAt": suspended.map(ms_to_iso),
                    "lastVerifiedAt": verified.map(ms_to_iso),
                })
            },
        )
        .collect())
}

/// Lists and searches accessible repositories for a selected GitHub installation.
pub async fn list_installation_repositories(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    installation_record_id: &str,
    search: Option<&str>,
    config: &GitHubAppConfig,
) -> DomainResult<Vec<Value>> {
    require_workspace_owner_session(db, principal, workspace_id).await?;

    let row: Option<(String, i64)> = sqlx::query_as(
        r#"
        SELECT i."connectionId", i."installationId"
        FROM "GitHubInstallation" i
        JOIN "GitHubConnection" c ON c."id" = i."connectionId"
        WHERE i."id" = $1 AND i."workspaceId" = $2 AND c."state" = 'connected'
        "#,
    )
    .bind(installation_record_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let (connection_id, gh_installation_id) =
        row.ok_or_else(|| DomainError::not_found("GitHub installation not found"))?;

    let client = GitHubClient::new(config.endpoints.clone())?;
    let worker_id = format!("repos-{}", new_id());
    let (repos, _) =
        run_with_auth_retry(db, secrets, &connection_id, config, &worker_id, |token| {
            let c = client.clone();
            async move {
                c.list_installation_repositories(&token, gh_installation_id, 5)
                    .await
            }
        })
        .await
        .map_err(|err| {
            DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
        })?;

    // Check which repos are already mapped in this workspace.
    let existing: HashMap<i64, (String, String, Option<String>)> = sqlx::query_as::<_, (i64, String, String, Option<String>)>(
        r#"SELECT "githubRepoId", "id", "teamId", "projectId" FROM "GitHubRepository" WHERE "workspaceId" = $1"#,
    )
    .bind(workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?
    .into_iter()
    .map(|(gh_id, id, tid, pid)| (gh_id, (id, tid, pid)))
    .collect();

    let needle = search
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    let out = repos
        .into_iter()
        .filter(|r| {
            needle
                .as_deref()
                .is_none_or(|q| r.full_name.to_ascii_lowercase().contains(q))
        })
        .map(|r| {
            let mapped = existing.get(&r.id);
            json!({
                "githubRepoId": r.id,
                "ownerId": r.owner.id,
                "ownerLogin": sanitize_provider_text(&r.owner.login, GITHUB_MAX_NAME_LEN),
                "name": sanitize_provider_text(&r.name, GITHUB_MAX_NAME_LEN),
                "fullName": sanitize_provider_text(&r.full_name, GITHUB_MAX_NAME_LEN),
                "private": r.private,
                "defaultBranch": sanitize_provider_text(r.default_branch.as_deref().unwrap_or("main"), GITHUB_MAX_REF_LEN),
                "htmlUrl": r.html_url,
                "mapped": mapped.is_some(),
                "mappedRepositoryId": mapped.map(|m| m.0.as_str()),
                "mappedTeamId": mapped.map(|m| m.1.as_str()),
                "mappedProjectId": mapped.and_then(|m| m.2.as_deref()),
            })
        })
        .collect();

    Ok(out)
}

/// Previews a repository mapping before persisting so the user can review privacy,
/// default branch, initial sync range, team/project scope, and any remapping effects.
pub async fn preview_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    input: PreviewRepositoryMappingInput,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;

    let team: Option<(String, String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT "id", "name", "key", "githubRepo" FROM "Team" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(&input.team_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let (team_id, team_name, team_key, legacy_repo) =
        team.ok_or_else(|| DomainError::not_found("Selected team not found in this workspace"))?;

    let project_name = if let Some(pid) = input.project_id.as_deref().filter(|s| !s.is_empty()) {
        let pname: Option<String> =
            sqlx::query_scalar(r#"SELECT "name" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#)
                .bind(pid)
                .bind(&team_id)
                .fetch_optional(db.reader())
                .await
                .map_err(storage_err)?;
        Some(pname.ok_or_else(|| {
            DomainError::validation("Selected project does not belong to the chosen team.")
        })?)
    } else {
        None
    };

    let existing: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT "id", "teamId", "projectId" FROM "GitHubRepository" WHERE "workspaceId" = $1 AND "githubRepoId" = $2"#,
    )
    .bind(workspace_id)
    .bind(input.github_repo_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let scope_changed = existing.as_ref().is_some_and(|(_, old_tid, old_pid)| {
        old_tid != &team_id || old_pid.as_deref() != input.project_id.as_deref()
    });

    let backfill_days = input.backfill_days.unwrap_or(30).clamp(1, 365);
    let legacy_match = legacy_repo
        .as_deref()
        .is_some_and(|r| r.eq_ignore_ascii_case(&input.full_name));

    Ok(json!({
        "installationId": input.installation_id,
        "githubRepoId": input.github_repo_id,
        "fullName": sanitize_provider_text(&input.full_name, GITHUB_MAX_NAME_LEN),
        "private": input.private,
        "defaultBranch": sanitize_provider_text(&input.default_branch, GITHUB_MAX_REF_LEN),
        "teamId": team_id,
        "teamName": team_name,
        "teamKey": team_key,
        "projectId": input.project_id,
        "projectName": project_name,
        "initialSyncRange": format!("All open PRs plus closed PRs updated in the last {backfill_days} days"),
        "statusAutomationEnabled": false,
        "willReplaceScope": scope_changed,
        "matchesLegacyTeamRepo": legacy_match,
        "plaintextDisclosure": "Selected PR titles, branch names, review states, and check summaries are saved in your PostgreSQL database. Anyone with direct database access can read stored plaintext metadata.",
    }))
}

/// Saves or updates a repository mapping. Enforces one team per repository per workspace.
/// When changing team/project scope, invalidates pending work and removes derived private
/// data from the old scope so links never silently leak across teams!
pub async fn upsert_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    input: UpsertRepositoryMappingInput,
    allow_loopback_url: bool,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;

    let inst_conn: Option<String> = sqlx::query_scalar(
        r#"SELECT "connectionId" FROM "GitHubInstallation" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(&input.installation_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let connection_id =
        inst_conn.ok_or_else(|| DomainError::not_found("GitHub installation not found"))?;

    let team_ok: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE "id" = $1 AND "workspaceId" = $2)"#,
    )
    .bind(&input.team_id)
    .bind(workspace_id)
    .fetch_one(db.reader())
    .await
    .map_err(storage_err)?;
    if !team_ok {
        return Err(DomainError::validation(
            "Selected team does not belong to this workspace.",
        ));
    }

    let project_id = input
        .project_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if let Some(pid) = project_id.as_deref() {
        let proj_ok: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "Project" WHERE "id" = $1 AND "teamId" = $2)"#,
        )
        .bind(pid)
        .bind(&input.team_id)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;
        if !proj_ok {
            return Err(DomainError::validation(
                "Selected project does not belong to the chosen team.",
            ));
        }
    }

    let html_url = if allow_loopback_url {
        input.html_url.clone()
    } else {
        validate_github_web_url(&input.html_url)?
    };
    let full_name = sanitize_provider_text(&input.full_name, GITHUB_MAX_NAME_LEN);
    let owner_login = sanitize_provider_text(&input.owner_login, GITHUB_MAX_NAME_LEN);
    let name = sanitize_provider_text(&input.name, GITHUB_MAX_NAME_LEN);
    let default_branch = sanitize_provider_text(&input.default_branch, GITHUB_MAX_REF_LEN);
    let backfill_days = input.backfill_days.unwrap_or(30).clamp(1, 365);
    let enabled = input.enabled.unwrap_or(true);
    let muted = input.muted.unwrap_or(false);
    let confirm_transfer = input.confirm_owner_transfer.unwrap_or(false);

    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let existing: Option<(String, String, Option<String>, i64, i64)> = sqlx::query_as(
        r#"SELECT "id", "teamId", "projectId", "mappingGeneration", "ownerTransferPending"
           FROM "GitHubRepository"
           WHERE "workspaceId" = $1 AND "githubRepoId" = $2
           FOR UPDATE"#,
    )
    .bind(workspace_id)
    .bind(input.github_repo_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;

    let repo_id = if let Some((
        existing_id,
        old_team_id,
        old_project_id,
        old_gen,
        transfer_pending,
    )) = existing
    {
        let scope_changed = old_team_id != input.team_id || old_project_id != project_id;
        let next_gen = if scope_changed { old_gen + 1 } else { old_gen };

        if scope_changed {
            // Remove derived private data from the old scope immediately; never move team links silently!
            sqlx::query(r#"DELETE FROM "GitHubIssueReference" WHERE "repositoryId" = $1"#)
                .bind(&existing_id)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
            sqlx::query(r#"DELETE FROM "GitHubDeliverySignal" WHERE "repositoryId" = $1"#)
                .bind(&existing_id)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
            sqlx::query(r#"DELETE FROM "GitHubPullRequest" WHERE "repositoryId" = $1"#)
                .bind(&existing_id)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
            sqlx::query(
                r#"UPDATE "GitHubSyncState"
                   SET "cursor" = NULL, "etag" = NULL, "leaseOwner" = NULL, "leaseExpiresAt" = NULL,
                       "leaseGeneration" = "leaseGeneration" + 1,
                       "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                       "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
                   WHERE "repositoryId" = $1"#,
            )
            .bind(&existing_id)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
        }

        let clear_transfer = confirm_transfer && transfer_pending != 0;
        let next_transfer = if clear_transfer { 0 } else { transfer_pending };
        let next_enabled = if next_transfer != 0 {
            0
        } else if enabled {
            1
        } else {
            0
        };
        let next_paused_reason: Option<&str> = if next_transfer != 0 {
            Some("ownership_transfer")
        } else if !enabled {
            Some("user_paused")
        } else {
            None
        };

        sqlx::query(
            r#"
            UPDATE "GitHubRepository"
            SET "installationId" = $1,
                "ownerId" = CASE WHEN $2 > 0 THEN $2 ELSE "ownerId" END,
                "ownerLogin" = $3,
                "name" = $4,
                "fullName" = $5,
                "privateRepo" = $6,
                "defaultBranch" = $7,
                "htmlUrl" = $8,
                "teamId" = $9,
                "projectId" = $10,
                "enabled" = $11,
                "pausedReason" = $12,
                "ownerTransferPending" = $13,
                "mappingGeneration" = $14,
                "baselineCompletedAt" = CASE WHEN $15 THEN NULL ELSE "baselineCompletedAt" END,
                "backfillDays" = $16,
                "muted" = $17,
                "updatedAt" = $18
            WHERE "id" = $19
            "#,
        )
        .bind(&input.installation_id)
        .bind(input.owner_id)
        .bind(&owner_login)
        .bind(&name)
        .bind(&full_name)
        .bind(if input.private { 1i64 } else { 0i64 })
        .bind(&default_branch)
        .bind(&html_url)
        .bind(&input.team_id)
        .bind(&project_id)
        .bind(next_enabled)
        .bind(next_paused_reason)
        .bind(next_transfer)
        .bind(next_gen)
        .bind(scope_changed)
        .bind(backfill_days)
        .bind(if muted { 1i64 } else { 0i64 })
        .bind(now)
        .bind(&existing_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
        existing_id
    } else {
        let id = new_id();
        sqlx::query(
            r#"
            INSERT INTO "GitHubRepository"
                ("id", "workspaceId", "connectionId", "installationId", "githubRepoId",
                 "ownerId", "ownerLogin", "name", "fullName", "privateRepo",
                 "defaultBranch", "htmlUrl", "teamId", "projectId", "enabled",
                 "pausedReason", "ownerTransferPending", "mappingGeneration",
                 "backfillDays", "muted", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 0, 1, $17, $18, $19, $19)
            "#,
        )
        .bind(&id)
        .bind(workspace_id)
        .bind(&connection_id)
        .bind(&input.installation_id)
        .bind(input.github_repo_id)
        .bind(input.owner_id)
        .bind(&owner_login)
        .bind(&name)
        .bind(&full_name)
        .bind(if input.private { 1i64 } else { 0i64 })
        .bind(&default_branch)
        .bind(&html_url)
        .bind(&input.team_id)
        .bind(&project_id)
        .bind(if enabled { 1i64 } else { 0i64 })
        .bind(if enabled { None } else { Some("user_paused") })
        .bind(backfill_days)
        .bind(if muted { 1i64 } else { 0i64 })
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

        // Seed due sync state for pull_requests using database clock so workers pick it up right away.
        sqlx::query(
            r#"
            INSERT INTO "GitHubSyncState"
                ("id", "workspaceId", "connectionId", "repositoryId", "resource",
                 "nextRunAt", "leaseGeneration", "consecutiveFailures", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, 'pull_requests', (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 1, 0, $5, $5)
            "#,
        )
        .bind(new_id())
        .bind(workspace_id)
        .bind(&connection_id)
        .bind(&id)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

        id
    };

    tx.commit().await?;

    Ok(json!({
        "id": repo_id,
        "githubRepoId": input.github_repo_id,
        "fullName": full_name,
        "teamId": input.team_id,
        "projectId": project_id,
        "enabled": enabled,
        "backfillDays": backfill_days,
        "muted": muted,
    }))
}

/// Removes a repository mapping and purges its derived private data immediately.
pub async fn remove_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    repository_id: &str,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"DELETE FROM "GitHubIssueReference" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"DELETE FROM "GitHubDeliverySignal" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"DELETE FROM "GitHubPullRequest" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"DELETE FROM "GitHubSyncState" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    let deleted =
        sqlx::query(r#"DELETE FROM "GitHubRepository" WHERE "id" = $1 AND "workspaceId" = $2"#)
            .bind(repository_id)
            .bind(workspace_id)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
    if deleted.rows_affected() == 0 {
        return Err(DomainError::not_found("Mapped repository not found"));
    }
    tx.commit().await?;
    Ok(json!({ "ok": true, "removedRepositoryId": repository_id }))
}

/// Triggers an immediate manual sync (or optional historical backfill) for one repository
/// or all enabled repositories in the workspace, sharing the same lease and rate-limit budget.
pub async fn trigger_manual_sync(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    input: ManualSyncInput,
    config: &GitHubAppConfig,
    webhook_allow_private: bool,
) -> DomainResult<SyncRunSummary> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    if let Some(repo_id) = input.repository_id.as_deref() {
        if let Some(days) = input.backfill_days {
            sqlx::query(
                r#"UPDATE "GitHubRepository" SET "backfillDays" = $1, "baselineCompletedAt" = NULL, "updatedAt" = $2
                   WHERE "id" = $3 AND "workspaceId" = $4"#,
            )
            .bind(days.clamp(1, 365))
            .bind(now)
            .bind(repo_id)
            .bind(workspace_id)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
        }
        sqlx::query(
            r#"UPDATE "GitHubSyncState"
               SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                   "etag" = NULL,
                   "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
               WHERE "workspaceId" = $1 AND "repositoryId" = $2
                 AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)"#,
        )
        .bind(workspace_id)
        .bind(repo_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    } else {
        sqlx::query(
            r#"UPDATE "GitHubSyncState"
               SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                   "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
               WHERE "workspaceId" = $1
                 AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)"#,
        )
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }
    tx.commit().await?;

    claim_and_run_due_sync(
        db,
        secrets,
        config,
        &format!("manual-{}", new_id()),
        10,
        webhook_allow_private,
    )
    .await
}

#[derive(Debug, sqlx::FromRow)]
struct ClaimedSyncWork {
    sync_id: String,
    workspace_id: String,
    connection_id: String,
    owner_user_id: String,
    repository_id: String,
    github_repo_id: i64,
    owner_id: i64,
    full_name: String,
    team_id: String,
    project_id: Option<String>,
    mapping_generation: i64,
    baseline_completed_at: Option<i64>,
    backfill_days: i64,
    cursor: Option<String>,
    etag: Option<String>,
    last_provider_updated_at: Option<i64>,
    lease_generation: i64,
    consecutive_failures: i64,
}

/// Claims due repository sync work across connected devices using PostgreSQL
/// `FOR UPDATE SKIP LOCKED`, bounded leases, database time, and `leaseGeneration` fencing.
/// All GitHub API requests execute strictly outside write transactions.
pub async fn claim_and_run_due_sync(
    db: &Database,
    secrets: &SecretStore,
    config: &GitHubAppConfig,
    worker_id: &str,
    limit: usize,
    webhook_allow_private: bool,
) -> DomainResult<SyncRunSummary> {
    let mut summary = SyncRunSummary {
        claimed: 0,
        repositories_synced: 0,
        pull_requests_upserted: 0,
        policy_transitions_applied: 0,
        errors: Vec::new(),
    };

    for _ in 0..limit.max(1) {
        let Some(work) = claim_next_due_repo_sync(db, worker_id).await? else {
            break;
        };
        summary.claimed += 1;

        match execute_claimed_repo_sync(
            db,
            secrets,
            config,
            worker_id,
            &work,
            webhook_allow_private,
        )
        .await
        {
            Ok((prs_count, policies_applied)) => {
                summary.repositories_synced += 1;
                summary.pull_requests_upserted += prs_count;
                summary.policy_transitions_applied += policies_applied;
            }
            Err(err) => {
                summary
                    .errors
                    .push(sanitize_error_message(&err.to_string()));
            }
        }
    }

    Ok(summary)
}

async fn claim_next_due_repo_sync(
    db: &Database,
    worker_id: &str,
) -> DomainResult<Option<ClaimedSyncWork>> {
    let mut tx = db.begin_write().await?;
    let row: Option<ClaimedSyncWork> = sqlx::query_as(
        r#"
        WITH candidate AS (
            SELECT s."id"
            FROM "GitHubSyncState" s
            JOIN "GitHubConnection" c ON c."id" = s."connectionId"
            JOIN "GitHubRepository" r ON r."id" = s."repositoryId"
            WHERE c."state" = 'connected'
              AND r."enabled" = 1
              AND r."ownerTransferPending" = 0
              AND s."resource" = 'pull_requests'
              AND s."nextRunAt" <= (extract(epoch FROM clock_timestamp()) * 1000)::bigint
              AND (s."leaseExpiresAt" IS NULL
                   OR s."leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)
            ORDER BY s."nextRunAt" ASC
            LIMIT 1
            FOR UPDATE OF s SKIP LOCKED
        ),
        claimed AS (
            UPDATE "GitHubSyncState" s
            SET "leaseOwner" = $1,
                "leaseExpiresAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2,
                "leaseGeneration" = s."leaseGeneration" + 1,
                "lastAttemptAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
            FROM candidate
            WHERE s."id" = candidate."id"
            RETURNING s."id", s."workspaceId", s."connectionId", s."repositoryId",
                      s."cursor", s."etag", s."lastProviderUpdatedAt", s."leaseGeneration", s."consecutiveFailures"
        )
        SELECT cl."id" AS sync_id,
               cl."workspaceId" AS workspace_id,
               cl."connectionId" AS connection_id,
               c."ownerUserId" AS owner_user_id,
               r."id" AS repository_id,
               r."githubRepoId" AS github_repo_id,
               r."ownerId" AS owner_id,
               r."fullName" AS full_name,
               r."teamId" AS team_id,
               r."projectId" AS project_id,
               r."mappingGeneration" AS mapping_generation,
               r."baselineCompletedAt" AS baseline_completed_at,
               r."backfillDays" AS backfill_days,
               cl."cursor" AS cursor,
               cl."etag" AS etag,
               cl."lastProviderUpdatedAt" AS last_provider_updated_at,
               cl."leaseGeneration" AS lease_generation,
               cl."consecutiveFailures" AS consecutive_failures
        FROM claimed cl
        JOIN "GitHubConnection" c ON c."id" = cl."connectionId"
        JOIN "GitHubRepository" r ON r."id" = cl."repositoryId"
        "#,
    )
    .bind(worker_id)
    .bind(SYNC_LEASE_MS)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;

    Ok(row)
}

async fn execute_claimed_repo_sync(
    db: &Database,
    secrets: &SecretStore,
    config: &GitHubAppConfig,
    worker_id: &str,
    work: &ClaimedSyncWork,
    webhook_allow_private: bool,
) -> DomainResult<(usize, usize)> {
    let client = GitHubClient::new(config.endpoints.clone())?;
    let sync_start_ms = now_ms();
    let is_baseline = work.baseline_completed_at.is_none();

    // 1. Check repo metadata for rename / ownership transfer / permission revocation.
    let repo_meta_res = run_with_auth_retry(
        db,
        secrets,
        &work.connection_id,
        config,
        worker_id,
        |token| {
            let c = client.clone();
            let full_name = work.full_name.clone();
            async move { c.get_repository(&token, &full_name, None).await }
        },
    )
    .await;

    let mut active_full_name = work.full_name.clone();
    let mut updated_default_branch: Option<String> = None;
    let mut updated_private: Option<bool> = None;

    match repo_meta_res {
        Ok(resp) => {
            if let Some(meta) = resp.data {
                if meta.id != work.github_repo_id || meta.owner.id != work.owner_id {
                    // Pause on ownership transfer until explicitly confirmed by the owner!
                    pause_repo_for_transfer_or_denial(
                        db,
                        work,
                        "ownership_transfer",
                        true,
                        "Repository ownership changed on GitHub. Confirm the new owner in Settings before syncing resumes.",
                    )
                    .await?;
                    return Ok((0, 0));
                }
                active_full_name = sanitize_provider_text(&meta.full_name, GITHUB_MAX_NAME_LEN);
                updated_default_branch = meta
                    .default_branch
                    .as_deref()
                    .map(|b| sanitize_provider_text(b, GITHUB_MAX_REF_LEN));
                updated_private = Some(meta.private);
            }
        }
        Err(GitHubApiError::RateLimited {
            retry_after_secs,
            reset_at_ms,
            message,
        }) => {
            defer_sync_for_error(
                db,
                work,
                "GITHUB_RATE_LIMITED",
                &message,
                Some(retry_after_secs as i64 * 1000),
                Some(0),
                reset_at_ms,
            )
            .await?;
            return Ok((0, 0));
        }
        Err(GitHubApiError::PermissionDenied { message, .. })
        | Err(GitHubApiError::NotFound { message }) => {
            // Distinguish quota first (handled above); on 403/404 pause & hide protected data,
            // NEVER deleting history on 404 alone.
            pause_repo_for_transfer_or_denial(db, work, "permission_denied", false, &message)
                .await?;
            return Ok((0, 0));
        }
        Err(err) => {
            defer_sync_for_error(
                db,
                work,
                err.code(),
                &err.sanitized_message(),
                None,
                None,
                None,
            )
            .await?;
            return Err(DomainError::Unavailable(err.sanitized_message()));
        }
    }

    // 2. Fetch paginated pull requests (ordered by updated desc) with ETag + overlap window.
    let cutoff_ms = if is_baseline {
        sync_start_ms - work.backfill_days.clamp(1, 365) * 86_400_000
    } else {
        // 5-minute overlap on incremental catch-up so boundary edits are never missed.
        work.last_provider_updated_at
            .map(|ts| ts.saturating_sub(5 * 60 * 1000))
            .unwrap_or_else(|| sync_start_ms - 30 * 86_400_000)
    };

    let mut collected_prs: Vec<GitHubPullRequestDto> = Vec::new();
    let mut page_url = work.cursor.clone();
    let mut next_cursor: Option<String> = None;
    let mut new_etag = work.etag.clone();
    let mut last_rate_remaining: Option<i64> = None;
    let mut last_rate_reset: Option<i64> = None;
    let mut not_modified = false;
    let mut reached_cutoff = false;

    for page_idx in 0..MAX_PR_PAGES_PER_TURN {
        let current_url = page_url.clone();
        let req_etag = if page_idx == 0 && current_url.is_none() {
            work.etag.clone()
        } else {
            None
        };
        let page_res = run_with_auth_retry(
            db,
            secrets,
            &work.connection_id,
            config,
            worker_id,
            |token| {
                let c = client.clone();
                let repo = active_full_name.clone();
                let u = current_url.clone();
                let et = req_etag.clone();
                async move {
                    c.list_pull_requests_page(&token, &repo, u.as_deref(), et.as_deref())
                        .await
                }
            },
        )
        .await;

        let resp = match page_res {
            Ok(r) => r,
            Err(GitHubApiError::RateLimited {
                retry_after_secs,
                reset_at_ms,
                message,
            }) => {
                defer_sync_for_error(
                    db,
                    work,
                    "GITHUB_RATE_LIMITED",
                    &message,
                    Some(retry_after_secs as i64 * 1000),
                    Some(0),
                    reset_at_ms,
                )
                .await?;
                return Ok((0, 0));
            }
            Err(err) => {
                defer_sync_for_error(
                    db,
                    work,
                    err.code(),
                    &err.sanitized_message(),
                    None,
                    None,
                    None,
                )
                .await?;
                return Err(DomainError::Unavailable(err.sanitized_message()));
            }
        };

        last_rate_remaining = resp.rate_limit.remaining.or(last_rate_remaining);
        last_rate_reset = resp.rate_limit.reset_at_ms.or(last_rate_reset);

        if resp.not_modified {
            not_modified = true;
            new_etag = resp.etag.or(new_etag);
            break;
        }
        if page_idx == 0 && current_url.is_none() {
            new_etag = resp.etag.or(new_etag);
        }

        let items = resp.data.unwrap_or_default();
        if items.is_empty() {
            break;
        }

        for pr in items {
            let updated_ms = parse_rfc3339_ms(&pr.updated_at).unwrap_or(sync_start_ms);
            // Always keep open PRs during baseline; drop closed PRs older than cutoff.
            if pr.state.eq_ignore_ascii_case("open") || updated_ms >= cutoff_ms {
                collected_prs.push(pr);
            } else {
                reached_cutoff = true;
            }
        }

        if reached_cutoff {
            next_cursor = None;
            break;
        }
        match resp.next_url {
            Some(next) => {
                page_url = Some(next.clone());
                if page_idx + 1 == MAX_PR_PAGES_PER_TURN {
                    next_cursor = Some(next);
                }
            }
            None => {
                next_cursor = None;
                break;
            }
        }
    }

    // 3. Enrich active open (or recently updated) PRs with reviews, check runs, and commit statuses
    // strictly OUTSIDE write transactions!
    let mut enriched_reviews: HashMap<i64, Vec<GitHubReviewDto>> = HashMap::new();
    let mut enriched_checks: HashMap<i64, Vec<GitHubCheckRunDto>> = HashMap::new();
    let mut enriched_statuses: HashMap<i64, GitHubCombinedStatusDto> = HashMap::new();

    for pr in collected_prs
        .iter()
        .filter(|p| p.state.eq_ignore_ascii_case("open"))
        .take(MAX_HEAD_ENRICH_PER_TURN)
    {
        if let Ok(rev_resp) = run_with_auth_retry(
            db,
            secrets,
            &work.connection_id,
            config,
            worker_id,
            |token| {
                let c = client.clone();
                let repo = active_full_name.clone();
                let num = pr.number;
                async move { c.list_pull_request_reviews(&token, &repo, num).await }
            },
        )
        .await
            && let Some(revs) = rev_resp.data
        {
            enriched_reviews.insert(pr.number, revs);
        }

        if let Ok(chk_resp) = run_with_auth_retry(
            db,
            secrets,
            &work.connection_id,
            config,
            worker_id,
            |token| {
                let c = client.clone();
                let repo = active_full_name.clone();
                let sha = pr.head.sha.clone();
                async move { c.list_check_runs(&token, &repo, &sha).await }
            },
        )
        .await
            && let Some(chks) = chk_resp.data
        {
            enriched_checks.insert(pr.number, chks.check_runs);
        }

        if let Ok(st_resp) = run_with_auth_retry(
            db,
            secrets,
            &work.connection_id,
            config,
            worker_id,
            |token| {
                let c = client.clone();
                let repo = active_full_name.clone();
                let sha = pr.head.sha.clone();
                async move { c.get_combined_status(&token, &repo, &sha).await }
            },
        )
        .await
            && let Some(st) = st_resp.data
        {
            enriched_statuses.insert(pr.number, st);
        }
    }

    // Best-effort Phase 5 deployment fetch strictly OUTSIDE any write transaction!
    let fetched_deployments = run_with_auth_retry(
        db,
        secrets,
        &work.connection_id,
        config,
        worker_id,
        |token| {
            let c = client.clone();
            let repo = active_full_name.clone();
            async move { c.list_deployments(&token, &repo).await }
        },
    )
    .await
    .ok()
    .and_then(|resp| resp.data)
    .unwrap_or_default();

    // 4. Persist facts, links, and checkpoint in a short fenced write transaction!
    let now = now_ms();
    let mut max_provider_updated = work.last_provider_updated_at.unwrap_or(0);
    let mut upserted_pr_ids: Vec<String> = Vec::new();
    let mut has_open_pr = false;

    let mut tx = db.begin_write().await?;

    // Fencing check: verify leaseGeneration, mappingGeneration, and connection state STILL match!
    let fence_ok: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM "GitHubSyncState" s
            JOIN "GitHubConnection" c ON c."id" = s."connectionId"
            JOIN "GitHubRepository" r ON r."id" = s."repositoryId"
            WHERE s."id" = $1
              AND s."leaseGeneration" = $2
              AND r."mappingGeneration" = $3
              AND r."enabled" = 1
              AND c."state" = 'connected'
        )
        "#,
    )
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .bind(work.mapping_generation)
    .fetch_one(tx.conn())
    .await
    .map_err(storage_err)?;

    if !fence_ok {
        tx.rollback().await?;
        return Ok((0, 0));
    }

    // Persist any repo rename / default branch updates.
    sqlx::query(
        r#"
        UPDATE "GitHubRepository"
        SET "fullName" = $1,
            "defaultBranch" = COALESCE($2, "defaultBranch"),
            "privateRepo" = COALESCE($3, "privateRepo"),
            "baselineCompletedAt" = CASE WHEN $4 THEN COALESCE("baselineCompletedAt", $5) ELSE "baselineCompletedAt" END,
            "baselineCutoffAt" = COALESCE("baselineCutoffAt", $6),
            "updatedAt" = $5
        WHERE "id" = $7
        "#,
    )
    .bind(&active_full_name)
    .bind(updated_default_branch.as_deref())
    .bind(updated_private.map(|b| if b { 1i64 } else { 0i64 }))
    .bind(is_baseline && next_cursor.is_none())
    .bind(now)
    .bind(cutoff_ms)
    .bind(&work.repository_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    for pr in &collected_prs {
        let updated_ms = parse_rfc3339_ms(&pr.updated_at).unwrap_or(now);
        if updated_ms > max_provider_updated {
            max_provider_updated = updated_ms;
        }
        let merged_at = pr.merged_at.as_deref().and_then(parse_rfc3339_ms);
        let closed_at = pr.closed_at.as_deref().and_then(parse_rfc3339_ms);
        // Check actual merge field before showing Merged! A closed PR alone proves no merge.
        let is_merged = pr.merged.unwrap_or(false) || merged_at.is_some();
        let state = if is_merged {
            GitHubPullRequestState::Merged
        } else if pr.state.eq_ignore_ascii_case("open") {
            has_open_pr = true;
            GitHubPullRequestState::Open
        } else {
            GitHubPullRequestState::Closed
        };

        let head_repo_full_name = pr
            .head
            .repo
            .as_ref()
            .map(|r| sanitize_provider_text(&r.full_name, GITHUB_MAX_NAME_LEN));
        let is_fork = pr
            .head
            .repo
            .as_ref()
            .is_none_or(|head_repo| head_repo.fork || head_repo.id != work.github_repo_id);
        let author_login = pr
            .user
            .as_ref()
            .map(|u| sanitize_provider_text(&u.login, GITHUB_MAX_NAME_LEN))
            .unwrap_or_else(|| "unknown".to_string());
        let author_id = pr.user.as_ref().map(|u| u.id);
        let author_type = pr
            .user
            .as_ref()
            .and_then(|u| u.r#type.as_deref())
            .unwrap_or("User")
            .to_string();

        let title = sanitize_provider_text(&pr.title, GITHUB_MAX_TITLE_LEN);
        let head_ref = sanitize_provider_text(&pr.head.ref_name, GITHUB_MAX_REF_LEN);
        let base_ref = sanitize_provider_text(&pr.base.ref_name, GITHUB_MAX_REF_LEN);
        let html_url = if config.endpoints.allow_loopback_http {
            pr.html_url.clone()
        } else {
            validate_github_web_url(&pr.html_url).unwrap_or_else(|_| {
                format!("https://github.com/{active_full_name}/pull/{}", pr.number)
            })
        };

        let (rev_state, rev_approved, rev_changes, rev_comments, rev_sha, rev_json) =
            summarize_reviews(enriched_reviews.get(&pr.number), &pr.head.sha);
        let (chk_state, chk_total, chk_pass, chk_fail, chk_pend, chk_sha, chk_json) =
            summarize_checks(
                enriched_checks.get(&pr.number),
                enriched_statuses.get(&pr.number),
                &pr.head.sha,
            );

        let existing_pr: Option<(String, String)> = sqlx::query_as(
            r#"SELECT "id", "headSha" FROM "GitHubPullRequest" WHERE "repositoryId" = $1 AND "number" = $2"#,
        )
        .bind(&work.repository_id)
        .bind(pr.number)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        let pr_id = if let Some((existing_id, prev_head_sha)) = existing_pr {
            let head_changed = prev_head_sha != pr.head.sha;
            sqlx::query(
                r#"
                UPDATE "GitHubPullRequest"
                SET "githubPrId" = $1,
                    "title" = $2,
                    "htmlUrl" = $3,
                    "state" = $4,
                    "draft" = $5,
                    "headRef" = $6,
                    "headSha" = $7,
                    "headRepoFullName" = $8,
                    "isFork" = $9,
                    "baseRef" = $10,
                    "baseSha" = $11,
                    "authorLogin" = $12,
                    "authorId" = $13,
                    "authorType" = $14,
                    "merged" = $15,
                    "mergedAt" = $16,
                    "closedAt" = $17,
                    "providerUpdatedAt" = $18,
                    "reviewSummaryState" = CASE WHEN $19::text IS NOT NULL THEN $20 WHEN $21 THEN 'pending' ELSE "reviewSummaryState" END,
                    "reviewApprovedCount" = CASE WHEN $19::text IS NOT NULL THEN $22 WHEN $21 THEN 0 ELSE "reviewApprovedCount" END,
                    "reviewChangesRequestedCount" = CASE WHEN $19::text IS NOT NULL THEN $23 WHEN $21 THEN 0 ELSE "reviewChangesRequestedCount" END,
                    "reviewCommentCount" = CASE WHEN $19::text IS NOT NULL THEN $24 WHEN $21 THEN 0 ELSE "reviewCommentCount" END,
                    "reviewHeadSha" = CASE WHEN $19::text IS NOT NULL THEN $19 WHEN $21 THEN NULL ELSE "reviewHeadSha" END,
                    "reviewsSummaryJson" = CASE WHEN $19::text IS NOT NULL THEN $25 WHEN $21 THEN '[]' ELSE "reviewsSummaryJson" END,
                    "checkSummaryState" = CASE WHEN $26::text IS NOT NULL THEN $27 WHEN $21 THEN 'pending' ELSE "checkSummaryState" END,
                    "checkTotalCount" = CASE WHEN $26::text IS NOT NULL THEN $28 WHEN $21 THEN 0 ELSE "checkTotalCount" END,
                    "checkPassingCount" = CASE WHEN $26::text IS NOT NULL THEN $29 WHEN $21 THEN 0 ELSE "checkPassingCount" END,
                    "checkFailingCount" = CASE WHEN $26::text IS NOT NULL THEN $30 WHEN $21 THEN 0 ELSE "checkFailingCount" END,
                    "checkPendingCount" = CASE WHEN $26::text IS NOT NULL THEN $31 WHEN $21 THEN 0 ELSE "checkPendingCount" END,
                    "checkHeadSha" = CASE WHEN $26::text IS NOT NULL THEN $26 WHEN $21 THEN NULL ELSE "checkHeadSha" END,
                    "checksSummaryJson" = CASE WHEN $26::text IS NOT NULL THEN $32 WHEN $21 THEN '[]' ELSE "checksSummaryJson" END,
                    "hiddenByRevocation" = 0,
                    "lastSyncedAt" = $33,
                    "updatedAt" = $33
                WHERE "id" = $34
                "#,
            )
            .bind(pr.id)
            .bind(&title)
            .bind(&html_url)
            .bind(state.as_str())
            .bind(if pr.draft { 1i64 } else { 0i64 })
            .bind(&head_ref)
            .bind(&pr.head.sha)
            .bind(&head_repo_full_name)
            .bind(if is_fork { 1i64 } else { 0i64 })
            .bind(&base_ref)
            .bind(&pr.base.sha)
            .bind(&author_login)
            .bind(author_id)
            .bind(&author_type)
            .bind(if is_merged { 1i64 } else { 0i64 })
            .bind(merged_at)
            .bind(closed_at)
            .bind(updated_ms)
            .bind(&rev_sha)
            .bind(rev_state.as_str())
            .bind(head_changed)
            .bind(rev_approved)
            .bind(rev_changes)
            .bind(rev_comments)
            .bind(&rev_json)
            .bind(&chk_sha)
            .bind(chk_state.as_str())
            .bind(chk_total)
            .bind(chk_pass)
            .bind(chk_fail)
            .bind(chk_pend)
            .bind(&chk_json)
            .bind(now)
            .bind(&existing_id)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
            existing_id
        } else {
            let new_pr_id = new_id();
            sqlx::query(
                r#"
                INSERT INTO "GitHubPullRequest"
                    ("id", "workspaceId", "repositoryId", "teamId", "githubPrId", "number",
                     "title", "htmlUrl", "state", "draft", "headRef", "headSha",
                     "headRepoFullName", "isFork", "baseRef", "baseSha",
                     "authorLogin", "authorId", "authorType", "merged", "mergedAt", "closedAt",
                     "providerUpdatedAt",
                     "reviewSummaryState", "reviewApprovedCount", "reviewChangesRequestedCount",
                     "reviewCommentCount", "reviewHeadSha", "reviewsSummaryJson",
                     "checkSummaryState", "checkTotalCount", "checkPassingCount",
                     "checkFailingCount", "checkPendingCount", "checkHeadSha", "checksSummaryJson",
                     "hiddenByRevocation", "lastSyncedAt", "createdAt", "updatedAt")
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29,
                        $30, $31, $32, $33, $34, $35, $36, 0, $37, $37, $37)
                "#,
            )
            .bind(&new_pr_id)
            .bind(&work.workspace_id)
            .bind(&work.repository_id)
            .bind(&work.team_id)
            .bind(pr.id)
            .bind(pr.number)
            .bind(&title)
            .bind(&html_url)
            .bind(state.as_str())
            .bind(if pr.draft { 1i64 } else { 0i64 })
            .bind(&head_ref)
            .bind(&pr.head.sha)
            .bind(&head_repo_full_name)
            .bind(if is_fork { 1i64 } else { 0i64 })
            .bind(&base_ref)
            .bind(&pr.base.sha)
            .bind(&author_login)
            .bind(author_id)
            .bind(&author_type)
            .bind(if is_merged { 1i64 } else { 0i64 })
            .bind(merged_at)
            .bind(closed_at)
            .bind(updated_ms)
            .bind(rev_state.as_str())
            .bind(rev_approved)
            .bind(rev_changes)
            .bind(rev_comments)
            .bind(&rev_sha)
            .bind(&rev_json)
            .bind(chk_state.as_str())
            .bind(chk_total)
            .bind(chk_pass)
            .bind(chk_fail)
            .bind(chk_pend)
            .bind(&chk_sha)
            .bind(&chk_json)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
            new_pr_id
        };

        // Reconcile issue references (strictly workspace/team/project scoped).
        let _ = reconcile_pr_issue_references_tx(
            &mut tx,
            &PrLinkCandidate {
                workspace_id: work.workspace_id.clone(),
                team_id: work.team_id.clone(),
                project_id: work.project_id.clone(),
                repository_id: work.repository_id.clone(),
                github_repo_id: work.github_repo_id,
                pull_request_id: pr_id.clone(),
                pr_number: pr.number,
                title: title.clone(),
                head_ref: head_ref.clone(),
                body: pr.body.clone().unwrap_or_default(),
                is_fork,
            },
        )
        .await?;

        upserted_pr_ids.push(pr_id);
    }

    // Persist best-effort Phase 5 deployment signals linked by verified head SHA.
    for dep in fetched_deployments.into_iter().take(15) {
        let linked_pr_id: Option<String> = sqlx::query_scalar(
            r#"SELECT "id" FROM "GitHubPullRequest"
                   WHERE "repositoryId" = $1 AND "headSha" = $2
                   ORDER BY "providerUpdatedAt" DESC LIMIT 1"#,
        )
        .bind(&work.repository_id)
        .bind(&dep.sha)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;
        let env_name = dep
            .environment
            .as_deref()
            .map(|e| sanitize_provider_text(e, 80))
            .unwrap_or_else(|| "production".to_string());
        let dep_updated = parse_rfc3339_ms(&dep.updated_at).unwrap_or(now);
        sqlx::query(
                r#"
                INSERT INTO "GitHubDeliverySignal"
                    ("id", "workspaceId", "repositoryId", "teamId", "kind", "externalId",
                     "name", "sha", "environment", "state", "htmlUrl", "linkedPrId",
                     "providerUpdatedAt", "createdAt", "updatedAt")
                VALUES ($1, $2, $3, $4, 'deployment', $5, $6, $7, $8, 'recorded', $9, $10, $11, $12, $12)
                ON CONFLICT ("repositoryId", "kind", "externalId") DO UPDATE SET
                    "sha" = excluded."sha",
                    "environment" = excluded."environment",
                    "linkedPrId" = COALESCE(excluded."linkedPrId", "GitHubDeliverySignal"."linkedPrId"),
                    "providerUpdatedAt" = excluded."providerUpdatedAt",
                    "updatedAt" = excluded."updatedAt"
                "#,
            )
            .bind(new_id())
            .bind(&work.workspace_id)
            .bind(&work.repository_id)
            .bind(&work.team_id)
            .bind(dep.id.to_string())
            .bind(format!("Deployment #{}: {env_name}", dep.id))
            .bind(&dep.sha)
            .bind(&env_name)
            .bind(format!("https://github.com/{active_full_name}/deployments"))
            .bind(&linked_pr_id)
            .bind(dep_updated)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
    }

    // Advance checkpoint and schedule next run.
    let next_delay = if next_cursor.is_some() {
        // Resumable multi-page batch: continue quickly without hogging budget.
        5_000
    } else if has_open_pr || !not_modified {
        ACTIVE_POLL_INTERVAL_MS
    } else {
        IDLE_POLL_INTERVAL_MS
    };

    sqlx::query(
        r#"
        UPDATE "GitHubSyncState"
        SET "cursor" = $1,
            "etag" = $2,
            "lastProviderUpdatedAt" = GREATEST(COALESCE("lastProviderUpdatedAt", 0), $3),
            "lastSuccessAt" = $4,
            "nextRunAt" = $5,
            "leaseOwner" = NULL,
            "leaseExpiresAt" = NULL,
            "consecutiveFailures" = 0,
            "rateLimitRemaining" = COALESCE($6, "rateLimitRemaining"),
            "rateLimitResetAt" = COALESCE($7, "rateLimitResetAt"),
            "lastErrorCode" = NULL,
            "lastErrorMessage" = NULL,
            "updatedAt" = $4
        WHERE "id" = $8 AND "leaseGeneration" = $9
        "#,
    )
    .bind(&next_cursor)
    .bind(&new_etag)
    .bind(max_provider_updated)
    .bind(now)
    .bind(now + next_delay)
    .bind(last_rate_remaining)
    .bind(last_rate_reset)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;

    // 5. Evaluate opt-in workflow automation ONLY after baseline is complete!
    // Baseline & historical backfills NEVER change issue statuses or emit notifications.
    let mut policies_applied = 0usize;
    if !is_baseline {
        for pr_id in &upserted_pr_ids {
            policies_applied += evaluate_and_apply_pr_policies(
                db,
                &work.workspace_id,
                &work.team_id,
                pr_id,
                &work.owner_user_id,
                webhook_allow_private,
            )
            .await?;
        }
    }

    Ok((upserted_pr_ids.len(), policies_applied))
}

async fn pause_repo_for_transfer_or_denial(
    db: &Database,
    work: &ClaimedSyncWork,
    reason: &str,
    owner_transfer: bool,
    message: &str,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "GitHubRepository"
        SET "enabled" = 0,
            "pausedReason" = $1,
            "ownerTransferPending" = CASE WHEN $2 THEN 1 ELSE "ownerTransferPending" END,
            "updatedAt" = $3
        WHERE "id" = $4
        "#,
    )
    .bind(reason)
    .bind(owner_transfer)
    .bind(now)
    .bind(&work.repository_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    // Hide protected data on permission denial / revocation without deleting history!
    if !owner_transfer {
        sqlx::query(
            r#"UPDATE "GitHubPullRequest" SET "hiddenByRevocation" = 1, "updatedAt" = $1 WHERE "repositoryId" = $2"#,
        )
        .bind(now)
        .bind(&work.repository_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }

    sqlx::query(
        r#"
        UPDATE "GitHubSyncState"
        SET "leaseOwner" = NULL,
            "leaseExpiresAt" = NULL,
            "lastErrorCode" = $1,
            "lastErrorMessage" = $2,
            "updatedAt" = $3
        WHERE "id" = $4 AND "leaseGeneration" = $5
        "#,
    )
    .bind(reason)
    .bind(sanitize_error_message(message))
    .bind(now)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}

async fn defer_sync_for_error(
    db: &Database,
    work: &ClaimedSyncWork,
    code: &str,
    message: &str,
    explicit_delay_ms: Option<i64>,
    rate_remaining: Option<i64>,
    rate_reset_ms: Option<i64>,
) -> DomainResult<()> {
    let now = now_ms();
    let failures = work.consecutive_failures + 1;
    let backoff_ms = explicit_delay_ms.unwrap_or_else(|| {
        let exp = (30_000i64).saturating_mul(1i64 << failures.min(6));
        exp.min(30 * 60 * 1000)
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        UPDATE "GitHubSyncState"
        SET "leaseOwner" = NULL,
            "leaseExpiresAt" = NULL,
            "consecutiveFailures" = $1,
            "nextRunAt" = $2,
            "rateLimitRemaining" = COALESCE($3, "rateLimitRemaining"),
            "rateLimitResetAt" = COALESCE($4, "rateLimitResetAt"),
            "lastErrorCode" = $5,
            "lastErrorMessage" = $6,
            "updatedAt" = $7
        WHERE "id" = $8 AND "leaseGeneration" = $9
        "#,
    )
    .bind(failures)
    .bind(now + backoff_ms)
    .bind(rate_remaining)
    .bind(rate_reset_ms)
    .bind(code)
    .bind(sanitize_error_message(message))
    .bind(now)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}

pub(crate) fn summarize_reviews(
    reviews: Option<&Vec<GitHubReviewDto>>,
    head_sha: &str,
) -> (
    GitHubReviewSummaryState,
    i64,
    i64,
    i64,
    Option<String>,
    String,
) {
    let Some(list) = reviews else {
        return (
            GitHubReviewSummaryState::None,
            0,
            0,
            0,
            None,
            "[]".to_string(),
        );
    };
    // Track latest decisive review per reviewer login.
    let mut latest_by_user: HashMap<String, (String, bool)> = HashMap::new();
    let mut comments = 0i64;
    for r in list {
        let login = r
            .user
            .as_ref()
            .map(|u| sanitize_provider_text(&u.login, GITHUB_MAX_NAME_LEN))
            .unwrap_or_else(|| "reviewer".to_string());
        let state = r.state.to_ascii_uppercase();
        let on_current_head = r.commit_id.as_deref().is_none_or(|cid| cid == head_sha);
        if state == "COMMENTED" {
            comments += 1;
            latest_by_user
                .entry(login)
                .or_insert((state, on_current_head));
        } else if matches!(
            state.as_str(),
            "APPROVED" | "CHANGES_REQUESTED" | "DISMISSED"
        ) {
            latest_by_user.insert(login, (state, on_current_head));
        }
    }

    let mut approved = 0i64;
    let mut changes_requested = 0i64;
    let mut entries = Vec::new();
    for (login, (state, current_head)) in latest_by_user {
        if state == "APPROVED" && current_head {
            approved += 1;
        } else if state == "CHANGES_REQUESTED" {
            changes_requested += 1;
        }
        entries.push(json!({
            "reviewer": login,
            "state": state.to_ascii_lowercase(),
            "currentHead": current_head,
        }));
    }
    entries.truncate(20);

    let overall = if changes_requested > 0 {
        GitHubReviewSummaryState::ChangesRequested
    } else if approved > 0 {
        GitHubReviewSummaryState::Approved
    } else if comments > 0 {
        GitHubReviewSummaryState::Commented
    } else if !list.is_empty() {
        GitHubReviewSummaryState::Pending
    } else {
        GitHubReviewSummaryState::None
    };

    (
        overall,
        approved,
        changes_requested,
        comments,
        Some(head_sha.to_string()),
        serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string()),
    )
}

pub(crate) fn summarize_checks(
    check_runs: Option<&Vec<GitHubCheckRunDto>>,
    combined_status: Option<&GitHubCombinedStatusDto>,
    head_sha: &str,
) -> (
    GitHubCheckSummaryState,
    i64,
    i64,
    i64,
    i64,
    Option<String>,
    String,
) {
    if check_runs.is_none() && combined_status.is_none() {
        return (
            GitHubCheckSummaryState::Missing,
            0,
            0,
            0,
            0,
            None,
            "[]".to_string(),
        );
    }

    let mut total = 0i64;
    let mut passing = 0i64;
    let mut failing = 0i64;
    let mut pending = 0i64;
    let mut entries = Vec::new();

    if let Some(runs) = check_runs {
        for run in runs {
            // Only count check runs pinned to the current head SHA!
            if run.head_sha.as_deref().is_some_and(|s| s != head_sha) {
                continue;
            }
            total += 1;
            let conclusion = run.conclusion.as_deref().unwrap_or("").to_ascii_lowercase();
            let status = run.status.to_ascii_lowercase();
            let bucket = if status != "completed" {
                pending += 1;
                "pending"
            } else if matches!(conclusion.as_str(), "success" | "neutral" | "skipped") {
                passing += 1;
                "passing"
            } else if matches!(
                conclusion.as_str(),
                "failure" | "timed_out" | "cancelled" | "action_required" | "startup_failure"
            ) {
                failing += 1;
                "failing"
            } else {
                pending += 1;
                "pending"
            };
            entries.push(json!({
                "name": sanitize_provider_text(&run.name, 120),
                "kind": "check_run",
                "status": bucket,
                "conclusion": if conclusion.is_empty() { Value::Null } else { json!(conclusion) },
            }));
        }
    }

    if let Some(cs) = combined_status
        && cs.sha.as_deref().is_none_or(|s| s == head_sha)
    {
        for st in &cs.statuses {
            total += 1;
            let state = st.state.to_ascii_lowercase();
            let bucket = match state.as_str() {
                "success" => {
                    passing += 1;
                    "passing"
                }
                "failure" | "error" => {
                    failing += 1;
                    "failing"
                }
                _ => {
                    pending += 1;
                    "pending"
                }
            };
            entries.push(json!({
                "name": sanitize_provider_text(&st.context, 120),
                "kind": "commit_status",
                "status": bucket,
                "conclusion": state,
            }));
        }
    }

    entries.truncate(30);

    let summary_state = if total == 0 {
        GitHubCheckSummaryState::Missing
    } else if failing > 0 {
        GitHubCheckSummaryState::Failing
    } else if pending > 0 {
        GitHubCheckSummaryState::Pending
    } else if passing == total {
        GitHubCheckSummaryState::Passing
    } else {
        GitHubCheckSummaryState::Unknown
    };

    (
        summary_state,
        total,
        passing,
        failing,
        pending,
        Some(head_sha.to_string()),
        serde_json::to_string(&entries).unwrap_or_else(|_| "[]".to_string()),
    )
}
