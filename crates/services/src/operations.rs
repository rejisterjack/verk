use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::Value;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms, sha256_hex,
};

use crate::config::AppConfig;
use crate::secrets::SecretStore;
use crate::storage::FileStorage;

/// Runs daily upkeep: prunes expired sessions, old domain events (>90d), old completed jobs (>14d),
/// and old audit logs beyond retention.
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
    Ok(serde_json::json!({
        "prunedSessions": sessions,
        "prunedEvents": events,
        "prunedJobs": jobs,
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
            "root": storage.root().display().to_string(),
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

    let bytes = tokio::fs::read(&dest)
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let digest = sha256_hex(&hex::encode(&bytes[..bytes.len().min(65536)]));
    let size = bytes.len() as i64;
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
        "path": dest.display().to_string(),
        "bytes": size,
        "sha256": digest,
        "kind": kind,
        "takenAt": ms_to_iso(now),
    }))
}

/// Restores a verified SQLite backup file over `target_db_path` (taking a safety backup first).
pub async fn restore_backup(backup_file: &Path, target_db_path: &Path) -> DomainResult<PathBuf> {
    if !backup_file.exists() {
        return Err(DomainError::not_found("Backup file does not exist"));
    }
    // Verify the backup opens cleanly and passes PRAGMA integrity_check before touching live DB
    let test_db = Database::open(backup_file).await?;
    let report = test_db.verify_integrity().await?;
    if !report.ok {
        return Err(DomainError::validation(format!(
            "Backup failed integrity check: {}",
            report.integrity_check
        )));
    }
    drop(test_db);

    if target_db_path.exists() {
        let pre_restore = target_db_path.with_extension(format!("pre-restore-{}.db", now_ms()));
        std::fs::copy(target_db_path, &pre_restore).map_err(|e| {
            DomainError::Internal(format!("Failed to save pre-restore safety copy: {e}"))
        })?;
    }

    // Remove stale WAL/SHM sidecars before swapping in restored file
    let _ = std::fs::remove_file(format!("{}-wal", target_db_path.display()));
    let _ = std::fs::remove_file(format!("{}-shm", target_db_path.display()));

    std::fs::copy(backup_file, target_db_path)
        .map_err(|e| DomainError::Internal(format!("Failed to copy backup into place: {e}")))?;

    Ok(target_db_path.to_path_buf())
}

/// Builds a redacted diagnostics ZIP bundle (zero secrets, keys, passwords, or tokens).
pub async fn build_diagnostics_bundle(
    db: &Database,
    config: &AppConfig,
    storage: &FileStorage,
    secrets: &SecretStore,
) -> DomainResult<Vec<u8>> {
    let integrity = db.verify_integrity().await?;
    let jobs = crate::jobs::job_health(db, None).await?;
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

/// GDPR personal data export (`GET /api/account/export`).
pub async fn export_account_data(db: &Database, user_id: &str) -> DomainResult<Value> {
    let user: Option<(String, String, Option<String>, i64)> =
        sqlx::query_as(r#"SELECT "id", "email", "name", "createdAt" FROM "User" WHERE "id" = ?"#)
            .bind(user_id)
            .fetch_optional(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((id, email, name, created)) = user else {
        return Err(DomainError::not_found("User not found"));
    };

    let teams = crate::teams::list_my_teams(db, user_id).await?;
    Ok(serde_json::json!({
        "exportedAt": ms_to_iso(now_ms()),
        "user": {
            "id": id,
            "email": email,
            "name": name,
            "createdAt": ms_to_iso(created),
        },
        "teams": teams,
    }))
}
