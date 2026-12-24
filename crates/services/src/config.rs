use std::path::PathBuf;

use directories::ProjectDirs;
use serde::Serialize;

/// Runtime configuration for the local-first Verk desktop server.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub host: String,
    pub port: u16,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub files_dir: PathBuf,
    pub backups_dir: PathBuf,
    pub logs_dir: PathBuf,
    pub base_url: String,
    pub webhook_allow_private: bool,
    pub phases_enabled: bool,
    pub knowledge_workspace_enabled: bool,
    pub agent_context_enabled: bool,
    pub public_sharing_enabled: bool,
    pub ui_dist_dir: Option<PathBuf>,
}

impl AppConfig {
    pub fn from_env() -> Self {
        let data_dir = std::env::var("VERK_DATA_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| {
                ProjectDirs::from("dev", "verk", "Verk")
                    .map(|p| p.data_local_dir().to_path_buf())
                    .unwrap_or_else(|| PathBuf::from(".verk-data"))
            });

        let port = std::env::var("VERK_PORT")
            .ok()
            .and_then(|v| v.parse::<u16>().ok())
            .unwrap_or(23817);

        let host = std::env::var("VERK_HOST").unwrap_or_else(|_| "127.0.0.1".to_string());
        let base_url =
            std::env::var("AUTH_URL").unwrap_or_else(|_| format!("http://localhost:{port}"));

        let db_path = std::env::var("VERK_DB_PATH")
            .map(PathBuf::from)
            .unwrap_or_else(|_| data_dir.join("verk.db"));
        let files_dir = data_dir.join("files");
        let backups_dir = data_dir.join("backups");
        let logs_dir = data_dir.join("logs");

        let flag = |key: &str, default: bool| -> bool {
            match std::env::var(key).ok().as_deref() {
                Some("1") | Some("true") | Some("TRUE") => true,
                Some("0") | Some("false") | Some("FALSE") => false,
                _ => default,
            }
        };

        let ui_dist_dir = std::env::var("VERK_UI_DIST_DIR")
            .map(PathBuf::from)
            .ok()
            .or_else(|| {
                let candidate = PathBuf::from("ui/dist");
                candidate.exists().then_some(candidate)
            });

        Self {
            host,
            port,
            data_dir,
            db_path,
            files_dir,
            backups_dir,
            logs_dir,
            base_url,
            webhook_allow_private: flag("WEBHOOK_ALLOW_PRIVATE", false),
            phases_enabled: flag("VERK_PHASES", true),
            knowledge_workspace_enabled: flag("VERK_KNOWLEDGE_WORKSPACE", true),
            agent_context_enabled: flag("VERK_AGENT_CONTEXT", true),
            public_sharing_enabled: flag("VERK_PUBLIC_SHARING", true),
            ui_dist_dir,
        }
    }

    pub fn ensure_dirs(&self) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.data_dir)?;
        std::fs::create_dir_all(&self.files_dir)?;
        std::fs::create_dir_all(&self.backups_dir)?;
        std::fs::create_dir_all(&self.logs_dir)?;
        Ok(())
    }
}
