//! Multi-provider SCM repository discovery, mapping, and PostgreSQL SKIP LOCKED
//! fenced sync worker for GitLab, Bitbucket, and Azure DevOps.

use std::collections::HashMap;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GITHUB_MAX_NAME_LEN, GITHUB_MAX_REF_LEN, Principal, ScmProviderKind,
    new_id, now_ms, sanitize_provider_text, validate_scm_web_url,
};

use crate::secrets::SecretStore;

use super::auth::{acquire_scm_access_token, mark_scm_reconnect_required};
use super::client::{ScmApiError, ScmClient, ScmEndpoints};
use super::linking::{ScmLinkCandidate, reconcile_scm_issue_references_tx};
use super::policy::evaluate_and_apply_scm_policies;
use super::{ScmProviderConfig, require_owner, sanitize_err, storage_err};

const SYNC_LEASE_MS: i64 = 120_000;
const ACTIVE_POLL_MS: i64 = 2 * 60 * 1000;
const IDLE_POLL_MS: i64 = 15 * 60 * 1000;
const MAX_ENRICH_PER_TURN: usize = 15;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewScmMappingInput {
    pub external_repo_id: String,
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
pub struct UpsertScmMappingInput {
    pub external_repo_id: String,
    pub owner_namespace: String,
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
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManualScmSyncInput {
    #[serde(default)]
    pub repository_id: Option<String>,
    #[serde(default)]
    pub backfill_days: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmSyncRunSummary {
    pub claimed: usize,
    pub repositories_synced: usize,
    pub change_requests_upserted: usize,
    pub policy_transitions_applied: usize,
    pub errors: Vec<String>,
}

async fn run_with_auth_retry<T, F, Fut>(
    db: &Database,
    secrets: &SecretStore,
    connection_id: &str,
    config: &ScmProviderConfig,
    worker_id: &str,
    mut op: F,
) -> Result<T, ScmApiError>
where
    F: FnMut(String) -> Fut,
    Fut: std::future::Future<Output = Result<T, ScmApiError>>,
{
    let (token, generation) =
        acquire_scm_access_token(db, secrets, connection_id, config, worker_id, false, None)
            .await
            .map_err(|e| ScmApiError::Protocol(e.to_string()))?;

    match op(token).await {
        Ok(v) => Ok(v),
        Err(ScmApiError::Unauthorized) => {
            let (refreshed, _) = acquire_scm_access_token(
                db,
                secrets,
                connection_id,
                config,
                worker_id,
                true,
                Some(generation),
            )
            .await
            .map_err(|_| ScmApiError::Unauthorized)?;
            match op(refreshed).await {
                Ok(v) => Ok(v),
                Err(ScmApiError::Unauthorized) => {
                    let _ = mark_scm_reconnect_required(
                        db,
                        connection_id,
                        "SCM_UNAUTHORIZED",
                        "Provider access was revoked or expired. Reconnect in Settings.",
                    )
                    .await;
                    Err(ScmApiError::Unauthorized)
                }
                Err(other) => Err(other),
            }
        }
        Err(other) => Err(other),
    }
}

/// Discovers and searches accessible repositories from the connected SCM provider.
pub async fn discover_repositories(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    search: Option<&str>,
    config: &ScmProviderConfig,
) -> DomainResult<Vec<Value>> {
    require_owner(db, principal, workspace_id).await?;
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        r#"SELECT "id", "instanceUrl", "organizationName"
           FROM "ScmConnection"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "state" = 'connected'"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let (conn_id, instance_url, org_name) = row.ok_or_else(|| {
        DomainError::validation(format!(
            "Connect {} before discovering repositories.",
            provider.display_name()
        ))
    })?;

    let endpoints = if config.endpoints.allow_loopback_http {
        config.endpoints.clone()
    } else {
        ScmEndpoints::production(provider, &instance_url, config.tenant_id.as_deref())
    };
    let client = ScmClient::new(provider, endpoints)?;
    let worker_id = format!("scm-disc-{}", new_id());
    let repos = run_with_auth_retry(db, secrets, &conn_id, config, &worker_id, |token| {
        let c = client.clone();
        let org = org_name.clone();
        async move { c.list_repositories(&token, org.as_deref()).await }
    })
    .await
    .map_err(|e| DomainError::Unavailable(sanitize_err(&e.message())))?;

    let mapped: HashMap<String, (String, String, Option<String>)> =
        sqlx::query_as::<_, (String, String, String, Option<String>)>(
            r#"SELECT "externalRepoId", "id", "teamId", "projectId"
               FROM "ScmRepository" WHERE "workspaceId" = $1 AND "provider" = $2"#,
        )
        .bind(workspace_id)
        .bind(provider.as_str())
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?
        .into_iter()
        .map(|(ext, id, tid, pid)| (ext, (id, tid, pid)))
        .collect();

    let needle = search
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());

    Ok(repos
        .into_iter()
        .filter(|r| {
            needle
                .as_deref()
                .is_none_or(|q| r.full_name.to_ascii_lowercase().contains(q))
        })
        .map(|r| {
            let m = mapped.get(&r.external_repo_id);
            json!({
                "externalRepoId": r.external_repo_id,
                "ownerNamespace": r.owner_namespace,
                "name": r.name,
                "fullName": r.full_name,
                "private": r.private,
                "defaultBranch": r.default_branch,
                "htmlUrl": r.html_url,
                "mapped": m.is_some(),
                "mappedRepositoryId": m.map(|x| x.0.as_str()),
                "mappedTeamId": m.map(|x| x.1.as_str()),
                "mappedProjectId": m.and_then(|x| x.2.as_deref()),
            })
        })
        .collect())
}

pub async fn preview_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    input: PreviewScmMappingInput,
) -> DomainResult<Value> {
    require_owner(db, principal, workspace_id).await?;
    let team: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "id", "name", "key" FROM "Team" WHERE "id" = $1 AND "workspaceId" = $2"#,
    )
    .bind(&input.team_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let (team_id, team_name, team_key) =
        team.ok_or_else(|| DomainError::not_found("Team not found in this workspace"))?;

    let project_name = if let Some(pid) = input.project_id.as_deref().filter(|s| !s.is_empty()) {
        let name: Option<String> =
            sqlx::query_scalar(r#"SELECT "name" FROM "Project" WHERE "id" = $1 AND "teamId" = $2"#)
                .bind(pid)
                .bind(&team_id)
                .fetch_optional(db.reader())
                .await
                .map_err(storage_err)?;
        Some(name.ok_or_else(|| DomainError::validation("Project does not belong to team"))?)
    } else {
        None
    };

    let existing: Option<(String, Option<String>)> = sqlx::query_as(
        r#"SELECT "teamId", "projectId" FROM "ScmRepository"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "externalRepoId" = $3"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .bind(&input.external_repo_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let scope_changed = existing.as_ref().is_some_and(|(old_t, old_p)| {
        old_t != &team_id || old_p.as_deref() != input.project_id.as_deref()
    });

    let days = input.backfill_days.unwrap_or(30).clamp(1, 365);
    Ok(json!({
        "provider": provider.as_str(),
        "externalRepoId": input.external_repo_id,
        "fullName": sanitize_provider_text(&input.full_name, GITHUB_MAX_NAME_LEN),
        "private": input.private,
        "defaultBranch": sanitize_provider_text(&input.default_branch, GITHUB_MAX_REF_LEN),
        "teamId": team_id,
        "teamName": team_name,
        "teamKey": team_key,
        "projectId": input.project_id,
        "projectName": project_name,
        "initialSyncRange": format!("All open {}s plus closed ones updated in the last {days} days", provider.change_request_label()),
        "statusAutomationEnabled": false,
        "willReplaceScope": scope_changed,
        "plaintextDisclosure": "Selected titles, branch names, review states, and check summaries are stored in your PostgreSQL database. Anyone with direct database access can read stored plaintext metadata.",
    }))
}

pub async fn upsert_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    input: UpsertScmMappingInput,
    allow_loopback_http: bool,
) -> DomainResult<Value> {
    require_owner(db, principal, workspace_id).await?;
    let conn: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "id", "instanceUrl" FROM "ScmConnection"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "state" <> 'disconnected'"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    let (connection_id, instance_url) = conn.ok_or_else(|| {
        DomainError::not_found(format!("{} connection not found", provider.display_name()))
    })?;

    let team_ok: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE "id" = $1 AND "workspaceId" = $2)"#,
    )
    .bind(&input.team_id)
    .bind(workspace_id)
    .fetch_one(db.reader())
    .await
    .map_err(storage_err)?;
    if !team_ok {
        return Err(DomainError::validation("Selected team not in workspace."));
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

    let html_url = validate_scm_web_url(
        provider,
        &input.html_url,
        &instance_url,
        allow_loopback_http,
    )?;
    let owner_ns = sanitize_provider_text(&input.owner_namespace, GITHUB_MAX_NAME_LEN);
    let name = sanitize_provider_text(&input.name, GITHUB_MAX_NAME_LEN);
    let full_name = sanitize_provider_text(&input.full_name, GITHUB_MAX_NAME_LEN);
    let default_branch = sanitize_provider_text(&input.default_branch, GITHUB_MAX_REF_LEN);
    let backfill_days = input.backfill_days.unwrap_or(30).clamp(1, 365);
    let enabled = input.enabled.unwrap_or(true);
    let muted = input.muted.unwrap_or(false);
    let now = now_ms();

    let mut tx = db.begin_write().await?;
    let existing: Option<(String, String, Option<String>, i64)> = sqlx::query_as(
        r#"SELECT "id", "teamId", "projectId", "mappingGeneration"
           FROM "ScmRepository"
           WHERE "workspaceId" = $1 AND "provider" = $2 AND "externalRepoId" = $3
           FOR UPDATE"#,
    )
    .bind(workspace_id)
    .bind(provider.as_str())
    .bind(&input.external_repo_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;

    let repo_id = if let Some((existing_id, old_team, old_proj, old_gen)) = existing {
        let scope_changed = old_team != input.team_id || old_proj != project_id;
        let next_gen = if scope_changed { old_gen + 1 } else { old_gen };
        if scope_changed {
            sqlx::query(r#"DELETE FROM "ScmIssueReference" WHERE "repositoryId" = $1"#)
                .bind(&existing_id)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
            sqlx::query(r#"DELETE FROM "ScmChangeRequest" WHERE "repositoryId" = $1"#)
                .bind(&existing_id)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
            sqlx::query(
                r#"UPDATE "ScmSyncState"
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
        sqlx::query(
            r#"
            UPDATE "ScmRepository"
            SET "ownerNamespace" = $1, "name" = $2, "fullName" = $3,
                "privateRepo" = $4, "defaultBranch" = $5, "htmlUrl" = $6,
                "teamId" = $7, "projectId" = $8, "enabled" = $9,
                "pausedReason" = $10, "mappingGeneration" = $11,
                "baselineCompletedAt" = CASE WHEN $12 THEN NULL ELSE "baselineCompletedAt" END,
                "backfillDays" = $13, "muted" = $14, "updatedAt" = $15
            WHERE "id" = $16
            "#,
        )
        .bind(&owner_ns)
        .bind(&name)
        .bind(&full_name)
        .bind(if input.private { 1i64 } else { 0i64 })
        .bind(&default_branch)
        .bind(&html_url)
        .bind(&input.team_id)
        .bind(&project_id)
        .bind(if enabled { 1i64 } else { 0i64 })
        .bind(if enabled { None } else { Some("user_paused") })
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
            INSERT INTO "ScmRepository"
                ("id", "workspaceId", "connectionId", "provider", "externalRepoId",
                 "ownerNamespace", "name", "fullName", "privateRepo", "defaultBranch",
                 "htmlUrl", "teamId", "projectId", "enabled", "pausedReason",
                 "mappingGeneration", "backfillDays", "muted", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 1, $16, $17, $18, $18)
            "#,
        )
        .bind(&id)
        .bind(workspace_id)
        .bind(&connection_id)
        .bind(provider.as_str())
        .bind(&input.external_repo_id)
        .bind(&owner_ns)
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

        sqlx::query(
            r#"
            INSERT INTO "ScmSyncState"
                ("id", "workspaceId", "connectionId", "repositoryId", "provider", "resource",
                 "nextRunAt", "leaseGeneration", "consecutiveFailures", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, 'change_requests',
                    (extract(epoch FROM clock_timestamp()) * 1000)::bigint, 1, 0, $6, $6)
            "#,
        )
        .bind(new_id())
        .bind(workspace_id)
        .bind(&connection_id)
        .bind(&id)
        .bind(provider.as_str())
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
        id
    };

    tx.commit().await?;
    Ok(json!({
        "id": repo_id,
        "provider": provider.as_str(),
        "externalRepoId": input.external_repo_id,
        "fullName": full_name,
        "teamId": input.team_id,
        "projectId": project_id,
        "enabled": enabled,
        "backfillDays": backfill_days,
        "muted": muted,
    }))
}

pub async fn remove_repository_mapping(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    repository_id: &str,
) -> DomainResult<Value> {
    require_owner(db, principal, workspace_id).await?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"DELETE FROM "ScmIssueReference" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"DELETE FROM "ScmChangeRequest" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(r#"DELETE FROM "ScmSyncState" WHERE "repositoryId" = $1 AND "workspaceId" = $2"#)
        .bind(repository_id)
        .bind(workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    let del = sqlx::query(
        r#"DELETE FROM "ScmRepository" WHERE "id" = $1 AND "workspaceId" = $2 AND "provider" = $3"#,
    )
    .bind(repository_id)
    .bind(workspace_id)
    .bind(provider.as_str())
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if del.rows_affected() == 0 {
        return Err(DomainError::not_found("Mapped repository not found"));
    }
    tx.commit().await?;
    Ok(json!({ "ok": true, "removedRepositoryId": repository_id }))
}

pub async fn trigger_manual_scm_sync(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    provider: ScmProviderKind,
    input: ManualScmSyncInput,
    config: &ScmProviderConfig,
    webhook_allow_private: bool,
) -> DomainResult<ScmSyncRunSummary> {
    require_owner(db, principal, workspace_id).await?;
    let mut tx = db.begin_write().await?;
    if let Some(repo_id) = input.repository_id.as_deref() {
        if let Some(days) = input.backfill_days {
            sqlx::query(
                r#"UPDATE "ScmRepository" SET "backfillDays" = $1, "baselineCompletedAt" = NULL, "updatedAt" = $2
                   WHERE "id" = $3 AND "workspaceId" = $4 AND "provider" = $5"#,
            )
            .bind(days.clamp(1, 365))
            .bind(now_ms())
            .bind(repo_id)
            .bind(workspace_id)
            .bind(provider.as_str())
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
        }
        sqlx::query(
            r#"UPDATE "ScmSyncState"
               SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                   "etag" = NULL,
                   "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
               WHERE "workspaceId" = $1 AND "provider" = $2 AND "repositoryId" = $3
                 AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)"#,
        )
        .bind(workspace_id)
        .bind(provider.as_str())
        .bind(repo_id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    } else {
        sqlx::query(
            r#"UPDATE "ScmSyncState"
               SET "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                   "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
               WHERE "workspaceId" = $1 AND "provider" = $2
                 AND ("leaseExpiresAt" IS NULL OR "leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)"#,
        )
        .bind(workspace_id)
        .bind(provider.as_str())
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }
    tx.commit().await?;

    claim_and_run_due_scm_sync(
        db,
        secrets,
        Some(provider),
        Some(config),
        &format!("scm-manual-{}", new_id()),
        10,
        webhook_allow_private,
    )
    .await
}

#[derive(Debug, sqlx::FromRow)]
struct ClaimedScmWork {
    sync_id: String,
    workspace_id: String,
    connection_id: String,
    owner_user_id: String,
    provider: String,
    instance_url: String,
    repository_id: String,
    external_repo_id: String,
    full_name: String,
    team_id: String,
    project_id: Option<String>,
    mapping_generation: i64,
    baseline_completed_at: Option<i64>,
    backfill_days: i64,
    etag: Option<String>,
    last_provider_updated_at: Option<i64>,
    lease_generation: i64,
    consecutive_failures: i64,
}

/// Claims due SCM repository sync work across devices using PostgreSQL `SKIP LOCKED`,
/// `clock_timestamp()` leases, and `leaseGeneration` + `mappingGeneration` fencing.
pub async fn claim_and_run_due_scm_sync(
    db: &Database,
    secrets: &SecretStore,
    only_provider: Option<ScmProviderKind>,
    override_config: Option<&ScmProviderConfig>,
    worker_id: &str,
    limit: usize,
    webhook_allow_private: bool,
) -> DomainResult<ScmSyncRunSummary> {
    let mut summary = ScmSyncRunSummary {
        claimed: 0,
        repositories_synced: 0,
        change_requests_upserted: 0,
        policy_transitions_applied: 0,
        errors: Vec::new(),
    };

    for _ in 0..limit.max(1) {
        let Some(work) = claim_next_due_scm(db, only_provider, worker_id).await? else {
            break;
        };
        summary.claimed += 1;
        let provider: ScmProviderKind = work.provider.parse()?;
        let owned_cfg;
        let cfg = match override_config {
            Some(c) if c.provider == provider => c,
            _ => {
                owned_cfg = ScmProviderConfig::from_env(provider);
                &owned_cfg
            }
        };

        match execute_claimed_scm_sync(
            db,
            secrets,
            provider,
            cfg,
            worker_id,
            &work,
            webhook_allow_private,
        )
        .await
        {
            Ok((upserted, applied)) => {
                summary.repositories_synced += 1;
                summary.change_requests_upserted += upserted;
                summary.policy_transitions_applied += applied;
            }
            Err(err) => {
                summary.errors.push(sanitize_err(&err.to_string()));
            }
        }
    }

    Ok(summary)
}

async fn claim_next_due_scm(
    db: &Database,
    only_provider: Option<ScmProviderKind>,
    worker_id: &str,
) -> DomainResult<Option<ClaimedScmWork>> {
    let mut tx = db.begin_write().await?;
    let row: Option<ClaimedScmWork> = sqlx::query_as(
        r#"
        WITH candidate AS (
            SELECT s."id"
            FROM "ScmSyncState" s
            JOIN "ScmConnection" c ON c."id" = s."connectionId"
            JOIN "ScmRepository" r ON r."id" = s."repositoryId"
            WHERE c."state" = 'connected'
              AND r."enabled" = 1
              AND s."resource" = 'change_requests'
              AND ($3::text IS NULL OR s."provider" = $3)
              AND s."nextRunAt" <= (extract(epoch FROM clock_timestamp()) * 1000)::bigint
              AND (s."leaseExpiresAt" IS NULL
                   OR s."leaseExpiresAt" < (extract(epoch FROM clock_timestamp()) * 1000)::bigint)
            ORDER BY s."nextRunAt" ASC
            LIMIT 1
            FOR UPDATE OF s SKIP LOCKED
        ),
        claimed AS (
            UPDATE "ScmSyncState" s
            SET "leaseOwner" = $1,
                "leaseExpiresAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2,
                "leaseGeneration" = s."leaseGeneration" + 1,
                "lastAttemptAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
                "updatedAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint
            FROM candidate
            WHERE s."id" = candidate."id"
            RETURNING s."id", s."workspaceId", s."connectionId", s."repositoryId", s."provider",
                      s."etag", s."lastProviderUpdatedAt", s."leaseGeneration", s."consecutiveFailures"
        )
        SELECT cl."id" AS sync_id,
               cl."workspaceId" AS workspace_id,
               cl."connectionId" AS connection_id,
               c."ownerUserId" AS owner_user_id,
               cl."provider" AS provider,
               c."instanceUrl" AS instance_url,
               r."id" AS repository_id,
               r."externalRepoId" AS external_repo_id,
               r."fullName" AS full_name,
               r."teamId" AS team_id,
               r."projectId" AS project_id,
               r."mappingGeneration" AS mapping_generation,
               r."baselineCompletedAt" AS baseline_completed_at,
               r."backfillDays" AS backfill_days,
               cl."etag" AS etag,
               cl."lastProviderUpdatedAt" AS last_provider_updated_at,
               cl."leaseGeneration" AS lease_generation,
               cl."consecutiveFailures" AS consecutive_failures
        FROM claimed cl
        JOIN "ScmConnection" c ON c."id" = cl."connectionId"
        JOIN "ScmRepository" r ON r."id" = cl."repositoryId"
        "#,
    )
    .bind(worker_id)
    .bind(SYNC_LEASE_MS)
    .bind(only_provider.map(|p| p.as_str()))
    .fetch_optional(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    Ok(row)
}

async fn execute_claimed_scm_sync(
    db: &Database,
    secrets: &SecretStore,
    provider: ScmProviderKind,
    config: &ScmProviderConfig,
    worker_id: &str,
    work: &ClaimedScmWork,
    webhook_allow_private: bool,
) -> DomainResult<(usize, usize)> {
    let endpoints = if config.endpoints.allow_loopback_http {
        config.endpoints.clone()
    } else {
        ScmEndpoints::production(provider, &work.instance_url, config.tenant_id.as_deref())
    };
    let client = ScmClient::new(provider, endpoints)?;
    let sync_start_ms = now_ms();
    let is_baseline = work.baseline_completed_at.is_none();

    let cutoff_ms = if is_baseline {
        sync_start_ms - work.backfill_days.clamp(1, 365) * 86_400_000
    } else {
        work.last_provider_updated_at
            .map(|ts| ts.saturating_sub(5 * 60 * 1000))
            .unwrap_or_else(|| sync_start_ms - 30 * 86_400_000)
    };

    // 1. Fetch normalized change requests strictly OUTSIDE write transactions!
    let page_res = run_with_auth_retry(
        db,
        secrets,
        &work.connection_id,
        config,
        worker_id,
        |token| {
            let c = client.clone();
            let ext_id = work.external_repo_id.clone();
            let full = work.full_name.clone();
            let etag = work.etag.clone();
            async move {
                c.list_change_requests(&token, &ext_id, &full, etag.as_deref())
                    .await
            }
        },
    )
    .await;

    let page = match page_res {
        Ok(p) => p,
        Err(ScmApiError::RateLimited {
            retry_after_secs,
            reset_at_ms,
            message,
        }) => {
            defer_scm_error(
                db,
                work,
                "SCM_RATE_LIMITED",
                &message,
                Some(retry_after_secs as i64 * 1000),
                Some(0),
                reset_at_ms,
            )
            .await?;
            return Ok((0, 0));
        }
        Err(ScmApiError::PermissionDenied(msg)) | Err(ScmApiError::NotFound(msg)) => {
            pause_repo_for_denial(db, work, "permission_denied", &msg).await?;
            return Ok((0, 0));
        }
        Err(err) => {
            defer_scm_error(db, work, err.code(), &err.message(), None, None, None).await?;
            return Err(DomainError::Unavailable(err.message()));
        }
    };

    let filtered: Vec<_> = page
        .items
        .into_iter()
        .filter(|cr| {
            cr.state == verk_domain::GitHubPullRequestState::Open
                || cr.provider_updated_at >= cutoff_ms
        })
        .collect();

    // 2. Enrich active open change requests with reviews/checks OUTSIDE write transactions!
    let mut enriched_reviews = HashMap::new();
    let mut enriched_checks = HashMap::new();
    if let Ok((tok, _)) = acquire_scm_access_token(
        db,
        secrets,
        &work.connection_id,
        config,
        worker_id,
        false,
        None,
    )
    .await
    {
        for cr in filtered
            .iter()
            .filter(|c| c.state == verk_domain::GitHubPullRequestState::Open)
            .take(MAX_ENRICH_PER_TURN)
        {
            let (rev, chk) = client
                .enrich_change_request(&tok, &work.external_repo_id, &work.full_name, cr)
                .await;
            if let Some(r) = rev {
                enriched_reviews.insert(cr.number, r);
            }
            if let Some(c) = chk {
                enriched_checks.insert(cr.number, c);
            }
        }
    }

    // 3. Fenced short write transaction
    let now = now_ms();
    let mut max_updated = work.last_provider_updated_at.unwrap_or(0);
    let mut upserted_ids = Vec::new();
    let mut has_open = false;

    let mut tx = db.begin_write().await?;
    let fence_ok: bool = sqlx::query_scalar(
        r#"
        SELECT EXISTS(
            SELECT 1
            FROM "ScmSyncState" s
            JOIN "ScmConnection" c ON c."id" = s."connectionId"
            JOIN "ScmRepository" r ON r."id" = s."repositoryId"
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

    sqlx::query(
        r#"UPDATE "ScmRepository"
           SET "baselineCompletedAt" = COALESCE("baselineCompletedAt", $1),
               "baselineCutoffAt" = COALESCE("baselineCutoffAt", $2),
               "updatedAt" = $1
           WHERE "id" = $3"#,
    )
    .bind(now)
    .bind(cutoff_ms)
    .bind(&work.repository_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    for cr in &filtered {
        if cr.provider_updated_at > max_updated {
            max_updated = cr.provider_updated_at;
        }
        if cr.state == verk_domain::GitHubPullRequestState::Open {
            has_open = true;
        }
        let html_url = validate_scm_web_url(
            provider,
            &cr.html_url,
            &work.instance_url,
            config.endpoints.allow_loopback_http,
        )
        .unwrap_or_else(|_| cr.html_url.clone());

        let rev = enriched_reviews
            .get(&cr.number)
            .or(cr.inline_reviews.as_ref());
        let chk = enriched_checks
            .get(&cr.number)
            .or(cr.inline_checks.as_ref());

        let existing: Option<(String, String)> = sqlx::query_as(
            r#"SELECT "id", "headSha" FROM "ScmChangeRequest"
               WHERE "repositoryId" = $1 AND "number" = $2"#,
        )
        .bind(&work.repository_id)
        .bind(cr.number)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        let rev_state = rev.map_or("none", |r| r.state.as_str());
        let rev_approved = rev.map_or(0, |r| r.approved_count);
        let rev_changes = rev.map_or(0, |r| r.changes_requested_count);
        let rev_sha = rev.and_then(|r| r.head_sha.as_deref());
        let rev_json = rev.map_or("[]", |r| r.reviews_json.as_str());

        let chk_state = chk.map_or("missing", |c| c.state.as_str());
        let chk_total = chk.map_or(0, |c| c.total);
        let chk_pass = chk.map_or(0, |c| c.passing);
        let chk_fail = chk.map_or(0, |c| c.failing);
        let chk_pend = chk.map_or(0, |c| c.pending);
        let chk_sha = chk.and_then(|c| c.head_sha.as_deref());
        let chk_json = chk.map_or("[]", |c| c.checks_json.as_str());

        let cr_id = if let Some((existing_id, prev_sha)) = existing {
            let head_changed = prev_sha != cr.head_sha;
            sqlx::query(
                r#"
                UPDATE "ScmChangeRequest"
                SET "externalCrId" = $1, "title" = $2, "htmlUrl" = $3, "state" = $4,
                    "draft" = $5, "headRef" = $6, "headSha" = $7, "isFork" = $8,
                    "baseRef" = $9, "baseSha" = $10, "authorLogin" = $11, "authorType" = $12,
                    "merged" = $13, "mergedAt" = $14, "closedAt" = $15, "providerUpdatedAt" = $16,
                    "reviewSummaryState" = CASE WHEN $17::text IS NOT NULL THEN $18 WHEN $19 THEN 'pending' ELSE "reviewSummaryState" END,
                    "reviewApprovedCount" = CASE WHEN $17::text IS NOT NULL THEN $20 WHEN $19 THEN 0 ELSE "reviewApprovedCount" END,
                    "reviewChangesRequestedCount" = CASE WHEN $17::text IS NOT NULL THEN $21 WHEN $19 THEN 0 ELSE "reviewChangesRequestedCount" END,
                    "reviewHeadSha" = CASE WHEN $17::text IS NOT NULL THEN $17 WHEN $19 THEN NULL ELSE "reviewHeadSha" END,
                    "reviewsSummaryJson" = CASE WHEN $17::text IS NOT NULL THEN $22 WHEN $19 THEN '[]' ELSE "reviewsSummaryJson" END,
                    "checkSummaryState" = CASE WHEN $23::text IS NOT NULL THEN $24 WHEN $19 THEN 'pending' ELSE "checkSummaryState" END,
                    "checkTotalCount" = CASE WHEN $23::text IS NOT NULL THEN $25 WHEN $19 THEN 0 ELSE "checkTotalCount" END,
                    "checkPassingCount" = CASE WHEN $23::text IS NOT NULL THEN $26 WHEN $19 THEN 0 ELSE "checkPassingCount" END,
                    "checkFailingCount" = CASE WHEN $23::text IS NOT NULL THEN $27 WHEN $19 THEN 0 ELSE "checkFailingCount" END,
                    "checkPendingCount" = CASE WHEN $23::text IS NOT NULL THEN $28 WHEN $19 THEN 0 ELSE "checkPendingCount" END,
                    "checkHeadSha" = CASE WHEN $23::text IS NOT NULL THEN $23 WHEN $19 THEN NULL ELSE "checkHeadSha" END,
                    "checksSummaryJson" = CASE WHEN $23::text IS NOT NULL THEN $29 WHEN $19 THEN '[]' ELSE "checksSummaryJson" END,
                    "hiddenByRevocation" = 0, "lastSyncedAt" = $30, "updatedAt" = $30
                WHERE "id" = $31
                "#,
            )
            .bind(&cr.external_cr_id)
            .bind(&cr.title)
            .bind(&html_url)
            .bind(cr.state.as_str())
            .bind(if cr.draft { 1i64 } else { 0i64 })
            .bind(&cr.head_ref)
            .bind(&cr.head_sha)
            .bind(if cr.is_fork { 1i64 } else { 0i64 })
            .bind(&cr.base_ref)
            .bind(&cr.base_sha)
            .bind(&cr.author_login)
            .bind(&cr.author_type)
            .bind(if cr.merged { 1i64 } else { 0i64 })
            .bind(cr.merged_at)
            .bind(cr.closed_at)
            .bind(cr.provider_updated_at)
            .bind(rev_sha)
            .bind(rev_state)
            .bind(head_changed)
            .bind(rev_approved)
            .bind(rev_changes)
            .bind(rev_json)
            .bind(chk_sha)
            .bind(chk_state)
            .bind(chk_total)
            .bind(chk_pass)
            .bind(chk_fail)
            .bind(chk_pend)
            .bind(chk_json)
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
                INSERT INTO "ScmChangeRequest"
                    ("id", "workspaceId", "repositoryId", "teamId", "provider",
                     "externalCrId", "number", "title", "htmlUrl", "state", "draft",
                     "headRef", "headSha", "isFork", "baseRef", "baseSha",
                     "authorLogin", "authorType", "merged", "mergedAt", "closedAt",
                     "providerUpdatedAt",
                     "reviewSummaryState", "reviewApprovedCount", "reviewChangesRequestedCount",
                     "reviewHeadSha", "reviewsSummaryJson",
                     "checkSummaryState", "checkTotalCount", "checkPassingCount",
                     "checkFailingCount", "checkPendingCount", "checkHeadSha", "checksSummaryJson",
                     "hiddenByRevocation", "lastSyncedAt", "createdAt", "updatedAt")
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                        $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27,
                        $28, $29, $30, $31, $32, $33, $34, 0, $35, $35, $35)
                "#,
            )
            .bind(&id)
            .bind(&work.workspace_id)
            .bind(&work.repository_id)
            .bind(&work.team_id)
            .bind(provider.as_str())
            .bind(&cr.external_cr_id)
            .bind(cr.number)
            .bind(&cr.title)
            .bind(&html_url)
            .bind(cr.state.as_str())
            .bind(if cr.draft { 1i64 } else { 0i64 })
            .bind(&cr.head_ref)
            .bind(&cr.head_sha)
            .bind(if cr.is_fork { 1i64 } else { 0i64 })
            .bind(&cr.base_ref)
            .bind(&cr.base_sha)
            .bind(&cr.author_login)
            .bind(&cr.author_type)
            .bind(if cr.merged { 1i64 } else { 0i64 })
            .bind(cr.merged_at)
            .bind(cr.closed_at)
            .bind(cr.provider_updated_at)
            .bind(rev_state)
            .bind(rev_approved)
            .bind(rev_changes)
            .bind(rev_sha)
            .bind(rev_json)
            .bind(chk_state)
            .bind(chk_total)
            .bind(chk_pass)
            .bind(chk_fail)
            .bind(chk_pend)
            .bind(chk_sha)
            .bind(chk_json)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(storage_err)?;
            id
        };

        let _ = reconcile_scm_issue_references_tx(
            &mut tx,
            &ScmLinkCandidate {
                workspace_id: work.workspace_id.clone(),
                team_id: work.team_id.clone(),
                project_id: work.project_id.clone(),
                provider,
                repository_id: work.repository_id.clone(),
                external_repo_id: work.external_repo_id.clone(),
                change_request_id: cr_id.clone(),
                number: cr.number,
                title: cr.title.clone(),
                head_ref: cr.head_ref.clone(),
                body: cr.body.clone(),
                is_fork: cr.is_fork,
            },
        )
        .await?;

        upserted_ids.push(cr_id);
    }

    let delay = if has_open || !page.not_modified {
        ACTIVE_POLL_MS
    } else {
        IDLE_POLL_MS
    };
    sqlx::query(
        r#"
        UPDATE "ScmSyncState"
        SET "etag" = $1,
            "lastProviderUpdatedAt" = GREATEST(COALESCE("lastProviderUpdatedAt", 0), $2),
            "lastSuccessAt" = $3,
            "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $4,
            "leaseOwner" = NULL,
            "leaseExpiresAt" = NULL,
            "consecutiveFailures" = 0,
            "rateLimitRemaining" = COALESCE($5, "rateLimitRemaining"),
            "lastErrorCode" = NULL,
            "lastErrorMessage" = NULL,
            "updatedAt" = $3
        WHERE "id" = $6 AND "leaseGeneration" = $7
        "#,
    )
    .bind(page.etag.or_else(|| work.etag.clone()))
    .bind(max_updated)
    .bind(now)
    .bind(delay)
    .bind(page.rate_limit_remaining)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;

    // Evaluate opt-in automation ONLY after baseline completes!
    let mut applied = 0usize;
    if !is_baseline {
        for cr_id in &upserted_ids {
            applied += evaluate_and_apply_scm_policies(
                db,
                &work.workspace_id,
                &work.team_id,
                provider,
                cr_id,
                &work.owner_user_id,
                webhook_allow_private,
            )
            .await?;
        }
    }

    Ok((upserted_ids.len(), applied))
}

async fn pause_repo_for_denial(
    db: &Database,
    work: &ClaimedScmWork,
    reason: &str,
    message: &str,
) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "ScmRepository" SET "enabled" = 0, "pausedReason" = $1, "updatedAt" = $2 WHERE "id" = $3"#,
    )
    .bind(reason)
    .bind(now)
    .bind(&work.repository_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"UPDATE "ScmChangeRequest" SET "hiddenByRevocation" = 1, "updatedAt" = $1 WHERE "repositoryId" = $2"#,
    )
    .bind(now)
    .bind(&work.repository_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    sqlx::query(
        r#"UPDATE "ScmSyncState"
           SET "leaseOwner" = NULL, "leaseExpiresAt" = NULL,
               "lastErrorCode" = $1, "lastErrorMessage" = $2, "updatedAt" = $3
           WHERE "id" = $4 AND "leaseGeneration" = $5"#,
    )
    .bind(reason)
    .bind(sanitize_err(message))
    .bind(now)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}

async fn defer_scm_error(
    db: &Database,
    work: &ClaimedScmWork,
    code: &str,
    message: &str,
    explicit_delay: Option<i64>,
    rate_rem: Option<i64>,
    rate_reset: Option<i64>,
) -> DomainResult<()> {
    let now = now_ms();
    let failures = work.consecutive_failures + 1;
    let backoff = explicit_delay.unwrap_or_else(|| {
        (30_000i64)
            .saturating_mul(1i64 << failures.min(6))
            .min(30 * 60 * 1000)
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "ScmSyncState"
           SET "leaseOwner" = NULL, "leaseExpiresAt" = NULL,
               "consecutiveFailures" = $1,
               "nextRunAt" = (extract(epoch FROM clock_timestamp()) * 1000)::bigint + $2,
               "rateLimitRemaining" = COALESCE($3, "rateLimitRemaining"),
               "rateLimitResetAt" = COALESCE($4, "rateLimitResetAt"),
               "lastErrorCode" = $5, "lastErrorMessage" = $6, "updatedAt" = $7
           WHERE "id" = $8 AND "leaseGeneration" = $9"#,
    )
    .bind(failures)
    .bind(backoff)
    .bind(rate_rem)
    .bind(rate_reset)
    .bind(code)
    .bind(sanitize_err(message))
    .bind(now)
    .bind(&work.sync_id)
    .bind(work.lease_generation)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await
}
