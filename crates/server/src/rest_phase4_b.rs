use std::collections::HashMap;

use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use serde_json::{Value, json};
use verk_domain::{DomainError, Role, parse_iso_to_ms};
use verk_services::AppServices;
use verk_services::customers_inbox::{
    archive_customer_request, get_customer, get_customer_request, get_notification_preferences,
    list_customer_request_updates, list_customer_requests, list_inbox, mark_all_notifications,
    save_notification_preferences, update_customer, update_customer_request, update_notification,
};
use verk_services::knowledge::{KnowledgeCapability, require_document_capability};
use verk_services::phase4_areas5_12::{
    add_dashboard_widget, add_document_comment, add_phase_requirement, archive_document,
    create_customer_contact, create_release_note, delete_customer_contact, get_workspace_controls,
    list_customer_contacts, list_document_comments, list_webhook_deliveries,
    satisfy_phase_requirement, save_workspace_controls, update_customer_contact, update_project,
};

use crate::extractors::{ApiResult, authenticate_team, parse_if_match, require_session};

fn revision_from_request(headers: &HeaderMap, body: &Value) -> Result<Option<i64>, DomainError> {
    let revision = parse_if_match(headers).or_else(|| body.get("revision").and_then(Value::as_i64));
    if headers.contains_key(header::IF_MATCH) && parse_if_match(headers).is_none() {
        return Err(DomainError::validation(
            "If-Match must contain a revision integer",
        ));
    }
    Ok(revision)
}

fn optional_snooze(body: &Value) -> Result<Option<Option<i64>>, DomainError> {
    match body.get("snoozedUntil") {
        None => Ok(None),
        Some(Value::Null) => Ok(Some(None)),
        Some(Value::Number(value)) => {
            value
                .as_i64()
                .map(|value| Some(Some(value)))
                .ok_or_else(|| {
                    DomainError::validation("snoozedUntil must be an ISO timestamp or null")
                })
        }
        Some(Value::String(value)) => parse_iso_to_ms(value)
            .map(|value| Some(Some(value)))
            .ok_or_else(|| {
                DomainError::validation("snoozedUntil must be an ISO timestamp or null")
            }),
        Some(_) => Err(DomainError::validation(
            "snoozedUntil must be an ISO timestamp or null",
        )),
    }
}

fn optional_string_array(body: &Value, key: &str) -> Result<Option<Vec<String>>, DomainError> {
    match body.get(key) {
        None => Ok(None),
        Some(Value::Array(values)) => values
            .iter()
            .map(|value| value.as_str().map(ToOwned::to_owned))
            .collect::<Option<Vec<_>>>()
            .map(Some)
            .ok_or_else(|| DomainError::validation(format!("{key} must contain only strings"))),
        Some(_) => Err(DomainError::validation(format!("{key} must be an array"))),
    }
}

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
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::View).await?;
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
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::Comment)
        .await?;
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
    require_document_capability(&services.db, &actor, &doc_id, KnowledgeCapability::Edit).await?;
    archive_document(&services.db, &actor, &doc_id).await?;
    Ok(Json(json!({ "archived": true })))
}

pub async fn customer_contacts_list(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "contacts": list_customer_contacts(&services.db, &actor, &customer_id).await? }),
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

pub async fn customer_get(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let mut customer = get_customer(&services.db, &actor, &customer_id).await?;
    customer["contacts"] = json!(list_customer_contacts(&services.db, &actor, &customer_id).await?);
    customer["requests"] =
        json!(list_customer_requests(&services.db, &actor, &customer_id, false).await?);
    Ok(Json(json!({ "customer": customer })))
}

pub async fn customer_patch(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let revision = revision_from_request(&headers, &body)?;
    Ok(Json(json!({
        "customer": update_customer(&services.db, &actor, &customer_id, &body, revision).await?
    })))
}

pub async fn customer_contact_patch(
    State(services): State<AppServices>,
    Path((team_id, customer_id, contact_id)): Path<(String, String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        update_customer_contact(&services.db, &actor, &customer_id, &contact_id, &body).await?,
    ))
}

pub async fn customer_contact_delete(
    State(services): State<AppServices>,
    Path((team_id, customer_id, contact_id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<StatusCode> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_customer_contact(&services.db, &actor, &customer_id, &contact_id).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn customer_requests_list(
    State(services): State<AppServices>,
    Path((team_id, customer_id)): Path<(String, String)>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let include_archived = query
        .get("includeArchived")
        .is_some_and(|value| value == "true");
    Ok(Json(json!({
        "requests": list_customer_requests(
            &services.db,
            &actor,
            &customer_id,
            include_archived,
        )
        .await?
    })))
}

pub async fn customer_request_get(
    State(services): State<AppServices>,
    Path((team_id, customer_id, request_id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        get_customer_request(&services.db, &actor, &customer_id, &request_id).await?,
    ))
}

pub async fn customer_request_patch(
    State(services): State<AppServices>,
    Path((team_id, customer_id, request_id)): Path<(String, String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let revision = revision_from_request(&headers, &body)?;
    Ok(Json(
        update_customer_request(
            &services.db,
            &actor,
            &customer_id,
            &request_id,
            &body,
            revision,
        )
        .await?,
    ))
}

pub async fn customer_request_delete(
    State(services): State<AppServices>,
    Path((team_id, customer_id, request_id)): Path<(String, String, String)>,
    headers: HeaderMap,
    body: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let body = body.map_or_else(|| json!({}), |Json(value)| value);
    let revision = revision_from_request(&headers, &body)?;
    Ok(Json(
        archive_customer_request(&services.db, &actor, &customer_id, &request_id, revision).await?,
    ))
}

pub async fn customer_request_history_get(
    State(services): State<AppServices>,
    Path((team_id, customer_id, request_id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(json!({
        "updates": list_customer_request_updates(
            &services.db,
            &actor,
            &customer_id,
            &request_id,
        )
        .await?
    })))
}

pub async fn notifications_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let include_archived = query
        .get("includeArchived")
        .is_some_and(|value| value == "true");
    Ok(Json(json!({
        "notifications": list_inbox(&services.db, &actor, include_archived).await?
    })))
}

pub async fn notification_patch(
    State(services): State<AppServices>,
    Path((team_id, notification_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        update_notification(
            &services.db,
            &actor,
            &notification_id,
            body.get("read").and_then(Value::as_bool),
            body.get("archive").and_then(Value::as_bool),
            optional_snooze(&body)?,
        )
        .await?,
    ))
}

pub async fn notifications_mark_all(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let updated = mark_all_notifications(
        &services.db,
        &actor,
        body.get("read").and_then(Value::as_bool),
        body.get("archive").and_then(Value::as_bool),
        optional_snooze(&body)?,
    )
    .await?;
    Ok(Json(json!({ "updated": updated })))
}

pub async fn notification_preferences_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        get_notification_preferences(&services.db, &actor).await?,
    ))
}

pub async fn notification_preferences_put(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        save_notification_preferences(
            &services.db,
            &actor,
            optional_string_array(&body, "mutedTypes")?,
            optional_string_array(&body, "emailMuted")?,
            optional_string_array(&body, "browserMuted")?,
            body.get("emailMode").and_then(Value::as_str),
        )
        .await?,
    ))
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
        body["insightReportId"]
            .as_str()
            .or_else(|| body["body"].as_str())
            .unwrap_or(""),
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
    let auth = require_session(&services, &headers).await?;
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
    let auth = require_session(&services, &headers).await?;
    let paused = match body.get("pausedWorkers") {
        None => None,
        Some(Value::Array(values)) => Some(
            values
                .iter()
                .map(|value| value.as_str().map(ToOwned::to_owned))
                .collect::<Option<Vec<_>>>()
                .ok_or_else(|| DomainError::validation("pausedWorkers must contain strings"))?,
        ),
        Some(_) => {
            return Err(DomainError::validation("pausedWorkers must be an array").into());
        }
    };
    let outbound = match body.get("outboundEffects") {
        None => None,
        Some(Value::Bool(value)) => Some(*value),
        Some(_) => {
            return Err(DomainError::validation("outboundEffects must be a boolean").into());
        }
    };
    let reason = match body.get("reason") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(value)) => Some(Some(value.as_str())),
        Some(_) => return Err(DomainError::validation("reason must be a string or null").into()),
    };
    let retention = match body.get("retention") {
        None => None,
        Some(Value::Null) => Some(Value::Null),
        Some(Value::Object(values)) => {
            for (name, value) in values {
                if name != "importRuns" {
                    return Err(DomainError::validation(format!(
                        "Unsupported retention class: {name}"
                    ))
                    .into());
                }
                if !value.is_null()
                    && !value
                        .as_i64()
                        .is_some_and(|days| (1..=3650).contains(&days))
                {
                    return Err(DomainError::validation(
                        "Retention days must be an integer from 1 through 3650 or null",
                    )
                    .into());
                }
            }
            Some(Value::Object(values.clone()))
        }
        Some(_) => {
            return Err(DomainError::validation("retention must be an object or null").into());
        }
    };
    let recovery_hold_until = match body.get("recoveryHoldUntil") {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(value)) => Some(Some(parse_iso_to_ms(value).ok_or_else(|| {
            DomainError::validation("recoveryHoldUntil must be a valid ISO-8601 timestamp")
        })?)),
        Some(_) => {
            return Err(DomainError::validation(
                "recoveryHoldUntil must be an ISO-8601 timestamp or null",
            )
            .into());
        }
    };
    let expected_revision =
        parse_if_match(&headers).or_else(|| body.get("revision").and_then(Value::as_i64));
    if headers.contains_key(header::IF_MATCH) && parse_if_match(&headers).is_none() {
        return Err(DomainError::validation("If-Match must contain a revision integer").into());
    }
    Ok(Json(
        save_workspace_controls(
            &services.db,
            &auth.principal.user_id,
            &workspace_id,
            paused,
            outbound,
            reason,
            retention,
            recovery_hold_until,
            expected_revision,
        )
        .await?,
    ))
}
