use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

#[derive(Debug, Clone, PartialEq, Eq)]
struct IssueState {
    id: String,
    identifier: String,
    title: String,
    description: String,
    status: String,
    priority: String,
    revision: i64,
}

impl IssueState {
    fn from_value(value: &Value) -> Self {
        Self {
            id: value["id"].as_str().unwrap().to_string(),
            identifier: value["identifier"].as_str().unwrap().to_string(),
            title: value["title"].as_str().unwrap().to_string(),
            description: value["description"].as_str().unwrap().to_string(),
            status: value["status"].as_str().unwrap().to_string(),
            priority: value["priority"].as_str().unwrap().to_string(),
            revision: value["revision"].as_i64().unwrap(),
        }
    }
}

async fn request(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    if_match: Option<i64>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    if let Some(revision) = if_match {
        builder = builder.header(header::IF_MATCH, format!("\"{revision}\""));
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

async fn graphql(
    app: &axum::Router,
    team_id: &str,
    cookie: &str,
    query: &str,
    variables: Value,
) -> Value {
    let (status, _, body) = request(
        app,
        "POST",
        &format!("/api/teams/{team_id}/graphql"),
        Some(cookie),
        None,
        Some(json!({ "query": query, "variables": variables })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "GraphQL response: {body}");
    body
}

async fn mcp_call(
    app: &axum::Router,
    team_id: &str,
    cookie: &str,
    name: &str,
    arguments: Value,
) -> Value {
    let (status, _, body) = request(
        app,
        "POST",
        &format!("/api/mcp/teams/{team_id}"),
        Some(cookie),
        None,
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": name, "arguments": arguments }
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "MCP response: {body}");
    body
}

async fn read_rest(app: &axum::Router, team_id: &str, cookie: &str, issue_id: &str) -> IssueState {
    let (status, _, body) = request(
        app,
        "GET",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        Some(cookie),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "REST response: {body}");
    IssueState::from_value(&body["issue"])
}

async fn read_graphql(
    app: &axum::Router,
    team_id: &str,
    cookie: &str,
    issue_id: &str,
) -> IssueState {
    let body = graphql(
        app,
        team_id,
        cookie,
        "query Issue($id: String!) { issue(id: $id) { id identifier title description status priority revision } }",
        json!({ "id": issue_id }),
    )
    .await;
    assert!(body.get("errors").is_none(), "GraphQL response: {body}");
    IssueState::from_value(&body["data"]["issue"])
}

async fn read_mcp(app: &axum::Router, team_id: &str, cookie: &str, issue_id: &str) -> IssueState {
    let body = mcp_call(
        app,
        team_id,
        cookie,
        "get_issue",
        json!({ "issue": issue_id }),
    )
    .await;
    assert_eq!(body["result"]["isError"], false, "MCP response: {body}");
    IssueState::from_value(&body["result"]["structuredContent"])
}

async fn assert_all_readers_agree(
    app: &axum::Router,
    team_id: &str,
    cookie: &str,
    expected: &IssueState,
) {
    assert_eq!(
        read_rest(app, team_id, cookie, &expected.id).await,
        *expected
    );
    assert_eq!(
        read_graphql(app, team_id, cookie, &expected.id).await,
        *expected
    );
    assert_eq!(
        read_mcp(app, team_id, cookie, &expected.id).await,
        *expected
    );
}

#[tokio::test]
async fn issue_read_create_update_and_stale_revision_have_cross_surface_parity() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);

    let (status, cookie, _) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({ "name": "Parity", "email": "surface-parity@verk.local", "password": "password123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let cookie = cookie.unwrap();
    let (status, _, team) = request(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        None,
        Some(json!({ "name": "Surface Parity", "key": "PAR" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let team_id = team["team"]["id"].as_str().unwrap();

    let (status, _, rest_body) = request(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&cookie),
        None,
        Some(json!({
            "title": "REST parity issue",
            "description": "created through REST",
            "status": "TODO",
            "priority": "HIGH"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "REST response: {rest_body}");
    let rest_created = IssueState::from_value(&rest_body["issue"]);

    let graphql_body = graphql(
        &app,
        team_id,
        &cookie,
        "mutation Create($input: GqlCreateIssueInput!) { createIssue(input: $input) { id identifier title description status priority revision } }",
        json!({ "input": {
            "title": "GraphQL parity issue",
            "description": "created through GraphQL",
            "status": "TODO",
            "priority": "HIGH"
        } }),
    )
    .await;
    assert!(
        graphql_body.get("errors").is_none(),
        "GraphQL response: {graphql_body}"
    );
    let graphql_created = IssueState::from_value(&graphql_body["data"]["createIssue"]);

    let mcp_body = mcp_call(
        &app,
        team_id,
        &cookie,
        "create_issue",
        json!({
            "title": "MCP parity issue",
            "description": "created through MCP",
            "status": "TODO",
            "priority": "HIGH"
        }),
    )
    .await;
    assert_eq!(mcp_body["result"]["isError"], false, "{mcp_body}");
    let mcp_created = IssueState::from_value(&mcp_body["result"]["structuredContent"]);

    for created in [&rest_created, &graphql_created, &mcp_created] {
        assert_eq!(created.status, "TODO");
        assert_eq!(created.priority, "HIGH");
        assert_eq!(created.revision, 0);
        assert_all_readers_agree(&app, team_id, &cookie, created).await;
    }

    let (status, _, rest_body) = request(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{}", rest_created.id),
        Some(&cookie),
        Some(0),
        Some(json!({ "title": "REST updated", "status": "IN_PROGRESS", "priority": "URGENT" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "REST response: {rest_body}");
    let rest_updated = IssueState::from_value(&rest_body["issue"]);

    let graphql_body = graphql(
        &app,
        team_id,
        &cookie,
        "mutation Update($id: String!, $input: GqlUpdateIssueInput!) { updateIssue(id: $id, input: $input) { id identifier title description status priority revision } }",
        json!({ "id": graphql_created.id, "input": {
            "title": "GraphQL updated",
            "status": "IN_PROGRESS",
            "priority": "URGENT",
            "revision": 0
        } }),
    )
    .await;
    assert!(
        graphql_body.get("errors").is_none(),
        "GraphQL response: {graphql_body}"
    );
    let graphql_updated = IssueState::from_value(&graphql_body["data"]["updateIssue"]);

    let mcp_body = mcp_call(
        &app,
        team_id,
        &cookie,
        "update_issue",
        json!({
            "issue": mcp_created.id,
            "title": "MCP updated",
            "status": "IN_PROGRESS",
            "priority": "URGENT",
            "revision": 0
        }),
    )
    .await;
    assert_eq!(mcp_body["result"]["isError"], false, "{mcp_body}");
    let mcp_updated = IssueState::from_value(&mcp_body["result"]["structuredContent"]);

    for updated in [&rest_updated, &graphql_updated, &mcp_updated] {
        assert_eq!(updated.status, "IN_PROGRESS");
        assert_eq!(updated.priority, "URGENT");
        assert_eq!(updated.revision, 1);
        assert_all_readers_agree(&app, team_id, &cookie, updated).await;
    }

    let (status, _, rest_conflict) = request(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{}", rest_updated.id),
        Some(&cookie),
        Some(0),
        Some(json!({ "title": "stale REST write" })),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "REST response: {rest_conflict}"
    );

    let graphql_conflict = graphql(
        &app,
        team_id,
        &cookie,
        "mutation Update($id: String!, $input: GqlUpdateIssueInput!) { updateIssue(id: $id, input: $input) { id revision } }",
        json!({ "id": graphql_updated.id, "input": { "title": "stale GraphQL write", "revision": 0 } }),
    )
    .await;
    assert!(
        graphql_conflict["errors"]
            .as_array()
            .is_some_and(|errors| !errors.is_empty()),
        "GraphQL response: {graphql_conflict}"
    );

    let mcp_conflict = mcp_call(
        &app,
        team_id,
        &cookie,
        "update_issue",
        json!({ "issue": mcp_updated.id, "title": "stale MCP write", "revision": 0 }),
    )
    .await;
    assert_eq!(mcp_conflict["result"]["isError"], true, "{mcp_conflict}");

    assert_all_readers_agree(&app, team_id, &cookie, &rest_updated).await;
    assert_all_readers_agree(&app, team_id, &cookie, &graphql_updated).await;
    assert_all_readers_agree(&app, team_id, &cookie, &mcp_updated).await;
}
