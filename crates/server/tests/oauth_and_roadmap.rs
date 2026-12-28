use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use base64::Engine;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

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
    let services = AppServices::initialize_test().await.unwrap();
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
    let payload: String = sqlx::query_scalar(r#"SELECT "payload" FROM "ResetDelivery""#)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
    assert!(!payload.contains("alice@verk.local"));
    let message: Value =
        serde_json::from_str(&services.secrets.decrypt(&payload).unwrap()).unwrap();
    assert_eq!(message["to"], "alice@verk.local");
    let reset_tok = message["resetUrl"]
        .as_str()
        .unwrap()
        .strip_prefix(&format!("{}/reset/", services.config.base_url))
        .unwrap();
    assert!(!payload.contains(reset_tok));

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

    let remaining: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "ResetDelivery""#)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
    assert_eq!(remaining, 0);
    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/auth/reset-password",
        None,
        None,
        Some(json!({"token":reset_tok,"newPassword":"replayedpassword"})),
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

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

#[tokio::test]
async fn mcp_oauth21_discovery_pkce_refresh_and_connected_app_revoke() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services.clone());

    // 1. Register local solo user & team
    let (st, cookie, _) = req_json(
        &app,
        "POST",
        "/api/auth/register",
        None,
        None,
        Some(json!({
            "name": "Solo Dev",
            "email": "solo@verk.local",
            "password": "password123"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let cookie = cookie.unwrap();

    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        None,
        Some(json!({ "name": "Solo Product", "key": "SOL" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // 2. Unauthenticated MCP request returns 401 with RFC 9728 WWW-Authenticate discovery header
    let unauth_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/mcp")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(unauth_resp.status(), StatusCode::UNAUTHORIZED);
    let www_auth = unauth_resp
        .headers()
        .get(header::WWW_AUTHENTICATE)
        .and_then(|v| v.to_str().ok())
        .expect("MCP 401 must include WWW-Authenticate header");
    assert!(
        www_auth.contains("/.well-known/oauth-protected-resource/api/mcp"),
        "Unexpected WWW-Authenticate header: {www_auth}"
    );

    // 3. Client discovers protected resource metadata & authorization server metadata
    let (st, _, prm) = req_json(
        &app,
        "GET",
        "/.well-known/oauth-protected-resource/api/mcp",
        None,
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(prm["resource"].as_str().unwrap().ends_with("/api/mcp"));

    let (st, _, asm) = req_json(
        &app,
        "GET",
        "/.well-known/oauth-authorization-server",
        None,
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        asm["authorization_endpoint"]
            .as_str()
            .unwrap()
            .ends_with("/oauth/authorize")
    );
    assert!(
        asm["token_endpoint"]
            .as_str()
            .unwrap()
            .ends_with("/api/oauth/token")
    );
    assert!(
        asm["registration_endpoint"]
            .as_str()
            .unwrap()
            .ends_with("/api/oauth/register")
    );

    // 4. Client performs Dynamic Client Registration (RFC 7591)
    let redirect_uri = "http://127.0.0.1:49152/oauth/callback";
    let (st, _, reg) = req_json(
        &app,
        "POST",
        "/api/oauth/register",
        None,
        None,
        Some(json!({
            "client_name": "Cursor IDE",
            "redirect_uris": [redirect_uri]
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let client_id = reg["client_id"].as_str().unwrap().to_string();

    // 5. Consent UI looks up client metadata
    let (st, _, client_info) = req_json(
        &app,
        "GET",
        &format!("/api/oauth/clients/{client_id}"),
        None,
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(client_info["client"]["name"], "Cursor IDE");

    // 6. User approves in consent screen (omitting teamId auto-selects solo team!)
    let verifier = "mcp_pkce_verifier_0123456789abcdefghijklmnopqrstuvwxyz";
    let mut dig = Sha256::new();
    dig.update(verifier.as_bytes());
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(dig.finalize());

    let (st, _, authz) = req_json(
        &app,
        "POST",
        "/api/oauth/authorize",
        Some(&cookie),
        None,
        Some(json!({
            "clientId": client_id,
            "redirectUri": redirect_uri,
            "codeChallenge": challenge,
            "scope": "mcp"
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let code = authz["code"].as_str().unwrap().to_string();

    // 7. Client exchanges code using standard RFC 6749 application/x-www-form-urlencoded
    let form_body = format!(
        "grant_type=authorization_code&code={code}&code_verifier={verifier}&redirect_uri=http%3A%2F%2F127.0.0.1%3A49152%2Foauth%2Fcallback"
    );
    let token_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/oauth/token")
                .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
                .body(Body::from(form_body))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(token_resp.status(), StatusCode::OK);
    let token_bytes = axum::body::to_bytes(token_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let tokens: Value = serde_json::from_slice(&token_bytes).unwrap();
    let access_token = tokens["access_token"].as_str().unwrap().to_string();
    let refresh_token = tokens["refresh_token"].as_str().unwrap().to_string();
    assert!(access_token.starts_with("verk_oa_"));
    assert!(refresh_token.starts_with("verk_rt_"));

    // 8. Client uses OAuth Bearer token to list MCP tools and create an issue (zero API keys!)
    let (st, _, tools_res) = req_json(
        &app,
        "POST",
        "/api/mcp",
        None,
        Some(&access_token),
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(!tools_res["result"]["tools"].as_array().unwrap().is_empty());

    let (st, _, create_res) = req_json(
        &app,
        "POST",
        "/api/mcp",
        None,
        Some(&access_token),
        Some(json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "create_issue",
                "arguments": { "title": "Created over OAuth 2.1 MCP" }
            }
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(create_res.get("error").is_none(), "{create_res}");

    // 9. Client refreshes token via form-urlencoded grant_type=refresh_token
    let refresh_form = format!("grant_type=refresh_token&refresh_token={refresh_token}");
    let refresh_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/oauth/token")
                .header(header::CONTENT_TYPE, "application/x-www-form-urlencoded")
                .body(Body::from(refresh_form))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(refresh_resp.status(), StatusCode::OK);
    let refreshed: Value = serde_json::from_slice(
        &axum::body::to_bytes(refresh_resp.into_body(), 1024 * 1024)
            .await
            .unwrap(),
    )
    .unwrap();
    let rotated_access = refreshed["access_token"].as_str().unwrap().to_string();
    assert_ne!(rotated_access, access_token);

    // Rotated token works on MCP while old access token is invalidated
    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/mcp",
        None,
        Some(&access_token),
        Some(json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/mcp",
        None,
        Some(&rotated_access),
        Some(json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 10. User sees Connected App in Settings and revokes it in one click
    let (st, _, apps_list) = req_json(
        &app,
        "GET",
        "/api/account/connected-apps",
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let apps = apps_list["apps"].as_array().unwrap();
    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0]["appName"], "Cursor IDE");
    let grant_id = apps[0]["id"].as_str().unwrap();

    let (st, _, _) = req_json(
        &app,
        "DELETE",
        &format!("/api/account/connected-apps/{grant_id}"),
        Some(&cookie),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Revoked grant is immediately rejected by MCP with 401
    let (st, _, _) = req_json(
        &app,
        "POST",
        "/api/mcp",
        None,
        Some(&rotated_access),
        Some(json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 11. Verk AI Agent Skill distribution endpoints serve SKILL.md and verk-skill.zip
    let md_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/mcp/skill.md")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(md_resp.status(), StatusCode::OK);
    let md_bytes = axum::body::to_bytes(md_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    assert!(String::from_utf8_lossy(&md_bytes).contains("# Verk"));

    let zip_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method("GET")
                .uri("/api/mcp/skill.zip")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(zip_resp.status(), StatusCode::OK);
    let zip_bytes = axum::body::to_bytes(zip_resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    use std::io::Read;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).unwrap();
    let files = verk_services::skill_bundle::skill_bundle_files();
    assert_eq!(archive.len(), files.len());
    assert_eq!(
        md_bytes.as_ref(),
        verk_services::skill_bundle::VERK_SKILL_MD.as_bytes()
    );
    for (path, source) in files {
        let mut installed = String::new();
        archive
            .by_name(&format!("verk/{path}"))
            .unwrap()
            .read_to_string(&mut installed)
            .unwrap();
        assert_eq!(&installed, source);
        for obsolete in [
            "Next.js",
            "IndexedDB outbox",
            "mcp:smoke",
            "<your-verk-host>",
        ] {
            assert!(!installed.contains(obsolete), "{path} contains {obsolete}");
        }
    }
}
