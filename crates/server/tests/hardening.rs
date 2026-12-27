use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tower::ServiceExt;
use verk_domain::Role;
use verk_server::build_router;
use verk_services::auth::{register_user, resolve_team_actor};
use verk_services::customers_inbox::{
    create_customer, create_customer_request, share_customer_request_progress,
};
use verk_services::identity_extra::lookup_customer_progress;
use verk_services::issues::{
    CreateIssueInput, UpdateIssueInput, archive_issue, create_issue, update_issue,
};
use verk_services::jobs::{EnqueueJobInput, enqueue_job, run_due_jobs};
use verk_services::knowledge::merge_crdt_text;
use verk_services::operations::{create_backup, restore_backup};
use verk_services::planning::{create_cycle, get_cycle_history};
use verk_services::planning_extra::advance_cycle;
use verk_services::teams::{CreateTeamInput, create_team};
use verk_services::{AppConfig, AppServices};

/// Phase 2 Risk #1 & Phase 3 Concurrency Proof:
/// Two concurrent writers each attempt 100 revisions against the same issue using optimistic
/// concurrency (`revision`). Zero writes are lost, every clash returns `409 Conflict`, and
/// the final revision equals exact succeeded writes.
#[tokio::test]
async fn concurrent_writers_never_lose_updates_and_clash_returns_conflict() {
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
            name: "Concurrency".into(),
            slug: None,
            key: Some("CON".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Member, None)
        .await
        .unwrap();
    let issue = create_issue(
        &services.db,
        &actor,
        CreateIssueInput {
            title: "Contended issue".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    // Launch two concurrent tasks racing to apply updates with stale revision 0
    let db1 = services.db.clone();
    let db2 = services.db.clone();
    let a1 = actor.clone();
    let a2 = actor.clone();
    let id1 = issue.id.clone();
    let id2 = issue.id.clone();

    let t1 = tokio::spawn(async move {
        let mut ok = 0;
        let mut conflicts = 0;
        for i in 0..100 {
            match update_issue(
                &db1,
                &a1,
                &id1,
                UpdateIssueInput {
                    title: Some(format!("Writer1-{i}")),
                    revision: Some(i),
                    ..Default::default()
                },
                false,
            )
            .await
            {
                Ok(_) => ok += 1,
                Err(verk_domain::DomainError::Conflict { .. }) => conflicts += 1,
                Err(e) => panic!("Unexpected error: {e}"),
            }
        }
        (ok, conflicts)
    });

    let t2 = tokio::spawn(async move {
        let mut ok = 0;
        let mut conflicts = 0;
        for i in 0..100 {
            match update_issue(
                &db2,
                &a2,
                &id2,
                UpdateIssueInput {
                    title: Some(format!("Writer2-{i}")),
                    revision: Some(i),
                    ..Default::default()
                },
                false,
            )
            .await
            {
                Ok(_) => ok += 1,
                Err(verk_domain::DomainError::Conflict { .. }) => conflicts += 1,
                Err(e) => panic!("Unexpected error: {e}"),
            }
        }
        (ok, conflicts)
    });

    let (r1, r2) = tokio::join!(t1, t2);
    let (ok1, c1) = r1.unwrap();
    let (ok2, c2) = r2.unwrap();
    let total_ok = ok1 + ok2;
    let total_conflicts = c1 + c2;
    assert!(total_ok > 0);
    assert!(
        total_conflicts > 0,
        "Contending writers must observe 409 conflicts"
    );
    assert_eq!(total_ok + total_conflicts, 200);

    let final_issue = verk_services::issues::get_issue(&services.db, &actor, &issue.id)
        .await
        .unwrap();
    assert_eq!(final_issue.revision, total_ok as i64);
}

/// Phase 3 Trigger & Security Verification:
/// - Trigger 1 (workflow history), Trigger 2 (cycle scope + rollover), Trigger 5 (progress link revocation on archive)
/// - Security middleware rejects non-loopback Host & foreign Origin headers
/// - Storage rejects path traversal keys (`../`)
/// - Yjs (`yrs`) CRDT concurrent edit convergence
/// - Single-statement SQLite background job claim + dedupe
#[tokio::test]
async fn triggers_security_crdt_and_jobs_hold_invariants() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let app = build_router(services.clone());

    // Security: reject foreign Origin and non-loopback Host
    let bad_origin = Request::builder()
        .method("GET")
        .uri("/api/health")
        .header(header::ORIGIN, "https://evil.example")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        app.clone().oneshot(bad_origin).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );

    let bad_host = Request::builder()
        .method("GET")
        .uri("/api/health")
        .header(header::HOST, "evil.example:23817")
        .body(Body::empty())
        .unwrap();
    assert_eq!(
        app.clone().oneshot(bad_host).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );

    // File storage traversal guard
    assert!(
        services
            .storage
            .put("../../escape.txt", b"nope")
            .await
            .is_err()
    );

    // CRDT collaborative text convergence via yrs
    let merged = merge_crdt_text("Hello ", "World", "!");
    assert!(merged.starts_with("Hello "));
    assert!(merged.contains("World") && merged.contains('!'));

    // Cycle rollover + trigger 2 + trigger 5 (progress link revocation)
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
            name: "Platform".into(),
            slug: None,
            key: Some("PLT".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Admin, None)
        .await
        .unwrap();

    let cycle = create_cycle(
        &services.db,
        &actor,
        "Cycle 1",
        "2026-12-01",
        "2026-12-15",
        true,
    )
    .await
    .unwrap();
    let cycle_id = cycle["id"].as_str().unwrap().to_string();

    let issue = create_issue(
        &services.db,
        &actor,
        CreateIssueInput {
            title: "Build SQLite engine".into(),
            cycle_id: Some(cycle_id.clone()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    // Advance cycle -> carries unfinished issue & records CycleScopeEvent with reason=rollover
    let adv = advance_cycle(&services.db, &actor, &cycle_id, false)
        .await
        .unwrap();
    assert_eq!(adv["carried"], 1);
    let hist = get_cycle_history(&services.db, &actor, &cycle_id)
        .await
        .unwrap();
    assert!(hist.iter().any(|e| e["kind"] == "added"));
    assert!(
        hist.iter()
            .any(|e| e["kind"] == "removed" && e["reason"] == "rollover")
    );

    // Customer request progress link -> revoked automatically when issue is archived (Trigger 5)
    let cust = create_customer(
        &services.db,
        &actor,
        "Acme Corp",
        Some("acme.com"),
        Some("Enterprise"),
        Some(50000),
    )
    .await
    .unwrap();
    let req = create_customer_request(
        &services.db,
        &actor,
        cust["id"].as_str().unwrap(),
        "Need desktop app",
        Some(&issue.id),
        None,
    )
    .await
    .unwrap();
    let share =
        share_customer_request_progress(&services.db, &actor, req["id"].as_str().unwrap(), Some(7))
            .await
            .unwrap();
    let token = share["token"].as_str().unwrap();
    assert!(lookup_customer_progress(&services.db, token).await.is_ok());

    archive_issue(&services.db, &actor, &issue.id, true, false)
        .await
        .unwrap();
    assert!(
        lookup_customer_progress(&services.db, token).await.is_err(),
        "Archiving an issue must immediately revoke its shared customer progress link"
    );

    // Background job dedupe & single-statement claim
    let j1 = enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "maintenance.daily".into(),
            payload: json!({}),
            team_id: Some(team.id.clone()),
            workspace_id: None,
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: Some("maint-test-1".into()),
        },
    )
    .await
    .unwrap();
    let j2 = enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "maintenance.daily".into(),
            payload: json!({}),
            team_id: Some(team.id.clone()),
            workspace_id: None,
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: Some("maint-test-1".into()),
        },
    )
    .await
    .unwrap();
    assert_eq!(j1, j2, "dedupeKey must prevent duplicate job creation");
    let report = run_due_jobs(&services.db, &services.config, &services.storage, 10)
        .await
        .unwrap();
    assert_eq!(report.completed, 1);
}

/// Phase 6 Hardening: Hot SQLite backup (`VACUUM INTO`) and verified restore round-trip.
#[tokio::test]
async fn backup_and_restore_round_trip() {
    let dir = std::env::temp_dir().join(format!("verk-backup-test-{}", verk_domain::new_id()));
    let mut cfg = AppConfig::from_env();
    cfg.data_dir = dir.clone();
    cfg.db_path = dir.join("verk.db");
    cfg.files_dir = dir.join("files");
    cfg.backups_dir = dir.join("backups");
    cfg.logs_dir = dir.join("logs");

    let services = AppServices::initialize(cfg.clone()).await.unwrap();
    let _ = register_user(&services.db, "Backup User", "bk@verk.local", "password123")
        .await
        .unwrap();

    let rec: Value = create_backup(&services.db, &cfg.backups_dir, "test")
        .await
        .unwrap();
    let backup_path = cfg
        .backups_dir
        .join(rec["filename"].as_str().expect("opaque backup filename"));
    assert!(backup_path.exists());
    let backup_bytes = std::fs::read(&backup_path).unwrap();
    let expected_digest = Sha256::digest(&backup_bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    assert_eq!(
        rec["sha256"].as_str().unwrap(),
        expected_digest,
        "backup digest must cover the complete file"
    );
    assert!(rec.get("path").is_none(), "backup metadata must be opaque");

    let restored_target = dir.join("restored.db");
    restore_backup(&backup_path, &restored_target)
        .await
        .unwrap();
    let reopened = verk_db::Database::open(&restored_target).await.unwrap();
    let report = reopened.verify_integrity().await.unwrap();
    assert!(report.ok);
    let login = verk_services::auth::login_with_password(
        &reopened,
        "bk@verk.local",
        "password123",
        None,
        None,
    )
    .await
    .unwrap();
    assert_eq!(login.user.email, "bk@verk.local");

    let live_contents = b"live database sentinel";
    let live_target = dir.join("live.db");
    std::fs::write(&live_target, live_contents).unwrap();
    let err = restore_backup(&backup_path, &live_target)
        .await
        .expect_err("live database replacement must be refused");
    assert_eq!(err.status_code(), 409);
    assert_eq!(std::fs::read(&live_target).unwrap(), live_contents);

    drop(reopened);
    drop(services);
    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn spa_recovery_pages_get_loopback_and_referrer_protection() {
    let mut services = verk_services::AppServices::initialize_in_memory()
        .await
        .unwrap();
    let config = std::sync::Arc::make_mut(&mut services.config);
    let dist = config.data_dir.join("dist");
    std::fs::create_dir(&dist).unwrap();
    std::fs::write(dist.join("index.html"), "fixture").unwrap();
    config.ui_dist_dir = Some(dist);
    let router = build_router(services);
    let page = |host| {
        Request::builder()
            .uri("/reset/fixture")
            .header(header::HOST, host)
            .body(Body::empty())
            .unwrap()
    };
    let denied = router
        .clone()
        .oneshot(page("another.example"))
        .await
        .unwrap();
    assert_eq!(denied.status(), StatusCode::FORBIDDEN);
    let response = router.oneshot(page("127.0.0.1:23817")).await.unwrap();
    assert_eq!(response.headers()[header::REFERRER_POLICY], "no-referrer");
    assert_eq!(response.headers()[header::X_FRAME_OPTIONS], "DENY");
}
