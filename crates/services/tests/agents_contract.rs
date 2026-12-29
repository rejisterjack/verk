use verk_domain::{DomainError, Role, new_id, now_ms};
use verk_services::AppServices;
use verk_services::agents::{
    AcceptancePolicy, ClaimOptions, ClaimProof, Submission, acceptance_policy, claim_checked,
    claim_issue, context_state, create_context_snapshot, create_service_account,
    get_context_snapshot, heartbeat_claim, list_claims, list_results, list_service_accounts,
    release_claim, review_checked, review_result, revoke_service_account, save_acceptance_policy,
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

async fn task(services: &AppServices, actor: &verk_domain::TeamActor) -> String {
    create_issue(
        &services.db,
        actor,
        CreateIssueInput {
            title: "Protect claim result".into(),
            status: Some("TODO".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap()
    .id
}

fn submission(token: &str) -> Submission {
    Submission {
        claim_token: token.to_owned(),
        summary: "Implemented retry policy".into(),
        result_url: Some("https://example.invalid/pull/34".into()),
        branch: "feat/webhooks".into(),
        commit: "a".repeat(40),
        tests: "3 passed (agent report)".into(),
        risks: "Backoff under load".into(),
        test_status: "passed".into(),
        typecheck_status: "passed".into(),
        ..Default::default()
    }
}

#[tokio::test]
async fn simultaneous_same_user_clients_cannot_replace_claim_or_cross_submit() {
    let (services, owner, other) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let mut a = owner.clone();
    a.principal.via = verk_domain::AuthVia::ApiKey;
    a.principal.api_key_id = Some(new_id());
    let mut b = a.clone();
    b.principal.api_key_id = Some(new_id());
    let (first, second) = tokio::join!(
        claim_issue(db, &a, &id, None, None, Some("Agent A")),
        claim_issue(db, &b, &id, None, None, Some("Agent B")),
    );
    let (claim, winner, loser) = match (first, second) {
        (Ok(claim), Err(DomainError::Conflict { .. })) => (claim, &a, &b),
        (Err(DomainError::Conflict { .. }), Ok(claim)) => (claim, &b, &a),
        _ => panic!("Exactly one execution must win"),
    };
    let token = claim["claimToken"].as_str().unwrap();
    let claim_id = claim["claimId"].as_str().unwrap();
    let claims = list_claims(db, &owner).await.unwrap();
    assert_eq!(claims.len(), 1);
    assert!(!claims[0].to_string().contains(token));
    assert_eq!(claims[0]["claimId"], claim_id);
    assert_eq!(claims[0]["agentName"], claim["agentName"]);
    assert!(
        claim_issue(db, winner, &id, None, None, None)
            .await
            .is_err()
    );
    for intruder in [loser, &other, &owner] {
        assert!(matches!(
            submit_claim_result(db, intruder, &id, submission(token)).await,
            Err(DomainError::NotFound(_))
        ));
        assert!(
            release_claim(db, intruder, &id, ClaimProof::Token(token))
                .await
                .is_err()
        );
        assert!(
            heartbeat_claim(db, intruder, &id, None, None, token)
                .await
                .is_err()
        );
    }
    assert!(
        release_claim(db, winner, &id, ClaimProof::ForceRelease(claim_id))
            .await
            .is_err()
    );
    assert!(
        submit_claim_result(db, winner, &id, submission(claim_id))
            .await
            .is_err()
    );
    assert_eq!(
        get_issue(db, &owner, &id).await.unwrap().status,
        "IN_PROGRESS"
    );
    let mut invalid = submission(token);
    invalid.result_url = Some("javascript:alert(1)".into());
    assert!(submit_claim_result(db, winner, &id, invalid).await.is_err());
    let result = submit_claim_result(db, winner, &id, submission(token))
        .await
        .unwrap();
    assert_eq!(result["status"], "pending");
    assert!(list_claims(db, &owner).await.unwrap().is_empty());
    assert!(claim_issue(db, loser, &id, None, None, None).await.is_err());
    assert!(
        review_result(db, winner, claim_id, "accept", "")
            .await
            .is_err()
    );
    assert!(
        review_result(db, &other, claim_id, "accept", "")
            .await
            .is_err()
    );
    let bypass = UpdateIssueInput {
        status: Some("DONE".into()),
        ..Default::default()
    };
    assert!(matches!(
        update_issue(db, winner, &id, bypass, false).await,
        Err(DomainError::Conflict { .. })
    ));
    let history = list_results(db, &owner, None).await.unwrap();
    assert_eq!(history[0]["status"], "pending");
    assert_eq!(history[0]["tests"], "3 passed (agent report)");
    assert_eq!(history[0]["canReview"], true);
    assert_eq!(history[0]["stale"], false);
    assert_eq!(history[0]["commitVerified"], false);
    assert!(
        history[0]["gateFailures"]
            .to_string()
            .contains("exact branch and commit")
    );
    assert!(
        review_result(db, &owner, claim_id, "accept", "Reviewed")
            .await
            .is_err()
    );
    review_checked(
        db,
        &owner,
        claim_id,
        "accept",
        "Reviewed",
        "Checked the local commit and branch manually",
    )
    .await
    .unwrap();
    assert!(
        review_result(db, &owner, claim_id, "request_changes", "Duplicate")
            .await
            .is_err()
    );
    let done = get_issue(db, &owner, &id).await.unwrap();
    assert_eq!(done.status, "DONE");
    assert_eq!(
        workflow_type(&services, done.workflow_status_id.as_deref()).await,
        "completed"
    );
    assert_eq!(
        list_results(db, &owner, Some(&id)).await.unwrap()[0]["status"],
        "accepted"
    );
    assert!(
        claim_issue(db, &owner, &id, None, None, None)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn missing_expired_or_replaced_claims_never_change_issue_status() {
    let (services, owner, other) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    assert!(
        release_claim(db, &owner, &id, ClaimProof::Token(""))
            .await
            .is_err()
    );
    assert!(
        submit_claim_result(db, &owner, &id, submission(""))
            .await
            .is_err()
    );
    let todo = get_issue(db, &owner, &id).await.unwrap();
    assert_eq!(todo.status, "TODO");
    assert_eq!(todo.revision, 0);
    let old = claim_issue(db, &other, &id, None, None, None)
        .await
        .unwrap();
    let token = old["claimToken"].as_str().unwrap();
    sqlx::query(r#"UPDATE "AgentClaim" SET "leaseExpiresAt"=$1 WHERE "issueId"=$2"#)
        .bind(now_ms() - 1000)
        .bind(&id)
        .execute(db.writer())
        .await
        .unwrap();
    assert!(
        release_claim(db, &other, &id, ClaimProof::Token(token))
            .await
            .is_err()
    );
    assert!(
        heartbeat_claim(db, &other, &id, None, None, token)
            .await
            .is_err()
    );
    assert!(
        submit_claim_result(db, &other, &id, submission(token))
            .await
            .is_err()
    );
    assert_eq!(
        get_issue(db, &owner, &id).await.unwrap().status,
        "IN_PROGRESS"
    );
    let new = claim_issue(db, &other, &id, None, None, None)
        .await
        .unwrap();
    assert!(
        release_claim(
            db,
            &owner,
            &id,
            ClaimProof::ForceRelease(old["claimId"].as_str().unwrap())
        )
        .await
        .is_err()
    );
    assert!(
        release_claim(db, &other, &id, ClaimProof::Token(token))
            .await
            .is_err()
    );
    assert!(
        submit_claim_result(db, &other, &id, submission(token))
            .await
            .is_err()
    );
    release_claim(
        db,
        &owner,
        &id,
        ClaimProof::ForceRelease(new["claimId"].as_str().unwrap()),
    )
    .await
    .unwrap();
    let released = get_issue(db, &owner, &id).await.unwrap();
    assert_eq!(released.status, "TODO");
    assert_eq!(
        workflow_type(&services, released.workflow_status_id.as_deref()).await,
        "unstarted"
    );
    let lease = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    release_claim(
        db,
        &owner,
        &id,
        ClaimProof::Token(lease["claimToken"].as_str().unwrap()),
    )
    .await
    .unwrap();
    assert_eq!(get_issue(db, &owner, &id).await.unwrap().status, "TODO");
}

#[tokio::test]
async fn stale_results_require_changes_and_evidence_survives_reassignment() {
    let (services, owner, other) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    sqlx::query(r#"UPDATE "Issue" SET "status"='TODO',"workflowStatusId"=NULL WHERE id=$1"#)
        .bind(&id)
        .execute(db.writer())
        .await
        .unwrap();
    // Never overwrite a concurrent edit by silently "repairing" status.
    assert!(matches!(
        heartbeat_claim(db, &owner, &id, None, None, token).await,
        Err(DomainError::Conflict { .. })
    ));
    assert_eq!(get_issue(db, &owner, &id).await.unwrap().status, "TODO");
    release_claim(db, &owner, &id, ClaimProof::Token(token))
        .await
        .unwrap();
    let fresh = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = fresh["claimToken"].as_str().unwrap();
    for _ in 0..2 {
        heartbeat_claim(
            db,
            &owner,
            &id,
            Some(10),
            Some(&format!("alive {token}")),
            token,
        )
        .await
        .unwrap();
    }
    let activity = verk_services::issues::list_issue_activity(db, &owner, &id)
        .await
        .unwrap();
    let progress: Vec<_> = activity
        .iter()
        .filter(|event| event["field"] == "agentProgress")
        .collect();
    assert_eq!(progress.len(), 1);
    assert_eq!(progress[0]["toValue"], "Agent · alive [REDACTED]");
    let issue = get_issue(db, &owner, &id).await.unwrap();
    assert_eq!(issue.status, "IN_PROGRESS");
    assert_eq!(
        workflow_type(&services, issue.workflow_status_id.as_deref()).await,
        "started"
    );
    let result = submit_claim_result(db, &owner, &id, submission(token))
        .await
        .unwrap();
    let rid = result["resultId"].as_str().unwrap();
    update_issue(
        db,
        &owner,
        &id,
        UpdateIssueInput {
            title: Some("New constraints".into()),
            revision: Some(issue.revision),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        list_results(db, &owner, None).await.unwrap()[0]["stale"],
        true
    );
    assert!(matches!(
        review_result(db, &owner, rid, "accept", "").await,
        Err(DomainError::Conflict { .. })
    ));
    assert!(
        review_result(db, &owner, rid, "request_changes", " ")
            .await
            .is_err()
    );
    review_result(db, &owner, rid, "request_changes", "Never retry 4xx")
        .await
        .unwrap();
    assert_eq!(get_issue(db, &owner, &id).await.unwrap().status, "TODO");
    let claim = claim_issue(db, &other, &id, None, None, None)
        .await
        .unwrap();
    submit_claim_result(
        db,
        &other,
        &id,
        submission(claim["claimToken"].as_str().unwrap()),
    )
    .await
    .unwrap();
    let rows = list_results(db, &owner, Some(&id)).await.unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0]["status"], "pending");
    assert_eq!(rows[1]["status"], "changes_requested");
    assert_eq!(rows[1]["reviewNote"], "Never retry 4xx");
    assert_eq!(rows[1]["resultUrl"], "https://example.invalid/pull/34");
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
        claim_issue(&services.db, &read_only, &issue.id, None, None, None).await,
        Err(DomainError::Forbidden(_))
    ));
}

#[tokio::test]
async fn new_requirements_pin_and_outdated_preview_cannot_silently_advance_a_run() {
    let (services, owner, _) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let initial = context_state(db, &owner, &id).await.unwrap();
    let expected = ClaimOptions {
        expected_revision: initial["revision"].as_i64(),
        expected_context_hash: initial["contextHash"].as_str(),
        ..Default::default()
    };
    let claim = claim_checked(db, &owner, &id, expected, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    let comment =
        verk_services::issues::add_comment(db, &owner, &id, "Only retry timeouts.", None, false)
            .await
            .unwrap();
    // Discussion and progress notes do not supersede an approved brief.
    assert_eq!(
        list_claims(db, &owner).await.unwrap()[0]["contextChanged"],
        false
    );
    heartbeat_claim(db, &owner, &id, None, None, token)
        .await
        .unwrap();
    let after = context_state(db, &owner, &id).await.unwrap();
    assert_eq!(initial["contextHash"], after["contextHash"]);
    sqlx::query(
        r#"UPDATE "Issue" SET description='Revised scope',revision=revision+1 WHERE id=$1"#,
    )
    .bind(&id)
    .execute(db.writer())
    .await
    .unwrap();
    assert!(matches!(
        heartbeat_claim(db, &owner, &id, None, None, token).await,
        Err(DomainError::Conflict { .. })
    ));
    assert!(matches!(
        submit_claim_result(db, &owner, &id, submission(token)).await,
        Err(DomainError::Conflict { .. })
    ));
    release_claim(db, &owner, &id, ClaimProof::Token(token))
        .await
        .unwrap();
    let current = context_state(db, &owner, &id).await.unwrap();
    for expected in [
        ClaimOptions {
            expected_revision: initial["revision"].as_i64(),
            expected_context_hash: current["contextHash"].as_str(),
            ..Default::default()
        },
        ClaimOptions {
            expected_revision: current["revision"].as_i64(),
            expected_context_hash: initial["contextHash"].as_str(),
            ..Default::default()
        },
    ] {
        assert!(matches!(
            claim_checked(db, &owner, &id, expected, None).await,
            Err(DomainError::Conflict { .. })
        ));
    }
    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    verk_services::issues_extra::set_comment_decision(
        db,
        &owner,
        comment["id"].as_str().unwrap(),
        true,
        verk_domain::parse_iso_to_ms(comment["updatedAt"].as_str().unwrap()).unwrap(),
    )
    .await
    .unwrap();
    assert!(matches!(
        submit_claim_result(db, &owner, &id, submission(token)).await,
        Err(DomainError::Conflict { .. })
    ));
    release_claim(db, &owner, &id, ClaimProof::Token(token))
        .await
        .unwrap();
    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    let result = submit_claim_result(db, &owner, &id, submission(token))
        .await
        .unwrap();
    let clarification = verk_services::issues::add_comment(
        db,
        &owner,
        &id,
        "Update acceptance criteria.",
        None,
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        list_results(db, &owner, None).await.unwrap()[0]["stale"],
        false
    );
    verk_services::issues_extra::set_comment_decision(
        db,
        &owner,
        clarification["id"].as_str().unwrap(),
        true,
        verk_domain::parse_iso_to_ms(clarification["updatedAt"].as_str().unwrap()).unwrap(),
    )
    .await
    .unwrap();
    let rows = list_results(db, &owner, None).await.unwrap();
    assert_eq!(rows[0]["stale"], true);
    assert!(
        rows[0]["contextChangeReason"]
            .as_str()
            .unwrap()
            .contains("pinned")
    );
    assert!(matches!(
        review_checked(
            db,
            &owner,
            result["resultId"].as_str().unwrap(),
            "accept",
            "",
            "Allow incomplete CI"
        )
        .await,
        Err(DomainError::Conflict { .. })
    ));
}

#[tokio::test]
async fn blockers_and_failed_checks_require_explicit_audited_exceptions() {
    let (services, owner, member) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let blocker = task(&services, &owner).await;
    verk_services::issues::add_relation(db, &owner, &id, &blocker, "BLOCKED_BY")
        .await
        .unwrap();
    assert!(matches!(
        claim_issue(db, &owner, &id, None, None, None).await,
        Err(DomainError::Conflict { .. })
    ));
    let guard = context_state(db, &owner, &id).await.unwrap();
    let opts = || ClaimOptions {
        expected_revision: guard["revision"].as_i64(),
        expected_context_hash: guard["contextHash"].as_str(),
        override_reason: Some("Implement against a disposable stub"),
        ..Default::default()
    };
    let mut api = owner.clone();
    api.principal.via = verk_domain::AuthVia::ApiKey;
    assert!(matches!(
        claim_checked(db, &api, &id, opts(), None).await,
        Err(DomainError::Forbidden(_))
    ));
    assert!(claim_checked(db, &member, &id, opts(), None).await.is_err());
    let claim = claim_checked(db, &owner, &id, opts(), None).await.unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    let mut input = submission(token);
    input.input_tokens = Some(-1);
    assert!(submit_claim_result(db, &owner, &id, input).await.is_err());
    let mut input = submission(token);
    input.test_status = "failed".into();
    input.typecheck_status = "skipped".into();
    input.input_tokens = Some(100);
    input.output_tokens = Some(30);
    input.cost_micros = Some(42000);
    let result = submit_claim_result(db, &owner, &id, input).await.unwrap();
    let rid = result["resultId"].as_str().unwrap();
    let row = &list_results(db, &owner, None).await.unwrap()[0];
    assert_eq!(row["gateFailures"].as_array().unwrap().len(), 4);
    assert_eq!(row["costMicros"], 42000);
    assert_eq!(row["canOverride"], true);
    assert!(review_result(db, &owner, rid, "accept", "").await.is_err());
    assert!(
        review_checked(db, &api, rid, "accept", "", "External verification")
            .await
            .is_err()
    );
    review_checked(
        db,
        &owner,
        rid,
        "accept",
        "",
        "Manually verified stub integration",
    )
    .await
    .unwrap();
    let row = &list_results(db, &owner, None).await.unwrap()[0];
    assert_eq!(row["overrideReason"], "Manually verified stub integration");
    assert_eq!(
        row["gateSnapshot"]["gateFailures"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    let count:i64=sqlx::query_scalar(r#"SELECT count(*) FROM "AuditLog" WHERE action IN ('agent.blocker.override','agent.acceptance.override')"#)
        .fetch_one(db.reader()).await.unwrap();
    assert_eq!(count, 2);
}

#[tokio::test]
async fn policy_is_versioned_and_only_fresh_confirmed_head_checks_count() {
    let (services, owner, member) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let defaults = acceptance_policy(db, &owner).await.unwrap();
    assert!(defaults.require_commit && defaults.require_tests && defaults.require_typecheck);
    let policy = || AcceptancePolicy {
        require_ci: true,
        reason: "Require CI for production".into(),
        ..Default::default()
    };
    assert!(save_acceptance_policy(db, &member, policy()).await.is_err());
    assert_eq!(
        save_acceptance_policy(db, &owner, policy())
            .await
            .unwrap()
            .revision,
        1
    );
    assert!(matches!(
        save_acceptance_policy(db, &owner, policy()).await,
        Err(DomainError::Conflict { .. })
    ));

    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let result = submit_claim_result(
        db,
        &owner,
        &id,
        submission(claim["claimToken"].as_str().unwrap()),
    )
    .await
    .unwrap();
    let rid = result["resultId"].as_str().unwrap();
    assert!(review_result(db, &owner, rid, "accept", "").await.is_err());
    let row = &list_results(db, &owner, None).await.unwrap()[0];
    assert_eq!(row["ciStatus"], "unverified");

    // A supported connector snapshot, populated solely inside this test schema.
    sqlx::query(r#"INSERT INTO "GitHubConnection"
        (id,"workspaceId","ownerUserId","githubUserId","githubLogin","appId","appSlug",state,"createdAt","updatedAt")
        VALUES ('conn',$1,$2,1,'tester','123','test','connected',1,1)"#)
        .bind(&owner.workspace_id).bind(&owner.principal.user_id).execute(db.writer()).await.unwrap();
    sqlx::query(r#"INSERT INTO "GitHubInstallation"
        (id,"connectionId","workspaceId","installationId","accountId","accountLogin","accountType","createdAt","updatedAt")
        VALUES ('install','conn',$1,1,1,'tester','User',1,1)"#)
        .bind(&owner.workspace_id).execute(db.writer()).await.unwrap();
    sqlx::query(r#"INSERT INTO "GitHubRepository"
        (id,"workspaceId","connectionId","installationId","githubRepoId","ownerId","ownerLogin",name,"fullName","htmlUrl","teamId","createdAt","updatedAt")
        VALUES ('repo',$1,'conn','install',1,1,'tester','app','tester/app','https://example.invalid',$2,1,1)"#)
        .bind(&owner.workspace_id).bind(&owner.team_id).execute(db.writer()).await.unwrap();
    sqlx::query(r#"INSERT INTO "GitHubPullRequest"
        (id,"workspaceId","repositoryId","teamId","githubPrId",number,title,"htmlUrl",state,"headRef","headSha","baseRef","baseSha",
        "authorLogin","providerUpdatedAt","lastSyncedAt","createdAt","updatedAt","checkSummaryState","checkTotalCount","checkPassingCount","checkHeadSha")
        VALUES ('pr',$1,'repo',$2,34,34,'Backoff','https://example.invalid/pull/34','open','feat/webhooks',repeat('a',40),'main',repeat('b',40),
        'tester',1,$3,1,1,'passing',1,1,repeat('a',40))"#)
        .bind(&owner.workspace_id).bind(&owner.team_id).bind(now_ms()).execute(db.writer()).await.unwrap();
    sqlx::query(r#"INSERT INTO "GitHubIssueReference"
        (id,"workspaceId","teamId","issueId","repositoryId","pullRequestId","providerObjectKey",provenance,status,"firstSeenAt","createdAt","updatedAt")
        VALUES ('ref',$1,$2,$3,'repo','pr','pr','manual','suggested',1,1,1)"#)
        .bind(&owner.workspace_id).bind(&owner.team_id).bind(&id).execute(db.writer()).await.unwrap();
    assert!(review_result(db, &owner, rid, "accept", "").await.is_err());
    sqlx::query(r#"UPDATE "GitHubIssueReference" SET status='confirmed'"#)
        .execute(db.writer())
        .await
        .unwrap();
    let row = &list_results(db, &owner, None).await.unwrap()[0];
    assert_eq!(row["ciProvider"], "github");
    assert_eq!(row["commitVerified"], true);
    assert_eq!(row["ciStatus"], "passed");
    for mutation in [
        r#"UPDATE "GitHubPullRequest" SET "checkHeadSha"=repeat('c',40)"#,
        r#"UPDATE "GitHubPullRequest" SET "checkHeadSha"="headSha","lastSyncedAt"=1"#,
        r#"UPDATE "GitHubPullRequest" SET "lastSyncedAt"=(extract(epoch FROM clock_timestamp())*1000)::bigint,"checkSummaryState"='failing'"#,
        r#"UPDATE "GitHubPullRequest" SET "checkSummaryState"='passing',"hiddenByRevocation"=1"#,
    ] {
        sqlx::query(mutation).execute(db.writer()).await.unwrap();
        assert!(matches!(
            review_result(db, &owner, rid, "accept", "").await,
            Err(DomainError::Conflict { .. })
        ));
    }
    sqlx::query(r#"UPDATE "GitHubPullRequest" SET "hiddenByRevocation"=0"#)
        .execute(db.writer())
        .await
        .unwrap();
    review_result(db, &owner, rid, "accept", "Matched against the connector")
        .await
        .unwrap();
    let row = &list_results(db, &owner, None).await.unwrap()[0];
    assert_eq!(row["gateSnapshot"]["ciStatus"], "passed");
}

#[tokio::test]
async fn optional_memory_only_invalidates_after_linking_or_marking_critical() {
    let (services, owner, _) = setup().await;
    let db = &services.db;
    let id = task(&services, &owner).await;
    let other = task(&services, &owner).await;
    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    sqlx::query(
        r#"INSERT INTO "Document" (id,"teamId",title,body,"updatedById","updatedAt")
        VALUES ('optional',$1,'Notes','<!-- verk:product-memory --> optional',$2,1)"#,
    )
    .bind(&owner.team_id)
    .bind(&owner.principal.user_id)
    .execute(db.writer())
    .await
    .unwrap();
    sqlx::query(r#"INSERT INTO "ProductDecision" (id,"teamId","issueId","authorId","sourceRevision",topic,component,statement,rationale,status,"createdAt")
        VALUES ('other',$1,$2,$3,0,'Networking','Retries','slow down','limit','accepted',1)"#)
        .bind(&owner.team_id).bind(other).bind(&owner.principal.user_id).execute(db.writer()).await.unwrap();
    heartbeat_claim(db, &owner, &id, None, None, token)
        .await
        .unwrap();
    sqlx::query(
        r#"INSERT INTO "DocumentLink" (id,"documentId",kind,"issueId","createdById")
        VALUES ('link','optional','ISSUE',$1,$2)"#,
    )
    .bind(&id)
    .bind(&owner.principal.user_id)
    .execute(db.writer())
    .await
    .unwrap();
    assert!(matches!(
        heartbeat_claim(db, &owner, &id, None, None, token).await,
        Err(DomainError::Conflict { .. })
    ));
    release_claim(db, &owner, &id, ClaimProof::Token(token))
        .await
        .unwrap();
    let claim = claim_issue(db, &owner, &id, None, None, None)
        .await
        .unwrap();
    let token = claim["claimToken"].as_str().unwrap();
    heartbeat_claim(db, &owner, &id, None, None, token)
        .await
        .unwrap();
    sqlx::query(r#"UPDATE "ProductDecision" SET critical=1 WHERE id='other'"#)
        .execute(db.writer())
        .await
        .unwrap();
    assert!(matches!(
        submit_claim_result(db, &owner, &id, submission(token)).await,
        Err(DomainError::Conflict { .. })
    ));
}

#[tokio::test]
async fn personal_policy_is_an_audited_choice_and_still_requires_test_evidence() {
    let (services, owner, _) = setup().await;
    let db = &services.db;
    let presets = AcceptancePolicy::presets();
    assert_eq!(presets["Professional"]["requireCommit"], true);
    assert_eq!(presets["Strict"]["requireCI"], true);
    assert_eq!(presets["Personal"]["requireCommit"], false);
    let mut settings = presets["Personal"].clone();
    settings["revision"] = serde_json::json!(0);
    settings["reason"] = serde_json::json!("");
    assert!(
        save_acceptance_policy(
            db,
            &owner,
            serde_json::from_value(settings.clone()).unwrap()
        )
        .await
        .is_err()
    );
    settings["reason"] = serde_json::json!("I verify offline commits locally.");
    save_acceptance_policy(db, &owner, serde_json::from_value(settings).unwrap())
        .await
        .unwrap();
    let audit_count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "AuditLog" WHERE action='agent.policy.updated'"#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(audit_count, 1);
    let id = task(&services, &owner).await;
    for report in ["", "No structured check report.", "cargo test passed"] {
        let claim = claim_issue(db, &owner, &id, None, None, None)
            .await
            .unwrap();
        let mut input = submission(claim["claimToken"].as_str().unwrap());
        input.tests = report.into();
        input.branch.clear();
        input.commit.clear();
        input.result_url = None;
        input.typecheck_status = "skipped".into();
        let result = submit_claim_result(db, &owner, &id, input).await.unwrap();
        let rid = result["resultId"].as_str().unwrap();
        let review = review_result(db, &owner, rid, "accept", "Reviewed manually").await;
        if report == "cargo test passed" {
            review.unwrap();
        } else {
            assert!(matches!(review, Err(DomainError::Conflict { .. })));
            review_result(
                db,
                &owner,
                rid,
                "request_changes",
                "Report test command and results",
            )
            .await
            .unwrap();
        }
    }
}
