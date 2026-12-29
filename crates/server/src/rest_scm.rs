//! Local HTTP REST handlers for GitLab, Bitbucket, and Azure DevOps integrations.
//! Enforces loopback origin/anti-forgery checks, owner-session authority, and team/issue scoping.

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, ScmProviderKind, sha256_hex};
use verk_services::AppServices;
use verk_services::github::UpdateReferenceFlagsInput;
use verk_services::scm::{
    self, LinkScmChangeRequestInput, ManualScmSyncInput, PreviewScmMappingInput,
    ScmConfirmAttemptInput, ScmProviderConfig, ScmStartAttemptInput, UpdateScmTeamPolicyInput,
    UpsertScmMappingInput,
};

use crate::extractors::{ApiResult, authenticate_team, extract_session_cookie, require_session};

fn check_same_origin_browser(headers: &HeaderMap) -> ApiResult<()> {
    if let Some(site) = headers.get("sec-fetch-site").and_then(|v| v.to_str().ok())
        && site.eq_ignore_ascii_case("cross-site")
    {
        return Err(
            DomainError::forbidden("Cross-site requests to SCM endpoints are blocked.").into(),
        );
    }
    Ok(())
}

fn session_fp(headers: &HeaderMap, user_id: &str) -> String {
    match extract_session_cookie(headers) {
        Some(cookie) => sha256_hex(&format!("scm-session:{user_id}:{cookie}")),
        None => sha256_hex(&format!("scm-user:{user_id}")),
    }
}

fn parse_provider(raw: &str) -> ApiResult<ScmProviderKind> {
    raw.parse::<ScmProviderKind>().map_err(Into::into)
}

#[derive(Deserialize)]
pub struct OAuthCallbackQuery {
    pub state: String,
    pub code: Option<String>,
    pub error: Option<String>,
}

/// Local loopback OAuth 2.0 + PKCE callback (`GET /api/integrations/scm/{provider}/callback`).
pub async fn scm_oauth_callback_get(
    State(services): State<AppServices>,
    Path(provider): Path<String>,
    Query(q): Query<OAuthCallbackQuery>,
) -> ApiResult<Response> {
    let kind = parse_provider(&provider)?;
    let message = scm::complete_oauth_callback(
        &services.db,
        kind,
        &q.state,
        q.code.as_deref(),
        q.error.as_deref(),
    )
    .await?;
    Ok(message.into_response())
}

pub async fn scm_status_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let status =
        scm::get_connection_status(&services.db, &auth.principal, &workspace_id, kind, &cfg)
            .await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_attempt_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
    input: Option<Json<ScmStartAttemptInput>>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let fp = session_fp(&headers, &auth.principal.user_id);
    let cfg = ScmProviderConfig::from_env(kind);
    let view = scm::start_attempt(
        &services.db,
        &auth.principal,
        &workspace_id,
        &fp,
        kind,
        input.map(|j| j.0).unwrap_or_default(),
        &cfg,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(view).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_attempt_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider, attempt_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let fp = session_fp(&headers, &auth.principal.user_id);
    let view = scm::poll_attempt(
        &services.db,
        &auth.principal,
        &workspace_id,
        &fp,
        kind,
        &attempt_id,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(view).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_attempt_confirm(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider, attempt_id)): Path<(String, String, String)>,
    Json(input): Json<ScmConfirmAttemptInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let fp = session_fp(&headers, &auth.principal.user_id);
    let cfg = ScmProviderConfig::from_env(kind);
    let status = scm::confirm_attempt(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        &fp,
        kind,
        &attempt_id,
        input,
        &cfg,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_attempt_cancel(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider, attempt_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let fp = session_fp(&headers, &auth.principal.user_id);
    let res = scm::cancel_attempt(
        &services.db,
        &auth.principal,
        &workspace_id,
        &fp,
        kind,
        &attempt_id,
    )
    .await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct ScmRepoSearchQuery {
    pub q: Option<String>,
}

pub async fn scm_repositories_discover_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
    Query(query): Query<ScmRepoSearchQuery>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let repos = scm::discover_repositories(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        kind,
        query.q.as_deref(),
        &cfg,
    )
    .await?;
    Ok(Json(json!({ "repositories": repos })))
}

pub async fn scm_repository_preview_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
    Json(input): Json<PreviewScmMappingInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let preview =
        scm::preview_repository_mapping(&services.db, &auth.principal, &workspace_id, kind, input)
            .await?;
    Ok(Json(preview))
}

pub async fn scm_repository_upsert_put(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
    Json(input): Json<UpsertScmMappingInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let saved = scm::upsert_repository_mapping(
        &services.db,
        &auth.principal,
        &workspace_id,
        kind,
        input,
        false,
    )
    .await?;
    Ok(Json(saved))
}

pub async fn scm_repository_delete(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider, repository_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let res = scm::remove_repository_mapping(
        &services.db,
        &auth.principal,
        &workspace_id,
        kind,
        &repository_id,
    )
    .await?;
    Ok(Json(res))
}

pub async fn scm_sync_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
    input: Option<Json<ManualScmSyncInput>>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let summary = scm::trigger_manual_scm_sync(
        &services.db,
        &services.secrets,
        &auth.principal,
        &workspace_id,
        kind,
        input.map(|j| j.0).unwrap_or_default(),
        &cfg,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(summary).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_pause_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let status =
        scm::pause_connection(&services.db, &auth.principal, &workspace_id, kind, &cfg).await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_resume_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let status =
        scm::resume_connection(&services.db, &auth.principal, &workspace_id, kind, &cfg).await?;
    Ok(Json(
        serde_json::to_value(status).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn scm_disconnect_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((workspace_id, provider)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let auth = require_session(&services, &headers).await?;
    let kind = parse_provider(&provider)?;
    let cfg = ScmProviderConfig::from_env(kind);
    let res = scm::disconnect_connection(&services.db, &auth.principal, &workspace_id, kind, &cfg)
        .await?;
    Ok(Json(res))
}

// --- Team & Issue SCM Development Endpoints ---

pub async fn issue_scm_link_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, provider)): Path<(String, String, String)>,
    Json(input): Json<LinkScmChangeRequestInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let kind = parse_provider(&provider)?;
    let dev =
        scm::link_scm_change_request_manual(&services.db, &actor, &issue_id, kind, input, false)
            .await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_scm_ref_confirm(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = scm::confirm_scm_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_scm_ref_ignore(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = scm::ignore_scm_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_scm_ref_patch(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
    Json(input): Json<UpdateReferenceFlagsInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev =
        scm::update_scm_reference_flags(&services.db, &actor, &issue_id, &reference_id, input)
            .await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn issue_scm_ref_delete(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, issue_id, reference_id)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dev = scm::unlink_scm_reference(&services.db, &actor, &issue_id, &reference_id).await?;
    Ok(Json(
        serde_json::to_value(dev).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn team_scm_policy_get(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, provider)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let kind = parse_provider(&provider)?;
    let policy = scm::get_scm_team_policy(&services.db, &actor, kind).await?;
    Ok(Json(
        serde_json::to_value(policy).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn team_scm_policy_put(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, provider)): Path<(String, String)>,
    Json(input): Json<UpdateScmTeamPolicyInput>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let kind = parse_provider(&provider)?;
    let policy = scm::update_scm_team_policy(&services.db, &actor, kind, input).await?;
    Ok(Json(
        serde_json::to_value(policy).unwrap_or_else(|_| json!({})),
    ))
}

pub async fn team_scm_policy_preview_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team_id, provider)): Path<(String, String)>,
    input: Option<Json<UpdateScmTeamPolicyInput>>,
) -> ApiResult<Json<Value>> {
    check_same_origin_browser(&headers)?;
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let kind = parse_provider(&provider)?;
    let preview =
        scm::preview_scm_team_policy(&services.db, &actor, kind, input.map(|j| j.0)).await?;
    Ok(Json(
        serde_json::to_value(preview).unwrap_or_else(|_| json!({})),
    ))
}
