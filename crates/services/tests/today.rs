use verk_domain::{Role, TeamActor};
use verk_services::{
    AppServices,
    agents::claim_issue,
    auth::{authenticate_session, register_user, resolve_team_actor},
    issues::{CreateIssueInput, add_relation, create_issue},
    teams::{CreateTeamInput, create_team},
    today::overview,
};

async fn setup() -> (AppServices, TeamActor) {
    let services = AppServices::initialize_test().await.unwrap();
    let db = &services.db;
    let auth = register_user(db, "Owner", "today@example.test", "password123")
        .await
        .unwrap();
    let principal = authenticate_session(db, &auth.session_token).await.unwrap();
    let team = create_team(
        db,
        &principal,
        CreateTeamInput {
            name: "Today".into(),
            slug: None,
            key: Some("TDY".into()),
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
async fn overview_scopes_both_sides_of_dependencies_and_recovers_expired_claims() {
    let (services, owner) = setup().await;
    let db = &services.db;
    let task = |title: &str, visibility: &str| {
        create_issue(
            db,
            &owner,
            CreateIssueInput {
                title: title.into(),
                status: Some("TODO".into()),
                visibility: Some(visibility.into()),
                ..Default::default()
            },
            false,
        )
    };
    let visible = task("Ship the release", "TEAM").await.unwrap();
    let private = task("Private preflight", "RESTRICTED").await.unwrap();
    add_relation(db, &owner, &visible.id, &private.id, "BLOCKED_BY")
        .await
        .unwrap();
    claim_issue(db, &owner, &private.id, None, Some("Private work"), None)
        .await
        .unwrap();
    let mine = overview(db, &owner).await.unwrap();
    assert_eq!(mine["issues"]["open"], 2);
    assert_eq!(mine["issues"]["blockedCount"], 1);
    assert_eq!(mine["issues"]["blocked"][0]["blockedBy"], private.number);
    assert_eq!(mine["issues"]["ready"], serde_json::json!([]));
    assert_eq!(mine["claims"][0]["note"], "Private work");
    assert!(!mine.to_string().contains("claimToken"));

    let mut member = owner.clone();
    member.role = Role::Member;
    member.principal.user_id = "other-member".into();
    let theirs = overview(db, &member).await.unwrap();
    assert_eq!(theirs["issues"]["open"], 1);
    assert_eq!(theirs["issues"]["blockedCount"], 0);
    assert_eq!(theirs["issues"]["ready"], serde_json::json!([]));
    assert!(!theirs.to_string().contains("Private"));
    let mut guest = member.clone();
    guest.role = Role::Guest;
    guest.guest_project_ids = vec!["different-project".into()];
    let restricted = overview(db, &guest).await.unwrap();
    assert_eq!(restricted["issues"]["open"], 0);
    assert!(restricted["claims"].as_array().unwrap().is_empty());

    sqlx::query(r#"UPDATE "AgentClaim" SET "leaseExpiresAt"="claimedAt" WHERE "issueId"=$1"#)
        .bind(&private.id)
        .execute(db.writer())
        .await
        .unwrap();
    let refreshed = overview(db, &owner).await.unwrap();
    assert_eq!(refreshed["issues"]["ready"][0]["id"], private.id);
    assert_eq!(refreshed["issues"]["ready"][0]["claimExpired"], true);
    assert!(refreshed["claims"].as_array().unwrap().is_empty());
    let agent = &refreshed["issues"]["usage"]["agents"][0];
    assert_eq!(agent["expired"], 1);
    assert_eq!(agent["submissions"], 0);
    assert!(agent["costMicros"].is_null());
    assert_eq!(
        overview(db, &member).await.unwrap()["issues"]["usage"]["agentCount"],
        0
    );
    claim_issue(db, &owner, &private.id, None, None, None)
        .await
        .unwrap();
    assert_eq!(
        overview(db, &owner).await.unwrap()["issues"]["usage"]["agents"][0]["expired"],
        1
    );
}

#[tokio::test]
async fn readiness_checks_the_whole_release_and_its_current_requirements() {
    use verk_services::agents::{Submission, review_result, submit_claim_result};
    let (services, owner) = setup().await;
    let db = &services.db;
    let release = verk_services::planning::create_release(db, &owner, "Beta", None, None)
        .await
        .unwrap();
    let release_id = release["id"].as_str().unwrap();
    let task = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Review docs".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let link = r#"INSERT INTO "IssueRelease" ("releaseId","issueId") VALUES ($1,$2)"#;
    sqlx::query(link)
        .bind(release_id)
        .bind(&task.id)
        .execute(db.writer())
        .await
        .unwrap();
    let lease = claim_issue(db, &owner, &task.id, None, None, None)
        .await
        .unwrap();
    let handoff = submit_claim_result(
        db,
        &owner,
        &task.id,
        Submission {
            claim_token: lease["claimToken"].as_str().unwrap().into(),
            summary: "Documentation checked".into(),
            work_kind: "non_code".into(),
            cost_micros: Some(2500),
            input_tokens: Some(123),
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let pending = overview(db, &owner).await.unwrap();
    assert_eq!(pending["issues"]["releases"][0]["unfinished"], 1);
    assert_eq!(
        pending["issues"]["releases"][0]["holds"][0]["reason"],
        "Review submission"
    );
    assert_eq!(pending["issues"]["usage"]["agents"][0]["pending"], 1);
    assert!(pending["issues"]["usage"]["agents"][0]["medianApprovalMs"].is_null());
    assert_eq!(pending["issues"]["usage"]["costMicros"], 2500);
    assert_eq!(pending["issues"]["usage"]["inputTokens"], 123);
    assert!(pending["issues"]["usage"]["outputTokens"].is_null());
    review_result(
        db,
        &owner,
        handoff["resultId"].as_str().unwrap(),
        "accept",
        "",
    )
    .await
    .unwrap();
    let accepted = overview(db, &owner).await.unwrap();
    assert_eq!(accepted["issues"]["releases"][0]["verified"], 1);
    assert_eq!(accepted["issues"]["releases"][0]["holdCount"], 0);
    let agent = &accepted["issues"]["usage"]["agents"][0];
    assert_eq!(agent["pricedCount"], 1);
    assert_eq!(agent["costMicros"], 2500);
    assert_eq!(agent["accepted"], 1);
    assert!(agent["medianApprovalMs"].is_number());
    let mut member = owner.clone();
    member.role = Role::Member;
    member.principal.user_id = "another-person".into();
    let private = create_issue(
        db,
        &owner,
        CreateIssueInput {
            title: "Hidden task".into(),
            visibility: Some("RESTRICTED".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    sqlx::query(link)
        .bind(release_id)
        .bind(&private.id)
        .execute(db.writer())
        .await
        .unwrap();
    let partial = overview(db, &member).await.unwrap();
    assert_eq!(partial["issues"]["releases"][0]["total"], 1);
    assert_eq!(partial["issues"]["releases"][0]["verified"], 0);
    assert_eq!(partial["issues"]["releases"][0]["partial"], true);
    assert!(!partial.to_string().contains("Hidden task"));
    verk_services::issues::add_comment(db, &owner, &task.id, "New requirements", None, false)
        .await
        .unwrap();
    let discussion = overview(db, &owner).await.unwrap();
    assert_eq!(discussion["issues"]["releases"][0]["verified"], 1);
    sqlx::query(r#"UPDATE "Comment" SET "isDecision"=1 WHERE "issueId"=$1"#)
        .bind(&task.id)
        .execute(db.writer())
        .await
        .unwrap();
    let stale = overview(db, &owner).await.unwrap();
    assert_eq!(stale["issues"]["releases"][0]["verified"], 0);
    assert_eq!(
        stale["issues"]["releases"][0]["holds"][0]["reason"],
        "Refresh stale evidence"
    );
}
