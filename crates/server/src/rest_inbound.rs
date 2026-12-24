use axum::Json;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use verk_domain::{DomainError, constant_time_eq};
use verk_services::AppServices;
use verk_services::webhooks_inbound::{
    build_saml_sp_metadata, lookup_ask_link, process_github_webhook, process_gitlab_webhook,
    scim_create_user, scim_list_groups, scim_patch_user, submit_public_ask,
};

use crate::extractors::{ApiError, ApiResult};

fn verify_scim_guard(headers: &HeaderMap) -> Result<(), ApiError> {
    let expected = std::env::var("SCIM_TOKEN").unwrap_or_default();
    if expected.is_empty() {
        return Err(ApiError(DomainError::Unavailable(
            "SCIM is disabled (SCIM_TOKEN not set)".to_string(),
        )));
    }
    let supplied = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .unwrap_or("");
    if !constant_time_eq(expected.as_bytes(), supplied.as_bytes()) {
        return Err(ApiError(DomainError::unauthorized("Invalid SCIM token")));
    }
    Ok(())
}

pub async fn github_webhook_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let sig = headers
        .get("x-hub-signature-256")
        .and_then(|v| v.to_str().ok());
    let ev = headers.get("x-github-event").and_then(|v| v.to_str().ok());
    Ok(Json(
        process_github_webhook(&services.db, &raw_body, sig, ev).await?,
    ))
}

pub async fn gitlab_webhook_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let tok = headers.get("x-gitlab-token").and_then(|v| v.to_str().ok());
    Ok(Json(
        process_gitlab_webhook(&services.db, &raw_body, tok).await?,
    ))
}

pub async fn slack_events_post(Json(body): Json<Value>) -> ApiResult<Json<Value>> {
    if body.get("type").and_then(|v| v.as_str()) == Some("url_verification") {
        return Ok(Json(json!({ "challenge": body["challenge"] })));
    }
    Ok(Json(json!({ "ok": true })))
}

pub async fn public_ask_get(
    State(services): State<AppServices>,
    Path(token): Path<String>,
) -> ApiResult<Json<Value>> {
    Ok(Json(lookup_ask_link(&services.db, &token).await?))
}

pub async fn public_ask_post(
    State(services): State<AppServices>,
    Path(token): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let res = submit_public_ask(
        &services.db,
        &token,
        body["title"].as_str().unwrap_or(""),
        body["description"].as_str().unwrap_or(""),
        body.get("email").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(res)))
}

pub async fn scim_resource_types_get() -> Json<Value> {
    Json(json!({
        "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        "totalResults": 2,
        "Resources": [
            { "id": "User", "name": "User", "endpoint": "/Users", "schema": "urn:ietf:params:scim:schemas:core:2.0:User" },
            { "id": "Group", "name": "Group", "endpoint": "/Groups", "schema": "urn:ietf:params:scim:schemas:core:2.0:Group" }
        ]
    }))
}

pub async fn scim_users_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    verify_scim_guard(&headers)?;
    let user = scim_create_user(&services.db, &body).await?;
    Ok((StatusCode::CREATED, Json(user)))
}

pub async fn scim_user_patch(
    State(services): State<AppServices>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    verify_scim_guard(&headers)?;
    Ok(Json(scim_patch_user(&services.db, &user_id, &body).await?))
}

pub async fn scim_groups_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    verify_scim_guard(&headers)?;
    Ok(Json(scim_list_groups(&services.db).await?))
}

pub async fn saml_metadata_get(State(services): State<AppServices>) -> Response {
    let xml = build_saml_sp_metadata(&services.config.base_url);
    (
        [(header::CONTENT_TYPE, "application/samlmetadata+xml")],
        xml,
    )
        .into_response()
}
