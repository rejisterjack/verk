use axum::Json;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_domain::Role;
use verk_services::AppServices;
use verk_services::jobs::{EnqueueJobInput, enqueue_job};
use verk_services::phase4_areas1_4::{
    accept_team_invite, accept_workspace_invite, create_triage_rule, delete_attachment,
    delete_draft_checked, delete_relation, delete_team, get_workspace, invite_workspace_member,
    leave_team, list_sub_issues, list_triage_rules, list_workspace_invites, list_workspace_members,
    publish_draft_checked, remove_workspace_member, reorder_workflow_statuses,
    resend_workspace_invite, revoke_team_invite, revoke_workspace_invite, update_workflow_status,
    update_workspace_member_role,
};
use verk_services::teams::{CreateTeamInput, create_team};
use verk_services::views_search::{list_my_issues, search_index_health, update_view};

use crate::extractors::{ApiResult, authenticate_team, require_session};

// Area 1
pub async fn invite_accept_post(
    State(services): State<AppServices>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(
        accept_team_invite(&services.db, &auth.principal, &token).await?,
    ))
}

pub async fn invite_revoke_delete(
    State(services): State<AppServices>,
    Path((team_id, invite_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    revoke_team_invite(&services.db, &actor, &invite_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn team_leave_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    leave_team(&services.db, &actor).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn team_delete(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Owner).await?;
    delete_team(&services.db, &actor, body["confirm"].as_str().unwrap_or("")).await?;
    Ok(Json(json!({ "deleted": true })))
}

pub async fn workspace_members_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(json!({
        "members": list_workspace_members(&services.db, &auth.principal, &workspace_id).await?
    })))
}

pub async fn workspace_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(json!({
        "workspace": get_workspace(&services.db, &auth.principal, &workspace_id).await?
    })))
}

pub async fn workspace_teams_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let workspace = get_workspace(&services.db, &auth.principal, &workspace_id).await?;
    Ok(Json(json!({
        "teams": workspace.get("teams").cloned().unwrap_or_else(|| json!([]))
    })))
}

pub async fn workspace_teams_post(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(mut input): Json<CreateTeamInput>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = require_session(&services, &headers).await?;
    input.workspace_id = Some(workspace_id);
    let team = create_team(&services.db, &auth.principal, input).await?;
    Ok((StatusCode::CREATED, Json(json!({ "team": team }))))
}

pub async fn workspace_invites_get(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(json!({
        "invites": list_workspace_invites(&services.db, &auth.principal, &workspace_id).await?
    })))
}

pub async fn workspace_invites_post(
    State(services): State<AppServices>,
    Path(workspace_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let auth = require_session(&services, &headers).await?;
    let role: Role = body
        .get("role")
        .and_then(Value::as_str)
        .unwrap_or("MEMBER")
        .parse()?;
    let invite = invite_workspace_member(
        &services.db,
        &auth.principal,
        &workspace_id,
        body.get("email").and_then(Value::as_str).unwrap_or(""),
        role,
    )
    .await?;
    Ok((StatusCode::CREATED, Json(invite)))
}

pub async fn workspace_invite_resend_post(
    State(services): State<AppServices>,
    Path((workspace_id, invite_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(
        resend_workspace_invite(&services.db, &auth.principal, &workspace_id, &invite_id).await?,
    ))
}

pub async fn workspace_invite_delete(
    State(services): State<AppServices>,
    Path((workspace_id, invite_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    revoke_workspace_invite(&services.db, &auth.principal, &workspace_id, &invite_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn workspace_invite_accept_post(
    State(services): State<AppServices>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    Ok(Json(
        accept_workspace_invite(&services.db, &auth.principal, &token).await?,
    ))
}

fn membership_revision(headers: &HeaderMap) -> ApiResult<Option<i64>> {
    let revision = crate::extractors::parse_if_match(headers);
    if headers.contains_key("if-match") && !revision.is_some_and(|v| v > 0) {
        return Err(verk_domain::DomainError::validation("Invalid membership revision").into());
    }
    Ok(revision)
}

pub async fn workspace_member_patch(
    State(services): State<AppServices>,
    Path((workspace_id, membership_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    let role = body
        .get("role")
        .and_then(Value::as_str)
        .ok_or_else(|| verk_domain::DomainError::validation("role is required"))?
        .parse::<Role>()?;
    update_workspace_member_role(
        &services.db,
        &auth.principal,
        &workspace_id,
        &membership_id,
        membership_revision(&headers)?,
        role,
        body.get("transferOwnership")
            .map(|v| {
                v.as_bool().ok_or_else(|| {
                    verk_domain::DomainError::validation(
                        "Expected a boolean transferOwnership flag",
                    )
                })
            })
            .transpose()?
            .unwrap_or(false),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn workspace_member_delete(
    State(services): State<AppServices>,
    Path((workspace_id, membership_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let auth = require_session(&services, &headers).await?;
    remove_workspace_member(
        &services.db,
        &auth.principal,
        &workspace_id,
        &membership_id,
        membership_revision(&headers)?,
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

// Area 2
pub async fn sub_issues_get(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    Ok(Json(
        json!({ "subIssues": list_sub_issues(&services.db, &actor, &issue_id).await? }),
    ))
}

pub async fn relation_delete(
    State(services): State<AppServices>,
    Path((team_id, relation_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_relation(&services.db, &actor, &relation_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn attachment_delete(
    State(services): State<AppServices>,
    Path((team_id, attachment_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_attachment(&services.db, &actor, &attachment_id).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn draft_delete(
    State(services): State<AppServices>,
    Path((team_id, draft_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    delete_draft_checked(
        &services.db,
        &actor,
        &draft_id,
        crate::extractors::parse_if_match(&headers),
    )
    .await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn draft_publish_post(
    State(services): State<AppServices>,
    Path((team_id, draft_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let issue = publish_draft_checked(
        &services.db,
        &actor,
        &draft_id,
        services.config.webhook_allow_private,
        crate::extractors::parse_if_match(&headers),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "issue": issue }))))
}

pub async fn issue_schedule_get(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        verk_services::schedules::list(&services.db, &actor, &issue_id).await?,
    ))
}

pub async fn issue_schedule_post(
    State(services): State<AppServices>,
    Path((team_id, issue_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    let value = verk_services::schedules::change(&services.db, &actor, &issue_id, &body).await?;
    Ok((
        if body.get("action").is_some() {
            StatusCode::OK
        } else {
            StatusCode::CREATED
        },
        Json(value),
    ))
}

// Area 3
pub async fn workflow_patch(
    State(services): State<AppServices>,
    Path((team_id, status_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        update_workflow_status(
            &services.db,
            &actor,
            &status_id,
            body.get("name").and_then(|v| v.as_str()),
            body.get("color").and_then(|v| v.as_str()),
            body.get("isDefault").and_then(|v| v.as_bool()),
        )
        .await?,
    ))
}

pub async fn workflow_reorder_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let ids: Vec<String> = body
        .get("statusIds")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(ToOwned::to_owned))
                .collect()
        })
        .unwrap_or_default();
    reorder_workflow_statuses(&services.db, &actor, ids).await?;
    Ok(Json(json!({ "ok": true })))
}

pub async fn triage_rules_list(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        json!({ "rules": list_triage_rules(&services.db, &actor).await? }),
    ))
}

pub async fn triage_rules_create(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let rule = create_triage_rule(
        &services.db,
        &actor,
        body["titleContains"].as_str().unwrap_or(""),
        body.get("setStatus").and_then(|v| v.as_str()),
        body.get("setAssigneeId").and_then(|v| v.as_str()),
    )
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "rule": rule }))))
}

// Area 4
#[derive(Deserialize)]
pub struct MyIssuesQuery {
    pub workspace: Option<bool>,
    pub tab: Option<String>,
    pub open: Option<bool>,
    pub unread: Option<bool>,
    pub page: Option<i64>,
}

pub async fn my_issues_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    Query(q): Query<MyIssuesQuery>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Guest).await?;
    let tab = q.tab.as_deref().unwrap_or("assigned");
    Ok(Json(
        list_my_issues(
            &services.db,
            q.workspace.unwrap_or(false),
            &actor,
            tab,
            q.open.unwrap_or(false),
            q.unread.unwrap_or(false),
            q.page.unwrap_or(0),
        )
        .await?,
    ))
}

pub async fn view_patch(
    State(services): State<AppServices>,
    Path((team_id, view_id)): Path<(String, String)>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Member).await?;
    Ok(Json(
        update_view(
            &services.db,
            &actor,
            &view_id,
            body.get("name").and_then(|v| v.as_str()),
            body.get("filter").cloned(),
            body.get("layout").and_then(|v| v.as_str()),
            body.get("pinned").and_then(|v| v.as_bool()),
            body.get("shared").and_then(|v| v.as_bool()),
        )
        .await?,
    ))
}

pub async fn search_reindex_post(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<(StatusCode, Json<Value>)> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    let job_id = enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "search.reindex_team".to_string(),
            payload: json!({ "teamId": actor.team_id }),
            team_id: Some(actor.team_id),
            workspace_id: Some(actor.workspace_id),
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: None,
        },
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(json!({ "jobId": job_id }))))
}

pub async fn search_reindex_get(
    State(services): State<AppServices>,
    Path(team_id): Path<String>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let actor = authenticate_team(&services, &headers, &team_id, Role::Admin).await?;
    Ok(Json(
        search_index_health(&services.db, &actor.team_id).await?,
    ))
}
