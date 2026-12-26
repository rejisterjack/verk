use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use tower::ServiceExt;
use verk_domain::{DomainError, Role, now_ms};
use verk_server::build_router;
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::knowledge::{
    create_document, create_share_link, create_space, list_documents, list_share_links,
    list_spaces, resolve_workspace_knowledge_actor, revoke_share_link, update_document,
};
use verk_services::knowledge_extra::{
    decide_document_review, list_document_revisions, request_document_review,
    resolve_public_share_link,
};
use verk_services::phase4_areas1_4::accept_team_invite;
use verk_services::teams::{CreateTeamInput, create_team, invite_team_member};

#[tokio::test]
async fn knowledge_acl_review_concurrency_and_share_link_contract() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let owner_auth = register_user(
        &services.db,
        "Knowledge Owner",
        "knowledge-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let reviewer_auth = register_user(
        &services.db,
        "Knowledge Reviewer",
        "knowledge-reviewer@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let intruder_auth = register_user(
        &services.db,
        "Other Team",
        "other-team@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let owner = authenticate_session(&services.db, &owner_auth.session_token)
        .await
        .unwrap();
    let reviewer = authenticate_session(&services.db, &reviewer_auth.session_token)
        .await
        .unwrap();
    let intruder = authenticate_session(&services.db, &intruder_auth.session_token)
        .await
        .unwrap();

    let team = create_team(
        &services.db,
        &owner,
        CreateTeamInput {
            name: "Knowledge Team".into(),
            slug: None,
            key: Some("KNW".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let other_team = create_team(
        &services.db,
        &intruder,
        CreateTeamInput {
            name: "Other Team".into(),
            slug: None,
            key: Some("OTH".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let owner_actor = resolve_team_actor(&services.db, owner.clone(), &team.id, Role::Member, None)
        .await
        .unwrap();
    let invite = invite_team_member(
        &services.db,
        &owner_actor,
        "knowledge-reviewer@verk.local",
        Role::Member,
    )
    .await
    .unwrap();
    accept_team_invite(&services.db, &reviewer, invite["token"].as_str().unwrap())
        .await
        .unwrap();
    let reviewer_actor =
        resolve_team_actor(&services.db, reviewer.clone(), &team.id, Role::Member, None)
            .await
            .unwrap();
    let intruder_actor =
        resolve_team_actor(&services.db, intruder, &other_team.id, Role::Member, None)
            .await
            .unwrap();
    let workspace_actor =
        resolve_workspace_knowledge_actor(&services.db, owner, &team.workspace_id, None, None)
            .await
            .unwrap();
    let reviewer_workspace_actor =
        resolve_workspace_knowledge_actor(&services.db, reviewer, &team.workspace_id, None, None)
            .await
            .unwrap();

    let space = create_space(
        &services.db,
        &workspace_actor,
        "Restricted",
        None,
        Some("RESTRICTED"),
    )
    .await
    .unwrap();
    let space_id = space["id"].as_str().unwrap();
    assert!(
        list_spaces(&services.db, &reviewer_workspace_actor)
            .await
            .unwrap()
            .is_empty()
    );

    let archive = verk_services::knowledge::run_space_export_job(
        &services.db,
        &services.storage,
        "access-test",
        &serde_json::json!({"spaceId":space_id}),
    )
    .await
    .unwrap();
    let issue = verk_services::issues::create_issue(
        &services.db,
        &owner_actor,
        verk_services::issues::CreateIssueInput {
            title: "Private attachment".into(),
            visibility: Some("RESTRICTED".into()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let app = build_router(services.clone());
    let mut urls = vec![archive];
    for path in [
        "legacy.txt".to_owned(),
        format!("issues/{}/upload.txt", issue.id),
    ] {
        let url = services
            .storage
            .put(&format!("teams/{}/{path}", team.id), b"private")
            .await
            .unwrap();
        verk_services::issues::create_attachment_record(
            &services.db,
            &owner_actor,
            &issue.id,
            "upload.txt",
            &url,
            7,
            "text/plain",
            false,
        )
        .await
        .unwrap();
        urls.push(url);
    }
    for url in urls {
        for (token, expected) in [
            (&owner_auth.session_token, StatusCode::OK),
            (&reviewer_auth.session_token, StatusCode::NOT_FOUND),
        ] {
            let request = Request::builder()
                .uri(&url)
                .header(
                    header::COOKIE,
                    format!("{}={token}", verk_services::auth::SESSION_COOKIE_NAME),
                )
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(request).await.unwrap();
            assert_eq!(response.status(), expected, "{url}");
            if expected == StatusCode::OK {
                assert_eq!(
                    response.headers()[header::CACHE_CONTROL],
                    "private, no-store"
                );
            }
        }
    }

    let restricted_document = create_document(
        &services.db,
        &owner_actor,
        "Security contract",
        "first",
        None,
        Some(space_id),
    )
    .await
    .unwrap();
    let restricted_document_id = restricted_document["id"].as_str().unwrap().to_string();
    assert!(
        list_documents(&services.db, &reviewer_actor)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        list_document_revisions(&services.db, &intruder_actor, &restricted_document_id).await,
        Err(DomainError::NotFound(_))
    ));

    let document = create_document(
        &services.db,
        &owner_actor,
        "Review contract",
        "first",
        None,
        None,
    )
    .await
    .unwrap();
    let document_id = document["id"].as_str().unwrap().to_string();

    let updated = update_document(
        &services.db,
        &owner_actor,
        &document_id,
        None,
        Some("second"),
        Some(1),
        None,
    )
    .await
    .unwrap();
    assert_eq!(updated["revision"], 2);
    assert!(matches!(
        update_document(
            &services.db,
            &owner_actor,
            &document_id,
            None,
            Some("stale"),
            Some(1),
            None,
        )
        .await,
        Err(DomainError::Conflict { .. })
    ));

    let stale_review = request_document_review(
        &services.db,
        &owner_actor,
        &document_id,
        vec![reviewer_actor.principal.user_id.clone()],
        None,
    )
    .await
    .unwrap();
    let stale_review_id = stale_review["id"].as_str().unwrap();
    update_document(
        &services.db,
        &owner_actor,
        &document_id,
        None,
        Some("third"),
        Some(2),
        None,
    )
    .await
    .unwrap();
    assert!(matches!(
        decide_document_review(
            &services.db,
            &reviewer_actor,
            &document_id,
            stale_review_id,
            "APPROVED",
            None,
        )
        .await,
        Err(DomainError::Conflict { .. })
    ));

    let review = request_document_review(
        &services.db,
        &owner_actor,
        &document_id,
        vec![reviewer_actor.principal.user_id.clone()],
        None,
    )
    .await
    .unwrap();
    let review_id = review["id"].as_str().unwrap();
    assert!(matches!(
        decide_document_review(
            &services.db,
            &owner_actor,
            &document_id,
            review_id,
            "APPROVED",
            None,
        )
        .await,
        Err(DomainError::Forbidden(_))
    ));
    decide_document_review(
        &services.db,
        &reviewer_actor,
        &document_id,
        review_id,
        "APPROVED",
        None,
    )
    .await
    .unwrap();
    assert!(matches!(
        create_share_link(
            &services.db,
            &owner_actor,
            &document_id,
            "VIEW",
            Some(now_ms() + 366 * 86_400_000),
        )
        .await,
        Err(DomainError::Validation(_))
    ));
    let link = create_share_link(
        &services.db,
        &owner_actor,
        &document_id,
        "COMMENT",
        Some(now_ms() + 86_400_000),
    )
    .await
    .unwrap();
    let token = link["token"].as_str().unwrap();
    let link_id = link["id"].as_str().unwrap();
    assert_eq!(
        resolve_public_share_link(&services.db, token)
            .await
            .unwrap()["body"],
        "third"
    );
    assert_eq!(
        list_share_links(&services.db, &owner_actor, &document_id)
            .await
            .unwrap()
            .len(),
        1
    );
    update_document(
        &services.db,
        &owner_actor,
        &document_id,
        None,
        Some("unapproved fourth"),
        Some(3),
        None,
    )
    .await
    .unwrap();
    assert_eq!(
        resolve_public_share_link(&services.db, token)
            .await
            .unwrap()["body"],
        "third"
    );
    assert!(matches!(
        create_share_link(&services.db, &owner_actor, &document_id, "VIEW", None).await,
        Err(DomainError::Validation(_))
    ));

    let app = build_router(services.clone());
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/share/{token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|value| value.to_str().ok()),
        Some("private, no-store")
    );

    revoke_share_link(&services.db, &owner_actor, &document_id, link_id)
        .await
        .unwrap();
    assert!(matches!(
        resolve_public_share_link(&services.db, token).await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        resolve_public_share_link(&services.db, "not-a-real-token").await,
        Err(DomainError::NotFound(_))
    ));
}
