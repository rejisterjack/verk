#![allow(clippy::type_complexity, clippy::too_many_arguments)]

pub mod agents;
pub mod auth;
pub mod backup;
pub mod capacity;
pub mod cloud;
pub mod config;
pub mod connectors;
pub mod customers_inbox;
pub mod dashboards;
pub mod delegation;
pub mod delivery;
pub mod deployments;
pub mod embeddings;
pub mod entitlements;
pub mod events;
pub mod federated_auth;
pub mod github;
pub mod google;
pub mod governance;
pub mod identity_extra;
pub mod import_export;
pub mod integrations;
pub mod isolated_runs;
pub mod issues;
pub mod issues_extra;
pub mod jobs;
pub mod knowledge;
pub mod knowledge_extra;
pub mod mcp_hosts;
pub mod memory;
pub mod model_gateway;
pub mod oauth_and_privacy;
pub mod operations;
mod passkeys;
pub mod personal;
pub mod phase4_areas1_4;
pub mod phase4_areas5_12;
pub mod phase4_completion;
pub mod phase_templates;
pub mod planning;
pub mod planning_extra;
pub mod portfolio_and_templates;
pub mod reporting;
pub mod requests;
pub mod reviews;
pub mod schedules;
mod scim;
pub mod scm;
pub mod secrets;
pub mod skill_bundle;
pub mod storage;
pub mod team_access;
pub mod teams;
pub mod today;
pub mod triage;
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
    pub async fn initialize_operator(config: AppConfig) -> DomainResult<Self> {
        config.ensure_dirs().map_err(|e| {
            verk_domain::DomainError::Internal(format!("Failed to create data directories: {e}"))
        })?;
        cloud::operator(config).await
    }

    pub async fn initialize_test() -> DomainResult<Self> {
        let mut config = AppConfig::from_env();
        let tmp = std::env::temp_dir().join(format!("verk-mem-{}", verk_domain::new_id()));
        config.data_dir = tmp.clone();

        config.backups_dir = tmp.join("backups");
        config.logs_dir = tmp.join("logs");
        config.ensure_dirs().ok();
        let db = Database::isolated_test().await?;
        let secrets = SecretStore::initialize();
        // Playwright reads reset deliveries from its disposable schema. Only the
        // debug test harness shares its mailbox key with the browser test runner.
        #[cfg(debug_assertions)]
        let secrets = match std::env::var("VERK_E2E_MAILBOX_KEY") {
            Ok(key) if !key.is_empty() && std::env::var_os("VERK_E2E_DATA_DIR").is_some() => {
                SecretStore::from_secret(key)
            }
            _ => secrets,
        };
        let storage = FileStorage::new(
            db.clone(),
            Arc::new(object_store::memory::InMemory::new()),
            "test",
            secrets.clone(),
        );
        Ok(Self {
            db,
            config: Arc::new(config),
            storage,
            secrets,
        })
    }
}
