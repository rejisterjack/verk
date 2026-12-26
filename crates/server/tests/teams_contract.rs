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
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    let request = if let Some(body) = body {
        request
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(body.to_string()))
            .unwrap()
    } else {
        request.body(Body::empty()).unwrap()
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

async fn create_team(
    app: &axum::Router,
    cookie: &str,
    name: &str,
    workspace_id: Option<&str>,
) -> (StatusCode, Value) {
    let mut body = json!({ "name": name });
    if let Some(workspace_id) = workspace_id {
        body["workspaceId"] = json!(workspace_id);
    }
    let (status, _, body) = call(app, "POST", "/api/teams", Some(cookie), Some(body)).await;
    (status, body)
}

async fn invite(
    app: &axum::Router,
    owner_cookie: &str,
    team_id: &str,
    email: &str,
    role: &str,
) -> String {
    let (status, _, body) = call(
        app,
        "POST",
        &format!("/api/teams/{team_id}/invites"),
        Some(owner_cookie),
        Some(json!({ "email": email, "role": role })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["token"].as_str().unwrap().to_string()
}

async fn membership_id(
    app: &axum::Router,
    owner_cookie: &str,
    team_id: &str,
    email: &str,
) -> String {
    let (status, _, body) = call(
        app,
        "GET",
        &format!("/api/teams/{team_id}/members"),
        Some(owner_cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    body["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["email"] == email)
        .and_then(|member| member["id"].as_str())
        .unwrap()
        .to_string()
}

async fn workspace_membership_id(
    app: &axum::Router,
    owner_cookie: &str,
    workspace_id: &str,
    email: &str,
) -> String {
    let (status, _, body) = call(
        app,
        "GET",
        &format!("/api/workspaces/{workspace_id}/members"),
        Some(owner_cookie),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|member| member["email"] == email)
        .and_then(|member| member["id"].as_str())
        .unwrap()
        .to_string()
}

#[tokio::test]
async fn workspace_creation_and_invite_identity_are_authorized() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "owner@teams.test").await;
    let outsider = register(&app, "Outsider", "outsider@teams.test").await;
    let member = register(&app, "Member", "member@teams.test").await;
    let wrong = register(&app, "Wrong", "wrong@teams.test").await;

    let (status, created) = create_team(&app, &owner, "Core", None).await;
    assert_eq!(status, StatusCode::CREATED);
    let team_id = created["team"]["id"].as_str().unwrap();
    let workspace_id = created["team"]["workspaceId"].as_str().unwrap();

    let (status, _) = create_team(&app, &outsider, "Intrusion", Some(workspace_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let token = invite(&app, &owner, team_id, "member@teams.test", "MEMBER").await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&wrong),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _) = create_team(&app, &member, "Member Team", Some(workspace_id)).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn owner_and_guest_project_invariants_are_enforced() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "owner2@teams.test").await;
    let admin = register(&app, "Admin", "admin@teams.test").await;
    let guest = register(&app, "Guest", "guest@teams.test").await;

    let (_, created) = create_team(&app, &owner, "Alpha", None).await;
    let team_id = created["team"]["id"].as_str().unwrap();
    let workspace_id = created["team"]["workspaceId"].as_str().unwrap();
    let owner_membership = membership_id(&app, &owner, team_id, "owner2@teams.test").await;

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{owner_membership}"),
        Some(&owner),
        Some(json!({ "role": "MEMBER" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let token = invite(&app, &owner, team_id, "admin@teams.test", "ADMIN").await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&admin),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let admin_membership = membership_id(&app, &owner, team_id, "admin@teams.test").await;

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{owner_membership}"),
        Some(&admin),
        Some(json!({ "role": "MEMBER" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{admin_membership}"),
        Some(&owner),
        Some(json!({ "role": "OWNER" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{owner_membership}"),
        Some(&owner),
        Some(json!({ "role": "MEMBER" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let token = invite(&app, &admin, team_id, "guest@teams.test", "GUEST").await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&guest),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let guest_membership = membership_id(&app, &admin, team_id, "guest@teams.test").await;

    let (_, _, project) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/projects"),
        Some(&admin),
        Some(json!({ "name": "Alpha Project" })),
    )
    .await;
    let project_id = project["project"]["id"].as_str().unwrap();

    let (status, beta) = create_team(&app, &owner, "Beta", Some(workspace_id)).await;
    assert_eq!(status, StatusCode::CREATED);
    let beta_id = beta["team"]["id"].as_str().unwrap();
    let (_, _, foreign_project) = call(
        &app,
        "POST",
        &format!("/api/teams/{beta_id}/projects"),
        Some(&owner),
        Some(json!({ "name": "Beta Project" })),
    )
    .await;
    let foreign_project_id = foreign_project["project"]["id"].as_str().unwrap();

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{guest_membership}"),
        Some(&admin),
        Some(json!({ "guestProjectIds": [foreign_project_id] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}/members/{guest_membership}"),
        Some(&admin),
        Some(json!({ "guestProjectIds": [project_id] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

#[tokio::test]
async fn team_invite_update_and_removal_contracts_fail_closed() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "owner3@teams.test").await;
    let admin = register(&app, "Admin", "admin3@teams.test").await;
    let member = register(&app, "Member", "member3@teams.test").await;

    let (_, created) = create_team(&app, &owner, "Contract Team", None).await;
    let team_id = created["team"]["id"].as_str().unwrap();
    let owner_membership = membership_id(&app, &owner, team_id, "owner3@teams.test").await;

    for patch in [
        json!({}),
        json!({ "unknown": true }),
        json!({ "name": "Contract Team" }),
    ] {
        let (status, _, _) = call(
            &app,
            "PATCH",
            &format!("/api/teams/{team_id}"),
            Some(&owner),
            Some(patch),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{team_id}"),
        Some(&owner),
        Some(json!({ "isPrivate": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let first_token = invite(&app, &owner, team_id, "member3@teams.test", "MEMBER").await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/invites"),
        Some(&owner),
        Some(json!({ "email": "member3@teams.test", "role": "MEMBER" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let (status, _, invites) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/invites"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let invite_id = invites["invites"][0]["id"].as_str().unwrap();
    assert!(invites["invites"][0].get("token").is_none());

    let (status, _, resent) = call(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/invites/{invite_id}/resend"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{resent}");
    let resent_token = resent["token"].as_str().unwrap();
    assert_ne!(resent_token, first_token);

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{first_token}/accept"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{resent_token}/accept"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/invites"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let admin_token = invite(&app, &owner, team_id, "admin3@teams.test", "ADMIN").await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{admin_token}/accept"),
        Some(&admin),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let member_membership = membership_id(&app, &owner, team_id, "member3@teams.test").await;

    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/members/{owner_membership}"),
        Some(&admin),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/members/missing"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/teams/{team_id}/members/{member_membership}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, _, audit) = call(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/audit"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let actions = audit["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|entry| entry["action"].as_str())
        .collect::<Vec<_>>();
    for action in [
        "team.updated",
        "invite.sent",
        "invite.resent",
        "member.removed",
    ] {
        assert!(
            actions.contains(&action),
            "missing audit action {action}: {audit}"
        );
    }
}

#[tokio::test]
async fn workspace_detail_invites_and_members_enforce_visibility_and_owner_safety() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);
    let owner = register(&app, "Owner", "workspace-owner@teams.test").await;
    let member = register(&app, "Member", "workspace-member@teams.test").await;
    let workspace_only = register(&app, "Workspace", "workspace-only@teams.test").await;
    let wrong = register(&app, "Wrong", "workspace-wrong@teams.test").await;

    let (_, alpha) = create_team(&app, &owner, "Workspace Alpha", None).await;
    let alpha_id = alpha["team"]["id"].as_str().unwrap();
    let workspace_id = alpha["team"]["workspaceId"].as_str().unwrap();
    let (status, _, beta) = call(
        &app,
        "POST",
        &format!("/api/workspaces/{workspace_id}/teams"),
        Some(&owner),
        Some(json!({ "name": "Workspace Beta", "key": "WB" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{beta}");
    let beta_id = beta["team"]["id"].as_str().unwrap();
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{beta_id}"),
        Some(&owner),
        Some(json!({ "isPrivate": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let token = invite(
        &app,
        &owner,
        alpha_id,
        "workspace-member@teams.test",
        "MEMBER",
    )
    .await;
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{token}/accept"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, detail) = call(
        &app,
        "GET",
        &format!("/api/workspaces/{workspace_id}"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{detail}");
    let visible_ids = detail["workspace"]["teams"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|team| team["id"].as_str())
        .collect::<Vec<_>>();
    assert!(visible_ids.contains(&alpha_id));
    assert!(!visible_ids.contains(&beta_id));

    let (status, _, members) = call(
        &app,
        "GET",
        &format!("/api/workspaces/{workspace_id}/members"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let owner_row = members["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["name"] == "Owner")
        .unwrap();
    assert!(owner_row["email"].is_null());

    let (status, _, _) = call(
        &app,
        "GET",
        &format!("/api/workspaces/{workspace_id}/invites"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, created_invite) = call(
        &app,
        "POST",
        &format!("/api/workspaces/{workspace_id}/invites"),
        Some(&owner),
        Some(json!({ "email": "workspace-only@teams.test", "role": "MEMBER" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED, "{created_invite}");
    let first_token = created_invite["token"].as_str().unwrap();
    let invite_id = created_invite["id"].as_str().unwrap();
    let (status, _, resent) = call(
        &app,
        "POST",
        &format!("/api/workspaces/{workspace_id}/invites/{invite_id}/resend"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{resent}");
    let resent_token = resent["token"].as_str().unwrap();

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/workspace-invites/{resent_token}/accept"),
        Some(&wrong),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/workspace-invites/{first_token}/accept"),
        Some(&workspace_only),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/workspace-invites/{resent_token}/accept"),
        Some(&workspace_only),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let workspace_only_membership =
        workspace_membership_id(&app, &owner, workspace_id, "workspace-only@teams.test").await;
    let owner_workspace_membership =
        workspace_membership_id(&app, &owner, workspace_id, "workspace-owner@teams.test").await;
    let member_workspace_membership =
        workspace_membership_id(&app, &owner, workspace_id, "workspace-member@teams.test").await;

    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/workspaces/{workspace_id}/members/{workspace_only_membership}"),
        Some(&member),
        Some(json!({ "role": "ADMIN" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/workspaces/{workspace_id}/members/{workspace_only_membership}"),
        Some(&owner),
        Some(json!({ "role": "ADMIN" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/workspaces/{workspace_id}/members/{owner_workspace_membership}"),
        Some(&workspace_only),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/workspaces/{workspace_id}/members/{owner_workspace_membership}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/workspaces/{workspace_id}/members/missing"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let (status, _, _) = call(
        &app,
        "DELETE",
        &format!("/api/workspaces/{workspace_id}/members/{member_workspace_membership}"),
        Some(&owner),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = call(
        &app,
        "GET",
        &format!("/api/teams/{alpha_id}"),
        Some(&member),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}
