use std::path::{Path, PathBuf};

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{Connection, Executor, SqliteConnection};
use verk_db::{Database, record_issue_workflow_change, sync_search_document_fts};
use verk_domain::{DomainError, new_id};

const INITIAL_SCHEMA: &str = include_str!("../migrations/0001_initial.sql");
const SYNTHETIC_PREVIOUS_DESKTOP_DATA: &str =
    include_str!("fixtures/synthetic_previous_desktop.sql");

struct SyntheticPreviousDesktop {
    dir: PathBuf,
    path: PathBuf,
}

impl SyntheticPreviousDesktop {
    async fn create() -> Self {
        let dir =
            std::env::temp_dir().join(format!("verk-synthetic-previous-desktop-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("verk.db");
        let mut conn = raw_connection(&path, true).await;
        conn.execute(INITIAL_SCHEMA).await.unwrap();
        conn.execute(SYNTHETIC_PREVIOUS_DESKTOP_DATA).await.unwrap();
        drop(conn);
        Self { dir, path }
    }
}

impl Drop for SyntheticPreviousDesktop {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

async fn raw_connection(path: &Path, create: bool) -> SqliteConnection {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(create)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal);
    SqliteConnection::connect_with(&options).await.unwrap()
}

async fn migration_rows(db: &Database) -> Vec<(String, String)> {
    sqlx::query_as(r#"SELECT "id", "checksum" FROM "_verk_migrations" ORDER BY "id""#)
        .fetch_all(db.reader())
        .await
        .unwrap()
}

#[tokio::test]
async fn migrations_are_checksum_pinned_and_idempotent() {
    let db = Database::open_in_memory().await.unwrap();
    let first = migration_rows(&db).await;
    assert_eq!(first.len(), 23);
    assert_eq!(first[22].0, "0023_isolated_runs");
    assert_eq!(first[6].0, "0007_workspace_membership");
    assert_eq!(first[5].0, "0006_auth_ceremonies");
    assert_eq!(first[4].0, "0005_grant_and_search_constraints");
    assert_eq!(first[3].0, "0004_reset_delivery");
    assert_eq!(first[2].0, "0003_document_collaboration");
    assert_eq!(first[0].0, "0001_initial");
    assert_eq!(first[0].1.len(), 64);
    assert_eq!(first[1].0, "0002_api_key_scopes");
    assert_eq!(first[1].1.len(), 64);

    db.migrate().await.unwrap();
    let second = migration_rows(&db).await;
    assert_eq!(first, second);
}

#[tokio::test]
async fn synthetic_previous_desktop_upgrade_preserves_data_and_runtime_behaviour() {
    let fixture = SyntheticPreviousDesktop::create().await;
    let db = Database::open(&fixture.path).await.unwrap();

    let migrations = migration_rows(&db).await;
    assert_eq!(
        migrations
            .iter()
            .map(|(id, _)| id.as_str())
            .collect::<Vec<_>>(),
        [
            "0001_initial",
            "0002_api_key_scopes",
            "0003_document_collaboration",
            "0004_reset_delivery",
            "0005_grant_and_search_constraints",
            "0006_auth_ceremonies",
            "0007_workspace_membership",
            "0008_effects_and_source_map",
            "0009_workspace_hierarchy",
            "0010_portals_reviews_extensions",
            "0011_agent_runs",
            "0012_entitlements",
            "0013_inbox_delivery",
            "0014_review_evidence",
            "0015_triage_policy",
            "0016_issue_lifecycle",
            "0017_webhook_outbox",
            "0018_reporting",
            "0019_release_deployments",
            "0020_team_access",
            "0021_linear_reconciliation",
            "0022_document_embeds",
            "0023_isolated_runs"
        ]
    );
    assert!(
        migrations.iter().all(|(_, checksum)| checksum.len() == 64),
        "the synthetic pre-checksum migration row must adopt its checksum"
    );

    let preserved: (String, String, String, i64, String) = sqlx::query_as(
        r#"
        SELECT i."title", i."description", d."title", d."revision", a."scopes"
        FROM "Issue" i
        JOIN "Document" d ON d."id" = 'fixture-document'
        JOIN "ApiKey" a ON a."id" = 'fixture-api-key'
        WHERE i."id" = 'fixture-issue'
        "#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(
        preserved,
        (
            "Preserved fixture issue".to_string(),
            "Synthetic upgrade body".to_string(),
            "Preserved fixture document".to_string(),
            4,
            r#"["*"]"#.to_string(),
        )
    );

    let original_fts_hits: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'alpha'"#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(original_fts_hits, 1);

    let rollback_error = db
        .with_write_tx(|conn| {
            Box::pin(async move {
                sqlx::query(r#"UPDATE "Issue" SET "title" = 'Rolled back title' WHERE "id" = 'fixture-issue'"#)
                    .execute(&mut *conn)
                    .await
                    .unwrap();
                record_issue_workflow_change(
                    conn,
                    "fixture-issue",
                    "fixture-team",
                    "IN_PROGRESS",
                    None,
                    false,
                )
                .await?;
                sync_search_document_fts(
                    conn,
                    "fixture-search",
                    "fixture-team",
                    "issue",
                    "Rolledbackterm",
                    "body",
                )
                .await?;
                Err::<(), _>(DomainError::Internal("synthetic rollback".to_string()))
            })
        })
        .await
        .unwrap_err();
    assert_eq!(rollback_error.to_string(), "synthetic rollback");

    let rolled_back_title: String =
        sqlx::query_scalar(r#"SELECT "title" FROM "Issue" WHERE "id" = 'fixture-issue'"#)
            .fetch_one(db.reader())
            .await
            .unwrap();
    assert_eq!(rolled_back_title, "Preserved fixture issue");
    let rolled_back_history: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "IssueStateHistory" WHERE "issueId" = 'fixture-issue'"#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(rolled_back_history, 0);
    let rolled_back_fts_hits: i64 = sqlx::query_scalar(
        r#"SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'Rolledbackterm'"#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(rolled_back_fts_hits, 0);

    db.with_write_tx(|conn| {
        Box::pin(async move {
            record_issue_workflow_change(
                conn,
                "fixture-issue",
                "fixture-team",
                "IN_PROGRESS",
                None,
                false,
            )
            .await?;
            sync_search_document_fts(
                conn,
                "fixture-search",
                "fixture-team",
                "issue",
                "Upgraded searchable beta",
                "Synthetic searchable body",
            )
            .await?;
            Ok(())
        })
    })
    .await
    .unwrap();

    let history: (String, String, Option<i64>) = sqlx::query_as(
        r#"
        SELECT "name", "type", "endedAt"
        FROM "IssueStateHistory"
        WHERE "issueId" = 'fixture-issue'
        "#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(
        history,
        ("IN_PROGRESS".to_string(), "started".to_string(), None)
    );

    let fts_hits: (i64, i64) = sqlx::query_as(
        r#"
        SELECT
          (SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'alpha'),
          (SELECT count(*) FROM "SearchDocumentFts" WHERE "SearchDocumentFts" MATCH 'beta')
        "#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(fts_hits, (0, 1));

    let before_rerun = migration_rows(&db).await;
    db.migrate().await.unwrap();
    assert_eq!(migration_rows(&db).await, before_rerun);
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            r#"SELECT count(*) FROM "Issue" WHERE "id" = 'fixture-issue'"#
        )
        .fetch_one(db.reader())
        .await
        .unwrap(),
        1
    );
}

#[tokio::test]
async fn synthetic_previous_desktop_upgrade_survives_wal_reopen() {
    let fixture = SyntheticPreviousDesktop::create().await;
    {
        let db = Database::open(&fixture.path).await.unwrap();
        sqlx::query("PRAGMA wal_autocheckpoint = 0")
            .execute(db.writer())
            .await
            .unwrap();
        db.with_write_tx(|conn| {
            Box::pin(async move {
                sqlx::query(
                    r#"UPDATE "Document" SET "body" = 'Committed in WAL', "revision" = 5 WHERE "id" = 'fixture-document'"#,
                )
                .execute(&mut *conn)
                .await
                .unwrap();
                Ok(())
            })
        })
        .await
        .unwrap();
        let wal_path = fixture.path.with_extension("db-wal");
        assert!(
            std::fs::metadata(wal_path).unwrap().len() > 0,
            "the committed upgrade write must be present in WAL before reopen"
        );
    }

    let reopened = Database::open(&fixture.path).await.unwrap();
    let document: (String, i64) = sqlx::query_as(
        r#"SELECT "body", "revision" FROM "Document" WHERE "id" = 'fixture-document'"#,
    )
    .fetch_one(reopened.reader())
    .await
    .unwrap();
    assert_eq!(document, ("Committed in WAL".to_string(), 5));
    let integrity = reopened.verify_integrity().await.unwrap();
    assert!(integrity.ok, "{}", integrity.integrity_check);
}

#[tokio::test]
async fn corrupt_database_is_refused() {
    let dir = std::env::temp_dir().join(format!("verk-corrupt-migration-test-{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("verk.db");
    std::fs::write(&path, b"QA-003 deterministic non-SQLite corruption").unwrap();

    let result = Database::open(&path).await;
    assert!(
        result.is_err(),
        "a corrupt SQLite file must not be recreated or accepted"
    );
    assert_eq!(
        std::fs::read(&path).unwrap(),
        b"QA-003 deterministic non-SQLite corruption",
        "refusal must not overwrite the corrupt input"
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn modified_or_future_migration_state_is_rejected() {
    let db = Database::open_in_memory().await.unwrap();
    sqlx::query(
        r#"UPDATE "_verk_migrations" SET "checksum" = 'tampered' WHERE "id" = '0001_initial'"#,
    )
    .execute(db.writer())
    .await
    .unwrap();
    let error = db.migrate().await.unwrap_err().to_string();
    assert!(error.contains("has been modified"), "{error}");

    sqlx::query(r#"UPDATE "_verk_migrations" SET "checksum" = NULL WHERE "id" = '0001_initial'"#)
        .execute(db.writer())
        .await
        .unwrap();
    sqlx::query(
        r#"INSERT INTO "_verk_migrations" ("id", "appliedAt", "checksum") VALUES ('9999_future', 0, 'x')"#,
    )
    .execute(db.writer())
    .await
    .unwrap();
    let error = db.migrate().await.unwrap_err().to_string();
    assert!(error.contains("unknown migration 9999_future"), "{error}");
}

#[tokio::test]
async fn synthetic_previous_desktop_with_future_schema_is_refused_on_open() {
    let fixture = SyntheticPreviousDesktop::create().await;
    let mut conn = raw_connection(&fixture.path, false).await;
    sqlx::query(
        r#"INSERT INTO "_verk_migrations" ("id", "appliedAt") VALUES ('9999_future', 1700000000001)"#,
    )
    .execute(&mut conn)
    .await
    .unwrap();
    drop(conn);

    let result = Database::open(&fixture.path).await;
    let error = match result {
        Ok(_) => panic!("a database from a future schema must be refused"),
        Err(error) => error.to_string(),
    };
    assert!(error.contains("unknown migration 9999_future"), "{error}");

    let mut conn = raw_connection(&fixture.path, false).await;
    let issue_title: String =
        sqlx::query_scalar(r#"SELECT "title" FROM "Issue" WHERE "id" = 'fixture-issue'"#)
            .fetch_one(&mut conn)
            .await
            .unwrap();
    assert_eq!(issue_title, "Preserved fixture issue");
}

#[tokio::test]
async fn grant_upgrade_preserves_capabilities_and_releases_deleted_workspace_links() {
    let fixture = SyntheticPreviousDesktop::create().await;
    let mut conn = raw_connection(&fixture.path, false).await;
    conn.execute(r#"
        INSERT INTO "Workspace" ("id","name","slug","updatedAt") VALUES ('link','Linked','linked',1);
        INSERT INTO "KnowledgeSpace" ("id","workspaceId","name","slug","updatedAt")
          VALUES ('space','fixture-workspace','Notes','notes',1);
        INSERT INTO "KnowledgeSpaceGrant" ("id","spaceId","workspaceId","subjectType","subjectId","capability","grantedById")
          VALUES ('sg','space','link','USER','fixture-user','COMMENT','fixture-user');
        INSERT INTO "DocumentGrant" ("id","documentId","workspaceId","subjectType","subjectId","capability","grantedById")
          VALUES ('dg','fixture-document','link','USER','fixture-user','EDIT','fixture-user');
    "#).await.unwrap();
    drop(conn);
    let db = Database::open(&fixture.path).await.unwrap();
    let grants = || {
        sqlx::query_as::<_, (String, String, Option<String>)>(
            r#"
        SELECT "id","capability","workspaceId" FROM "KnowledgeSpaceGrant"
        UNION ALL SELECT "id","capability","workspaceId" FROM "DocumentGrant" ORDER BY "id"
    "#,
        )
        .fetch_all(db.reader())
    };
    let mut before = grants().await.unwrap();
    assert_eq!(
        before,
        vec![
            ("dg".into(), "EDIT".into(), Some("link".into())),
            ("sg".into(), "COMMENT".into(), Some("link".into()))
        ]
    );
    let mut tx = db.begin_write().await.unwrap();
    sqlx::query(r#"DELETE FROM "Workspace" WHERE "id"='link'"#)
        .execute(tx.conn())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    for row in &mut before {
        row.2 = None;
    }
    assert_eq!(grants().await.unwrap(), before);
    let key: String =
        sqlx::query_scalar("SELECT name FROM pragma_index_info('SearchDocument_title_idx')")
            .fetch_one(db.reader())
            .await
            .unwrap();
    assert_eq!(key, "title");
    assert!(
        sqlx::query("PRAGMA foreign_key_check")
            .fetch_all(db.reader())
            .await
            .unwrap()
            .is_empty()
    );
}

#[tokio::test]
async fn receipts_survive_restart_and_are_isolated_by_workspace() {
    let fixture = SyntheticPreviousDesktop::create().await;
    let db = Database::open(&fixture.path).await.unwrap();
    let insert = "INSERT INTO EffectReceipt(id,workspaceId,effectKind,dedupeKey,createdAt,updatedAt) VALUES(?,?,'email_intake','same-message',1,1)";
    let mut tx = db.begin_write().await.unwrap();
    sqlx::query(insert)
        .bind("rolled-back")
        .bind("fixture-workspace")
        .execute(tx.conn())
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    let mut tx = db.begin_write().await.unwrap();
    sqlx::query(
        "INSERT INTO Workspace(id,name,slug,updatedAt) VALUES('second','Second','second',1)",
    )
    .execute(tx.conn())
    .await
    .unwrap();
    for workspace in ["fixture-workspace", "second"] {
        sqlx::query(insert)
            .bind(workspace)
            .bind(workspace)
            .execute(tx.conn())
            .await
            .unwrap();
    }
    tx.commit().await.unwrap();
    db.checkpoint_wal().await.unwrap();
    drop(db);
    let reopened = Database::open(&fixture.path).await.unwrap();
    let mut tx = reopened.begin_write().await.unwrap();
    let err = sqlx::query(insert)
        .bind("duplicate")
        .bind("fixture-workspace")
        .execute(tx.conn())
        .await
        .unwrap_err();
    assert!(err.as_database_error().unwrap().is_unique_violation());
    tx.rollback().await.unwrap();
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM EffectReceipt")
            .fetch_one(reopened.reader())
            .await
            .unwrap(),
        2
    );
    reopened.verify_integrity().await.unwrap();
}
