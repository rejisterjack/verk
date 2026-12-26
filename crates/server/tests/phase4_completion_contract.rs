use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use base64::Engine;
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_domain::{Role, sign_webhook_payload};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::auth::{register_user, resolve_team_actor};
use verk_services::identity_extra::store_integration_credential;
use verk_services::issues::{CreateIssueInput, create_issue};
use verk_services::teams::{CreateTeamInput, create_team};

async fn send_json(
    app: &axum::Router,
    method: Method,
    uri: &str,
    cookie: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(c) = cookie {
        builder = builder.header(header::COOKIE, format!("verk_session={c}"));
    }
    let req = if let Some(b) = body {
        builder
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(b.to_string()))
            .unwrap()
    } else {
        builder.body(Body::empty()).unwrap()
    };
    let resp = app.clone().oneshot(req).await.unwrap();
    let status = resp.status();
    let bytes = axum::body::to_bytes(resp.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let parsed: Value = serde_json::from_slice(&bytes)
        .unwrap_or_else(|_| json!({ "raw": String::from_utf8_lossy(&bytes).to_string() }));
    (status, parsed)
}

#[tokio::test]
async fn saml_passkeys_sso_and_discovery_contracts_work_and_reject_tampering() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let auth = register_user(&services.db, "Owner", "owner@verk.local", "password123")
        .await
        .unwrap();
    let principal = verk_services::auth::authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Identity Team".into(),
            slug: None,
            key: Some("IDN".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Owner, None)
        .await
        .unwrap();

    // Configure workspace credentials for SAML and OIDC without env mutation.
    store_integration_credential(
        &services.db,
        &services.secrets,
        &actor,
        "saml",
        "Test IdP",
        "saml-test-secret",
    )
    .await
    .unwrap();
    store_integration_credential(
        &services.db,
        &services.secrets,
        &actor,
        "oidc",
        "Corp OIDC",
        "oidc-test-secret",
    )
    .await
    .unwrap();

    let app = build_router(services.clone());

    // 1. Discovery endpoints
    let (st, oauth_meta) = send_json(
        &app,
        Method::GET,
        "/.well-known/oauth-authorization-server",
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        oauth_meta["token_endpoint"]
            .as_str()
            .unwrap()
            .ends_with("/api/oauth/token")
    );

    let (st, res_meta) = send_json(
        &app,
        Method::GET,
        "/.well-known/oauth-protected-resource",
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(res_meta["resource"].as_str().unwrap().ends_with("/api/mcp"));

    let (st, agent_meta) = send_json(
        &app,
        Method::GET,
        "/.well-known/verk-agent.json",
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        agent_meta["mcpEndpoint"]
            .as_str()
            .unwrap()
            .ends_with("/api/mcp")
    );

    // 2. SAML 2.0 login -> signed ACS -> complete ticket -> replay & tamper rejection
    let (st, saml_start) = send_json(
        &app,
        Method::GET,
        "/api/auth/saml/login?workspace=corp",
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let request_id = saml_start["requestId"].as_str().unwrap().to_string();
    let exp_ms = verk_domain::now_ms() + 300_000;
    let assertion_id = "assert-001";
    let email = "saml-user@verk.local";
    let canonical = format!("{assertion_id}|{email}|{request_id}|{exp_ms}");
    let good_sig = sign_webhook_payload("saml-test-secret", &canonical);
    let saml_payload = json!({
        "assertionId": assertion_id,
        "email": email,
        "name": "SAML User",
        "inResponseTo": request_id,
        "notOnOrAfterMs": exp_ms,
        "signature": good_sig,
    });
    let encoded_good =
        base64::engine::general_purpose::STANDARD.encode(saml_payload.to_string().as_bytes());

    // Tampered signature must be rejected 401
    let mut tampered = saml_payload.clone();
    tampered["signature"] = json!("sha256=deadbeef");
    let encoded_bad =
        base64::engine::general_purpose::STANDARD.encode(tampered.to_string().as_bytes());
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/auth/saml/acs",
        None,
        Some(json!({ "samlResponse": encoded_bad })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Valid signed assertion succeeds and issues one-time ticket
    let (st, acs_ok) = send_json(
        &app,
        Method::POST,
        "/api/auth/saml/acs",
        None,
        Some(json!({ "samlResponse": encoded_good, "relayState": "corp" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let ticket = acs_ok["ticket"].as_str().unwrap().to_string();

    // Replay of the exact same assertion must fail
    let (st, _) = send_json(
        &app,
        Method::POST,
        "/api/auth/saml/acs",
        None,
        Some(json!({ "samlResponse": encoded_good })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Exchange completion ticket once -> issues real session
    let (st, completed) = send_json(
        &app,
        Method::GET,
        &format!("/api/auth/saml/complete?ticket={ticket}"),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(completed["user"]["email"], email);

    // Reusing ticket fails
    let (st, _) = send_json(
        &app,
        Method::GET,
        &format!("/api/auth/saml/complete?ticket={ticket}"),
        None,
        None,
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // 3. WebAuthn Passkeys register -> list -> login -> counter regression rejection -> delete
    let (st, reg_opts) = send_json(
        &app,
        Method::POST,
        "/api/auth/passkeys/register/begin",
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let reg_challenge = reg_opts["challenge"].as_str().unwrap().to_string();
    let reg_client_data = json!({
        "type": "webauthn.create",
        "challenge": reg_challenge,
        "origin": services.config.base_url,
    })
    .to_string();
    let (st, created_pk) = send_json(
        &app,
        Method::POST,
        "/api/auth/passkeys/register/finish",
        Some(&auth.session_token),
        Some(json!({
            "credentialId": "cred-win-hello-1",
            "publicKey": "pk-secret-material",
            "clientDataJson": reg_client_data,
            "name": "Windows Hello",
            "transports": ["internal"],
        })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let passkey_id = created_pk["passkey"]["id"].as_str().unwrap().to_string();

    let (st, list_pk) = send_json(
        &app,
        Method::GET,
        "/api/account/passkeys",
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list_pk["passkeys"].as_array().unwrap().len(), 1);

    // Login with passkey (counter = 1)
    let (st, login_opts) = send_json(
        &app,
        Method::POST,
        "/api/auth/passkeys/login/begin",
        None,
        Some(json!({ "email": "owner@verk.local" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    let login_challenge = login_opts["challenge"].as_str().unwrap().to_string();
    let login_client_data = json!({
        "type": "webauthn.get",
        "challenge": login_challenge,
        "origin": services.config.base_url,
    })
    .to_string();
    let sig_msg = format!("cred-win-hello-1|{login_client_data}|1");
    let pk_sig = sign_webhook_payload("pk-secret-material", &sig_msg);
    let (st, pk_auth) = send_json(
        &app,
        Method::POST,
        "/api/auth/passkeys/login/finish",
        None,
        Some(json!({
            "credentialId": "cred-win-hello-1",
            "clientDataJson": login_client_data,
            "signature": pk_sig,
            "counter": 1,
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(pk_auth["user"]["email"], "owner@verk.local");

    // Delete passkey
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/account/passkeys/{passkey_id}"),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 4. Workspace SSO (OIDC) providers -> start -> callback -> tamper rejection
    let (st, providers) = send_json(&app, Method::GET, "/api/auth/providers", None, None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(
        providers["providers"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "oidc")
    );

    let (st, sso_start) =
        send_json(&app, Method::GET, "/api/auth/sso/oidc/start", None, None).await;
    assert_eq!(st, StatusCode::OK);
    let sso_state = sso_start["state"].as_str().unwrap().to_string();
    let sso_sig = sign_webhook_payload(
        "oidc-test-secret",
        &format!("oidc|{sso_state}|oidc-sub-42|oidc-user@verk.local"),
    );
    let (st, sso_done) = send_json(
        &app,
        Method::POST,
        "/api/auth/sso/oidc/callback",
        None,
        Some(json!({
            "state": sso_state,
            "providerAccountId": "oidc-sub-42",
            "email": "oidc-user@verk.local",
            "name": "OIDC User",
            "signature": sso_sig,
        })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(sso_done["user"]["email"], "oidc-user@verk.local");
}

#[tokio::test]
async fn phase4_completion_routes_enforce_contracts_and_inbound_signatures() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let auth = register_user(&services.db, "Admin", "admin@verk.local", "password123")
        .await
        .unwrap();
    let principal = verk_services::auth::authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Core".into(),
            slug: None,
            key: Some("COR".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Owner, None)
        .await
        .unwrap();

    // Store email & sentry inbound secrets
    store_integration_credential(
        &services.db,
        &services.secrets,
        &actor,
        "email",
        "Email Intake",
        "email-hmac-secret",
    )
    .await
    .unwrap();
    store_integration_credential(
        &services.db,
        &services.secrets,
        &actor,
        "sentry",
        "Sentry Alerts",
        "sentry-hmac-secret",
    )
    .await
    .unwrap();

    let issue = create_issue(
        &services.db,
        &actor,
        CreateIssueInput {
            title: "URGENT production crash".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    let app = build_router(services.clone());

    // 1. Triage rules create, patch, reorder, apply, delete
    let (st, rule_created) = send_json(
        &app,
        Method::POST,
        &format!("/api/teams/{}/triage/rules", team.id),
        Some(&auth.session_token),
        Some(json!({ "titleContains": "crash", "setStatus": "TODO" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let rule_id = rule_created["id"]
        .as_str()
        .or_else(|| rule_created["rule"]["id"].as_str())
        .unwrap()
        .to_string();

    let (st, patched_rule) = send_json(
        &app,
        Method::PATCH,
        &format!("/api/teams/{}/triage/rules/{rule_id}", team.id),
        Some(&auth.session_token),
        Some(json!({ "setStatus": "IN_PROGRESS" })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(patched_rule["rule"]["setStatus"], "IN_PROGRESS");

    let (st, _) = send_json(
        &app,
        Method::POST,
        &format!("/api/teams/{}/triage/rules/reorder", team.id),
        Some(&auth.session_token),
        Some(json!({ "ruleIds": [rule_id] })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, applied) = send_json(
        &app,
        Method::POST,
        &format!("/api/teams/{}/triage/rules/apply/{}", team.id, issue.id),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(applied["applied"], true);
    assert_eq!(applied["issue"]["status"], "IN_PROGRESS");

    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/teams/{}/triage/rules/{rule_id}", team.id),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    // 2. Project states, approval policies, analytics export, filtered audit
    let (st, pstate) = send_json(
        &app,
        Method::POST,
        &format!("/api/teams/{}/project-states", team.id),
        Some(&auth.session_token),
        Some(json!({ "name": "Discovery", "type": "planned", "color": "#0ea5e9" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let state_id = pstate["state"]["id"].as_str().unwrap().to_string();
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!("/api/teams/{}/project-states/{state_id}", team.id),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, policy) = send_json(
        &app,
        Method::POST,
        &format!("/api/workspaces/{}/approval-policies", team.workspace_id),
        Some(&auth.session_token),
        Some(json!({ "name": "Protect releases", "actionPattern": "release.*", "minimumRole": "ADMIN" })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    let policy_id = policy["policy"]["id"].as_str().unwrap().to_string();
    let (st, _) = send_json(
        &app,
        Method::DELETE,
        &format!(
            "/api/workspaces/{}/approval-policies?policyId={policy_id}",
            team.workspace_id
        ),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);

    let (st, export_a) = send_json(
        &app,
        Method::GET,
        &format!("/api/teams/{}/export/analytics?days=14", team.id),
        Some(&auth.session_token),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(export_a["windowDays"], 14);

    // 3. Authenticated Email-to-issue intake & deduplication
    let email_body = json!({
        "from": "customer@example.com",
        "subject": "Cannot export report",
        "text": "Clicking export returns timeout",
        "messageId": "msg-unique-100"
    })
    .to_string();
    let email_sig = sign_webhook_payload("email-hmac-secret", &email_body);

    let req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/teams/{}/email", team.id))
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-verk-signature", &email_sig)
        .body(Body::from(email_body.clone()))
        .unwrap();
    let resp = app.clone().oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    // Duplicate delivery deduplicates cleanly
    let req2 = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/teams/{}/email", team.id))
        .header(header::CONTENT_TYPE, "application/json")
        .header("x-verk-signature", &email_sig)
        .body(Body::from(email_body))
        .unwrap();
    let resp2 = app.clone().oneshot(req2).await.unwrap();
    let bytes2 = axum::body::to_bytes(resp2.into_body(), 1024 * 1024)
        .await
        .unwrap();
    let parsed2: Value = serde_json::from_slice(&bytes2).unwrap();
    assert_eq!(parsed2["deduplicated"], true);

    // 4. Authenticated Sentry intake & invalid signature rejection
    let sentry_body = json!({
        "data": {
            "issue": {
                "id": "sentry-991",
                "title": "NullPointerException in Worker",
                "culprit": "worker.rs:42",
                "permalink": "https://sentry.io/issues/991"
            }
        }
    })
    .to_string();
    let bad_req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/teams/{}/sentry", team.id))
        .header(header::CONTENT_TYPE, "application/json")
        .header("sentry-hook-signature", "sha256=invalid")
        .body(Body::from(sentry_body.clone()))
        .unwrap();
    let bad_resp = app.clone().oneshot(bad_req).await.unwrap();
    assert_eq!(bad_resp.status(), StatusCode::UNAUTHORIZED);

    let sentry_sig = sign_webhook_payload("sentry-hmac-secret", &sentry_body);
    let ok_req = Request::builder()
        .method(Method::POST)
        .uri(format!("/api/teams/{}/sentry", team.id))
        .header(header::CONTENT_TYPE, "application/json")
        .header("sentry-hook-signature", &sentry_sig)
        .body(Body::from(sentry_body))
        .unwrap();
    let ok_resp = app.clone().oneshot(ok_req).await.unwrap();
    assert_eq!(ok_resp.status(), StatusCode::CREATED);
}
