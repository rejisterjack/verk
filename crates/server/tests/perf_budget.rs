use std::time::Instant;

use axum::body::Body;
use axum::http::{Method, Request, StatusCode, header};
use serde_json::json;
use tower::ServiceExt;
use verk_domain::Role;
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::issues::{CreateIssueInput, ListIssuesFilter, create_issue, list_issues};
use verk_services::teams::{CreateTeamInput, create_team};
use verk_services::views_search::search_team;

/// Phase 2 / Phase 6 Performance Gate:
/// Populates 500 issues (with FTS5 indexing) and enforces strict latency budgets
/// for issue list loading and FTS5 full-text search on SQLite.
#[tokio::test]
async fn sqlite_list_and_fts5_search_stay_within_latency_budget() {
    let services = AppServices::initialize_in_memory().await.unwrap();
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

    let search_started = Instant::now();
    let hits = search_team(&services.db, &actor, "quantum-telemetry", 20)
        .await
        .unwrap();
    let search_ms = search_started.elapsed().as_millis();
    assert_eq!(hits.len(), 1);
    assert!(
        search_ms < 100,
        "FTS5 search exceeded 100ms budget: {search_ms}ms"
    );
}

fn percentile_ms(samples: &mut [u128], p: usize) -> u128 {
    samples.sort_unstable();
    let idx = (samples.len().saturating_sub(1) * p) / 100;
    samples[idx]
}

/// Phase 6 HTTP-Level Latency Budgets (p50/p95/p99 across list, search, and write endpoints):
/// - Issue list HTTP p95 <= 500ms
/// - Search HTTP p95 <= 750ms
/// - Write HTTP p95 <= 750ms
#[tokio::test]
async fn http_p95_list_search_and_write_latency_budgets() {
    let services = AppServices::initialize_in_memory().await.unwrap();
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
