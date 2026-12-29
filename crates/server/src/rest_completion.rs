use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use verk_domain::{DomainError, Role};
use verk_services::AppServices;
use verk_services::federated_auth::{
    PasskeyHandoffCreateInput, PasskeyLoginFinishInput, PasskeyRegisterFinishInput, SamlAcsInput,
    SsoCallbackInput, begin_passkey_login, begin_passkey_registration, begin_saml_login,
    complete_saml_login, complete_sso_callback, consume_passkey_handoff, create_passkey_handoff,
    delete_passkey, finish_passkey_login, finish_passkey_registration, list_auth_providers,
    list_passkeys, process_saml_acs, start_sso_signin,
};
use verk_services::phase4_completion::{
    apply_triage_rules_to_issue, create_approval_policy, create_project_state, create_space_grant,
    delete_approval_policy, delete_cycle, delete_dashboard, delete_dashboard_widget,
    delete_initiative, delete_insight_report, delete_project_state, delete_release,
    delete_space_grant, delete_triage_rule, export_analytics_report,
    export_knowledge_page_markdown, get_cycle, get_project_detail, get_release,
    handle_slack_command_mapped, handle_slack_interactivity, ingest_email_to_issue,
    ingest_sentry_event_to_issue, list_approval_policies, list_project_states, list_space_grants,
    list_space_pages, reorder_triage_rules, revoke_single_session, run_insight_report,
    scim_create_group, scim_delete_group, scim_get_group, scim_update_group,
    search_knowledge_workspace, set_cycle_archived, unarchive_project, update_cycle,
    update_initiative, update_release, update_triage_rule,
};

use crate::extractors::{
    ApiError, ApiResult, authenticate_request, authenticate_team, build_session_cookie,
};
use crate::rest_inbound::{ScimApiError, scim_json, verify_scim_guard};

async fn authenticate_principal(
    services: &AppServices,
    headers: &HeaderMap,
) -> ApiResult<verk_domain::Principal> {
    Ok(crate::extractors::require_session(services, headers)
        .await?
        .principal)
}

// ---------------------------------------------------------------------------
// Well-Known OAuth & Agent Discovery Metadata
// ---------------------------------------------------------------------------

pub async fn oauth_authorization_server_metadata(
    State(services): State<AppServices>,
) -> Json<Value> {
    let base = &services.config.base_url;
    Json(json!({
        "issuer": base,
        "authorization_endpoint": format!("{base}/oauth/authorize"),
        "token_endpoint": format!("{base}/api/oauth/token"),
        "revocation_endpoint": format!("{base}/api/oauth/revoke"),
        "registration_endpoint": format!("{base}/api/oauth/register"),
        "response_types_supported": ["code"],
        "grant_types_supported": ["authorization_code", "refresh_token"],
        "code_challenge_methods_supported": ["S256"],
        "token_endpoint_auth_methods_supported": ["none", "client_secret_post"],
        "scopes_supported": [
            "read",
            "write",
            "mcp",
            "issues:read",
            "issues:write",
            "knowledge:read",
            "knowledge:write",
            "plans:read",
            "plans:write"
        ],
    }))
}

pub async fn oauth_protected_resource_metadata(State(services): State<AppServices>) -> Json<Value> {
    let base = &services.config.base_url;
    Json(json!({
        "resource": format!("{base}/api/mcp"),
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": ["read", "write", "mcp"],
    }))
}

pub async fn oauth_protected_resource_readonly_metadata(
    State(services): State<AppServices>,
) -> Json<Value> {
    let base = &services.config.base_url;
    Json(json!({
        "resource": format!("{base}/api/mcp/readonly"),
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": ["read", "mcp"],
    }))
}

pub async fn oauth_protected_resource_team_metadata(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
) -> Json<Value> {
    let base = &services.config.base_url;
    Json(json!({
        "resource": format!("{base}/api/mcp/teams/{team_id}"),
        "authorization_servers": [base],
        "bearer_methods_supported": ["header"],
        "scopes_supported": ["read", "write", "mcp"],
    }))
}

pub async fn verk_agent_well_known(State(services): State<AppServices>) -> Json<Value> {
    let base = &services.config.base_url;
    Json(json!({
        "name": "Verk",
        "version": env!("CARGO_PKG_VERSION"),
        "mcpEndpoint": format!("{base}/api/mcp"),
        "mcpReadonlyEndpoint": format!("{base}/api/mcp/readonly"),
        "skillMdEndpoint": format!("{base}/api/mcp/skill.md"),
        "skillZipEndpoint": format!("{base}/api/mcp/skill.zip"),
        "graphqlEndpoint": format!("{base}/api/graphql"),
        "openapiEndpoint": format!("{base}/api/openapi"),
        "llmsTxt": format!("{base}/llms.txt"),
    }))
}

pub async fn mcp_skill_md_get() -> Response {
    (
        [
            (header::CONTENT_TYPE, "text/markdown; charset=utf-8"),
            (header::CONTENT_DISPOSITION, "inline; filename=\"SKILL.md\""),
        ],
        verk_services::skill_bundle::VERK_SKILL_MD,
    )
        .into_response()
}

pub async fn mcp_skill_zip_get() -> ApiResult<Response> {
    let bytes = verk_services::skill_bundle::build_skill_zip()?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"verk-skill.zip\"",
            ),
        ],
        bytes,
    )
        .into_response())
}

// ---------------------------------------------------------------------------
// SAML 2.0, WebAuthn Passkeys, Workspace SSO (GitHub / Google / OIDC), Sessions
// ---------------------------------------------------------------------------

pub async fn saml_login_get(
    State(services): State<AppServices>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let workspace = query.get("workspace").map(String::as_str);
    Ok(Json(
        begin_saml_login(&services.db, &services.config, workspace).await?,
    ))
}

pub async fn saml_acs_post(
    State(services): State<AppServices>,
    Json(body): Json<SamlAcsInput>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("saml:acs", 30, 60_000)?;
    Ok(Json(
        process_saml_acs(&services.db, &services.secrets, body).await?,
    ))
}

pub async fn saml_complete_get(
    State(services): State<AppServices>,
    Query(query): Query<HashMap<String, String>>,
) -> ApiResult<Response> {
    let ticket = query.get("ticket").map(String::as_str).unwrap_or("");
    let res = complete_saml_login(&services.db, ticket).await?;
    let cookie = build_session_cookie(&res.session_token, 30 * 86_400);
    let mut resp = (StatusCode::OK, Json(res)).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, cookie);
    Ok(resp)
}

pub async fn passkey_register_begin(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("passkey:register_begin", 30, 60_000)?;
    let principal = authenticate_principal(&services, &headers).await?;
    Ok(Json(
        begin_passkey_registration(&services.db, &services.config, &principal).await?,
    ))
}

pub async fn passkey_register_finish(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<PasskeyRegisterFinishInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let principal = authenticate_principal(&services, &headers).await?;
    let created =
        finish_passkey_registration(&services.db, &services.config, &principal, body).await?;
    Ok((StatusCode::CREATED, Json(json!({ "passkey": created }))))
}

pub async fn passkey_login_begin(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("passkey:login_begin", 30, 60_000)?;
    let email = body.get("email").and_then(Value::as_str);
    Ok(Json(
        begin_passkey_login(&services.db, &services.config, email).await?,
    ))
}

pub async fn passkey_login_finish(
    State(services): State<AppServices>,
    Json(body): Json<PasskeyLoginFinishInput>,
) -> ApiResult<Response> {
    crate::rate_limit::check_rate_limit("passkey:login_finish", 30, 60_000)?;
    let res = finish_passkey_login(&services.db, &services.config, body).await?;
    let cookie = build_session_cookie(&res.session_token, 30 * 86_400);
    let mut resp = (StatusCode::OK, Json(res)).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, cookie);
    Ok(resp)
}

pub async fn passkey_handoff_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<PasskeyHandoffCreateInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    crate::rate_limit::check_rate_limit("passkey:handoff_create", 30, 60_000)?;
    let principal = authenticate_principal(&services, &headers).await.ok();
    let res =
        create_passkey_handoff(&services.db, &services.config, principal.as_ref(), body).await?;
    Ok((StatusCode::CREATED, Json(res)))
}

pub async fn passkey_handoff_consume(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("passkey:handoff_consume", 30, 60_000)?;
    let token = body["token"].as_str().unwrap_or("");
    Ok(Json(consume_passkey_handoff(&services.db, token).await?))
}

pub async fn passkey_handoff_answer(
    State(s): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("passkey:answer", 30, 60_000)?;
    Ok(Json(
        verk_services::federated_auth::answer_passkey_handoff(
            &s.db,
            body["token"].as_str().unwrap_or_default(),
            &body["credential"],
        )
        .await?,
    ))
}

pub async fn passkey_handoff_pickup(
    State(s): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("passkey:pickup", 600, 60_000)?;
    Ok(Json(
        verk_services::federated_auth::pickup_passkey_handoff(
            &s.db,
            body["token"].as_str().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn account_passkeys_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    let passkeys = list_passkeys(&services.db, &principal).await?;
    Ok(Json(json!({ "passkeys": passkeys })))
}

pub async fn account_passkey_delete(
    State(services): State<AppServices>,
    Path(passkey_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    delete_passkey(&services.db, &principal, &passkey_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn auth_providers_get(State(services): State<AppServices>) -> ApiResult<Json<Value>> {
    Ok(Json(list_auth_providers(&services.db).await?))
}

pub async fn auth_sso_start(
    State(services): State<AppServices>,
    Path(provider): Path<String>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        start_sso_signin(&services.db, &services.config, &services.secrets, &provider).await?,
    ))
}

pub async fn auth_sso_callback(
    State(services): State<AppServices>,
    Path(provider): Path<String>,
    Json(body): Json<SsoCallbackInput>,
) -> ApiResult<Response> {
    crate::rate_limit::check_rate_limit(&format!("sso:callback:{provider}"), 30, 60_000)?;
    let res = complete_sso_callback(&services.db, &services.secrets, &provider, body).await?;
    let cookie = build_session_cookie(&res.session_token, 30 * 86_400);
    let mut resp = (StatusCode::OK, Json(res)).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, cookie);
    Ok(resp)
}

pub async fn account_session_delete(
    State(services): State<AppServices>,
    Path(session_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    revoke_single_session(&services.db, &principal, &session_id).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Triage Rules CRUD, Reorder & Apply
// ---------------------------------------------------------------------------

pub async fn triage_rule_patch(
    State(services): State<AppServices>,
    Path((team_id, rule_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let updated = update_triage_rule(&services.db, &actor, &rule_id, &body).await?;
    Ok(Json(json!({ "rule": updated })))
}

pub async fn triage_rule_delete(
    State(services): State<AppServices>,
    Path((team_id, rule_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_triage_rule(&services.db, &actor, &rule_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn triage_rules_reorder_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let ids: Vec<String> = body["ruleIds"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(ToOwned::to_owned)
                .collect()
        })
        .unwrap_or_default();
    let rules = reorder_triage_rules(&services.db, &actor, &ids).await?;
    Ok(Json(json!({ "rules": rules })))
}

pub async fn triage_rules_apply_post(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        apply_triage_rules_to_issue(&services.db, &actor, &issue_id).await?,
    ))
}

// ---------------------------------------------------------------------------
// Cycles, Projects, Project States, Initiatives, Releases
// ---------------------------------------------------------------------------

pub async fn cycle_get(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "cycle": get_cycle(&services.db, &actor, &cycle_id).await? }),
    ))
}

pub async fn cycle_patch(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "cycle": update_cycle(&services.db, &actor, &cycle_id, &body).await? }),
    ))
}

pub async fn cycle_delete(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_cycle(&services.db, &actor, &cycle_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn cycle_archive_post(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "cycle": set_cycle_archived(&services.db, &actor, &cycle_id, true).await? }),
    ))
}

pub async fn cycle_archive_delete(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "cycle": set_cycle_archived(&services.db, &actor, &cycle_id, false).await? }),
    ))
}

pub async fn project_get(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "project": get_project_detail(&services.db, &actor, &project_id).await? }),
    ))
}

pub async fn project_unarchive_delete(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "project": unarchive_project(&services.db, &actor, &project_id).await? }),
    ))
}

pub async fn project_states_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "states": list_project_states(&services.db, &actor).await? }),
    ))
}

pub async fn project_states_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let state = create_project_state(&services.db, &actor, &body).await?;
    Ok((StatusCode::CREATED, Json(json!({ "state": state }))))
}

pub async fn project_state_delete(
    State(services): State<AppServices>,
    Path((team_id, state_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_project_state(&services.db, &actor, &state_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn initiative_patch(
    State(services): State<AppServices>,
    Path((team_id, initiative_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "initiative": update_initiative(&services.db, &actor, &initiative_id, &body).await? }),
    ))
}

pub async fn initiative_delete(
    State(services): State<AppServices>,
    Path((team_id, initiative_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_initiative(&services.db, &actor, &initiative_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn release_get(
    State(services): State<AppServices>,
    Path((team_id, release_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "release": get_release(&services.db, &actor, &release_id).await? }),
    ))
}

pub async fn release_patch(
    State(services): State<AppServices>,
    Path((team_id, release_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "release": update_release(&services.db, &actor, &release_id, &body).await? }),
    ))
}

pub async fn release_delete(
    State(services): State<AppServices>,
    Path((team_id, release_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_release(&services.db, &actor, &release_id).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Knowledge Grants, Space Pages, Search & Export
// ---------------------------------------------------------------------------

pub async fn knowledge_space_grants_list(
    State(services): State<AppServices>,
    Path((workspace_id, space_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    let grants = list_space_grants(&services.db, &principal, &workspace_id, &space_id).await?;
    Ok(Json(json!({ "grants": grants })))
}

pub async fn knowledge_space_grants_create(
    State(services): State<AppServices>,
    Path((workspace_id, space_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let principal = authenticate_principal(&services, &headers).await?;
    let grant =
        create_space_grant(&services.db, &principal, &workspace_id, &space_id, &body).await?;
    Ok((StatusCode::CREATED, Json(json!({ "grant": grant }))))
}

pub async fn knowledge_space_grants_delete(
    State(services): State<AppServices>,
    Path((workspace_id, space_id)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    let grant_id = query
        .get("grantId")
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError(DomainError::validation(
                "grantId query parameter is required",
            ))
        })?;
    delete_space_grant(&services.db, &principal, &workspace_id, &space_id, grant_id).await?;
    Ok(Json(json!({ "ok": true })))
}

async fn knowledge_access(
    services: &AppServices,
    headers: &HeaderMap,
    workspace_id: &str,
) -> ApiResult<verk_services::phase4_completion::KnowledgeAccess> {
    let auth = authenticate_request(services, headers).await?;
    Ok(verk_services::phase4_completion::KnowledgeAccess::resolve(
        &services.db,
        auth.principal,
        workspace_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?)
}

pub async fn knowledge_space_pages_list(
    State(services): State<AppServices>,
    Path((workspace_id, space_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let access = knowledge_access(&services, &headers, &workspace_id).await?;
    let pages = list_space_pages(&services.db, &access, &space_id).await?;
    Ok(Json(json!({ "pages": pages })))
}

pub async fn knowledge_page_export_get(
    State(services): State<AppServices>,
    Path((workspace_id, page_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let access = knowledge_access(&services, &headers, &workspace_id).await?;
    let (title, md) = export_knowledge_page_markdown(&services.db, &access, &page_id).await?;
    let safe_name: String = title
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    Ok((
        [
            (
                header::CONTENT_TYPE,
                "text/markdown; charset=utf-8".to_string(),
            ),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename=\"{safe_name}.md\""),
            ),
        ],
        md,
    )
        .into_response())
}

pub async fn knowledge_workspace_search_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let access = knowledge_access(&services, &headers, &workspace_id).await?;
    let q = query.get("q").map(String::as_str).unwrap_or("");
    let results = search_knowledge_workspace(&services.db, &access, q).await?;
    Ok(Json(json!({ "results": results })))
}

// ---------------------------------------------------------------------------
// Reports, Dashboards, Analytics Export & Approval Policies
// ---------------------------------------------------------------------------

pub async fn insight_report_run_post(
    State(services): State<AppServices>,
    Path((team_id, report_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        run_insight_report(&services.db, &actor, &report_id).await?,
    ))
}

pub async fn insight_report_delete(
    State(services): State<AppServices>,
    Path((team_id, report_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_insight_report(&services.db, &actor, &report_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn dashboard_delete(
    State(services): State<AppServices>,
    Path((team_id, dashboard_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_dashboard(&services.db, &actor, &dashboard_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn dashboard_widget_delete(
    State(services): State<AppServices>,
    Path((team_id, dashboard_id, widget_id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_dashboard_widget(&services.db, &actor, &dashboard_id, &widget_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn analytics_export_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let days = query
        .get("days")
        .and_then(|d| d.parse::<i64>().ok())
        .unwrap_or(30);
    Ok(Json(
        export_analytics_report(&services.db, &actor, days).await?,
    ))
}

pub async fn approval_policies_list(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    let policies = list_approval_policies(&services.db, &principal, &workspace_id).await?;
    Ok(Json(json!({ "policies": policies })))
}

pub async fn approval_policies_create(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let principal = authenticate_principal(&services, &headers).await?;
    let policy = create_approval_policy(&services.db, &principal, &workspace_id, &body).await?;
    Ok((StatusCode::CREATED, Json(json!({ "policy": policy }))))
}

pub async fn approval_policies_delete(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let principal = authenticate_principal(&services, &headers).await?;
    let policy_id = query
        .get("policyId")
        .map(String::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            ApiError(DomainError::validation(
                "policyId query parameter is required",
            ))
        })?;
    delete_approval_policy(&services.db, &principal, &workspace_id, policy_id).await?;
    Ok(Json(json!({ "ok": true })))
}

// ---------------------------------------------------------------------------
// Inbound Email, Sentry, Slack Commands/Interactivity, SCIM Groups CRUD
// ---------------------------------------------------------------------------

pub async fn email_intake_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<(StatusCode, Json<Value>)> {
    // Only the loopback peer can connect. Forwarded IP headers are untrusted.
    crate::rate_limit::check_rate_limit("email-intake:127.0.0.1", 60, 60_000)?;
    let sig = headers
        .get("x-verk-signature")
        .or_else(|| headers.get(header::AUTHORIZATION))
        .and_then(|v| v.to_str().ok());
    let result =
        ingest_email_to_issue(&services.db, &services.secrets, &team_id, &raw_body, sig).await?;
    let status = if result["filtered"] == true
        || result["suppressed"] == true
        || result["deduplicated"] == true
    {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json(result)))
}

pub async fn sentry_intake_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<(StatusCode, Json<Value>)> {
    crate::rate_limit::check_rate_limit(&format!("sentry-intake:{team_id}"), 60, 60_000)?;
    let sig = headers
        .get("sentry-hook-signature")
        .or_else(|| headers.get("x-verk-signature"))
        .and_then(|v| v.to_str().ok());
    let result = ingest_sentry_event_to_issue(
        &services.db,
        &services.secrets,
        &team_id,
        &raw_body,
        sig,
        headers
            .get("sentry-hook-resource")
            .map(|h| h.to_str().unwrap_or("")),
    )
    .await?;
    let status = if result["filtered"] == true
        || result["suppressed"] == true
        || result["deduplicated"] == true
    {
        StatusCode::OK
    } else {
        StatusCode::CREATED
    };
    Ok((status, Json(result)))
}

fn slack_payload(services: &AppServices, headers: &HeaderMap, raw_body: &str) -> ApiResult<Value> {
    use verk_services::webhooks_inbound::{parse_slack_payload, verify_slack_request};
    let field = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    verify_slack_request(
        raw_body,
        field("x-slack-request-timestamp"),
        field("x-slack-signature"),
        services
            .config
            .inbound_security
            .slack_signing_secret
            .as_deref(),
    )?;
    Ok(parse_slack_payload(raw_body)?)
}

pub async fn slack_command_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let body = slack_payload(&services, &headers, &raw_body)?;
    Ok(Json(
        handle_slack_command_mapped(&services.db, &body).await?,
    ))
}

pub async fn slack_interactivity_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let body = slack_payload(&services, &headers, &raw_body)?;
    Ok(Json(handle_slack_interactivity(&services.db, &body).await?))
}

pub async fn scim_groups_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::CREATED,
        scim_create_group(&services.db, workspace_id, &body).await?,
    ))
}

pub async fn scim_group_get(
    State(services): State<AppServices>,
    Path(group_id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::OK,
        scim_get_group(&services.db, workspace_id, &group_id).await?,
    ))
}

pub async fn scim_group_update(
    State(services): State<AppServices>,
    Path(group_id): Path<String>,
    headers: HeaderMap,
    method: axum::http::Method,
    Json(body): Json<Value>,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::OK,
        scim_update_group(
            &services.db,
            workspace_id,
            &group_id,
            &body,
            method == axum::http::Method::PUT,
        )
        .await?,
    ))
}

pub async fn scim_group_delete(
    State(services): State<AppServices>,
    Path(group_id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    scim_delete_group(&services.db, workspace_id, &group_id).await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(header::CONTENT_TYPE, "application/scim+json")],
    )
        .into_response())
}
