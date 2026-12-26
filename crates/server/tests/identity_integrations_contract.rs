use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_domain::{
    AuthVia, DomainError, Principal, Role, TeamActor, sign_webhook_payload,
};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::events::DomainEventRecord;
use verk_services::integrations::{
    create_webhook, delete_webhook, dispatch_webhooks_for_event, retry_webhook_delivery,
    rotate_webhook_secret, set_webhook_enabled, update_webhook,
    validate_webhook_url_resolved,
};
use verk_services::phase4_areas5_12::list_webhook_deliveries;
use verk_services::webhooks_inbound::{
    scim_delete_user, scim_get_user, scim_list_users_page,
};

async fn call_app(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<String>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    for (name, value) in extra_headers {
        builder = builder.header(*name, *value);
    }
    let request = if let Some(body) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body))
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
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes).into_owned() }))
    };
    (status, cookie, body)
}

async fn call_scim(
    app: &axum::Router,
    method: &str,
    uri: &str,
    extra_headers: &[(&str, &str)],
    body: Option<String>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    for (name, value) in extra_headers {
        builder = builder.header(*name, *value);
    }
    let request = if let Some(body) = body {
        builder
            .header(header::CONTENT_TYPE, "application/scim+json")
            .body(Body::from(body))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    assert_eq!(
        response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok()),
        Some("application/scim+json")
    );
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    (status, body)
}

async fn create_workspace(
    app: &axum::Router,
    name: &str,
    email: &str,
    key: &str,
) -> (String, String, String) {
    let (status, cookie, registration) = call_app(
        app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(json!({ "name": name, "email": email, "password": "password123" }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{registration}");
    let cookie = cookie.unwrap();
    let user_id = registration["user"]["id"].as_str().unwrap().to_string();

    let (status, _, team) = call_app(
        app,
        "POST",
        "/api/teams",
        Some(&cookie),
        &[],
        Some(json!({ "name": name, "key": key }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{team}");
    (
        team["team"]["workspaceId"].as_str().unwrap().to_string(),
        team["team"]["id"].as_str().unwrap().to_string(),
        user_id,
    )
}

fn admin_actor(workspace_id: &str, team_id: &str, user_id: &str, email: &str) -> TeamActor {
    TeamActor {
        principal: Principal {
            user_id: user_id.to_string(),
            email: email.to_string(),
            name: Some("Integration Admin".to_string()),
            via: AuthVia::Session,
            api_key_id: None,
            service_account_id: None,
            scopes: vec!["*".to_string()],
        },
        workspace_id: workspace_id.to_string(),
        team_id: team_id.to_string(),
        team_slug: "integration-admin".to_string(),
        team_key: "INT".to_string(),
        role: Role::Admin,
        guest_project_ids: Vec::new(),
    }
}

#[tokio::test]
async fn inbound_signatures_and_scim_workspace_isolation_fail_closed() {
    let mut services = AppServices::initialize_in_memory().await.unwrap();
    let unconfigured_app = build_router(services.clone());

    for (method, uri) in [
        ("GET", "/api/health"),
        ("GET", "/api/scim/ServiceProviderConfig"),
        ("GET", "/api/scim/ResourceTypes"),
    ] {
        let (status, _, _) = call_app(&unconfigured_app, method, uri, None, &[], None).await;
        assert_eq!(status, StatusCode::OK, "discovery route {uri}");
    }

    let github_body = json!({ "zen": "keep it logically awesome" }).to_string();
    let gitlab_body = json!({ "object_attributes": {} }).to_string();
    let slack_body = json!({ "type": "url_verification", "challenge": "verified" }).to_string();
    for (uri, headers, body) in [
        (
            "/api/github/webhook",
            vec![("x-github-event", "ping"), ("x-hub-signature-256", "bad")],
            github_body.clone(),
        ),
        (
            "/api/gitlab/webhook",
            vec![("x-gitlab-token", "bad")],
            gitlab_body.clone(),
        ),
        (
            "/api/slack/events",
            vec![
                ("x-slack-request-timestamp", "1"),
                ("x-slack-signature", "bad"),
            ],
            slack_body.clone(),
        ),
    ] {
        let (status, _, _) =
            call_app(&unconfigured_app, "POST", uri, None, &headers, Some(body)).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{uri}");
    }
    let (status, _, _) = call_app(
        &unconfigured_app,
        "GET",
        "/api/scim/Users",
        None,
        &[(header::AUTHORIZATION.as_str(), "Bearer scim-secret")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);

    let (workspace_one, team_one, user_one) =
        create_workspace(&unconfigured_app, "Workspace One", "one@example.com", "ONE").await;
    let (workspace_two, team_two, user_two) =
        create_workspace(&unconfigured_app, "Workspace Two", "two@example.com", "TWO").await;
    assert_ne!(workspace_one, workspace_two);

    {
        let security = &mut Arc::make_mut(&mut services.config).inbound_security;
        security.github_webhook_secret = Some("github-secret".to_string());
        security.gitlab_webhook_secret = Some("gitlab-secret".to_string());
        security.slack_signing_secret = Some("slack-secret".to_string());
        security.scim_token = Some("scim-secret".to_string());
        security.scim_workspace_id = Some(workspace_one.clone());
    }
    let app = build_router(services.clone());

    let github_signature = sign_webhook_payload("github-secret", &github_body);
    let (status, _, body) = call_app(
        &app,
        "POST",
        "/api/github/webhook",
        None,
        &[
            ("x-github-event", "ping"),
            ("x-hub-signature-256", &github_signature),
        ],
        Some(github_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let (status, _, _) = call_app(
        &app,
        "POST",
        "/api/github/webhook",
        None,
        &[("x-github-event", "ping"), ("x-hub-signature-256", "bad")],
        Some(github_body),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let (status, _, _) = call_app(
        &app,
        "POST",
        "/api/gitlab/webhook",
        None,
        &[("x-gitlab-token", "bad")],
        Some(gitlab_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, body) = call_app(
        &app,
        "POST",
        "/api/gitlab/webhook",
        None,
        &[("x-gitlab-token", "gitlab-secret")],
        Some(gitlab_body),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        .to_string();
    let slack_base = format!("v0:{timestamp}:{slack_body}");
    let slack_signature =
        sign_webhook_payload("slack-secret", &slack_base).replacen("sha256=", "v0=", 1);
    let (status, _, _) = call_app(
        &app,
        "POST",
        "/api/slack/events",
        None,
        &[
            ("x-slack-request-timestamp", &timestamp),
            ("x-slack-signature", "bad"),
        ],
        Some(slack_body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, challenge) = call_app(
        &app,
        "POST",
        "/api/slack/events",
        None,
        &[
            ("x-slack-request-timestamp", &timestamp),
            ("x-slack-signature", &slack_signature),
        ],
        Some(slack_body),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{challenge}");
    assert_eq!(challenge["challenge"], "verified");

    let scim_headers = [(header::AUTHORIZATION.as_str(), "Bearer scim-secret")];
    let (status, _, users) =
        call_app(&app, "GET", "/api/scim/Users", None, &scim_headers, None).await;
    assert_eq!(status, StatusCode::OK, "{users}");
    let user_ids: Vec<&str> = users["Resources"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|user| user["id"].as_str())
        .collect();
    assert!(user_ids.contains(&user_one.as_str()));
    assert!(!user_ids.contains(&user_two.as_str()));

    let (status, _, groups) =
        call_app(&app, "GET", "/api/scim/Groups", None, &scim_headers, None).await;
    assert_eq!(status, StatusCode::OK, "{groups}");
    let group_ids: Vec<&str> = groups["Resources"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|group| group["id"].as_str())
        .collect();
    assert_eq!(group_ids, vec![team_one.as_str()]);
    assert!(!group_ids.contains(&team_two.as_str()));

    let (status, _, _) = call_app(
        &app,
        "PATCH",
        &format!("/api/scim/Users/{user_two}"),
        None,
        &scim_headers,
        Some(json!({ "active": false }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = call_app(
        &app,
        "PATCH",
        "/api/scim/Users/does-not-exist",
        None,
        &scim_headers,
        Some(json!({ "active": false }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, _, cross_workspace_create) = call_app(
        &app,
        "POST",
        "/api/scim/Users",
        None,
        &scim_headers,
        Some(json!({ "userName": "two@example.com" }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT, "{cross_workspace_create}");
    assert_eq!(
        cross_workspace_create["error"],
        "SCIM user could not be created"
    );

    let (status, invalid_scim) = call_scim(
        &app,
        "POST",
        "/api/scim/Users",
        &scim_headers,
        Some(json!({ "userName": "not-an-email" }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid_scim}");
    assert_eq!(
        invalid_scim["schemas"][0],
        "urn:ietf:params:scim:api:messages:2.0:Error"
    );
    assert_eq!(invalid_scim["status"], "400");
    assert_eq!(invalid_scim["scimType"], "invalidValue");

    let (status, _, provisioned) = call_app(
        &app,
        "POST",
        "/api/scim/Users",
        None,
        &scim_headers,
        Some(
            json!({ "userName": "provisioned@example.com", "displayName": "Provisioned" })
                .to_string(),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{provisioned}");
    let provisioned_id = provisioned["id"].as_str().unwrap();
    let (status, _, patched) = call_app(
        &app,
        "PATCH",
        &format!("/api/scim/Users/{provisioned_id}"),
        None,
        &scim_headers,
        Some(json!({ "active": false }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{patched}");
    assert!(!patched["active"].as_bool().unwrap());

    let filtered = scim_list_users_page(
        &services.db,
        &workspace_one,
        Some("userName eq \"provisioned@example.com\""),
        1,
        1,
    )
    .await
    .unwrap();
    assert_eq!(filtered["totalResults"], 1);
    assert_eq!(filtered["itemsPerPage"], 1);
    assert_eq!(filtered["Resources"][0]["id"], provisioned_id);
    let empty_page = scim_list_users_page(&services.db, &workspace_one, None, 50, 10)
        .await
        .unwrap();
    assert_eq!(empty_page["totalResults"], 2);
    assert_eq!(empty_page["startIndex"], 50);
    assert_eq!(empty_page["itemsPerPage"], 0);
    assert!(matches!(
        scim_list_users_page(
            &services.db,
            &workspace_one,
            Some("displayName eq \"Provisioned\""),
            1,
            10,
        )
        .await,
        Err(DomainError::Validation(_))
    ));
    assert_eq!(
        scim_get_user(&services.db, &workspace_one, provisioned_id)
            .await
            .unwrap()["userName"],
        "provisioned@example.com"
    );
    assert!(matches!(
        scim_get_user(&services.db, &workspace_one, &user_two).await,
        Err(DomainError::NotFound(_))
    ));
    scim_delete_user(&services.db, &workspace_one, provisioned_id)
        .await
        .unwrap();
    assert!(matches!(
        scim_get_user(&services.db, &workspace_one, provisioned_id).await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        scim_delete_user(&services.db, &workspace_one, provisioned_id).await,
        Err(DomainError::NotFound(_))
    ));

    let (status, _, _) = call_app(
        &app,
        "GET",
        "/api/scim/Users",
        None,
        &[(header::AUTHORIZATION.as_str(), "Bearer wrong")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
}
