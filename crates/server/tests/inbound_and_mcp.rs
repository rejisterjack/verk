use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use std::sync::Arc;
use tower::ServiceExt;
use verk_domain::sign_webhook_payload;
use verk_server::build_router;
use verk_services::AppServices;

async fn call_app(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<String>,
) -> (StatusCode, Option<String>, String) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    for (k, v) in extra_headers {
        b = b.header(*k, *v);
    }
    let req = if let Some(s) = body {
        b.header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(s))
            .unwrap()
    } else {
        b.body(Body::empty()).unwrap()
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let st = resp.status();
    let ck = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).to_string());
    let text = String::from_utf8(
        axum::body::to_bytes(resp.into_body(), 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    (st, ck, text)
}

#[tokio::test]
async fn inbound_webhooks_ask_saml_bulk_move_and_mcp_idempotency() {
    let mut services = AppServices::initialize_test().await.unwrap();
    Arc::make_mut(&mut services.config)
        .inbound_security
        .github_webhook_secret = Some("unused".to_string());
    let app = build_router(services.clone());

    // Register & create two teams
    let (st, cookie, _) = call_app(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(
            json!({ "name": "Ops", "email": "ops@verk.local", "password": "password123" })
                .to_string(),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let cookie = cookie.unwrap();

    let (_, _, t1_txt) = call_app(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        &[],
        Some(json!({ "name": "Alpha", "key": "ALP" }).to_string()),
    )
    .await;
    let t1: Value = serde_json::from_str(&t1_txt).unwrap();
    let t1_id = t1["team"]["id"].as_str().unwrap().to_string();

    let (_, _, t2_txt) = call_app(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        &[],
        Some(json!({ "name": "Beta", "key": "BET" }).to_string()),
    )
    .await;
    let t2: Value = serde_json::from_str(&t2_txt).unwrap();
    let t2_id = t2["team"]["id"].as_str().unwrap().to_string();

    // 1. MCP create_issue with idempotencyKey -> replay returns identical issue ID
    let mcp_req = json!({
        "jsonrpc": "2.0",
        "id": 1,
        "method": "tools/call",
        "params": {
            "name": "create_issue",
            "arguments": {
                "title": "Idempotent MCP task",
                "status": "TODO",
                "idempotencyKey": "idem-key-001"
            }
        }
    })
    .to_string();
    let (st, _, r1_txt) = call_app(
        &app,
        "POST",
        &format!("/api/mcp/teams/{t1_id}"),
        Some(&cookie),
        &[],
        Some(mcp_req.clone()),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let r1: Value = serde_json::from_str(&r1_txt).unwrap();
    let id1 = r1["result"]["structuredContent"]["id"].as_str().unwrap();

    let (_, _, r2_txt) = call_app(
        &app,
        "POST",
        &format!("/api/mcp/teams/{t1_id}"),
        Some(&cookie),
        &[],
        Some(mcp_req.clone()),
    )
    .await;
    let r2: Value = serde_json::from_str(&r2_txt).unwrap();
    assert_eq!(
        r2["result"]["structuredContent"]["id"].as_str().unwrap(),
        id1
    );

    // Reproduce the durable state left by interruption between commit and response.
    sqlx::query(
        r#"UPDATE "ToolIdempotencyKey" SET status='issue_committed',result=$1 WHERE "teamId"=$2"#,
    )
    .bind(id1)
    .bind(&t1_id)
    .execute(services.db.reader())
    .await
    .unwrap();
    let endpoint = format!("/api/mcp/teams/{t1_id}");
    let invoke = |req: String| call_app(&app, "POST", &endpoint, Some(&cookie), &[], Some(req));
    let (_, _, recovered) = invoke(mcp_req.clone()).await;
    assert_eq!(
        serde_json::from_str::<Value>(&recovered).unwrap()["result"]["structuredContent"]["id"],
        id1
    );
    let (_, _, mismatch) = invoke(mcp_req.replace("Idempotent MCP task", "Different")).await;
    assert!(mismatch.contains("different arguments"), "{mismatch}");
    let count: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "Issue" WHERE "teamId"=$1"#)
        .bind(&t1_id)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
    assert_eq!(count, 1);
    let reserve = |mut tx: verk_db::WriteTx| {
        let team = t1_id.clone();
        async move {
            let result =
                verk_services::agents::reserve_tool(&mut tx, &team, "create_issue", "race", "same")
                    .await;
            tx.commit().await.unwrap();
            result
        }
    };
    let (a, b) = tokio::join!(
        reserve(services.db.begin_write().await.unwrap()),
        reserve(services.db.begin_write().await.unwrap())
    );
    assert!(matches!(
        (a, b),
        (
            Ok(verk_services::agents::ToolReceipt::Reserved(_)),
            Err(verk_domain::DomainError::Conflict { .. })
        ) | (
            Err(verk_domain::DomainError::Conflict { .. }),
            Ok(verk_services::agents::ToolReceipt::Reserved(_))
        )
    ));

    // 2. Bulk update issue status -> DONE
    let (st, _, bulk_txt) = call_app(
        &app,
        "POST",
        &format!("/api/teams/{t1_id}/issues/bulk"),
        Some(&cookie),
        &[],
        Some(
            json!({ "issueIds": [id1], "action": "update", "patch": { "priority": "URGENT" } })
                .to_string(),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let bulk: Value = serde_json::from_str(&bulk_txt).unwrap();
    assert_eq!(bulk["succeeded"], 1);

    // 3. GitHub PR webhook links ALP-1
    // GitHub webhooks must NOT match a missing repository or unconfigured Team.githubRepo.
    let unmapped_payload = json!({
        "action": "opened",
        "pull_request": {
            "title": "Fix ALP-1 edge case",
            "body": "Closes ALP-1",
            "html_url": "https://github.com/acme/repo/pull/42",
            "merged": false,
            "head": { "ref": "fix/alp-1" }
        }
    })
    .to_string();
    let unmapped_sig = sign_webhook_payload("unused", &unmapped_payload);
    let (st, _, unmapped_txt) = call_app(
        &app,
        "POST",
        "/api/github/webhook",
        None,
        &[
            ("x-github-event", "pull_request"),
            ("x-hub-signature-256", &unmapped_sig),
        ],
        Some(unmapped_payload),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let unmapped: Value = serde_json::from_str(&unmapped_txt).unwrap();
    assert_eq!(unmapped["linked"], 0);

    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(
        r#"UPDATE "Team" SET "githubMergeCompletes"=1, "githubRepo"='acme/repo' WHERE "id"=$1"#,
    )
    .bind(&t1_id)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let gh_payload = json!({
        "action": "opened",
        "repository": { "full_name": "acme/repo" },
        "pull_request": {
            "title": "Fix ALP-1 edge case",
            "body": "Closes ALP-1",
            "html_url": "https://github.com/acme/repo/pull/42",
            "merged": false,
            "head": { "ref": "fix/alp-1" }
        }
    })
    .to_string();
    let sig = sign_webhook_payload("unused", &gh_payload);
    let (st, _, gh_txt) = call_app(
        &app,
        "POST",
        "/api/github/webhook",
        None,
        &[
            ("x-github-event", "pull_request"),
            ("x-hub-signature-256", &sig),
        ],
        Some(gh_payload),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let gh: Value = serde_json::from_str(&gh_txt).unwrap();
    assert_eq!(gh["linked"], 1);

    for (repo, completed) in [("acme/other", 0), ("acme/repo", 1), ("acme/repo", 0)] {
        let payload = json!({
            "action": "closed",
            "repository": { "full_name": repo },
            "pull_request": {
                "title": "Fix ALP-1 edge case",
                "html_url": "https://github.com/acme/repo/pull/42",
                "merged": true
            }
        })
        .to_string();
        let sig = sign_webhook_payload("unused", &payload);
        let (status, _, text) = call_app(
            &app,
            "POST",
            "/api/github/webhook",
            None,
            &[
                ("x-github-event", "pull_request"),
                ("x-hub-signature-256", &sig),
            ],
            Some(payload),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let result: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(result["linked"], 0);
        assert_eq!(result["completed"], completed, "{text}");
    }
    let (_, _, text) = call_app(
        &app,
        "GET",
        &format!("/api/teams/{t1_id}/issues/{id1}"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    let result: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(result["issue"]["status"], "DONE");
    assert_eq!(result["issue"]["revision"], 2);
    let (_, _, text) = call_app(
        &app,
        "GET",
        &format!("/api/teams/{t1_id}/workflow"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    let workflow: Value = serde_json::from_str(&text).unwrap();
    assert!(
        workflow["statuses"]
            .as_array()
            .unwrap()
            .iter()
            .any(|column| column["id"] == result["issue"]["workflowStatusId"]
                && column["type"] == "completed")
    );

    // 4. Move ALP-1 -> Beta team (becomes BET-1, the old team must not expose the moved record)
    let (st, _, move_txt) = call_app(
        &app,
        "POST",
        &format!("/api/teams/{t1_id}/issues/{id1}/move"),
        Some(&cookie),
        &[],
        Some(json!({ "targetTeamId": t2_id }).to_string()),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let moved: Value = serde_json::from_str(&move_txt).unwrap();
    assert_eq!(moved["identifier"], "BET-1");

    for old in ["ALP-1", id1] {
        let (status, _, _) = call_app(
            &app,
            "GET",
            &format!("/api/teams/{t1_id}/issues/{old}"),
            Some(&cookie),
            &[],
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let (_, _, text) = call_app(
        &app,
        "GET",
        &format!("/api/teams/{t2_id}/issues/{id1}"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    let transferred: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(transferred["issue"]["status"], "DONE");
    let (_, _, text) = call_app(
        &app,
        "GET",
        &format!("/api/teams/{t2_id}/workflow"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    let workflow: Value = serde_json::from_str(&text).unwrap();
    assert!(
        workflow["statuses"]
            .as_array()
            .unwrap()
            .iter()
            .any(
                |column| column["id"] == transferred["issue"]["workflowStatusId"]
                    && column["type"] == "completed"
            )
    );

    // 5. Public Ask link rotate & anonymous submission into triage
    let (st, _, ask_txt) = call_app(
        &app,
        "POST",
        &format!("/api/teams/{t1_id}/ask"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let ask_token = serde_json::from_str::<Value>(&ask_txt).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_string();

    let (st, _, sub_txt) = call_app(
        &app,
        "POST",
        &format!("/api/ask/{ask_token}"),
        None,
        &[],
        Some(json!({ "title": "Customer bug report", "description": "Details", "email": "ext@customer.io" }).to_string()),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let submission: Value = serde_json::from_str(&sub_txt).unwrap();
    assert_eq!(submission["ok"], true);
    assert!(submission["number"].as_i64().unwrap() > 0);
    let requester: Option<String> = sqlx::query_scalar(
        r#"SELECT "externalCreator" FROM "Issue" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(submission["issueId"].as_str().unwrap())
    .bind(&t1_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    // Until proof of ownership the email belongs to the private request, never the issue.
    assert!(requester.is_none());
    let pending:String=sqlx::query_scalar(r#"SELECT "requesterEmail" FROM "AskRequest" WHERE "issueId"=$1 AND "emailVerifiedAt" IS NULL"#)
      .bind(submission["issueId"].as_str().unwrap()).fetch_one(services.db.reader()).await.unwrap();
    assert_eq!(pending, "ext@customer.io");
    let ask_path = format!("/api/ask/{ask_token}");
    let submit = |body: Value| call_app(&app, "POST", &ask_path, None, &[], Some(body.to_string()));
    assert_eq!(
        submit(json!({"title":"Invalid","email":"invalid"})).await.0,
        StatusCode::BAD_REQUEST
    );
    for _ in 0..8 {
        assert_eq!(
            submit(json!({"title":"Anonymous"})).await.0,
            StatusCode::CREATED
        );
    }
    assert_eq!(
        submit(json!({"title":"Limited"})).await.0,
        StatusCode::TOO_MANY_REQUESTS
    );
    assert_eq!(
        call_app(
            &app,
            "POST",
            &format!("/api/teams/{t1_id}/ask"),
            Some(&cookie),
            &[],
            None
        )
        .await
        .0,
        StatusCode::OK
    );
    assert_eq!(
        call_app(&app, "GET", &ask_path, None, &[], None).await.0,
        StatusCode::NOT_FOUND
    );

    // 6. SAML 2.0 SP Metadata XML
    let (st, _, saml_xml) = call_app(&app, "GET", "/api/auth/saml/metadata", None, &[], None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(saml_xml.contains("EntityDescriptor"));
    assert!(saml_xml.contains("/api/auth/saml/acs"));
}

#[tokio::test]
async fn relay_pages_preserve_order_and_reject_cross_filter_cursors() {
    let app = build_router(AppServices::initialize_test().await.unwrap());
    let (_, cookie, _) = call_app(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(
            json!({"name":"Pages","email":"pages@verk.local","password":"password123"}).to_string(),
        ),
    )
    .await;
    let cookie = cookie.unwrap();
    let post = |path: String, body: Value| {
        let app = &app;
        let cookie = &cookie;
        async move {
            let (status, _, body) = call_app(
                app,
                "POST",
                &path,
                Some(cookie),
                &[],
                Some(body.to_string()),
            )
            .await;
            assert!(status.is_success(), "{status} {body}");
            serde_json::from_str::<Value>(&body).unwrap()
        }
    };
    for key in ["RED", "BLU"] {
        let team = post("/api/teams".into(), json!({"name":key,"key":key})).await;
        let team_id = team["team"]["id"].as_str().unwrap();
        for title in ["Match one", "Other", "Match two"] {
            post(
                format!("/api/teams/{team_id}/issues"),
                json!({"title":title}),
            )
            .await;
        }
    }
    let query = |text: &str, vars: Value| {
        post(
            "/api/graphql/linear".into(),
            json!({"query":text,"variables":vars}),
        )
    };
    let all=query(r#"{ issues(first:10,filter:{title:{containsIgnoreCase:"match"}}){edges{cursor node{id}}} teams(last:1){pageInfo{hasPreviousPage startCursor} nodes{id}} }"#,json!({})).await;
    let edges = all["data"]["issues"]["edges"]
        .as_array()
        .unwrap_or_else(|| panic!("{all}"));
    assert_eq!(edges.len(), 4);
    assert_eq!(all["data"]["teams"]["pageInfo"]["hasPreviousPage"], true);
    let page=query(r#"query($c:String!){ issues(last:2,before:$c,filter:{title:{containsIgnoreCase:"match"}}){edges{cursor node{id}} pageInfo{hasNextPage hasPreviousPage}} }"#,json!({"c":edges[3]["cursor"]})).await;
    let rows = &page["data"]["issues"];
    assert_eq!(rows["edges"], json!(&edges[1..3]), "{page}");
    assert_eq!(
        rows["pageInfo"],
        json!({"hasNextPage":true,"hasPreviousPage":true})
    );
    let first=query("query($c:String!){ teams(last:1,before:$c){pageInfo{hasPreviousPage hasNextPage} nodes{id}} }",json!({"c":all["data"]["teams"]["pageInfo"]["startCursor"]})).await;
    assert_eq!(
        first["data"]["teams"]["pageInfo"],
        json!({"hasPreviousPage":false,"hasNextPage":true})
    );
    for text in [
        "query($c:String!){ issues(last:2,before:$c){nodes{id}} }",
        "{teams(first:1,last:1){nodes{id}}}",
        "{teams(last:0){nodes{id}}}",
    ] {
        let err = query(text, json!({"c":edges[3]["cursor"]})).await;
        assert!(err["errors"].is_array(), "{err}");
    }
}
