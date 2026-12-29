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
    assert_eq!(theirs["issues"]["ready"][0]["id"], visible.id);
    assert!(!theirs.to_string().contains("Private"));
    let mut guest = member.clone();
    guest.role = Role::Guest;
    guest.guest_project_ids = vec!["different-project".into()];
    let restricted = overview(db, &guest).await.unwrap();
    assert_eq!(restricted["issues"]["open"], 0);
    assert!(restricted["claims"].as_array().unwrap().is_empty());

    sqlx::query(r#"UPDATE "AgentClaim" SET "leaseExpiresAt"=0 WHERE "issueId"=$1"#)
        .bind(&private.id)
        .execute(db.writer())
        .await
        .unwrap();
    let refreshed = overview(db, &owner).await.unwrap();
    assert_eq!(refreshed["issues"]["ready"][0]["id"], private.id);
    assert_eq!(refreshed["issues"]["ready"][0]["claimExpired"], true);
    assert!(refreshed["claims"].as_array().unwrap().is_empty());
}
