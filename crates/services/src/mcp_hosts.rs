//! Unified host-specific MCP configuration adapters shared by the CLI and desktop host (T094).
//! Supports Cursor, Claude Desktop, Claude Code, Codex, VS Code, Windsurf, and PostQode with
//! strict validation, symlink protection, pre-write backup, preservation of unrelated settings,
//! and rollback on validation failure.
use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use verk_domain::{DomainError, DomainResult, new_id};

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
            Self::Codex => home.join(".codex").join("mcp.json"),
            Self::VsCode => home.join(".vscode").join("mcp.json"),
            Self::Windsurf => home
                .join(".codeium")
                .join("windsurf")
                .join("mcp_config.json"),
            Self::PostQode => home.join(".postqode").join("mcp.json"),
        }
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
        McpHost::VsCode => json!({ "type": "http", "url": url }),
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

/// Installs or updates the Verk MCP server entry at `target` safely:
/// 1. Validates existing JSON strictly (never overwrites malformed user files).
/// 2. Preserves all unrelated keys and other MCP servers.
/// 3. Backs up an existing file to `<target>.bak` before atomic replacement.
/// 4. Re-validates the written file and restores the backup if validation fails.
pub fn install_host_config_at(
    host: McpHost,
    target: &Path,
    server_base_url: &str,
    api_key: Option<&str>,
) -> DomainResult<InstallOutcome> {
    reject_symlinks(target)?;

    let mut existing = if target.exists() {
        let raw = std::fs::read_to_string(target)
            .map_err(|e| DomainError::Internal(format!("Could not read MCP config: {e}")))?;
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            json!({})
        } else {
            let parsed: Value = serde_json::from_str(trimmed).map_err(|e| {
                DomainError::validation(format!(
                    "Existing MCP config at {} contains malformed JSON ({e}); fix or remove it before installing",
                    target.display()
                ))
            })?;
            if !parsed.is_object() {
                return Err(DomainError::validation(format!(
                    "Existing MCP config at {} must be a JSON object",
                    target.display()
                )));
            }
            parsed
        }
    } else {
        json!({})
    };

    let container = if host == McpHost::VsCode
        && existing.get("servers").is_none()
        && existing
            .get("mcpServers")
            .and_then(Value::as_object)
            .is_some()
    {
        "mcpServers"
    } else {
        host.container_key()
    };

    let entry = build_server_entry(host, server_base_url, api_key);
    {
        let root_obj = existing
            .as_object_mut()
            .ok_or_else(|| DomainError::validation("MCP config root must be an object"))?;
        let servers = root_obj
            .entry(container.to_string())
            .or_insert_with(|| json!({}));
        let servers_obj = servers.as_object_mut().ok_or_else(|| {
            DomainError::validation(format!(
                "Field '{container}' in {} must be a JSON object",
                target.display()
            ))
        })?;
        servers_obj.insert("verk".to_string(), entry.clone());
    }

    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            DomainError::Internal(format!("Could not create config directory: {e}"))
        })?;
    }

    let backup = if target.exists() {
        let bak = PathBuf::from(format!("{}.bak", target.display()));
        std::fs::copy(target, &bak).map_err(|e| {
            DomainError::Internal(format!("Could not back up existing MCP config: {e}"))
        })?;
        Some(bak)
    } else {
        None
    };

    let serialized = serde_json::to_string_pretty(&existing)
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    let temp = target.with_extension(format!("tmp-{}", new_id()));

    let write_res = (|| -> DomainResult<()> {
        let mut opts = OpenOptions::new();
        opts.create_new(true).write(true);
        let mut file = opts
            .open(&temp)
            .map_err(|e| DomainError::Internal(format!("Could not create temp config: {e}")))?;
        file.write_all(serialized.as_bytes())
            .map_err(|e| DomainError::Internal(format!("Could not write MCP config: {e}")))?;
        file.sync_all()
            .map_err(|e| DomainError::Internal(format!("Could not sync MCP config: {e}")))?;
        drop(file);
        std::fs::rename(&temp, target)
            .map_err(|e| DomainError::Internal(format!("Could not replace MCP config: {e}")))?;

        // Re-validate written config.
        let check_raw = std::fs::read_to_string(target)
            .map_err(|e| DomainError::Internal(format!("Post-write verification failed: {e}")))?;
        let check: Value = serde_json::from_str(&check_raw).map_err(|e| {
            DomainError::Internal(format!("Post-write JSON verification failed: {e}"))
        })?;
        if check
            .get(container)
            .and_then(|v| v.get("verk"))
            .and_then(|v| v.get("url"))
            .and_then(Value::as_str)
            .is_none()
        {
            return Err(DomainError::Internal(
                "Post-write verification could not find the verk MCP server entry".into(),
            ));
        }
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = std::fs::remove_file(&temp);
        if let Some(ref bak) = backup {
            let _ = std::fs::copy(bak, target);
        }
        return Err(err);
    }

    Ok(InstallOutcome {
        target: target.to_path_buf(),
        backup,
        entry,
    })
}

/// Restores the `.bak` file created prior to the last MCP config update.
pub fn rollback_host_config_at(target: &Path) -> DomainResult<PathBuf> {
    reject_symlinks(target)?;
    let bak = PathBuf::from(format!("{}.bak", target.display()));
    if !bak.exists() {
        return Err(DomainError::not_found(format!(
            "No backup found at {}",
            bak.display()
        )));
    }
    let raw = std::fs::read_to_string(&bak)
        .map_err(|e| DomainError::Internal(format!("Could not read backup: {e}")))?;
    let _: Value = serde_json::from_str(&raw)
        .map_err(|e| DomainError::validation(format!("Backup file is not valid JSON: {e}")))?;
    std::fs::copy(&bak, target)
        .map_err(|e| DomainError::Internal(format!("Could not restore backup: {e}")))?;
    Ok(target.to_path_buf())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_unrelated_settings_and_is_idempotent_for_all_hosts() {
        let dir = std::env::temp_dir().join(format!("verk-mcp-hosts-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let hosts = [
            "cursor",
            "claude",
            "claude-code",
            "codex",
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
    fn rejects_malformed_json_without_overwriting() {
        let dir = std::env::temp_dir().join(format!("verk-mcp-bad-{}", new_id()));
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
