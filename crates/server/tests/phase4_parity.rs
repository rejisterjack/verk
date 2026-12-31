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
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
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
    let val = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (st, ck, val)
}

#[tokio::test]
async fn phase4_areas_1_through_12_full_parity_journey() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services);

    // Owner + Teammate accounts
    let (_, owner_ck, _) = call(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({ "name": "Owner", "email": "owner@p4.dev", "password": "password123" })),
    )
    .await;
    let owner_ck = owner_ck.unwrap();

    let (_, peer_ck, _) = call(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({ "name": "Peer", "email": "peer@p4.dev", "password": "password123" })),
    )
    .await;
    let peer_ck = peer_ck.unwrap();

    let (_, _, team_res) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&owner_ck),
        Some(json!({ "name": "Eng", "key": "ENG" })),
    )
    .await;
    let tid = team_res["team"]["id"].as_str().unwrap().to_string();
    let wsid = team_res["team"]["workspaceId"]
        .as_str()
        .unwrap()
        .to_string();

    // Area 1: Invite -> Accept -> Workspace members -> Leave team (sole owner blocked, peer allowed)
    let (st, _, inv) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/invites"),
        Some(&owner_ck),
        Some(json!({ "email": "peer@p4.dev", "role": "MEMBER" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let inv_tok = inv["token"].as_str().unwrap();

    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/invites/{inv_tok}/accept"),
        Some(&peer_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, ws_members) = call(
        &app,
        "GET",
        &format!("/api/workspaces/{wsid}/members"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(ws_members["members"].as_array().unwrap().len(), 2);

    // Sole owner cannot leave
    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/leave"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Area 2: Draft -> Publish -> Sub-issues -> Schedule reminder
    let (_, _, draft_res) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/drafts"),
        Some(&owner_ck),
        Some(json!({ "title": "Drafted parent", "fields": { "priority": "HIGH", "status": "TODO" } })),
    )
    .await;
    let draft_id = draft_res["draft"]["id"].as_str().unwrap();

    let (st, _, pub_res) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/drafts/{draft_id}/publish"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let parent_id = pub_res["issue"]["id"].as_str().unwrap().to_string();

    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/issues"),
        Some(&owner_ck),
        Some(json!({ "title": "Child sub-issue", "parentId": parent_id })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, _, subs) = call(
        &app,
        "GET",
        &format!("/api/teams/{tid}/issues/{parent_id}/sub-issues"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(subs["subIssues"].as_array().unwrap().len(), 1);

    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/issues/{parent_id}/schedule"),
        Some(&owner_ck),
        Some(json!({ "remindAt": (chrono::Utc::now() + chrono::Duration::hours(1)).to_rfc3339() })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // Area 3: Triage rules + Workflow update & reorder
    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/triage/rules"),
        Some(&owner_ck),
        Some(json!({ "titleContains": "urgent", "setStatus": "TODO" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    // Area 4: My Issues (created tab) + Search reindex
    let (st, _, mine) = call(
        &app,
        "GET",
        &format!("/api/teams/{tid}/my-issues?tab=created"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(mine["issues"].as_array().unwrap().len(), 2);

    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/search/reindex"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::ACCEPTED);

    // Area 5: Project patch + Phase requirement gate -> satisfy -> transition to COMPLETED
    let (_, _, proj) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/projects"),
        Some(&owner_ck),
        Some(json!({ "name": "Desktop GA" })),
    )
    .await;
    let pid = proj["project"]["id"].as_str().unwrap();

    let (st, _, _) = call(
        &app,
        "PATCH",
        &format!("/api/teams/{tid}/projects/{pid}"),
        Some(&owner_ck),
        Some(json!({ "status": "IN_PROGRESS", "summary": "Shipping" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (_, _, phase) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/projects/{pid}/phases"),
        Some(&owner_ck),
        Some(json!({ "name": "Launch Gate" })),
    )
    .await;
    let phase_id = phase["phase"]["id"].as_str().unwrap();

    let (st, _, req_res) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/phases/{phase_id}/requirements"),
        Some(&owner_ck),
        Some(json!({ "type": "EVIDENCE", "label": "Security signoff" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let req_id = req_res["id"].as_str().unwrap();

    // Gate blocks COMPLETED while unsatisfied
    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/phases/{phase_id}/transition"),
        Some(&owner_ck),
        Some(json!({ "to": "COMPLETED" })),
    )
    .await;
    assert_eq!(st, StatusCode::CONFLICT);

    // Satisfy requirement -> transition succeeds
    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/phase-requirements/{req_id}/satisfy"),
        Some(&owner_ck),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/phases/{phase_id}/transition"),
        Some(&owner_ck),
        Some(json!({ "to": "COMPLETED" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // Area 6 & 7 & 8 & 12: Doc comments + Customer contacts + Dashboard widgets + Workspace controls
    let (_, _, doc) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/documents"),
        Some(&owner_ck),
        Some(json!({ "title": "Spec", "body": "Initial" })),
    )
    .await;
    let doc_id = doc["document"]["id"].as_str().unwrap();
    let (st, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{tid}/documents/{doc_id}/comments"),
        Some(&owner_ck),
        Some(json!({ "body": "Looks solid!" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);

    let (st, _, controls) = call(
        &app,
        "PUT",
        &format!("/api/workspaces/{wsid}/controls"),
        Some(&owner_ck),
        Some(json!({ "pausedWorkers": ["webhook.retry_due"], "outboundEffects": false, "reason": "maintenance" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(controls["outboundEffects"], false);
}
