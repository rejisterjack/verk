use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::{build_router, mcp};
use verk_services::AppServices;

async fn request(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, String) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    let request = match body {
        Some(body) => builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap(),
        None => builder.body(Body::empty()).unwrap(),
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or(value).to_string());
    let body = String::from_utf8(
        axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    (status, cookie, body)
}

async fn rpc(
    app: &axum::Router,
    uri: &str,
    cookie: &str,
    id: i64,
    method: &str,
    params: Option<Value>,
) -> Value {
    let mut payload = json!({ "jsonrpc": "2.0", "id": id, "method": method });
    if let Some(params) = params {
        payload["params"] = params;
    }
    let (status, _, body) = request(app, "POST", uri, Some(cookie), Some(payload)).await;
    assert_eq!(status, StatusCode::OK, "unexpected MCP response: {body}");
    serde_json::from_str(&body).unwrap()
}

async fn authenticated_app() -> (axum::Router, String, String) {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let (status, cookie, body) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({
            "name": "MCP Contract",
            "email": "mcp-contract@verk.local",
            "password": "password123"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "registration failed: {body}");
    let cookie = cookie.unwrap();
    let (status, _, body) = request(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        Some(json!({ "name": "MCP Team", "key": "MCP" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "team creation failed: {body}");
    let team: Value = serde_json::from_str(&body).unwrap();
    (
        app,
        cookie,
        team["team"]["id"].as_str().unwrap().to_string(),
    )
}

#[test]
fn current_tool_contract_matches_snapshot() {
    let actual = format!(
        "{}\n",
        serde_json::to_string_pretty(&mcp::tool_contract_snapshot()).unwrap()
    );
    if std::env::var_os("UPDATE_MCP_CONTRACT").is_some() {
        std::fs::write(
            concat!(
                env!("CARGO_MANIFEST_DIR"),
                "/tests/snapshots/mcp_contract.json"
            ),
            actual,
        )
        .unwrap();
        return;
    }
    assert_eq!(
        actual,
        include_str!("snapshots/mcp_contract.json"),
        "MCP tools, schemas, annotations, or toolset membership changed; review the contract and regenerate with UPDATE_MCP_CONTRACT=1"
    );
}

#[tokio::test]
async fn discovery_toolsets_resources_and_prompts_match_the_current_contract() {
    let (app, cookie, team_id) = authenticated_app().await;
    let endpoint = format!("/api/mcp/teams/{team_id}");

    let (status, _, body) =
        request(&app, "GET", "/.well-known/mcp/server-card.json", None, None).await;
    assert_eq!(status, StatusCode::OK);
    let card: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(card["protocolVersion"], "2025-06-18");
    assert_eq!(card["toolsets"], mcp::toolset_counts());
    assert_eq!(
        card["capabilities"],
        json!({
            "tools": ["list", "call"],
            "resources": ["list", "read", "templates/list"],
            "prompts": ["list", "get"]
        })
    );

    let (status, _, llms) = request(&app, "GET", "/llms.txt", None, None).await;
    assert_eq!(status, StatusCode::OK);
    for count in mcp::toolset_counts().as_object().unwrap().values() {
        assert!(llms.contains(&count.to_string()));
    }

    let initialized = rpc(&app, &endpoint, &cookie, 1, "initialize", None).await;
    assert_eq!(initialized["result"]["protocolVersion"], "2025-06-18");
    assert_eq!(
        initialized["result"]["capabilities"],
        json!({
            "tools": { "listChanged": false },
            "resources": { "subscribe": false, "listChanged": false },
            "prompts": { "listChanged": false }
        })
    );

    let listed = rpc(&app, &endpoint, &cookie, 2, "tools/list", None).await;
    assert_eq!(
        listed["result"]["tools"].as_array().unwrap().len(),
        mcp::toolset_counts()["full"].as_u64().unwrap() as usize
    );
    for tool in listed["result"]["tools"].as_array().unwrap() {
        assert_eq!(tool["inputSchema"]["additionalProperties"], false);
        assert_eq!(tool["outputSchema"]["type"], "object");
        assert!(tool["title"].is_string());
        assert!(tool["annotations"]["title"].is_string());
        assert!(tool["annotations"]["idempotentHint"].is_boolean());
        if tool["annotations"]["readOnlyHint"] == false {
            assert_eq!(
                tool["inputSchema"]["properties"]["idempotencyKey"]["type"],
                "string"
            );
        }
    }

    let unknown = rpc(
        &app,
        &format!("{endpoint}?tools=everything"),
        &cookie,
        3,
        "tools/list",
        None,
    )
    .await;
    assert_eq!(unknown["error"]["code"], -32602);

    let outside_core = rpc(
        &app,
        &format!("{endpoint}?tools=core"),
        &cookie,
        4,
        "tools/call",
        Some(json!({ "name": "list_statuses", "arguments": {} })),
    )
    .await;
    assert_eq!(outside_core["result"]["isError"], true);

    let missing_required = rpc(
        &app,
        &endpoint,
        &cookie,
        5,
        "tools/call",
        Some(json!({ "name": "get_issue", "arguments": {} })),
    )
    .await;
    assert_eq!(missing_required["result"]["isError"], true);
    assert!(
        missing_required["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Missing required argument: issue")
    );

    let unknown_argument = rpc(
        &app,
        &endpoint,
        &cookie,
        6,
        "tools/call",
        Some(json!({
            "name": "get_team",
            "arguments": { "unexpected": true }
        })),
    )
    .await;
    assert_eq!(unknown_argument["result"]["isError"], true);

    let created = rpc(
        &app,
        &endpoint,
        &cookie,
        7,
        "tools/call",
        Some(json!({
            "name": "create_issue",
            "arguments": { "title": "Resource contract issue" }
        })),
    )
    .await;
    let issue_id = created["result"]["structuredContent"]["id"]
        .as_str()
        .unwrap();

    let scheduled = rpc(&app,&endpoint,&cookie,71,"tools/call",Some(json!({
        "name":"update_issue_schedule","arguments":{"issue":issue_id,"action":"remind","at":"2099-01-02T10:00:00Z","note":"Verify the release"}
    }))).await;
    assert_eq!(
        scheduled["result"]["structuredContent"]["reminders"][0]["note"], "Verify the release",
        "{scheduled}"
    );
    let schedules = rpc(
        &app,
        &endpoint,
        &cookie,
        72,
        "tools/call",
        Some(json!({
            "name":"get_issue_schedule","arguments":{"issue":issue_id}
        })),
    )
    .await;
    assert_eq!(
        schedules["result"]["structuredContent"]["reminders"],
        scheduled["result"]["structuredContent"]["reminders"]
    );

    let resources = rpc(&app, &endpoint, &cookie, 8, "resources/list", None).await;
    let team_uri = resources["result"]["resources"][0]["uri"].as_str().unwrap();
    assert!(team_uri.starts_with("verk://team/"));
    let team_resource = rpc(
        &app,
        &endpoint,
        &cookie,
        9,
        "resources/read",
        Some(json!({ "uri": team_uri })),
    )
    .await;
    let team_value: Value = serde_json::from_str(
        team_resource["result"]["contents"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(team_value["id"], team_id);

    let templates = rpc(
        &app,
        &endpoint,
        &cookie,
        10,
        "resources/templates/list",
        None,
    )
    .await;
    assert_eq!(
        templates["result"]["resourceTemplates"][0]["uriTemplate"],
        "verk://issue/{issue}"
    );
    let issue_resource = rpc(
        &app,
        &endpoint,
        &cookie,
        11,
        "resources/read",
        Some(json!({ "uri": format!("verk://issue/{issue_id}") })),
    )
    .await;
    let issue_value: Value = serde_json::from_str(
        issue_resource["result"]["contents"][0]["text"]
            .as_str()
            .unwrap(),
    )
    .unwrap();
    assert_eq!(issue_value["id"], issue_id);

    let prompts = rpc(&app, &endpoint, &cookie, 12, "prompts/list", None).await;
    assert_eq!(prompts["result"]["prompts"].as_array().unwrap().len(), 2);
    let prompt = rpc(
        &app,
        &endpoint,
        &cookie,
        13,
        "prompts/get",
        Some(json!({
            "name": "triage_inbox",
            "arguments": { "focus": "customer impact" }
        })),
    )
    .await;
    assert_eq!(
        prompt["result"]["messages"][0]["content"]["text"],
        "Call list_triage, review every returned issue, and propose a priority and next action for each. Do not mutate any issue. Emphasize: customer impact."
    );

    let readonly_prompts = rpc(&app, "/api/mcp/readonly", &cookie, 14, "prompts/list", None).await;
    assert_eq!(
        readonly_prompts["result"]["prompts"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        readonly_prompts["result"]["prompts"][0]["name"],
        "triage_inbox"
    );
    let readonly_write = rpc(
        &app,
        "/api/mcp/readonly",
        &cookie,
        15,
        "tools/call",
        Some(json!({
            "name": "create_issue",
            "arguments": { "title": "Must not be created" }
        })),
    )
    .await;
    assert_eq!(readonly_write["result"]["isError"], true);

    let (status, _, _) = request(
        &app,
        "POST",
        &endpoint,
        None,
        Some(json!({ "jsonrpc": "2.0", "id": 16, "method": "tools/list" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
