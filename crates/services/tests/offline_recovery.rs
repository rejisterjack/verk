use std::path::PathBuf;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{Connection, Executor, SqliteConnection};
use verk_db::Database;
use verk_services::operations::{pending_restore_path, restore_offline, snapshot_before_upgrade};
use verk_services::storage::FileStorage;

struct Scratch(PathBuf);

impl Scratch {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("verk-recovery-{}", verk_domain::new_id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tokio::test]
async fn snapshot_keeps_old_schema_and_wal_then_restore_preserves_new_database() {
    let dir = Scratch::new();
    let path = dir.0.join("old.db");
    let mut old = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal),
    )
    .await
    .unwrap();
    old.execute(include_str!("../../db/migrations/0001_initial.sql"))
        .await
        .unwrap();
    old.execute(include_str!(
        "../../db/tests/fixtures/synthetic_previous_desktop.sql"
    ))
    .await
    .unwrap();
    old.execute(r#"UPDATE "Issue" SET "title" = 'WAL edit' WHERE "id" = 'fixture-issue'"#)
        .await
        .unwrap();
    let backup = snapshot_before_upgrade(&path, &dir.0.join("backups"))
        .await
        .unwrap();
    old.close().await.unwrap();
    let mut frozen = SqliteConnection::connect_with(
        &SqliteConnectOptions::new()
            .filename(&backup)
            .immutable(true)
            .read_only(true),
    )
    .await
    .unwrap();
    let title: String =
        sqlx::query_scalar(r#"SELECT "title" FROM "Issue" WHERE "id" = 'fixture-issue'"#)
            .fetch_one(&mut frozen)
            .await
            .unwrap();
    assert_eq!(title, "WAL edit");
    let scopes: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM pragma_table_info('ApiKey') WHERE name = 'scopes'",
    )
    .fetch_one(&mut frozen)
    .await
    .unwrap();
    assert_eq!(scopes, 0);
    frozen.close().await.unwrap();
    let live = Database::open(&path).await.unwrap();
    assert!(restore_offline(&backup, &path).await.is_err());
    assert!(!pending_restore_path(&path).exists());
    let mut tx = live.begin_write().await.unwrap();
    sqlx::query(r#"UPDATE "Issue" SET "title" = 'new edit'"#)
        .execute(tx.conn())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    live.checkpoint_wal().await.unwrap();
    drop(live);
    let safety = restore_offline(&backup, &path).await.unwrap().unwrap();
    for (file, expected) in [(&path, "WAL edit"), (&safety, "new edit")] {
        let db = Database::open(file).await.unwrap();
        let title: String =
            sqlx::query_scalar(r#"SELECT "title" FROM "Issue" WHERE "id" = 'fixture-issue'"#)
                .fetch_one(db.reader())
                .await
                .unwrap();
        assert_eq!(title, expected);
        assert!(db.verify_integrity().await.unwrap().ok);
    }
}

#[tokio::test]
async fn storage_refuses_drive_and_stream_names() {
    let dir = Scratch::new();
    let storage = FileStorage::new(dir.0.join("files")).unwrap();
    for key in [
        "C:/absolute",
        "documents/notes:stream",
        "documents/../escape",
    ] {
        assert!(storage.put(key, b"data").await.is_err());
    }
    storage
        .put("documents/nested/notes", b"data")
        .await
        .unwrap();
    assert_eq!(
        storage.get("documents/nested/notes").await.unwrap(),
        b"data"
    );
}

#[cfg(unix)]
#[tokio::test]
async fn storage_rejects_new_files_under_linked_ancestors() {
    let dir = Scratch::new();
    let storage = FileStorage::new(dir.0.join("files")).unwrap();
    std::os::unix::fs::symlink(&dir.0, storage.root().join("escape")).unwrap();
    assert!(storage.put("escape/nested/new", b"data").await.is_err());
    assert!(!dir.0.join("nested").exists());
    assert_eq!(storage.total_bytes(), 0);
}
