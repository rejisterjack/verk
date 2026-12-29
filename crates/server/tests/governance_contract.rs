use std::io::Read;

use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use tower::ServiceExt;
use verk_domain::{ms_to_iso, new_id, now_ms};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::jobs::{EnqueueJobInput, enqueue_job};
use verk_services::operations::run_daily_maintenance;

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    cookie: Option<&str>,
    headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, Option<String>, Vec<u8>) {
    let mut builder = Request::builder().method(method).uri(uri);
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    for (name, value) in headers {
        builder = builder.header(*name, *value);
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
    let bytes = axum::body::to_bytes(response.into_body(), 4 * 1024 * 1024)
        .await
        .unwrap()
        .to_vec();
    (status, cookie, bytes)
}

async fn setup_owner_and_teams() -> (AppServices, axum::Router, String, String, String, String) {
    let services = AppServices::initialize_test().await.unwrap();
    let app = build_router(services.clone());
    let (status, cookie, _) = call(
        &app,
        "POST",
        "/api/auth/register",
        None,
        &[],
        Some(json!({
            "name": "Governance Owner",
            "email": "governance@verk.local",
            "password": "password123"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let cookie = cookie.unwrap();

    let (status, _, first) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        &[],
        Some(json!({ "name": "First", "key": "ONE" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let first: Value = serde_json::from_slice(&first).unwrap();
    let first_team = first["team"]["id"].as_str().unwrap().to_string();
    let workspace = first["team"]["workspaceId"].as_str().unwrap().to_string();

    let (status, _, second) = call(
        &app,
        "POST",
        "/api/teams",
        Some(&cookie),
        &[],
        Some(json!({ "name": "Second", "key": "TWO" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let second: Value = serde_json::from_slice(&second).unwrap();
    let second_team = second["team"]["id"].as_str().unwrap().to_string();

    (services, app, cookie, first_team, workspace, second_team)
}

#[tokio::test]
async fn team_admin_diagnostics_are_path_free_and_team_scoped() {
    let (services, app, cookie, first_team, _workspace, second_team) =
        setup_owner_and_teams().await;

    for (team_id, dedupe_key) in [
        (first_team.as_str(), "first-job"),
        (second_team.as_str(), "second-job-1"),
        (second_team.as_str(), "second-job-2"),
    ] {
        enqueue_job(
            &services.db,
            EnqueueJobInput {
                kind: "maintenance.daily".to_string(),
                payload: json!({}),
                team_id: Some(team_id.to_string()),
                workspace_id: None,
                run_at_ms: None,
                max_attempts: None,
                dedupe_key: Some(dedupe_key.to_string()),
            },
        )
        .await
        .unwrap();
    }

    let (status, _, diagnostics) = call(
        &app,
        "GET",
        &format!("/api/teams/{first_team}/diagnostics"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let diagnostics: Value = serde_json::from_slice(&diagnostics).unwrap();
    assert_eq!(diagnostics["jobs"]["queued"], 1);
    assert!(diagnostics["storage"].get("root").is_none());
    let serialized = diagnostics.to_string();
    assert!(!serialized.contains("verk/test/"));

    let (status, _, bundle) = call(
        &app,
        "GET",
        &format!("/api/teams/{first_team}/diagnostics/bundle"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bundle)).unwrap();
    let mut entry = archive.by_name("diagnostics.json").unwrap();
    let mut content = String::new();
    entry.read_to_string(&mut content).unwrap();
    let bundle: Value = serde_json::from_str(&content).unwrap();
    assert_eq!(bundle["jobs"]["queued"], 1);
    assert!(!content.contains("verk/test/"));

    let (status, _, _) = call(
        &app,
        "POST",
        &format!("/api/teams/{first_team}/backups"),
        Some(&cookie),
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn workspace_control_patch_preserves_omissions_and_rejects_stale_revision() {
    let (_services, app, cookie, _first_team, workspace, _second_team) =
        setup_owner_and_teams().await;
    let uri = format!("/api/workspaces/{workspace}/controls");

    let (status, _, first) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[],
        Some(json!({
            "pausedWorkers": ["webhook.retry_due"],
            "outboundEffects": false,
            "reason": "maintenance"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let first: Value = serde_json::from_slice(&first).unwrap();
    assert_eq!(first["revision"], 1);

    let (status, _, _) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[],
        Some(json!({ "outboundEffects": true })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, _, second) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[("if-match", "\"1\"")],
        Some(json!({ "pausedWorkers": ["maintenance.daily"] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let second: Value = serde_json::from_slice(&second).unwrap();
    assert_eq!(second["pausedWorkers"], json!(["maintenance.daily"]));
    assert_eq!(second["outboundEffects"], false);
    assert_eq!(second["reason"], "maintenance");
    assert_eq!(second["revision"], 2);

    let (status, _, conflict) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[("if-match", "1")],
        Some(json!({ "outboundEffects": true })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let conflict: Value = serde_json::from_slice(&conflict).unwrap();
    assert_eq!(conflict["currentRevision"], 2);
}

#[tokio::test]
async fn personal_data_export_is_complete_and_never_contains_credential_values() {
    let (services, app, cookie, first_team, workspace, _second_team) =
        setup_owner_and_teams().await;
    let user_id: String =
        sqlx::query_scalar(r#"SELECT "id" FROM "User" WHERE "email" = 'governance@verk.local'"#)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let now = now_ms();
    let issue_id = new_id();
    let comment_id = new_id();
    let proposal_id = new_id();
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(
        r#"INSERT INTO "Session" ("id","sessionToken","userId","expires") VALUES ($1, 'session-secret-sentinel', $2, $3)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(now + 86_400_000)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "TrackedSession" ("id","userId","userAgent","browser","os","deviceType","ip","createdAt","lastSeenAt","expiresAt") VALUES ($1, $2, 'agent', 'browser', 'os', 'desktop', '127.0.0.1', $3, $4, $5)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .bind(now + 86_400_000)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Issue" ("id","teamId","number","title","description","creatorId","createdAt","updatedAt") VALUES ($1, $2, 901, 'Exported issue', 'personal body', $3, $4, $5)"#,
    )
    .bind(&issue_id)
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Comment" ("id","issueId","authorId","body","createdAt","updatedAt") VALUES ($1, $2, $3, 'Exported comment', $4, $5)"#,
    )
    .bind(&comment_id)
    .bind(&issue_id)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "IssueDraft" ("id","teamId","userId","title","fields","createdAt","updatedAt") VALUES ($1, $2, $3, 'Private draft', '{"apiToken":"draft-token-sentinel","priority":"HIGH"}', $4, $5)"#,
    )
    .bind(new_id())
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Notification" ("id","userId","teamId","type","title","body","createdAt") VALUES ($1, $2, $3, 'MENTIONED', 'Exported notice', 'notice body', $4)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(&first_team)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "NotificationPreference" ("userId","mutedTypes","emailMuted","browserMuted","updatedAt") VALUES ($1, '["REMINDER"]', '[]', '[]', $2)"#,
    )
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "WorkspaceMemberPreference" ("workspaceId","userId","values","updatedAt") VALUES ($1, $2, '{"density":"compact"}', $3)"#,
    )
    .bind(&workspace)
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ApiKey" ("id","teamId","name","keyHash","prefix","role","createdById","refreshTokenHash","createdAt") VALUES ($1, $2, 'Export key', 'api-hash-sentinel', 'api-prefix-sentinel', 'MEMBER', $3, 'refresh-hash-sentinel', $4)"#,
    )
    .bind(new_id())
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "IntegrationCredential" ("id","workspaceId","teamId","provider","name","ciphertext","iv","authTag","createdById","createdAt","updatedAt") VALUES ($1, $2, $3, 'github', 'Export credential', 'ciphertext-sentinel', 'iv-sentinel', 'auth-tag-sentinel', $4, $5, $6)"#,
    )
    .bind(new_id())
    .bind(&workspace)
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ServiceAccount" ("id","workspaceId","name","role","scopes","allowedTeamIds","allowedSpaceIds","tokenHash","tokenPrefix","createdById","createdAt","updatedAt") VALUES ($1, $2, 'Export service', 'MEMBER', '["read"]', '[]', '[]', 'service-token-hash-sentinel', 'service-prefix-sentinel', $3, $4, $5)"#,
    )
    .bind(new_id())
    .bind(&workspace)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Passkey" ("id","userId","credentialId","publicKey","transports","deviceType","name","createdAt") VALUES ($1, $2, 'passkey-credential-sentinel', 'passkey-public-key-sentinel', '["internal"]', 'platform', 'Laptop', $3)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "TwoFactor" ("userId","secret","recoveryHashes","enabledAt","createdAt") VALUES ($1, 'totp-secret-sentinel', '["recovery-hash-sentinel"]', $2, $3)"#,
    )
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Account" ("id","userId","type","provider","providerAccountId","refresh_token","access_token","expires_at","id_token","session_state") VALUES ($1, $2, 'oauth', 'github', 'provider-account', 'account-refresh-sentinel', 'account-access-sentinel', $3, 'account-id-token-sentinel', 'account-session-sentinel')"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(now + 86_400_000)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ChangeProposal" ("id","workspaceId","teamId","proposedById","kind","payload","status","reason","createdAt","updatedAt") VALUES ($1, $2, $3, $4, 'issue.update', '{"issueId":"visible","accessToken":"proposal-token-sentinel"}', 'PENDING', 'export proposal', $5, $6)"#,
    )
    .bind(&proposal_id)
    .bind(&workspace)
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let (status, _, body) =
        call(&app, "GET", "/api/account/export", Some(&cookie), &[], None).await;
    assert_eq!(status, StatusCode::OK);
    let export: Value = serde_json::from_slice(&body).unwrap();
    assert!(export["sessions"].as_array().unwrap().len() >= 2);
    assert!(!export["trackedSessions"].as_array().unwrap().is_empty());
    assert_eq!(export["memberships"]["teams"][0]["teamId"], first_team);
    assert_eq!(
        export["memberships"]["workspaces"][0]["workspaceId"],
        workspace
    );
    assert_eq!(
        export["authoredContent"]["issues"][0]["title"],
        "Exported issue"
    );
    assert_eq!(
        export["authoredContent"]["comments"][0]["body"],
        "Exported comment"
    );
    assert_eq!(export["notifications"][0]["title"], "Exported notice");
    assert_eq!(
        export["notificationPreferences"]["global"]["mutedTypes"],
        json!(["REMINDER"])
    );
    assert_eq!(export["credentials"]["apiKeys"][0]["name"], "Export key");
    assert_eq!(
        export["credentials"]["integrationCredentials"][0]["name"],
        "Export credential"
    );
    assert_eq!(
        export["credentials"]["serviceAccounts"][0]["name"],
        "Export service"
    );
    assert_eq!(export["credentials"]["twoFactor"]["enabled"], true);
    assert_eq!(export["passkeys"][0]["name"], "Laptop");
    assert_eq!(export["externalAccounts"][0]["provider"], "github");
    assert_eq!(export["proposals"][0]["id"], proposal_id);
    assert!(
        export["proposals"][0]["payload"]
            .get("accessToken")
            .is_none()
    );
    assert!(
        export["authoredContent"]["drafts"][0]["fields"]
            .get("apiToken")
            .is_none()
    );

    let serialized = export.to_string();
    for secret in [
        "session-secret-sentinel",
        "api-hash-sentinel",
        "api-prefix-sentinel",
        "refresh-hash-sentinel",
        "ciphertext-sentinel",
        "iv-sentinel",
        "auth-tag-sentinel",
        "service-token-hash-sentinel",
        "service-prefix-sentinel",
        "passkey-credential-sentinel",
        "passkey-public-key-sentinel",
        "totp-secret-sentinel",
        "recovery-hash-sentinel",
        "account-refresh-sentinel",
        "account-access-sentinel",
        "account-id-token-sentinel",
        "account-session-sentinel",
        "proposal-token-sentinel",
        "draft-token-sentinel",
    ] {
        assert!(!serialized.contains(secret), "export leaked {secret}");
    }
}

#[tokio::test]
async fn erasure_requires_successor_owners_then_revokes_and_anonymizes() {
    let (services, app, cookie, first_team, workspace, second_team) = setup_owner_and_teams().await;
    let user_id: String =
        sqlx::query_scalar(r#"SELECT "id" FROM "User" WHERE "email" = 'governance@verk.local'"#)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let body = json!({
        "confirmation": "DELETE MY ACCOUNT",
        "password": "password123"
    });
    let (status, _, _) = call(
        &app,
        "POST",
        "/api/account/erase",
        Some(&cookie),
        &[],
        Some(body.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    let successor_id = new_id();
    let now = now_ms();
    let workspace_member_id: String = sqlx::query_scalar(
        r#"SELECT "id" FROM "WorkspaceMember" WHERE "workspaceId" = $1 AND "userId" = $2"#,
    )
    .bind(&workspace)
    .bind(&user_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    let issue_id = new_id();
    let proposal_id = new_id();
    let service_account_id = new_id();
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(
        r#"INSERT INTO "User" ("id","name","email","disabled","createdAt","updatedAt") VALUES ($1, 'Successor', 'successor@verk.local', 0, $2, $3)"#,
    )
    .bind(&successor_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "WorkspaceMember" ("id","workspaceId","userId","role","createdAt") VALUES ($1, $2, $3, 'OWNER', $4)"#,
    )
    .bind(new_id())
    .bind(&workspace)
    .bind(&successor_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    for team_id in [&first_team, &second_team] {
        sqlx::query(
            r#"INSERT INTO "Membership" ("id","userId","teamId","role","guestProjectIds","createdAt","updatedAt") VALUES ($1, $2, $3, 'OWNER', '[]', $4, $5)"#,
        )
        .bind(new_id())
        .bind(&successor_id)
        .bind(team_id)
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    sqlx::query(
        r#"INSERT INTO "WorkspaceApiKey" ("id","membershipId","name","prefix","keyHash","createdAt") VALUES ($1, $2, 'Erase key', 'erase-prefix', 'workspace-key-hash', $3)"#,
    )
    .bind(new_id())
    .bind(&workspace_member_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ApiKey" ("id","teamId","name","keyHash","prefix","createdById","createdAt") VALUES ($1, $2, 'Erase API key', 'erase-api-hash', 'erase-api-prefix', $3, $4)"#,
    )
    .bind(new_id())
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ServiceAccount" ("id","workspaceId","name","scopes","allowedTeamIds","allowedSpaceIds","tokenHash","tokenPrefix","createdById","createdAt","updatedAt") VALUES ($1, $2, 'Erase service', '[]', '[]', '[]', 'erase-service-hash', 'erase-service-prefix', $3, $4, $5)"#,
    )
    .bind(&service_account_id)
    .bind(&workspace)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Account" ("id","userId","type","provider","providerAccountId","access_token") VALUES ($1, $2, 'oauth', 'github', 'erase-provider', 'erase-account-token')"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Passkey" ("id","userId","credentialId","publicKey","transports","createdAt") VALUES ($1, $2, 'erase-credential', 'erase-public-key', '[]', $3)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "TwoFactor" ("userId","secret","recoveryHashes","createdAt") VALUES ($1, 'erase-totp', '[]', $2)"#,
    )
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "NotificationPreference" ("userId","mutedTypes","updatedAt") VALUES ($1, '[]', $2)"#,
    )
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "IssueDraft" ("id","teamId","userId","fields","createdAt","updatedAt") VALUES ($1, $2, $3, '{}', $4, $5)"#,
    )
    .bind(new_id())
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Issue" ("id","teamId","number","title","creatorId","createdAt","updatedAt") VALUES ($1, $2, 902, 'Retained issue', $3, $4, $5)"#,
    )
    .bind(&issue_id)
    .bind(&first_team)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "ChangeProposal" ("id","workspaceId","teamId","proposedById","reviewedById","kind","payload","status","createdAt","updatedAt") VALUES ($1, $2, $3, $4, $5, 'issue.update', '{}', 'REJECTED', $6, $7)"#,
    )
    .bind(&proposal_id)
    .bind(&workspace)
    .bind(&first_team)
    .bind(&user_id)
    .bind(&user_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "AuditLog" ("id","teamId","workspaceId","actorId","actorLabel","action","metadata","createdAt") VALUES ($1, $2, $3, $4, 'Governance Owner', 'privacy.test', '{"email":"governance@verk.local"}', $5)"#,
    )
    .bind(new_id())
    .bind(&first_team)
    .bind(&workspace)
    .bind(&user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let (status, _, response) = call(
        &app,
        "POST",
        "/api/account/erase",
        Some(&cookie),
        &[],
        Some(body),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let response: Value = serde_json::from_slice(&response).unwrap();
    assert_eq!(response["identity"], "anonymized");
    assert_eq!(response["retainedRecords"].as_array().unwrap().len(), 3);

    let user: (String, String, Option<String>, Option<String>, Option<i64>, i64) = sqlx::query_as(
        r#"SELECT "email","name","passwordHash","externalId","emailVerified","disabled" FROM "User" WHERE "id" = $1"#,
    )
    .bind(&user_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(user.0, format!("deleted-{user_id}@invalid"));
    assert_eq!(user.1, "Deleted User");
    assert!(user.2.is_none());
    assert!(user.3.is_none());
    assert!(user.4.is_none());
    assert_eq!(user.5, 1);
    for table in [
        "Session",
        "ApiKey",
        "WorkspaceMember",
        "Membership",
        "Account",
        "Passkey",
        "TwoFactor",
        "NotificationPreference",
        "IssueDraft",
    ] {
        let column = if matches!(table, "ApiKey") {
            "createdById"
        } else {
            "userId"
        };
        let count: i64 = sqlx::query_scalar(&format!(
            r#"SELECT count(*) FROM "{table}" WHERE "{column}" = $1"#
        ))
        .bind(&user_id)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
        assert_eq!(count, 0, "{table} retained personal rows");
    }
    let workspace_keys: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "WorkspaceApiKey" WHERE "membershipId" = $1"#)
            .bind(&workspace_member_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(workspace_keys, 0);
    let revoked: Option<i64> =
        sqlx::query_scalar(r#"SELECT "revokedAt" FROM "ServiceAccount" WHERE "id" = $1"#)
            .bind(&service_account_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert!(revoked.is_some());
    let retained_issue_creator: String =
        sqlx::query_scalar(r#"SELECT "creatorId" FROM "Issue" WHERE "id" = $1"#)
            .bind(&issue_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(retained_issue_creator, user_id);
    let proposal: (Option<String>, Option<String>) = sqlx::query_as(
        r#"SELECT "proposedById","reviewedById" FROM "ChangeProposal" WHERE "id" = $1"#,
    )
    .bind(&proposal_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(proposal, (None, None));
    let audit: (String, Option<String>) =
        sqlx::query_as(r#"SELECT "actorLabel","metadata" FROM "AuditLog" WHERE "actorId" = $1"#)
            .bind(&user_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(audit, ("Deleted User".to_string(), None));
}

#[tokio::test]
async fn import_retention_respects_recovery_hold_and_workspace_override() {
    let (services, app, cookie, first_team, workspace, _second_team) =
        setup_owner_and_teams().await;
    let user_id: String =
        sqlx::query_scalar(r#"SELECT "id" FROM "User" WHERE "email" = 'governance@verk.local'"#)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let now = now_ms();
    let uri = format!("/api/workspaces/{workspace}/controls");
    let hold_until = ms_to_iso(now + 86_400_000);
    let (status, _, controls) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[],
        Some(json!({
            "retention": { "importRuns": 1 },
            "recoveryHoldUntil": hold_until,
            "reason": "restore rehearsal"
        })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let controls: Value = serde_json::from_slice(&controls).unwrap();
    assert_eq!(controls["retention"]["importRuns"], 1);
    assert!(controls["recoveryHoldUntil"].is_string());

    let import_run_id = new_id();
    let old = now - 2 * 86_400_000;
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(
        r#"INSERT INTO "ImportRun" ("id","teamId","workspaceId","source","status","stage","requestedById","finishedAt","createdAt","updatedAt") VALUES ($1, $2, $3, 'csv', 'completed', 'done', $4, $5, $6, $7)"#,
    )
    .bind(&import_run_id)
    .bind(&first_team)
    .bind(&workspace)
    .bind(&user_id)
    .bind(old)
    .bind(old)
    .bind(old)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();

    let held = run_daily_maintenance(&services.db).await.unwrap();
    assert_eq!(held["heldWorkspaces"], 1);
    assert_eq!(held["prunedImportRuns"], 0);
    let still_present: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "ImportRun" WHERE "id" = $1"#)
            .bind(&import_run_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(still_present, 1);

    let (status, _, released) = call(
        &app,
        "PUT",
        &uri,
        Some(&cookie),
        &[("if-match", "1")],
        Some(json!({ "recoveryHoldUntil": null })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let released: Value = serde_json::from_slice(&released).unwrap();
    assert!(released["recoveryHoldUntil"].is_null());
    assert_eq!(released["retention"]["importRuns"], 1);

    let swept = run_daily_maintenance(&services.db).await.unwrap();
    assert_eq!(swept["heldWorkspaces"], 0);
    assert_eq!(swept["prunedImportRuns"], 1);
    let remaining: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "ImportRun" WHERE "id" = $1"#)
        .bind(&import_run_id)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
    assert_eq!(remaining, 0);
}
