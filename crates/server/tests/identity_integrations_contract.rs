use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_domain::{DomainError, sign_webhook_payload};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::webhooks_inbound::{scim_delete_user, scim_get_user, scim_list_users_page};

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

#[tokio::test]
async fn inbound_signatures_and_scim_workspace_isolation_fail_closed() {
    let mut services = AppServices::initialize_test().await.unwrap();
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
        cross_workspace_create["detail"],
        "SCIM user could not be created"
    );

    assert_eq!(cross_workspace_create["status"], "409");
    assert_eq!(cross_workspace_create["scimType"], "uniqueness");
    assert!(
        !cross_workspace_create
            .to_string()
            .contains("two@example.com")
    );
    for method in ["GET", "DELETE"] {
        let (status, body) = call_scim(
            &app,
            method,
            &format!("/api/scim/Users/{user_two}"),
            &scim_headers,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    }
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
    let session = verk_services::auth::create_session_for_user(&services.db, provisioned_id)
        .await
        .unwrap();
    for invalid in [
        json!({"displayName":"Nonexistent"}),
        json!({"displayName":"Workspace One","externalId":team_two}),
    ] {
        let (status, _) = call_scim(
            &app,
            "POST",
            "/api/scim/Groups",
            &scim_headers,
            Some(invalid.to_string()),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(r#"UPDATE "Team" SET "scimGroupRoles"=$1 WHERE id=$2"#)
        .bind(json!({"Workspace One":"ADMIN"}).to_string())
        .bind(&team_one)
        .execute(tx.conn())
        .await
        .unwrap();
    sqlx::query(
        r#"UPDATE "WorkspaceMember" SET role='ADMIN' WHERE "workspaceId"=$1 AND "userId"=$2"#,
    )
    .bind(&workspace_one)
    .bind(provisioned_id)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();
    let (status,group)=call_scim(&app,"POST","/api/scim/Groups",&scim_headers,
        Some(json!({"displayName":"workspace one","members":[{"value":"provisioned@example.com"},{"value":user_two}]}).to_string())).await;
    assert_eq!(status, StatusCode::CREATED, "{group}");
    assert_eq!(group["id"], team_one);
    let role = |group: &Value, user: &str| {
        group["members"]
            .as_array()
            .unwrap()
            .iter()
            .find(|m| m["value"] == user)
            .map(|m| m["role"].clone())
    };
    assert_eq!(role(&group, provisioned_id), Some(json!("ADMIN")));
    assert_eq!(role(&group, &user_one), Some(json!("OWNER")));
    assert_eq!(role(&group, &user_two), None);
    let id = group["id"].as_str().unwrap();
    let path = format!("/api/scim/Groups/{id}");
    let operations = json!({"Operations":[{"op":"replace","path":"displayName","value":"Should roll back"},{"op":"add","path":"members","value":[{"value":provisioned_id,"role":"OWNER"}]}]});
    let (status, err) = call_scim(
        &app,
        "PATCH",
        &path,
        &scim_headers,
        Some(operations.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(err["scimType"], "invalidValue");
    let (_, unchanged) = call_scim(&app, "GET", &path, &scim_headers, None).await;
    assert_eq!(group, unchanged);
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(r#"INSERT INTO "ApiKey"(id,"teamId","createdById",name,"keyHash",prefix) VALUES ('directory-fixture',$1,$2,'fixture','synthetic','fixture')"#)
        .bind(id).bind(provisioned_id).execute(tx.conn()).await.unwrap();
    tx.commit().await.unwrap();
    for _ in 0..2 {
        let remove = json!({"Operations":[{"op":"Remove","path":format!("members[value eq \"{provisioned_id}\"]")}]});
        let (status, empty) = call_scim(
            &app,
            "PATCH",
            &path,
            &scim_headers,
            Some(remove.to_string()),
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{empty}");
        assert_eq!(empty["members"].as_array().unwrap().len(), 1);
        assert_eq!(role(&empty, &user_one), Some(json!("OWNER")));
    }
    assert!(
        sqlx::query_scalar::<_, bool>(
            r#"SELECT "revokedAt" IS NOT NULL FROM "ApiKey" WHERE id='directory-fixture'"#
        )
        .fetch_one(services.db.reader())
        .await
        .unwrap()
    );
    for op in ["add", "add", "replace"] {
        let patch = json!({"Operations":[{"op":op,"path":"members","value":[{"value":provisioned_id,"role":"guest"}]}]});
        let (status, updated) =
            call_scim(&app, "PATCH", &path, &scim_headers, Some(patch.to_string())).await;
        assert_eq!(status, StatusCode::OK, "{updated}");
        assert_eq!(updated["members"].as_array().unwrap().len(), 2);
        assert_eq!(role(&updated, provisioned_id), Some(json!("GUEST")));
        assert_eq!(role(&updated, &user_one), Some(json!("OWNER")));
    }
    let (status, _) = call_scim(
        &app,
        "PUT",
        &path,
        &scim_headers,
        Some(
            json!({"displayName":"Support","members":[{"value":provisioned_id,"role":"OWNER"}]})
                .to_string(),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, replaced) = call_scim(
        &app,
        "PUT",
        &path,
        &scim_headers,
        Some(
            json!({
                "displayName":"Workspace One","members":[{"value":provisioned_id}]
            })
            .to_string(),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(role(&replaced, &user_one), Some(json!("OWNER")));
    assert_eq!(role(&replaced, provisioned_id), Some(json!("GUEST")));
    let (status, _) = call_scim(&app, "DELETE", &path, &scim_headers, None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, remaining) = call_scim(&app, "GET", &path, &scim_headers, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(remaining["members"].as_array().unwrap().len(), 1);
    assert_eq!(role(&remaining, &user_one), Some(json!("OWNER")));
    let actions:Vec<String>=sqlx::query_scalar(r#"SELECT action FROM "AuditLog" WHERE "workspaceId"=$1 AND "teamId"=$2 AND "targetType"='SCIM_GROUP' ORDER BY sequence_no"#)
        .bind(&workspace_one).bind(&team_one).fetch_all(services.db.reader()).await.unwrap();
    assert_eq!(
        actions,
        [
            "scim.group.linked",
            "scim.group.patched",
            "scim.group.patched",
            "scim.group.patched",
            "scim.group.patched",
            "scim.group.patched",
            "scim.group.replaced",
            "scim.group.emptied"
        ]
    );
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
    assert_eq!(
        sqlx::query_scalar::<_, i64>(r#"SELECT COUNT(*) FROM "Session" WHERE "userId"=$1"#)
            .bind(provisioned_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap(),
        0
    );
    assert!(
        verk_services::auth::authenticate_session(&services.db, &session.session_token)
            .await
            .is_err()
    );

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
