use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::jobs::{EnqueueJobInput, enqueue_job};
use verk_services::oauth_and_privacy::{
    complete_password_reset, erase_account, exchange_oauth_token, issue_oauth_code,
    list_oauth_apps, request_password_reset, revoke_oauth_token, update_profile,
};
use verk_services::portfolio_and_templates::{
    add_project_dependency, create_initiative_update, create_page_template, create_pipeline,
    export_audit_csv, get_roadmap, list_initiative_updates, list_page_templates, list_pipelines,
    list_project_dependencies,
};

use crate::extractors::{ApiResult, authenticate_request, authenticate_team};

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
    let auth = authenticate_request(&services, &headers).await?;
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

pub async fn oauth_token_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        exchange_oauth_token(
            &services.db,
            body["code"].as_str().unwrap_or(""),
            body["code_verifier"].as_str().unwrap_or(""),
            body["redirect_uri"].as_str().unwrap_or(""),
        )
        .await?,
    ))
}

pub async fn oauth_revoke_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    revoke_oauth_token(&services.db, body["token"].as_str().unwrap_or("")).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn forgot_password_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    Ok(Json(
        request_password_reset(&services.db, body["email"].as_str().unwrap_or("")).await?,
    ))
}

pub async fn reset_password_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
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
    let auth = authenticate_request(&services, &headers).await?;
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
    let auth = authenticate_request(&services, &headers).await?;
    erase_account(
        &services.db,
        &auth.principal.user_id,
        body["confirmation"].as_str().unwrap_or(""),
    )
    .await?;
    Ok(Json(json!({ "erased": true })))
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
    let _actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(json!({
        "updates": list_initiative_updates(&services.db, &initiative_id).await?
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
    let run_id = verk_domain::new_id();
    let job_id = enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "export.linear".to_string(),
            payload: json!({ "runId": run_id }),
            team_id: Some(actor.team_id),
            workspace_id: Some(actor.workspace_id),
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: None,
        },
    )
    .await?;
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({ "runId": run_id, "jobId": job_id })),
    ))
}
