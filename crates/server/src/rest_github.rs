//! Local HTTP REST handlers for GitHub Desktop integration.
//! Enforces loopback origin/session/anti-forgery checks, workspace owner authority,
//! and team/issue/project visibility scoping. Never returns tokens or device secrets.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, sha256_hex};
use verk_services::AppServices;
use verk_services::github::{
    self, ConfirmAttemptInput, GitHubAppConfig, ImportIssuesInput, LinkPrManualInput,
    ManualSyncInput, PreviewRepositoryMappingInput, UpdateReferenceFlagsInput,
    UpdateTeamPolicyInput, UpsertRepositoryMappingInput,
};

use crate::extractors::{ApiResult, authenticate_team, extract_session_cookie, require_session};

fn check_same_origin_browser(headers: &HeaderMap) -> ApiResult<()> {
    if let Some(site) = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok())
        && site.eq_ignore_ascii_case("cross-site")
    {
        return Err(
            DomainError::forbidden("Cross-site requests to GitHub endpoints are blocked.").into(),
        );
    }
    Ok(())
}

fn session_fingerprint(headers: &HeaderMap, user_id: &str) -> String {
    match extract_session_cookie(headers) {
        Some(cookie) => sha256_hex(&format!("gh-session:{user_id}:{cookie}")),
        None => sha256_hex(&format!("gh-user:{user_id}")),
    }
}

pub async fn github_status_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let status =
        github::get_connection_status(&services.db, &auth.principal, &workspace_id, &cfg).await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_attempt_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let fp = session_fingerprint(&headers, &auth.principal.user_id);
    let cfg = GitHubAppConfig::from_env();
    let view =
        github::start_device_attempt(&services.db, &auth.principal, &workspace_id, &fp, &cfg)
            .await?;
    Ok(Json(
        serde_json::to_value(view).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_attempt_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, attempt_id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let fp = session_fingerprint(&headers, &auth.principal.user_id);
    let cfg = GitHubAppConfig::from_env();
    let view = github::poll_device_attempt(
        &services.db,
        &auth.principal,
        &workspace_id,
        &fp,
        &attempt_id,
        &cfg,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(view).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_attempt_confirm(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, attempt_id)): Path<(String, String)>,
    Json(input): Json<ConfirmAttemptInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let fp = session_fingerprint(&headers, &auth.principal.user_id);
    let cfg = GitHubAppConfig::from_env();
    let status = github::confirm_device_attempt(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        &fp,
        &attempt_id,
        input,
        &cfg,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_attempt_cancel(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, attempt_id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let fp = session_fingerprint(&headers, &auth.principal.user_id);
    let res = github::cancel_device_attempt(
        &services.db,
        &auth.principal,
        &workspace_id,
        &fp,
        &attempt_id,
    )
    .await?;
    Ok(Json(res))
}

pub async fn github_installations_refresh(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let installations = github::refresh_installations(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        &cfg,
    )
    .await?;
    Ok(Json(json!({ "installations": installations })))
}

#[derive(Deserialize)]
pub struct RepoSearchQuery {
    pub q: Option<String>,
}

pub async fn github_installation_repos_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, installation_id)): Path<(String, String)>,
    Query(query): Query<RepoSearchQuery>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let repositories = github::list_installation_repositories(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        &installation_id,
        query.q.as_deref(),
        &cfg,
    )
    .await?;
    Ok(Json(json!({ "repositories": repositories })))
}

pub async fn github_repository_preview(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    Json(input): Json<PreviewRepositoryMappingInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let preview =
        github::preview_repository_mapping(&services.db, &auth.principal, &workspace_id, input)
            .await?;
    Ok(Json(preview))
}

pub async fn github_repository_upsert(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    Json(input): Json<UpsertRepositoryMappingInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let saved = github::upsert_repository_mapping(
        &services.db,
        &auth.principal,
        &workspace_id,
        input,
        false,
    )
    .await?;
    Ok(Json(saved))
}

pub async fn github_repository_delete(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, repository_id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let res = github::remove_repository_mapping(
        &services.db,
        &auth.principal,
        &workspace_id,
        &repository_id,
    )
    .await?;
    Ok(Json(res))
}

pub async fn github_sync_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    input: Option<Json<ManualSyncInput>>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let summary = github::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        input.map(|j| j.0).unwrap_or_default(),
        &cfg,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(summary).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_pause_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let status =
        github::pause_connection(&services.db, &auth.principal, &workspace_id, &cfg).await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_resume_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let status =
        github::resume_connection(&services.db, &auth.principal, &workspace_id, &cfg).await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_disconnect_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let res =
        github::disconnect_connection(&services.db, &auth.principal, &workspace_id, &cfg).await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardQuery {
    pub team_id: Option<String>,
    pub window_days: Option<i64>,
}

pub async fn github_dashboard_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    Query(query): Query<DashboardQuery>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let dashboard = github::get_development_dashboard(
        &services.db,
        &auth.principal,
        &workspace_id,
        query.team_id.as_deref(),
        query.window_days.unwrap_or(30),
    )
    .await?;
    Ok(Json(dashboard))
}

pub async fn github_import_preview_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    Json(input): Json<ImportIssuesInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let preview = github::preview_issue_import(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        input,
        &cfg,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(preview).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn github_import_run_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(workspace_id): Path<String>,
    Json(input): Json<ImportIssuesInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let cfg = GitHubAppConfig::from_env();
    let res = github::run_issue_import(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        input,
        &cfg,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(res).unwrap_or_else(|_| json!({})),
    ))
}

// --- Team & Issue Development Endpoints ---

pub async fn issue_development_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::get_issue_development(&services.db, &actor, &issue_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_development_link_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id)): Path<(String, String)>,
    Json(input): Json<LinkPrManualInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::link_pr_manual(&services.db, &actor, &issue_id, input).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_development_ref_confirm(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::confirm_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_development_ref_ignore(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::ignore_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_development_ref_delete(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::unlink_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_development_ref_patch(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
    Json(input): Json<UpdateReferenceFlagsInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::update_reference_flags(&services.db, &actor, &issue_id, &reference_id, input)
        .await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueOptOutInput {
    pub opted_out: bool,
}

pub async fn issue_development_opt_out_put(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id)): Path<(String, String)>,
    Json(input): Json<IssueOptOutInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = github::set_issue_opt_out(&services.db, &actor, &issue_id, input.opted_out).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

// --- Team GitHub Automation Policy Endpoints ---

pub async fn team_github_policy_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team_id): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let policy = github::get_team_policy(&services.db, &actor).await?;
    Ok(Json(
        serde_json::to_value(policy).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn team_github_policy_put(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team_id): Path<String>,
    Json(input): Json<UpdateTeamPolicyInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let policy = github::update_team_policy(&services.db, &actor, input).await?;
    Ok(Json(
        serde_json::to_value(policy).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn team_github_policy_preview_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team_id): Path<String>,
    input: Option<Json<UpdateTeamPolicyInput>>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let preview = github::preview_team_policy(&services.db, &actor, input.map(|j| j.0)).await?;
    Ok(Json(
        serde_json::to_value(preview).unwrap_or_else(|_| json!({})),
    ))
}
