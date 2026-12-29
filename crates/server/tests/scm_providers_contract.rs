//! End-to-end contract and PostgreSQL integration tests for GitLab, Bitbucket,
//! and Azure DevOps desktop integrations using local mock provider HTTP servers.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use axum::body::Body;
use axum::extract::State;
use axum::http::{Request, StatusCode, header};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use tower::ServiceExt;
use verk_domain::{Role, ScmProviderKind};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::github::linking as gh_linking;
use verk_services::scm::{
    ManualScmSyncInput, PreviewScmMappingInput, ScmConfirmAttemptInput, ScmEndpoints,
    ScmProviderConfig, ScmStartAttemptInput, UpdateScmTeamPolicyInput, UpsertScmMappingInput,
    auth as scm_auth, policy as scm_policy, sync as scm_sync,
};

#[derive(Default)]
struct MockScmState {
    refresh_calls: AtomicUsize,
    gitlab_mrs: Mutex<Vec<Value>>,
    gitlab_pipeline_status: Mutex<String>,
    gitlab_head_sha: Mutex<String>,
}

async fn start_mock_scm_server() -> (String, Arc<MockScmState>) {
    let state = Arc::new(MockScmState {
        refresh_calls: AtomicUsize::new(0),
        gitlab_mrs: Mutex::new(Vec::new()),
        gitlab_pipeline_status: Mutex::new("success".to_string()),
        gitlab_head_sha: Mutex::new("gl_sha_111".to_string()),
    });

    let app = Router::new()
        // --- GitLab OAuth & REST v4 ---
        .route(
            "/oauth/token",
            post(|State(st): State<Arc<MockScmState>>, body: String| async move {
                if body.contains("grant_type=refresh_token") {
                    let n = st.refresh_calls.fetch_add(1, Ordering::SeqCst) + 1;
                    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
                    return Json(json!({
                        "access_token": format!("glpat_rotated_{n}"),
                        "refresh_token": format!("glref_rotated_{n}"),
                        "token_type": "bearer",
                        "scope": "read_api",
                        "expires_in": 7200
                    }));
                }
                Json(json!({
                    "access_token": "gl_secret_access_123",
                    "refresh_token": "gl_secret_refresh_123",
                    "token_type": "bearer",
                    "scope": "read_api",
                    "expires_in": 7200
                }))
            }),
        )
        .route(
            "/user",
            get(|headers: axum::http::HeaderMap| async move {
                let auth = headers
                    .get(header::AUTHORIZATION)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if auth.contains("bb_") {
                    Json(json!({
                        "account_id": "bb-uid-555",
                        "username": "bbdev",
                        "display_name": "Bitbucket Dev"
                    }))
                } else {
                    Json(json!({
                        "id": 10042,
                        "username": "gitlabdev",
                        "name": "GitLab Dev"
                    }))
                }
            }),
        )
        .route(
            "/projects",
            get(|| async {
                Json(json!([{
                    "id": 7001,
                    "name": "core-api",
                    "path_with_namespace": "acme/core-api",
                    "namespace": { "full_path": "acme" },
                    "visibility": "private",
                    "default_branch": "main",
                    "web_url": "https://gitlab.com/acme/core-api"
                }]))
            }),
        )
        .route(
            "/projects/{id}/merge_requests",
            get(|State(st): State<Arc<MockScmState>>| async move {
                Json(Value::Array(st.gitlab_mrs.lock().await.clone()))
            }),
        )
        .route(
            "/projects/{id}/merge_requests/{iid}/approvals",
            get(|| async {
                Json(json!({
                    "approved": true,
                    "approved_by": [{ "user": { "username": "lead_reviewer" } }]
                }))
            }),
        )
        .route(
            "/projects/{id}/merge_requests/{iid}/pipelines",
            get(|State(st): State<Arc<MockScmState>>| async move {
                let status = st.gitlab_pipeline_status.lock().await.clone();
                let sha = st.gitlab_head_sha.lock().await.clone();
                Json(json!([{ "id": 501, "sha": sha, "status": status }]))
            }),
        )
        // --- Bitbucket OAuth & REST 2.0 ---
        .route(
            "/site/oauth2/access_token",
            post(|| async {
                Json(json!({
                    "access_token": "bb_secret_access_456",
                    "refresh_token": "bb_secret_refresh_456",
                    "token_type": "bearer",
                    "scope": "account repository pullrequest",
                    "expires_in": 7200
                }))
            }),
        )
        .route(
            "/repositories",
            get(|| async {
                Json(json!({
                    "values": [{
                        "uuid": "{bb-repo-uuid-1}",
                        "slug": "verk-bb",
                        "name": "verk-bb",
                        "full_name": "acme-ws/verk-bb",
                        "workspace": { "slug": "acme-ws" },
                        "is_private": true,
                        "mainbranch": { "name": "main" },
                        "links": { "html": { "href": "https://bitbucket.org/acme-ws/verk-bb" } }
                    }]
                }))
            }),
        )
        .route(
            "/repositories/{ws}/{repo}/pullrequests",
            get(|| async {
                let now_iso = verk_domain::ms_to_iso(verk_domain::now_ms());
                Json(json!({
                    "values": [{
                        "id": 7,
                        "title": "VRK-2 Bitbucket auth fix",
                        "description": "",
                        "state": "OPEN",
                        "draft": false,
                        "updated_on": now_iso,
                        "source": {
                            "branch": { "name": "feat/VRK-2-bb" },
                            "commit": { "hash": "bb_sha_777" },
                            "repository": { "full_name": "acme-ws/verk-bb" }
                        },
                        "destination": {
                            "branch": { "name": "main" },
                            "commit": { "hash": "bb_base_000" },
                            "repository": { "full_name": "acme-ws/verk-bb" }
                        },
                        "author": { "nickname": "bbdev", "type": "user" },
                        "participants": [{ "approved": true, "state": "approved", "user": { "nickname": "bb_rev" } }],
                        "links": { "html": { "href": "https://bitbucket.org/acme-ws/verk-bb/pull-requests/7" } }
                    }]
                }))
            }),
        )
        .route(
            "/repositories/{ws}/{repo}/commit/{sha}/statuses",
            get(|| async {
                Json(json!({
                    "values": [{ "name": "Bitbucket Pipelines", "key": "ci", "state": "SUCCESSFUL" }]
                }))
            }),
        )
        // --- Azure DevOps Entra ID Device Code & REST 7.1 ---
        .route(
            "/devicecode",
            post(|| async {
                Json(json!({
                    "device_code": "ado_secret_device_code",
                    "user_code": "ADO9-8765",
                    "verification_uri": "https://microsoft.com/devicelogin",
                    "expires_in": 900,
                    "interval": 1
                }))
            }),
        )
        .route(
            "/token",
            post(|| async {
                Json(json!({
                    "access_token": "ado_secret_access_789",
                    "refresh_token": "ado_secret_refresh_789",
                    "token_type": "bearer",
                    "scope": "vso.code vso.build",
                    "expires_in": 3600
                }))
            }),
        )
        .route(
            "/{org}/_apis/connectionData",
            get(|| async {
                Json(json!({
                    "authenticatedUser": {
                        "id": "ado-guid-999",
                        "providerDisplayName": "Azure Dev",
                        "properties": { "Account": { "$value": "azuredev@acme.com" } }
                    }
                }))
            }),
        )
        .route(
            "/{org}/_apis/git/repositories",
            get(|| async {
                Json(json!({
                    "value": [{
                        "id": "ado-repo-guid-1",
                        "name": "verk-ado",
                        "defaultBranch": "refs/heads/main",
                        "webUrl": "https://dev.azure.com/acmeorg/MainProj/_git/verk-ado",
                        "project": { "name": "MainProj", "visibility": "private" }
                    }]
                }))
            }),
        )
        .route(
            "/{org}/{proj}/_apis/git/repositories/{repo_id}/pullrequests",
            get(|| async {
                let now_iso = verk_domain::ms_to_iso(verk_domain::now_ms());
                Json(json!({
                    "value": [{
                        "pullRequestId": 305,
                        "title": "VRK-3 Azure DevOps pipeline rollout",
                        "description": "",
                        "status": "active",
                        "isDraft": false,
                        "creationDate": now_iso,
                        "sourceRefName": "refs/heads/feat/VRK-3-ado",
                        "targetRefName": "refs/heads/main",
                        "lastMergeSourceCommit": { "commitId": "ado_sha_305" },
                        "lastMergeTargetCommit": { "commitId": "ado_base_000" },
                        "createdBy": { "uniqueName": "azuredev@acme.com", "displayName": "Azure Dev" },
                        "reviewers": [{ "vote": 10, "displayName": "ADO Approver" }]
                    }]
                }))
            }),
        )
        .route(
            "/{org}/{proj}/_apis/git/repositories/{repo_id}/pullRequests/{pr_id}/statuses",
            get(|| async {
                Json(json!({
                    "value": [{ "state": "succeeded", "context": { "name": "Azure Pipelines" } }]
                }))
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

fn extract_query_param(raw_url: &str, key: &str) -> String {
    let query = raw_url.split_once('?').map_or("", |(_, q)| q);
    for pair in query.split('&') {
        if let Some((k, v)) = pair.split_once('=')
            && k == key
        {
            return v.to_string();
        }
    }
    panic!("Missing query param {key} in {raw_url}");
}

fn mock_cfg(provider: ScmProviderKind, mock_url: &str) -> ScmProviderConfig {
    ScmProviderConfig {
        provider,
        client_id: Some(format!("client_{}", provider.as_str())),
        client_secret: None,
        default_instance_url: mock_url.to_string(),
        tenant_id: Some("organizations".to_string()),
        callback_base_url: "http://127.0.0.1:23817".to_string(),
        endpoints: ScmEndpoints::for_local_mock(mock_url).unwrap(),
    }
}

#[tokio::test]
async fn gitlab_bitbucket_and_azure_devops_full_desktop_lifecycle() {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services.clone());
    let (mock_url, mock) = start_mock_scm_server().await;

    // 1. Register owner & create team + 3 issues (VRK-1 GitLab, VRK-2 Bitbucket, VRK-3 Azure DevOps)
    let (st, owner_cookie, _) = call_app(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(
            json!({"name": "Owner", "email": "owner@scm.test", "password": "Password123!"})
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
        Some(json!({"name": "Platform", "slug": "platform", "key": "VRK"}).to_string()),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let team_json: Value = serde_json::from_str(&team_body).unwrap();
    let team_id = team_json["team"]["id"].as_str().unwrap().to_string();
    let workspace_id = team_json["team"]["workspaceId"]
        .as_str()
        .unwrap()
        .to_string();

    let mut issue_ids = Vec::new();
    for title in [
        "GitLab MR issue",
        "Bitbucket PR issue",
        "Azure DevOps PR issue",
    ] {
        let (st, _, body) = call_app(
            &app,
            "POST",
            &format!("/api/teams/{team_id}/issues"),
            Some(&owner_cookie),
            &[],
            Some(json!({"title": title, "status": "TODO"}).to_string()),
        )
        .await;
        assert_eq!(st, StatusCode::CREATED);
        issue_ids.push(
            serde_json::from_str::<Value>(&body).unwrap()["issue"]["id"]
                .as_str()
                .unwrap()
                .to_string(),
        );
    }

    // Security check: API keys cannot access SCM provider endpoints!
    let (_, _, key_body) = call_app(
        &app,
        "POST",
        &format!("/api/teams/{team_id}/api-keys"),
        Some(&owner_cookie),
        &[],
        Some(json!({"name": "Bot", "role": "ADMIN"}).to_string()),
    )
    .await;
    let api_key = serde_json::from_str::<Value>(&key_body).unwrap()["key"]
        .as_str()
        .unwrap()
        .to_string();
    for prov in ["gitlab", "bitbucket", "azure_devops"] {
        let (st, _, _) = call_app(
            &app,
            "GET",
            &format!("/api/workspaces/{workspace_id}/integrations/scm/{prov}"),
            None,
            &[("authorization", &format!("Bearer {api_key}"))],
            None,
        )
        .await;
        assert_eq!(st, StatusCode::FORBIDDEN);
    }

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
    let fp = "scm-session-fp";

    // --- 2. GITLAB: OAuth PKCE callback -> confirm -> coordinated refresh -> sync -> policy ---
    let gl_cfg = mock_cfg(ScmProviderKind::GitLab, &mock_url);
    let gl_start = scm_auth::start_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::GitLab,
        ScmStartAttemptInput {
            auth_mode: Some("oauth_pkce".to_string()),
            instance_url: Some(mock_url.clone()),
            organization_name: None,
        },
        &gl_cfg,
    )
    .await
    .unwrap();
    let gl_state = extract_query_param(gl_start.authorize_url.as_deref().unwrap(), "state");
    let _ = scm_auth::complete_oauth_callback(
        &services.db,
        ScmProviderKind::GitLab,
        &gl_state,
        Some("auth_code_gl"),
        None,
    )
    .await
    .unwrap();
    let gl_poll = scm_auth::poll_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::GitLab,
        &gl_start.attempt_id,
    )
    .await
    .unwrap();
    assert_eq!(gl_poll.status, "awaiting_confirmation");
    assert_eq!(
        gl_poll.account.as_ref().unwrap()["login"].as_str(),
        Some("gitlabdev")
    );
    let gl_confirmed = scm_auth::confirm_attempt(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::GitLab,
        &gl_start.attempt_id,
        ScmConfirmAttemptInput { confirm: true },
        &gl_cfg,
    )
    .await
    .unwrap();
    let gl_conn_id = gl_confirmed.connection.as_ref().unwrap()["id"]
        .as_str()
        .unwrap()
        .to_string();

    // Coordinated concurrent token refresh race across 2 devices -> 1 refresh call, 1 successor!
    let (r1, r2) = tokio::join!(
        scm_auth::coordinated_refresh_scm_token(
            &services.db,
            &services.secrets,
            &gl_conn_id,
            &gl_cfg,
            "macbook-A",
            1
        ),
        scm_auth::coordinated_refresh_scm_token(
            &services.db,
            &services.secrets,
            &gl_conn_id,
            &gl_cfg,
            "desktop-B",
            1
        ),
    );
    assert_eq!(r1.unwrap(), r2.unwrap());
    assert_eq!(mock.refresh_calls.load(Ordering::SeqCst), 1);

    let gl_repos = scm_sync::discover_repositories(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::GitLab,
        Some("core"),
        &gl_cfg,
    )
    .await
    .unwrap();
    assert_eq!(gl_repos.len(), 1);
    let gl_preview = scm_sync::preview_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::GitLab,
        PreviewScmMappingInput {
            external_repo_id: "7001".to_string(),
            full_name: "acme/core-api".to_string(),
            private: true,
            default_branch: "main".to_string(),
            team_id: team_id.clone(),
            project_id: None,
            backfill_days: Some(30),
        },
    )
    .await
    .unwrap();
    assert_eq!(gl_preview["statusAutomationEnabled"], false);

    let _ = scm_sync::upsert_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::GitLab,
        UpsertScmMappingInput {
            external_repo_id: "7001".to_string(),
            owner_namespace: "acme".to_string(),
            name: "core-api".to_string(),
            full_name: "acme/core-api".to_string(),
            private: true,
            default_branch: "main".to_string(),
            html_url: format!("{mock_url}/acme/core-api"),
            team_id: team_id.clone(),
            project_id: None,
            enabled: Some(true),
            backfill_days: Some(30),
            muted: Some(false),
        },
        true,
    )
    .await
    .unwrap();

    let now_iso = verk_domain::ms_to_iso(verk_domain::now_ms());
    *mock.gitlab_mrs.lock().await = vec![
        json!({
            "id": 99012, "iid": 12, "title": "VRK-1 GitLab login fix",
            "description": "", "state": "opened", "draft": false,
            "source_branch": "feat/VRK-1-gl", "target_branch": "main",
            "source_project_id": 7001, "target_project_id": 7001,
            "sha": "gl_sha_111", "web_url": format!("{mock_url}/acme/core-api/-/merge_requests/12"),
            "author": { "username": "gitlabdev", "bot": false },
            "updated_at": now_iso
        }),
        json!({
            "id": 99013, "iid": 13, "title": "VRK-1 fork MR",
            "description": "", "state": "opened", "draft": false,
            "source_branch": "fork-vrk-1", "target_branch": "main",
            "source_project_id": 8888, "target_project_id": 7001,
            "sha": "gl_fork_sha", "web_url": format!("{mock_url}/acme/core-api/-/merge_requests/13"),
            "author": { "username": "external", "bot": false },
            "updated_at": now_iso
        }),
    ];

    let gl_sync = scm_sync::trigger_manual_scm_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::GitLab,
        ManualScmSyncInput::default(),
        &gl_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(gl_sync.change_requests_upserted, 2);

    let dev1 = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(dev1.linked_pull_requests.len(), 1);
    assert_eq!(dev1.linked_pull_requests[0].provider, "gitlab");
    assert_eq!(dev1.linked_pull_requests[0].number, 12);
    assert_eq!(
        dev1.linked_pull_requests[0].review_summary_state,
        "approved"
    );
    assert_eq!(dev1.linked_pull_requests[0].check_summary_state, "passing");
    assert_eq!(dev1.suggested_pull_requests.len(), 1); // Fork MR #13 is suggested!

    // Enable GitLab merged completion policy and verify dry-run + real transition!
    let _ = scm_policy::update_scm_team_policy(
        &services.db,
        &owner_actor,
        ScmProviderKind::GitLab,
        UpdateScmTeamPolicyInput {
            enable_merged_completion: Some(true),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let merged_iso = verk_domain::ms_to_iso(verk_domain::now_ms());
    *mock.gitlab_mrs.lock().await = vec![json!({
        "id": 99012, "iid": 12, "title": "VRK-1 GitLab login fix",
        "description": "", "state": "merged", "draft": false,
        "source_branch": "feat/VRK-1-gl", "target_branch": "main",
        "source_project_id": 7001, "target_project_id": 7001,
        "sha": "gl_sha_merged", "web_url": format!("{mock_url}/acme/core-api/-/merge_requests/12"),
        "author": { "username": "gitlabdev", "bot": false },
        "merged_at": merged_iso, "updated_at": merged_iso
    })];
    let gl_merge_sync = scm_sync::trigger_manual_scm_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::GitLab,
        ManualScmSyncInput::default(),
        &gl_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(gl_merge_sync.policy_transitions_applied, 1);
    let vrk1 = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[0])
        .await
        .unwrap();
    assert_eq!(vrk1.status, "DONE");

    // --- 3. BITBUCKET: OAuth PKCE callback -> confirm -> discover -> sync -> unified Development ---
    let bb_cfg = mock_cfg(ScmProviderKind::Bitbucket, &mock_url);
    let bb_start = scm_auth::start_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::Bitbucket,
        ScmStartAttemptInput::default(),
        &bb_cfg,
    )
    .await
    .unwrap();
    let bb_state = extract_query_param(bb_start.authorize_url.as_deref().unwrap(), "state");
    let _ = scm_auth::complete_oauth_callback(
        &services.db,
        ScmProviderKind::Bitbucket,
        &bb_state,
        Some("auth_code_bb"),
        None,
    )
    .await
    .unwrap();
    let _ = scm_auth::confirm_attempt(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::Bitbucket,
        &bb_start.attempt_id,
        ScmConfirmAttemptInput { confirm: true },
        &bb_cfg,
    )
    .await
    .unwrap();
    let bb_repos = scm_sync::discover_repositories(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::Bitbucket,
        None,
        &bb_cfg,
    )
    .await
    .unwrap();
    assert_eq!(bb_repos.len(), 1);
    let _ = scm_sync::upsert_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::Bitbucket,
        UpsertScmMappingInput {
            external_repo_id: "{bb-repo-uuid-1}".to_string(),
            owner_namespace: "acme-ws".to_string(),
            name: "verk-bb".to_string(),
            full_name: "acme-ws/verk-bb".to_string(),
            private: true,
            default_branch: "main".to_string(),
            html_url: format!("{mock_url}/acme-ws/verk-bb"),
            team_id: team_id.clone(),
            project_id: None,
            enabled: Some(true),
            backfill_days: Some(30),
            muted: Some(false),
        },
        true,
    )
    .await
    .unwrap();
    let bb_sync = scm_sync::trigger_manual_scm_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::Bitbucket,
        ManualScmSyncInput::default(),
        &bb_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(bb_sync.change_requests_upserted, 1);

    let dev2 = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[1])
        .await
        .unwrap();
    assert_eq!(dev2.linked_pull_requests.len(), 1);
    assert_eq!(dev2.linked_pull_requests[0].provider, "bitbucket");
    assert_eq!(dev2.linked_pull_requests[0].number, 7);
    assert_eq!(
        dev2.linked_pull_requests[0].review_summary_state,
        "approved"
    );
    assert_eq!(dev2.linked_pull_requests[0].check_summary_state, "passing");

    // --- 4. AZURE DEVOPS: Device Code Flow -> confirm -> discover -> sync -> unified Development ---
    let ado_cfg = mock_cfg(ScmProviderKind::AzureDevOps, &mock_url);
    let ado_start = scm_auth::start_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::AzureDevOps,
        ScmStartAttemptInput {
            auth_mode: Some("device_code".to_string()),
            instance_url: Some(mock_url.clone()),
            organization_name: Some("acmeorg".to_string()),
        },
        &ado_cfg,
    )
    .await
    .unwrap();
    assert_eq!(ado_start.user_code.as_deref(), Some("ADO9-8765"));
    tokio::time::sleep(std::time::Duration::from_millis(1050)).await;
    let ado_poll = scm_auth::poll_attempt(
        &services.db,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::AzureDevOps,
        &ado_start.attempt_id,
    )
    .await
    .unwrap();
    assert_eq!(ado_poll.status, "awaiting_confirmation");
    let _ = scm_auth::confirm_attempt(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        fp,
        ScmProviderKind::AzureDevOps,
        &ado_start.attempt_id,
        ScmConfirmAttemptInput { confirm: true },
        &ado_cfg,
    )
    .await
    .unwrap();
    let ado_repos = scm_sync::discover_repositories(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::AzureDevOps,
        None,
        &ado_cfg,
    )
    .await
    .unwrap();
    assert_eq!(ado_repos.len(), 1);
    let _ = scm_sync::upsert_repository_mapping(
        &services.db,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::AzureDevOps,
        UpsertScmMappingInput {
            external_repo_id: "ado-repo-guid-1".to_string(),
            owner_namespace: "acmeorg/MainProj".to_string(),
            name: "verk-ado".to_string(),
            full_name: "acmeorg/MainProj/verk-ado".to_string(),
            private: true,
            default_branch: "main".to_string(),
            html_url: format!("{mock_url}/acmeorg/MainProj/_git/verk-ado"),
            team_id: team_id.clone(),
            project_id: None,
            enabled: Some(true),
            backfill_days: Some(30),
            muted: Some(false),
        },
        true,
    )
    .await
    .unwrap();
    let ado_sync = scm_sync::trigger_manual_scm_sync(
        &services.db,
        &services.secrets,
        &owner_principal,
        &workspace_id,
        ScmProviderKind::AzureDevOps,
        ManualScmSyncInput::default(),
        &ado_cfg,
        false,
    )
    .await
    .unwrap();
    assert_eq!(ado_sync.change_requests_upserted, 1);

    let dev3 = gh_linking::get_issue_development(&services.db, &owner_actor, &issue_ids[2])
        .await
        .unwrap();
    assert_eq!(dev3.linked_pull_requests.len(), 1);
    assert_eq!(dev3.linked_pull_requests[0].provider, "azure_devops");
    assert_eq!(dev3.linked_pull_requests[0].number, 305);
    assert_eq!(
        dev3.linked_pull_requests[0].review_summary_state,
        "approved"
    );
    assert_eq!(dev3.linked_pull_requests[0].check_summary_state, "passing");

    // --- 5. Diagnostics redaction + Restore credential reset + Disconnect cleanup ---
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
    assert!(!diag_str.contains("gl_secret"));
    assert!(!diag_str.contains("bb_secret"));
    assert!(!diag_str.contains("ado_secret"));
    assert_eq!(diag["scm"]["gitlab"]["state"].as_str(), Some("connected"));
    assert_eq!(
        diag["scm"]["bitbucket"]["state"].as_str(),
        Some("connected")
    );
    assert_eq!(
        diag["scm"]["azure_devops"]["state"].as_str(),
        Some("connected")
    );

    // Restore trust event disables all 3 SCM provider tokens while keeping repo mappings!
    let mut tx = services.db.begin_write().await.unwrap();
    scm_auth::reset_restored_scm_credentials(&mut tx)
        .await
        .unwrap();
    tx.commit().await.unwrap();
    for (prov, cfg) in [
        (ScmProviderKind::GitLab, &gl_cfg),
        (ScmProviderKind::Bitbucket, &bb_cfg),
        (ScmProviderKind::AzureDevOps, &ado_cfg),
    ] {
        let st = scm_auth::get_connection_status(
            &services.db,
            &owner_principal,
            &workspace_id,
            prov,
            cfg,
        )
        .await
        .unwrap();
        assert_eq!(
            st.connection.as_ref().unwrap()["state"].as_str(),
            Some("reconnect_required")
        );
        assert_eq!(st.repositories.len(), 1);
        let disc = scm_auth::disconnect_connection(
            &services.db,
            &owner_principal,
            &workspace_id,
            prov,
            cfg,
        )
        .await
        .unwrap();
        assert_eq!(disc["state"].as_str(), Some("disconnected"));
    }

    // All user issues remain intact after disconnecting all providers!
    let intact = verk_services::issues::get_issue(&services.db, &owner_actor, &issue_ids[1])
        .await
        .unwrap();
    assert_eq!(intact.title, "Bitbucket PR issue");
}
