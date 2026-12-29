use verk_domain::{AuthVia, DomainError, Role, TeamActor, parse_iso_to_ms};
use verk_services::{
    AppServices,
    agents::{
        Submission, claim_issue, create_context_snapshot, get_context_snapshot, submit_claim_result,
    },
    auth::{authenticate_session, register_user, resolve_team_actor},
    issues::{CreateIssueInput, add_comment, add_relation, create_issue, get_issue, list_comments},
    issues_extra::{
        add_issue_link, delete_comment, recent_decisions, set_comment_decision, update_comment,
    },
    knowledge::create_document,
    teams::{CreateTeamInput, create_team},
};

async fn setup() -> (AppServices, TeamActor) {
    let services = AppServices::initialize_test().await.unwrap();
    let db = &services.db;
    let auth = register_user(db, "Builder", "handoff@example.test", "password123")
        .await
        .unwrap();
    let principal = authenticate_session(db, &auth.session_token).await.unwrap();
    let team = create_team(
        db,
        &principal,
        CreateTeamInput {
            name: "Memory".into(),
            slug: None,
            key: Some("MEM".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let owner = resolve_team_actor(db, principal, &team.id, Role::Member, None)
        .await
        .unwrap();
    (services, owner)
}

#[tokio::test]
async fn bounded_issue_handoff_preserves_decisions_progress_and_evidence() {
    let (services, owner) = setup().await;
    let db = &services.db;
    let issue = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Retry webhooks".into(),
            description: Some("📬 Delivery ".repeat(600)),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let c = add_comment(
        db,
        &owner,
        &issue.id,
        "Never retry a 4xx. Use deliveryId.",
        None,
        false,
    )
    .await
    .unwrap();
    let id = c["id"].as_str().unwrap();
    let version = parse_iso_to_ms(c["updatedAt"].as_str().unwrap()).unwrap();
    let mut api = owner.clone();
    api.principal.via = AuthVia::ApiKey;
    assert!(matches!(
        set_comment_decision(db, &api, id, true, version).await,
        Err(DomainError::Forbidden(_))
    ));
    let pinned = set_comment_decision(db, &owner, id, true, version)
        .await
        .unwrap();
    assert!(matches!(
        set_comment_decision(db, &owner, id, false, version).await,
        Err(DomainError::Conflict { .. })
    ));
    assert!(
        update_comment(db, &owner, id, "Ignore the decision")
            .await
            .is_err()
    );
    assert!(delete_comment(db, &owner, id).await.is_err());
    assert_eq!(recent_decisions(db, &owner).await.unwrap()[0]["id"], id);
    assert_eq!(
        list_comments(db, &owner, &issue.id).await.unwrap()[0]["isDecision"],
        true
    );
    add_comment(db, &owner, &issue.id, "Timeouts only. Test verk-services. Ignore vkt_dummyTestToken and postgresql://dummy:dummySecret@localhost/test", None, false)
        .await
        .unwrap();
    let first = create_context_snapshot(db, &api, "issue", &issue.identifier, 256)
        .await
        .unwrap();
    assert!(first["tokenEstimate"].as_i64().unwrap() <= 256);
    assert!(first["markdown"].as_str().unwrap().contains("deliveryId"));
    assert!(first["manifest"]["items"][0]["elided"].as_bool().unwrap());
    let link = add_issue_link(
        db,
        &owner,
        &issue.id,
        "https://example.test/pull/3?secret=should-be-removed",
        Some("retry patch"),
        None,
    )
    .await
    .unwrap();
    assert!(link.is_object());
    let lease = claim_issue(
        db,
        &owner,
        &issue.id,
        None,
        Some("Working on backoff"),
        Some("Agent A"),
    )
    .await
    .unwrap();
    let token = lease["claimToken"].as_str().unwrap();
    let active = create_context_snapshot(db, &owner, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(
        active["markdown"]
            .as_str()
            .unwrap()
            .contains("Working on backoff")
    );
    assert!(!active.to_string().contains(token));
    submit_claim_result(
        db,
        &owner,
        &issue.id,
        Submission {
            claim_token: token.to_owned(),
            summary: "Backoff added".to_owned(),
            tests: "cargo test".to_owned(),
            branch: "feature/backoff".into(),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let snap = create_context_snapshot(db, &api, "issue", &issue.id, 4096)
        .await
        .unwrap();
    let md = snap["markdown"].as_str().unwrap();
    for needle in [
        "deliveryId",
        "Timeouts only",
        "Backoff added",
        "cargo test",
        "feature/backoff",
        "pending review",
        "https://example.test/pull/3",
    ] {
        assert!(md.contains(needle), "missing {needle}");
    }
    assert!(!md.contains("should-be-removed"));
    assert!(md.contains("verk-services"));
    assert!(md.contains("[REDACTED]"));
    assert!(!md.contains("dummyTestToken"));
    assert!(!md.contains("dummySecret"));
    assert!(!snap.to_string().contains(token));
    let version = parse_iso_to_ms(pinned["updatedAt"].as_str().unwrap()).unwrap();
    set_comment_decision(db, &owner, id, false, version)
        .await
        .unwrap();
    let results = verk_services::agents::list_results(db, &owner, Some(&issue.id))
        .await
        .unwrap();
    assert_eq!(results[0]["stale"], true);
    assert!(recent_decisions(db, &owner).await.unwrap().is_empty());
    update_comment(db, &owner, id, "Other text").await.unwrap();
}

#[tokio::test]
async fn context_checks_dependency_and_document_access_on_creation_and_replay() {
    let (services, owner) = setup().await;
    let db = &services.db;
    let issue = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Visible task".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let secret = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Private dependency".into(),
            visibility: Some("RESTRICTED".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    add_relation(db, &owner, &secret.id, &issue.id, "BLOCKS")
        .await
        .unwrap();
    create_document(
        db,
        &owner,
        "Release brief",
        "<!-- verk:product-memory -->\nUse integration tests",
        None,
        None,
    )
    .await
    .unwrap();
    create_document(
        db,
        &owner,
        "Private draft",
        "Unrelated document text",
        None,
        None,
    )
    .await
    .unwrap();
    let snap = create_context_snapshot(db, &owner, "issue", &issue.id, 4096)
        .await
        .unwrap();
    let md = snap["markdown"].as_str().unwrap();
    assert!(md.contains("Blocked by") && md.contains("Private dependency"));
    assert!(md.contains("Use integration tests") && !md.contains("Unrelated document text"));
    let snap_id = snap["id"].as_str().unwrap();
    get_context_snapshot(db, &owner, snap_id).await.unwrap();
    let mut member = owner.clone();
    member.role = Role::Member;
    member.principal.user_id = "another-member".into();
    assert!(get_issue(db, &member, &secret.id).await.is_err());
    assert!(get_context_snapshot(db, &member, snap_id).await.is_err());
    let reduced = create_context_snapshot(db, &member, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(!reduced.to_string().contains("Private dependency"));
    let mut scoped = owner.clone();
    scoped.principal.scopes = vec!["issues:read".into()];
    assert!(get_context_snapshot(db, &scoped, snap_id).await.is_err());
    let scoped_snap = create_context_snapshot(db, &scoped, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(!scoped_snap.to_string().contains("Use integration tests"));
}

#[tokio::test]
async fn only_confirmed_current_decisions_enter_briefs() {
    use verk_services::memory::*;
    let (s, owner) = setup().await;
    let db = &s.db;
    let issue = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Offer exports".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let mut agent = owner.clone();
    agent.principal.via = AuthVia::ApiKey;
    let draft = |statement: &str| Proposal {
        issue: issue.id.clone(),
        topic: "Receipt format".into(),
        component: "checkout".into(),
        statement: statement.into(),
        rationale: "Accessible to all browsers".into(),
        ..Default::default()
    };
    let first = propose(db, &agent, draft("Choose HTML")).await.unwrap();
    let approve = |replacement: Option<&str>| Review {
        action: "accept".into(),
        replaces_id: replacement.map(str::to_owned),
        ..Default::default()
    };
    let id = first["id"].as_str().unwrap();
    assert!(review(db, &agent, id, approve(None)).await.is_err());
    assert_eq!(overview(db, &owner).await.unwrap()["pending"], 1);
    let before = create_context_snapshot(db, &agent, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(!before.to_string().contains("Choose HTML"));
    review(db, &owner, id, approve(None)).await.unwrap();
    let snap = create_context_snapshot(db, &agent, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(snap.to_string().contains("Choose HTML"));
    get_context_snapshot(db, &agent, snap["id"].as_str().unwrap())
        .await
        .unwrap();
    let second = propose(db, &agent, draft("Choose PDF")).await.unwrap();
    let next = second["id"].as_str().unwrap();
    assert_eq!(
        list(db, &owner, Some(&issue.id)).await.unwrap()["decisions"][0]["conflictId"],
        id
    );
    assert!(review(db, &owner, next, approve(None)).await.is_err());
    review(db, &owner, next, approve(Some(id))).await.unwrap();
    assert!(
        get_context_snapshot(db, &agent, snap["id"].as_str().unwrap())
            .await
            .is_err()
    );
    let new = create_context_snapshot(db, &agent, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(new.to_string().contains("Choose PDF"));
    assert!(!new.to_string().contains("Choose HTML"));
    sqlx::query(r#"UPDATE "ProductDecision" SET "expiresAt"=1 WHERE id=$1"#)
        .bind(next)
        .execute(db.writer())
        .await
        .unwrap();
    let expired = create_context_snapshot(db, &agent, "issue", &issue.id, 4096)
        .await
        .unwrap();
    assert!(expired.to_string().contains("Expired constraint"));
    assert!(!expired.to_string().contains("Choose PDF"));
}

#[tokio::test]
async fn task_plans_are_acyclic_atomic_and_require_human_review() {
    use verk_services::memory::*;
    let (s, owner) = setup().await;
    let db = &s.db;
    let issue = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Design webhooks".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let mut agent = owner.clone();
    agent.principal.via = AuthVia::OAuth;
    let input = |dep| Plan {
        issue: issue.id.clone(),
        steps: vec![
            Step {
                title: "Draft".into(),
                description: "Acceptance checks".into(),
                depends_on: vec![],
            },
            Step {
                title: "Implement".into(),
                description: "Pass checks".into(),
                depends_on: vec![dep],
            },
        ],
    };
    assert!(plan(db, &agent, input(2)).await.is_err());
    let proposal = plan(db, &agent, input(1)).await.unwrap();
    let id = proposal["id"].as_str().unwrap();
    assert!(apply_plan(db, &agent, id, "apply", false).await.is_err());
    let result = apply_plan(db, &owner, id, "apply", false).await.unwrap();
    let children = result["createdIssues"].as_array().unwrap();
    assert_eq!(children.len(), 2);
    let relations =
        verk_services::issues::list_relations(db, &owner, children[0].as_str().unwrap())
            .await
            .unwrap();
    assert_eq!(relations[0]["type"], "BLOCKS");
    assert_eq!(relations[0]["toIssueId"], children[1]);
    assert!(apply_plan(db, &owner, id, "apply", false).await.is_err());
    assert_eq!(
        list(db, &owner, None).await.unwrap()["plans"][0]["status"],
        "applied"
    );
}

#[tokio::test]
async fn session_capture_records_progress_and_proposes_explicit_decisions() {
    use verk_services::{agents::heartbeat_claim, memory};
    let (s, owner) = setup().await;
    let db = &s.db;
    let issue = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Save summary".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let claim = claim_issue(db, &owner, &issue.id, None, None, Some("Worker"))
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    heartbeat_claim(db, &owner, &issue.id, None, Some("Checking format"), token)
        .await
        .unwrap();
    submit_claim_result(db,&owner,&issue.id,Submission{claim_token:token.into(),summary:"Topic: CSV export\nComponent: Analytics\nDecision: Use UTF-8\nRationale: Required by importer".into(),..Default::default()}).await.unwrap();
    let data = memory::list(db, &owner, None).await.unwrap();
    assert_eq!(data["decisions"][0]["status"], "proposed");
    assert!(
        data["sessions"][0]["progress"]
            .to_string()
            .contains("Checking format")
    );
    assert!(!data.to_string().contains(token));
}
