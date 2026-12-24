use verk_db::Database;
use verk_domain::{new_id, now_ms};

/// Phase 6 Hardening: Simulates abrupt process exit (drop without WAL checkpoint),
/// reopens the persistent SQLite database, and verifies zero lost commits,
/// `PRAGMA integrity_check = ok`, and zero foreign-key violations.
#[tokio::test]
async fn wal_crash_recovery_preserves_committed_writes_and_integrity() {
    let dir = std::env::temp_dir().join(format!("verk-crash-test-{}", new_id()));
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("verk.db");

    let ws_id = new_id();
    let now = now_ms();

    {
        let db = Database::open(&db_path).await.unwrap();
        db.with_write_tx(|conn| {
            let ws_id = ws_id.clone();
            Box::pin(async move {
                sqlx::query(
                    r#"INSERT INTO "Workspace" ("id","name","slug","updatedAt") VALUES (?,'CrashSafe','crash-safe',?)"#,
                )
                .bind(&ws_id)
                .bind(now)
                .execute(&mut *conn)
                .await
                .unwrap();
                Ok(())
            })
        })
        .await
        .unwrap();
        // Drop abruptly without calling checkpoint_wal()
    }

    // Reopen as if restarting after a crash or power loss
    let reopened = Database::open(&db_path).await.unwrap();
    let report = reopened.verify_integrity().await.unwrap();
    assert!(report.ok, "Integrity check must pass after abrupt restart");
    assert_eq!(report.foreign_key_violations, 0);

    let persisted: Option<(String,)> =
        sqlx::query_as(r#"SELECT "slug" FROM "Workspace" WHERE "id" = ?"#)
            .bind(&ws_id)
            .fetch_optional(reopened.reader())
            .await
            .unwrap();
    assert_eq!(persisted.map(|r| r.0).as_deref(), Some("crash-safe"));

    reopened.checkpoint_wal().await.unwrap();
    drop(reopened);
    let _ = std::fs::remove_dir_all(&dir);
}
