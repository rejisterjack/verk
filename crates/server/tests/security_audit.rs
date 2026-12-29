use std::io::Read;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn call_raw(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Vec<u8>) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    let req = if let Some(v) = body {
        b.header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(v.to_string()))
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
    let bytes = axum::body::to_bytes(resp.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap()
        .to_vec();
    (st, ck, bytes)
}

/// Phase 6 Security Review Audit:
/// 1. All API, GraphQL, MCP, and file endpoints require authentication even on loopback.
/// 2. Diagnostics JSON and redacted diagnostics ZIP bundle contain zero secrets.
#[tokio::test]
async fn loopback_auth_and_zero_secret_diagnostics_audit() {
    let mut services = AppServices::initialize_test().await.unwrap();
    std::sync::Arc::make_mut(&mut services.config).webhook_allow_private = true;
    let app = build_router(services.clone());

    // 1. Unauthenticated requests must be rejected with 401
    for (method, path) in [
        ("GET", "/api/teams"),
        ("GET", "/api/workspaces"),
        ("POST", "/api/graphql"),
        ("POST", "/api/mcp"),
        ("GET", "/api/files/teams/t1/secret.txt"),
    ] {
        let (st, _, _) = call_raw(&app, method, path, None, Some(json!({}))).await;
        assert_eq!(
            st,
            StatusCode::UNAUTHORIZED,
            "{method} {path} must require authentication on loopback"
        );
    }

    // 2. Seed secrets across API keys, service accounts, integration credentials, and webhooks
    let (_, cookie, _) = call_raw(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({ "name": "Sec", "email": "sec@verk.local", "password": "MyUltraSecretPassword99!" })),
    )
    .await;
    let cookie = cookie.unwrap();

    let (_, _, team_bytes) = call_raw(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        Some(json!({ "name": "SecTeam", "key": "SEC" })),
    )
    .await;
    let tid = serde_json::from_slice::<Value>(&team_bytes).unwrap()["team"]["id"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, _, key_bytes) = call_raw(
        &app,
        "POST",
        &format!("/api/teams/{tid}/api-keys"),
        Some(&cookie),
        Some(json!({ "name": "ProbeKey", "role": "MEMBER" })),
    )
    .await;
    let api_key = serde_json::from_slice::<Value>(&key_bytes).unwrap()["key"]
        .as_str()
        .unwrap()
        .to_string();

    let (_, _, sa_bytes) = call_raw(
        &app,
        "POST",
        &format!("/api/teams/{tid}/service-accounts"),
        Some(&cookie),
        Some(json!({ "name": "ProbeSA", "role": "MEMBER", "scopes": ["*"] })),
    )
    .await;
    let sa_token = serde_json::from_slice::<Value>(&sa_bytes).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_string();

    let cred_secret = "sk_live_NEVER_LEAK_IN_DIAGNOSTICS_12345";
    let (st, _, _) = call_raw(
        &app,
        "POST",
        &format!("/api/teams/{tid}/credentials"),
        Some(&cookie),
        Some(json!({ "provider": "slack", "name": "Bot", "secret": cred_secret })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (status, _, wh_bytes) = call_raw(
        &app,
        "POST",
        &format!("/api/teams/{tid}/webhooks"),
        Some(&cookie),
        Some(json!({ "url": "https://127.0.0.1/hook", "format": "verk" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let wh_secret = serde_json::from_slice::<Value>(&wh_bytes).unwrap()["webhook"]["secret"]
        .as_str()
        .unwrap()
        .to_string();

    let forbidden_secrets = [
        "MyUltraSecretPassword99!",
        api_key.as_str(),
        sa_token.as_str(),
        cred_secret,
        wh_secret.as_str(),
    ];

    services
        .storage
        .put(&format!("teams/{tid}/probe.txt"), b"abc")
        .await
        .unwrap();
    services
        .storage
        .put(&format!("teams/{tid}extra/other.txt"), b"foreign")
        .await
        .unwrap();
    assert_eq!(services.storage.total_bytes().await.unwrap(), 10);

    // Inspect diagnostics JSON
    let (st, _, diag_bytes) = call_raw(
        &app,
        "GET",
        &format!("/api/teams/{tid}/diagnostics"),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let diag_str = String::from_utf8(diag_bytes).unwrap();
    let diagnostics: Value = serde_json::from_str(&diag_str).unwrap();
    assert_eq!(diagnostics["storage"]["bytes"], 3);
    assert!(diagnostics["storage"].get("root").is_none());
    assert!(!diag_str.contains("verk/test/"));
    for secret in forbidden_secrets {
        assert!(
            !diag_str.contains(secret),
            "Diagnostics JSON leaked a secret!"
        );
    }

    // Inspect credentials list endpoint
    let (st, _, creds_bytes) = call_raw(
        &app,
        "GET",
        &format!("/api/teams/{tid}/credentials"),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let creds_str = String::from_utf8(creds_bytes).unwrap();
    assert!(!creds_str.contains(cred_secret));

    // Inspect redacted diagnostics ZIP bundle
    let (st, _, zip_bytes) = call_raw(
        &app,
        "GET",
        &format!("/api/teams/{tid}/diagnostics/bundle"),
        Some(&cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zip_bytes)).unwrap();
    assert_eq!(archive.len(), 1);
    let mut entry = archive.by_name("diagnostics.json").unwrap();
    let mut content = String::new();
    entry.read_to_string(&mut content).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&content).unwrap()["storageBytes"],
        3
    );
    assert!(!content.contains("verk/test/"));
    for secret in forbidden_secrets {
        assert!(
            !content.contains(secret),
            "Diagnostics ZIP bundle leaked a secret!"
        );
    }
}
