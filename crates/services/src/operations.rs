use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Connection, SqliteConnection};
use tokio::io::AsyncReadExt;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::config::AppConfig;
use crate::secrets::SecretStore;
use crate::storage::FileStorage;

/// Runs daily upkeep: prunes expired sessions, old domain events (>90d), old completed jobs (>14d),
/// and records covered by workspace retention policies when no recovery hold applies.
pub async fn run_daily_maintenance(db: &Database) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let sessions = sqlx::query(r#"DELETE FROM "Session" WHERE "expires" < ?"#)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(format!("Failed to prune expired sessions: {e}")))?
        .rows_affected();

    let event_cutoff = now - 90 * 86_400_000;
    let events = sqlx::query(r#"DELETE FROM "DomainEvent" WHERE "createdAt" < ?"#)
        .bind(event_cutoff)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(format!("Failed to prune old domain events: {e}")))?
        .rows_affected();

    let job_cutoff = now - 14 * 86_400_000;
    let jobs = sqlx::query(
        r#"DELETE FROM "BackgroundJob" WHERE "status" = 'completed' AND "updatedAt" < ?"#,
    )
    .bind(job_cutoff)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to prune completed jobs: {e}")))?
    .rows_affected();

    tx.commit().await?;
    let retention = crate::governance::enforce_retention(db, now).await?;
    let issues = crate::issues::lifecycle::run(db, now).await?;
    Ok(serde_json::json!({
        "prunedSessions": sessions,
        "issuesUpdated":issues,
        "prunedEvents": events,
        "prunedJobs": jobs,
        "prunedImportRuns": retention["prunedImportRuns"],
        "heldWorkspaces": retention["heldWorkspaces"],
    }))
}

/// Admin diagnostics report (`GET /api/teams/{teamId}/diagnostics`). Never exposes credential values.
pub async fn team_diagnostics(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    secrets: &SecretStore,
    actor: &TeamActor,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let integrity = db.verify_integrity().await?;
    let jobs = crate::jobs::job_health(db, Some(&actor.team_id)).await?;

    let webhook_failures: (i64,) = sqlx::query_as(
        r#"SELECT count(*) FROM "WebhookDelivery" WHERE "teamId" = ? AND "status" = 'failed'"#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .unwrap_or((0,));

    let handler_failures: (i64,) =
        sqlx::query_as(r#"SELECT count(*) FROM "EventHandlerRun" WHERE "teamId" = ? AND "ok" = 0"#)
            .bind(&actor.team_id)
            .fetch_one(db.reader())
            .await
            .unwrap_or((0,));

    Ok(serde_json::json!({
        "runtime": "verk-desktop-rust",
        "version": env!("CARGO_PKG_VERSION"),
        "database": integrity,
        "jobs": jobs,
        "webhooks": { "failedDeliveries": webhook_failures.0 },
        "eventHandlers": { "recentFailures": handler_failures.0 },
        "storage": {
            "bytes": storage.total_bytes(),
        },
        "security": {
            "bindHost": config.host,
            "port": config.port,
            "keyringAvailable": secrets.keyring_available(),
            "webhookAllowPrivate": config.webhook_allow_private,
        },
        "surfaces": {
            "phases": config.phases_enabled,
            "knowledgeWorkspace": config.knowledge_workspace_enabled,
            "agentContext": config.agent_context_enabled,
            "publicSharing": config.public_sharing_enabled,
        },
    }))
}

/// Creates a hot SQLite backup in `<backups_dir>/verk-backup-<timestamp>.db` and records its SHA-256.
pub async fn create_backup(db: &Database, backups_dir: &Path, kind: &str) -> DomainResult<Value> {
    let now = now_ms();
    let filename = format!("verk-backup-{kind}-{now}.db");
    let dest = backups_dir.join(&filename);
    db.backup_to(&dest).await?;
    verify_backup_read_only(&dest).await?;

    let mut file = tokio::fs::File::open(&dest)
        .await
        .map_err(|_| DomainError::Internal("Failed to read completed backup".to_string()))?;
    let size = file
        .metadata()
        .await
        .map_err(|_| DomainError::Internal("Failed to inspect completed backup".to_string()))?
        .len() as i64;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .await
            .map_err(|_| DomainError::Internal("Failed to hash completed backup".to_string()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let digest = hex::encode(hasher.finalize());
    let id = new_id();
    let manifest = serde_json::json!({
        "filename": filename,
        "version": env!("CARGO_PKG_VERSION"),
        "kind": kind,
        "takenAt": ms_to_iso(now),
    });

    if let Ok(mut tx) = db.begin_write().await {
        let _ = sqlx::query(
            r#"
            INSERT OR IGNORE INTO "BackupRecord"
                ("id", "sha256", "bytes", "takenAt", "kind", "manifest", "createdAt")
            VALUES (?, ?, ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&id)
        .bind(&digest)
        .bind(size)
        .bind(now)
        .bind(kind)
        .bind(manifest.to_string())
        .bind(now)
        .execute(tx.conn())
        .await;
        let _ = tx.commit().await;
    }

    Ok(serde_json::json!({
        "id": id,
        "filename": filename,
        "bytes": size,
        "sha256": digest,
        "kind": kind,
        "takenAt": ms_to_iso(now),
    }))
}

async fn verify_backup_read_only(backup_file: &Path) -> DomainResult<()> {
    let options = SqliteConnectOptions::new()
        .filename(backup_file)
        .create_if_missing(false)
        .read_only(true)
        .immutable(true);
    let mut connection = SqliteConnection::connect_with(&options)
        .await
        .map_err(|_| DomainError::validation("Backup is not a readable SQLite database"))?;
    let verification = async {
        let integrity: (String,) = sqlx::query_as("PRAGMA integrity_check")
            .fetch_one(&mut connection)
            .await
            .map_err(|_| DomainError::validation("Backup integrity verification failed"))?;
        let foreign_key_violations: Vec<(String, i64, String, i64)> =
            sqlx::query_as("PRAGMA foreign_key_check")
                .fetch_all(&mut connection)
                .await
                .map_err(|_| DomainError::validation("Backup foreign-key verification failed"))?;
        let schema: i64 = sqlx::query_scalar(
            r#"SELECT count(*) FROM "_verk_migrations" WHERE "id" = '0001_initial'"#,
        )
        .fetch_one(&mut connection)
        .await
        .map_err(|_| DomainError::validation("Not a Verk backup"))?;

        if schema != 1 {
            return Err(DomainError::validation("Missing Verk schema"));
        }

        if integrity.0 != "ok" || !foreign_key_violations.is_empty() {
            return Err(DomainError::validation(format!(
                "Backup failed integrity check: {} foreign-key violation(s)",
                foreign_key_violations.len()
            )));
        }
        Ok(())
    }
    .await;
    // Windows blocks rename/removal until SQLite has released its file handle, even
    // when verification failed early on a corrupt or unrelated database.
    connection
        .close()
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    verification
}

/// Verifies a backup read-only and stages it at a new path for an offline restore.
/// Existing database files are never replaced by a running process.
pub async fn restore_backup(backup_file: &Path, target_db_path: &Path) -> DomainResult<PathBuf> {
    if !backup_file.is_file() {
        return Err(DomainError::not_found("Backup file does not exist"));
    }
    verify_backup_read_only(backup_file).await?;

    // Publish only a complete, verified file, and never replace another pending request.
    let temporary = append_path_suffix(target_db_path, &format!(".staging-{}", new_id()));
    let result = async {
        let mut source =
            std::fs::File::open(backup_file).map_err(|e| DomainError::Internal(e.to_string()))?;
        let mut dest = std::fs::File::create_new(&temporary)
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        std::io::copy(&mut source, &mut dest)
            .and_then(|_| dest.sync_all())
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        drop(dest);
        verify_backup_read_only(&temporary).await?;
        std::fs::hard_link(&temporary, target_db_path).map_err(|error| {
            if error.kind() == std::io::ErrorKind::AlreadyExists {
                DomainError::conflict("Restore target already exists", None)
            } else {
                DomainError::Internal(format!("Could not stage restore: {error}"))
            }
        })?;
        Ok(target_db_path.to_path_buf())
    }
    .await;
    let _ = std::fs::remove_file(temporary);
    result
}

/// Read the old schema including committed WAL frames, without opening the migrator.
pub async fn snapshot_before_upgrade(path: &Path, backups: &Path) -> DomainResult<PathBuf> {
    let _guard = Database::lock_offline(path)?;
    std::fs::create_dir_all(backups).map_err(|e| DomainError::Internal(e.to_string()))?;
    let destination = backups.join(format!(
        "verk-backup-pre-upgrade-{}-{}.db",
        now_ms(),
        new_id()
    ));
    let temporary = destination.with_extension("staging");
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(
            SqliteConnectOptions::new()
                .filename(path)
                .read_only(true)
                .create_if_missing(false),
        )
        .await
        .map_err(|e| DomainError::Internal(format!("Cannot open previous database: {e}")))?;
    let result = sqlx::query("VACUUM INTO ?")
        .bind(temporary.to_string_lossy().as_ref())
        .execute(&pool)
        .await;
    pool.close().await;
    result.map_err(|e| DomainError::Internal(format!("Pre-upgrade snapshot failed: {e}")))?;
    verify_backup_read_only(&temporary).await?;
    std::fs::rename(&temporary, &destination).map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(destination)
}

fn append_path_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut value = path.as_os_str().to_os_string();
    value.push(suffix);
    PathBuf::from(value)
}

pub fn pending_restore_path(db_path: &Path) -> PathBuf {
    append_path_suffix(db_path, ".restore-pending")
}

/// Applies a previously verified restore before SQLite is opened by this process.
pub async fn apply_pending_restore(db_path: &Path) -> Result<Option<PathBuf>, String> {
    let pending = pending_restore_path(db_path);
    if !pending.try_exists().map_err(|e| e.to_string())? {
        return Ok(None);
    }
    let _guard = Database::lock_offline(db_path).map_err(|e| e.to_string())?;
    activate_pending(db_path, &pending).await
}

pub async fn restore_offline(backup: &Path, db_path: &Path) -> Result<Option<PathBuf>, String> {
    let _guard = Database::lock_offline(db_path).map_err(|e| e.to_string())?;
    let pending = pending_restore_path(db_path);
    restore_backup(backup, &pending)
        .await
        .map_err(|e| e.to_string())?;
    activate_pending(db_path, &pending).await
}

async fn activate_pending(db_path: &Path, pending: &Path) -> Result<Option<PathBuf>, String> {
    if pending.is_symlink() || !pending.is_file() {
        return Err("Pending restore is not a regular file".to_string());
    }

    verify_backup_read_only(pending)
        .await
        .map_err(|e| e.to_string())?;
    let timestamp = format!("{}-{}", now_ms(), new_id());
    let safety = append_path_suffix(db_path, &format!(".pre-rollback-{timestamp}"));
    let mut files = Vec::new();
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let source = append_path_suffix(db_path, suffix);
        match source.symlink_metadata() {
            Ok(meta) if meta.is_file() => files.push((source, append_path_suffix(&safety, suffix))),
            Ok(_) => return Err("Database or sidecar is not a regular file".into()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(e.to_string()),
        }
    }
    let mut moved = Vec::new();
    for (source, target) in files {
        if let Err(error) = std::fs::rename(&source, &target) {
            for (original, backup) in moved.iter().rev() {
                let _ = std::fs::rename(backup, original);
            }
            return Err(format!(
                "Could not preserve current database before restore: {error}"
            ));
        }
        moved.push((source, target));
    }

    if let Err(error) = std::fs::rename(pending, db_path) {
        for (original, backup) in moved.iter().rev() {
            let _ = std::fs::rename(backup, original);
        }
        return Err(format!("Could not activate pending restore: {error}"));
    }
    Ok(moved.first().map(|(_, backup)| backup.clone()))
}

/// Builds a redacted diagnostics ZIP bundle (zero secrets, keys, passwords, or tokens).
pub async fn build_diagnostics_bundle(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    secrets: &SecretStore,
) -> DomainResult<Vec<u8>> {
    build_diagnostics_bundle_for_team(db, config, storage, secrets, None).await
}

/// Builds a diagnostics bundle limited to the team visible to an authenticated team admin.
pub async fn build_team_diagnostics_bundle(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    secrets: &SecretStore,
    actor: &TeamActor,
) -> DomainResult<Vec<u8>> {
    assert_role(actor.role, Role::Admin)?;
    build_diagnostics_bundle_for_team(db, config, storage, secrets, Some(&actor.team_id)).await
}

async fn build_diagnostics_bundle_for_team(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    secrets: &SecretStore,
    team_id: Option<&str>,
) -> DomainResult<Vec<u8>> {
    let integrity = db.verify_integrity().await?;
    let jobs = crate::jobs::job_health(db, team_id).await?;
    let summary = serde_json::json!({
        "generatedAt": ms_to_iso(now_ms()),
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "database": integrity,
        "jobs": jobs,
        "storageBytes": storage.total_bytes(),
        "keyringAvailable": secrets.keyring_available(),
        "port": config.port,
    });

    let mut cursor = std::io::Cursor::new(Vec::new());
    {
        let mut zip = zip::ZipWriter::new(&mut cursor);
        let opts = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("diagnostics.json", opts)
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        zip.write_all(
            serde_json::to_string_pretty(&summary)
                .unwrap_or_default()
                .as_bytes(),
        )
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        zip.finish()
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    Ok(cursor.into_inner())
}
