use axum::Json;
use axum::extract::{Multipart, Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, new_id, now_ms, parse_iso_to_ms};
use verk_services::AppServices;
use verk_services::agents::{
    AcceptancePolicy, ClaimOptions, ClaimProof, Submission, acceptance_policy, claim_checked,
    context_state, create_context_snapshot, create_service_account, get_context_snapshot,
    heartbeat_claim, list_claims, list_results, list_service_accounts, release_claim,
    review_checked, revoke_service_account, save_acceptance_policy, submit_claim_result,
    update_service_account,
};
use verk_services::auth::{
    change_password, create_api_key, list_api_keys, list_user_sessions, login_with_password,
    logout_session, register_user, revoke_all_user_sessions, revoke_api_key,
};
use verk_services::customers_inbox::{
    archive_customer, create_customer, create_customer_request, list_customers, list_inbox,
    mark_notification, rotate_ask_link, share_customer_request_progress,
};
use verk_services::events::list_recent_events;
use verk_services::import_export::{
    CsvColumnMapping, create_import_run, import_csv_issues_with_mapping, list_import_runs,
};
use verk_services::integrations::{create_webhook, delete_webhook, list_webhooks, scim_list_users};
use verk_services::issues::{
    CreateIssueInput, ListIssuesFilter, UpdateIssueInput, add_comment, add_relation,
    archive_issue_checked, create_attachment_record, create_issue, create_label, delete_issue,
    get_issue, list_attachments, list_comments, list_drafts, list_issue_activity, list_issues,
    list_labels, list_relations, reorder_issue, save_draft_checked, toggle_comment_reaction,
    update_issue,
};
use verk_services::jobs::{list_jobs, run_due_jobs};
use verk_services::knowledge::{
    create_document, create_share_link, create_space, list_documents, list_share_links,
    list_spaces, resolve_document_actor, resolve_workspace_knowledge_actor, revoke_share_link,
    update_document,
};
use verk_services::oauth_and_privacy::export_account_data;
use verk_services::operations::{build_team_diagnostics_bundle, team_diagnostics};
use verk_services::planning::{
    archive_project, create_cycle, create_initiative, create_project, create_project_phase,
    create_release, get_cycle_history, list_cycles, list_initiatives, list_project_phases,
    list_projects, list_releases,
};
use verk_services::reporting::{
    ReportWindow, export_issues_csv, get_flow_report_for_window, get_team_analytics_for_window,
    list_audit_logs,
};
use verk_services::teams::{
    CreateTeamInput, create_team, get_preferences, get_team, invite_team_member, list_my_teams,
    list_my_workspaces, list_team_invites, list_team_members, remove_team_member,
    resend_team_invite, save_member_preferences, set_guest_projects, update_member_role,
    update_team,
};
use verk_services::views_search::{
    create_view, delete_view, list_favorites, list_views, reorder_favorites, search_team,
    set_favorite_folder, toggle_favorite,
};
use verk_services::workflow::{
    create_automation, create_workflow_status, delete_automation, delete_workflow_status,
    list_automations, list_workflow_statuses, update_automation,
};

use crate::extractors::{
    ApiError, ApiResult, authenticate_request, authenticate_team, build_session_cookie,
    extract_session_cookie, parse_if_match,
};

// --- Health, Discovery, OpenAPI ---

pub async fn health(State(services): State<AppServices>) -> ApiResult<Json<Value>> {
    let started = now_ms();
    let integrity = services.db.verify_integrity().await?;
    Ok(Json(json!({
        "ok": integrity.ok,
        "runtime": "verk-desktop-rust",
        "version": env!("CARGO_PKG_VERSION"),
        "dbLatencyMs": (now_ms() - started).max(0),
        "tables": integrity.table_count,
    })))
}

pub async fn openapi_spec(State(services): State<AppServices>) -> Json<Value> {
    Json(crate::openapi::build_openapi_document(
        &services.config.base_url,
    ))
}

pub async fn mcp_server_card(State(services): State<AppServices>) -> Json<Value> {
    Json(json!({
        "name": "verk",
        "version": env!("CARGO_PKG_VERSION"),
        "protocolVersion": "2025-06-18",
        "transport": "streamable-http",
        "endpoint": format!("{}/api/mcp", services.config.base_url),
        "readonlyEndpoint": format!("{}/api/mcp/readonly", services.config.base_url),
        "auth": { "type": "bearer", "prefix": "verk_" },
        "toolsets": crate::mcp::toolset_counts(),
        "capabilities": {
            "tools": ["list", "call"],
            "resources": ["list", "read", "templates/list"],
            "prompts": ["list", "get"]
        }
    }))
}

pub async fn llms_txt() -> impl IntoResponse {
    let counts = crate::mcp::toolset_counts();
    let body = format!(
        "# Verk Desktop\nLocal-first issue tracker and knowledge workspace.\nMCP endpoint: /api/mcp (Streamable HTTP, protocol 2025-06-18).\nRead-only endpoint: /api/mcp/readonly.\nCurrent tools: full {}, core {}, linear {}, readonly {}.\nToolsets use ?tools=core, ?tools=linear, or ?tools=readonly; unknown toolsets are rejected.\nDiscovery: /.well-known/mcp/server-card.json.\n",
        counts["full"], counts["core"], counts["linear"], counts["readonly"]
    );
    ([(header::CONTENT_TYPE, "text/plain; charset=utf-8")], body)
}

// --- Auth & Account ---

#[derive(Deserialize)]
pub struct RegisterBody {
    pub name: String,
    pub email: String,
    pub password: String,
}

pub async fn auth_register(
    State(services): State<AppServices>,
    Json(body): Json<RegisterBody>,
) -> ApiResult<Response> {
    let res = register_user(&services.db, &body.name, &body.email, &body.password).await?;
    let cookie = build_session_cookie(&res.session_token, 30 * 86_400);
    let mut resp = (StatusCode::CREATED, Json(res)).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, cookie);
    Ok(resp)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginBody {
    pub email: String,
    pub password: String,
    pub totp_code: Option<String>,
}

pub async fn auth_login(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<LoginBody>,
) -> ApiResult<Response> {
    crate::rate_limit::check_rate_limit(
        &format!("login:{}", body.email.trim().to_lowercase()),
        30,
        60_000,
    )?;
    let ua = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok());
    let res = login_with_password(
        &services.db,
        &body.email,
        &body.password,
        body.totp_code.as_deref(),
        ua,
    )
    .await?;
    let cookie = build_session_cookie(&res.session_token, 30 * 86_400);
    let mut resp = (StatusCode::OK, Json(res)).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, cookie);
    Ok(resp)
}

pub async fn auth_logout(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    if let Some(tok) = extract_session_cookie(&headers) {
        let _ = logout_session(&services.db, &tok).await;
    }
    let clear = build_session_cookie("", 0);
    let mut resp = Json(json!({ "ok": true })).into_response();
    resp.headers_mut().insert(header::SET_COOKIE, clear);
    Ok(resp)
}

pub(crate) async fn credential_teams(
    services: &AppServices,
    auth: &crate::extractors::ResolvedAuth,
) -> ApiResult<Vec<verk_services::teams::TeamSummary>> {
    let mut teams = list_my_teams(&services.db, &auth.principal.user_id).await?;
    if auth.principal.via != verk_domain::AuthVia::Session {
        teams.retain(|team| Some(&team.id) == auth.scoped_team_id.as_ref());
        for team in &mut teams {
            let actor = verk_services::auth::resolve_team_actor(
                &services.db,
                auth.principal.clone(),
                &team.id,
                Role::Guest,
                auth.key_role_cap,
            )
            .await?;
            team.role = actor.role.as_str().to_string();
        }
    }
    Ok(teams)
}

pub async fn auth_me(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let teams = credential_teams(&services, &auth).await?;
    let workspaces = if auth.principal.via == verk_domain::AuthVia::Session {
        list_my_workspaces(&services.db, &auth.principal.user_id).await?
    } else {
        Vec::new()
    };
    Ok(Json(json!({
        "user": {
            "id": auth.principal.user_id,
            "email": auth.principal.email,
            "name": auth.principal.name,
        },
        "teams": teams,
        "workspaces": workspaces,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangePasswordBody {
    pub current_password: String,
    pub new_password: String,
}

pub async fn auth_change_password(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<ChangePasswordBody>,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    change_password(
        &services.db,
        &auth.principal.user_id,
        &body.current_password,
        &body.new_password,
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn account_sessions(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let sessions = list_user_sessions(&services.db, &auth.principal.user_id).await?;
    let token = crate::extractors::extract_session_cookie(&headers).unwrap_or_default();
    let current: Option<String> =
        sqlx::query_scalar(r#"SELECT id FROM "Session" WHERE "sessionToken"=$1"#)
            .bind(verk_domain::sha256_hex(&token))
            .fetch_optional(services.db.reader())
            .await
            .map_err(|_| {
                verk_domain::DomainError::Unavailable("Unable to read sessions.".into())
            })?;
    Ok(Json(
        json!({ "sessions": sessions, "currentSessionId":current }),
    ))
}

pub async fn account_revoke_all_sessions(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    revoke_all_user_sessions(&services.db, &auth.principal.user_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn account_export(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let data = export_account_data(&services.db, &auth.principal.user_id).await?;
    Ok(Json(data))
}

// --- Workspaces & Teams ---

pub async fn workspaces_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let workspaces = list_my_workspaces(&services.db, &auth.principal.user_id).await?;
    Ok(Json(json!({ "workspaces": workspaces })))
}

pub async fn teams_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let teams = credential_teams(&services, &auth).await?;
    Ok(Json(json!({ "teams": teams })))
}

pub async fn teams_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(input): Json<CreateTeamInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let team = create_team(&services.db, &auth.principal, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "team": team }))))
}

pub async fn team_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(get_team(&services.db, &actor).await?))
}

pub async fn team_patch(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(patch): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(update_team(&services.db, &actor, patch).await?))
}

pub async fn team_members_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "members": list_team_members(&services.db, &actor).await? }),
    ))
}

pub async fn team_invites_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let email = body["email"].as_str().unwrap_or("");
    let role: Role = body["role"].as_str().unwrap_or("MEMBER").parse()?;
    let invite = invite_team_member(&services.db, &actor, email, role).await?;
    Ok((StatusCode::CREATED, Json(invite)))
}

pub async fn team_invites_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(json!({
        "invites": list_team_invites(&services.db, &actor).await?
    })))
}

pub async fn team_invite_resend(
    State(services): State<AppServices>,
    Path((team_id, invite_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        resend_team_invite(&services.db, &actor, &invite_id).await?,
    ))
}

pub async fn team_member_patch(
    State(services): State<AppServices>,
    Path((team_id, membership_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    if body.get("guestProjectIds").is_some()
        && body
            .get("role")
            .and_then(Value::as_str)
            .is_some_and(|role| !role.eq_ignore_ascii_case("GUEST"))
    {
        return Err(DomainError::validation(
            "guestProjectIds may only be set when the resulting role is GUEST",
        )
        .into());
    }
    if let Some(role_str) = body.get("role").and_then(|v| v.as_str()) {
        let role: Role = role_str.parse()?;
        update_member_role(&services.db, &actor, &membership_id, role).await?;
    }
    if let Some(pids) = body.get("guestProjectIds").and_then(|v| v.as_array()) {
        let ids: Vec<String> = pids
            .iter()
            .map(|v| {
                v.as_str()
                    .map(ToOwned::to_owned)
                    .ok_or_else(|| DomainError::validation("guestProjectIds must contain strings"))
            })
            .collect::<Result<_, _>>()?;
        set_guest_projects(&services.db, &actor, &membership_id, ids).await?;
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn team_member_delete(
    State(services): State<AppServices>,
    Path((team_id, membership_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    remove_team_member(&services.db, &actor, &membership_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn team_preferences_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        get_preferences(&services.db, &actor.workspace_id, &actor.principal.user_id).await?,
    ))
}

pub async fn team_preferences_put(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(values): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        save_member_preferences(
            &services.db,
            &actor.workspace_id,
            &actor.principal.user_id,
            values,
        )
        .await?,
    ))
}

// --- Issues, Comments, Labels, Relations, Attachments, Drafts ---

pub async fn today(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        verk_services::today::overview(&services.db, &actor).await?,
    ))
}

pub async fn issues_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(filter): Query<ListIssuesFilter>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let issues = list_issues(&services.db, &actor, filter).await?;
    Ok(Json(json!({ "issues": issues })))
}

pub async fn issues_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<CreateIssueInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let created = create_issue(
        &services.db,
        &actor,
        input,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "issue": created }))))
}

pub async fn issue_get(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let issue = get_issue(&services.db, &actor, &issue_id).await?;
    let etag = format!("\"{}\"", issue.revision);
    let mut resp = Json(json!({ "issue": issue })).into_response();
    if let Ok(v) = HeaderValue::from_str(&etag) {
        resp.headers_mut().insert(header::ETAG, v);
    }
    Ok(resp)
}

/// PATCH `/api/teams/{teamId}/issues/{issueId}`:
/// Enforces the Verk wire-shape invariant: `{ status, order }` (≤2 business keys) routes to
/// `reorder_issue` (re-pairing `workflowStatusId`); any other payload routes to `update_issue`.
pub async fn issue_patch(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(raw): Json<Value>,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let if_match_rev = parse_if_match(&headers);

    let is_reorder = raw.as_object().is_some_and(|map| {
        let business_keys: Vec<&String> = map
            .keys()
            .filter(|k| !matches!(k.as_str(), "revision" | "clientMutationId"))
            .collect();
        !business_keys.is_empty()
            && business_keys.len() <= 2
            && business_keys
                .iter()
                .all(|k| matches!(k.as_str(), "status" | "order"))
            && map.contains_key("status")
            && map.contains_key("order")
    });

    let updated = if is_reorder {
        let status = raw["status"].as_str().unwrap_or("TODO");
        let order = raw["order"].as_f64().unwrap_or(0.0);
        let rev = if_match_rev.or_else(|| raw.get("revision").and_then(|v| v.as_i64()));
        reorder_issue(
            &services.db,
            &actor,
            &issue_id,
            status,
            order,
            rev,
            services.config.webhook_allow_private,
        )
        .await?
    } else {
        let mut input: UpdateIssueInput = serde_json::from_value(raw)
            .map_err(|e| ApiError(DomainError::validation(format!("Invalid payload: {e}"))))?;
        input.revision = if_match_rev.or(input.revision);
        update_issue(
            &services.db,
            &actor,
            &issue_id,
            input,
            services.config.webhook_allow_private,
        )
        .await?
    };

    let etag = format!("\"{}\"", updated.revision);
    let mut resp = Json(json!({ "issue": updated })).into_response();
    if let Ok(v) = HeaderValue::from_str(&etag) {
        resp.headers_mut().insert(header::ETAG, v);
    }
    Ok(resp)
}

pub async fn issue_delete(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_issue(
        &services.db,
        &actor,
        &issue_id,
        false,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn issue_archive(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let updated = archive_issue_checked(
        &services.db,
        &actor,
        &issue_id,
        true,
        parse_if_match(&headers),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(json!({ "issue": updated })))
}

pub async fn issue_restore(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let updated = archive_issue_checked(
        &services.db,
        &actor,
        &issue_id,
        false,
        parse_if_match(&headers),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(json!({ "issue": updated })))
}

pub async fn issue_comments_list(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "comments": list_comments(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn issue_comments_create(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let text = body["body"].as_str().unwrap_or("");
    let parent_id = body.get("parentId").and_then(|v| v.as_str());
    let comment = add_comment(
        &services.db,
        &actor,
        &issue_id,
        text,
        parent_id,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "comment": comment }))))
}

pub async fn comment_reaction_toggle(
    State(services): State<AppServices>,
    Path((team_id, comment_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let emoji = body["emoji"].as_str().unwrap_or("👍");
    Ok(Json(
        toggle_comment_reaction(&services.db, &actor, &comment_id, emoji).await?,
    ))
}

pub async fn issue_relations_list(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "relations": list_relations(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn issue_relations_create(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let target = body["toIssueId"]
        .as_str()
        .or_else(|| body["relatedIssueId"].as_str())
        .unwrap_or("");
    let rel_type = body["type"].as_str().unwrap_or("RELATED");
    let created = add_relation(&services.db, &actor, &issue_id, target, rel_type).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn issue_attachments_list(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "attachments": list_attachments(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn issue_activity_list(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "activity": list_issue_activity(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn labels_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "labels": list_labels(&services.db, &actor).await? }),
    ))
}

pub async fn labels_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let label = create_label(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("color").and_then(|v| v.as_str()),
        body.get("group").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "label": label }))))
}

pub async fn drafts_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "drafts": list_drafts(&services.db, &actor).await? }),
    ))
}

pub async fn drafts_save(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let draft = save_draft_checked(
        &services.db,
        &actor,
        body.get("id").and_then(|v| v.as_str()),
        body["title"].as_str().unwrap_or(""),
        body.get("fields").cloned().unwrap_or_else(|| json!({})),
        parse_if_match(&headers).or_else(|| body["revision"].as_i64()),
    )
    .await?;
    Ok(Json(json!({ "draft": draft })))
}

// --- Workflow, Triage, Automations ---

pub async fn workflow_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "statuses": list_workflow_statuses(&services.db, &actor).await? }),
    ))
}

pub async fn workflow_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let st = create_workflow_status(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body["type"].as_str().unwrap_or("unstarted"),
        body.get("color").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "status": st }))))
}

pub async fn workflow_delete(
    State(services): State<AppServices>,
    Path((team_id, status_id)): Path<(String, String)>,
    Query(query): Query<WorkflowDeleteQuery>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_workflow_status(&services.db, &actor, &status_id, query.move_to.as_deref()).await?;
    Ok(Json(json!({ "ok": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowDeleteQuery {
    pub move_to: Option<String>,
}

pub async fn triage_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "issues": verk_services::workflow::triage_page(&services.db,&actor,query.get("snoozed").is_some_and(|s|s=="true")).await? }),
    ))
}

pub async fn triage_decide(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let decision = body["decision"].as_str().unwrap_or("accept");
    let snooze = body.get("snoozeUntilMs").and_then(|v| v.as_i64());
    Ok(Json(
        verk_services::triage::decide(
            &services.db,
            &actor,
            &issue_id,
            decision,
            snooze,
            parse_if_match(&headers).or_else(|| body["revision"].as_i64()),
        )
        .await?,
    ))
}

pub async fn automations_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "automations": list_automations(&services.db, &actor).await? }),
    ))
}

pub async fn automations_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let auto = create_automation(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Rule"),
        body["trigger"].as_str().unwrap_or("issue_created"),
        body.get("conditions").cloned(),
        body.get("actions").cloned().unwrap_or_else(|| json!([])),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "automation": auto }))))
}

pub async fn automations_patch(
    State(services): State<AppServices>,
    Path((team_id, automation_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let conditions = body
        .get("conditions")
        .map(|value| (!value.is_null()).then(|| value.clone()));
    let automation = update_automation(
        &services.db,
        &actor,
        &automation_id,
        body.get("name").and_then(Value::as_str),
        body.get("trigger").and_then(Value::as_str),
        conditions,
        body.get("actions").cloned(),
        body.get("enabled").and_then(Value::as_bool),
    )
    .await?;
    Ok(Json(json!({ "automation": automation })))
}

pub async fn automations_delete(
    State(services): State<AppServices>,
    Path((team_id, automation_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_automation(&services.db, &actor, &automation_id).await?;
    Ok(Json(json!({ "ok": true })))
}

// --- Views, Favorites, Search ---

pub async fn views_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "views": list_views(&services.db, &actor).await? }),
    ))
}

pub async fn views_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let view = create_view(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("filter").cloned().unwrap_or_else(|| json!({})),
        body.get("layout").and_then(|v| v.as_str()),
        body.get("pinned").and_then(|v| v.as_bool()).unwrap_or(true),
        body.get("shared").and_then(|v| v.as_bool()).unwrap_or(true),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "view": view }))))
}

pub async fn views_delete(
    State(services): State<AppServices>,
    Path((team_id, view_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_view(&services.db, &actor, &view_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn favorites_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "favorites": list_favorites(&services.db, &actor).await? }),
    ))
}

pub async fn favorites_toggle(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    if let Some(ids) = body.get("orderedIds").and_then(Value::as_array) {
        let ids: Vec<String> = ids
            .iter()
            .map(|value| {
                value
                    .as_str()
                    .map(ToOwned::to_owned)
                    .ok_or_else(|| DomainError::validation("orderedIds must contain strings"))
            })
            .collect::<Result<_, _>>()?;
        reorder_favorites(&services.db, &actor, &ids).await?;
        return Ok(Json(json!({ "ok": true })));
    }
    if let Some(favorite_id) = body.get("favoriteId").and_then(Value::as_str)
        && body.get("folder").is_some()
    {
        let folder = body.get("folder").and_then(Value::as_str);
        set_favorite_folder(&services.db, &actor, favorite_id, folder).await?;
        return Ok(Json(json!({ "ok": true })));
    }
    let kind = body["kind"].as_str().unwrap_or("issue");
    let target = body["targetId"].as_str().unwrap_or("");
    Ok(Json(
        toggle_favorite(
            &services.db,
            &actor,
            kind,
            target,
            body.get("folder").and_then(Value::as_str),
        )
        .await?,
    ))
}

#[derive(Deserialize)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub limit: Option<i64>,
}

pub async fn search_handler(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(q): Query<SearchQuery>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let results = search_team(
        &services.db,
        &actor,
        q.q.as_deref().unwrap_or(""),
        q.limit.unwrap_or(50),
    )
    .await?;
    Ok(Json(json!({ "results": results })))
}

// --- Planning (Cycles, Projects, Phases, Initiatives, Releases) ---

pub async fn cycles_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "cycles": list_cycles(&services.db, &actor).await? }),
    ))
}

pub async fn cycles_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let c = create_cycle(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Cycle"),
        body["startDate"].as_str().unwrap_or(""),
        body["endDate"].as_str().unwrap_or(""),
        body.get("isActive")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "cycle": c }))))
}

pub async fn cycle_history_get(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "events": get_cycle_history(&services.db, &actor, &cycle_id).await? }),
    ))
}

pub async fn projects_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "projects": list_projects(&services.db, &actor).await? }),
    ))
}

pub async fn projects_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let p = create_project(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("summary").and_then(|v| v.as_str()),
        body.get("status").and_then(|v| v.as_str()),
        body.get("startDate").and_then(|v| v.as_str()),
        body.get("targetDate").and_then(|v| v.as_str()),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "project": p }))))
}

pub async fn project_archive_post(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    archive_project(&services.db, &actor, &project_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn project_phases_list(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "phases": list_project_phases(&services.db, &actor, &project_id).await? }),
    ))
}

pub async fn project_phases_create(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let phase = create_project_phase(
        &services.db,
        &actor,
        &project_id,
        body["name"].as_str().unwrap_or("Phase"),
        body.get("goal").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "phase": phase }))))
}

pub async fn initiatives_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "initiatives": list_initiatives(&services.db, &actor).await? }),
    ))
}

pub async fn initiatives_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let init = create_initiative(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("targetDate").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "initiative": init }))))
}

pub async fn releases_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "releases": list_releases(&services.db, &actor).await? }),
    ))
}

pub async fn releases_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let rel = create_release(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("version").and_then(|v| v.as_str()),
        body.get("targetDate").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "release": rel }))))
}

// --- Knowledge & Documents ---

pub async fn documents_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "documents": list_documents(&services.db, &actor).await? }),
    ))
}

pub async fn documents_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let doc = create_document(
        &services.db,
        &actor,
        body["title"].as_str().unwrap_or(""),
        body["body"].as_str().unwrap_or(""),
        body.get("projectId").and_then(|v| v.as_str()),
        body.get("spaceId").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "document": doc }))))
}

pub async fn document_update(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let rev = parse_if_match(&headers).or_else(|| body.get("revision").and_then(|v| v.as_i64()));
    let doc = update_document(
        &services.db,
        &actor,
        &doc_id,
        body.get("title").and_then(|v| v.as_str()),
        body.get("body").and_then(|v| v.as_str()),
        rev,
        body.get("baseBody").and_then(|v| v.as_str()),
    )
    .await?;
    Ok(Json(json!({ "document": doc })))
}

pub async fn knowledge_spaces_list(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let actor = resolve_workspace_knowledge_actor(
        &services.db,
        auth.principal,
        &workspace_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?;
    Ok(Json(
        json!({ "spaces": list_spaces(&services.db, &actor).await? }),
    ))
}

pub async fn knowledge_spaces_create(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = authenticate_request(&services, &headers).await?;
    let actor = resolve_workspace_knowledge_actor(
        &services.db,
        auth.principal,
        &workspace_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?;
    let space = create_space(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("description").and_then(|v| v.as_str()),
        body.get("visibility").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "space": space }))))
}

pub async fn knowledge_share_link_create(
    State(services): State<AppServices>,
    Path((workspace_id, page_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = authenticate_request(&services, &headers).await?;
    let actor = resolve_document_actor(
        &services.db,
        auth.principal,
        &workspace_id,
        &page_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?;
    let expires_at = match body.get("expiresAt") {
        Some(Value::String(value)) => Some(parse_iso_to_ms(value).ok_or_else(|| {
            DomainError::validation("expiresAt must be a valid ISO-8601 timestamp")
        })?),
        Some(Value::Null) | None => body
            .get("expiresInDays")
            .and_then(|value| value.as_i64())
            .map(|days| now_ms() + days * 86_400_000),
        Some(_) => {
            return Err(
                DomainError::validation("expiresAt must be a valid ISO-8601 timestamp").into(),
            );
        }
    };
    let link = create_share_link(
        &services.db,
        &actor,
        &page_id,
        body.get("scope").and_then(|v| v.as_str()).unwrap_or("VIEW"),
        expires_at,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(link)))
}

pub async fn knowledge_share_links_list(
    State(services): State<AppServices>,
    Path((workspace_id, page_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let actor = resolve_document_actor(
        &services.db,
        auth.principal,
        &workspace_id,
        &page_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?;
    Ok(Json(json!({
        "shareLinks": list_share_links(&services.db, &actor, &page_id).await?
    })))
}

pub async fn knowledge_share_link_revoke(
    State(services): State<AppServices>,
    Path((workspace_id, page_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<StatusCode> {
    let auth = authenticate_request(&services, &headers).await?;
    let actor = resolve_document_actor(
        &services.db,
        auth.principal,
        &workspace_id,
        &page_id,
        auth.scoped_team_id.as_deref(),
        auth.key_role_cap,
    )
    .await?;
    revoke_share_link(
        &services.db,
        &actor,
        &page_id,
        body.get("id").and_then(|v| v.as_str()).unwrap_or(""),
    )
    .await?;
    Ok(StatusCode::NO_CONTENT)
}

// --- Customers, Asks, Inbox ---

pub async fn customers_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "customers": list_customers(&services.db, &actor).await? }),
    ))
}

pub async fn customers_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let c = create_customer(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or(""),
        body.get("domain").and_then(|v| v.as_str()),
        body.get("tier").and_then(|v| v.as_str()),
        body.get("arr").and_then(|v| v.as_i64()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "customer": c }))))
}

pub async fn customer_archive_post(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    archive_customer(&services.db, &actor, &customer_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn customer_requests_create(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let req = create_customer_request(
        &services.db,
        &actor,
        &customer_id,
        body["body"].as_str().unwrap_or(""),
        body.get("issueId").and_then(|v| v.as_str()),
        body.get("projectId").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(req)))
}

pub async fn customer_request_share(
    State(services): State<AppServices>,
    Path((team_id, request_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        share_customer_request_progress(
            &services.db,
            &actor,
            &request_id,
            body.get("expiresInDays").and_then(|v| v.as_i64()),
        )
        .await?,
    ))
}

pub async fn ask_rotate_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(rotate_ask_link(&services.db, &actor).await?))
}

pub async fn inbox_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "notifications": list_inbox(&services.db, &actor, false).await? }),
    ))
}

pub async fn inbox_mark(
    State(services): State<AppServices>,
    Path((team_id, notif_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    mark_notification(
        &services.db,
        &actor,
        &notif_id,
        body.get("read").and_then(|v| v.as_bool()),
        body.get("archive").and_then(|v| v.as_bool()),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

// --- Reporting, Audit, CSV Export ---

#[derive(Deserialize)]
pub struct AnalyticsRange {
    days: Option<u16>,
    through: Option<String>,
}
impl AnalyticsRange {
    fn window(self) -> Result<ReportWindow, DomainError> {
        let end = self
            .through
            .map(|v| {
                parse_iso_to_ms(&v).ok_or_else(|| DomainError::validation("Invalid window end"))
            })
            .transpose()?
            .unwrap_or_else(now_ms);
        ReportWindow::days_ending_at(self.days.unwrap_or(30), end)
    }
}

pub async fn analytics_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Query(range): Query<AnalyticsRange>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let data = get_team_analytics_for_window(&services.db, &actor, range.window()?).await?;
    Ok(Json(json!(data)))
}

pub async fn flow_report_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Query(range): Query<AnalyticsRange>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let data = get_flow_report_for_window(&services.db, &actor, range.window()?).await?;
    Ok(Json(json!(data)))
}

pub async fn export_csv_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let csv = export_issues_csv(&services.db, &actor).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"verk-issues.csv\"",
            ),
        ],
        csv,
    )
        .into_response())
}

pub async fn audit_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(query): Query<std::collections::HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    if query.is_empty() {
        return Ok(Json(
            json!({ "entries": list_audit_logs(&services.db, &actor, 200).await? }),
        ));
    }
    let filter = verk_services::reporting::AuditLogFilter {
        action: query.get("action").cloned(),
        actor_id: query.get("actorId").cloned(),
        from_ms: query.get("fromMs").and_then(|v| v.parse::<i64>().ok()),
        through_ms: query.get("throughMs").and_then(|v| v.parse::<i64>().ok()),
        cursor: query.get("cursor").cloned(),
        take: query
            .get("take")
            .or_else(|| query.get("limit"))
            .and_then(|v| v.parse::<i64>().ok()),
    };
    let page =
        verk_services::reporting::list_audit_logs_filtered(&services.db, &actor, filter).await?;
    Ok(Json(json!({
        "entries": page.entries,
        "nextCursor": page.next_cursor,
    })))
}

// --- API Keys, Agents, Service Accounts ---

pub async fn api_keys_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "apiKeys": list_api_keys(&services.db, &actor).await? }),
    ))
}

pub async fn api_keys_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let name = body["name"].as_str().unwrap_or("Desktop API Key");
    let role: Role = body["role"]
        .as_str()
        .unwrap_or("MEMBER")
        .parse()
        .unwrap_or(Role::Member);
    let created = create_api_key(&services.db, &actor, name, role).await?;
    Ok((StatusCode::CREATED, Json(created)))
}

pub async fn api_keys_revoke(
    State(services): State<AppServices>,
    Path((team_id, key_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    revoke_api_key(&services.db, &actor, &key_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn agent_claims_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "claims": list_claims(&services.db, &actor).await? }),
    ))
}

pub async fn agent_policy(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({"policy":acceptance_policy(&services.db,&actor).await?,"presets":AcceptancePolicy::presets()}),
    ))
}

pub async fn save_agent_policy(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<AcceptancePolicy>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({"policy":save_acceptance_policy(&services.db,&actor,body).await?,"presets":AcceptancePolicy::presets()}),
    ))
}

pub async fn agent_context_state(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(context_state(&services.db, &actor, &issue_id).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClaimRequest {
    #[serde(alias = "issueId")]
    issue: String,
    lease_minutes: Option<i64>,
    note: Option<String>,
    agent_name: Option<String>,
    expected_revision: Option<i64>,
    expected_context_hash: Option<String>,
    override_reason: Option<String>,
}

pub async fn agent_claims_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<ClaimRequest>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let options = ClaimOptions {
        lease_minutes: body.lease_minutes,
        note: body.note.as_deref(),
        agent_name: body.agent_name.as_deref(),
        expected_revision: body.expected_revision,
        expected_context_hash: body.expected_context_hash.as_deref(),
        override_reason: body.override_reason.as_deref(),
    };
    let claim = claim_checked(&services.db, &actor, &body.issue, options, None).await?;
    Ok((StatusCode::CREATED, Json(claim)))
}

pub async fn agent_claim_heartbeat(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        heartbeat_claim(
            &services.db,
            &actor,
            &issue_id,
            body.get("leaseMinutes").and_then(|v| v.as_i64()),
            body.get("note").and_then(|v| v.as_str()),
            body["claimToken"].as_str().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn agent_claim_release(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let force = body.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
    let proof = if force {
        ClaimProof::ForceRelease(body["claimId"].as_str().unwrap_or_default())
    } else {
        ClaimProof::Token(body["claimToken"].as_str().unwrap_or_default())
    };
    release_claim(&services.db, &actor, &issue_id, proof).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn agent_claim_result(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Submission>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        submit_claim_result(&services.db, &actor, &issue_id, body).await?,
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResultQuery {
    issue_id: Option<String>,
}

pub async fn agent_results(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Query(query): Query<ResultQuery>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let results = list_results(&services.db, &actor, query.issue_id.as_deref()).await?;
    Ok(Json(json!({"results":results})))
}

pub async fn agent_review(
    State(services): State<AppServices>,
    Path((team_id, result_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        review_checked(
            &services.db,
            &actor,
            &result_id,
            body["decision"].as_str().unwrap_or_default(),
            body["note"].as_str().unwrap_or_default(),
            body["overrideReason"].as_str().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn agent_context_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let snap = create_context_snapshot(
        &services.db,
        &actor,
        body["kind"].as_str().unwrap_or("team"),
        body["targetId"].as_str().unwrap_or(&actor.team_id),
        body.get("tokenBudget")
            .and_then(|v| v.as_i64())
            .unwrap_or(16000),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(snap)))
}

pub async fn agent_context_get(
    State(services): State<AppServices>,
    Path((team_id, snapshot_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        get_context_snapshot(&services.db, &actor, &snapshot_id).await?,
    ))
}

pub async fn service_accounts_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(json!({
        "serviceAccounts": list_service_accounts(&services.db, &actor).await?
    })))
}

pub async fn service_accounts_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let role: Role = body["role"]
        .as_str()
        .unwrap_or("MEMBER")
        .parse()
        .unwrap_or(Role::Member);
    let scopes: Vec<String> = body
        .get("scopes")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let sa = create_service_account(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Agent"),
        role,
        scopes,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(sa)))
}

pub async fn service_accounts_update(
    State(services): State<AppServices>,
    Path((team_id, account_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let role = body
        .get("role")
        .and_then(Value::as_str)
        .map(str::parse)
        .transpose()?;
    let scopes = body.get("scopes").and_then(Value::as_array).map(|values| {
        values
            .iter()
            .filter_map(|value| value.as_str().map(ToOwned::to_owned))
            .collect()
    });
    Ok(Json(
        update_service_account(
            &services.db,
            &actor,
            &account_id,
            body.get("name").and_then(Value::as_str),
            role,
            scopes,
        )
        .await?,
    ))
}

pub async fn service_accounts_revoke(
    State(services): State<AppServices>,
    Path((team_id, account_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    revoke_service_account(&services.db, &actor, &account_id).await?;
    Ok(Json(json!({ "ok": true })))
}

// --- Import / Export ---

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CsvInput {
    csv: String,
    mapping: Option<CsvColumnMapping>,
    #[serde(default)]
    dry_run: bool,
}
pub async fn import_csv_preview_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<CsvInput>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        import_csv_issues_with_mapping(&services.db, &actor, &body.csv, body.mapping, true, false)
            .await?,
    ))
}

pub async fn import_csv_run_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<CsvInput>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        import_csv_issues_with_mapping(
            &services.db,
            &actor,
            &body.csv,
            body.mapping,
            body.dry_run,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn import_runs_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "runs": list_import_runs(&services.db, &actor).await? }),
    ))
}

pub async fn import_runs_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let source = body["source"].as_str().unwrap_or("csv");
    let id = if source.eq_ignore_ascii_case("linear") {
        verk_services::import_export::linear::start(
            &services.db,
            &services.secrets,
            &actor,
            body["sourceTeamId"].as_str().unwrap_or("").trim(),
            body["apiKey"].as_str().unwrap_or("").trim(),
        )
        .await?
    } else {
        create_import_run(&services.db, &actor, source).await?
    };
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

pub async fn import_run_control(
    State(services): State<AppServices>,
    Path((team_id, run_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    verk_services::import_export::linear::control(
        &services.db,
        &actor,
        &run_id,
        body["action"].as_str().unwrap_or(""),
    )
    .await?;
    Ok(Json(json!({"ok":true})))
}

// --- Webhooks & SCIM ---

pub async fn webhooks_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "webhooks": list_webhooks(&services.db, &actor).await? }),
    ))
}

pub async fn webhooks_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let events: Vec<String> = body
        .get("events")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let hook = create_webhook(
        &services.db,
        &actor,
        body["url"].as_str().unwrap_or(""),
        body.get("label").and_then(|v| v.as_str()),
        events,
        body.get("format").and_then(|v| v.as_str()),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "webhook": hook }))))
}

pub async fn webhooks_delete(
    State(services): State<AppServices>,
    Path((team_id, webhook_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    delete_webhook(&services.db, &actor, &webhook_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn scim_service_provider_config() -> Json<Value> {
    Json(json!({
        "schemas": ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
        "patch": { "supported": true },
        "bulk": { "supported": false },
        "filter": { "supported": true, "maxResults": 200 },
        "authenticationSchemes": [{ "type": "oauthbearertoken", "name": "Bearer Token" }]
    }))
}

pub async fn scim_users_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let workspace_id =
        crate::rest_inbound::verify_scim_guard(&services.config.inbound_security, &headers)?;
    Ok(Json(scim_list_users(&services.db, workspace_id).await?))
}

// --- Operations, Diagnostics, Backups, Jobs, Files ---

pub async fn diagnostics_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        team_diagnostics(
            &services.db,
            &services.config,
            &services.storage,
            &services.secrets,
            &actor,
        )
        .await?,
    ))
}

pub async fn diagnostics_bundle_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let zip_bytes = build_team_diagnostics_bundle(
        &services.db,
        &services.config,
        &services.storage,
        &services.secrets,
        &actor,
    )
    .await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"verk-diagnostics.zip\"",
            ),
        ],
        zip_bytes,
    )
        .into_response())
}

pub async fn backups_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let _actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Err(DomainError::forbidden("Team administrators cannot create whole-database backups").into())
}

pub async fn jobs_list_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "jobs": list_jobs(&services.db, &actor.team_id, 50).await? }),
    ))
}

pub async fn events_list_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "events": list_recent_events(&services.db, &actor.team_id, 50).await? }),
    ))
}

pub async fn cron_jobs_run(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    if let Ok(secret) = std::env::var("CRON_SECRET")
        && !secret.is_empty()
    {
        let supplied = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.strip_prefix("Bearer "))
            .unwrap_or("");
        if !verk_domain::constant_time_eq(secret.as_bytes(), supplied.as_bytes()) {
            return Err(ApiError(DomainError::unauthorized("Invalid CRON_SECRET")));
        }
    }
    let report = run_due_jobs(&services.db, &services.config, &services.storage, 50).await?;
    Ok(Json(json!(report)))
}

pub async fn upload_file_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    actor.principal.require_scope("issues:write")?;
    let mut issue_id: Option<String> = None;
    let mut uploaded: Option<(String, String, Vec<u8>)> = None;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError(DomainError::validation(format!("Multipart error: {e}"))))?
    {
        let name = field.name().unwrap_or("").to_string();
        if name == "issueId" {
            if let Ok(txt) = field.text().await
                && !txt.trim().is_empty()
            {
                issue_id = Some(txt.trim().to_string());
            }
        } else if name == "file" {
            let filename = field
                .file_name()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| "upload.bin".to_string());
            let ct = field
                .content_type()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| "application/octet-stream".to_string());
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError(DomainError::validation(e.to_string())))?;
            uploaded = Some((filename, ct, bytes.to_vec()));
        }
    }

    let Some((filename, content_type, bytes)) = uploaded else {
        return Err(ApiError(DomainError::validation("Missing file field")));
    };
    if filename.trim().is_empty()
        || matches!(filename.trim(), "." | "..")
        || filename.contains(['/', '\\', ':'])
        || filename.chars().any(char::is_control)
        || filename.len() > 1024
    {
        return Err(ApiError(DomainError::validation("Invalid attachment name")));
    }
    let safe_name: String = filename
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .take(100)
        .collect();
    let key = if let Some(reference) = &issue_id {
        let issue = verk_services::issues::get_issue(&services.db, &actor, reference).await?;
        format!(
            "teams/{}/issues/{}/{}-{}",
            actor.team_id,
            issue.id,
            new_id(),
            safe_name
        )
    } else {
        format!("teams/{}/{}-{}", actor.team_id, new_id(), safe_name)
    };
    let url = services.storage.put(&key, &bytes).await?;

    if let Some(iid) = issue_id {
        let att = create_attachment_record(
            &services.db,
            &actor,
            &iid,
            &filename,
            &url,
            bytes.len() as i64,
            &content_type,
            services.config.webhook_allow_private,
        )
        .await;
        let att = match att {
            Ok(value) => value,
            Err(error) => {
                let _ = services.storage.delete(&key).await;
                return Err(ApiError(error));
            }
        };
        return Ok((
            StatusCode::CREATED,
            Json(json!({ "attachment": att, "url": url })),
        ));
    }

    Ok((
        StatusCode::CREATED,
        Json(
            json!({ "url": url, "name": filename, "size": bytes.len(), "contentType": content_type }),
        ),
    ))
}

pub async fn serve_file_get(
    State(services): State<AppServices>,
    Path(key): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let key = verk_domain::validate_storage_key(&key)?;
    if let Some(team_id) = key
        .strip_prefix("teams/")
        .and_then(|rest| rest.split_once('/'))
        .map(|(team, _)| team)
    {
        let actor = authenticate_team(&services, &headers, team_id, Role::Member).await?;
        verk_services::issues::authorize_team_file(&services.db, &actor, &key).await?;
    } else {
        let auth = crate::extractors::require_session(&services, &headers).await?;
        // Team archives have a separate, expiring owner-only download endpoint.
        let segments: Vec<_> = key.split('/').collect();
        let ["exports", "knowledge", space, file] = segments.as_slice() else {
            return Err(ApiError(DomainError::not_found("File not found")));
        };
        if !file.ends_with(".zip") {
            return Err(ApiError(DomainError::not_found("File not found")));
        }
        verk_services::knowledge::authorize_space_archive(&services.db, &auth.principal, space)
            .await?;
    }
    let bytes = services.storage.get(&key).await?;
    let ct = if key.ends_with(".png") {
        "image/png"
    } else if key.ends_with(".jpg") || key.ends_with(".jpeg") {
        "image/jpeg"
    } else if key.ends_with(".svg") {
        "image/svg+xml"
    } else if key.ends_with(".pdf") {
        "application/pdf"
    } else if key.ends_with(".zip") {
        "application/zip"
    } else if key.ends_with(".json") {
        "application/json"
    } else if key.ends_with(".md") || key.ends_with(".txt") {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    };
    Ok((
        [
            (header::CONTENT_TYPE, ct),
            (header::CACHE_CONTROL, "private, no-store"),
            (
                header::CONTENT_SECURITY_POLICY,
                "sandbox; default-src 'none'",
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}
