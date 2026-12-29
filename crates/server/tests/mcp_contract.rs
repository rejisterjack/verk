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
    let services = AppServices::initialize_test().await.unwrap();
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

    // Codex sends this without a request ID before fetching the tool list.
    let notification = json!({"jsonrpc": "2.0", "method": "notifications/initialized"});
    let (status, _, _) = request(&app, "POST", &endpoint, None, Some(notification.clone())).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    for url in [endpoint.as_str(), "/api/mcp", "/api/mcp/readonly"] {
        let (status, _, body) =
            request(&app, "POST", url, Some(&cookie), Some(notification.clone())).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{url}: {body}");
        assert!(body.is_empty(), "{url} returned a notification body");
    }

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

#[test]
fn shipped_skill_uses_live_mcp_tools_and_agent_parameters() {
    let contract = mcp::tool_contract_snapshot();
    let tools = contract["tools"].as_array().unwrap();
    for doc in [
        verk_services::skill_bundle::VERK_SKILL_MD,
        verk_services::skill_bundle::VERK_SKILL_MCP_OPS,
        verk_services::skill_bundle::VERK_SKILL_DOMAIN_MODEL,
    ] {
        for text in doc.split('`').skip(1).step_by(2) {
            if text.contains('_') && text.bytes().all(|b| b.is_ascii_lowercase() || b == b'_') {
                assert!(
                    tools.iter().any(|tool| tool["name"] == text),
                    "Unknown skill tool {text}"
                );
            }
            if let Some(profile) = text.strip_prefix("?tools=") {
                assert!(
                    mcp::toolset_counts()[profile].is_number(),
                    "Unknown skill profile {profile}"
                );
            }
        }
    }
    for name in ["heartbeat_claim", "release_claim", "submit_result"] {
        let tool = tools.iter().find(|t| t["name"] == name).unwrap();
        assert!(
            tool["inputSchema"]["required"]
                .as_array()
                .unwrap()
                .contains(&json!("claimToken"))
        );
    }
}

#[tokio::test]
async fn ambiguous_session_must_select_a_team_before_mcp_access() {
    let (app, cookie, first) = authenticated_app().await;
    let (status, _, body) = request(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        Some(json!({"name":"Second product", "key":"SEC"})),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let second = serde_json::from_str::<Value>(&body).unwrap()["team"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    for path in ["/api/mcp", "/api/mcp/readonly"] {
        let (status, _, message) = request(
            &app,
            "POST",
            path,
            Some(&cookie),
            Some(json!({"jsonrpc":"2.0","method":"tools/list","id":2})),
        )
        .await;
        assert!(status.is_client_error());
        assert!(message.contains("Choose a team"));
    }
    for team in [first, second] {
        let endpoint = format!("/api/mcp/teams/{team}");
        let response = rpc(
            &app,
            &endpoint,
            &cookie,
            1,
            "tools/call",
            Some(json!({"name":"whoami","arguments":{}})),
        )
        .await;
        assert_eq!(response["result"]["structuredContent"]["teamId"], team);
        let response = rpc(
            &app,
            &format!("{endpoint}?tools=readonly"),
            &cookie,
            1,
            "tools/list",
            None,
        )
        .await;
        let tools = response["result"]["tools"].as_array().unwrap();
        assert!(!tools.is_empty());
        assert!(
            tools
                .iter()
                .all(|t| t["annotations"]["readOnlyHint"] == true)
        );
    }
}

#[tokio::test]
async fn lease_receipts_are_private_and_mcp_work_requires_interactive_review() {
    let services = AppServices::initialize_test().await.unwrap();
    let db = services.db.clone();
    let app = build_router(services);
    let (_, cookie, _) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({
            "name":"Reviewer","email":"reviewer@verk.local","password":"password123"
        })),
    )
    .await;
    let cookie = cookie.unwrap();
    let (_, _, body) = request(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        Some(json!({"name":"Review","key":"REV"})),
    )
    .await;
    let team = serde_json::from_str::<Value>(&body).unwrap()["team"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let endpoint = format!("/api/mcp/teams/{team}");
    let run = |name: &str, arguments: Value| {
        rpc(
            &app,
            &endpoint,
            &cookie,
            1,
            "tools/call",
            Some(json!({"name":name,"arguments":arguments})),
        )
    };
    let issue = run(
        "create_issue",
        json!({"title":"Test webhook retries","status":"TODO"}),
    )
    .await;
    let id = &issue["result"]["structuredContent"]["id"];
    let brief = run("request_context", json!({"kind":"issue","targetId":id})).await;
    let preview = &brief["result"]["structuredContent"];
    let path = format!("/api/teams/{team}/agent/claims");
    for invalid in [
        json!({"issue":id}),
        json!({"issue":id,"expectedRevision":preview["revision"]}),
        json!({"issue":id,"expectedContextHash":preview["contextHash"]}),
    ] {
        let missing = run("claim_issue", invalid.clone()).await;
        assert_eq!(missing["result"]["isError"], true);
        assert!(missing.to_string().contains("request_context"));
        let (status, _, error) = request(&app, "POST", &path, Some(&cookie), Some(invalid)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(error.contains("expectedContextHash"));
    }
    let stale = json!({"issue":id,"expectedRevision":preview["revision"],"expectedContextHash":"a".repeat(64)});
    let (status, _, error) = request(&app, "POST", &path, Some(&cookie), Some(stale.clone())).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(error.contains("Refresh your preview"));
    assert_eq!(run("claim_issue", stale).await["result"]["isError"], true);
    let args = json!({"issue":id,"agentName":"Test runner","idempotencyKey":"unique-execution-id","expectedRevision":preview["revision"],"expectedContextHash":preview["contextHash"]});
    let claim = run("claim_issue", args.clone()).await;
    let token = claim["result"]["structuredContent"]["claimToken"]
        .as_str()
        .unwrap();
    let retry = run("claim_issue", args).await;
    assert!(retry["result"]["structuredContent"]["claimToken"] == token);
    let receipt: String = sqlx::query_scalar(
        r#"SELECT result FROM "ToolIdempotencyKey" WHERE "teamId"=$1 AND tool='claim_issue'"#,
    )
    .bind(&team)
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert!(!receipt.contains(token));
    assert!(
        !run("list_claims", json!({}))
            .await
            .to_string()
            .contains(token)
    );
    let active = run("request_context", json!({"kind":"issue","targetId":id})).await;
    let active = &active["result"]["structuredContent"];
    let duplicate = run("claim_issue", json!({"issue":id,"expectedRevision":active["revision"],"expectedContextHash":active["contextHash"]})).await;
    assert_eq!(duplicate["result"]["isError"], true);
    let missing = run(
        "submit_result",
        json!({"issue":id,"summary":"Missing proof"}),
    )
    .await;
    assert_eq!(missing["result"]["isError"], true);
    let submitted=run("submit_result",json!({
        "issue":id,"summary":"Implemented backoff","claimToken":token,"complete":true,"tests":"3 passed",
        "testStatus":"passed","typecheckStatus":"passed","commit":"c".repeat(40),"branch":"fix/backoff",
        "resultUrl":"https://example.invalid/pull/42","idempotencyKey":"one-result"
    })).await;
    let result = &submitted["result"]["structuredContent"];
    assert_eq!(result["status"], "pending");
    let result_id = result["resultId"].as_str().unwrap();
    let history = run("list_results", json!({"issue":id})).await;
    assert_eq!(
        history["result"]["structuredContent"]["results"][0]["tests"],
        "3 passed"
    );
    let path = format!("/api/teams/{team}/agent/results");
    let (status, _, body) = request(
        &app,
        "GET",
        &format!("{path}?issueId={}", id.as_str().unwrap()),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["results"][0]["status"],
        "pending"
    );
    let (status, _, _) = request(
        &app,
        "POST",
        &format!("{path}/{result_id}/review"),
        Some(&cookie),
        Some(json!({"decision":"accept"})),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _, _) = request(
        &app,
        "POST",
        &format!("{path}/{result_id}/review"),
        Some(&cookie),
        Some(json!({"decision":"accept","overrideReason":"I verified the branch locally."})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        run("get_issue", json!({"issue":id})).await["result"]["structuredContent"]["status"],
        "DONE"
    );
}
