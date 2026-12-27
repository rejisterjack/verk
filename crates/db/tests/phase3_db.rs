use std::collections::HashSet;

use verk_db::{
    CycleIssueSnapshot, CycleScopeContext, Database, ProgressTarget, TriageClockFields,
    apply_triage_clock_reset, compute_notification_thread, record_cycle_scope_change,
    record_issue_workflow_change, remove_search_document_fts, revoke_linked_progress,
    should_clear_progress_link, sync_search_document_fts,
};
use verk_domain::{DomainError, new_id, now_ms};

/// Verifies the SQLite migration creates all 139 core tables, the recovery outbox, the FTS5 virtual table,
/// >= 300 indexes, required columns across core tables, foreign keys, and table-level CHECK constraints.
#[tokio::test]
async fn schema_parity_matches_tables_columns_indexes_and_check_constraints() {
    let db = Database::open_in_memory().await.unwrap();

    let fk: (i64,) = sqlx::query_as("PRAGMA foreign_keys")
        .fetch_one(db.reader())
        .await
        .unwrap();
    assert_eq!(fk.0, 1, "PRAGMA foreign_keys must be enabled");

    let sqlite_tables: Vec<(String,)> = sqlx::query_as(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
    )
    .fetch_all(db.reader())
    .await
    .unwrap();
    let table_set: HashSet<String> = sqlite_tables.into_iter().map(|(n,)| n).collect();

    let core_tables: Vec<&String> = table_set
        .iter()
        .filter(|n| !n.starts_with("SearchDocumentFts") && !n.starts_with('_'))
        .collect();
    assert_eq!(
        core_tables.len(),
        178,
        "Expected 139 reference tables and 39 desktop additions through migration 0023"
    );

    let required_columns: &[(&str, &[&str])] = &[
        (
            "EffectReceipt",
            &[
                "workspaceId",
                "effectKind",
                "dedupeKey",
                "status",
                "payloadJson",
            ],
        ),
        (
            "OutboundDelivery",
            &["workspaceId", "channel", "dedupeKey", "nextAttemptAt"],
        ),
        (
            "ExternalEntityMap",
            &[
                "workspaceId",
                "provider",
                "entityKind",
                "externalId",
                "localId",
            ],
        ),
        ("Workspace", &["id", "name", "slug", "updatedAt"]),
        ("Team", &["id", "workspaceId", "name", "slug", "key"]),
        (
            "Issue",
            &[
                "id",
                "teamId",
                "number",
                "title",
                "status",
                "workflowStatusId",
                "priority",
                "revision",
                "order",
                "triageAt",
            ],
        ),
        (
            "WorkflowStatus",
            &["id", "teamId", "name", "type", "position"],
        ),
        ("Cycle", &["id", "teamId", "name"]),
        ("Project", &["id", "teamId", "name", "status"]),
        ("ProjectPhase", &["id", "projectId", "name", "status"]),
        ("PhaseRequirement", &["id", "phaseId", "satisfiedAt"]),
        (
            "ProjectDependency",
            &["id", "teamId", "projectId", "dependsOnId"],
        ),
        (
            "Document",
            &["id", "teamId", "title", "collabState", "collabEpoch"],
        ),
        (
            "VerificationToken",
            &["identifier", "token", "expires", "resetUserId"],
        ),
        (
            "ResetDelivery",
            &["id", "tokenHash", "payload", "nextAttempt", "attempts"],
        ),
        ("WebauthnUser", &["userId", "handle"]),
        (
            "AuthCeremony",
            &["digest", "kind", "userId", "state", "expiresAt"],
        ),
        (
            "Passkey",
            &["credentialId", "publicKey", "counter", "webauthnVersion"],
        ),
        ("KnowledgeSpace", &["id", "workspaceId", "name", "slug"]),
        ("Customer", &["id", "teamId", "name"]),
        ("Notification", &["id", "userId", "teamId", "threadKey"]),
        ("DomainEvent", &["id", "type", "payload"]),
        ("BackgroundJob", &["id", "kind", "status", "runAt"]),
        (
            "ApiKey",
            &["id", "teamId", "createdById", "keyHash", "role"],
        ),
        ("ServiceAccount", &["id", "workspaceId", "name"]),
        ("Webhook", &["id", "teamId", "url", "secret"]),
        ("WebhookDelivery", &["id", "webhookId"]),
        ("WorkspaceControl", &["workspaceId"]),
    ];

    for (table, expected_cols) in required_columns {
        assert!(
            table_set.contains(*table),
            "SQLite schema missing table {table}"
        );
        let pragma = format!(r#"PRAGMA table_info("{table}")"#);
        let actual_rows: Vec<(i64, String, String, i64, Option<String>, i64)> =
            sqlx::query_as(&pragma)
                .fetch_all(db.reader())
                .await
                .unwrap();
        let actual_cols: HashSet<String> = actual_rows.into_iter().map(|r| r.1).collect();
        for col in *expected_cols {
            assert!(
                actual_cols.contains(*col),
                "Table {table} missing column {col}"
            );
        }
    }

    // Verify FTS5 virtual table exists
    assert!(table_set.contains("SearchDocumentFts"));

    // Verify >300 indexes exist
    let idx_count: (i64,) = sqlx::query_as(
        "SELECT count(*) FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'",
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert!(
        idx_count.0 >= 300,
        "Expected >= 300 indexes, got {}",
        idx_count.0
    );

    // Verify table-level CHECK constraint ProjectDependency_not_self
    let now = now_ms();
    let mut tx = db.begin_write().await.unwrap();
    let ws = new_id();
    let team = new_id();
    let proj = new_id();
    sqlx::query(r#"INSERT INTO "Workspace" ("id","name","slug","updatedAt") VALUES (?,'W','w',?)"#)
        .bind(&ws)
        .bind(now)
        .execute(tx.conn())
        .await
        .unwrap();
    sqlx::query(r#"INSERT INTO "Team" ("id","name","slug","workspaceId","updatedAt") VALUES (?,'T','t',?,?)"#)
        .bind(&team)
        .bind(&ws)
        .bind(now)
        .execute(tx.conn())
        .await
        .unwrap();
    sqlx::query(r#"INSERT INTO "Project" ("id","teamId","name","updatedAt") VALUES (?,?,'P',?)"#)
        .bind(&proj)
        .bind(&team)
        .bind(now)
        .execute(tx.conn())
        .await
        .unwrap();

    let self_dep = sqlx::query(
        r#"INSERT INTO "ProjectDependency" ("id","teamId","projectId","dependsOnId") VALUES (?,?,?,?)"#,
    )
    .bind(new_id())
    .bind(&team)
    .bind(&proj)
    .bind(&proj)
    .execute(tx.conn())
    .await;
    assert!(
        self_dep.is_err(),
        "ProjectDependency_not_self CHECK constraint must reject self-dependencies"
    );
    tx.rollback().await.unwrap();
}

/// Phase 3 Item 3: `with_write_tx` rolls back cleanly on error without leaving partial writes.
#[tokio::test]
async fn write_transaction_rolls_back_on_error() {
    let db = Database::open_in_memory().await.unwrap();
    let res: Result<(), DomainError> = db
        .with_write_tx(|conn| {
            Box::pin(async move {
                sqlx::query(
                    r#"INSERT INTO "Workspace" ("id","name","slug","updatedAt") VALUES ('ws1','W','w',1)"#,
                )
                .execute(&mut *conn)
                .await
                .unwrap();
                Err(DomainError::validation("intentional rollback"))
            })
        })
        .await;
    assert!(res.is_err());

    let count: (i64,) = sqlx::query_as(r#"SELECT count(*) FROM "Workspace""#)
        .fetch_one(db.reader())
        .await
        .unwrap();
    assert_eq!(count.0, 0);
}

/// Phase 3 Item 4: Exhaustive tests for all 6 explicit Rust trigger groups.
#[tokio::test]
async fn all_six_rust_triggers_match_postgres_behaviour() {
    let db = Database::open_in_memory().await.unwrap();
    let now = now_ms();
    let ws = new_id();
    let user = new_id();
    let team = new_id();
    let wf_todo = new_id();
    let wf_prog = new_id();
    let cycle1 = new_id();
    let cycle2 = new_id();
    let issue = new_id();
    let cust = new_id();
    let req = new_id();

    db.with_write_tx(|conn| {
        let ws = ws.clone();
        let user = user.clone();
        let team = team.clone();
        let wf_todo = wf_todo.clone();
        let wf_prog = wf_prog.clone();
        let cycle1 = cycle1.clone();
        let cycle2 = cycle2.clone();
        let issue = issue.clone();
        let cust = cust.clone();
        let req = req.clone();
        Box::pin(async move {
            sqlx::query(r#"INSERT INTO "Workspace" ("id","name","slug","updatedAt") VALUES (?,'W','w',?)"#)
                .bind(&ws).bind(now).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "User" ("id","email","updatedAt") VALUES (?,'u@v.dev',?)"#)
                .bind(&user).bind(now).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "Team" ("id","name","slug","workspaceId","updatedAt") VALUES (?,'T','t',?,?)"#)
                .bind(&team).bind(&ws).bind(now).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "WorkflowStatus" ("id","teamId","key","name","type","position") VALUES (?,?,'todo','Todo','unstarted',1)"#)
                .bind(&wf_todo).bind(&team).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "WorkflowStatus" ("id","teamId","key","name","type","position") VALUES (?,?,'prog','In Progress','started',2)"#)
                .bind(&wf_prog).bind(&team).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "Cycle" ("id","teamId","name","startDate","endDate","exceptionDates","updatedAt") VALUES (?,?,'C1',1,2,'[]',?)"#)
                .bind(&cycle1).bind(&team).bind(now).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "Cycle" ("id","teamId","name","startDate","endDate","exceptionDates","updatedAt") VALUES (?,?,'C2',3,4,'[]',?)"#)
                .bind(&cycle2).bind(&team).bind(now).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "Issue" ("id","teamId","number","title","status","workflowStatusId","cycleId","creatorId","updatedAt") VALUES (?,?,1,'I','TODO',?,?,?,?)"#)
                .bind(&issue).bind(&team).bind(&wf_todo).bind(&cycle1).bind(&user).bind(now).execute(&mut *conn).await.unwrap();

            // Trigger 1: Workflow history open + close + monotonic timestamp
            record_issue_workflow_change(conn, &issue, &team, "TODO", Some(&wf_todo), false).await?;
            record_issue_workflow_change(conn, &issue, &team, "IN_PROGRESS", Some(&wf_prog), false).await?;
            // Replaying skips
            record_issue_workflow_change(conn, &issue, &team, "DONE", None, true).await?;

            let spans: Vec<(String, i64, Option<i64>)> = sqlx::query_as(
                r#"SELECT "type","startedAt","endedAt" FROM "IssueStateHistory" WHERE "issueId" = ? ORDER BY "startedAt" ASC"#,
            )
            .bind(&issue).fetch_all(&mut *conn).await.unwrap();
            assert_eq!(spans.len(), 2);
            assert_eq!(spans[0].0, "unstarted");
            assert!(spans[0].2.is_some());
            assert_eq!(spans[1].0, "started");
            assert!(spans[1].2.is_none());
            assert!(spans[1].1 > spans[0].1);

            // Trigger 2: Cycle scope events (INSERT, estimate, status, assignee, cycle move, DELETE)
            let snap1 = CycleIssueSnapshot {
                id: issue.clone(),
                team_id: team.clone(),
                number: 1,
                cycle_id: Some(cycle1.clone()),
                estimate: "NONE".into(),
                status: "TODO".into(),
                assignee_id: None,
                archived_at: None,
                created_at: now,
                updated_at: now,
                started_at: None,
                completed_at: None,
                canceled_at: None,
            };
            record_cycle_scope_change(conn, None, Some(&snap1), &CycleScopeContext::default()).await?;

            let mut snap2 = snap1.clone();
            snap2.estimate = "THREE".into();
            snap2.status = "IN_PROGRESS".into();
            record_cycle_scope_change(conn, Some(&snap1), Some(&snap2), &CycleScopeContext::default()).await?;

            let mut snap3 = snap2.clone();
            snap3.cycle_id = Some(cycle2.clone());
            record_cycle_scope_change(
                conn,
                Some(&snap2),
                Some(&snap3),
                &CycleScopeContext { advance_id: Some("adv1".into()), ..Default::default() },
            ).await?;

            record_cycle_scope_change(conn, Some(&snap3), None, &CycleScopeContext::default()).await?;

            let kinds: Vec<(String,)> = sqlx::query_as(
                r#"SELECT "kind" FROM "CycleScopeEvent" WHERE "issueId" = ? ORDER BY rowid ASC"#,
            ).bind(&issue).fetch_all(&mut *conn).await.unwrap();
            let kind_list: Vec<&str> = kinds.iter().map(|k| k.0.as_str()).collect();
            assert_eq!(kind_list, vec!["added", "estimate", "state", "removed", "added", "removed"]);

            // Trigger 5: Customer progress link revocation
            sqlx::query(r#"INSERT INTO "Customer" ("id","teamId","name") VALUES (?,?,'Acme')"#)
                .bind(&cust).bind(&team).execute(&mut *conn).await.unwrap();
            sqlx::query(r#"INSERT INTO "CustomerRequest" ("id","customerId","issueId","body","shareDigest","shareExpiresAt") VALUES (?,?,?,'Need it','digest123',?)"#)
                .bind(&req).bind(&cust).bind(&issue).bind(now + 10_000).execute(&mut *conn).await.unwrap();
            revoke_linked_progress(conn, ProgressTarget::Issue, &issue).await?;
            let dig: (Option<String>, i64) = sqlx::query_as(
                r#"SELECT "shareDigest","revision" FROM "CustomerRequest" WHERE "id" = ?"#,
            ).bind(&req).fetch_one(&mut *conn).await.unwrap();
            assert!(dig.0.is_none());
            assert_eq!(dig.1, 1);

            // Trigger 6: FTS5 search sync (insert -> update -> remove)
            sync_search_document_fts(conn, "doc1", &team, "issue", "OldAlpha", "body").await?;
            sync_search_document_fts(conn, "doc1", &team, "issue", "NewBeta", "body").await?;
            let old_hits: (i64,) = sqlx::query_as(r#"SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'OldAlpha'"#)
                .fetch_one(&mut *conn).await.unwrap();
            let new_hits: (i64,) = sqlx::query_as(r#"SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'NewBeta'"#)
                .fetch_one(&mut *conn).await.unwrap();
            assert_eq!(old_hits.0, 0);
            assert_eq!(new_hits.0, 1);
            remove_search_document_fts(conn, "doc1").await?;
            let after_del: (i64,) = sqlx::query_as(r#"SELECT count(*) FROM "SearchDocumentFts" WHERE doc_id = 'doc1'"#)
                .fetch_one(&mut *conn).await.unwrap();
            assert_eq!(after_del.0, 0);

            Ok(())
        })
    })
    .await
    .unwrap();

    // Trigger 3: Triage clock reset pure cases
    let reset_unarchive = apply_triage_clock_reset(
        Some(100),
        "t1",
        Some(50),
        "t1",
        None,
        TriageClockFields {
            triage_at: Some(100),
            triage_elapsed_hours: 12.5,
            triage_escalated_at: Some(90),
            triage_snoozed_at: Some(80),
        },
    );
    assert_eq!(reset_unarchive.triage_elapsed_hours, 0.0);
    assert!(reset_unarchive.triage_escalated_at.is_none());
    assert!(reset_unarchive.triage_snoozed_at.is_none());
    assert!(reset_unarchive.triage_at.unwrap() > 100);

    // Trigger 4: Notification threadKey & surfacedAt
    let (tk_issue, surf1) = compute_notification_thread("n1", Some("i42"), 1000, None, None, None);
    assert_eq!(tk_issue, "issue:i42");
    assert_eq!(surf1, 1000);
    let (tk_notice, surf2) =
        compute_notification_thread("n2", None, 1000, None, Some(2500), Some(1000));
    assert_eq!(tk_notice, "notice:n2");
    assert_eq!(surf2, 2500);

    // Trigger 5b: CustomerRequest progress link clear predicate
    assert!(should_clear_progress_link(
        Some("i1"),
        Some("i2"),
        None,
        None,
        "c1",
        "c1",
        None,
        None
    ));
    assert!(should_clear_progress_link(
        Some("i1"),
        Some("i1"),
        None,
        None,
        "c1",
        "c1",
        Some(123),
        None
    ));
    assert!(!should_clear_progress_link(
        Some("i1"),
        Some("i1"),
        None,
        None,
        "c1",
        "c1",
        None,
        None
    ));
}

#[tokio::test]
async fn cancelled_writer_cannot_leak_changes_or_wake_jobs() {
    let db = Database::open_in_memory().await.unwrap();
    let writer = db.clone();
    let (started, wait) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(async move {
        let mut tx = writer.begin_write().await.unwrap();
        sqlx::query(
            "INSERT INTO SamlSeen(key,value,expiresAt) VALUES('interrupted','synthetic',1)",
        )
        .execute(tx.conn())
        .await
        .unwrap();
        tx.notify_jobs_on_commit();
        started.send(()).unwrap();
        std::future::pending::<()>().await;
        tx.commit().await.unwrap();
    });
    wait.await.unwrap();
    task.abort();
    assert!(task.await.unwrap_err().is_cancelled());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM SamlSeen")
            .fetch_one(db.reader())
            .await
            .unwrap(),
        0
    );
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(25), db.wait_for_jobs())
            .await
            .is_err()
    );
    db.begin_write().await.unwrap().commit().await.unwrap();
}
