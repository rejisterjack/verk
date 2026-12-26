use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::oauth_and_privacy::issue_password_reset_token;

async fn req_json(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    bearer: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    if let Some(tok) = bearer {
        b = b.header(header::AUTHORIZATION, format!("Bearer {tok}"));
    }
    let req = if let Some(val) = body {
        b.header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(val.to_string()))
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
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let json: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (st, ck, json)
}

#[tokio::test]
async fn oauth_pkce_flow_password_reset_and_dependency_cycle_detection() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services.clone());

    // Register user & create team
    let (st, cookie, _) = req_json(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({ "name": "Alice", "email": "alice@verk.local", "password": "oldpassword123" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let cookie = cookie.unwrap();

    let (_, _, team_res) = req_json(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        None,
        Some(json!({ "name": "Product", "key": "PRD" })),
    )
    .await;
    let team_id = team_res["team"]["id"].as_str().unwrap().to_string();

    // 1. OAuth 2.0 Dynamic Client Registration -> Authorize -> PKCE S256 Token Exchange -> Use Token -> Revoke
    let (st, _, dcr) = req_json(
        &app,
        "POST",
        "/api/oauth/register",
        None,
        None,
        Some(
            json!({ "client_name": "Cursor Local", "redirect_uris": ["http://localhost:9999/cb"] }),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let client_id = dcr["client_id"].as_str().unwrap();

    let verifier = "my-super-long-pkce-code-verifier-1234567890";
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(hasher.finalize());

    let (st, _, authz) = req_json(
        &app,
        "POST",
        "/api/oauth/authorize",
        Some(&cookie),
        None,
        Some(json!({
            "clientId": client_id,
            "redirectUri": "http://localhost:9999/cb",
            "codeChallenge": challenge,
            "scope": "read write",
            "teamId": team_id,
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let code = authz["code"].as_str().unwrap();

    let (st, _, tok) = req_json(
        &app,
        "POST",
        "/api/oauth/token",
        None,
        None,
        Some(json!({
            "code": code,
            "code_verifier": verifier,
            "redirect_uri": "http://localhost:9999/cb",
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let access_token = tok["access_token"].as_str().unwrap();

    // Use OAuth Bearer token against team API
    let (st, _, _) = req_json(
        &app,
        "GET",
        &format!("/api/teams/{team_id}"),
        None,
        Some(access_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Revoke token -> subsequent call fails with 401
    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/oauth/revoke",
        None,
        None,
        Some(json!({ "token": access_token })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, _) = req_json(
        &app,
        "GET",
        &format!("/api/teams/{team_id}"),
        None,
        Some(access_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 2. Project dependency cycle detection on Roadmap
    let (_, _, p1) = req_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(&cookie),
        None,
        Some(json!({ "name": "Project A" })),
    )
    .await;
    let (_, _, p2) = req_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(&cookie),
        None,
        Some(json!({ "name": "Project B" })),
    )
    .await;
    let p1_id = p1["project"]["id"].as_str().unwrap();
    let p2_id = p2["project"]["id"].as_str().unwrap();

    req_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects/dependencies"),
        Some(&cookie),
        None,
        Some(json!({ "projectId": p1_id, "dependsOnId": p2_id })),
    )
    .await;
    req_json(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects/dependencies"),
        Some(&cookie),
        None,
        Some(json!({ "projectId": p2_id, "dependsOnId": p1_id })),
    )
    .await;

    let (st, _, roadmap) = req_json(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/roadmap"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        !roadmap["conflicts"].as_array().unwrap().is_empty(),
        "Circular project dependency must be flagged on roadmap"
    );

    // 3. Password reset token flow
    let (st, _, forgot) = req_json(
        &app,
        "POST",
        "/api/auth/forgot-password",
        None,
        None,
        Some(json!({ "email": "alice@verk.local" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(forgot, json!({ "ok": true }));
    let reset_tok = issue_password_reset_token(&services.db, "alice@verk.local")
        .await
        .unwrap()
        .unwrap();

    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/auth/reset-password",
        None,
        None,
        Some(json!({ "token": reset_tok, "newPassword": "newpassword456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, _) = req_json(&app, "GET", "/api/auth/me", Some(&cookie), None, None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    let (st, new_cookie, _) = req_json(
        &app,
        "POST",
        "/api/auth/login",
        None,
        None,
        Some(json!({ "email": "alice@verk.local", "password": "newpassword456" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let new_cookie = new_cookie.unwrap();

    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/account/erase",
        Some(&new_cookie),
        None,
        Some(json!({ "confirmation": "DELETE MY ACCOUNT", "password": "wrong-password" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/account/erase",
        Some(&new_cookie),
        None,
        Some(json!({ "confirmation": "DELETE MY ACCOUNT", "password": "newpassword456" })),
    )
    .await;
    // A refused erasure must leave the sole owner's access intact. The governance
    // contract covers successful erasure after both ownerships have successors.
    assert_eq!(st, StatusCode::CONFLICT);
    let (st, _, _) = req_json(&app, "GET", "/api/auth/me", Some(&new_cookie), None, None).await;
    assert_eq!(st, StatusCode::OK);
}
