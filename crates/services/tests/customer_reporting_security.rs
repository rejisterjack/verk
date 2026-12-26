use verk_domain::{DomainError, Role, new_id, now_ms};
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::customers_inbox::{
    archive_customer, create_customer, create_customer_request, share_customer_request_progress,
};
use verk_services::issues::{CreateIssueInput, create_issue};
use verk_services::phase4_areas5_12::{create_customer_contact, list_customer_contacts};
use verk_services::planning::create_project;
use verk_services::reporting::{get_flow_report, get_team_analytics, snapshot_all_teams};
use verk_services::teams::{CreateTeamInput, create_team};

async fn two_team_actors(
    services: &AppServices,
) -> (verk_domain::TeamActor, verk_domain::TeamActor) {
    let auth = register_user(
        &services.db,
        "Security Owner",
        "security-owner@contracts.dev",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let first = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "First Team".into(),
            slug: None,
            key: Some("FST".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let second = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Second Team".into(),
            slug: None,
            key: Some("SND".into()),
            workspace_id: Some(first.workspace_id.clone()),
        },
    )
    .await
    .unwrap();

    let first_actor = resolve_team_actor(
        &services.db,
        principal.clone(),
        &first.id,
        Role::Owner,
        None,
    )
    .await
    .unwrap();
    let second_actor = resolve_team_actor(&services.db, principal, &second.id, Role::Owner, None)
        .await
        .unwrap();
    (first_actor, second_actor)
}

#[tokio::test]
async fn customer_resources_and_progress_links_reject_cross_team_ids() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let (first_actor, second_actor) = two_team_actors(&services).await;

    let first_customer = create_customer(
        &services.db,
        &first_actor,
        "First Customer",
        None,
        None,
        None,
    )
    .await
    .unwrap();
    let second_customer = create_customer(
        &services.db,
        &second_actor,
        "Second Customer",
        None,
        None,
        None,
    )
    .await
    .unwrap();
    let first_customer_id = first_customer["id"].as_str().unwrap();
    let second_customer_id = second_customer["id"].as_str().unwrap();

    create_customer_contact(
        &services.db,
        &second_actor,
        second_customer_id,
        "Second Contact",
        "contact@second.dev",
        None,
    )
    .await
    .unwrap();
    assert!(
        list_customer_contacts(&services.db, &first_actor, second_customer_id)
            .await
            .unwrap()
            .is_empty()
    );
    assert!(matches!(
        create_customer_contact(
            &services.db,
            &first_actor,
            second_customer_id,
            "Intruder",
            "intruder@first.dev",
            None,
        )
        .await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        create_customer_request(
            &services.db,
            &first_actor,
            second_customer_id,
            "Cross-team request",
            None,
            None,
        )
        .await,
        Err(DomainError::NotFound(_))
    ));

    let second_project = create_project(
        &services.db,
        &second_actor,
        "Second Project",
        None,
        None,
        None,
        None,
        false,
    )
    .await
    .unwrap();
    let second_issue = create_issue(
        &services.db,
        &second_actor,
        CreateIssueInput {
            title: "Second issue".into(),
            project_id: Some(second_project["id"].as_str().unwrap().to_string()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert!(matches!(
        create_customer_request(
            &services.db,
            &first_actor,
            first_customer_id,
            "Foreign issue",
            Some(&second_issue.id),
            None,
        )
        .await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        create_customer_request(
            &services.db,
            &first_actor,
            first_customer_id,
            "Foreign project",
            None,
            second_project["id"].as_str(),
        )
        .await,
        Err(DomainError::NotFound(_))
    ));

    let second_request = create_customer_request(
        &services.db,
        &second_actor,
        second_customer_id,
        "Share safely",
        None,
        None,
    )
    .await
    .unwrap();
    let second_request_id = second_request["id"].as_str().unwrap();
    share_customer_request_progress(&services.db, &second_actor, second_request_id, Some(7))
        .await
        .unwrap();
    assert!(matches!(
        share_customer_request_progress(&services.db, &first_actor, second_request_id, Some(7),)
            .await,
        Err(DomainError::NotFound(_))
    ));
    assert!(matches!(
        share_customer_request_progress(&services.db, &second_actor, second_request_id, Some(0),)
            .await,
        Err(DomainError::Validation(_))
    ));

    assert!(matches!(
        archive_customer(&services.db, &first_actor, second_customer_id).await,
        Err(DomainError::NotFound(_))
    ));
    let persisted: (Option<String>, Option<i64>) = sqlx::query_as(
        r#"
        SELECT cr."shareDigest", c."archivedAt"
        FROM "CustomerRequest" cr
        JOIN "Customer" c ON c."id" = cr."customerId"
        WHERE cr."id" = ?
        "#,
    )
    .bind(second_request_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert!(
        persisted.0.is_some(),
        "foreign archive must not revoke the link"
    );
    assert!(
        persisted.1.is_none(),
        "foreign archive must not alter customer"
    );

    archive_customer(&services.db, &second_actor, second_customer_id)
        .await
        .unwrap();
    assert!(matches!(
        share_customer_request_progress(&services.db, &second_actor, second_request_id, Some(7),)
            .await,
        Err(DomainError::NotFound(_))
    ));
    let digest: (Option<String>,) =
        sqlx::query_as(r#"SELECT "shareDigest" FROM "CustomerRequest" WHERE "id" = ?"#)
            .bind(second_request_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert!(digest.0.is_none());
}

#[tokio::test]
async fn guest_reports_use_project_scope_and_daily_snapshots_upsert() {
    let services = AppServices::initialize_in_memory().await.unwrap();
    let (first_actor, second_actor) = two_team_actors(&services).await;

    let visible_project = create_project(
        &services.db,
        &first_actor,
        "Visible Project",
        None,
        None,
        None,
        None,
        false,
    )
    .await
    .unwrap();
    let hidden_project = create_project(
        &services.db,
        &first_actor,
        "Hidden Project",
        None,
        None,
        None,
        None,
        false,
    )
    .await
    .unwrap();
    let visible_project_id = visible_project["id"].as_str().unwrap().to_string();
    let hidden_project_id = hidden_project["id"].as_str().unwrap().to_string();
    let visible_issue = create_issue(
        &services.db,
        &first_actor,
        CreateIssueInput {
            title: "Visible done issue".into(),
            status: Some("DONE".into()),
            priority: Some("HIGH".into()),
            project_id: Some(visible_project_id.clone()),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let hidden_issue = create_issue(
        &services.db,
        &first_actor,
        CreateIssueInput {
            title: "Hidden backlog issue".into(),
            project_id: Some(hidden_project_id),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    create_issue(
        &services.db,
        &second_actor,
        CreateIssueInput {
            title: "Other team issue".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    let now = now_ms();
    let mut tx = services.db.begin_write().await.unwrap();
    for (issue_id, duration) in [
        (&visible_issue.id, 3_600_000),
        (&hidden_issue.id, 7_200_000),
    ] {
        sqlx::query(
            r#"
            INSERT INTO "IssueStateHistory"
                ("id","issueId","name","type","startedAt","endedAt","sourceId")
            VALUES (?, ?, 'Started', 'started', ?, ?, 'test')
            "#,
        )
        .bind(new_id())
        .bind(issue_id)
        .bind(now - duration)
        .bind(now)
        .execute(tx.conn())
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();

    let mut guest_actor = first_actor.clone();
    guest_actor.role = Role::Guest;
    guest_actor.guest_project_ids = vec![visible_project_id];
    let analytics = get_team_analytics(&services.db, &guest_actor)
        .await
        .unwrap();
    assert_eq!(analytics["totalIssues"], 1);
    assert_eq!(analytics["completedIssues"], 1);
    assert_eq!(analytics["byStatus"]["DONE"], 1);
    assert!(analytics["byStatus"].get("BACKLOG").is_none());

    let flow = get_flow_report(&services.db, &guest_actor).await.unwrap();
    assert_eq!(flow["completedCycleCount"], 1);
    assert_eq!(flow["averageCycleTimeHours"], 1.0);

    assert_eq!(snapshot_all_teams(&services.db).await.unwrap(), 2);
    create_issue(
        &services.db,
        &first_actor,
        CreateIssueInput {
            title: "Snapshot refresh".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    assert_eq!(snapshot_all_teams(&services.db).await.unwrap(), 2);

    let snapshots: Vec<(String,)> =
        sqlx::query_as(r#"SELECT "data" FROM "AnalyticsSnapshot" WHERE "teamId" = ?"#)
            .bind(&first_actor.team_id)
            .fetch_all(services.db.reader())
            .await
            .unwrap();
    assert_eq!(snapshots.len(), 1);
    let data: serde_json::Value = serde_json::from_str(&snapshots[0].0).unwrap();
    assert_eq!(data["totalIssues"], 3);
}
