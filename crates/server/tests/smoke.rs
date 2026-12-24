use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn send_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    if_match: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(header::COOKIE, c);
    }
    if let Some(im) = if_match {
        builder = builder.header(header::IF_MATCH, im);
    }
    let req = if let Some(b) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let set_cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).to_string());
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, set_cookie, val)
}

#[tokio::test]
async fn end_to_end_desktop_server_smoke() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);

    // 1. Health & schema integrity
    let (st, _, health) = send_json(&app, "GET", "/api/health", None, None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(health["ok"], true);

    // 2. Register & session cookie
    let (st, cookie, _) = send_json(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({ "name": "Dev", "email": "dev@verk.local", "password": "supersecret123" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let cookie = cookie.expect("session cookie");

    // 3. Create team
    let (st, _, team_res) = send_json(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        None,
        Some(json!({ "name": "Core Eng", "key": "ENG" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_id = team_res["team"]["id"].as_str().unwrap().to_string();

    // 4. Create issue
    let (st, _, iss_res) = send_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&cookie),
        None,
        Some(json!({ "title": "Ship Rust desktop app", "priority": "URGENT", "status": "TODO" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let issue_id = iss_res["issue"]["id"].as_str().unwrap().to_string();
    assert_eq!(iss_res["issue"]["identifier"], "ENG-1");

    // 5. Optimistic concurrency conflict (stale If-Match -> 409)
    let (st, _, _) = send_json(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        Some(&cookie),
        Some("\"99\""),
        Some(json!({ "status": "IN_PROGRESS", "order": 500 })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // 6. Valid board reorder ({status, order} re-pairs workflowStatusId & bumps revision)
    let (st, _, upd) = send_json(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        Some(&cookie),
        Some("\"0\""),
        Some(json!({ "status": "IN_PROGRESS", "order": 500 })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(upd["issue"]["status"], "IN_PROGRESS");
    assert_eq!(upd["issue"]["revision"], 1);

    // 7. SQLite FTS5 search
    let (st, _, search) = send_json(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/search?q=Rust"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(search["results"].as_array().unwrap().len(), 1);

    // 8. GraphQL query
    let (st, _, gql) = send_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/graphql"),
        Some(&cookie),
        None,
        Some(json!({ "query": "{ issues { identifier status priorityValue revision } }" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(gql["data"]["issues"][0]["identifier"], "ENG-1");
    assert_eq!(gql["data"]["issues"][0]["status"], "IN_PROGRESS");

    // 9. Streamable HTTP MCP tools/call
    let (st, _, mcp) = send_json(
        &app,
        "POST",
        "/api/mcp",
        Some(&cookie),
        None,
        Some(json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/call",
            "params": { "name": "get_issue", "arguments": { "issue": "ENG-1" } }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(mcp["result"]["isError"], false);
    assert_eq!(mcp["result"]["structuredContent"]["identifier"], "ENG-1");
}
