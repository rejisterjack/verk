//! Session-only workspace controls and team review actions.
use crate::extractors::{ApiResult, authenticate_team, require_session};
use axum::{
    Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::{AuthVia, DomainError, Role, TeamActor};
use verk_services::{AppServices, connectors, entitlements, model_gateway, requests, reviews};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Approval {
    expected_head_sha: String,
}

#[derive(Deserialize)]
pub struct Decision {
    decision: String,
    reason: Option<String>,
}

async fn team_actor(
    services: &AppServices,
    headers: &HeaderMap,
    team: &str,
) -> ApiResult<TeamActor> {
    let actor = authenticate_team(services, headers, team, Role::Member).await?;
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden("Sign in to access this team action").into());
    }
    Ok(actor)
}

pub async fn extensions(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        json!({"catalog":connectors::catalog(),"installations":connectors::list_extensions(&services.db,&p,&id).await?}),
    ))
}

pub async fn install(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<connectors::InstallExtensionInput>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        connectors::install_extension(&services.db, &p, &id, input).await?,
    ))
}

pub async fn revoke(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, installation)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        connectors::revoke_extension(&services.db, &p, &id, &installation).await?,
    ))
}

pub async fn deliveries(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, installation)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        json!({"deliveries":connectors::list_connector_deliveries(&services.db,&p,&id,&installation).await?}),
    ))
}

pub async fn ai_policy(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        model_gateway::get_ai_policy(&services.db, &p, &id).await?,
    ))
}

pub async fn set_policy(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<model_gateway::UpdateAiPolicyInput>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        model_gateway::update_ai_policy(&services.db, &p, &id, input).await?,
    ))
}

pub async fn generate(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<model_gateway::ModelGatewayGenerateInput>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    crate::rate_limit::check_rate_limit(&format!("model:{}", p.user_id), 12, 60_000)?;
    Ok(Json(
        model_gateway::run_model_gateway(&services.db, &p, &id, input).await?,
    ))
}

pub async fn usage(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(entitlements::usage(&services.db, &p, &id).await?))
}

pub async fn set_limits(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<entitlements::Limits>,
) -> ApiResult<Json<Value>> {
    let p = require_session(&services, &headers).await?.principal;
    Ok(Json(
        entitlements::set_limits(&services.db, &p, &id, input).await?,
    ))
}

pub async fn import_event(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<connectors::ImportEvent>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        connectors::import_event(&services.db, &actor, input).await?,
    ))
}

pub async fn retry(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, delivery)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        connectors::replay_connector_delivery(&services.db, &actor, &delivery).await?,
    ))
}

pub async fn inbox(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        json!({"reviews":reviews::list_code_reviews(&services.db,&actor).await?}),
    ))
}

pub async fn save_review(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(input): Json<reviews::UpsertCodeReviewInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::upsert_code_review(&services.db, &actor, input).await?,
    ))
}

pub async fn detail(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::get_code_review(&services.db, &actor, &review).await?,
    ))
}

pub async fn comment(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review)): Path<(String, String)>,
    Json(input): Json<reviews::AddReviewThreadInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::add_review_thread(&services.db, &actor, &review, input).await?,
    ))
}

pub async fn resolve(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review, thread)): Path<(String, String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::resolve_review_thread(&services.db, &actor, &review, &thread).await?,
    ))
}

pub async fn finding(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review)): Path<(String, String)>,
    Json(input): Json<reviews::RecordReviewFindingInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::record_review_finding(&services.db, &actor, &review, input).await?,
    ))
}

pub async fn decide(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review, finding)): Path<(String, String, String)>,
    Json(input): Json<Decision>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::decide_review_finding(
            &services.db,
            &actor,
            &review,
            &finding,
            &input.decision,
            input.reason.as_deref(),
        )
        .await?,
    ))
}

pub async fn approve(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((id, review)): Path<(String, String)>,
    Json(input): Json<Approval>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &id).await?;
    Ok(Json(
        reviews::approve_code_review(&services.db, &actor, &review, &input.expected_head_sha)
            .await?,
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusInput {
    request_id: String,
    status_token: String,
    code: Option<String>,
    message: Option<String>,
}

pub async fn public_status(
    State(s): State<AppServices>,
    Json(input): Json<StatusInput>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("ask:status", 300, 60_000)?;
    if input.message.is_some() {
        crate::rate_limit::check_rate_limit(
            &format!("ask:reply:{}", verk_domain::sha256_hex(&input.status_token)),
            10,
            60_000,
        )?;
    }
    Ok(Json(
        requests::conversation(
            &s.db,
            &input.request_id,
            requests::Reader::Requester(&input.status_token),
            input.message.as_deref(),
        )
        .await?,
    ))
}
pub async fn forms(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    Ok(Json(requests::forms(&s.db, &actor).await?))
}
pub async fn create_form(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    Ok(Json(
        requests::create_form(&s.db, &actor, body["heading"].as_str().unwrap_or_default()).await?,
    ))
}
pub async fn disable_form(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((id, form)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    Ok(Json(requests::revoke_form(&s.db, &actor, &form).await?))
}
pub async fn requests_list(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(id): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    Ok(Json(requests::inbox(&s.db, &actor).await?))
}
pub async fn decide_request(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((id, request)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    let approve = body["approve"]
        .as_bool()
        .ok_or_else(|| DomainError::validation("An approval decision is required"))?;
    Ok(Json(
        requests::decide(&s.db, &actor, &request, approve).await?,
    ))
}
pub async fn team_conversation(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((id, request)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &id).await?;
    Ok(Json(
        requests::conversation(
            &s.db,
            &request,
            requests::Reader::Team(&actor),
            body["message"].as_str(),
        )
        .await?,
    ))
}

pub async fn tab_settings(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((id, tab)): Path<(String, String)>,
) -> ApiResult<Json<verk_services::views_search::TabSettings>> {
    require_session(&s, &headers).await?;
    let actor = authenticate_team(&s, &headers, &id, Role::Guest).await?;
    Ok(Json(
        verk_services::views_search::tab_settings(&s.db, &actor, &tab).await?,
    ))
}
pub async fn update_tab(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((id, tab)): Path<(String, String)>,
    Json(input): Json<verk_services::views_search::TabSettings>,
) -> ApiResult<Json<verk_services::views_search::TabSettings>> {
    require_session(&s, &headers).await?;
    let actor = authenticate_team(&s, &headers, &id, Role::Guest).await?;
    Ok(Json(
        verk_services::views_search::set_tab_settings(&s.db, &actor, &tab, input).await?,
    ))
}

pub async fn desktop_notifications(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team, Role::Guest).await?;
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden("Sign in to access desktop notifications").into());
    }
    Ok(Json(
        verk_services::customers_inbox::desktop_notifications(&services.db, &actor).await?,
    ))
}

pub async fn slack_mappings(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &team).await?;
    Ok(Json(
        json!({"mappings":connectors::slack_mappings(&services.db,&actor).await?,"signingConfigured":services.config.inbound_security.slack_signing_secret.is_some()}),
    ))
}
pub async fn map_slack(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<connectors::SlackMapping>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &team).await?;
    Ok(Json(
        connectors::map_slack_member(&services.db, &actor, input).await?,
    ))
}
pub async fn unmap_slack(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&services, &headers, &team).await?;
    connectors::unmap_slack_member(&services.db, &actor, &id).await?;
    Ok(Json(json!({"removed":true})))
}

pub async fn verify_request_email(
    State(s): State<AppServices>,
    Json(input): Json<StatusInput>,
) -> ApiResult<Json<Value>> {
    crate::rate_limit::check_rate_limit("ask:verify:global", 60, 60000)?;
    let bucket = if input.code.is_some() {
        "check"
    } else {
        "send"
    };
    crate::rate_limit::check_rate_limit(
        &format!(
            "ask:verify:{bucket}:{}",
            verk_domain::sha256_hex(&input.request_id)
        ),
        if input.code.is_some() { 8 } else { 2 },
        600000,
    )?;
    Ok(Json(
        requests::verify_email(
            &s.db,
            &input.request_id,
            &input.status_token,
            input.code.as_deref(),
        )
        .await?,
    ))
}

pub async fn simulate_rule(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::workflow::simulate(&s.db, &actor, &input).await?,
    ))
}
pub async fn order_rules(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(ids): Json<Vec<String>>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    verk_services::workflow::order_automations(&s.db, &actor, &ids).await?;
    Ok(Json(json!({"updated":true})))
}

pub async fn restore_archive(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    bytes: axum::body::Bytes,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    let confirm = headers
        .get("x-verk-restore-sha256")
        .and_then(|h| h.to_str().ok());
    Ok(Json(
        verk_services::import_export::restore::restore(
            &s.db,
            &s.storage,
            &actor,
            bytes.to_vec(),
            confirm,
        )
        .await?,
    ))
}

use verk_services::delegation;
pub async fn delegation_overview(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(delegation::overview(&s.db, &actor).await?))
}
pub async fn delegation_grant(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<delegation::Grant>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(delegation::grant(&s.db, &actor, input).await?))
}
pub async fn delegation_start(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<delegation::Start>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(delegation::start(&s.db, &actor, input).await?))
}
pub async fn delegation_transition(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(input): Json<delegation::Action>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        delegation::transition(&s.db, &actor, &id, input).await?,
    ))
}

pub async fn scan_review(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(input): Json<Approval>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        reviews::scan(&s.db, &actor, &id, &input.expected_head_sha).await?,
    ))
}

pub async fn triage_policy(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(verk_services::triage::policy(&s.db, &actor).await?))
}
pub async fn set_triage_policy(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<verk_services::triage::Policy>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::triage::configure(&s.db, &actor, input).await?,
    ))
}

pub async fn capacity(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::capacity::details(&s.db, &actor, &id).await?,
    ))
}
pub async fn update_capacity(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(input): Json<verk_services::capacity::Edit>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::capacity::update(&s.db, &actor, &id, input).await?,
    ))
}

use verk_services::issues::lifecycle;
pub async fn cleanup(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(lifecycle::preview(&s.db, &actor, None).await?))
}
pub async fn preview_cleanup(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<lifecycle::Policy>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(lifecycle::preview(&s.db, &actor, Some(input)).await?))
}
pub async fn configure_cleanup(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<lifecycle::Policy>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(lifecycle::save(&s.db, &actor, input).await?))
}

use verk_services::dashboards;
pub async fn dashboard(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Guest).await?;
    Ok(Json(dashboards::detail(&s.db, &actor, &id).await?))
}
pub async fn edit_dashboard(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(dashboards::edit(&s.db, &actor, &id, body).await?))
}
pub async fn schedule_dashboard(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        dashboards::subscribe(
            &s.db,
            &actor,
            &id,
            body["cadence"].as_str().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn demand(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    axum::extract::Query(query): axum::extract::Query<verk_services::customers_inbox::DemandFilter>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Member).await?;
    Ok(Json(
        verk_services::customers_inbox::demand(&s.db, &actor, query).await?,
    ))
}

use verk_services::deployments;
pub async fn deployments_list(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(deployments::list(&s.db, &actor, &id).await?))
}
pub async fn deployment_record(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
    Json(body): Json<deployments::Deployment>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        deployments::record(&s.db, &actor, &id, body, s.config.webhook_allow_private).await?,
    ))
}

use verk_services::team_access;
pub async fn team_access_get(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(team_access::get(&s.db, &actor).await?))
}
pub async fn team_access_save(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<team_access::Edit>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(team_access::save(&s.db, &actor, input).await?))
}

pub async fn discover_linear(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::import_export::linear::discover(
            &s.db,
            &actor,
            input["apiKey"].as_str().unwrap_or_default().trim(),
        )
        .await?,
    ))
}
pub async fn import_report(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, id)): Path<(String, String)>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        verk_services::import_export::linear::report(&s.db, &actor, &id).await?,
    ))
}

use verk_services::isolated_runs;
pub async fn isolated_policy_get(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(isolated_runs::get_policy(&s.db, &actor).await?))
}
pub async fn isolated_policy_put(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<isolated_runs::UpdatePolicyInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        isolated_runs::update_policy(&s.db, &actor, input).await?,
    ))
}
pub async fn isolated_runs_list(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(isolated_runs::list_runs(&s.db, &actor).await?))
}
pub async fn isolated_runs_create(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path(team): Path<String>,
    Json(input): Json<isolated_runs::CreateIsolatedRunInput>,
) -> ApiResult<(axum::http::StatusCode, Json<Value>)> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok((
        axum::http::StatusCode::CREATED,
        Json(isolated_runs::create_run(&s.db, &actor, input).await?),
    ))
}
pub async fn isolated_run_validate(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, run_id)): Path<(String, String)>,
    Json(input): Json<isolated_runs::SubmitValidationInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        isolated_runs::submit_validation(&s.db, &actor, &run_id, input).await?,
    ))
}
pub async fn isolated_run_decide(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, run_id)): Path<(String, String)>,
    Json(input): Json<isolated_runs::DecideRunInput>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    Ok(Json(
        isolated_runs::decide_run(&s.db, &actor, &run_id, input).await?,
    ))
}
pub async fn isolated_run_cancel(
    State(s): State<AppServices>,
    headers: HeaderMap,
    Path((team, run_id)): Path<(String, String)>,
    body: Option<Json<Value>>,
) -> ApiResult<Json<Value>> {
    let actor = team_actor(&s, &headers, &team).await?;
    let reason = body.and_then(|Json(v)| {
        v.get("reason")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
    });
    Ok(Json(
        isolated_runs::cancel_run(&s.db, &actor, &run_id, reason).await?,
    ))
}
