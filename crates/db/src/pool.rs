use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{Executor, SqliteConnection, SqlitePool};
use tokio::sync::{Mutex, Notify, OwnedMutexGuard};
use tracing::info;
use verk_domain::{DomainError, DomainResult, now_ms};

const INITIAL_SCHEMA_SQL: &str = include_str!("../migrations/0001_initial.sql");
const API_KEY_SCOPES_SQL: &str = include_str!("../migrations/0002_api_key_scopes.sql");
const MIGRATIONS: &[Migration] = &[
    Migration {
        id: "0001_initial",
        sql: INITIAL_SCHEMA_SQL,
    },
    Migration {
        id: "0002_api_key_scopes",
        sql: API_KEY_SCOPES_SQL,
    },
    Migration {
        id: "0003_document_collaboration",
        sql: include_str!("../migrations/0003_document_collaboration.sql"),
    },
    Migration {
        id: "0004_reset_delivery",
        sql: include_str!("../migrations/0004_reset_delivery.sql"),
    },
    Migration {
        id: "0005_grant_and_search_constraints",
        sql: include_str!("../migrations/0005_grant_and_search_constraints.sql"),
    },
    Migration {
        id: "0006_auth_ceremonies",
        sql: include_str!("../migrations/0006_auth_ceremonies.sql"),
    },
    Migration {
        id: "0007_workspace_membership",
        sql: include_str!("../migrations/0007_workspace_membership.sql"),
    },
    Migration {
        id: "0008_effects_and_source_map",
        sql: include_str!("../migrations/0008_effects_and_source_map.sql"),
    },
    Migration {
        id: "0009_workspace_hierarchy",
        sql: include_str!("../migrations/0009_workspace_hierarchy.sql"),
    },
    Migration {
        id: "0010_portals_reviews_extensions",
        sql: include_str!("../migrations/0010_portals_reviews_extensions.sql"),
    },
    Migration {
        id: "0011_agent_runs",
        sql: include_str!("../migrations/0011_agent_runs.sql"),
    },
    Migration {
        id: "0012_entitlements",
        sql: include_str!("../migrations/0012_entitlements.sql"),
    },
    Migration {
        id: "0013_inbox_delivery",
        sql: include_str!("../migrations/0013_inbox_delivery.sql"),
    },
    Migration {
        id: "0014_review_evidence",
        sql: include_str!("../migrations/0014_review_evidence.sql"),
    },
    Migration {
        id: "0015_triage_policy",
        sql: include_str!("../migrations/0015_triage_policy.sql"),
    },
    Migration {
        id: "0016_issue_lifecycle",
        sql: include_str!("../migrations/0016_issue_lifecycle.sql"),
    },
    Migration {
        id: "0017_webhook_outbox",
        sql: include_str!("../migrations/0017_webhook_outbox.sql"),
    },
    Migration {
        id: "0018_reporting",
        sql: include_str!("../migrations/0018_reporting.sql"),
    },
    Migration {
        id: "0019_release_deployments",
        sql: include_str!("../migrations/0019_release_deployments.sql"),
    },
    Migration {
        id: "0020_team_access",
        sql: include_str!("../migrations/0020_team_access.sql"),
    },
    Migration {
        id: "0021_linear_reconciliation",
        sql: include_str!("../migrations/0021_linear_reconciliation.sql"),
    },
    Migration {
        id: "0022_document_embeds",
        sql: include_str!("../migrations/0022_document_embeds.sql"),
    },
    Migration {
        id: "0023_isolated_runs",
        sql: include_str!("../migrations/0023_isolated_runs.sql"),
    },
];

struct Migration {
    id: &'static str,
    sql: &'static str,
}

fn migration_checksum(sql: &str) -> String {
    format!("{:x}", Sha256::digest(sql.as_bytes()))
}

/// One-writer, many-reader SQLite database handle.
///
/// All write transactions acquire `write_lock` and start with `BEGIN IMMEDIATE`
/// on the single writer connection, matching `docs/desktop-plan.md` Phase 3 rules.
#[derive(Clone)]
pub struct Database {
    reader: SqlitePool,
    writer: SqlitePool,
    write_lock: Arc<Mutex<()>>,
    jobs_ready: Arc<Notify>,
    path: Option<PathBuf>,
    _lifetime_lock: Option<Arc<std::fs::File>>,
}

/// An active serialized SQLite write transaction (`BEGIN IMMEDIATE`).
pub struct WriteTx {
    conn: sqlx::Transaction<'static, sqlx::Sqlite>,
    _guard: OwnedMutexGuard<()>,
    jobs_ready: Arc<Notify>,
    wake_jobs: bool,
}

impl WriteTx {
    pub fn conn(&mut self) -> &mut SqliteConnection {
        &mut self.conn
    }

    /// Wake a local consumer only if the enclosing write commits.
    pub fn notify_jobs_on_commit(&mut self) {
        self.wake_jobs = true;
    }

    pub async fn commit(self) -> DomainResult<()> {
        self.conn
            .commit()
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to commit transaction: {e}")))?;
        if self.wake_jobs {
            self.jobs_ready.notify_one();
        }
        Ok(())
    }

    pub async fn rollback(self) -> DomainResult<()> {
        self.conn
            .rollback()
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to rollback transaction: {e}")))
    }
}

impl Database {
    // SQLite locking alone cannot protect a path while files are being renamed.
    // Keep a shared lock for every open database and exclude offline activation.
    fn lifetime_lock(path: &Path, exclusive: bool) -> DomainResult<std::fs::File> {
        let mut name = path.as_os_str().to_owned();
        name.push(".lock");
        let file = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(name)
            .map_err(|e| DomainError::Internal(format!("Cannot open database lock: {e}")))?;
        let result = if exclusive {
            file.try_lock()
        } else {
            file.try_lock_shared()
        };
        result.map_err(|_| {
            DomainError::conflict("Database is in use. Stop Verk before restoring.", None)
        })?;
        Ok(file)
    }

    pub fn lock_offline(path: &Path) -> DomainResult<std::fs::File> {
        Self::lifetime_lock(path, true)
    }

    /// Opens a persistent SQLite database at `db_path` (creating parent directories if needed).
    pub async fn open(db_path: &Path) -> DomainResult<Self> {
        if let Some(parent) = db_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                DomainError::Internal(format!("Failed to create database directory: {e}"))
            })?;
        }

        let lock = Self::lifetime_lock(db_path, false)?;
        let sync_mode = match std::env::var("VERK_DB_SYNC")
            .unwrap_or_else(|_| "normal".to_string())
            .to_lowercase()
            .as_str()
        {
            "full" => SqliteSynchronous::Full,
            "extra" => SqliteSynchronous::Extra,
            _ => SqliteSynchronous::Normal,
        };

        let writer_opts = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(true)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(sync_mode)
            .busy_timeout(Duration::from_secs(10));

        let writer = SqlitePoolOptions::new()
            .max_connections(1)
            .min_connections(1)
            .connect_with(writer_opts)
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to open writer pool: {e}")))?;

        let reader_opts = SqliteConnectOptions::new()
            .filename(db_path)
            .create_if_missing(false)
            .foreign_keys(true)
            .journal_mode(SqliteJournalMode::Wal)
            .synchronous(sync_mode)
            .busy_timeout(Duration::from_secs(10))
            .read_only(true);

        let reader = SqlitePoolOptions::new()
            .max_connections(8)
            .min_connections(1)
            .connect_with(reader_opts)
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to open reader pool: {e}")))?;

        let db = Self {
            reader,
            writer,
            write_lock: Arc::new(Mutex::new(())),
            jobs_ready: Arc::new(Notify::new()),
            path: Some(db_path.to_path_buf()),
            _lifetime_lock: Some(Arc::new(lock)),
        };

        db.migrate().await?;
        info!(path = %db_path.display(), "SQLite database opened and migrated");
        Ok(db)
    }

    /// Opens an in-memory SQLite database (for fast unit & concurrency tests).
    pub async fn open_in_memory() -> DomainResult<Self> {
        let opts = SqliteConnectOptions::from_str("sqlite::memory:")
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(10));

        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to open memory sqlite: {e}")))?;

        let db = Self {
            reader: pool.clone(),
            writer: pool,
            write_lock: Arc::new(Mutex::new(())),
            jobs_ready: Arc::new(Notify::new()),
            path: None,
            _lifetime_lock: None,
        };
        db.migrate().await?;
        Ok(db)
    }

    /// The durable queue remains authoritative on restart and across processes.
    pub async fn wait_for_jobs(&self) {
        self.jobs_ready.notified().await;
    }

    pub fn reader(&self) -> &SqlitePool {
        &self.reader
    }

    pub fn writer(&self) -> &SqlitePool {
        &self.writer
    }

    pub fn path(&self) -> Option<&Path> {
        self.path.as_deref()
    }

    /// Runs `f` inside a serialized `BEGIN IMMEDIATE` write transaction, committing on `Ok`
    /// and rolling back automatically on `Err`.
    pub async fn with_write_tx<F, T>(&self, f: F) -> DomainResult<T>
    where
        F: for<'c> FnOnce(
            &'c mut SqliteConnection,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = DomainResult<T>> + Send + 'c>,
        >,
    {
        let mut tx = self.begin_write().await?;
        match f(tx.conn()).await {
            Ok(val) => {
                tx.commit().await?;
                Ok(val)
            }
            Err(err) => {
                let _ = tx.rollback().await;
                Err(err)
            }
        }
    }

    /// Begins a serialized `BEGIN IMMEDIATE` write transaction.
    pub async fn begin_write(&self) -> DomainResult<WriteTx> {
        let guard = self.write_lock.clone().lock_owned().await;
        // SQLx queues rollback on drop before releasing the connection, even
        // on early returns, panic or cancellation. Readers may share this pool.
        let conn = self
            .writer
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to BEGIN IMMEDIATE: {e}")))?;

        Ok(WriteTx {
            conn,
            _guard: guard,
            jobs_ready: self.jobs_ready.clone(),
            wake_jobs: false,
        })
    }

    /// Applies embedded additive migrations if not yet applied.
    pub async fn migrate(&self) -> DomainResult<()> {
        let _guard = self.write_lock.lock().await;
        let mut conn =
            self.writer.acquire().await.map_err(|e| {
                DomainError::Internal(format!("Failed to acquire migration conn: {e}"))
            })?;

        sqlx::query(
            r#"
            CREATE TABLE IF NOT EXISTS "_verk_migrations" (
                "id" TEXT NOT NULL PRIMARY KEY,
                "appliedAt" INTEGER NOT NULL,
                "checksum" TEXT
            )
            "#,
        )
        .execute(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(format!("Failed to create migrations table: {e}")))?;

        let has_checksum: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM pragma_table_info('_verk_migrations') WHERE name = 'checksum'"#,
        )
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if has_checksum == 0 {
            sqlx::query(r#"ALTER TABLE "_verk_migrations" ADD COLUMN "checksum" TEXT"#)
                .execute(&mut *conn)
                .await
                .map_err(|e| {
                    DomainError::Internal(format!("Failed to add migration checksums: {e}"))
                })?;
        }

        let applied: Vec<(String, Option<String>)> =
            sqlx::query_as(r#"SELECT "id", "checksum" FROM "_verk_migrations" ORDER BY "id""#)
                .fetch_all(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
        for (id, _) in &applied {
            if !MIGRATIONS.iter().any(|migration| migration.id == id) {
                return Err(DomainError::Internal(format!(
                    "Database contains unknown migration {id}; this application may be older than the database"
                )));
            }
        }

        for migration in MIGRATIONS {
            let checksum = migration_checksum(migration.sql);
            if let Some((_, recorded)) = applied.iter().find(|(id, _)| id == migration.id) {
                if let Some(recorded) = recorded {
                    if recorded != &checksum {
                        return Err(DomainError::Internal(format!(
                            "Applied migration {} has been modified",
                            migration.id
                        )));
                    }
                } else {
                    // Databases created before checksum support adopt the immutable baseline once.
                    sqlx::query(r#"UPDATE "_verk_migrations" SET "checksum" = ? WHERE "id" = ?"#)
                        .bind(&checksum)
                        .bind(migration.id)
                        .execute(&mut *conn)
                        .await
                        .map_err(|e| DomainError::Internal(e.to_string()))?;
                }
                continue;
            }

            sqlx::query("BEGIN IMMEDIATE")
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(format!("Failed to start migration: {e}")))?;
            let result = async {
                conn.execute(migration.sql).await.map_err(|e| {
                    DomainError::Internal(format!("Failed to apply {}.sql: {e}", migration.id))
                })?;
                sqlx::query(
                    r#"INSERT INTO "_verk_migrations" ("id", "appliedAt", "checksum") VALUES (?, ?, ?)"#,
                )
                .bind(migration.id)
                .bind(now_ms())
                .bind(&checksum)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                Ok::<(), DomainError>(())
            }
            .await;
            match result {
                Ok(()) => sqlx::query("COMMIT")
                    .execute(&mut *conn)
                    .await
                    .map_err(|e| {
                        DomainError::Internal(format!("Failed to commit migration: {e}"))
                    })?,
                Err(error) => {
                    let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;
                    return Err(error);
                }
            };
        }

        Ok(())
    }

    /// Verifies SQLite structural and foreign-key integrity (Phase 6 hardening).
    pub async fn verify_integrity(&self) -> DomainResult<IntegrityReport> {
        let integrity: (String,) = sqlx::query_as("PRAGMA integrity_check")
            .fetch_one(&self.reader)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

        let fk_violations: Vec<(String, i64, String, i64)> =
            sqlx::query_as("PRAGMA foreign_key_check")
                .fetch_all(&self.reader)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;

        let table_count: (i64,) = sqlx::query_as(
            "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
        )
        .fetch_one(&self.reader)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

        Ok(IntegrityReport {
            ok: integrity.0 == "ok" && fk_violations.is_empty(),
            integrity_check: integrity.0,
            foreign_key_violations: fk_violations.len(),
            table_count: table_count.0,
        })
    }

    /// Creates a consistent hot backup using SQLite `VACUUM INTO`.
    pub async fn backup_to(&self, dest: &Path) -> DomainResult<()> {
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| DomainError::Internal(format!("Failed to create backup dir: {e}")))?;
        }
        if dest.symlink_metadata().is_ok() {
            return Err(DomainError::conflict(
                "Backup destination already exists",
                None,
            ));
        }
        let _guard = self.write_lock.lock().await;
        let dest_str = dest.to_string_lossy().replace('\'', "''");
        let sql = format!("VACUUM INTO '{dest_str}'");
        sqlx::query(&sql)
            .execute(&self.writer)
            .await
            .map_err(|e| DomainError::Internal(format!("SQLite VACUUM INTO failed: {e}")))?;
        Ok(())
    }

    /// Checkpoints WAL into the main database file (run on graceful shutdown / pre-upgrade).
    pub async fn checkpoint_wal(&self) -> DomainResult<()> {
        let _guard = self.write_lock.lock().await;
        let _ = sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)")
            .execute(&self.writer)
            .await;
        Ok(())
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub ok: bool,
    pub integrity_check: String,
    pub foreign_key_violations: usize,
    pub table_count: i64,
}
