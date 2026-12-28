use std::io::Write;

use serde_json::Value;
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, now_ms};

use crate::config::AppConfig;
use crate::secrets::SecretStore;
use crate::storage::FileStorage;

/// Runs daily upkeep: prunes expired sessions, old domain events (>90d), old completed jobs (>14d),
/// and records covered by workspace retention policies when no recovery hold applies.
pub async fn run_daily_maintenance(db: &Database) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let sessions = sqlx::query(r#"DELETE FROM "Session" WHERE "expires" < $1"#)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(format!("Failed to prune expired sessions: {e}")))?
        .rows_affected();

    let event_cutoff = now - 90 * 86_400_000;
    let events = sqlx::query(r#"DELETE FROM "DomainEvent" WHERE "createdAt" < $1"#)
        .bind(event_cutoff)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(format!("Failed to prune old domain events: {e}")))?
        .rows_affected();

    let job_cutoff = now - 14 * 86_400_000;
    let jobs = sqlx::query(
        r#"DELETE FROM "BackgroundJob" WHERE "status" = 'completed' AND "updatedAt" < $1"#,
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
    let github = crate::github::sanitized_diagnostics_summary(db, Some(&actor.team_id))
        .await
        .unwrap_or_else(|_| serde_json::json!({ "connected": false, "state": "unknown" }));
    let scm = crate::scm::sanitized_scm_diagnostics_summary(db, Some(&actor.team_id))
        .await
        .unwrap_or_else(|_| serde_json::json!({}));

    let webhook_failures: (i64,) = sqlx::query_as(
        r#"SELECT count(*) FROM "WebhookDelivery" WHERE "teamId" = $1 AND "status" = 'failed'"#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .unwrap_or((0,));

    let handler_failures: (i64,) = sqlx::query_as(
        r#"SELECT count(*) FROM "EventHandlerRun" WHERE "teamId" = $1 AND "ok" = 0"#,
    )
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
        "github": github,
        "scm": scm,
        "storage": {
            "bytes": storage.team_bytes(&actor.team_id).await?,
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
    let github = crate::github::sanitized_diagnostics_summary(db, team_id)
        .await
        .unwrap_or_else(|_| serde_json::json!({ "connected": false, "state": "unknown" }));
    let scm = crate::scm::sanitized_scm_diagnostics_summary(db, team_id)
        .await
        .unwrap_or_else(|_| serde_json::json!({}));
    let summary = serde_json::json!({
        "generatedAt": ms_to_iso(now_ms()),
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "database": integrity,
        "jobs": jobs,
        "github": github,
        "scm": scm,
        "storageBytes": match team_id { Some(team) => storage.team_bytes(team).await?, None => storage.total_bytes().await? },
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
