use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, constant_time_eq};
use verk_services::AppServices;
use verk_services::config::InboundSecurityConfig;
use verk_services::integrations::{
    retry_webhook_delivery, rotate_webhook_secret, set_webhook_enabled, update_webhook,
};
use verk_services::webhooks_inbound::{
    build_saml_sp_metadata, lookup_ask_link, process_github_webhook, process_gitlab_webhook,
    process_slack_event, scim_create_user, scim_delete_user, scim_get_user, scim_list_groups,
    scim_list_users_page, scim_patch_user, submit_public_ask,
};

use crate::extractors::{ApiError, ApiResult, authenticate_team};

const SCIM_CONTENT_TYPE: &str = "application/scim+json";

pub struct ScimApiError(pub(crate) DomainError);

impl From<DomainError> for ScimApiError {
    fn from(value: DomainError) -> Self {
        Self(value)
    }
}

impl IntoResponse for ScimApiError {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.status_code()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let scim_type = match &self.0 {
            DomainError::Validation(message) if message.contains("filter") => Some("invalidFilter"),
            DomainError::Validation(_) => Some("invalidValue"),
            DomainError::Conflict { .. } => Some("uniqueness"),
            _ => None,
        };
        let mut body = json!({
            "schemas": ["urn:ietf:params:scim:api:messages:2.0:Error"],
            "status": status.as_u16().to_string(),
            "detail": self.0.to_string(),
        });
        if let Some(scim_type) = scim_type {
            body["scimType"] = Value::String(scim_type.to_string());
        }
        (
            status,
            [(header::CONTENT_TYPE, SCIM_CONTENT_TYPE)],
            Json(body),
        )
            .into_response()
    }
}

pub(crate) fn scim_json(status: StatusCode, body: Value) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, SCIM_CONTENT_TYPE)],
        Json(body),
    )
        .into_response()
}

pub(crate) fn verify_scim_guard<'a>(
    config: &'a InboundSecurityConfig,
    headers: &HeaderMap,
) -> Result<&'a str, ApiError> {
    let (Some(expected), Some(workspace_id)) = (
        config.scim_token.as_deref(),
        config.scim_workspace_id.as_deref(),
    ) else {
        return Err(ApiError(DomainError::Unavailable(
            "SCIM is disabled (SCIM_TOKEN and SCIM_WORKSPACE_ID are required)".to_string(),
        )));
    };
    let supplied = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .unwrap_or("");
    if !constant_time_eq(expected.as_bytes(), supplied.as_bytes()) {
        return Err(ApiError(DomainError::unauthorized("Invalid SCIM token")));
    }
    Ok(workspace_id)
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
        process_github_webhook(
            &services.db,
            &raw_body,
            sig,
            ev,
            services
                .config
                .inbound_security
                .github_webhook_secret
                .as_deref(),
        )
        .await?,
    ))
}

pub async fn gitlab_webhook_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let tok = headers.get("x-gitlab-token").and_then(|v| v.to_str().ok());
    Ok(Json(
        process_gitlab_webhook(
            &services.db,
            &raw_body,
            tok,
            services
                .config
                .inbound_security
                .gitlab_webhook_secret
                .as_deref(),
        )
        .await?,
    ))
}

pub async fn slack_events_post(
    State(services): State<AppServices>,
    headers: HeaderMap,
    raw_body: String,
) -> ApiResult<Json<Value>> {
    let timestamp = headers
        .get("x-slack-request-timestamp")
        .and_then(|value| value.to_str().ok());
    let signature = headers
        .get("x-slack-signature")
        .and_then(|value| value.to_str().ok());
    Ok(Json(process_slack_event(
        &raw_body,
        timestamp,
        signature,
        services
            .config
            .inbound_security
            .slack_signing_secret
            .as_deref(),
    )?))
}

pub async fn webhook_patch(
    State(services): State<AppServices>,
    Path((team_id, webhook_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let has_updates = ["url", "label", "events", "format"]
        .iter()
        .any(|field| body.get(*field).is_some());
    if body.get("enabled").is_some() && has_updates {
        return Err(ApiError(DomainError::validation(
            "Webhook enabled cannot be combined with configuration updates",
        )));
    }
    let webhook = if let Some(enabled) = body.get("enabled") {
        let enabled = enabled
            .as_bool()
            .ok_or_else(|| ApiError(DomainError::validation("enabled must be a boolean")))?;
        set_webhook_enabled(&services.db, &actor, &webhook_id, enabled).await?
    } else {
        let events = body
            .get("events")
            .map(|events| {
                events
                    .as_array()
                    .ok_or_else(|| DomainError::validation("events must be an array"))?
                    .iter()
                    .map(|event| {
                        event.as_str().map(ToOwned::to_owned).ok_or_else(|| {
                            DomainError::validation("events must contain only strings")
                        })
                    })
                    .collect::<Result<Vec<_>, _>>()
            })
            .transpose()?;
        update_webhook(
            &services.db,
            &actor,
            &webhook_id,
            body.get("url").and_then(Value::as_str),
            body.get("label").map(Value::as_str),
            events,
            body.get("format").and_then(Value::as_str),
            services.config.webhook_allow_private,
        )
        .await?
    };
    Ok(Json(json!({ "webhook": webhook })))
}

pub async fn webhook_rotate_secret_post(
    State(services): State<AppServices>,
    Path((team_id, webhook_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(json!({
        "webhook": rotate_webhook_secret(&services.db, &actor, &webhook_id).await?
    })))
}

pub async fn webhook_delivery_retry_post(
    State(services): State<AppServices>,
    Path((team_id, delivery_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(json!({
        "delivery": retry_webhook_delivery(
            &services.db,
            &actor,
            &delivery_id,
            services.config.webhook_allow_private,
        )
        .await?
    })))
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
    crate::rate_limit::check_rate_limit("ask:all", 120, 60_000)?;
    crate::rate_limit::check_rate_limit(
        &format!("ask:{}", verk_domain::sha256_hex(&token)),
        10,
        60_000,
    )?;
    if body
        .get("email")
        .is_some_and(|v| !v.is_null() && !v.is_string())
    {
        return Err(DomainError::validation("Invalid email").into());
    }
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

pub async fn scim_resource_types_get() -> Response {
    scim_json(
        StatusCode::OK,
        json!({
            "schemas": ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
            "totalResults": 2,
            "startIndex": 1,
            "itemsPerPage": 2,
            "Resources": [
                { "id": "User", "name": "User", "endpoint": "/Users", "schema": "urn:ietf:params:scim:schemas:core:2.0:User" },
                { "id": "Group", "name": "Group", "endpoint": "/Groups", "schema": "urn:ietf:params:scim:schemas:core:2.0:Group" }
            ]
        }),
    )
}

pub async fn scim_users_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    let start_index = query
        .get("startIndex")
        .map(|value| {
            value
                .parse::<usize>()
                .map_err(|_| DomainError::validation("SCIM startIndex must be an integer"))
        })
        .transpose()?
        .unwrap_or(1);
    let count = query
        .get("count")
        .map(|value| {
            value
                .parse::<usize>()
                .map_err(|_| DomainError::validation("SCIM count must be an integer"))
        })
        .transpose()?
        .unwrap_or(100);
    let users = scim_list_users_page(
        &services.db,
        workspace_id,
        query.get("filter").map(String::as_str),
        start_index,
        count,
    )
    .await?;
    Ok(scim_json(StatusCode::OK, users))
}

pub async fn scim_users_create(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    let user = scim_create_user(&services.db, workspace_id, &body).await?;
    Ok(scim_json(StatusCode::CREATED, user))
}

pub async fn scim_user_get(
    State(services): State<AppServices>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::OK,
        scim_get_user(&services.db, workspace_id, &user_id).await?,
    ))
}

pub async fn scim_user_patch(
    State(services): State<AppServices>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::OK,
        scim_patch_user(&services.db, workspace_id, &user_id, &body).await?,
    ))
}

pub async fn scim_user_delete(
    State(services): State<AppServices>,
    Path(user_id): Path<String>,
    headers: HeaderMap,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    scim_delete_user(&services.db, workspace_id, &user_id).await?;
    Ok((
        StatusCode::NO_CONTENT,
        [(header::CONTENT_TYPE, SCIM_CONTENT_TYPE)],
    )
        .into_response())
}

pub async fn scim_groups_list(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> Result<Response, ScimApiError> {
    let workspace_id = verify_scim_guard(&services.config.inbound_security, &headers)
        .map_err(|error| ScimApiError(error.0))?;
    Ok(scim_json(
        StatusCode::OK,
        scim_list_groups(&services.db, workspace_id).await?,
    ))
}

pub async fn saml_metadata_get(State(services): State<AppServices>) -> Response {
    let xml = build_saml_sp_metadata(&services.config.base_url);
    (
        [(header::CONTENT_TYPE, "application/samlmetadata+xml")],
        xml,
    )
        .into_response()
}
