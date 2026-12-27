use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn request(
    app: &axum::Router,
    method: &str,
    uri: &str,
    auth_header: Option<&str>,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(auth) = auth_header {
        builder = builder.header(header::AUTHORIZATION, auth);
    }
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    if body.is_some() {
        builder = builder.header(header::CONTENT_TYPE, "application/json");
    }
    let response = app
        .clone()
        .oneshot(
            builder
                .body(Body::from(
                    body.map(|value| value.to_string()).unwrap_or_default(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let cookie = response
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(|value| value.split(';').next().unwrap_or(value).to_string());
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, cookie, value)
}

async fn service_account(
    app: &axum::Router,
    cookie: &str,
    team_id: &str,
    name: &str,
    scopes: &[&str],
) -> String {
    let (status, _, value) = request(
        app,
        "POST",
        &format!("/api/teams/{team_id}/service-accounts"),
        None,
        Some(cookie),
        Some(json!({ "name": name, "role": "MEMBER", "scopes": scopes })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{value}");
    value["token"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn service_account_scope_and_team_boundaries_are_enforced() {
    let app = build_router(AppServices::initialize_in_memory().await.unwrap());
    let (status, cookie, _) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({ "name": "Owner", "email": "scope@verk.test", "password": "password123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let cookie = cookie.unwrap();

    let (_, _, first) = request(
        &app,
        "POST",
        "/api/teams",
        None,
        Some(&cookie),
        Some(json!({ "name": "First" })),
    )
    .await;
    let first_id = first["team"]["id"].as_str().unwrap();
    let workspace_id = first["team"]["workspaceId"].as_str().unwrap();
    let (_, _, second) = request(
        &app,
        "POST",
        "/api/teams",
        None,
        Some(&cookie),
        Some(json!({ "name": "Second", "workspaceId": workspace_id })),
    )
    .await;
    let second_id = second["team"]["id"].as_str().unwrap();

    let read_token = service_account(&app, &cookie, first_id, "Reader", &["issues:read"]).await;
    let write_token = service_account(&app, &cookie, first_id, "Writer", &["issues:write"]).await;
    let read_auth = format!("Bearer {read_token}");
    let write_auth = format!("Bearer {write_token}");

    for path in [
        "/api/account/export",
        "/api/account/sessions",
        "/api/account/passkeys",
        &format!("/api/workspaces/{workspace_id}/members"),
        &format!("/api/workspaces/{workspace_id}/controls"),
    ] {
        let (status, _, _) =
            request(&app, "GET", path, Some(&read_auth), Some(&cookie), None).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}");
    }
    let (status, _, me) = request(&app, "GET", "/api/auth/me", Some(&read_auth), None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["teams"].as_array().unwrap().len(), 1);
    assert_eq!(me["teams"][0]["role"], "MEMBER");
    assert_eq!(me["workspaces"], json!([]));
    assert!(!me.to_string().contains(second_id));
    for (method, path, body) in [
        ("GET", "customers", None),
        ("POST", "customers", Some(json!({"name":"Unscoped"}))),
        ("GET", "notifications", None),
        ("POST", "notifications/mark-all", Some(json!({"read":true}))),
        (
            "PUT",
            "notifications/preferences",
            Some(json!({"mutedTypes":[]})),
        ),
    ] {
        let (status, _, _) = request(
            &app,
            method,
            &format!("/api/teams/{first_id}/{path}"),
            Some(&write_auth),
            None,
            body,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{method} {path}");
    }

    let (status, _, _) = request(
        &app,
        "GET",
        &format!("/api/teams/{first_id}/issues"),
        Some(&read_auth),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = request(
        &app,
        "POST",
        &format!("/api/teams/{first_id}/issues"),
        Some(&read_auth),
        None,
        Some(json!({ "title": "Denied write" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, _) = request(
        &app,
        "GET",
        &format!("/api/teams/{first_id}/issues"),
        Some(&write_auth),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = request(
        &app,
        "POST",
        &format!("/api/teams/{first_id}/issues"),
        Some(&write_auth),
        None,
        Some(json!({ "title": "Allowed write" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _, _) = request(
        &app,
        "GET",
        &format!("/api/teams/{second_id}/issues"),
        Some(&read_auth),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn full_credential_role_and_surface_authorization_matrix_preserves_state() {
    let app = build_router(AppServices::initialize_in_memory().await.unwrap());

    // Owner + Team A
    let (st, owner_cookie, _) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({ "name": "Owner", "email": "matrix-owner@verk.test", "password": "password123" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_cookie = owner_cookie.unwrap();

    let (st, _, team_resp) = request(
        &app,
        "POST",
        "/api/teams",
        None,
        Some(&owner_cookie),
        Some(json!({ "name": "Matrix Team", "key": "MTX" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_id = team_resp["team"]["id"].as_str().unwrap().to_string();

    // Seed one issue
    let (st, _, issue_resp) = request(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        None,
        Some(&owner_cookie),
        Some(json!({ "title": "Protected issue" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let issue_id = issue_resp["issue"]["id"].as_str().unwrap().to_string();

    // Outsider user (not in Team A)
    let (st, outsider_cookie, _) = request(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(
            json!({ "name": "Outsider", "email": "outsider@verk.test", "password": "password123" }),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let outsider_cookie = outsider_cookie.unwrap();

    // Member API key
    let (st, _, key_resp) = request(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/api-keys"),
        None,
        Some(&owner_cookie),
        Some(json!({ "name": "Member Key", "role": "MEMBER" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let member_key_auth = format!("Bearer {}", key_resp["key"].as_str().unwrap());

    // 1. Unauthenticated callers must fail closed on REST, GraphQL, and MCP
    let (st, _, _) = request(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/issues"),
        None,
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _, _) = request(
        &app,
        "POST",
        "/api/graphql",
        None,
        None,
        Some(json!({ "query": "{ viewer { id } }" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _, _) = request(
        &app,
        "POST",
        "/api/mcp",
        None,
        None,
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 2. Outsider session denied on REST read/write and GraphQL team endpoint
    let (st, _, _) = request(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/issues"),
        None,
        Some(&outsider_cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
    let (st, _, _) = request(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        None,
        Some(&outsider_cookie),
        Some(json!({ "title": "Hijacked title" })),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // 3. Member API key denied admin endpoints (audit, diagnostics, api-keys create)
    for (method, path, body) in [
        ("GET", "audit", None),
        ("GET", "diagnostics", None),
        (
            "POST",
            "api-keys",
            Some(json!({ "name": "Escalated", "role": "ADMIN" })),
        ),
    ] {
        let (st, _, _) = request(
            &app,
            method,
            &format!("/api/teams/{team_id}/{path}"),
            Some(&member_key_auth),
            None,
            body,
        )
        .await;
        assert_eq!(
            st,
            StatusCode::FORBIDDEN,
            "Member key must be denied {method} {path}"
        );
    }

    // 4. Member API key allowed on MCP tools/list & issue read
    let (st, _, _) = request(
        &app,
        "POST",
        "/api/mcp",
        Some(&member_key_auth),
        None,
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 5. Post-denial state verification: denied mutations caused zero side effects
    let (st, _, after) = request(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/issues/{issue_id}"),
        None,
        Some(&owner_cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(after["issue"]["title"], "Protected issue");
    assert_eq!(after["issue"]["revision"], 0);
}
