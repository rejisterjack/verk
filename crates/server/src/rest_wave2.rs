use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::import_export::archive;
use verk_services::oauth_and_privacy::{
    complete_password_reset, erase_account, exchange_oauth_token, issue_oauth_code,
    list_connected_apps, list_oauth_apps, lookup_oauth_client, refresh_oauth_token,
    request_password_reset, revoke_connected_app, revoke_oauth_token, update_profile,
};
use verk_services::phase_templates::{
    CreatePhaseTemplateInput, InstantiatePhaseTemplateInput, UpdatePhaseTemplateInput,
    create_phase_template, delete_phase_template, instantiate_phase_template, list_phase_templates,
    update_phase_template,
};
use verk_services::planning::update_project;
use verk_services::planning_extra::{
    add_phase_requirement, satisfy_phase_requirement, transition_phase_checked,
};
use verk_services::portfolio_and_templates::{
    add_project_dependency, create_initiative_update, create_page_template, create_pipeline,
    export_audit_csv, get_roadmap, list_initiative_updates, list_page_templates, list_pipelines,
    list_project_dependencies,
};

use crate::extractors::{ApiResult, authenticate_request, authenticate_team, parse_if_match};

// --- OAuth 2.0 PKCE + Password Reset + Profile + Account Erasure ---

pub async fn oauth_apps_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "apps": list_oauth_apps(&services.db, &actor).await? }),
    ))
}

pub async fn oauth_authorize_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let code = issue_oauth_code(
        &services.db,
        &auth.principal,
        body["clientId"].as_str().unwrap_or(""),
        body["redirectUri"].as_str().unwrap_or(""),
        body["codeChallenge"].as_str().unwrap_or(""),
        body["scope"].as_str().unwrap_or("read write"),
        body["teamId"].as_str().unwrap_or(""),
    )
    .await?;
    Ok(Json(json!({ "code": code })))
}

fn parse_oauth_body(headers: &HeaderMap, raw: &str) -> std::collections::HashMap<String, String> {
    let ct = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_lowercase();
    if (ct.contains("application/json") || raw.trim_start().starts_with('{'))
        && let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw)
    {
        return map
            .into_iter()
            .filter_map(|(k, v)| v.as_str().map(|s| (k, s.to_string())))
            .collect();
    }
    let mut out = std::collections::HashMap::new();
    for pair in raw.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        out.insert(percent_decode(k), percent_decode(v));
    }
    out
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub async fn oauth_client_get(
    State(services): State<AppServices>,
    Path(client_id): Path<String>,
) -> ApiResult<Json<Value>> {
    Ok(Json(json!({
        "client": lookup_oauth_client(&services.db, &client_id).await?
    })))
}

pub async fn oauth_token_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let params = parse_oauth_body(&headers, &raw_body);
    let grant_type = params
        .get("grant_type")
        .map(String::as_str)
        .unwrap_or("authorization_code");

    if grant_type == "refresh_token" {
        let refresh = params
            .get("refresh_token")
            .map(String::as_str)
            .unwrap_or("");
        return Ok(Json(refresh_oauth_token(&services.db, refresh).await?));
    }

    Ok(Json(
        exchange_oauth_token(
            &services.db,
            params.get("code").map(String::as_str).unwrap_or(""),
            params
                .get("code_verifier")
                .map(String::as_str)
                .unwrap_or(""),
            params.get("redirect_uri").map(String::as_str).unwrap_or(""),
        )
        .await?,
    ))
}

pub async fn oauth_revoke_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let params = parse_oauth_body(&headers, &raw_body);
    revoke_oauth_token(
        &services.db,
        params.get("token").map(String::as_str).unwrap_or(""),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn connected_apps_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    Ok(Json(json!({
        "apps": list_connected_apps(&services.db, &auth.principal).await?
    })))
}

pub async fn connected_app_revoke(
    State(services): State<AppServices>,
    Path(grant_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    revoke_connected_app(&services.db, &auth.principal, &grant_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn forgot_password_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let email = body["email"].as_str().unwrap_or("").trim().to_lowercase();
    crate::rate_limit::check_rate_limit("reset:all", 60, 60_000)?;
    crate::rate_limit::check_rate_limit(
        &format!("reset:{}", verk_domain::sha256_hex(&email)),
        3,
        60_000,
    )?;
    Ok(Json(request_password_reset(&services, &email).await?))
}

pub async fn reset_password_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("reset:finish", 20, 60_000)?;
    complete_password_reset(
        &services.db,
        body["token"].as_str().unwrap_or(""),
        body["newPassword"].as_str().unwrap_or(""),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn account_profile_patch(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    Ok(Json(
        update_profile(
            &services.db,
            &auth.principal.user_id,
            body.get("name").and_then(|v| v.as_str()),
            body.get("image").and_then(|v| v.as_str()),
        )
        .await?,
    ))
}

pub async fn account_erase_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = crate::extractors::require_session(&services, &headers).await?;
    let result = erase_account(
        &services.db,
        &auth.principal.user_id,
        body["confirmation"].as_str().unwrap_or(""),
        body["password"].as_str().unwrap_or(""),
    )
    .await?;
    Ok(Json(result))
}

// --- Roadmap, Dependencies, Initiative Updates, Pipelines, Templates, Audit CSV, Exports ---

pub async fn roadmap_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(get_roadmap(&services.db, &actor).await?))
}

pub async fn project_dependencies_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(list_project_dependencies(&services.db, &actor).await?))
}

pub async fn project_dependencies_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dep = add_project_dependency(
        &services.db,
        &actor,
        body["projectId"].as_str().unwrap_or(""),
        body["dependsOnId"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(dep)))
}

pub async fn initiative_updates_list(
    State(services): State<AppServices>,
    Path((team_id, initiative_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(json!({
        "updates": list_initiative_updates(&services.db, &actor, &initiative_id).await?
    })))
}

pub async fn initiative_updates_create(
    State(services): State<AppServices>,
    Path((team_id, initiative_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let upd = create_initiative_update(
        &services.db,
        &actor,
        &initiative_id,
        body["body"].as_str().unwrap_or(""),
        body.get("health").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "update": upd }))))
}

pub async fn pipelines_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "pipelines": list_pipelines(&services.db, &actor).await? }),
    ))
}

pub async fn pipelines_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let pipe = create_pipeline(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Release Pipeline"),
        body.get("type").and_then(|v| v.as_str()),
        body.get("production")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "pipeline": pipe }))))
}

pub async fn page_templates_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(json!({
        "templates": list_page_templates(&services.db, &actor.workspace_id).await?
    })))
}

pub async fn page_templates_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let tpl = create_page_template(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Template"),
        body["description"].as_str().unwrap_or(""),
        body["markdown"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "template": tpl }))))
}

pub async fn phase_templates_list(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    if auth.scoped_team_id.is_some() {
        verk_services::knowledge::resolve_workspace_knowledge_actor(
            &services.db,
            auth.principal.clone(),
            &workspace_id,
            auth.scoped_team_id.as_deref(),
            auth.key_role_cap,
        )
        .await?;
    }
    Ok(Json(json!({
        "templates": list_phase_templates(&services.db, &auth.principal, &workspace_id).await?
    })))
}

pub async fn phase_templates_create(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(input): Json<CreatePhaseTemplateInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = authenticate_request(&services, &headers).await?;
    let template =
        create_phase_template(&services.db, &auth.principal, &workspace_id, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "template": template }))))
}

pub async fn phase_template_update(
    State(services): State<AppServices>,
    Path((workspace_id, template_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(input): Json<UpdatePhaseTemplateInput>,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let template = update_phase_template(
        &services.db,
        &auth.principal,
        &workspace_id,
        &template_id,
        input,
    )
    .await?;
    Ok(Json(json!({ "template": template })))
}

pub async fn phase_template_delete(
    State(services): State<AppServices>,
    Path((workspace_id, template_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    delete_phase_template(&services.db, &auth.principal, &workspace_id, &template_id).await?;
    Ok(Json(json!({ "deleted": true })))
}

pub async fn project_phases_from_template(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(input): Json<InstantiatePhaseTemplateInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let phases = instantiate_phase_template(
        &services.db,
        &actor,
        &project_id,
        &input.template_id,
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(phases)))
}

pub async fn planning_phase_transition_post(
    State(services): State<AppServices>,
    Path((team_id, phase_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let expected_revision =
        parse_if_match(&headers).or_else(|| body.get("revision").and_then(Value::as_i64));
    Ok(Json(
        transition_phase_checked(
            &services.db,
            &actor,
            &phase_id,
            body.get("to").and_then(Value::as_str).unwrap_or(""),
            expected_revision,
            body.get("override")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            body.get("overrideReason").and_then(Value::as_str),
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn planning_project_patch(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let expected_revision =
        parse_if_match(&headers).or_else(|| body.get("revision").and_then(Value::as_i64));
    Ok(Json(
        update_project(&services.db, &actor, &project_id, body, expected_revision).await?,
    ))
}

pub async fn planning_phase_requirements_post(
    State(services): State<AppServices>,
    Path((team_id, phase_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let expected_revision =
        parse_if_match(&headers).or_else(|| body.get("revision").and_then(Value::as_i64));
    let requirement = add_phase_requirement(
        &services.db,
        &actor,
        &phase_id,
        body.get("type")
            .and_then(Value::as_str)
            .unwrap_or("EVIDENCE"),
        body.get("label").and_then(Value::as_str).unwrap_or(""),
        body.get("issueId").and_then(Value::as_str),
        expected_revision,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(requirement)))
}

pub async fn planning_phase_requirement_satisfy_post(
    State(services): State<AppServices>,
    Path((team_id, requirement_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let expected_revision = parse_if_match(&headers);
    Ok(Json(
        satisfy_phase_requirement(&services.db, &actor, &requirement_id, expected_revision).await?,
    ))
}

pub async fn audit_export_csv_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let csv = export_audit_csv(&services.db, &actor).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/csv; charset=utf-8"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"verk-audit.csv\"",
            ),
        ],
        csv,
    )
        .into_response())
}

pub async fn export_linear_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(archive::start(&services.db, &actor).await?),
    ))
}

pub async fn export_linear_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(archive::list(&services.db, &actor).await?))
}

pub async fn export_linear_download(
    State(services): State<AppServices>,
    Path((team_id, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let bytes = archive::download(&services.db, &services.storage, &actor, &id).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=\"verk-export.zip\"",
            ),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response())
}
