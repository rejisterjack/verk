//! End-to-end Rust contract and PostgreSQL integration tests for GitHub Desktop integration.
//! Uses a local mock GitHub HTTP provider and isolated PostgreSQL 16 schemas.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use axum::body::Body;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, Request, StatusCode, header};
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use tower::ServiceExt;
use verk_domain::{Role, sign_webhook_payload};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::github::{
    ConfirmAttemptInput, GitHubAppConfig, GitHubEndpoints, ImportIssuesInput, LinkPrManualInput,
    ManualSyncInput, PreviewRepositoryMappingInput, UpdateReferenceFlagsInput,
    UpdateTeamPolicyInput, UpsertRepositoryMappingInput, auth as gh_auth, linking as gh_linking,
    policy as gh_policy, reporting as gh_reporting, sync as gh_sync,
};

#[derive(Default)]
struct MockGitHubState {
    poll_calls: AtomicUsize,
    refresh_calls: AtomicUsize,
    github_user_id: Mutex<i64>,
    github_login: Mutex<String>,
    repo_owner_id: Mutex<i64>,
    repo_full_name: Mutex<String>,
    repo_status_code: Mutex<u16>,
    pr_etag: Mutex<String>,
    prs: Mutex<Vec<Value>>,
    reviews: Mutex<Vec<Value>>,
    check_runs: Mutex<Vec<Value>>,
    issues: Mutex<Vec<Value>>,
}

async fn start_mock_github() -> (String, Arc<MockGitHubState>) {
    let state = Arc::new(MockGitHubState {
        poll_calls: AtomicUsize::new(0),
        refresh_calls: AtomicUsize::new(0),
        github_user_id: Mutex::new(424242),
        github_login: Mutex::new("octodev".to_string()),
        repo_owner_id: Mutex::new(9001),
        repo_full_name: Mutex::new("acme/verk-private".to_string()),
        repo_status_code: Mutex::new(200),
        pr_etag: Mutex::new("\"etag-v1\"".to_string()),
        prs: Mutex::new(Vec::new()),
        reviews: Mutex::new(Vec::new()),
        check_runs: Mutex::new(Vec::new()),
        issues: Mutex::new(Vec::new()),
    });

    let app = Router::new()
        .route(
            "/login/device/code",
            post(|| async {
                Json(json!({
                    "device_code": "secret_device_code_never_log",
                    "user_code": "VRK1-2345",
                    "verification_uri": "https://github.com/login/device",
                    "expires_in": 900,
                    "interval": 1
                }))
            }),
        )
        .route(
            "/login/oauth/access_token",
            post(
                |State(st): State<Arc<MockGitHubState>>, body: String| async move {
                    if body.contains("grant_type=refresh_token") {
                        let n = st.refresh_calls.fetch_add(1, Ordering::SeqCst) + 1;
                        // Simulate network latency so two concurrent workers race cleanly.
                        tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                        return Json(json!({
                            "access_token": format!("ghu_rotated_access_token_{n}"),
                            "refresh_token": format!("ghr_rotated_refresh_token_{n}"),
                            "token_type": "bearer",
                            "scope": "",
                            "expires_in": 28800,
                            "refresh_token_expires_in": 15897600
                        }));
                    }
                    let count = st.poll_calls.fetch_add(1, Ordering::SeqCst);
                    if count == 0 {
                        Json(json!({ "error": "authorization_pending" }))
                    } else if count == 1 {
                        Json(json!({ "error": "slow_down", "interval": 1 }))
                    } else {
                        Json(json!({
                            "access_token": "ghu_initial_secret_token_999",
                            "refresh_token": "ghr_initial_refresh_token_999",
                            "token_type": "bearer",
                            "scope": "",
                            "expires_in": 28800,
                            "refresh_token_expires_in": 15897600
                        }))
                    }
                },
            ),
        )
        .route(
            "/user",
            get(|State(st): State<Arc<MockGitHubState>>| async move {
                let id = *st.github_user_id.lock().await;
                let login = st.github_login.lock().await.clone();
                Json(json!({
                    "id": id,
                    "login": login,
                    "name": "Octo Developer",
                    "avatar_url": "https://avatars.githubusercontent.com/u/424242?v=4",
                    "type": "User"
                }))
            }),
        )
        .route(
            "/user/installations",
            get(|| async {
                Json(json!({
                    "total_count": 1,
                    "installations": [{
                        "id": 777001,
                        "account": { "id": 9001, "login": "acme", "type": "Organization" },
                        "target_type": "Organization",
                        "repository_selection": "selected",
                        "permissions": {
                            "metadata": "read",
                            "pull_requests": "read",
                            "checks": "read",
                            "statuses": "read",
                            "issues": "read"
                        }
                    }]
                }))
            }),
        )
        .route(
            "/user/installations/{id}/repositories",
            get(|State(st): State<Arc<MockGitHubState>>| async move {
                let owner_id = *st.repo_owner_id.lock().await;
                let full_name = st.repo_full_name.lock().await.clone();
                let name = full_name.split('/').nth(1).unwrap_or("verk-private");
                Json(json!({
                    "total_count": 1,
                    "repositories": [{
                        "id": 555001,
                        "name": name,
                        "full_name": full_name,
                        "private": true,
                        "default_branch": "main",
                        "html_url": format!("https://github.com/{full_name}"),
                        "owner": { "id": owner_id, "login": "acme", "type": "Organization" }
                    }]
                }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}",
            get(|State(st): State<Arc<MockGitHubState>>| async move {
                let code = *st.repo_status_code.lock().await;
                if code == 429 {
                    return (
                        StatusCode::TOO_MANY_REQUESTS,
                        [(header::RETRY_AFTER, "15")],
                        Json(json!({ "message": "API rate limit exceeded" })),
                    )
                        .into_response();
                }
                if code == 404 {
                    return (
                        StatusCode::NOT_FOUND,
                        Json(json!({ "message": "Not Found" })),
                    )
                        .into_response();
                }
                if code == 403 {
                    return (
                        StatusCode::FORBIDDEN,
                        Json(json!({ "message": "Resource not accessible by integration" })),
                    )
                        .into_response();
                }
                let owner_id = *st.repo_owner_id.lock().await;
                let full_name = st.repo_full_name.lock().await.clone();
                let name = full_name.split('/').nth(1).unwrap_or("verk-private");
                Json(json!({
                    "id": 555001,
                    "name": name,
                    "full_name": full_name,
                    "private": true,
                    "default_branch": "main",
                    "html_url": format!("https://github.com/{full_name}"),
                    "owner": { "id": owner_id, "login": "acme", "type": "Organization" }
                }))
                .into_response()
            }),
        )
        .route(
            "/repos/{owner}/{repo}/pulls",
            get(
                |State(st): State<Arc<MockGitHubState>>, headers: HeaderMap| async move {
                    let etag = st.pr_etag.lock().await.clone();
                    if headers
                        .get(header::IF_NONE_MATCH)
                        .and_then(|v| v.to_str().ok())
                        == Some(etag.as_str())
                    {
                        return (
                            StatusCode::NOT_MODIFIED,
                            [(header::ETAG, etag)],
                            Body::empty(),
                        )
                            .into_response();
                    }
                    let prs = st.prs.lock().await.clone();
                    (
                        StatusCode::OK,
                        [
                            (header::ETAG, etag),
                            (
                                header::HeaderName::from_static("x-ratelimit-remaining"),
                                "4990".to_string(),
                            ),
                        ],
                        Json(Value::Array(prs)),
                    )
                        .into_response()
                },
            ),
        )
        .route(
            "/repos/{owner}/{repo}/pulls/{num}/reviews",
            get(
                |State(st): State<Arc<MockGitHubState>>,
                 Path((_, _, _num)): Path<(String, String, i64)>| async move {
                    Json(Value::Array(st.reviews.lock().await.clone()))
                },
            ),
        )
        .route(
            "/repos/{owner}/{repo}/commits/{sha}/check-runs",
            get(|State(st): State<Arc<MockGitHubState>>| async move {
                let runs = st.check_runs.lock().await.clone();
                Json(json!({ "total_count": runs.len(), "check_runs": runs }))
            }),
        )
        .route(
            "/repos/{owner}/{repo}/commits/{sha}/status",
            get(|| async { Json(json!({ "state": "success", "statuses": [] })) }),
        )
        .route(
            "/repos/{owner}/{repo}/issues",
            get(|State(st): State<Arc<MockGitHubState>>| async move {
                Json(Value::Array(st.issues.lock().await.clone()))
            }),
        )
        .with_state(state.clone());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (format!("http://127.0.0.1:{}", addr.port()), state)
}

async fn call_app(
    app: &Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    extra_headers: &[(&str, &str)],
    body: Option<String>,
) -> (StatusCode, Option<String>, String) {
    let mut b = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        b = b.header(header::COOKIE, c);
    }
    for (k, v) in extra_headers {
        b = b.header(*k, *v);
    }
    let req = if let Some(s) = body {
        b.header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(s))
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
    let text = String::from_utf8(
        axum::body::to_bytes(resp.into_body(), 2 * 1024 * 1024)
            .await
            .unwrap()
            .to_vec(),
    )
    .unwrap();
    (st, ck, text)
}

#[tokio::test]
async fn github_desktop_full_lifecycle_sync_policy_security_and_import() {
    let mut services = AppServices::initialize_test().await.unwrap();
    Arc::make_mut(&mut services.config)
        .inbound_security
        .github_webhook_secret = Some("whsec_test_github".to_string());
    let app = build_router(services.clone());

    let (mock_url, mock) = start_mock_github().await;
    let gh_cfg = GitHubAppConfig {
        client_id: Some("Iv1.testclientid".to_string()),
        app_slug: "verk-desktop-test".to_string(),
        app_id: "12345".to_string(),
        endpoints: GitHubEndpoints::for_local_mock(&mock_url).unwrap(),
    };

    // 1. Register workspace owner and create a team + issues
    let (st, owner_cookie, _) = call_app(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(
            json!({ "name": "Owner", "email": "owner@verk.test", "password": "Password123!" })
                .to_string(),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let owner_cookie = owner_cookie.unwrap();

    let (st, _, team_body) = call_app(
        &app,
        "POST",
        "/api/teams",
        Some(&owner_cookie),
        &[],
        Some(json!({ "name": "Verk Core", "slug": "verk-core", "key": "VRK" }).to_string()),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_json: Value = serde_json::from_str(&team_body).unwrap();
    let team_id = team_json["team"]["id"].as_str().unwrap().to_string();
    let workspace_id = team_json["team"]["workspaceId"]
        .as_str()
        .unwrap()
        .to_string();

    // Create 3 issues: VRK-1 (normal), VRK-2 (for body suggestion), VRK-3 (for multi-PR ambiguity & opt-out)
    let mut issue_ids = Vec::new();
    for title in [
        "Implement login flow",
        "Polish error messages",
        "Multi-PR delivery task",
    ] {
        let (st, _, body) = call_app(
            &app,
            "POST",
            &format!("/api/teams/{team_id}/issues"),
            Some(&owner_cookie),
            &[],
            Some(json!({ "title": title, "status": "TODO" }).to_string()),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        let parsed: Value = serde_json::from_str(&body).unwrap();
        issue_ids.push(parsed["issue"]["id"].as_str().unwrap().to_string());
    }

    // Create an API key and a second non-owner user to verify strict security boundaries!
    let (st, _, key_body) = call_app(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/api-keys"),
        Some(&owner_cookie),
        &[],
        Some(json!({ "name": "Agent Key", "role": "ADMIN" }).to_string()),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let api_key = serde_json::from_str::<Value>(&key_body).unwrap()["key"]
        .as_str()
        .unwrap()
        .to_string();

    let (st, other_cookie, _) = call_app(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(
            json!({ "name": "Other", "email": "other@verk.test", "password": "Password123!" })
                .to_string(),
        ),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let other_cookie = other_cookie.unwrap();

    // Security check: API key & non-owner cannot access workspace GitHub status or issue Development!
    let (st, _, _) = call_app(
        &app,
        "GET",
        &format!("/api/workspaces/{workspace_id}/integrations/github"),
        None,
        &[("authorization", &format!("Bearer {api_key}"))],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _, _) = call_app(
        &app,
        "GET",
        &format!("/api/workspaces/{workspace_id}/integrations/github"),
        Some(&other_cookie),
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    let (st, _, _) = call_app(
        &app,
        "GET",
        &format!("/api/teams/{team_id}/issues/{}/development", issue_ids[0]),
        None,
        &[("authorization", &format!("Bearer {api_key}"))],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // 2. Device authorization flow: start -> pending -> slow_down -> awaiting_confirmation -> confirm
    let owner_token = owner_cookie.strip_prefix("verk_session=").unwrap();
    let owner_principal = verk_services::auth::authenticate_session(&services.db, owner_token)
        .await
        .unwrap();
    let owner_actor = verk_services::auth::resolve_team_actor(
        &services.db,
        owner_principal.clone(),
        &team_id,
        Role::Owner,
        None,
    )
    .await
    .unwrap();
    let session_fp = "test-session-fp-1";

    let started = gh_auth::start_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(started.user_code, "VRK1-2345");

    // Wait past interval (1s) and observe pending -> slow_down -> awaiting_confirmation
    tokio::time::sleep(std::time::Duration::from_millis(1050)).await;
    let poll1 = gh_auth::poll_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &started.attempt_id,
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(poll1.status, "pending");

    tokio::time::sleep(std::time::Duration::from_millis(1050)).await;
    let poll2 = gh_auth::poll_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &started.attempt_id,
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(poll2.status, "slow_down");
    assert!(poll2.interval_secs >= 6);

    // Start a fresh attempt that immediately finishes after 1s to test explicit confirm
    mock.poll_calls.store(2, Ordering::SeqCst);
    let started2 = gh_auth::start_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &gh_cfg,
    )
    .await
    .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(1050)).await;
    let poll3 = gh_auth::poll_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &started2.attempt_id,
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(poll3.status, "awaiting_confirmation");
    assert_eq!(
        poll3.github_account.as_ref().unwrap()["login"].as_str(),
        Some("octodev")
    );

    let confirmed = gh_auth::confirm_device_attempt(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        session_fp,
        &started2.attempt_id,
        ConfirmAttemptInput { confirm: true },
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(
        confirmed.connection.as_ref().unwrap()["state"].as_str(),
        Some("connected")
    );
    assert_eq!(confirmed.installations.len(), 1);
    let inst_record_id = confirmed.installations[0]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let conn_id = confirmed.connection.as_ref().unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Verify encrypted token is NOT stored in plaintext anywhere in DB or diagnostics!
    let raw_cipher: String =
        sqlx::query_scalar(r#"SELECT "encryptedGrant" FROM "GitHubConnection" WHERE "id" = $1"#)
            .bind(&conn_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert!(raw_cipher.starts_with("v1:"));
    assert!(!raw_cipher.contains("ghu_initial_secret_token_999"));
    assert!(!raw_cipher.contains("ghr_initial_refresh_token_999"));

    let diag = verk_services::operations::team_diagnostics(
        &services.db,
        &services.config,
        &services.storage,
        &services.secrets,
        &owner_actor,
    )
    .await
    .unwrap();
    let diag_str = diag.to_string();
    assert!(!diag_str.contains("ghu_"));
    assert!(!diag_str.contains("ghr_"));
    assert!(!diag_str.contains("secret_device_code"));
    assert_eq!(diag["github"]["state"].as_str(), Some("connected"));

    // 3. Reconnect with wrong GitHub user ID must be rejected!
    *mock.github_user_id.lock().await = 999999;
    *mock.github_login.lock().await = "differentuser".to_string();
    mock.poll_calls.store(2, Ordering::SeqCst);
    let mismatch_start = gh_auth::start_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &gh_cfg,
    )
    .await
    .unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(1050)).await;
    let mismatch_poll = gh_auth::poll_device_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        session_fp,
        &mismatch_start.attempt_id,
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(mismatch_poll.status, "account_mismatch");
    assert!(
        gh_auth::confirm_device_attempt(
            &services.db,
            &services.secrets,
            &owner_principal,
            &workspace_id,
            session_fp,
            &mismatch_start.attempt_id,
            ConfirmAttemptInput { confirm: true },
            &gh_cfg,
        )
        .await
        .is_err()
    );
    *mock.github_user_id.lock().await = 424242;
    *mock.github_login.lock().await = "octodev".to_string();

    // 4. Coordinated multi-device token refresh race: 2 concurrent workers produce 1 successor!
    let (r1, r2) = tokio::join!(
        gh_auth::coordinated_refresh_token(
            &services.db,
            &services.secrets,
            &conn_id,
            &gh_cfg,
            "device-A",
            1
        ),
        gh_auth::coordinated_refresh_token(
            &services.db,
            &services.secrets,
            &conn_id,
            &gh_cfg,
            "device-B",
            1
        ),
    );
    let (tok1, gen1) = r1.unwrap();
    let (tok2, gen2) = r2.unwrap();
    assert_eq!(gen1, 2);
    assert_eq!(gen2, 2);
    assert_eq!(tok1, tok2);
    assert_eq!(mock.refresh_calls.load(Ordering::SeqCst), 1);

    // 5. Preview and save repository mapping
    let repos = gh_sync::list_installation_repositories(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        &inst_record_id,
        Some("verk"),
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(repos.len(), 1);

    let preview = gh_sync::preview_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        PreviewRepositoryMappingInput {
            installation_id: inst_record_id.clone(),
            github_repo_id: 555001,
            full_name: "acme/verk-private".to_string(),
            private: true,
            default_branch: "main".to_string(),
            team_id: team_id.clone(),
            project_id: None,
            backfill_days: Some(30),
        },
    )
    .await
    .unwrap();
    assert_eq!(preview["statusAutomationEnabled"], false);

    let mapped = gh_sync::upsert_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        UpsertRepositoryMappingInput {
            installation_id: inst_record_id.clone(),
            github_repo_id: 555001,
            owner_id: 9001,
            owner_login: "acme".to_string(),
            name: "verk-private".to_string(),
            full_name: "acme/verk-private".to_string(),
            private: true,
            default_branch: "main".to_string(),
            html_url: "https://github.com/acme/verk-private".to_string(),
            team_id: team_id.clone(),
            project_id: None,
            enabled: Some(true),
            backfill_days: Some(30),
            muted: Some(false),
            confirm_owner_transfer: None,
        },
        false,
    )
    .await
    .unwrap();
    let repo_record_id = mapped["id"].as_str().unwrap().to_string();

    // 6. Baseline sync: open PR #284 (same-repo branch VRK-1 -> confirmed) + PR #285 (fork -> suggested)
    let now_iso = verk_domain::ms_to_iso(verk_domain::now_ms());
    *mock.prs.lock().await = vec![
        json!({
            "id": 880284,
            "number": 284,
            "title": "Fix login flow",
            "body": "Also mentions VRK-2 in body",
            "html_url": "https://github.com/acme/verk-private/pull/284",
            "state": "open",
            "draft": false,
            "head": { "ref": "feat/VRK-1-login", "sha": "sha_head_111", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
            "base": { "ref": "main", "sha": "sha_base_000", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
            "user": { "id": 424242, "login": "octodev", "type": "User" },
            "merged": false,
            "updated_at": now_iso
        }),
        json!({
            "id": 880285,
            "number": 285,
            "title": "VRK-1 community fork PR",
            "body": "",
            "html_url": "https://github.com/acme/verk-private/pull/285",
            "state": "open",
            "draft": false,
            "head": { "ref": "fork-VRK-1", "sha": "sha_fork_222", "repo": { "id": 999999, "full_name": "outsider/verk-private", "fork": true } },
            "base": { "ref": "main", "sha": "sha_base_000", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
            "user": { "id": 777, "login": "contributor", "type": "User" },
            "merged": false,
            "updated_at": now_iso
        }),
    ];
    *mock.reviews.lock().await = vec![json!({
        "id": 1, "state": "APPROVED", "commit_id": "sha_head_111",
        "user": { "id": 55, "login": "reviewer1", "type": "User" }
    })];
    *mock.check_runs.lock().await = vec![json!({
        "id": 10, "name": "cargo test", "status": "completed", "conclusion": "success",
        "head_sha": "sha_head_111"
    })];

    let sync_res = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(sync_res.repositories_synced, 1);
    assert_eq!(sync_res.pull_requests_upserted, 2);
    assert_eq!(sync_res.policy_transitions_applied, 0);

    // Check VRK-1 Development panel: PR #284 confirmed (approved + checks passing), PR #285 suggested (fork)!
    let dev1 = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(dev1.suggested_branch, "feat/VRK-1-implement-login-flow");
    assert_eq!(dev1.linked_pull_requests.len(), 1);
    assert_eq!(dev1.linked_pull_requests[0].number, 284);
    assert_eq!(
        dev1.linked_pull_requests[0].review_summary_state,
        "approved"
    );
    assert_eq!(dev1.linked_pull_requests[0].check_summary_state, "passing");
    assert_eq!(dev1.suggested_pull_requests.len(), 1);
    assert_eq!(dev1.suggested_pull_requests[0].number, 285);

    // Check VRK-2 Development panel: body mention of VRK-2 is a suggestion (not auto-confirmed)!
    let dev2 = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[1])
        .await
        .unwrap();
    assert_eq!(dev2.linked_pull_requests.len(), 0);
    assert_eq!(dev2.suggested_pull_requests.len(), 1);

    // Ignore VRK-2 suggestion -> resync must NEVER resurrect it!
    let ignored_ref_id = dev2.suggested_pull_requests[0].reference_id.clone();
    let dev2_after =
        gh_linking::ignore_reference(&services.db, &owner_actor, &issue_ids[1], &ignored_ref_id)
            .await
            .unwrap();
    assert_eq!(dev2_after.suggested_pull_requests.len(), 0);

    // Manual link PR #284 to VRK-3, then verify primary/required flags & unlink survival
    let dev3 = gh_linking::link_pr_manual(
        &services.db,
        &owner_actor,
        &issue_ids[2],
        LinkPrManualInput {
            url: Some("https://github.com/acme/verk-private/pull/284".to_string()),
            pull_request_id: None,
            is_primary: Some(true),
        },
    )
    .await
    .unwrap();
    assert_eq!(dev3.linked_pull_requests.len(), 1);
    assert!(dev3.linked_pull_requests[0].is_primary);
    let _ = gh_linking::update_reference_flags(
        &services.db,
        &owner_actor,
        &issue_ids[2],
        &dev3.linked_pull_requests[0].reference_id,
        UpdateReferenceFlagsInput {
            is_primary: Some(false),
            is_required: Some(true),
        },
    )
    .await
    .unwrap();
    let dev3_unlinked = gh_linking::unlink_reference(
        &services.db,
        &owner_actor,
        &issue_ids[2],
        &dev3.linked_pull_requests[0].reference_id,
    )
    .await
    .unwrap();
    assert_eq!(dev3_unlinked.linked_pull_requests.len(), 0);

    // 7. Force-push updates headSha -> previous review/check results invalidated & failing check shown!
    *mock.pr_etag.lock().await = "\"etag-v2\"".to_string();
    *mock.prs.lock().await = vec![json!({
        "id": 880284,
        "number": 284,
        "title": "Fix login flow",
        "body": "Also mentions VRK-2 in body",
        "html_url": "https://github.com/acme/verk-private/pull/284",
        "state": "open",
        "draft": false,
        "head": { "ref": "feat/VRK-1-login", "sha": "sha_force_push_222", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
        "base": { "ref": "main", "sha": "sha_base_000", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
        "user": { "id": 424242, "login": "octodev", "type": "User" },
        "merged": false,
        "updated_at": verk_domain::ms_to_iso(verk_domain::now_ms())
    })];
    *mock.check_runs.lock().await = vec![json!({
        "id": 11, "name": "cargo test", "status": "completed", "conclusion": "failure",
        "head_sha": "sha_force_push_222"
    })];

    let _ = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();

    let dev1_fp = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(
        dev1_fp.linked_pull_requests[0].head_sha,
        "sha_force_push_222"
    );
    assert_eq!(
        dev1_fp.linked_pull_requests[0].check_summary_state,
        "failing"
    );
    // Reviewer's approval was on old commit sha_head_111 -> approved count on current head is 0!
    assert_eq!(dev1_fp.linked_pull_requests[0].review_approved_count, 0);

    // Ignored VRK-2 suggestion stayed ignored after resync!
    let dev2_resync = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[1])
        .await
        .unwrap();
    assert_eq!(dev2_resync.suggested_pull_requests.len(), 0);

    // 8. Opt-in workflow automation: preview -> enable -> confirmed merge completes VRK-1!
    // First enable merged completion rule and verify preview on merged PR #284.
    let now_merged = verk_domain::ms_to_iso(verk_domain::now_ms());
    *mock.pr_etag.lock().await = "\"etag-v3\"".to_string();
    *mock.prs.lock().await = vec![json!({
        "id": 880284,
        "number": 284,
        "title": "Fix login flow",
        "body": "",
        "html_url": "https://github.com/acme/verk-private/pull/284",
        "state": "closed",
        "draft": false,
        "head": { "ref": "feat/VRK-1-login", "sha": "sha_merged_333", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
        "base": { "ref": "main", "sha": "sha_base_000", "repo": { "id": 555001, "full_name": "acme/verk-private", "fork": false } },
        "user": { "id": 424242, "login": "octodev", "type": "User" },
        "merged": true,
        "merged_at": now_merged,
        "updated_at": now_merged
    })];

    // Sync once with policy still disabled -> VRK-1 stays TODO!
    let _ = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    let vrk1_before = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(vrk1_before.status, "TODO");

    // Dry-run preview with merged completion enabled -> would_apply == 1!
    let policy_preview = gh_policy::preview_team_policy(
        &services.db,
        &owner_actor,
        Some(UpdateTeamPolicyInput {
            kill_switch: Some(false),
            enable_development_started: Some(false),
            development_started_status_id: None,
            enable_review_ready: Some(false),
            review_ready_status_id: None,
            enable_merged_completion: Some(true),
            merged_completion_status_id: None,
            completion_mode: Some("primary_or_single".to_string()),
            allowed_target_branches: Some(vec![]),
            exclude_bots: Some(true),
            exclude_forks: Some(true),
        }),
    )
    .await
    .unwrap();
    assert_eq!(policy_preview.would_apply, 1);

    // Save policy and trigger sync -> VRK-1 moves to DONE with GitHubEffect + IssueActivity!
    let _ = gh_policy::update_team_policy(
        &services.db,
        &owner_actor,
        UpdateTeamPolicyInput {
            kill_switch: Some(false),
            enable_development_started: None,
            development_started_status_id: None,
            enable_review_ready: None,
            review_ready_status_id: None,
            enable_merged_completion: Some(true),
            merged_completion_status_id: None,
            completion_mode: Some("primary_or_single".to_string()),
            allowed_target_branches: Some(vec![]),
            exclude_bots: Some(true),
            exclude_forks: Some(true),
        },
    )
    .await
    .unwrap();

    *mock.pr_etag.lock().await = "\"etag-v4\"".to_string();
    let sync_apply = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(sync_apply.policy_transitions_applied, 1);

    let vrk1_done = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(vrk1_done.status, "DONE");

    // Manual reopen guard: if user reopens VRK-1 manually, replaying the same merge NEVER closes it again!
    let _ = verk_services::issues::update_issue(
        &services.db,
        &owner_actor,
        &issue_ids[0],
        verk_services::issues::UpdateIssueInput {
            status: Some("IN_PROGRESS".to_string()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    *mock.pr_etag.lock().await = "\"etag-v5\"".to_string();
    let replay_sync = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(replay_sync.policy_transitions_applied, 0);
    let vrk1_reopened = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(vrk1_reopened.status, "IN_PROGRESS");

    // 9. Phase 5 & 6: Development dashboard & One-way GitHub Issues import (excludes PRs & idempotent on retry)
    let dash = gh_reporting::get_development_dashboard(
        &services.db,
        &owner_principal,
        &workspace_id,
        Some(&team_id),
        30,
    )
    .await
    .unwrap();
    assert_eq!(dash["metrics"]["mergedSampleSize"].as_u64(), Some(1));

    *mock.issues.lock().await = vec![
        json!({
            "id": 1001, "number": 77, "title": "Imported bug from GitHub",
            "body": "Steps to reproduce", "state": "open",
            "html_url": "https://github.com/acme/verk-private/issues/77",
            "updated_at": now_iso, "labels": [{ "name": "bug" }]
        }),
        json!({
            "id": 1002, "number": 284, "title": "Pull request returned by /issues endpoint",
            "state": "open", "html_url": "https://github.com/acme/verk-private/pull/284",
            "updated_at": now_iso, "labels": [], "pull_request": { "url": "..." }
        }),
    ];

    let imp_preview = gh_reporting::preview_issue_import(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ImportIssuesInput {
            repository_id: repo_record_id.clone(),
            state: "open".to_string(),
            default_status: None,
            default_priority: None,
            project_id: None,
            max_items: None,
        },
        &gh_cfg,
    )
    .await
    .unwrap();
    assert_eq!(imp_preview.to_create, 1);
    assert_eq!(imp_preview.skipped_pull_requests, 1);

    let issue_count = || {
        sqlx::query_scalar::<_, i64>(r#"SELECT count(*) FROM "Issue""#)
            .fetch_one(services.db.reader())
    };
    let before_import = issue_count().await.unwrap();
    let import = || {
        gh_reporting::run_issue_import(
            &services.db,
            &services.secrets,
            &owner_principal,
            &workspace_id,
            ImportIssuesInput {
                repository_id: repo_record_id.clone(),
                state: "open".to_string(),
                default_status: None,
                default_priority: None,
                project_id: None,
                max_items: None,
            },
            &gh_cfg,
            false,
        )
    };
    let (left, right) = tokio::try_join!(import(), import()).unwrap();
    assert_eq!(left.created + right.created, 1);
    assert_eq!(left.skipped_existing + right.skipped_existing, 1);
    assert_eq!(issue_count().await.unwrap(), before_import + 1);
    let imp1 = if left.created == 1 { left } else { right };
    // Edit imported issue locally, then retry import -> must NOT overwrite local edits!
    let imported_id = imp1.created_issue_ids[0].clone();
    let _ = verk_services::issues::update_issue(
        &services.db,
        &owner_actor,
        &imported_id,
        verk_services::issues::UpdateIssueInput {
            title: Some("Locally edited title".to_string()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let imp2 = gh_reporting::run_issue_import(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ImportIssuesInput {
            repository_id: repo_record_id.clone(),
            state: "open".to_string(),
            default_status: None,
            default_priority: None,
            project_id: None,
            max_items: None,
        },
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(imp2.created, 0);
    assert_eq!(imp2.skipped_existing, 1);
    let kept = verk_services::issues::get_issue(&services.db, &owner_actor, &imported_id)
        .await
        .unwrap();
    assert_eq!(kept.title, "Locally edited title");

    // 10. Pause prevents legacy webhook bypass!
    let paused = gh_auth::pause_connection(&services.db, &owner_principal, &workspace_id, &gh_cfg)
        .await
        .unwrap();
    assert_eq!(
        paused.connection.as_ref().unwrap()["state"].as_str(),
        Some("paused")
    );
    let wh_body = json!({
        "action": "opened",
        "repository": { "full_name": "acme/verk-private" },
        "pull_request": {
            "title": "VRK-2 legacy webhook",
            "html_url": "https://github.com/acme/verk-private/pull/999",
            "head": { "ref": "feat/VRK-2" },
            "merged": false
        }
    })
    .to_string();
    let wh_sig = sign_webhook_payload("whsec_test_github", &wh_body);
    let wh_res = verk_services::webhooks_inbound::process_github_webhook(
        &services.db,
        &wh_body,
        Some(&wh_sig),
        Some("pull_request"),
        Some("whsec_test_github"),
    )
    .await
    .unwrap();
    assert_eq!(wh_res["linked"].as_u64(), Some(0));

    // Resume, then test permission denial (404) hides protected PR data without deleting history!
    let _ = gh_auth::resume_connection(&services.db, &owner_principal, &workspace_id, &gh_cfg)
        .await
        .unwrap();
    *mock.repo_status_code.lock().await = 404;
    let _ = gh_sync::trigger_manual_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ManualSyncInput::default(),
        &gh_cfg,
        false,
    )
    .await
    .unwrap();
    let dev1_hidden = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(dev1_hidden.linked_pull_requests.len(), 0);
    // Row still exists in DB (404 alone never deletes history), just hidden!
    let pr_rows: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "GitHubPullRequest" WHERE "repositoryId" = $1"#)
            .bind(&repo_record_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert!(pr_rows >= 1);

    // 11. Restore trust event disables restored credentials while preserving mappings!
    let mut tx = services.db.begin_write().await.unwrap();
    gh_auth::reset_restored_credentials(&mut tx).await.unwrap();
    tx.commit().await.unwrap();
    let restored_status =
        gh_auth::get_connection_status(&services.db, &owner_principal, &workspace_id, &gh_cfg)
            .await
            .unwrap();
    assert_eq!(
        restored_status.connection.as_ref().unwrap()["state"].as_str(),
        Some("reconnect_required")
    );
    assert_eq!(
        restored_status.connection.as_ref().unwrap()["lastErrorCode"].as_str(),
        Some("RESTORED_BACKUP")
    );
    assert_eq!(restored_status.repositories.len(), 1);

    // 12. Disconnect purges derived private cache while preserving user-written issues!
    let disc =
        gh_auth::disconnect_connection(&services.db, &owner_principal, &workspace_id, &gh_cfg)
            .await
            .unwrap();
    assert_eq!(disc["state"].as_str(), Some("disconnected"));
    assert!(
        disc["revokeUrl"]
            .as_str()
            .unwrap()
            .starts_with("https://github.com/")
    );

    let remaining_prs: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "GitHubPullRequest" WHERE "workspaceId" = $1"#)
            .bind(&workspace_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(remaining_prs, 0);

    // User's Verk issue content remains intact!
    let issue_intact = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(issue_intact.title, "Implement login flow");
}
