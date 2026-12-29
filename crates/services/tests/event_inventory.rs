use serde_json::{Value, json};
use verk_domain::{
    DomainError, LINEAR_WEBHOOK_EVENT_MAPPINGS, Role, build_webhook_body, linear_event_mapping,
};
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::events::{
    DEFAULT_WEBHOOK_EVENTS, DOMAIN_EVENT_TYPES, WEBHOOK_EVENT_TYPES, dispatch_domain_event,
    record_domain_event_tx, run_without_effects, validate_webhook_event_names,
};
use verk_services::integrations::create_webhook;
use verk_services::teams::{CreateTeamInput, create_team};

fn assert_sorted_and_unique(names: &[&str]) {
    assert!(
        names.windows(2).all(|pair| pair[0] < pair[1]),
        "inventory must be sorted and unique: {names:?}"
    );
}

#[test]
fn inventories_are_unique_current_and_coherent() {
    assert_sorted_and_unique(DOMAIN_EVENT_TYPES);
    assert_sorted_and_unique(WEBHOOK_EVENT_TYPES);
    assert_sorted_and_unique(DEFAULT_WEBHOOK_EVENTS);

    assert_eq!(
        DOMAIN_EVENT_TYPES,
        &[
            "attachment.created",
            "comment.created",
            "comment.deleted",
            "comment.updated",
            "cycle.activated",
            "cycle.advanced",
            "cycle.paused",
            "cycle.resumed",
            "document.archived",
            "document.created",
            "document.deleted",
            "document.updated",
            "issue.archived",
            "issue.created",
            "issue.deleted",
            "issue.labeled",
            "issue.restored",
            "issue.transferred_in",
            "issue.transferred_out",
            "issue.updated",
            "knowledge.review.overdue",
            "phase.transitioned",
            "phaseTemplate.instantiated",
            "project.created",
            "project.deleted",
            "project.updated",
            "projectUpdate.created",
            "release.deployment",
        ]
    );
    assert_eq!(
        WEBHOOK_EVENT_TYPES,
        &[
            "attachment.created",
            "comment.created",
            "cycle.activated",
            "cycle.advanced",
            "cycle.paused",
            "cycle.resumed",
            "issue.archived",
            "issue.created",
            "issue.deleted",
            "issue.restored",
            "issue.transferred_in",
            "issue.transferred_out",
            "issue.updated",
            "knowledge.review.overdue",
            "phase.transitioned",
            "phaseTemplate.instantiated",
            "project.created",
            "projectUpdate.created",
            "release.deployment",
        ]
    );
    assert_eq!(
        DEFAULT_WEBHOOK_EVENTS,
        &[
            "comment.created",
            "issue.created",
            "issue.deleted",
            "issue.updated"
        ]
    );

    for event in WEBHOOK_EVENT_TYPES {
        assert!(
            DOMAIN_EVENT_TYPES.binary_search(event).is_ok(),
            "webhook event is not a domain event: {event}"
        );
    }
    for event in DEFAULT_WEBHOOK_EVENTS {
        assert!(
            WEBHOOK_EVENT_TYPES.binary_search(event).is_ok(),
            "default event is not a supported webhook event: {event}"
        );
    }

    let invalid = vec!["release.created".to_string(), "invented.event".to_string()];
    let error = validate_webhook_event_names(&invalid).unwrap_err();
    assert_eq!(
        error.to_string(),
        "Unsupported webhook event(s): invented.event, release.created"
    );
}

#[test]
fn linear_mappings_are_unique_supported_and_drive_envelopes() {
    let mapping_names: Vec<&str> = LINEAR_WEBHOOK_EVENT_MAPPINGS
        .iter()
        .map(|(event, _, _)| *event)
        .collect();
    assert_sorted_and_unique(&mapping_names);

    for (event, action, resource_type) in LINEAR_WEBHOOK_EVENT_MAPPINGS {
        assert!(
            WEBHOOK_EVENT_TYPES.binary_search(event).is_ok(),
            "Linear mapping points to an unsupported webhook event: {event}"
        );
        assert_eq!(linear_event_mapping(event), Some((*action, *resource_type)));
    }
    assert_eq!(linear_event_mapping("release.created"), None);

    let (verk_body, verk_type) = build_webhook_body(
        "verk",
        "issue.updated",
        "team-1",
        "hook-1",
        json!({ "id": "issue-1" }),
        None,
        1_797_500_000_000,
    );
    assert_eq!(verk_type, None);
    assert_eq!(
        serde_json::from_str::<Value>(&verk_body).unwrap(),
        json!({
            "event": "issue.updated",
            "teamId": "team-1",
            "payload": { "id": "issue-1" }
        })
    );

    let (linear_body, linear_type) = build_webhook_body(
        "linear",
        "issue.updated",
        "team-1",
        "hook-1",
        json!({ "id": "issue-1" }),
        Some(json!({ "priority": "NONE" })),
        1_797_500_000_000,
    );
    assert_eq!(linear_type, Some("Issue"));
    let linear: Value = serde_json::from_str(&linear_body).unwrap();
    assert_eq!(linear["action"], "update");
    assert_eq!(linear["type"], "Issue");
    assert_eq!(linear["data"], json!({ "id": "issue-1" }));
    assert_eq!(linear["organizationId"], "team-1");
    assert_eq!(linear["webhookId"], "hook-1");
    assert_eq!(linear["updatedFrom"], json!({ "priority": "NONE" }));

    let (fallback_body, fallback_type) = build_webhook_body(
        "linear",
        "cycle.activated",
        "team-1",
        "hook-1",
        json!({ "cycleId": "cycle-1" }),
        None,
        1_797_500_000_000,
    );
    assert_eq!(fallback_type, None);
    assert_eq!(
        serde_json::from_str::<Value>(&fallback_body).unwrap()["event"],
        "cycle.activated"
    );
}

async fn setup_admin() -> (AppServices, verk_domain::TeamActor) {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(
        &services.db,
        "Event Admin",
        "event-admin@inventory.test",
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
            name: "Event Inventory".into(),
            slug: None,
            key: Some("EVT".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Admin, None)
        .await
        .unwrap();
    (services, actor)
}

#[tokio::test]
async fn webhook_creation_uses_defaults_and_rejects_invalid_names() {
    let (services, actor) = setup_admin().await;
    let hook = create_webhook(
        &services.db,
        &actor,
        "https://127.0.0.1/events",
        None,
        vec![],
        None,
        true,
    )
    .await
    .unwrap();
    assert_eq!(hook["events"], json!(DEFAULT_WEBHOOK_EVENTS));

    let error = create_webhook(
        &services.db,
        &actor,
        "https://127.0.0.1/invalid",
        None,
        vec!["issue.created".into(), "release.created".into()],
        None,
        true,
    )
    .await
    .unwrap_err();
    assert!(matches!(error, DomainError::Validation(_)));
    assert_eq!(
        error.to_string(),
        "Unsupported webhook event(s): release.created"
    );

    let count: i64 = sqlx::query_scalar(r#"SELECT COUNT(*) FROM "Webhook""#)
        .fetch_one(services.db.reader())
        .await
        .unwrap();
    assert_eq!(count, 1, "invalid subscription must not be persisted");
}

#[tokio::test]
async fn dispatch_order_and_suppression_modes_remain_deterministic() {
    let (services, actor) = setup_admin().await;
    let event = services
        .db
        .with_write_tx(|conn| {
            let team_id = actor.team_id.clone();
            let workspace_id = actor.workspace_id.clone();
            let user_id = actor.principal.user_id.clone();
            Box::pin(async move {
                record_domain_event_tx(
                    conn,
                    &team_id,
                    Some(&workspace_id),
                    "issue.created",
                    Some(&user_id),
                    "issue",
                    Some("missing-issue"),
                    json!({ "title": "Inventory order" }),
                )
                .await
            })
        })
        .await
        .unwrap();

    let dispatched = dispatch_domain_event(&services.db, false, &event).await;
    assert_eq!(
        dispatched
            .handlers
            .iter()
            .map(|outcome| outcome.handler.as_str())
            .collect::<Vec<_>>(),
        ["search-index", "webhooks", "notifications", "automations"]
    );

    let held = run_without_effects(dispatch_domain_event(&services.db, false, &event)).await;
    assert_eq!(
        held.handlers
            .iter()
            .map(|outcome| outcome.handler.as_str())
            .collect::<Vec<_>>(),
        ["search-index", "webhooks", "notifications", "automations"]
    );
    assert!(
        held.handlers
            .iter()
            .skip(1)
            .all(|outcome| outcome.error.as_deref() == Some("suppressed:held-by-caller"))
    );

    services
        .db
        .with_write_tx(|conn| {
            let workspace_id = actor.workspace_id.clone();
            Box::pin(async move {
                sqlx::query(
                    r#"INSERT INTO "WorkspaceControl" ("workspaceId", "pausedWorkers", "outboundEffects", "updatedAt") VALUES ($1, '[]', 0, 0) ON CONFLICT ("workspaceId") DO UPDATE SET "pausedWorkers"=EXCLUDED."pausedWorkers","outboundEffects"=EXCLUDED."outboundEffects","updatedAt"=EXCLUDED."updatedAt""#,
                )
                .bind(workspace_id)
                .execute(&mut *conn)
                .await
                .map_err(|error| DomainError::Internal(error.to_string()))?;
                Ok(())
            })
        })
        .await
        .unwrap();

    let workspace_held = dispatch_domain_event(&services.db, false, &event).await;
    assert_eq!(
        workspace_held
            .handlers
            .iter()
            .map(|outcome| outcome.handler.as_str())
            .collect::<Vec<_>>(),
        ["search-index", "webhooks", "notifications", "automations"]
    );
    assert!(
        workspace_held
            .handlers
            .iter()
            .skip(1)
            .all(|outcome| outcome.error.as_deref() == Some("suppressed:workspace-control"))
    );
}
