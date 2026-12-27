use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_domain::{DomainError, Principal, Role, TeamActor};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user};
use verk_services::phase_templates::{
    CreatePhaseTemplateInput, PhaseTemplatePhaseInput, UpdatePhaseTemplateInput,
    create_phase_template, delete_phase_template, instantiate_phase_template, list_phase_templates,
    update_phase_template,
};
use verk_services::phase4_areas1_4::accept_team_invite;
use verk_services::planning::{create_project, create_project_phase, list_project_phases};
use verk_services::planning_extra::{add_phase_requirement, transition_phase_checked};
use verk_services::teams::{CreateTeamInput, TeamSummary, create_team, invite_team_member};

fn actor(principal: &Principal, team: &TeamSummary, role: Role) -> TeamActor {
    TeamActor {
        principal: principal.clone(),
        workspace_id: team.workspace_id.clone(),
        team_id: team.id.clone(),
        team_slug: team.slug.clone(),
        team_key: team.key.clone(),
        role,
        guest_project_ids: Vec::new(),
    }
}

async fn create_test_team(
    services: &AppServices,
    principal: &Principal,
    name: &str,
    key: &str,
    workspace_id: Option<String>,
) -> TeamSummary {
    create_team(
        &services.db,
        principal,
        CreateTeamInput {
            name: name.to_string(),
            slug: None,
            key: Some(key.to_string()),
            workspace_id,
        },
    )
    .await
    .unwrap()
}

async fn create_test_project(services: &AppServices, actor: &TeamActor, name: &str) -> String {
    create_project(&services.db, actor, name, None, None, None, None, false)
        .await
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let request = if let Some(body) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or(value).to_string());
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, cookie, body)
}

async fn register_http_owner(app: &axum::Router) -> String {
    let (status, cookie, body) = call(
        app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(json!({
            "name": "HTTP Planning Owner",
            "email": "planning-http-owner@verk.local",
            "password": "password123"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    cookie.unwrap()
}

async fn create_http_team(app: &axum::Router, cookie: &str, name: &str, key: &str) -> String {
    let (status, _, body) = call(
        app,
        "POST",
        "/api/teams",
        Some(cookie),
        &[],
        Some(json!({ "name": name, "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["team"]["id"].as_str().unwrap().to_string()
}

async fn create_http_project(
    app: &axum::Router,
    cookie: &str,
    team_id: &str,
    name: &str,
) -> String {
    let (status, _, body) = call(
        app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(cookie),
        &[],
        Some(json!({ "name": name })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["project"]["id"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn phase_template_crud_is_workspace_scoped_and_instantiation_is_atomic_deep_copy() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let owner_auth = register_user(
        &services.db,
        "Owner",
        "planning-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let owner = authenticate_session(&services.db, &owner_auth.session_token)
        .await
        .unwrap();
    let team_a = create_test_team(&services, &owner, "Team A", "TMA", None).await;
    let team_b = create_test_team(
        &services,
        &owner,
        "Team B",
        "TMB",
        Some(team_a.workspace_id.clone()),
    )
    .await;
    let actor_a = actor(&owner, &team_a, Role::Owner);
    let actor_b = actor(&owner, &team_b, Role::Owner);
    let project_a = create_test_project(&services, &actor_a, "Project A").await;

    let member_auth = register_user(
        &services.db,
        "Member",
        "planning-member@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let member = authenticate_session(&services.db, &member_auth.session_token)
        .await
        .unwrap();
    let invite = invite_team_member(&services.db, &actor_a, &member.email, Role::Member)
        .await
        .unwrap();
    accept_team_invite(&services.db, &member, invite["token"].as_str().unwrap())
        .await
        .unwrap();

    let denied = create_phase_template(
        &services.db,
        &member,
        &team_a.workspace_id,
        CreatePhaseTemplateInput {
            name: "Member template".to_string(),
            description: String::new(),
            phases: vec![PhaseTemplatePhaseInput {
                name: "Build".to_string(),
                goal: String::new(),
            }],
        },
    )
    .await;
    assert!(matches!(denied, Err(DomainError::Forbidden(_))));

    let invalid = create_phase_template(
        &services.db,
        &owner,
        &team_a.workspace_id,
        CreatePhaseTemplateInput {
            name: "Empty".to_string(),
            description: String::new(),
            phases: Vec::new(),
        },
    )
    .await;
    assert!(matches!(invalid, Err(DomainError::Validation(_))));

    let template = create_phase_template(
        &services.db,
        &owner,
        &team_a.workspace_id,
        CreatePhaseTemplateInput {
            name: "Delivery".to_string(),
            description: "Standard delivery".to_string(),
            phases: vec![
                PhaseTemplatePhaseInput {
                    name: "Build".to_string(),
                    goal: "Working software".to_string(),
                },
                PhaseTemplatePhaseInput {
                    name: "Launch".to_string(),
                    goal: "Available to users".to_string(),
                },
            ],
        },
    )
    .await
    .unwrap();
    let template_id = template["id"].as_str().unwrap().to_string();
    assert_eq!(
        list_phase_templates(&services.db, &member, &team_a.workspace_id)
            .await
            .unwrap()
            .len(),
        1
    );

    let cross_team =
        instantiate_phase_template(&services.db, &actor_b, &project_a, &template_id, false).await;
    assert!(matches!(cross_team, Err(DomainError::NotFound(_))));
    assert!(
        list_project_phases(&services.db, &actor_a, &project_a)
            .await
            .unwrap()
            .is_empty()
    );

    let instantiated =
        instantiate_phase_template(&services.db, &actor_a, &project_a, &template_id, false)
            .await
            .unwrap();
    assert_eq!(instantiated["phaseIds"].as_array().unwrap().len(), 2);

    update_phase_template(
        &services.db,
        &owner,
        &team_a.workspace_id,
        &template_id,
        UpdatePhaseTemplateInput {
            name: Some("Delivery v2".to_string()),
            description: None,
            phases: Some(vec![PhaseTemplatePhaseInput {
                name: "Replacement".to_string(),
                goal: "Does not mutate copies".to_string(),
            }]),
        },
    )
    .await
    .unwrap();
    delete_phase_template(&services.db, &owner, &team_a.workspace_id, &template_id)
        .await
        .unwrap();

    let copied = list_project_phases(&services.db, &actor_a, &project_a)
        .await
        .unwrap();
    assert_eq!(copied.len(), 2);
    assert_eq!(copied[0]["name"], "Build");
    assert_eq!(copied[1]["name"], "Launch");

    let invalid_after_copy = create_phase_template(
        &services.db,
        &owner,
        &team_a.workspace_id,
        CreatePhaseTemplateInput {
            name: "Invalid copy".to_string(),
            description: String::new(),
            phases: vec![PhaseTemplatePhaseInput {
                name: "  ".to_string(),
                goal: String::new(),
            }],
        },
    )
    .await;
    assert!(matches!(
        invalid_after_copy,
        Err(DomainError::Validation(_))
    ));
    assert_eq!(
        list_project_phases(&services.db, &actor_a, &project_a)
            .await
            .unwrap()
            .len(),
        2
    );
}

#[tokio::test]
async fn phase_gate_rejects_cross_team_stale_invalid_and_unauthorized_override() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let auth = register_user(
        &services.db,
        "Owner",
        "gate-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team_a = create_test_team(&services, &principal, "Gate A", "GTA", None).await;
    let team_b = create_test_team(
        &services,
        &principal,
        "Gate B",
        "GTB",
        Some(team_a.workspace_id.clone()),
    )
    .await;
    let owner_a = actor(&principal, &team_a, Role::Owner);
    let member_a = actor(&principal, &team_a, Role::Member);
    let owner_b = actor(&principal, &team_b, Role::Owner);
    let project_id = create_test_project(&services, &owner_a, "Gated project").await;
    let phase = create_project_phase(&services.db, &owner_a, &project_id, "Release gate", None)
        .await
        .unwrap();
    let phase_id = phase["id"].as_str().unwrap();

    let invalid = transition_phase_checked(
        &services.db,
        &owner_a,
        phase_id,
        "UNKNOWN",
        Some(0),
        false,
        None,
        false,
    )
    .await;
    assert!(matches!(invalid, Err(DomainError::Validation(_))));

    let stale = transition_phase_checked(
        &services.db,
        &owner_a,
        phase_id,
        "ACTIVE",
        Some(99),
        false,
        None,
        false,
    )
    .await;
    assert!(matches!(
        stale,
        Err(DomainError::Conflict {
            current_revision: Some(0),
            ..
        })
    ));

    let cross_team = transition_phase_checked(
        &services.db,
        &owner_b,
        phase_id,
        "ACTIVE",
        Some(0),
        false,
        None,
        false,
    )
    .await;
    assert!(matches!(cross_team, Err(DomainError::NotFound(_))));

    add_phase_requirement(
        &services.db,
        &owner_a,
        phase_id,
        "EVIDENCE",
        "Security signoff",
        None,
        Some(0),
    )
    .await
    .unwrap();

    let blocked = transition_phase_checked(
        &services.db,
        &owner_a,
        phase_id,
        "COMPLETED",
        Some(1),
        false,
        None,
        false,
    )
    .await;
    assert!(matches!(blocked, Err(DomainError::Conflict { .. })));

    let member_override = transition_phase_checked(
        &services.db,
        &member_a,
        phase_id,
        "COMPLETED",
        Some(1),
        true,
        Some("Emergency release"),
        false,
    )
    .await;
    assert!(matches!(member_override, Err(DomainError::Forbidden(_))));

    let missing_reason = transition_phase_checked(
        &services.db,
        &owner_a,
        phase_id,
        "COMPLETED",
        Some(1),
        true,
        None,
        false,
    )
    .await;
    assert!(matches!(missing_reason, Err(DomainError::Validation(_))));

    let completed = transition_phase_checked(
        &services.db,
        &owner_a,
        phase_id,
        "COMPLETED",
        Some(1),
        true,
        Some("Emergency release approved by owner"),
        false,
    )
    .await
    .unwrap();
    assert_eq!(completed["status"], "COMPLETED");
    assert_eq!(completed["revision"], 2);
}

#[tokio::test]
async fn planning_http_routes_reject_stale_and_cross_team_writes_and_require_override_reason() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let cookie = register_http_owner(&app).await;
    let team_a = create_http_team(&app, &cookie, "HTTP Planning A", "HPA").await;
    let team_b = create_http_team(&app, &cookie, "HTTP Planning B", "HPB").await;
    let project_id = create_http_project(&app, &cookie, &team_a, "HTTP gated project").await;

    let (status, _, body) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_b}/projects/{project_id}"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({ "summary": "must not cross teams" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_b}/issues"),
        Some(&cookie),
        &[],
        Some(json!({ "title": "Other team's issue" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let other_team_issue_id = body["issue"]["id"].as_str().unwrap();

    let (status, _, body) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_a}/projects/{project_id}"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "99")],
        Some(json!({ "summary": "stale" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["currentRevision"], 0);

    let (status, _, body) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_a}/projects/{project_id}"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({ "summary": "revision guarded" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["revision"], 1);

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/projects/{project_id}/phases"),
        Some(&cookie),
        &[],
        Some(json!({ "name": "HTTP release gate" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let phase_id = body["phase"]["id"].as_str().unwrap();

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_b}/phases/{phase_id}/requirements"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({ "type": "EVIDENCE", "label": "wrong team" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phases/{phase_id}/requirements"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({
            "type": "ISSUE",
            "label": "Cross-team raw issue ID",
            "issueId": other_team_issue_id
        })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phases/{phase_id}/requirements"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({ "type": "EVIDENCE", "label": "Security signoff" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["phaseRevision"], 1);
    let requirement_id = body["id"].as_str().unwrap();

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_b}/phase-requirements/{requirement_id}/satisfy"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "1")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phase-requirements/{requirement_id}/satisfy"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["currentRevision"], 1);

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phases/{phase_id}/transition"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "0")],
        Some(json!({
            "to": "COMPLETED",
            "override": true,
            "overrideReason": "approved"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["currentRevision"], 1);

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phases/{phase_id}/transition"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "1")],
        Some(json!({ "to": "COMPLETED", "override": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    let (status, _, body) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_a}/phases/{phase_id}/transition"),
        Some(&cookie),
        &[(header::IF_MATCH.as_str(), "1")],
        Some(json!({
            "to": "COMPLETED",
            "override": true,
            "overrideReason": "Emergency release approved by owner"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "COMPLETED");
    assert_eq!(body["revision"], 2);
}

#[tokio::test]
async fn initiative_patch_matches_persisted_schema_and_preserves_omitted_fields() {
    let app = build_router(AppServices::initialize_in_memory().await.unwrap());
    let cookie = register_http_owner(&app).await;
    let team = create_http_team(&app, &cookie, "Portfolio", "PORT").await;
    let other = create_http_team(&app, &cookie, "Outside", "OUT").await;
    let base = format!("/api/teams/{team}/initiatives");
    let (status, _, created) = call(
        &app,
        "POST",
        &base,
        Some(&cookie),
        &[],
        Some(json!({"name":"Original"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let id = created["initiative"]["id"].as_str().unwrap();
    let url = format!("{base}/{id}");
    let date = "2028-01-03T00:00:00.000Z";
    let (status, _, body) = call(
        &app,
        "PATCH",
        &url,
        Some(&cookie),
        &[],
        Some(json!({"health":"AT_RISK","targetDate":date})),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["initiative"]["name"], "Original");
    for bad in [
        json!({"name":"changed","health":"DONE"}),
        json!({"targetDate":true}),
        json!({"name":"  "}),
        json!({"status":"DONE"}),
        json!({}),
    ] {
        assert_eq!(
            call(&app, "PATCH", &url, Some(&cookie), &[], Some(bad))
                .await
                .0,
            StatusCode::BAD_REQUEST
        );
    }
    assert_eq!(
        call(
            &app,
            "PATCH",
            &format!("/api/teams/{other}/initiatives/{id}"),
            Some(&cookie),
            &[],
            Some(json!({"name":"Other"}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (_, _, list) = call(&app, "GET", &base, Some(&cookie), &[], None).await;
    let record = &list["initiatives"][0];
    assert_eq!(record["name"], "Original");
    assert_eq!(record["health"], "AT_RISK");
    assert_eq!(record["targetDate"], date);
    let (_, _, body) = call(
        &app,
        "PATCH",
        &url,
        Some(&cookie),
        &[],
        Some(json!({"name":" Updated ","targetDate":null})),
    )
    .await;
    assert_eq!(body["initiative"]["name"], "Updated");
    assert_eq!(body["initiative"]["health"], "AT_RISK");
    assert!(body["initiative"]["targetDate"].is_null());
}

#[tokio::test]
async fn reporting_windows_are_validated_on_both_routes() {
    let app = build_router(AppServices::initialize_in_memory().await.unwrap());
    let cookie = register_http_owner(&app).await;
    let team = create_http_team(&app, &cookie, "Reports", "REP").await;
    for path in ["analytics", "flow"] {
        let uri = format!("/api/teams/{team}/{path}");
        let (status, _, data) = call(
            &app,
            "GET",
            &format!("{uri}?days=7&through=2026-08-07T23:59:59.999Z"),
            Some(&cookie),
            &[],
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{data}");
        assert_eq!(data["window"]["from"], "2026-08-01T00:00:00.000Z");
        for query in ["days=0", "days=3661", "through=bad"] {
            assert_eq!(
                call(
                    &app,
                    "GET",
                    &format!("{uri}?{query}"),
                    Some(&cookie),
                    &[],
                    None
                )
                .await
                .0,
                StatusCode::BAD_REQUEST
            );
        }
    }
}
