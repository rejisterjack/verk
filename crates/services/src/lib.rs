#![allow(clippy::type_complexity, clippy::too_many_arguments)]

pub mod agents;
pub mod auth;
pub mod config;
pub mod customers_inbox;
pub mod embeddings;
pub mod events;
pub mod federated_auth;
pub mod governance;
pub mod identity_extra;
pub mod import_export;
pub mod integrations;
pub mod issues;
pub mod issues_extra;
pub mod jobs;
pub mod knowledge;
pub mod knowledge_extra;
pub mod oauth_and_privacy;
pub mod operations;
pub mod phase4_areas1_4;
pub mod phase4_areas5_12;
pub mod phase4_completion;
pub mod phase_templates;
pub mod planning;
pub mod planning_extra;
pub mod portfolio_and_templates;
pub mod reporting;
pub mod schedules;
pub mod secrets;
pub mod skill_bundle;
pub mod storage;
pub mod teams;
pub mod views_search;
pub mod webhooks_inbound;
pub mod workflow;

use std::sync::Arc;
use verk_db::Database;
use verk_domain::DomainResult;

pub use config::AppConfig;
pub use secrets::SecretStore;
pub use storage::FileStorage;

/// Shared application state injected into Axum handlers, GraphQL resolvers, MCP tools, CLI, and Tauri.
#[derive(Clone)]
pub struct AppServices {
    pub db: Database,
    pub config: Arc<AppConfig>,
    pub storage: FileStorage,
    pub secrets: SecretStore,
}

impl AppServices {
    pub async fn initialize(config: AppConfig) -> DomainResult<Self> {
        config.ensure_dirs().map_err(|e| {
            verk_domain::DomainError::Internal(format!("Failed to create data directories: {e}"))
        })?;
        let db = Database::open(&config.db_path).await?;
        let storage = FileStorage::new(config.files_dir.clone())?;
        let secrets = SecretStore::initialize_with_data_dir(&config.data_dir);

        let services = Self {
            db,
            config: Arc::new(config),
            storage,
            secrets,
        };

        // Catch up any recurring and overdue background jobs that became due while the desktop app was closed.
        if let Err(error) = jobs::enqueue_periodic_jobs(&services.db).await {
            tracing::warn!(%error, "Startup periodic job enqueue failed");
        }
        if let Err(error) =
            jobs::run_due_jobs(&services.db, &services.config, &services.storage, 25).await
        {
            tracing::warn!(%error, "Startup background job catch-up failed");
        }

        Ok(services)
    }

    pub async fn initialize_in_memory() -> DomainResult<Self> {
        let mut config = AppConfig::from_env();
        let tmp = std::env::temp_dir().join(format!("verk-mem-{}", verk_domain::new_id()));
        config.data_dir = tmp.clone();
        config.files_dir = tmp.join("files");
        config.backups_dir = tmp.join("backups");
        config.logs_dir = tmp.join("logs");
        config.ensure_dirs().ok();
        let db = Database::open_in_memory().await?;
        let storage = FileStorage::new(config.files_dir.clone())?;
        let secrets = SecretStore::initialize();
        Ok(Self {
            db,
            config: Arc::new(config),
            storage,
            secrets,
        })
    }
}
