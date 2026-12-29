use verk_domain::{DomainError, Role, new_id, now_ms};
use verk_services::AppServices;
use verk_services::agents::{
    claim_issue, create_context_snapshot, create_service_account, get_context_snapshot,
    heartbeat_claim, list_service_accounts, release_claim, revoke_service_account,
    submit_claim_result, update_service_account,
};
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::governance::{create_proposal, list_proposals, review_proposal};
use verk_services::issues::{
    CreateIssueInput, UpdateIssueInput, create_issue, get_issue, update_issue,
};
use verk_services::teams::{CreateTeamInput, create_team};

async fn setup() -> (AppServices, verk_domain::TeamActor, verk_domain::TeamActor) {
    let services = AppServices::initialize_test().await.unwrap();
    let owner_auth = register_user(
        &services.db,
        "Claim Owner",
        "claim-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let other_auth = register_user(
        &services.db,
        "Other Agent",
        "other-agent@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let owner_principal = authenticate_session(&services.db, &owner_auth.session_token)
        .await
        .unwrap();
    let other_principal = authenticate_session(&services.db, &other_auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &owner_principal,
        CreateTeamInput {
            name: "Claims".into(),
            slug: None,
            key: Some("CLM".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();

    let now = now_ms();
    sqlx::query(
        r#"INSERT INTO "Membership" ("id", "userId", "teamId", "role", "guestProjectIds", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'MEMBER', '[]', $4, $5)"#,
    )
    .bind(new_id())
    .bind(&other_principal.user_id)
    .bind(&team.id)
    .bind(now)
    .bind(now)
    .execute(services.db.writer())
    .await
    .unwrap();

    let owner = resolve_team_actor(&services.db, owner_principal, &team.id, Role::Member, None)
        .await
        .unwrap();
    let other = resolve_team_actor(&services.db, other_principal, &team.id, Role::Member, None)
        .await
        .unwrap();
    (services, owner, other)
}

async fn workflow_type(services: &AppServices, workflow_status_id: Option<&str>) -> String {
    sqlx::query_scalar(r#"SELECT "type" FROM "WorkflowStatus" WHERE "id" = $1"#)
        .bind(workflow_status_id.unwrap())
        .fetch_one(services.db.reader())
        .await
        .unwrap()
}

#[tokio::test]
async fn only_the_active_claim_owner_can_submit_or_release() {
    let (services, owner, other) = setup().await;
    let issue = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Protect claim result".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    claim_issue(&services.db, &owner, &issue.id, None, None)
        .await
        .unwrap();

    assert!(matches!(
        submit_claim_result(
            &services.db,
            &other,
            &issue.id,
            Some("https://example.invalid/hijack"),
            "not the owner",
            true,
            false,
        )
        .await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        release_claim(&services.db, &other, &issue.id, false).await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        submit_claim_result(
            &services.db,
            &other,
            &issue.id,
            None,
            "unauthorized force",
            true,
            true,
        )
        .await,
        Err(DomainError::Forbidden(_))
    ));

    let unchanged = get_issue(&services.db, &owner, &issue.id).await.unwrap();
    assert_eq!(unchanged.status, "IN_PROGRESS");
    assert_eq!(
        workflow_type(&services, unchanged.workflow_status_id.as_deref()).await,
        "started"
    );
    let claim: (String, String, String) = sqlx::query_as(
        r#"SELECT "agentUserId", "state", "resultUrl" FROM "AgentClaim" WHERE "issueId" = $1"#,
    )
    .bind(&issue.id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(
        claim,
        (owner.principal.user_id.clone(), "active".into(), "".into())
    );

    submit_claim_result(
        &services.db,
        &owner,
        &issue.id,
        Some("https://example.invalid/result"),
        "finished",
        true,
        false,
    )
    .await
    .unwrap();
    let completed = get_issue(&services.db, &owner, &issue.id).await.unwrap();
    assert_eq!(completed.status, "DONE");
    assert_eq!(
        workflow_type(&services, completed.workflow_status_id.as_deref()).await,
        "completed"
    );
}

#[tokio::test]
async fn missing_or_non_owned_claims_never_change_issue_status() {
    let (services, owner, other) = setup().await;
    let unclaimed = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "No claim".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert!(
        release_claim(&services.db, &owner, &unclaimed.id, false)
            .await
            .is_err()
    );
    assert!(
        submit_claim_result(
            &services.db,
            &owner,
            &unclaimed.id,
            None,
            "no claim",
            true,
            false,
        )
        .await
        .is_err()
    );
    let still_todo = get_issue(&services.db, &owner, &unclaimed.id)
        .await
        .unwrap();
    assert_eq!(still_todo.status, "TODO");
    assert_eq!(still_todo.revision, unclaimed.revision);

    let claimed = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Release safely".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    claim_issue(&services.db, &owner, &claimed.id, None, None)
        .await
        .unwrap();
    assert!(
        release_claim(&services.db, &other, &claimed.id, false)
            .await
            .is_err()
    );
    assert_eq!(
        get_issue(&services.db, &owner, &claimed.id)
            .await
            .unwrap()
            .status,
        "IN_PROGRESS"
    );

    release_claim(&services.db, &owner, &claimed.id, false)
        .await
        .unwrap();
    let released = get_issue(&services.db, &owner, &claimed.id).await.unwrap();
    assert_eq!(released.status, "TODO");
    assert_eq!(
        workflow_type(&services, released.workflow_status_id.as_deref()).await,
        "unstarted"
    );

    let force_released = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Admin force release".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    claim_issue(&services.db, &other, &force_released.id, None, None)
        .await
        .unwrap();
    release_claim(&services.db, &owner, &force_released.id, true)
        .await
        .unwrap();
    assert_eq!(
        get_issue(&services.db, &owner, &force_released.id)
            .await
            .unwrap()
            .status,
        "TODO"
    );

    let expired = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Expired claim".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    claim_issue(&services.db, &owner, &expired.id, None, None)
        .await
        .unwrap();
    sqlx::query(r#"UPDATE "AgentClaim" SET "leaseExpiresAt" = $1 WHERE "issueId" = $2"#)
        .bind(now_ms() - 1)
        .bind(&expired.id)
        .execute(services.db.writer())
        .await
        .unwrap();
    assert!(matches!(
        release_claim(&services.db, &owner, &expired.id, false).await,
        Err(DomainError::NotFound(_))
    ));
    assert_eq!(
        get_issue(&services.db, &owner, &expired.id)
            .await
            .unwrap()
            .status,
        "IN_PROGRESS"
    );
}

#[tokio::test]
async fn heartbeat_and_incomplete_result_keep_claim_and_workflow_consistent() {
    let (services, owner, _) = setup().await;
    let issue = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Repair heartbeat state".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    claim_issue(&services.db, &owner, &issue.id, None, None)
        .await
        .unwrap();

    sqlx::query(
        r#"UPDATE "Issue" SET "status" = 'TODO', "workflowStatusId" = NULL WHERE "id" = $1"#,
    )
    .bind(&issue.id)
    .execute(services.db.writer())
    .await
    .unwrap();
    heartbeat_claim(&services.db, &owner, &issue.id, Some(10), Some("alive"))
        .await
        .unwrap();
    let repaired = get_issue(&services.db, &owner, &issue.id).await.unwrap();
    assert_eq!(repaired.status, "IN_PROGRESS");
    assert_eq!(
        workflow_type(&services, repaired.workflow_status_id.as_deref()).await,
        "started"
    );

    submit_claim_result(
        &services.db,
        &owner,
        &issue.id,
        None,
        "needs another pass",
        false,
        false,
    )
    .await
    .unwrap();
    let released = get_issue(&services.db, &owner, &issue.id).await.unwrap();
    assert_eq!(released.status, "TODO");
    let state: String =
        sqlx::query_scalar(r#"SELECT "state" FROM "AgentClaim" WHERE "issueId" = $1"#)
            .bind(&issue.id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(state, "released");
}

#[tokio::test]
async fn context_snapshot_enforces_target_budget_and_retrieves_manifest_items() {
    let (services, owner, member) = setup().await;
    let issue = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Bounded context".into(),
            description: Some("long context ".repeat(500)),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    let snapshot = create_context_snapshot(&services.db, &owner, "issue", &issue.id, 256)
        .await
        .unwrap();
    assert!(snapshot["tokenEstimate"].as_i64().unwrap() <= 256);
    assert_eq!(snapshot["manifest"]["items"][0]["sourceId"], issue.id);
    assert_eq!(
        snapshot["manifest"]["items"][0]["revision"],
        issue.revision.to_string()
    );
    assert!(
        snapshot["manifest"]["items"][0]["contentHash"]
            .as_str()
            .is_some_and(|value| !value.is_empty())
    );

    let retrieved = get_context_snapshot(&services.db, &owner, snapshot["id"].as_str().unwrap())
        .await
        .unwrap();
    assert_eq!(retrieved["contentHash"], snapshot["contentHash"]);
    assert_eq!(retrieved["items"][0]["sourceId"], issue.id);
    assert_eq!(retrieved["items"][0]["elided"], true);
    let snapshot_id = snapshot["id"].as_str().unwrap();
    get_context_snapshot(&services.db, &member, snapshot_id)
        .await
        .unwrap();
    create_proposal(
        &services.db,
        &owner,
        "issue.update",
        serde_json::json!({
            "issueId":issue.identifier,"changes":{"title":"Private proposal"}
        }),
        None,
        Some(issue.revision),
    )
    .await
    .unwrap();
    assert_eq!(
        list_proposals(&services.db, &member, None)
            .await
            .unwrap()
            .len(),
        1
    );
    update_issue(
        &services.db,
        &owner,
        &issue.id,
        UpdateIssueInput {
            visibility: Some("RESTRICTED".into()),
            revision: Some(issue.revision),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert!(matches!(
        get_context_snapshot(&services.db, &member, snapshot_id).await,
        Err(DomainError::NotFound(_))
    ));
    assert!(
        list_proposals(&services.db, &member, None)
            .await
            .unwrap()
            .is_empty()
    );
    get_context_snapshot(&services.db, &owner, snapshot_id)
        .await
        .unwrap();

    assert!(
        create_context_snapshot(&services.db, &owner, "team", "another-team", 256)
            .await
            .is_err()
    );
    assert!(
        create_context_snapshot(&services.db, &owner, "unknown", &issue.id, 256)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn service_accounts_can_be_listed_updated_and_revoked_without_token_disclosure() {
    let (services, owner, _) = setup().await;
    let created = create_service_account(
        &services.db,
        &owner,
        "Build Agent",
        Role::Member,
        vec!["issues:read".into()],
    )
    .await
    .unwrap();
    let id = created["id"].as_str().unwrap();
    assert!(created["token"].as_str().unwrap().starts_with("verk_sa_"));

    let listed = list_service_accounts(&services.db, &owner).await.unwrap();
    assert_eq!(listed.len(), 1);
    assert!(listed[0].get("token").is_none());
    let updated = update_service_account(
        &services.db,
        &owner,
        id,
        Some("Release Agent"),
        Some(Role::Admin),
        Some(vec!["issues:write".into()]),
    )
    .await
    .unwrap();
    assert_eq!(updated["name"], "Release Agent");
    assert_eq!(updated["role"], "ADMIN");
    assert_eq!(updated["scopes"][0], "issues:write");

    revoke_service_account(&services.db, &owner, id)
        .await
        .unwrap();
    let listed = list_service_accounts(&services.db, &owner).await.unwrap();
    assert!(listed[0]["revokedAt"].is_string());
}

#[tokio::test]
async fn issue_update_proposals_apply_or_fail_against_their_base_revision() {
    let (services, owner, member) = setup().await;
    let issue = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Proposal target".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let applied = create_proposal(
        &services.db,
        &member,
        "issue.update",
        serde_json::json!({
            "issueId": issue.id.clone(),
            "changes": { "title": "Applied by proposal" }
        }),
        Some("canonical update"),
        Some(issue.revision),
    )
    .await
    .unwrap();
    let pending = list_proposals(&services.db, &owner, Some("pending"))
        .await
        .unwrap();
    assert_eq!(pending[0]["issue"]["identifier"], issue.identifier);
    assert_eq!(pending[0]["issue"]["revision"], issue.revision);
    assert!(matches!(
        review_proposal(&services.db, &owner, applied["id"].as_str().unwrap(), "").await,
        Err(verk_domain::DomainError::Validation(_))
    ));
    let review = review_proposal(
        &services.db,
        &owner,
        applied["id"].as_str().unwrap(),
        "APPROVED",
    )
    .await
    .unwrap();
    assert_eq!(review["status"], "APPLIED");
    let current = get_issue(&services.db, &owner, &issue.id).await.unwrap();
    assert_eq!(current.title, "Applied by proposal");

    let stale = create_proposal(
        &services.db,
        &member,
        "issue.update",
        serde_json::json!({
            "issueId": issue.id.clone(),
            "changes": { "title": "Must not apply" }
        }),
        None,
        Some(current.revision),
    )
    .await
    .unwrap();
    update_issue(
        &services.db,
        &owner,
        &issue.id,
        UpdateIssueInput {
            title: Some("Concurrent edit".into()),
            revision: Some(current.revision),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert!(matches!(
        review_proposal(
            &services.db,
            &owner,
            stale["id"].as_str().unwrap(),
            "APPROVED",
        )
        .await,
        Err(DomainError::Conflict { .. })
    ));
    assert_eq!(
        get_issue(&services.db, &owner, &issue.id)
            .await
            .unwrap()
            .title,
        "Concurrent edit"
    );
}

#[tokio::test]
async fn claim_scope_is_enforced_by_the_service() {
    let (services, owner, _) = setup().await;
    let issue = create_issue(
        &services.db,
        &owner,
        CreateIssueInput {
            title: "Scoped claim".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let mut read_only = owner.clone();
    read_only.principal.scopes = vec!["issues:read".into()];
    assert!(matches!(
        claim_issue(&services.db, &read_only, &issue.id, None, None).await,
        Err(DomainError::Forbidden(_))
    ));
}
