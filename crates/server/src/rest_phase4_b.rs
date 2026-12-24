use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode};
use serde_json::{Value, json};
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::phase4_areas5_12::{
    add_dashboard_widget, add_document_comment, add_phase_requirement, archive_document,
    create_customer_contact, create_release_note, get_workspace_controls, list_customer_contacts,
    list_document_comments, list_webhook_deliveries, satisfy_phase_requirement,
    save_workspace_controls, update_project,
};

use crate::extractors::{ApiResult, authenticate_request, authenticate_team};

pub async fn project_patch(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        update_project(&services.db, &actor, &project_id, body).await?,
    ))
}

pub async fn phase_requirements_post(
    State(services): State<AppServices>,
    Path((team_id, phase_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let req = add_phase_requirement(
        &services.db,
        &actor,
        &phase_id,
        body["type"].as_str().unwrap_or("EVIDENCE"),
        body["label"].as_str().unwrap_or("Requirement"),
        body.get("issueId").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(req)))
}

pub async fn phase_requirement_satisfy_post(
    State(services): State<AppServices>,
    Path((team_id, req_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        satisfy_phase_requirement(&services.db, &actor, &req_id).await?,
    ))
}

pub async fn release_notes_post(
    State(services): State<AppServices>,
    Path((team_id, pipeline_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let note = create_release_note(
        &services.db,
        &actor,
        &pipeline_id,
        body["title"].as_str().unwrap_or("Release Note"),
        body["content"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(note)))
}

pub async fn document_comments_list(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let _actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "comments": list_document_comments(&services.db, &doc_id).await? }),
    ))
}

pub async fn document_comments_post(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let comment = add_document_comment(
        &services.db,
        &actor,
        &doc_id,
        body["body"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(comment)))
}

pub async fn document_delete(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    archive_document(&services.db, &actor, &doc_id).await?;
    Ok(Json(json!({ "archived": true })))
}

pub async fn customer_contacts_list(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let _actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "contacts": list_customer_contacts(&services.db, &customer_id).await? }),
    ))
}

pub async fn customer_contacts_post(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let contact = create_customer_contact(
        &services.db,
        &actor,
        &customer_id,
        body["name"].as_str().unwrap_or(""),
        body["email"].as_str().unwrap_or(""),
        body.get("title").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(contact)))
}

pub async fn dashboard_widgets_post(
    State(services): State<AppServices>,
    Path((team_id, dashboard_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let w = add_dashboard_widget(
        &services.db,
        &actor,
        &dashboard_id,
        body["kind"].as_str().unwrap_or("metric"),
        body["title"].as_str().unwrap_or("Widget"),
        body["body"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(w)))
}

pub async fn webhook_deliveries_get(
    State(services): State<AppServices>,
    Path((team_id, webhook_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(json!({
        "deliveries": list_webhook_deliveries(&services.db, &actor, &webhook_id).await?
    })))
}

pub async fn workspace_controls_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    Ok(Json(
        get_workspace_controls(&services.db, &auth.principal.user_id, &workspace_id).await?,
    ))
}

pub async fn workspace_controls_put(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = authenticate_request(&services, &headers).await?;
    let paused: Vec<String> = body
        .get("pausedWorkers")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let outbound = body
        .get("outboundEffects")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let reason = body.get("reason").and_then(|v| v.as_str());
    Ok(Json(
        save_workspace_controls(
            &services.db,
            &auth.principal.user_id,
            &workspace_id,
            paused,
            outbound,
            reason,
        )
        .await?,
    ))
}
