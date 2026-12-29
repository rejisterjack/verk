//! Unified host-specific MCP configuration adapters shared by the CLI and desktop host (T094).
//! Supports Cursor, Claude Desktop, Claude Code, Codex, VS Code, Windsurf, and PostQode with
//! strict validation, symlink protection, pre-write backup, preservation of unrelated settings,
//! and rollback on validation failure.
use std::io::Write;
use std::path::{Path, PathBuf};
use toml_edit::{DocumentMut, Item, Table, value};

use serde_json::{Value, json};
#[cfg(test)]
use verk_domain::new_id;
use verk_domain::{DomainError, DomainResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpHost {
    Cursor,
    Claude,
    ClaudeCode,
    Codex,
    VsCode,
    Windsurf,
    PostQode,
}

impl McpHost {
    pub fn parse(raw: &str) -> DomainResult<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "cursor" => Ok(Self::Cursor),
            "claude" | "claude-desktop" => Ok(Self::Claude),
            "claude-code" => Ok(Self::ClaudeCode),
            "codex" => Ok(Self::Codex),
            "vscode" | "vs-code" => Ok(Self::VsCode),
            "windsurf" => Ok(Self::Windsurf),
            "postqode" => Ok(Self::PostQode),
            other => Err(DomainError::validation(format!(
                "Unsupported MCP host '{other}'. Supported hosts: cursor, claude, claude-code, codex, vscode, windsurf, postqode"
            ))),
        }
    }

    pub fn config_path(self, home: &Path) -> PathBuf {
        match self {
            Self::Cursor => home.join(".cursor").join("mcp.json"),
            Self::Claude => home.join(".claude").join("mcp.json"),
            Self::ClaudeCode => home.join(".claude.json"),
            Self::Codex => home.join(".codex").join("config.toml"),
            Self::VsCode => home.join(".vscode").join("mcp.json"),
            Self::Windsurf => home
                .join(".codeium")
                .join("windsurf")
                .join("mcp_config.json"),
            Self::PostQode => home.join(".postqode").join("mcp.json"),
        }
    }

    pub fn repository_config(self, root: &Path) -> DomainResult<PathBuf> {
        if !root.is_dir() || !root.join(".git").exists() {
            return Err(DomainError::validation(
                "Choose the root of a Git repository.",
            ));
        }
        let target = match self {
            Self::Cursor | Self::VsCode | Self::Codex => self.config_path(root),
            Self::ClaudeCode => root.join(".mcp.json"),
            _ => {
                return Err(DomainError::validation(
                    "Choose codex, cursor, claude-code or vscode for repository setup.",
                ));
            }
        };
        reject_symlinks(&target)?;
        Ok(target)
    }

    /// Root JSON key holding server definitions for this host.
    pub fn container_key(self) -> &'static str {
        match self {
            Self::VsCode => "servers",
            _ => "mcpServers",
        }
    }
}

#[derive(Debug, Clone)]
pub struct InstallOutcome {
    pub target: PathBuf,
    pub backup: Option<PathBuf>,
    pub entry: Value,
}

/// Builds the Verk MCP server entry for the given host.
/// When `api_key` is empty/None, omits static headers so the host uses OAuth 2.1 discovery.
pub fn build_server_entry(host: McpHost, server_base_url: &str, api_key: Option<&str>) -> Value {
    let url = format!("{}/api/mcp", server_base_url.trim_end_matches('/'));
    let key = api_key.map(str::trim).filter(|s| !s.is_empty());
    let mut entry = match host {
        McpHost::VsCode | McpHost::ClaudeCode => json!({ "type": "http", "url": url }),
        McpHost::Windsurf => json!({ "serverUrl": url, "url": url }),
        _ => json!({ "url": url }),
    };
    if let Some(k) = key {
        entry["headers"] = json!({ "Authorization": format!("Bearer {k}") });
    }
    entry
}

/// Renders the standalone JSON snippet for display/copying.
pub fn render_snippet(host: McpHost, server_base_url: &str, api_key: Option<&str>) -> Value {
    let key = host.container_key();
    let entry = build_server_entry(host, server_base_url, api_key);
    let mut root = serde_json::Map::new();
    let mut servers = serde_json::Map::new();
    servers.insert("verk".to_string(), entry);
    root.insert(key.to_string(), Value::Object(servers));
    Value::Object(root)
}

fn reject_symlinks(path: &Path) -> DomainResult<()> {
    for ancestor in path.ancestors().skip(1) {
        if ancestor
            .symlink_metadata()
            .is_ok_and(|meta| meta.file_type().is_symlink())
        {
            return Err(DomainError::validation(
                "Refusing to write MCP config through a symlinked directory",
            ));
        }
    }
    if path
        .symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err(DomainError::validation(
            "Refusing to overwrite a symlinked MCP config file",
        ));
    }
    Ok(())
}

/// Team IDs come from the selected workspace. Never accept a path, query or URL here.
pub fn team_entry(
    host: McpHost,
    base: &str,
    team: Option<&str>,
    key: Option<&str>,
) -> DomainResult<Value> {
    let mut entry = build_server_entry(host, base, key);
    if let Some(id) = team {
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        {
            return Err(DomainError::validation("Invalid team ID"));
        }
        let endpoint = format!("{}/api/mcp/teams/{id}", base.trim_end_matches('/'));
        entry["url"] = json!(endpoint);
        if host == McpHost::Windsurf {
            entry["serverUrl"] = entry["url"].clone();
        }
    }
    Ok(entry)
}

fn parse_toml(raw: &str) -> DomainResult<DocumentMut> {
    raw.parse().map_err(|_| {
        DomainError::validation("Existing config.toml is malformed. No changes were made.")
    })
}

fn parse_json(raw: &str) -> DomainResult<Value> {
    if raw.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str::<Value>(raw)
        .ok()
        .filter(Value::is_object)
        .ok_or_else(|| {
            DomainError::validation(
                "Existing MCP config must be a JSON object. No changes were made.",
            )
        })
}

pub fn merge_entry(host: McpHost, raw: &str, entry: &Value) -> DomainResult<String> {
    if host == McpHost::Codex {
        let mut doc = parse_toml(raw)?;
        let servers = doc
            .entry("mcp_servers")
            .or_insert(Item::Table(Table::new()))
            .as_table_mut()
            .ok_or_else(|| DomainError::validation("Expected [mcp_servers] to be a TOML table"))?;
        let mut server = Table::new();
        server.insert(
            "url",
            value(
                entry["url"]
                    .as_str()
                    .ok_or_else(|| DomainError::validation("Missing MCP URL"))?,
            ),
        );
        if let Some(auth) = entry["headers"]["Authorization"].as_str() {
            let mut headers = Table::new();
            headers.insert("Authorization", value(auth));
            server.insert("http_headers", Item::Table(headers));
        }
        servers.insert("verk", Item::Table(server));
        let result = doc.to_string();
        parse_toml(&result)?;
        return Ok(result);
    }
    let mut root = parse_json(raw)?;
    let container = if host == McpHost::VsCode
        && root.get("servers").is_none()
        && root["mcpServers"].is_object()
    {
        "mcpServers"
    } else {
        host.container_key()
    };
    if root.get(container).is_none() {
        root[container] = json!({});
    }
    root[container]
        .as_object_mut()
        .ok_or_else(|| DomainError::validation("Expected an MCP server map"))?
        .insert("verk".into(), entry.clone());
    serde_json::to_string_pretty(&root).map_err(|e| DomainError::Internal(e.to_string()))
}

fn config_io(e: std::io::Error) -> DomainError {
    DomainError::Internal(format!("Could not update MCP config: {e}"))
}

fn atomic_write(path: &Path, content: &str) -> DomainResult<()> {
    reject_symlinks(path)?;
    let parent = path
        .parent()
        .ok_or_else(|| DomainError::validation("Missing configuration directory"))?;
    std::fs::create_dir_all(parent).map_err(config_io)?;
    let mut tmp = tempfile::NamedTempFile::new_in(parent).map_err(config_io)?;
    tmp.write_all(content.as_bytes()).map_err(config_io)?;
    tmp.as_file().sync_all().map_err(config_io)?;
    tmp.persist(path).map_err(|e| config_io(e.error))?;
    Ok(())
}

pub fn backup_path(target: &Path, private_dir: Option<&Path>) -> PathBuf {
    if let Some(dir) = private_dir {
        // Project settings can also contain other applications' secrets. Their
        // backup must not appear in a working tree or be staged accidentally.
        let key = verk_domain::sha256_hex(&format!("{target:?}"));
        return dir.join("mcp-backups").join(format!("{key}.bak"));
    }
    let mut path = target.as_os_str().to_os_string();
    path.push(".bak");
    PathBuf::from(path)
}

pub fn install_entry(host: McpHost, target: &Path, entry: Value) -> DomainResult<InstallOutcome> {
    install_with_backup(host, target, entry, None)
}

pub fn install_with_backup(
    host: McpHost,
    target: &Path,
    entry: Value,
    private_dir: Option<&Path>,
) -> DomainResult<InstallOutcome> {
    reject_symlinks(target)?;
    let previous = match std::fs::read_to_string(target) {
        Ok(raw) => Some(raw),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(config_io(e)),
    };
    let serialized = merge_entry(host, previous.as_deref().unwrap_or(""), &entry)?;
    let mut backup = None;
    if previous.as_deref() != Some(&serialized) {
        if let Some(raw) = previous {
            let bak = backup_path(target, private_dir);
            atomic_write(&bak, &raw)?;
            backup = Some(bak);
        }
        atomic_write(target, &serialized)?;
        if std::fs::read_to_string(target).ok().as_deref() != Some(&serialized) {
            if backup.is_some() {
                rollback_with_backup(target, private_dir)?;
            }
            return Err(DomainError::Internal(
                "MCP configuration verification failed".into(),
            ));
        }
    }
    Ok(InstallOutcome {
        target: target.into(),
        backup,
        entry,
    })
}

pub fn install_host_config_at(
    host: McpHost,
    target: &Path,
    base: &str,
    key: Option<&str>,
) -> DomainResult<InstallOutcome> {
    install_entry(host, target, team_entry(host, base, None, key)?)
}

pub fn rollback_host_config_at(target: &Path) -> DomainResult<PathBuf> {
    rollback_with_backup(target, None)
}

pub fn rollback_with_backup(target: &Path, private_dir: Option<&Path>) -> DomainResult<PathBuf> {
    reject_symlinks(target)?;
    let bak = backup_path(target, private_dir);
    reject_symlinks(&bak)?;
    if !bak.exists() {
        return Err(DomainError::not_found("No MCP configuration backup found"));
    }
    let raw = std::fs::read_to_string(&bak).map_err(config_io)?;
    if target.extension().is_some_and(|ext| ext == "toml") {
        parse_toml(&raw)?;
    } else {
        parse_json(&raw)?;
    }
    atomic_write(target, &raw)?;
    Ok(target.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_unrelated_settings_and_is_idempotent_for_all_hosts() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("verk-mcp-hosts-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let hosts = [
            "cursor",
            "claude",
            "claude-code",
            "vscode",
            "windsurf",
            "postqode",
        ];
        for name in hosts {
            let host = McpHost::parse(name).unwrap();
            let target = host.config_path(&dir);
            if let Some(p) = target.parent() {
                std::fs::create_dir_all(p).unwrap();
            }
            let key = host.container_key();
            std::fs::write(
                &target,
                serde_json::to_string_pretty(&json!({
                    "unrelatedFlag": true,
                    key: { "other": { "url": "http://localhost:9999" } }
                }))
                .unwrap(),
            )
            .unwrap();

            // Install twice to prove idempotency + backup creation.
            let first =
                install_host_config_at(host, &target, "http://localhost:23817", None).unwrap();
            assert!(first.backup.is_some());
            let _second =
                install_host_config_at(host, &target, "http://localhost:23817", Some("verk_abc"))
                    .unwrap();

            let parsed: Value =
                serde_json::from_str(&std::fs::read_to_string(&target).unwrap()).unwrap();
            assert_eq!(parsed["unrelatedFlag"], true);
            assert_eq!(parsed[key]["other"]["url"], "http://localhost:9999");
            assert_eq!(parsed[key]["verk"]["url"], "http://localhost:23817/api/mcp");
            assert_eq!(
                parsed[key]["verk"]["headers"]["Authorization"],
                "Bearer verk_abc"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn repository_scope_preserves_toml_and_rollback() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let host = McpHost::Codex;
        assert!(host.repository_config(&root).is_err());
        std::fs::create_dir(root.join(".git")).unwrap();
        let path = host.repository_config(&root).unwrap();
        std::fs::create_dir(path.parent().unwrap()).unwrap();
        let original = "# keep this\n[mcp_servers.other]\nurl='http://localhost'\n";
        std::fs::write(&path, original).unwrap();
        let entry = team_entry(host, "http://127.0.0.1:23817", Some("team-2"), None).unwrap();
        let backups = tempfile::tempdir().unwrap();
        let private = backups.path().canonicalize().unwrap();
        let installed = install_with_backup(host, &path, entry.clone(), Some(&private)).unwrap();
        assert!(installed.backup.unwrap().starts_with(&private));
        assert!(!backup_path(&path, None).exists());
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(raw.starts_with(original));
        assert_eq!(
            parse_toml(&raw).unwrap()["mcp_servers"]["verk"]["url"].as_str(),
            Some("http://127.0.0.1:23817/api/mcp/teams/team-2")
        );
        assert!(
            install_with_backup(host, &path, entry, Some(&private))
                .unwrap()
                .backup
                .is_none()
        );
        rollback_with_backup(&path, Some(&private)).unwrap();
        assert_eq!(std::fs::read_to_string(path).unwrap(), original);
        assert!(team_entry(host, "http://localhost", Some("a/../b"), None).is_err());
    }

    #[test]
    fn rejects_malformed_json_without_overwriting() {
        let dir = std::env::temp_dir()
            .canonicalize()
            .unwrap()
            .join(format!("verk-mcp-bad-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("mcp.json");
        std::fs::write(&target, "{ broken json").unwrap();

        let err = install_host_config_at(McpHost::Cursor, &target, "http://localhost:23817", None)
            .unwrap_err();
        assert!(matches!(err, DomainError::Validation(_)));
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "{ broken json");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
