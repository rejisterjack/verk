use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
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
        .map(|r| r.rows_affected())
        .unwrap_or(0);

    let event_cutoff = now - 90 * 86_400_000;
    let events = sqlx::query(r#"DELETE FROM "DomainEvent" WHERE "createdAt" < ?"#)
        .bind(event_cutoff)
        .execute(tx.conn())
        .await
        .map(|r| r.rows_affected())
        .unwrap_or(0);

    let job_cutoff = now - 14 * 86_400_000;
    let jobs = sqlx::query(
        r#"DELETE FROM "BackgroundJob" WHERE "status" = 'completed' AND "updatedAt" < ?"#,
    )
    .bind(job_cutoff)
    .execute(tx.conn())
    .await
    .map(|r| r.rows_affected())
    .unwrap_or(0);

    tx.commit().await?;
    let retention = crate::governance::enforce_retention(db, now).await?;
    Ok(serde_json::json!({
        "prunedSessions": sessions,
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
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .map_err(|_| DomainError::validation("Backup is not a readable SQLite database"))?;

    let integrity: (String,) = sqlx::query_as("PRAGMA integrity_check")
        .fetch_one(&pool)
        .await
        .map_err(|_| DomainError::validation("Backup integrity verification failed"))?;
    let foreign_key_violations: Vec<(String, i64, String, i64)> =
        sqlx::query_as("PRAGMA foreign_key_check")
            .fetch_all(&pool)
            .await
            .map_err(|_| DomainError::validation("Backup foreign-key verification failed"))?;
    pool.close().await;

    if integrity.0 != "ok" || !foreign_key_violations.is_empty() {
        return Err(DomainError::validation(format!(
            "Backup failed integrity check: {} foreign-key violation(s)",
            foreign_key_violations.len()
        )));
    }
    Ok(())
}

/// Verifies a backup read-only and stages it at a new path for an offline restore.
/// Existing database files are never replaced by a running process.
pub async fn restore_backup(backup_file: &Path, target_db_path: &Path) -> DomainResult<PathBuf> {
    if !backup_file.is_file() {
        return Err(DomainError::not_found("Backup file does not exist"));
    }
    verify_backup_read_only(backup_file).await?;

    if target_db_path.exists() {
        return Err(DomainError::conflict(
            "Refusing to overwrite an existing database; restore must be staged offline",
            None,
        ));
    }

    std::fs::copy(backup_file, target_db_path)
        .map_err(|_| DomainError::Internal("Failed to stage verified backup".to_string()))?;

    Ok(target_db_path.to_path_buf())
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
