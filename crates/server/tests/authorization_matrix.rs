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
