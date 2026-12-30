use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::governance::{
    create_dashboard, create_insight_report, create_proposal, list_dashboards,
    list_insight_reports, list_proposals, review_proposal,
};
use verk_services::identity_extra::{
    begin_two_factor, confirm_two_factor, disable_two_factor, list_integration_credentials,
    lookup_customer_progress, register_oauth_client, store_integration_credential,
};
use verk_services::issues_extra::{
    add_issue_link, bulk_update_issues, create_template, delete_comment, list_deleted_issues,
    list_issue_links, list_templates, move_issue_to_team, resolve_comment, set_issue_subscription,
    touch_issue_presence, update_comment, update_label,
};
use verk_services::knowledge_extra::{
    decide_document_review, list_document_revisions, request_document_review,
    resolve_public_share_link, restore_document_revision,
};
use verk_services::planning_extra::{
    advance_cycle, create_project_milestone, create_project_update, evaluate_phase_gate,
    list_project_milestones, list_project_updates, pause_or_resume_cycle, set_cycle_active,
};

use crate::extractors::{ApiResult, authenticate_team, parse_if_match, require_session};

// --- Bulk Issues, Move, Deleted Recovery, Templates, Comments, Labels, Presence, Links ---

pub async fn issues_bulk_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let ids: Vec<String> = body
        .get("issueIds")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let action = body["action"].as_str().unwrap_or("update");
    let patch = body.get("patch").cloned().unwrap_or_else(|| body.clone());
    Ok(Json(
        bulk_update_issues(
            &services.db,
            &actor,
            ids,
            action,
            patch,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn issue_move_post(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let target = body["targetTeamId"].as_str().unwrap_or("");
    Ok(Json(
        move_issue_to_team(
            &services.db,
            &actor,
            &issue_id,
            target,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn deleted_issues_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "issues": list_deleted_issues(&services.db, &actor).await? }),
    ))
}

pub async fn deleted_issue_recover(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    verk_services::issues::recover_tombstone(
        &services.db,
        &actor,
        &issue_id,
        parse_if_match(&headers),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn comment_patch(
    State(services): State<AppServices>,
    Path((team_id, comment_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    if let Some(flag) = body.get("isDecision") {
        let pinned = flag
            .as_bool()
            .filter(|_| body.get("body").is_none())
            .ok_or_else(|| {
                verk_domain::DomainError::validation(
                    "Set isDecision to true or false separately from editing a comment",
                )
            })?;
        let updated_at = body["updatedAt"]
            .as_str()
            .and_then(verk_domain::parse_iso_to_ms)
            .ok_or_else(|| {
                verk_domain::DomainError::validation("The original comment updatedAt is required")
            })?;
        return Ok(Json(
            verk_services::issues_extra::set_comment_decision(
                &services.db,
                &actor,
                &comment_id,
                pinned,
                updated_at,
            )
            .await?,
        ));
    }
    Ok(Json(
        update_comment(
            &services.db,
            &actor,
            &comment_id,
            body["body"].as_str().unwrap_or(""),
        )
        .await?,
    ))
}

pub async fn comment_delete(
    State(services): State<AppServices>,
    Path((team_id, comment_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    delete_comment(&services.db, &actor, &comment_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn comment_resolve_post(
    State(services): State<AppServices>,
    Path((team_id, comment_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let resolved = body
        .get("resolved")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    Ok(Json(
        resolve_comment(&services.db, &actor, &comment_id, resolved).await?,
    ))
}

pub async fn label_patch(
    State(services): State<AppServices>,
    Path((team_id, label_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        update_label(
            &services.db,
            &actor,
            &label_id,
            body.get("name").and_then(|v| v.as_str()),
            body.get("color").and_then(|v| v.as_str()),
            body.get("retired").and_then(|v| v.as_bool()),
        )
        .await?,
    ))
}

pub async fn templates_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "templates": list_templates(&services.db, &actor).await? }),
    ))
}

pub async fn templates_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let tpl = create_template(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Template"),
        body["title"].as_str().unwrap_or(""),
        body["description"].as_str().unwrap_or(""),
        body.get("priority").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "template": tpl }))))
}

pub async fn issue_subscribe_get(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        verk_services::issues_extra::issue_people(&services.db, &actor, &issue_id).await?,
    ))
}

pub async fn issue_link_delete(
    State(services): State<AppServices>,
    Path((team_id, issue_id, link)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    verk_services::issues_extra::remove_issue_link(&services.db, &actor, &issue_id, &link).await?;
    Ok(Json(json!({"deleted":true})))
}

pub async fn issue_subscribe_post(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let sub = body
        .get("subscribed")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    Ok(Json(
        set_issue_subscription(&services.db, &actor, &issue_id, sub).await?,
    ))
}

pub async fn issue_presence_post(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "viewers": touch_issue_presence(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn issue_links_list(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "links": list_issue_links(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn issue_links_create(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let link = add_issue_link(
        &services.db,
        &actor,
        &issue_id,
        body["url"].as_str().unwrap_or(""),
        body.get("title").and_then(|v| v.as_str()),
        body.get("kind").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "link": link }))))
}

// --- Cycle Lifecycle, Project Milestones & Updates, Phase Gates ---

pub async fn cycle_activate_post(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        set_cycle_active(
            &services.db,
            &actor,
            &cycle_id,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn cycle_pause_post(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        pause_or_resume_cycle(
            &services.db,
            &actor,
            &cycle_id,
            true,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn cycle_resume_post(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        pause_or_resume_cycle(
            &services.db,
            &actor,
            &cycle_id,
            false,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn cycle_advance_post(
    State(services): State<AppServices>,
    Path((team_id, cycle_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        advance_cycle(
            &services.db,
            &actor,
            &cycle_id,
            services.config.webhook_allow_private,
        )
        .await?,
    ))
}

pub async fn project_milestones_list(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "milestones": list_project_milestones(&services.db, &actor, &project_id).await? }),
    ))
}

pub async fn project_milestones_create(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let ms = create_project_milestone(
        &services.db,
        &actor,
        &project_id,
        body["name"].as_str().unwrap_or("Milestone"),
        body.get("targetDate").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "milestone": ms }))))
}

pub async fn project_updates_list(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "updates": list_project_updates(&services.db, &actor, &project_id).await? }),
    ))
}

pub async fn project_updates_create(
    State(services): State<AppServices>,
    Path((team_id, project_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let upd = create_project_update(
        &services.db,
        &actor,
        &project_id,
        body["body"].as_str().unwrap_or(""),
        body.get("health").and_then(|v| v.as_str()),
        services.config.webhook_allow_private,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "update": upd }))))
}

pub async fn phase_evaluate_get(
    State(services): State<AppServices>,
    Path((team_id, phase_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        evaluate_phase_gate(&services.db, &actor, &phase_id).await?,
    ))
}

// --- Knowledge Revisions, Reviews, Public Share ---

pub async fn document_revisions_list(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "revisions": list_document_revisions(&services.db, &actor, &doc_id).await? }),
    ))
}

pub async fn document_revision_restore(
    State(services): State<AppServices>,
    Path((team_id, doc_id, revision_id)): Path<(String, String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let expected_revision = parse_if_match(&headers).ok_or_else(|| {
        verk_domain::DomainError::validation("If-Match is required to restore a document revision")
    })?;
    Ok(Json(
        restore_document_revision(
            &services.db,
            &actor,
            &doc_id,
            &revision_id,
            expected_revision,
        )
        .await?,
    ))
}

pub async fn document_review_request(
    State(services): State<AppServices>,
    Path((team_id, doc_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let reviewers: Vec<String> = body
        .get("reviewerIds")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let rev = request_document_review(
        &services.db,
        &actor,
        &doc_id,
        reviewers,
        body.get("note").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(rev)))
}

pub async fn document_review_decide(
    State(services): State<AppServices>,
    Path((team_id, doc_id, review_id)): Path<(String, String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        decide_document_review(
            &services.db,
            &actor,
            &doc_id,
            &review_id,
            body["decision"].as_str().unwrap_or_default(),
            body.get("note").and_then(|v| v.as_str()),
        )
        .await?,
    ))
}

pub async fn public_share_get(
    State(services): State<AppServices>,
    Path(token): Path<String>,
) -> ApiResult<Response> {
    Ok((
        [(header::CACHE_CONTROL, "private, no-store")],
        Json(resolve_public_share_link(&services.db, &token).await?),
    )
        .into_response())
}

pub async fn public_customer_progress_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let token = body["token"].as_str().unwrap_or("");
    if let Some(value) = body["updatesEnabled"].as_bool() {
        return Ok(Json(
            verk_services::identity_extra::progress(&services.db, token, Some(value)).await?,
        ));
    }
    Ok(Json(lookup_customer_progress(&services.db, token).await?))
}

// --- 2FA, OAuth DCR, Credentials Vault, Governance, Dashboards & Reports ---

pub async fn two_factor_begin(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(begin_two_factor(&services.db, &auth.principal).await?))
}

pub async fn two_factor_confirm(
    State(services): State<AppServices>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(
        confirm_two_factor(
            &services.db,
            &auth.principal,
            body["code"].as_str().unwrap_or(""),
        )
        .await?,
    ))
}

pub async fn two_factor_disable(
    State(services): State<AppServices>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    disable_two_factor(&services.db, &auth.principal).await?;
    Ok(Json(json!({ "disabled": true })))
}

pub async fn oauth_register_post(
    State(services): State<AppServices>,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let name = body["client_name"].as_str().unwrap_or("MCP Client");
    let uris: Vec<String> = body
        .get("redirect_uris")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let registered = register_oauth_client(&services.db, name, uris).await?;
    Ok((StatusCode::CREATED, Json(registered)))
}

pub async fn credentials_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        json!({ "credentials": list_integration_credentials(&services.db, &actor).await? }),
    ))
}

pub async fn credentials_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let cred = store_integration_credential(
        &services.db,
        &services.secrets,
        &actor,
        body["provider"].as_str().unwrap_or("custom"),
        body["name"].as_str().unwrap_or("Credential"),
        body["secret"].as_str().unwrap_or(""),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(cred)))
}

#[derive(Deserialize)]
pub struct ProposalQuery {
    pub status: Option<String>,
}

pub async fn proposals_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(q): Query<ProposalQuery>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(json!({
        "proposals": list_proposals(&services.db, &actor, q.status.as_deref()).await?
    })))
}

pub async fn proposals_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let prop = create_proposal(
        &services.db,
        &actor,
        body["kind"].as_str().unwrap_or("issue.update"),
        body.get("payload").cloned().unwrap_or_else(|| json!({})),
        body.get("reason").and_then(|v| v.as_str()),
        body.get("baseRevision").and_then(|v| v.as_i64()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(prop)))
}

pub async fn proposal_review_patch(
    State(services): State<AppServices>,
    Path((team_id, proposal_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        review_proposal(
            &services.db,
            &actor,
            &proposal_id,
            body["decision"].as_str().unwrap_or_default(),
        )
        .await?,
    ))
}

pub async fn insight_reports_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "reports": list_insight_reports(&services.db, &actor).await? }),
    ))
}

pub async fn insight_reports_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let rep = create_insight_report(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Report"),
        body["measure"].as_str().unwrap_or("count"),
        body["dimension"].as_str().unwrap_or("status"),
        body.get("filter").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(rep)))
}

pub async fn dashboards_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "dashboards": list_dashboards(&services.db, &actor).await? }),
    ))
}

pub async fn dashboards_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let dash = create_dashboard(
        &services.db,
        &actor,
        body["name"].as_str().unwrap_or("Dashboard"),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(dash)))
}

pub async fn document_links(
    State(services): State<AppServices>,
    Path((team, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(change): Json<verk_services::knowledge::LinkChange>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team, Role::Member).await?;
    let revision = parse_if_match(&headers).ok_or_else(|| {
        verk_domain::DomainError::validation("If-Match is required for link changes")
    })?;
    Ok(Json(
        json!({"document":verk_services::knowledge::change_link(&services.db,&actor,&id,revision,change).await?}),
    ))
}
pub async fn document_markdown(
    State(services): State<AppServices>,
    Path((team, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Response> {
    let actor = authenticate_team(&services, &headers, &team, Role::Guest).await?;
    let content = verk_services::knowledge::export_document(&services.db, &actor, &id).await?;
    Ok((
        [
            (header::CONTENT_TYPE, "text/markdown; charset=utf-8"),
            (header::CACHE_CONTROL, "private, no-store"),
            (
                header::CONTENT_DISPOSITION,
                "attachment; filename=document.md",
            ),
        ],
        content,
    )
        .into_response())
}

#[derive(Deserialize)]
pub struct MemoryQuery {
    issue: Option<String>,
}

pub async fn memory_list(
    State(s): State<AppServices>,
    Path(team): Path<String>,
    headers: HeaderMap,
    Query(q): Query<MemoryQuery>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Member).await?;
    Ok(Json(
        verk_services::memory::list(&s.db, &actor, q.issue.as_deref()).await?,
    ))
}
pub async fn memory_propose(
    State(s): State<AppServices>,
    Path(team): Path<String>,
    headers: HeaderMap,
    Json(body): Json<verk_services::memory::Proposal>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Member).await?;
    Ok(Json(
        verk_services::memory::propose(&s.db, &actor, body).await?,
    ))
}
pub async fn memory_review(
    State(s): State<AppServices>,
    Path((team, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<verk_services::memory::Review>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Admin).await?;
    Ok(Json(
        verk_services::memory::review(&s.db, &actor, &id, body).await?,
    ))
}
pub async fn memory_plan(
    State(s): State<AppServices>,
    Path(team): Path<String>,
    headers: HeaderMap,
    Json(body): Json<verk_services::memory::Plan>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Member).await?;
    Ok(Json(
        verk_services::memory::plan(&s.db, &actor, body).await?,
    ))
}
pub async fn memory_apply(
    State(s): State<AppServices>,
    Path((team, id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<verk_services::memory::Review>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&s, &headers, &team, Role::Admin).await?;
    Ok(Json(
        verk_services::memory::apply_plan(
            &s.db,
            &actor,
            &id,
            &body.action,
            s.config.webhook_allow_private,
        )
        .await?,
    ))
}
