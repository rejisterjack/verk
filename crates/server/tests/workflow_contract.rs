use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    let request = if let Some(body) = body {
        request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    } else {
        request.body(Body::empty()).unwrap()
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

async fn register(app: &axum::Router, email: &str) -> String {
    let (status, cookie, _) = call(
        app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({ "name": email, "email": email, "password": "password123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    cookie.unwrap()
}

#[tokio::test]
async fn workflow_reorder_and_delete_are_exact_team_scoped_migrations() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "workflow-owner@test.dev").await;

    let (status, _, created) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&owner),
        Some(json!({ "name": "Workflow Alpha", "key": "ALP" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let team_id = created["team"]["id"].as_str().unwrap();
    let workspace_id = created["team"]["workspaceId"].as_str().unwrap();

    let (status, _, workflow) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/workflow"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let statuses = workflow["statuses"].as_array().unwrap();
    let todo_id = statuses
        .iter()
        .find(|status| status["key"] == "todo")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();
    let all_ids: Vec<String> = statuses
        .iter()
        .map(|status| status["id"].as_str().unwrap().to_string())
        .collect();

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/workflow/reorder"),
        Some(&owner),
        Some(json!({ "statusIds": &all_ids[..all_ids.len() - 1] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let mut reversed = all_ids.clone();
    reversed.reverse();
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/workflow/reorder"),
        Some(&owner),
        Some(json!({ "statusIds": reversed })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, custom) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/workflow"),
        Some(&owner),
        Some(json!({ "name": "Ready", "type": "unstarted" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let custom_id = custom["status"]["id"].as_str().unwrap();
    let (status, _, issue) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner),
        Some(json!({
            "title": "Migrate status safely",
            "status": "TODO",
            "workflowStatusId": custom_id
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let issue_id = issue["issue"]["id"].as_str().unwrap();

    let (status, _, other_team) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&owner),
        Some(json!({ "name": "Workflow Beta", "key": "BET", "workspaceId": workspace_id })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{other_team}");
    let other_team_id = other_team["team"]["id"].as_str().unwrap();
    let (_, _, other_workflow) = call(
        &app,
        "GET",
        &format!("/api/teams/{other_team_id}/workflow"),
        Some(&owner),
        None,
    )
    .await;
    let other_todo_id = other_workflow["statuses"]
        .as_array()
        .unwrap()
        .iter()
        .find(|status| status["key"] == "todo")
        .unwrap()["id"]
        .as_str()
        .unwrap();

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        Some(&owner),
        Some(json!({ "workflowStatusId": other_todo_id, "revision": 0 })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/workflow/{custom_id}?moveTo={other_todo_id}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/workflow/{custom_id}?moveTo={todo_id}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, issue) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(issue["issue"]["workflowStatusId"], todo_id);
    assert_eq!(issue["issue"]["revision"], 1);
}

#[tokio::test]
async fn workflow_mutations_require_admin_and_reject_cross_team_ids() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "workflow-owner2@test.dev").await;
    let member = register(&app, "workflow-member@test.dev").await;
    let (_, _, created) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&owner),
        Some(json!({ "name": "Roles" })),
    )
    .await;
    let team_id = created["team"]["id"].as_str().unwrap();
    let (_, _, invite) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/invites"),
        Some(&owner),
        Some(json!({ "email": "workflow-member@test.dev", "role": "MEMBER" })),
    )
    .await;
    let token = invite["token"].as_str().unwrap();
    let (_, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&member),
        None,
    )
    .await;

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/workflow"),
        Some(&member),
        Some(json!({ "name": "Forbidden", "type": "started" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/workflow/not-a-status"),
        Some(&owner),
        Some(json!({ "name": "Missing" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn automation_crud_validates_definitions_and_missing_rows() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "automation-owner@test.dev").await;
    let (_, _, created) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&owner),
        Some(json!({ "name": "Automation Contracts" })),
    )
    .await;
    let team_id = created["team"]["id"].as_str().unwrap();

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/automations"),
        Some(&owner),
        Some(json!({
            "name": "Invalid",
            "trigger": "issue_created",
            "actions": [{ "type": "set_status", "status": "not-a-status" }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, created) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/automations"),
        Some(&owner),
        Some(json!({
            "name": "Prioritize incidents",
            "trigger": "issue_created",
            "conditions": { "titleContains": "incident" },
            "actions": [{ "type": "set_priority", "priority": "HIGH" }]
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let automation_id = created["automation"]["id"].as_str().unwrap();

    let (status, _, updated) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/automations/{automation_id}"),
        Some(&owner),
        Some(json!({
            "name": "Prioritize urgent incidents",
            "conditions": { "priority": "URGENT" },
            "enabled": false
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{updated}");
    assert_eq!(updated["automation"]["name"], "Prioritize urgent incidents");
    assert_eq!(updated["automation"]["enabled"], false);

    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/automations/missing"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
