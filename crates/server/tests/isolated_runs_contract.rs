use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_server::build_router;
use verk_services::AppServices;

async fn req(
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
    let r = match body {
        Some(v) => b
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(v.to_string()))
            .unwrap(),
        None => b.body(Body::empty()).unwrap(),
    };
    let resp = app.clone().oneshot(r).await.unwrap();
    let status = resp.status();
    let set_cookie = resp
        .headers()
        .get(header::SET_COOKIE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.split(';').next().unwrap_or(s).to_string());
    let bytes = axum::body::to_bytes(resp.into_body(), 2 * 1024 * 1024)
        .await
        .unwrap();
    let parsed: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    (status, set_cookie, parsed)
}

#[tokio::test]
async fn isolated_coding_runs_enforce_allowlist_branches_redaction_and_independent_approval() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);

    // Owner registers and creates a team + issue
    let (st, owner_cookie, _) = req(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({"name":"Owner","email":"owner-iso@verk.local","password":"password123"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_cookie = owner_cookie.unwrap();

    let (st, _, team_body) = req(
        &app,
        "POST",
        "/api/teams",
        Some(&owner_cookie),
        Some(json!({"name":"Core","key":"COR"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_id = team_body["team"]["id"].as_str().unwrap().to_string();

    // Invite a second admin so independent human approval can be verified
    let (st, _, invite_body) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/invites"),
        Some(&owner_cookie),
        Some(json!({"email":"reviewer-iso@verk.local","role":"ADMIN"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let invite_token = invite_body["token"].as_str().unwrap().to_string();

    let (st, reviewer_cookie, _) = req(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({"name":"Reviewer","email":"reviewer-iso@verk.local","password":"password123"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let reviewer_cookie = reviewer_cookie.unwrap();

    let (st, _, _) = req(
        &app,
        "POST",
        &format!("/api/invites/{invite_token}/accept"),
        Some(&reviewer_cookie),
        Some(json!({})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, issue_body) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner_cookie),
        Some(json!({"title":"Fix cache invalidation"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let issue_id = issue_body["issue"]["id"].as_str().unwrap().to_string();

    // 1. Non-allowlisted repository is rejected
    let (st, _, _) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        Some(json!({"issueId":issue_id,"repository":"acme/verk","workingBranch":"agent/fix-1"})),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // 2. Configure repository allowlist
    let (st, _, pol) = req(
        &app,
        "PUT",
        &format!("/api/teams/{team_id}/agents/isolated/policy"),
        Some(&owner_cookie),
        Some(json!({"allowlistedRepos":["acme/verk"],"maxBudgetCents":200,"networkEgress":"none"})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(pol["allowlistedRepos"], json!(["acme/verk"]));

    // 3. Protected branches (`main`, `release/1.0`) are rejected
    for bad_branch in ["main", "master", "release/1.0"] {
        let (st, _, _) = req(
            &app,
            "POST",
            &format!("/api/teams/{team_id}/agents/isolated/runs"),
            Some(&owner_cookie),
            Some(json!({"issueId":issue_id,"repository":"acme/verk","workingBranch":bad_branch})),
        )
        .await;
        assert_eq!(
            st,
            StatusCode::FORBIDDEN,
            "protected branch {bad_branch} must fail"
        );
    }

    // 4. Launch isolated run on unprotected working branch
    let (st, _, created) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        Some(json!({"issueId":issue_id,"repository":"acme/verk","workingBranch":"agent/cor-1"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let run_id = created["id"].as_str().unwrap().to_string();
    assert!(created["taskToken"].as_str().unwrap().starts_with("vkt_"));

    // 5. Submit passing validation with secret-tainted log -> secrets redacted & linked review created
    let (st, _, validated) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs/{run_id}/validate"),
        Some(&owner_cookie),
        Some(json!({
            "baseSha":"1111111",
            "headSha":"2222222",
            "diffText":"diff --git a/a.rs b/a.rs\n+fn fixed() {}\n",
            "validationPassed":true,
            "validationLog":"ok: Authorization: Bearer supersecrettoken12345 and ghp_abc1234567890",
            "spentCents":40
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(validated["status"], "awaiting_review");
    assert!(validated["reviewId"].as_str().is_some());

    // Confirm log redaction & no taskToken exposure in list
    let (st, _, listed) = req(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let log = listed["runs"][0]["validationLog"].as_str().unwrap();
    assert!(!log.contains("supersecrettoken12345"));
    assert!(!log.contains("ghp_abc1234567890"));
    assert!(log.contains("[REDACTED]"));
    assert!(listed["runs"][0].get("taskToken").is_none());

    // 6. Initiator CANNOT self-approve (independent human reviewer required)
    let (st, _, _) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs/{run_id}/decide"),
        Some(&owner_cookie),
        Some(json!({"decision":"approve"})),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // 7. Independent admin reviewer approves cleanly
    let (st, _, decided) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs/{run_id}/decide"),
        Some(&reviewer_cookie),
        Some(json!({"decision":"approve","reason":"Verified diff and test output"})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(decided["status"], "approved");

    // 8. Emergency kill switch cancels running jobs and blocks new ones
    let (st, _, run2) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        Some(json!({"issueId":issue_id,"repository":"acme/verk","workingBranch":"agent/cor-2"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(run2["status"], "running");

    let (st, _, killed) = req(
        &app,
        "PUT",
        &format!("/api/teams/{team_id}/agents/isolated/policy"),
        Some(&owner_cookie),
        Some(json!({"emergencyDisabled":true})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(killed["emergencyDisabled"], true);
    assert_eq!(killed["canceledActiveRuns"], 1);

    let (st, _, _) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        Some(json!({"issueId":issue_id,"repository":"acme/verk","workingBranch":"agent/cor-3"})),
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn solo_owner_session_can_approve_validated_isolated_runs_without_a_second_user() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services);

    let (st, owner_cookie, _) = req(
        &app,
        "POST",
        "/api/auth/register",
        None,
        Some(json!({"name":"Solo Dev","email":"solo@verk.local","password":"password123"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_cookie = owner_cookie.unwrap();

    let (st, _, team_body) = req(
        &app,
        "POST",
        "/api/teams",
        Some(&owner_cookie),
        Some(json!({"name":"Solo SaaS","key":"SOL"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_id = team_body["team"]["id"].as_str().unwrap().to_string();

    let (st, _, issue_body) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/issues"),
        Some(&owner_cookie),
        Some(json!({"title":"Ship billing portal"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let issue_id = issue_body["issue"]["id"].as_str().unwrap().to_string();

    let (st, _, _) = req(
        &app,
        "PUT",
        &format!("/api/teams/{team_id}/agents/isolated/policy"),
        Some(&owner_cookie),
        Some(json!({"allowlistedRepos":["solo/saas"],"maxBudgetCents":300,"networkEgress":"none"})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, created) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        Some(json!({"issueId":issue_id,"repository":"solo/saas","workingBranch":"agent/sol-1"})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let run_id = created["id"].as_str().unwrap().to_string();

    let (st, _, _) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs/{run_id}/validate"),
        Some(&owner_cookie),
        Some(json!({
            "baseSha":"aaaaaaa",
            "headSha":"bbbbbbb",
            "diffText":"diff --git a/billing.ts b/billing.ts\n+export const ok = true;\n",
            "validationPassed":true,
            "validationLog":"all tests passed",
            "spentCents":15
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, _, listed) = req(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/agents/isolated/runs"),
        Some(&owner_cookie),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(listed["runs"][0]["canApprove"], true);

    let (st, _, decided) = req(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/agents/isolated/runs/{run_id}/decide"),
        Some(&owner_cookie),
        Some(json!({"decision":"approve","reason":"Solo owner verified patch"})),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(decided["status"], "approved");
}
