use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Option<String>, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    let request = if let Some(body) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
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
    let body = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, cookie, body)
}

async fn register(app: &axum::Router, name: &str, email: &str) -> String {
    let (status, cookie, _) = call(
        app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({ "name": name, "email": email, "password": "password123" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    cookie.unwrap()
}

async fn create_team(app: &axum::Router, cookie: &str, name: &str, key: &str) -> String {
    let (status, _, body) = call(
        app,
        "POST",
        "/api/teams",
        Some(cookie),
        Some(json!({ "name": name, "key": key })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    body["team"]["id"].as_str().unwrap().to_string()
}

async fn join_team(
    app: &axum::Router,
    team_id: &str,
    owner_cookie: &str,
    user_cookie: &str,
    email: &str,
    role: &str,
) -> String {
    let (status, _, invite) = call(
        app,
        "POST",
        &format!("/api/teams/{team_id}/invites"),
        Some(owner_cookie),
        Some(json!({ "email": email, "role": role })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let token = invite["token"].as_str().unwrap();
    let (status, _, _) = call(
        app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(user_cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, members) = call(
        app,
        "GET",
        &format!("/api/teams/{team_id}/members"),
        Some(owner_cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    members["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["email"] == email)
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string()
}

#[tokio::test]
async fn views_require_valid_filters_and_owner_or_admin_mutation() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "view-owner@verk.test").await;
    let peer = register(&app, "Peer", "view-peer@verk.test").await;
    let team_id = create_team(&app, &owner, "Views", "VEW").await;
    let peer_membership = join_team(
        &app,
        &team_id,
        &owner,
        &peer,
        "view-peer@verk.test",
        "MEMBER",
    )
    .await;

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/views"),
        Some(&owner),
        Some(json!({ "name": "Bad", "filter": { "unknown": "value" } })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, created) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/views"),
        Some(&owner),
        Some(json!({
            "name": "Owner view",
            "filter": { "status": "TODO" },
            "layout": "LIST",
            "shared": true
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let view_id = created["view"]["id"].as_str().unwrap();

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/views/{view_id}"),
        Some(&peer),
        Some(json!({ "name": "Peer rewrite" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/views/{view_id}"),
        Some(&peer),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{peer_membership}"),
        Some(&owner),
        Some(json!({ "role": "ADMIN" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, updated) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/views/{view_id}"),
        Some(&peer),
        Some(json!({ "name": "Admin rewrite", "shared": false, "layout": "BOARD" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["name"], "Admin rewrite");
    assert_eq!(updated["shared"], false);
    assert_eq!(updated["layout"], "BOARD");
}

#[tokio::test]
async fn search_scopes_before_limit_and_honors_filters_and_team_boundary() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "search-owner@verk.test").await;
    let guest = register(&app, "Guest", "search-guest@verk.test").await;
    let team_id = create_team(&app, &owner, "Search", "SRC").await;
    let other_team = create_team(&app, &owner, "Other", "OTH").await;

    let (_, _, allowed_project) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(&owner),
        Some(json!({ "name": "Allowed" })),
    )
    .await;
    let allowed_project = allowed_project["project"]["id"].as_str().unwrap();
    let (_, _, hidden_project) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(&owner),
        Some(json!({ "name": "Hidden" })),
    )
    .await;
    let hidden_project = hidden_project["project"]["id"].as_str().unwrap();

    let (_, _, allowed_issue) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner),
        Some(json!({
            "title": "Needle allowed",
            "projectId": allowed_project,
            "status": "TODO",
            "priority": "HIGH"
        })),
    )
    .await;
    let allowed_issue_id = allowed_issue["issue"]["id"].as_str().unwrap();
    let (_, _, other_issue) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner),
        Some(json!({
            "title": "Needle hidden newer",
            "projectId": hidden_project,
            "status": "TODO",
            "priority": "HIGH"
        })),
    )
    .await;
    let other_issue_id = other_issue["issue"]["id"].as_str().unwrap();
    call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner),
        Some(json!({
            "title": "Needle wrong status",
            "projectId": allowed_project,
            "status": "IN_PROGRESS",
            "priority": "LOW"
        })),
    )
    .await;
    call(
        &app,
        "POST",
        &format!("/api/teams/{other_team}/issues"),
        Some(&owner),
        Some(json!({ "title": "Needle other team", "status": "TODO" })),
    )
    .await;

    let guest_membership = join_team(
        &app,
        &team_id,
        &owner,
        &guest,
        "search-guest@verk.test",
        "GUEST",
    )
    .await;
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{guest_membership}"),
        Some(&owner),
        Some(json!({ "guestProjectIds": [allowed_project] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, search) = call(
        &app,
        "GET",
        &format!(
            "/api/teams/{team_id}/search?q=Needle%20kind%3Aissue%20status%3ATODO%20priority%3AHIGH&limit=1"
        ),
        Some(&guest),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let results = search["results"].as_array().unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0]["resourceId"], allowed_issue_id);

    let (status, _, invalid_favorite) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/favorites"),
        Some(&guest),
        Some(json!({ "kind": "issue", "targetId": other_issue_id })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{invalid_favorite}");
}

#[tokio::test]
async fn my_issues_activity_includes_comment_authors_and_supports_pages() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "activity-owner@verk.test").await;
    let peer = register(&app, "Peer", "activity-peer@verk.test").await;
    let team_id = create_team(&app, &owner, "Activity", "ACT").await;
    join_team(
        &app,
        &team_id,
        &owner,
        &peer,
        "activity-peer@verk.test",
        "MEMBER",
    )
    .await;
    let (_, _, issue) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner),
        Some(json!({ "title": "Discuss activity" })),
    )
    .await;
    let issue_id = issue["issue"]["id"].as_str().unwrap();
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues/{issue_id}/comments"),
        Some(&peer),
        Some(json!({ "body": "I participated" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let (status, _, activity) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/my-issues?tab=activity&page=0"),
        Some(&peer),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(activity["issues"][0]["id"], issue_id);
    assert_eq!(activity["page"], 0);
    assert_eq!(activity["more"], false);

    let (status, _, invalid) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/my-issues?tab=unknown"),
        Some(&peer),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{invalid}");
}

#[tokio::test]
async fn personal_workspace_feed_limits_visibility_and_preserves_each_layout() {
    let app = build_router(AppServices::initialize_test().await.unwrap());
    let owner = register(&app, "Owner", "multi@verk.test").await;
    let peer = register(&app, "Peer", "reader@verk.test").await;
    let first = create_team(&app, &owner, "Alpha", "AAA").await;
    let second = create_team(&app, &owner, "Beta", "BBB").await;
    let separate = create_team(&app, &peer, "Private", "PVT").await;
    join_team(&app, &first, &owner, &peer, "reader@verk.test", "MEMBER").await;
    for (id, who) in [
        (&first, &owner),
        (&second, &owner),
        (&first, &peer),
        (&separate, &peer),
    ] {
        let (status, _, _) = call(
            &app,
            "POST",
            &format!("/api/teams/{id}/issues"),
            Some(who),
            Some(json!({"title":id})),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED);
    }
    let endpoint = format!("/api/teams/{first}/my-issues?tab=created&workspace=true");
    let (_, _, all) = call(&app, "GET", &endpoint, Some(&owner), None).await;
    let rows = all["issues"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().any(|v|v["teamId"]==second && v["identifier"].as_str().unwrap().starts_with("BBB-")));
    let (_, _, limited) = call(&app, "GET", &endpoint, Some(&peer), None).await;
    assert_eq!(limited["issues"].as_array().unwrap().len(), 1);
    assert_eq!(limited["issues"][0]["teamId"], first);
    let (_, _, local) = call(
        &app,
        "GET",
        &endpoint.replace("true", "false"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(local["issues"].as_array().unwrap().len(), 1);
    let tabs = ["assigned", "created", "subscribed", "activity"];
    let prefs = |i: usize| json!({"openOnly":i%2==1,"compact":true,"unreadOnly":i>1,"layout":if i<2 {"cards"} else {"list"},"hidePriority":i==3});
    for (i, tab) in tabs.iter().enumerate() {
        let path = format!("/api/teams/{first}/my-issues/{tab}/settings");
        let (st, _, result) = call(&app, "PUT", &path, Some(&owner), Some(prefs(i))).await;
        assert_eq!(st, StatusCode::OK, "{result}");
    }
    for (i, tab) in tabs.iter().enumerate() {
        let path = format!("/api/teams/{second}/my-issues/{tab}/settings");
        let (_, _, result) = call(&app, "GET", &path, Some(&owner), None).await;
        assert_eq!(result, prefs(i));
        let path = format!("/api/teams/{first}/my-issues/{tab}/settings");
        let (_, _, result) = call(&app, "GET", &path, Some(&peer), None).await;
        assert_eq!(result["compact"], false);
        assert_eq!(result["layout"], "list");
    }
}
