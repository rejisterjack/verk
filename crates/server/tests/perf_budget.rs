use std::time::Instant;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use serde_json::json;
use tower::ServiceExt;
use verk_domain::Role;
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::issues::{
    CreateIssueInput, ListIssuesFilter, count_filtered_issues, create_issue, list_issues,
};
use verk_services::teams::{CreateTeamInput, create_team};
use verk_services::views_search::search_team;

/// Exercise the normal write and full-text indexing path before timing reads.
#[tokio::test]
async fn postgres_list_and_ranked_search_stay_within_latency_budget() {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(&services.db, "Perf", "perf@verk.local", "password123")
        .await
        .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Scale".into(),
            slug: None,
            key: Some("SCL".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Member, None)
        .await
        .unwrap();

    for i in 0..250 {
        let title = if i == 175 {
            "Needle quantum-telemetry latency regression".to_string()
        } else {
            format!("Routine engineering task number {i} for desktop rewrite")
        };
        create_issue(
            &services.db,
            &actor,
            CreateIssueInput {
                title,
                status: Some(if i % 2 == 0 { "TODO" } else { "IN_PROGRESS" }.into()),
                priority: Some(if i % 5 == 0 { "HIGH" } else { "MEDIUM" }.into()),
                ..Default::default()
            },
            false,
        )
        .await
        .unwrap();
    }

    let list_started = Instant::now();
    let listed = list_issues(
        &services.db,
        &actor,
        ListIssuesFilter {
            limit: Some(200),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let list_ms = list_started.elapsed().as_millis();
    assert_eq!(listed.len(), 200);
    assert!(
        list_ms < 250,
        "Issue list query exceeded 250ms budget: {list_ms}ms"
    );

    for term in ["SCL-176", "scl-176", "sCl-176 status:IN_PROGRESS"] {
        let direct = search_team(&services.db, &actor, term, 1).await.unwrap();
        assert_eq!(direct.len(), 1);
        assert_eq!(direct[0]["identifier"], "SCL-176");
    }
    for term in ["SCL-99999", "ZZZ-176", "SCL-176 status:TODO"] {
        assert!(
            search_team(&services.db, &actor, term, 1)
                .await
                .unwrap()
                .is_empty()
        );
    }
    let mut guest = actor.clone();
    guest.role = Role::Guest;
    guest.guest_project_ids = vec!["other-project".into()];
    assert!(
        search_team(&services.db, &guest, "SCL-176", 1)
            .await
            .unwrap()
            .is_empty()
    );

    let search_started = Instant::now();
    let hits = search_team(&services.db, &actor, "quantum-telemetry", 20)
        .await
        .unwrap();
    let search_ms = search_started.elapsed().as_millis();
    assert_eq!(hits.len(), 1);
    assert!(
        search_ms < 100,
        "PostgreSQL search exceeded 100ms budget: {search_ms}ms"
    );

    let filter = ListIssuesFilter {
        title_contains: Some("QUANTUM-telemetry".into()),
        ..Default::default()
    };
    let visible = list_issues(&services.db, &actor, filter).await.unwrap();
    assert_eq!(visible.len(), 1);
    assert_eq!(visible[0].id, hits[0]["issueId"]);
    let filter = ListIssuesFilter {
        parent_id: Some("missing".into()),
        assignee_id: Some("missing".into()),
        cycle_id: Some("missing".into()),
        project_id: Some("missing".into()),
        workflow_status_id: Some("missing".into()),
        ..Default::default()
    };
    assert_eq!(
        count_filtered_issues(&services.db, &actor, &filter)
            .await
            .unwrap(),
        0
    );
    assert!(
        list_issues(&services.db, &actor, filter)
            .await
            .unwrap()
            .is_empty()
    );
}

/// Large synthetic data is confined to the disposable test schema. Run separately
/// from the small latency tests to avoid timing contention during fixture loading.
#[tokio::test]
#[ignore = "explicit scale run with 100k issues and one million activity records"]
async fn postgres_target_scale_ranked_search_and_board_queries() {
    let services = AppServices::initialize_test().await.unwrap();
    let db = &services.db;
    let auth = register_user(db, "Scale", "target@verk.local", "password123")
        .await
        .unwrap();
    let principal = authenticate_session(db, &auth.session_token).await.unwrap();
    let team = create_team(
        db,
        &principal,
        CreateTeamInput {
            name: "Target".into(),
            slug: None,
            key: Some("TGT".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(db, principal, &team.id, Role::Member, None)
        .await
        .unwrap();
    let mut tx = db.begin_write().await.unwrap();
    let inserted = sqlx::query(
        r#"INSERT INTO "Issue"
        (id,"teamId",number,title,description,status,"creatorId","order","updatedAt")
        SELECT 'i'||n,$1,n,
            CASE WHEN n=73123 THEN 'Telemetry regression' ELSE 'Engineering task '||n END,
            CASE WHEN n=95789 THEN 'telemetry regression' ELSE 'Routine maintenance' END,
            CASE WHEN n%2=0 THEN 'TODO' ELSE 'IN_PROGRESS' END,$2,n,n
        FROM generate_series(1,100000) AS n"#,
    )
    .bind(&team.id)
    .bind(&actor.principal.user_id)
    .execute(tx.conn())
    .await
    .unwrap();
    assert_eq!(inserted.rows_affected(), 100_000);
    sqlx::query(r#"UPDATE "Team" SET "issueCounter"=100000 WHERE id=$1"#)
        .bind(&team.id)
        .execute(tx.conn())
        .await
        .unwrap();
    let activities = sqlx::query(
        r#"INSERT INTO "IssueActivity"(id,"issueId","actorId",field,"toValue")
        SELECT 'a'||i.id||'-'||n,i.id,i."creatorId",'title',i.title
        FROM "Issue" i CROSS JOIN generate_series(1,10) AS n WHERE i."teamId"=$1"#,
    )
    .bind(&team.id)
    .execute(tx.conn())
    .await
    .unwrap();
    assert_eq!(activities.rows_affected(), 1_000_000);
    sqlx::query(r#"INSERT INTO "SearchDocument"
        (id,"teamId","workspaceId",kind,"resourceId","issueId","issueNumber","creatorId",title,body,"updatedAt")
        SELECT 'd'||id,"teamId",$1,'issue',id,id,number,"creatorId",title,description,"updatedAt"
        FROM "Issue" WHERE "teamId"=$2"#).bind(&actor.workspace_id).bind(&team.id)
        .execute(tx.conn()).await.unwrap();
    let indexed = sqlx::query(r#"INSERT INTO "SearchDocumentFts"(doc_id,team_id,kind,title,body)
        SELECT id,"teamId",kind,title,body FROM "SearchDocument" WHERE "teamId"=$1 AND kind='issue'"#)
        .bind(&team.id).execute(tx.conn()).await.unwrap();
    assert_eq!(indexed.rows_affected(), 100_000);
    sqlx::raw_sql(r#"ANALYZE "Issue"; ANALYZE "IssueActivity"; ANALYZE "SearchDocument"; ANALYZE "SearchDocumentFts";"#)
        .execute(tx.conn()).await.unwrap();
    tx.commit().await.unwrap();

    let mut search = Vec::new();
    let mut list = Vec::new();
    let mut board = Vec::new();
    for _ in 0..40 {
        let start = Instant::now();
        let hits = search_team(db, &actor, "telemetry regression", 20)
            .await
            .unwrap();
        search.push(start.elapsed().as_millis());
        assert_eq!(hits.len(), 2);
        // A match in the title must outrank a more recent body-only match.
        assert_eq!(hits[0]["identifier"], "TGT-73123");
        assert_eq!(hits[1]["identifier"], "TGT-95789");
        for (status, samples) in [(None, &mut list), (Some("TODO".to_owned()), &mut board)] {
            let start = Instant::now();
            let issues = list_issues(
                db,
                &actor,
                ListIssuesFilter {
                    status: status.clone(),
                    limit: Some(200),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
            samples.push(start.elapsed().as_millis());
            assert_eq!(issues.len(), 200);
            if let Some(status) = status {
                assert!(issues.iter().all(|i| i.status == status));
            }
        }
    }
    // Include the default landing page in the same high-volume fixture.
    // Its bounded suggestions must not affect the exact open-work count.
    let mut today = Vec::new();
    for _ in 0..20 {
        let start = Instant::now();
        let page = verk_services::today::overview(db, &actor).await.unwrap();
        today.push(start.elapsed().as_millis());
        assert_eq!(page["issues"]["open"], 100_000);
        assert_eq!(page["issues"]["ready"].as_array().unwrap().len(), 8);
    }
    for (name, mut samples, budget) in [
        ("search", search, 100),
        ("list", list, 250),
        ("board query", board, 250),
        ("today", today, 500),
    ] {
        let p95 = percentile_ms(&mut samples, 95);
        println!(
            "100k issues, 1M activities, {name} p50={}ms p95={p95}ms p99={}ms",
            percentile_ms(&mut samples, 50),
            percentile_ms(&mut samples, 99)
        );
        assert!(p95 < budget, "{name} exceeded {budget}ms");
    }
}

fn percentile_ms(samples: &mut [u128], p: usize) -> u128 {
    samples.sort_unstable();
    let idx = (samples.len() * p).div_ceil(100).saturating_sub(1);
    samples[idx]
}

/// Phase 6 HTTP-Level Latency Budgets (p50/p95/p99 across list, search, and write endpoints):
/// - Issue list HTTP p95 <= 500ms
/// - Search HTTP p95 <= 750ms
/// - Write HTTP p95 <= 750ms
#[tokio::test]
async fn http_p95_list_search_and_write_latency_budgets() {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(
        &services.db,
        "HttpPerf",
        "http-perf@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "HttpScale".into(),
            slug: None,
            key: Some("HSP".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Member, None)
        .await
        .unwrap();

    for i in 0..100 {
        create_issue(
            &services.db,
            &actor,
            CreateIssueInput {
                title: format!("HTTP benchmark issue {i} quantum-benchmark"),
                ..Default::default()
            },
            false,
        )
        .await
        .unwrap();
    }

    let app = build_router(services);
    let cookie = format!("verk_session={}", auth.session_token);

    let mut list_samples = Vec::with_capacity(40);
    for _ in 0..40 {
        let start = Instant::now();
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/teams/{}/issues?limit=100", team.id))
            .header(header::COOKIE, &cookie)
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        list_samples.push(start.elapsed().as_millis());
    }

    let mut search_samples = Vec::with_capacity(40);
    for _ in 0..40 {
        let start = Instant::now();
        let req = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/teams/{}/search?q=quantum-benchmark", team.id))
            .header(header::COOKIE, &cookie)
            .body(Body::empty())
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        search_samples.push(start.elapsed().as_millis());
    }

    let mut write_samples = Vec::with_capacity(30);
    for i in 0..30 {
        let start = Instant::now();
        let req = Request::builder()
            .method(Method::POST)
            .uri(format!("/api/teams/{}/issues", team.id))
            .header(header::COOKIE, &cookie)
            .header(header::CONTENT_TYPE, "application/json")
            .body(Body::from(
                json!({ "title": format!("Write latency probe {i}") }).to_string(),
            ))
            .unwrap();
        let resp = app.clone().oneshot(req).await.unwrap();
        assert_eq!(resp.status(), StatusCode::CREATED);
        write_samples.push(start.elapsed().as_millis());
    }

    let list_p95 = percentile_ms(&mut list_samples, 95);
    let search_p95 = percentile_ms(&mut search_samples, 95);
    let write_p95 = percentile_ms(&mut write_samples, 95);
    assert!(
        list_p95 <= 500,
        "HTTP list p95 exceeded 500ms: {list_p95}ms"
    );
    assert!(
        search_p95 <= 750,
        "HTTP search p95 exceeded 750ms: {search_p95}ms"
    );
    assert!(
        write_p95 <= 750,
        "HTTP write p95 exceeded 750ms: {write_p95}ms"
    );
}
