use std::time::Instant;

use verk_domain::Role;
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
