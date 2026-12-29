use serde_json::{Value, json};
use verk_domain::{new_id, now_ms};
use verk_services::AppServices;
use verk_services::config::EmbeddingProviderKind;
use verk_services::jobs::{
    EnqueueJobInput, JOB_KINDS, decode_job_payload, enqueue_job, run_due_jobs,
};
use verk_services::views_search::{SearchRepairResult, repair_search_document, upsert_search_doc};

async fn fixture() -> (AppServices, String, String, String) {
    let services = AppServices::initialize_test().await.unwrap();
    let user_id = new_id();
    let workspace_id = new_id();
    let team_id = new_id();
    let now = now_ms();
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(
        r#"INSERT INTO "User" ("id", "name", "email", "createdAt", "updatedAt") VALUES ($1, 'Owner', $2, $3, $4)"#,
    )
    .bind(&user_id)
    .bind(format!("{user_id}@example.test"))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Workspace" ("id", "name", "slug", "createdAt", "updatedAt") VALUES ($1, 'Jobs', $2, $3, $4)"#,
    )
    .bind(&workspace_id)
    .bind(format!("jobs-{workspace_id}"))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Team" ("id", "name", "slug", "key", "workspaceId", "updatedAt") VALUES ($1, 'Jobs', $2, 'JOB', $3, $4)"#,
    )
    .bind(&team_id)
    .bind(format!("jobs-{team_id}"))
    .bind(&workspace_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO "Membership" ("id", "userId", "teamId", "role", "guestProjectIds", "updatedAt") VALUES ($1, $2, $3, 'OWNER', '[]', $4)"#,
    )
    .bind(new_id())
    .bind(&user_id)
    .bind(&team_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .unwrap();
    tx.commit().await.unwrap();
    (services, user_id, workspace_id, team_id)
}

async fn enqueue(
    services: &AppServices,
    team_id: &str,
    workspace_id: &str,
    kind: &str,
    payload: Value,
    dedupe: &str,
) -> String {
    enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: kind.into(),
            payload,
            team_id: Some(team_id.into()),
            workspace_id: Some(workspace_id.into()),
            run_at_ms: Some(now_ms() - 1),
            max_attempts: Some(2),
            dedupe_key: Some(dedupe.into()),
        },
    )
    .await
    .unwrap()
}

#[test]
fn payload_contracts_require_fields() {
    let kinds = [
        "search.repair_document",
        "search.embed_document",
        "search.embed_team",
        "knowledge.review_reminders",
        "knowledge.stale_detect",
        "knowledge.compact_revisions",
    ];
    for kind in kinds {
        assert!(decode_job_payload(kind, &json!({})).is_err(), "{kind}");
    }
    assert!(
        decode_job_payload(
            "search.repair_document",
            &json!({
                "teamId": "team", "kind": "issue", "resourceId": "issue"
            })
        )
        .unwrap()
        .is_some()
    );
    assert!(
        decode_job_payload(
            "search.embed_document",
            &json!({
                "teamId": "team", "documentId": "doc"
            })
        )
        .unwrap()
        .is_some()
    );
    assert!(
        decode_job_payload(
            "search.embed_team",
            &json!({
                "teamId": "team", "batchSize": 25
            })
        )
        .unwrap()
        .is_some()
    );
    for kind in &kinds[3..] {
        assert!(
            decode_job_payload(kind, &json!({ "teamId": "team" }))
                .unwrap()
                .is_some()
        );
    }
    assert_eq!(JOB_KINDS.len(), 19);
}

#[tokio::test]
async fn search_repair_repairs_fts_deletes_stale_and_is_idempotent() {
    let (services, user_id, _, team_id) = fixture().await;
    let issue_id = new_id();
    let now = now_ms();
    sqlx::query(
        r#"INSERT INTO "Issue" ("id", "teamId", "number", "title", "description", "creatorId", "updatedAt") VALUES ($1, $2, 1, 'Repair me', 'Canonical body', $3, $4)"#,
    )
    .bind(&issue_id)
    .bind(&team_id)
    .bind(&user_id)
    .bind(now)
    .execute(services.db.reader())
    .await
    .unwrap();
    upsert_search_doc(
        &services.db,
        &team_id,
        "issue",
        &issue_id,
        Some(&issue_id),
        Some(1),
        None,
        Some(&user_id),
        None,
        false,
        "Corrupt",
        "Bad",
        None,
    )
    .await
    .unwrap();
    sqlx::query(r#"DELETE FROM "SearchDocumentFts" WHERE doc_id IN (SELECT "id" FROM "SearchDocument" WHERE "resourceId" = $1)"#)
        .bind(&issue_id).execute(services.db.reader()).await.unwrap();

    assert_eq!(
        repair_search_document(&services.db, &team_id, "issue", &issue_id)
            .await
            .unwrap(),
        SearchRepairResult::Repaired
    );
    assert_eq!(
        repair_search_document(&services.db, &team_id, "issue", &issue_id)
            .await
            .unwrap(),
        SearchRepairResult::Unchanged
    );
    let indexed: (String, String, i64) = sqlx::query_as(
        r#"SELECT d."title", d."body", (SELECT count(*) FROM "SearchDocumentFts" f WHERE f.doc_id = d."id") FROM "SearchDocument" d WHERE d."resourceId" = $1"#,
    ).bind(&issue_id).fetch_one(services.db.reader()).await.unwrap();
    assert_eq!(indexed, ("Repair me".into(), "Canonical body".into(), 1));

    sqlx::query(r#"DELETE FROM "Issue" WHERE "id" = $1"#)
        .bind(&issue_id)
        .execute(services.db.reader())
        .await
        .unwrap();
    assert_eq!(
        repair_search_document(&services.db, &team_id, "issue", &issue_id)
            .await
            .unwrap(),
        SearchRepairResult::Deleted
    );
    let remaining: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "SearchDocument" WHERE "resourceId" = $1"#)
            .bind(&issue_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(remaining, 0);
}

#[tokio::test]
async fn embed_document_skips_disabled_and_deterministic_is_idempotent() {
    let (services, _, workspace_id, team_id) = fixture().await;
    upsert_search_doc(
        &services.db,
        &team_id,
        "project",
        "project-1",
        None,
        None,
        Some("project-1"),
        None,
        None,
        false,
        "Embed",
        "Locally",
        None,
    )
    .await
    .unwrap();
    let document_id: String =
        sqlx::query_scalar(r#"SELECT "id" FROM "SearchDocument" WHERE "resourceId" = 'project-1'"#)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let skipped_id = enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_document",
        json!({ "teamId": team_id, "documentId": document_id }),
        "embed-disabled",
    )
    .await;
    let report = run_due_jobs(&services.db, &services.config, &services.storage, 1)
        .await
        .unwrap();
    assert_eq!((report.skipped, report.completed), (1, 0));
    let status: String =
        sqlx::query_scalar(r#"SELECT "status" FROM "BackgroundJob" WHERE "id" = $1"#)
            .bind(skipped_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(status, "skipped");

    let mut config = (*services.config).clone();
    config.embedding.provider = EmbeddingProviderKind::Deterministic;
    config.embedding.model = "test-local-v1".into();
    config.embedding.dimensions = 8;
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_document",
        json!({ "teamId": team_id, "documentId": document_id }),
        "embed-local-1",
    )
    .await;
    let report = run_due_jobs(&services.db, &config, &services.storage, 1)
        .await
        .unwrap();
    assert_eq!(report.completed, 1);
    let embedding: String =
        sqlx::query_scalar(r#"SELECT "embedding" FROM "SearchDocument" WHERE "id" = $1"#)
            .bind(&document_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let parsed: Value = serde_json::from_str(&embedding).unwrap();
    assert_eq!(parsed["model"], "test-local-v1");
    assert_eq!(parsed["vector"].as_array().unwrap().len(), 8);
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_document",
        json!({ "teamId": team_id, "documentId": document_id }),
        "embed-local-2",
    )
    .await;
    assert_eq!(
        run_due_jobs(&services.db, &config, &services.storage, 1)
            .await
            .unwrap()
            .completed,
        1
    );
}

#[tokio::test]
async fn embed_team_fanout_deduplicates_by_content_and_model() {
    let (services, _, workspace_id, team_id) = fixture().await;
    for index in 0..2 {
        upsert_search_doc(
            &services.db,
            &team_id,
            "project",
            &format!("p-{index}"),
            None,
            None,
            None,
            None,
            None,
            false,
            &format!("Project {index}"),
            "Body",
            None,
        )
        .await
        .unwrap();
    }
    let mut config = (*services.config).clone();
    config.embedding.provider = EmbeddingProviderKind::Deterministic;
    config.embedding.model = "fanout-v1".into();
    config.embedding.dimensions = 4;
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_team",
        json!({ "teamId": team_id }),
        "fanout-1",
    )
    .await;
    assert_eq!(
        run_due_jobs(&services.db, &config, &services.storage, 1)
            .await
            .unwrap()
            .completed,
        1
    );
    let children: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "BackgroundJob" WHERE "kind" = 'search.embed_document'"#,
    )
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(children, 2);
    run_due_jobs(&services.db, &config, &services.storage, 10)
        .await
        .unwrap();
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_team",
        json!({ "teamId": team_id }),
        "fanout-2",
    )
    .await;
    run_due_jobs(&services.db, &config, &services.storage, 1)
        .await
        .unwrap();
    let children_after: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "BackgroundJob" WHERE "kind" = 'search.embed_document'"#,
    )
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(children_after, 2);

    sqlx::query(
        r#"UPDATE "SearchDocument" SET "body" = 'Changed', "updatedAt" = $1 WHERE "resourceId" = 'p-0'"#,
    )
    .bind(now_ms())
    .execute(services.db.reader())
    .await
    .unwrap();
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_team",
        json!({ "teamId": team_id }),
        "fanout-3",
    )
    .await;
    run_due_jobs(&services.db, &config, &services.storage, 1)
        .await
        .unwrap();
    let children_after_change: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "BackgroundJob" WHERE "kind" = 'search.embed_document'"#,
    )
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(children_after_change, 3);
}

async fn insert_document(
    services: &AppServices,
    team_id: &str,
    workspace_id: &str,
    user_id: &str,
    document_id: &str,
    review_due_at: Option<i64>,
) {
    sqlx::query(
        r#"INSERT INTO "Document" ("id", "teamId", "workspaceId", "title", "body", "updatedById", "ownerId", "reviewDueAt", "revision", "updatedAt") VALUES ($1, $2, $3, 'Runbook', 'Body', $4, $5, $6, 1, $7)"#,
    )
    .bind(document_id).bind(team_id).bind(workspace_id).bind(user_id).bind(user_id)
    .bind(review_due_at).bind(now_ms()).execute(services.db.reader()).await.unwrap();
}

#[tokio::test]
async fn review_reminders_are_once_per_recipient_day_and_respect_controls() {
    let (services, user_id, workspace_id, team_id) = fixture().await;
    let document_id = new_id();
    insert_document(
        &services,
        &team_id,
        &workspace_id,
        &user_id,
        &document_id,
        Some(now_ms() - 1),
    )
    .await;
    for suffix in ["one", "two"] {
        enqueue(
            &services,
            &team_id,
            &workspace_id,
            "knowledge.review_reminders",
            json!({ "teamId": team_id }),
            &format!("reminders-{suffix}"),
        )
        .await;
        run_due_jobs(&services.db, &services.config, &services.storage, 1)
            .await
            .unwrap();
    }
    let count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "Notification" WHERE "deliveryKey" LIKE 'knowledge-review:%'"#,
    )
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(count, 1);
    sqlx::query(r#"INSERT INTO "WorkspaceControl" ("workspaceId", "outboundEffects", "updatedAt") VALUES ($1, 0, $2)"#)
        .bind(&workspace_id).bind(now_ms()).execute(services.db.reader()).await.unwrap();
    insert_document(
        &services,
        &team_id,
        &workspace_id,
        &user_id,
        &new_id(),
        Some(now_ms() - 1),
    )
    .await;
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "knowledge.review_reminders",
        json!({ "teamId": team_id }),
        "reminders-held",
    )
    .await;
    run_due_jobs(&services.db, &services.config, &services.storage, 1)
        .await
        .unwrap();
    let held_count: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "Notification" WHERE "deliveryKey" LIKE 'knowledge-review:%'"#,
    )
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(held_count, 1);
}

#[tokio::test]
async fn stale_detect_records_one_event_per_due_period() {
    let (services, user_id, workspace_id, team_id) = fixture().await;
    let document_id = new_id();
    insert_document(
        &services,
        &team_id,
        &workspace_id,
        &user_id,
        &document_id,
        Some(now_ms() - 1),
    )
    .await;
    for suffix in ["one", "two"] {
        enqueue(
            &services,
            &team_id,
            &workspace_id,
            "knowledge.stale_detect",
            json!({ "teamId": team_id }),
            &format!("stale-{suffix}"),
        )
        .await;
        run_due_jobs(&services.db, &services.config, &services.storage, 1)
            .await
            .unwrap();
    }
    let events: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "DomainEvent" WHERE "type" = 'knowledge.review.overdue' AND "resourceId" = $1"#)
        .bind(document_id).fetch_one(services.db.reader()).await.unwrap();
    assert_eq!(events, 1);
}

#[tokio::test]
async fn compact_revisions_preserves_referenced_current_approved_and_non_autosave() {
    let (services, user_id, workspace_id, team_id) = fixture().await;
    let document_id = new_id();
    insert_document(
        &services,
        &team_id,
        &workspace_id,
        &user_id,
        &document_id,
        None,
    )
    .await;
    let old = now_ms() - 8 * 86_400_000;
    let ids: Vec<String> = (0..8).map(|_| new_id()).collect();
    let kinds = [
        "AUTOSAVE",
        "AUTOSAVE",
        "AUTOSAVE",
        "AUTOSAVE",
        "AUTOSAVE",
        "AUTOSAVE",
        "CHECKPOINT",
        "AUTOSAVE",
    ];
    let bodies = ["dup", "dup", "dup", "dup", "dup", "dup", "dup", "unique"];
    for (index, revision_id) in ids.iter().enumerate() {
        sqlx::query(r#"INSERT INTO "DocumentRevision" ("id", "documentId", "title", "body", "authorId", "revisionNumber", "kind", "createdAt") VALUES ($1, $2, 'Runbook', $3, $4, $5, $6, $7)"#)
            .bind(revision_id).bind(&document_id).bind(bodies[index]).bind(&user_id)
            .bind(index as i64 + 1).bind(kinds[index]).bind(old).execute(services.db.reader()).await.unwrap();
    }
    sqlx::query(
        r#"UPDATE "Document" SET "currentRevisionId" = $1, "approvedRevisionId" = $2 WHERE "id" = $3"#,
    )
    .bind(&ids[0])
    .bind(&ids[1])
    .bind(&document_id)
    .execute(services.db.reader())
    .await
    .unwrap();
    sqlx::query(r#"INSERT INTO "DocumentReview" ("id", "documentId", "revisionId", "status", "requestedById", "reviewerIds") VALUES ($1, $2, $3, 'PENDING', $4, '[]')"#)
        .bind(new_id()).bind(&document_id).bind(&ids[2]).bind(&user_id).execute(services.db.reader()).await.unwrap();
    let project_id = new_id();
    let phase_id = new_id();
    sqlx::query(r#"INSERT INTO "Project" ("id", "teamId", "workspaceId", "name", "updatedAt") VALUES ($1, $2, $3, 'Project', $4)"#)
        .bind(&project_id).bind(&team_id).bind(&workspace_id).bind(now_ms()).execute(services.db.reader()).await.unwrap();
    sqlx::query(r#"INSERT INTO "ProjectPhase" ("id", "projectId", "teamId", "name", "slug", "updatedAt") VALUES ($1, $2, $3, 'Phase', 'phase', $4)"#)
        .bind(&phase_id).bind(&project_id).bind(&team_id).bind(now_ms()).execute(services.db.reader()).await.unwrap();
    sqlx::query(r#"INSERT INTO "PhaseRequirement" ("id", "phaseId", "type", "documentId", "documentRevisionId") VALUES ($1, $2, 'DOCUMENT', $3, $4)"#)
        .bind(new_id()).bind(&phase_id).bind(&document_id).bind(&ids[3]).execute(services.db.reader()).await.unwrap();
    let snapshot_id = new_id();
    sqlx::query(r#"INSERT INTO "ContextSnapshot" ("id", "teamId", "workspaceId", "kind", "targetId", "contentHash", "manifest") VALUES ($1, $2, $3, 'document', $4, 'hash', '{}')"#)
        .bind(&snapshot_id).bind(&team_id).bind(&workspace_id).bind(&document_id).execute(services.db.reader()).await.unwrap();
    sqlx::query(r#"INSERT INTO "ContextSnapshotItem" ("id", "snapshotId", "rank", "sourceType", "sourceId", "revisionId", "reason", "tokenEstimate") VALUES ($1, $2, 0, 'document', $3, $4, 'test', 1)"#)
        .bind(new_id()).bind(&snapshot_id).bind(&document_id).bind(&ids[4]).execute(services.db.reader()).await.unwrap();
    enqueue(
        &services,
        &team_id,
        &workspace_id,
        "knowledge.compact_revisions",
        json!({ "teamId": team_id, "retentionDays": 7 }),
        "compact",
    )
    .await;
    assert_eq!(
        run_due_jobs(&services.db, &services.config, &services.storage, 1)
            .await
            .unwrap()
            .completed,
        1
    );
    let remaining: Vec<String> = sqlx::query_scalar(
        r#"SELECT "id" FROM "DocumentRevision" WHERE "documentId" = $1 ORDER BY "revisionNumber""#,
    )
    .bind(&document_id)
    .fetch_all(services.db.reader())
    .await
    .unwrap();
    assert!(remaining.contains(&ids[0]));
    assert!(remaining.contains(&ids[1]));
    assert!(remaining.contains(&ids[2]));
    assert!(remaining.contains(&ids[3]));
    assert!(remaining.contains(&ids[4]));
    assert!(!remaining.contains(&ids[5]));
    assert!(remaining.contains(&ids[6]));
    assert!(remaining.contains(&ids[7]));
}

#[tokio::test]
async fn compact_revisions_retains_seven_day_boundary_and_is_idempotent() {
    let (services, user_id, workspace_id, team_id) = fixture().await;
    let document_id = new_id();
    insert_document(
        &services,
        &team_id,
        &workspace_id,
        &user_id,
        &document_id,
        None,
    )
    .await;
    let cutoff = now_ms() - 7 * 86_400_000;
    for (index, created_at) in [cutoff, cutoff + 1].into_iter().enumerate() {
        sqlx::query(r#"INSERT INTO "DocumentRevision" ("id", "documentId", "title", "body", "authorId", "revisionNumber", "kind", "createdAt") VALUES ($1, $2, 'Runbook', 'dup', $3, $4, 'AUTOSAVE', $5)"#)
            .bind(new_id()).bind(&document_id).bind(&user_id).bind(index as i64 + 1).bind(created_at)
            .execute(services.db.reader()).await.unwrap();
    }
    let first =
        verk_services::knowledge_extra::compact_document_revisions(&services.db, &team_id, cutoff)
            .await
            .unwrap();
    let second =
        verk_services::knowledge_extra::compact_document_revisions(&services.db, &team_id, cutoff)
            .await
            .unwrap();
    assert_eq!((first.deleted, second.deleted), (0, 0));
    let remaining: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "DocumentRevision" WHERE "documentId" = $1"#)
            .bind(document_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(remaining, 2);
}

#[tokio::test]
async fn outcomes_distinguish_retried_from_terminal_failed_and_redact_credentials() {
    let (services, _, workspace_id, team_id) = fixture().await;
    upsert_search_doc(
        &services.db,
        &team_id,
        "project",
        "retry",
        None,
        None,
        None,
        None,
        None,
        false,
        "Retry",
        "Body",
        None,
    )
    .await
    .unwrap();
    let document_id: String =
        sqlx::query_scalar(r#"SELECT "id" FROM "SearchDocument" WHERE "resourceId" = 'retry'"#)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let mut config = (*services.config).clone();
    config.embedding.provider = EmbeddingProviderKind::OpenAiCompatible;
    config.embedding.endpoint = Some("http://127.0.0.1:9/embeddings".into());
    config.embedding.api_key = Some("never-log-this-secret".into());
    config.embedding.dimensions = 3;
    let job_id = enqueue(
        &services,
        &team_id,
        &workspace_id,
        "search.embed_document",
        json!({ "teamId": team_id, "documentId": document_id }),
        "retry-provider",
    )
    .await;
    let first = run_due_jobs(&services.db, &config, &services.storage, 1)
        .await
        .unwrap();
    assert_eq!((first.retried, first.failed), (1, 0));
    sqlx::query(r#"UPDATE "BackgroundJob" SET "runAt" = $1 WHERE "id" = $2"#)
        .bind(0_i64)
        .bind(&job_id)
        .execute(services.db.reader())
        .await
        .unwrap();
    let second = run_due_jobs(&services.db, &config, &services.storage, 1)
        .await
        .unwrap();
    assert_eq!((second.retried, second.failed), (0, 1));
    let error: String =
        sqlx::query_scalar(r#"SELECT "lastError" FROM "BackgroundJob" WHERE "id" = $1"#)
            .bind(job_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert!(!error.contains("never-log-this-secret"));

    let malformed_id = new_id();
    let now = now_ms();
    sqlx::query(r#"INSERT INTO "BackgroundJob" ("id", "teamId", "workspaceId", "kind", "payload", "status", "runAt", "maxAttempts", "createdAt", "updatedAt") VALUES ($1, $2, $3, 'search.repair_document', '{}', 'queued', $4, 8, $5, $6)"#)
        .bind(&malformed_id).bind(&team_id).bind(&workspace_id).bind(0_i64).bind(now).bind(now)
        .execute(services.db.reader()).await.unwrap();
    let malformed = run_due_jobs(&services.db, &services.config, &services.storage, 1)
        .await
        .unwrap();
    assert_eq!((malformed.retried, malformed.failed), (0, 1));
}

#[tokio::test]
async fn scheduled_jobs_observe_team_and_interval_boundaries() {
    let (services, _, ws, team) = fixture().await;
    let other = new_id();
    let mut tx = services.db.begin_write().await.unwrap();
    sqlx::query(r#"INSERT INTO "Team" ("id","name","slug","key","workspaceId","updatedAt") VALUES ($1, 'Other','other','OTH',$2,$3)"#)
        .bind(&other).bind(&ws).bind(now_ms()).execute(tx.conn()).await.unwrap();
    for id in [&team, &other] {
        sqlx::query(r#"INSERT INTO "Automation" ("id","teamId","name","trigger","conditions","actions","updatedAt")
            VALUES ($1,$2,'Minute','scheduled','{"intervalMinutes":1}','[]',$3)"#)
            .bind(new_id()).bind(id).bind(now_ms()).execute(tx.conn()).await.unwrap();
    }
    tx.commit().await.unwrap();
    let read_times = || {
        sqlx::query_as::<_, (String, Option<i64>)>(
            r#"SELECT "teamId","lastRunAt" FROM "Automation" ORDER BY "teamId""#,
        )
        .fetch_all(services.db.reader())
    };
    let run = || verk_services::workflow::run_scheduled_automations(&services.db, &team);
    run().await.unwrap();
    let first = read_times().await.unwrap();
    assert_eq!(first.len(), 2);
    for (id, ts) in &first {
        assert_eq!(ts.is_some(), id == &team);
    }
    run().await.unwrap();
    assert_eq!(first, read_times().await.unwrap());
}

#[tokio::test]
async fn only_committed_due_work_wakes_the_local_consumer() {
    use tokio::time::{Duration, timeout};
    let (app, _, workspace, team) = fixture().await;
    let job = |when| EnqueueJobInput {
        kind: "knowledge.stale_detect".into(),
        payload: json!({"teamId":team}),
        team_id: Some(team.clone()),
        workspace_id: Some(workspace.clone()),
        run_at_ms: Some(when),
        max_attempts: None,
        dedupe_key: None,
    };
    let wait = || timeout(Duration::from_millis(30), app.db.wait_for_jobs());
    let mut tx = app.db.begin_write().await.unwrap();
    tx.notify_jobs_on_commit();
    assert!(wait().await.is_err());
    tx.rollback().await.unwrap();
    enqueue_job(&app.db, job(now_ms() + 60_000)).await.unwrap();
    assert!(wait().await.is_err());
    enqueue_job(&app.db, job(now_ms())).await.unwrap();
    assert!(wait().await.is_ok());
}

#[tokio::test]
async fn missed_intervals_commit_effects_and_watermarks_together() {
    let (app, user, workspace, team) = fixture().await;
    let db = &app.db;
    let rule = new_id();
    let base = now_ms() - 190_000;
    sqlx::query(r#"INSERT INTO "Issue" (id,"teamId",number,title,description,"creatorId","createdAt","updatedAt")
        VALUES ($1,$2,1,'Catch up','',$3,$4,$4),($5,$2,2,'Future','',$3,$6,$6)"#)
        .bind(new_id()).bind(&team).bind(user).bind(base).bind(new_id()).bind(base+181_000)
        .execute(db.reader()).await.unwrap();
    sqlx::query(r#"INSERT INTO "Automation" (id,"teamId",name,"trigger",conditions,actions,"lastRunAt","updatedAt")
        VALUES ($1,$2,'Priority','scheduled','{"intervalMinutes":1}','[{"type":"set_priority","priority":"HIGH"}]',$3,$3)"#)
        .bind(&rule).bind(&team).bind(base).execute(db.reader()).await.unwrap();
    let run = || verk_services::workflow::run_scheduled_automations(db, &team);
    let (a, b) = tokio::join!(run(), run());
    a.unwrap();
    b.unwrap();
    let state = || {
        sqlx::query_as::<_,(i64,i64,i64,i64)>(r#"SELECT "lastRunAt","runCount",
        (SELECT count(*) FROM "AutomationRun" WHERE "automationId"=$1),
        (SELECT count(*) FROM "EffectReceipt" WHERE "workspaceId"=$2 AND "effectKind"='automation.schedule')
        FROM "Automation" WHERE id=$1"#).bind(&rule).bind(&workspace).fetch_one(db.reader())
    };
    assert_eq!(state().await.unwrap(), (base + 180_000, 3, 3, 3));
    let revisions = || {
        sqlx::query_scalar::<_, i64>(
            r#"SELECT revision FROM "Issue" WHERE "teamId"=$1 ORDER BY number"#,
        )
        .bind(&team)
        .fetch_all(db.reader())
    };
    let before = revisions().await.unwrap();
    assert!(before[0] > before[1]);
    // Re-deliver all three slots with stale progress, as on pre-ack restart.
    sqlx::query(r#"UPDATE "Automation" SET "lastRunAt"=$2 WHERE id=$1"#)
        .bind(&rule)
        .bind(base)
        .execute(db.reader())
        .await
        .unwrap();
    run().await.unwrap();
    assert_eq!(state().await.unwrap(), (base + 180_000, 3, 3, 3));
    assert_eq!(before, revisions().await.unwrap());
}
