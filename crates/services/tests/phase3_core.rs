use serde_json::json;
use verk_domain::{DomainError, Role, new_id, now_ms};
use verk_services::AppServices;
use verk_services::agents::create_service_account;
use verk_services::auth::{
    authenticate_bearer, authenticate_session, create_api_key, register_user, resolve_team_actor,
    resolve_workspace_role,
};
use verk_services::events::{dispatch_domain_event, record_domain_event_tx, run_without_effects};
use verk_services::issues::{CreateIssueInput, ListIssuesFilter, create_issue, list_issues};
use verk_services::jobs::{EnqueueJobInput, enqueue_job, run_due_jobs};
use verk_services::planning::create_project;
use verk_services::teams::{CreateTeamInput, create_team, set_guest_projects};

/// Phase 3 Item 6: Permissions, roles, guest project scoping, RESTRICTED visibility,
/// API key role capping, workspace membership, and service-account team boundaries.
#[tokio::test]
async fn permissions_guest_scope_api_key_cap_and_service_account_boundaries() {
    let services = AppServices::initialize_test().await.unwrap();

    // 1. Register Owner, Guest, and Outsider
    let owner_auth = register_user(&services.db, "Owner", "owner@p3.dev", "password123")
        .await
        .unwrap();
    let guest_auth = register_user(&services.db, "Guest", "guest@p3.dev", "password123")
        .await
        .unwrap();
    let outsider_auth = register_user(&services.db, "Outsider", "out@p3.dev", "password123")
        .await
        .unwrap();

    let owner_p = authenticate_session(&services.db, &owner_auth.session_token)
        .await
        .unwrap();
    let guest_p = authenticate_session(&services.db, &guest_auth.session_token)
        .await
        .unwrap();
    let outsider_p = authenticate_session(&services.db, &outsider_auth.session_token)
        .await
        .unwrap();

    let team1 = create_team(
        &services.db,
        &owner_p,
        CreateTeamInput {
            name: "Alpha".into(),
            slug: None,
            key: Some("ALP".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let team2 = create_team(
        &services.db,
        &owner_p,
        CreateTeamInput {
            name: "Beta".into(),
            slug: None,
            key: Some("BET".into()),
            workspace_id: Some(team1.workspace_id.clone()),
        },
    )
    .await
    .unwrap();

    // Outsider cannot access team1 or workspace
    assert!(matches!(
        resolve_team_actor(
            &services.db,
            outsider_p.clone(),
            &team1.id,
            Role::Guest,
            None
        )
        .await,
        Err(DomainError::Forbidden(_))
    ));
    assert!(matches!(
        resolve_workspace_role(
            &services.db,
            &outsider_p.user_id,
            &team1.workspace_id,
            Role::Guest
        )
        .await,
        Err(DomainError::Forbidden(_))
    ));

    // Owner has workspace OWNER role
    let (_, ws_role) = resolve_workspace_role(
        &services.db,
        &owner_p.user_id,
        &team1.workspace_id,
        Role::Admin,
    )
    .await
    .unwrap();
    assert_eq!(ws_role, Role::Owner);

    let owner_actor = resolve_team_actor(&services.db, owner_p, &team1.id, Role::Owner, None)
        .await
        .unwrap();

    // Create two projects and three issues: Proj1 (visible to guest), Proj2 (hidden), Restricted (hidden)
    let p1 = create_project(
        &services.db,
        &owner_actor,
        "Public Proj",
        None,
        None,
        None,
        None,
        false,
    )
    .await
    .unwrap();
    let p2 = create_project(
        &services.db,
        &owner_actor,
        "Secret Proj",
        None,
        None,
        None,
        None,
        false,
    )
    .await
    .unwrap();
    let p1_id = p1["id"].as_str().unwrap().to_string();
    let p2_id = p2["id"].as_str().unwrap().to_string();

    create_issue(
        &services.db,
        &owner_actor,
        CreateIssueInput {
            title: "Guest visible".into(),
            project_id: Some(p1_id.clone()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    create_issue(
        &services.db,
        &owner_actor,
        CreateIssueInput {
            title: "Hidden in p2".into(),
            project_id: Some(p2_id.clone()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    create_issue(
        &services.db,
        &owner_actor,
        CreateIssueInput {
            title: "Restricted in p1".into(),
            project_id: Some(p1_id.clone()),
            visibility: Some("RESTRICTED".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    // Add guest membership scoped strictly to p1
    let guest_mid = new_id();
    let now = now_ms();
    services
        .db
        .with_write_tx(|conn| {
            let gid = guest_mid.clone();
            let uid = guest_p.user_id.clone();
            let tid = team1.id.clone();
            Box::pin(async move {
                sqlx::query(
                    r#"INSERT INTO "Membership" ("id","userId","teamId","role","guestProjectIds","createdAt","updatedAt") VALUES ($1,$2,$3,'GUEST','[]',$4,$5)"#,
                )
                .bind(&gid).bind(&uid).bind(&tid).bind(now).bind(now)
                .execute(&mut *conn).await.unwrap();
                Ok(())
            })
        })
        .await
        .unwrap();
    set_guest_projects(&services.db, &owner_actor, &guest_mid, vec![p1_id.clone()])
        .await
        .unwrap();

    let guest_actor = resolve_team_actor(&services.db, guest_p, &team1.id, Role::Guest, None)
        .await
        .unwrap();
    let guest_issues = list_issues(&services.db, &guest_actor, ListIssuesFilter::default())
        .await
        .unwrap();
    assert_eq!(guest_issues.len(), 1);
    assert_eq!(guest_issues[0].title, "Guest visible");

    // Guest cannot create issues (requires MEMBER+)
    assert!(matches!(
        create_issue(
            &services.db,
            &guest_actor,
            CreateIssueInput {
                title: "Denied".into(),
                ..Default::default()
            },
            false
        )
        .await,
        Err(DomainError::Forbidden(_))
    ));

    // API key with MEMBER role caps an OWNER caller so admin operations fail
    let member_key = create_api_key(&services.db, &owner_actor, "CI Member Key", Role::Member)
        .await
        .unwrap();
    let (key_principal, scoped_tid, key_cap) =
        authenticate_bearer(&services.db, member_key["key"].as_str().unwrap())
            .await
            .unwrap();
    assert_eq!(scoped_tid.as_deref(), Some(team1.id.as_str()));
    assert_eq!(key_cap, Some(Role::Member));
    assert!(matches!(
        resolve_team_actor(&services.db, key_principal, &team1.id, Role::Admin, key_cap).await,
        Err(DomainError::Forbidden(_))
    ));

    // ServiceAccount created for team1 is forbidden on team2
    let sa = create_service_account(
        &services.db,
        &owner_actor,
        "Team1 Bot",
        Role::Member,
        vec!["issues:read".into()],
    )
    .await
    .unwrap();
    let (sa_principal, _, sa_cap) =
        authenticate_bearer(&services.db, sa["token"].as_str().unwrap())
            .await
            .unwrap();
    assert!(
        resolve_team_actor(
            &services.db,
            sa_principal.clone(),
            &team1.id,
            Role::Member,
            sa_cap
        )
        .await
        .is_ok()
    );
    assert!(matches!(
        resolve_team_actor(&services.db, sa_principal, &team2.id, Role::Member, sa_cap).await,
        Err(DomainError::Forbidden(_))
    ));
}

/// Phase 3 Items 7, 8, 9, 10: Domain event handler ordering & `run_without_effects`,
/// background job pause/hold/catch-up/reclaim, file storage path-escape guard & AES-256-GCM secrets.
#[tokio::test]
async fn events_jobs_storage_and_secret_store_core_invariants() {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(&services.db, "Core", "core@p3.dev", "password123")
        .await
        .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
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

    // 1. Domain event handler order: search-index -> webhooks -> notifications -> automations
    let ev = services
        .db
        .with_write_tx(|conn| {
            let tid = team.id.clone();
            let ws = team.workspace_id.clone();
            let uid = principal.user_id.clone();
            Box::pin(async move {
                record_domain_event_tx(
                    conn,
                    &tid,
                    Some(&ws),
                    "issue.created",
                    Some(&uid),
                    "issue",
                    Some("nonexistent-issue"),
                    json!({ "title": "Order test" }),
                )
                .await
            })
        })
        .await
        .unwrap();

    let dispatched = dispatch_domain_event(&services.db, false, &ev).await;
    let names: Vec<&str> = dispatched
        .handlers
        .iter()
        .map(|h| h.handler.as_str())
        .collect();
    assert_eq!(
        names,
        vec!["search-index", "webhooks", "notifications", "automations"]
    );

    // 2. `run_without_effects` suppresses webhooks/notifications/automations
    let suppressed = run_without_effects(dispatch_domain_event(&services.db, false, &ev)).await;
    assert!(
        suppressed
            .handlers
            .iter()
            .filter(|h| h.handler != "search-index")
            .all(|h| h.error.as_deref() == Some("suppressed:held-by-caller"))
    );

    // 3. Background jobs: workspace pause defers job without burning attempts, lifting resumes cleanly
    services
        .db
        .with_write_tx(|conn| {
            let ws = team.workspace_id.clone();
            let now = now_ms();
            Box::pin(async move {
                sqlx::query(
                    r#"INSERT INTO "WorkspaceControl" ("workspaceId","pausedWorkers","outboundEffects","updatedAt") VALUES ($1,'["maintenance.daily"]',1,$2)"#,
                )
                .bind(&ws).bind(now).execute(&mut *conn).await.unwrap();
                Ok(())
            })
        })
        .await
        .unwrap();

    let job_id = enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "maintenance.daily".into(),
            payload: json!({}),
            team_id: Some(team.id.clone()),
            workspace_id: Some(team.workspace_id.clone()),
            run_at_ms: Some(now_ms() - 1000),
            max_attempts: Some(3),
            dedupe_key: Some("pause-test".into()),
        },
    )
    .await
    .unwrap();

    let held_run = run_due_jobs(&services.db, &services.config, &services.storage, 5)
        .await
        .unwrap();
    assert_eq!(held_run.deferred, 1);
    assert_eq!(held_run.completed, 0);

    // Verify attempts stayed 0 after release, then unpause & make due -> completes once
    let (attempts, status): (i64, String) =
        sqlx::query_as(r#"SELECT "attempts","status" FROM "BackgroundJob" WHERE "id" = $1"#)
            .bind(&job_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(attempts, 0);
    assert_eq!(status, "queued");

    services
        .db
        .with_write_tx(|conn| {
            let ws = team.workspace_id.clone();
            let jid = job_id.clone();
            let now = now_ms();
            Box::pin(async move {
                sqlx::query(r#"UPDATE "WorkspaceControl" SET "pausedWorkers" = '[]' WHERE "workspaceId" = $1"#)
                    .bind(&ws).execute(&mut *conn).await.unwrap();
                sqlx::query(r#"UPDATE "BackgroundJob" SET "runAt" = $1 WHERE "id" = $2"#)
                    .bind(now - 1000).bind(&jid).execute(&mut *conn).await.unwrap();
                Ok(())
            })
        })
        .await
        .unwrap();

    let resumed_run = run_due_jobs(&services.db, &services.config, &services.storage, 5)
        .await
        .unwrap();
    assert_eq!(resumed_run.completed, 1);

    // Re-running startup catch-up does not repeat completed job
    let second_run = run_due_jobs(&services.db, &services.config, &services.storage, 5)
        .await
        .unwrap();
    assert_eq!(second_run.claimed, 0);

    // 4. Local file storage traversal guard + round-trip
    for bad in ["../secret", "a/../../b", "a\\b", "foo\0bar", ""] {
        assert!(
            services.storage.put(bad, b"x").await.is_err(),
            "Should reject key: {bad:?}"
        );
    }
    let url = services
        .storage
        .put("teams/t1/hello.txt", b"verk-local")
        .await
        .unwrap();
    assert_eq!(url, "/api/files/teams/t1/hello.txt");
    assert_eq!(
        services.storage.get("teams/t1/hello.txt").await.unwrap(),
        b"verk-local"
    );
    services.storage.delete("teams/t1/hello.txt").await.unwrap();
    assert!(services.storage.get("teams/t1/hello.txt").await.is_err());

    // 5. AES-256-GCM secret vault round-trip & tamper detection
    let enc = services.secrets.encrypt("sk_live_super_secret").unwrap();
    assert!(!enc.contains("sk_live_super_secret"));
    assert_eq!(
        services.secrets.decrypt(&enc).unwrap(),
        "sk_live_super_secret"
    );
    let tampered = format!("{enc}AAAA");
    assert!(services.secrets.decrypt(&tampered).is_err());
}
