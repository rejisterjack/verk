use std::fmt;
use std::path::PathBuf;
use std::time::Duration;

use directories::ProjectDirs;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum EmbeddingProviderKind {
    Disabled,
    Deterministic,
    OpenAiCompatible,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddingConfig {
    pub provider: EmbeddingProviderKind,
    pub model: String,
    pub endpoint: Option<String>,
    pub dimensions: usize,
    pub timeout_ms: u64,
    #[serde(skip_serializing)]
    pub api_key: Option<String>,
}

impl fmt::Debug for EmbeddingConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EmbeddingConfig")
            .field("provider", &self.provider)
            .field("model", &self.model)
            .field("endpoint", &self.endpoint)
            .field("dimensions", &self.dimensions)
            .field("timeout_ms", &self.timeout_ms)
            .field("api_key", &self.api_key.as_ref().map(|_| "[REDACTED]"))
            .finish()
    }
}

impl Default for EmbeddingConfig {
    fn default() -> Self {
        Self {
            provider: EmbeddingProviderKind::Disabled,
            model: "disabled".to_string(),
            endpoint: None,
            dimensions: 256,
            timeout_ms: 15_000,
            api_key: None,
        }
    }
}

impl EmbeddingConfig {
    pub fn timeout(&self) -> Duration {
        Duration::from_millis(self.timeout_ms.clamp(1_000, 120_000))
    }
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboundSecurityConfig {
    #[serde(skip_serializing)]
    pub github_webhook_secret: Option<String>,
    #[serde(skip_serializing)]
    pub gitlab_webhook_secret: Option<String>,
    #[serde(skip_serializing)]
    pub slack_signing_secret: Option<String>,
    #[serde(skip_serializing)]
    pub scim_token: Option<String>,
    pub scim_workspace_id: Option<String>,
}

impl fmt::Debug for InboundSecurityConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("InboundSecurityConfig")
            .field(
                "github_webhook_secret",
                &self.github_webhook_secret.as_ref().map(|_| "[REDACTED]"),
            )
            .field(
                "gitlab_webhook_secret",
                &self.gitlab_webhook_secret.as_ref().map(|_| "[REDACTED]"),
            )
            .field(
                "slack_signing_secret",
                &self.slack_signing_secret.as_ref().map(|_| "[REDACTED]"),
            )
            .field(
                "scim_token",
                &self.scim_token.as_ref().map(|_| "[REDACTED]"),
            )
            .field("scim_workspace_id", &self.scim_workspace_id)
            .finish()
    }
}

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
    pub embedding: EmbeddingConfig,
    pub inbound_security: InboundSecurityConfig,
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

        let host = "127.0.0.1".to_string();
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

        let provider = match std::env::var("VERK_EMBEDDING_PROVIDER")
            .unwrap_or_default()
            .to_ascii_lowercase()
            .as_str()
        {
            "deterministic" => EmbeddingProviderKind::Deterministic,
            "openai" | "openai-compatible" => EmbeddingProviderKind::OpenAiCompatible,
            _ => EmbeddingProviderKind::Disabled,
        };
        let embedding = EmbeddingConfig {
            provider,
            model: std::env::var("VERK_EMBEDDING_MODEL").unwrap_or_else(|_| match provider {
                EmbeddingProviderKind::Disabled => "disabled".to_string(),
                EmbeddingProviderKind::Deterministic => "verk-deterministic-v1".to_string(),
                EmbeddingProviderKind::OpenAiCompatible => "text-embedding-3-small".to_string(),
            }),
            endpoint: std::env::var("VERK_EMBEDDING_ENDPOINT").ok(),
            dimensions: std::env::var("VERK_EMBEDDING_DIMENSIONS")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(256)
                .clamp(1, 4096),
            timeout_ms: std::env::var("VERK_EMBEDDING_TIMEOUT_MS")
                .ok()
                .and_then(|v| v.parse().ok())
                .unwrap_or(15_000),
            api_key: std::env::var("VERK_EMBEDDING_API_KEY").ok(),
        };
        let non_empty_env = |key: &str| {
            std::env::var(key)
                .ok()
                .map(|value| value.trim().to_string())
                .filter(|value| !value.is_empty())
        };
        let inbound_security = InboundSecurityConfig {
            github_webhook_secret: non_empty_env("GITHUB_WEBHOOK_SECRET"),
            gitlab_webhook_secret: non_empty_env("GITLAB_WEBHOOK_SECRET"),
            slack_signing_secret: non_empty_env("SLACK_SIGNING_SECRET"),
            scim_token: non_empty_env("SCIM_TOKEN"),
            scim_workspace_id: non_empty_env("SCIM_WORKSPACE_ID"),
        };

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
            embedding,
            inbound_security,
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
