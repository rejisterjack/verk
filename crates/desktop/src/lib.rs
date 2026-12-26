use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
#[cfg(not(target_os = "windows"))]
use tauri::menu::{AboutMetadata, Submenu};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::oneshot;
use tracing::{info, warn};
use verk_services::operations::create_backup;
use verk_services::{AppConfig, AppServices};

pub struct DesktopState {
    pub services: AppServices,
    pub run_in_background: Arc<AtomicBool>,
    pub server_url: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    pub version: &'static str,
    pub server_url: String,
    pub data_dir: String,
    pub run_in_background: bool,
    pub autostart_enabled: bool,
    pub keyring_available: bool,
}

/// Returns platform bundle locations without assuming the process working directory.
pub fn bundled_ui_candidates(executable: &Path, app_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    if let Some(bin_dir) = executable.parent() {
        candidates.push(bin_dir.join("ui"));

        // macOS: Verk.app/Contents/MacOS/verk-desktop -> Contents/Resources/ui.
        if let Some(contents_dir) = bin_dir.parent() {
            candidates.push(contents_dir.join("Resources").join("ui"));
        }

        // Linux DEB: /usr/bin/verk-desktop -> /usr/lib/Verk/ui.
        if let Some(prefix) = bin_dir.parent() {
            candidates.push(prefix.join("lib").join("Verk").join("ui"));
            candidates.push(prefix.join("lib").join("verk").join("ui"));
        }
    }
    // AppImage exposes its mounted root through APPDIR.
    if let Some(app_dir) = app_dir {
        candidates.push(app_dir.join("usr/lib/Verk/ui"));
        candidates.push(app_dir.join("usr/lib/verk/ui"));
    }
    candidates.dedup();
    candidates
}

pub fn resolve_bundled_ui(executable: &Path, app_dir: Option<&Path>) -> Option<PathBuf> {
    bundled_ui_candidates(executable, app_dir)
        .into_iter()
        .find(|dir| dir.join("index.html").is_file())
}

pub fn wait_for_server(port: u16, attempts: usize, delay: std::time::Duration) -> bool {
    for _ in 0..attempts {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        std::thread::sleep(delay);
    }
    false
}

pub use verk_services::operations::{apply_pending_restore, pending_restore_path};

fn is_os_system_symlink(path: &Path) -> bool {
    // On macOS, /var -> private/var, /tmp -> private/tmp, and /etc -> private/etc are OS-managed
    // top-level symlinks (including std::env::temp_dir() under /var/folders). Allow those root
    // links while still rejecting any symlinked user/application directory beneath them.
    matches!(path.to_str(), Some("/var") | Some("/tmp") | Some("/etc"))
}

fn reject_symlinked_parents(target: &Path) -> Result<(), String> {
    let mut current = target.parent();
    while let Some(path) = current {
        if !is_os_system_symlink(path)
            && path
                .symlink_metadata()
                .is_ok_and(|metadata| metadata.file_type().is_symlink())
        {
            return Err(
                "Refusing to write through a symlinked configuration directory".to_string(),
            );
        }
        current = path.parent();
    }
    Ok(())
}

pub fn write_mcp_client_config(
    target: &Path,
    server_url: &str,
    api_key: &str,
) -> Result<(), String> {
    reject_symlinked_parents(target)?;
    if target
        .symlink_metadata()
        .is_ok_and(|metadata| metadata.file_type().is_symlink())
    {
        return Err("Refusing to replace a symlinked MCP configuration".to_string());
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    reject_symlinked_parents(target)?;
    let mut existing: serde_json::Value = if target.exists() {
        serde_json::from_str(
            &std::fs::read_to_string(target).map_err(|e| format!("Could not read config: {e}"))?,
        )
        .map_err(|e| format!("Existing MCP configuration is invalid JSON: {e}"))?
    } else {
        serde_json::json!({})
    };
    if !existing.is_object() {
        return Err("Existing MCP configuration must be a JSON object".to_string());
    }
    if existing
        .get("mcpServers")
        .and_then(|value| value.as_object())
        .is_none()
    {
        existing["mcpServers"] = serde_json::json!({});
    }
    existing["mcpServers"]["verk"] = if api_key.trim().is_empty() {
        // Zero-key OAuth 2.1 mode: MCP client auto-discovers OAuth from the 401 challenge.
        serde_json::json!({
            "url": format!("{server_url}/api/mcp")
        })
    } else {
        serde_json::json!({
            "url": format!("{server_url}/api/mcp"),
            "headers": { "Authorization": format!("Bearer {api_key}") }
        })
    };

    let mut bytes = serde_json::to_vec_pretty(&existing).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    let temp = target.with_extension(format!("tmp-{}", verk_domain::new_id()));
    let write_result = (|| -> Result<(), String> {
        let mut options = OpenOptions::new();
        options.create_new(true).write(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temp).map_err(|e| e.to_string())?;
        file.write_all(&bytes).map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        std::fs::rename(&temp, target).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if write_result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    write_result
}

/// Converts a `verk://` deep link into an in-app hash/path route.
pub fn route_from_deep_link(url: &str) -> String {
    let Some(trimmed) = url.trim().strip_prefix("verk://") else {
        return "/".into();
    };
    if let Some(query) = trimmed.strip_prefix("oauth/authorize?") {
        if !query.is_empty() && !query.contains(['#', '\\', '\r', '\n']) && !query.contains("..") {
            return format!("/oauth/authorize?{query}");
        }
        return "/".into();
    }
    if trimmed.starts_with('/')
        || trimmed.contains(['?', '#', '%', '\\'])
        || trimmed
            .split('/')
            .any(|segment| matches!(segment, "." | ".."))
    {
        return "/".into();
    }
    if trimmed.is_empty() || trimmed == "home" {
        return "/".to_string();
    }
    if trimmed == "new" || trimmed == "quick-capture" {
        return "/quick-capture".to_string();
    }
    if let Some(ident) = trimmed.strip_prefix("issue/") {
        if let Some((key, number)) = ident.rsplit_once('-')
            && !key.is_empty()
            && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            && number.parse::<u64>().is_ok_and(|n| n > 0)
        {
            return format!("/resolve/issue/{ident}");
        }
        return "/".into();
    }
    if trimmed.starts_with("t/") {
        format!("/{trimmed}")
    } else {
        "/".into()
    }
}

fn focus_and_navigate(app: &AppHandle, route: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = win.emit("verk://navigate", route);
    }
}

fn open_main_window(app: &AppHandle, server_url: &str) {
    let label = format!("window-{}", verk_domain::new_id());
    if let Ok(parsed) = server_url.parse() {
        let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed))
            .title("Verk")
            .inner_size(1200.0, 800.0)
            .center();
        #[cfg(target_os = "windows")]
        let builder = builder.decorations(false);
        let _ = builder.build();
    }
}

fn emit_to_main(app: &AppHandle, event: &str, payload: &str) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        let _ = win.emit(event, payload);
    }
}

fn menu_section(id: &str) -> Option<&'static str> {
    match id {
        "menu-go-issues" => Some("issues"),
        "menu-go-board" => Some("board"),
        "menu-go-triage" => Some("triage"),
        "menu-go-inbox" => Some("inbox"),
        "menu-go-search" => Some("search"),
        "menu-go-cycles" => Some("cycles"),
        "menu-go-projects" => Some("projects"),
        "menu-go-roadmap" => Some("roadmap"),
        "menu-go-docs" => Some("docs"),
        "menu-go-customers" => Some("customers"),
        "menu-go-agents" => Some("agents"),
        "menu-go-mcp" => Some("mcp"),
        "menu-settings" => Some("settings"),
        _ => None,
    }
}

fn open_external_url(url: &str) {
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("cmd")
        .args(["/C", "start", "", url])
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();

    if let Err(error) = result {
        warn!(%error, %url, "Could not open external URL");
    }
}

#[cfg(not(target_os = "windows"))]
fn build_application_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadata {
        name: Some("Verk".into()),
        version: Some(env!("CARGO_PKG_VERSION").into()),
        short_version: Some(env!("CARGO_PKG_VERSION").into()),
        copyright: Some("Copyright © 2026 Verk contributors".into()),
        website: Some("https://github.com/rejisterjack/verk".into()),
        website_label: Some("Verk on GitHub".into()),
        ..Default::default()
    };

    let app_menu = Submenu::with_items(
        app,
        "Verk",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About Verk"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "menu-settings", "Settings…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("Hide Verk"))?,
            &PredefinedMenuItem::hide_others(app, Some("Hide Others"))?,
            &PredefinedMenuItem::show_all(app, Some("Show All"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("Quit Verk"))?,
        ],
    )?;

    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(
                app,
                "menu-new-window",
                "New Window",
                true,
                Some("CmdOrCtrl+N"),
            )?,
            &MenuItem::with_id(
                app,
                "menu-quick-capture",
                "Quick Capture…",
                true,
                Some("CmdOrCtrl+Shift+V"),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "menu-backup",
                "Back Up Database Now",
                true,
                None::<&str>,
            )?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, Some("Close Window"))?,
        ],
    )?;

    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            #[cfg(target_os = "macos")]
            &PredefinedMenuItem::paste_and_match_style(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;

    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &MenuItem::with_id(
                app,
                "menu-command-palette",
                "Command Palette…",
                true,
                Some("CmdOrCtrl+K"),
            )?,
            &MenuItem::with_id(app, "menu-reload", "Reload", true, Some("CmdOrCtrl+R"))?,
            &MenuItem::with_id(
                app,
                "menu-toggle-theme",
                "Toggle Light / Dark Theme",
                true,
                Some("CmdOrCtrl+Shift+L"),
            )?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, Some("Enter Full Screen"))?,
        ],
    )?;

    let go_menu = Submenu::with_items(
        app,
        "Go",
        true,
        &[
            &MenuItem::with_id(app, "menu-go-issues", "Issues", true, Some("CmdOrCtrl+1"))?,
            &MenuItem::with_id(app, "menu-go-board", "Board", true, Some("CmdOrCtrl+2"))?,
            &MenuItem::with_id(app, "menu-go-triage", "Triage", true, Some("CmdOrCtrl+3"))?,
            &MenuItem::with_id(app, "menu-go-inbox", "Inbox", true, Some("CmdOrCtrl+4"))?,
            &MenuItem::with_id(app, "menu-go-search", "Search", true, Some("CmdOrCtrl+F"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "menu-go-cycles", "Cycles", true, Some("CmdOrCtrl+5"))?,
            &MenuItem::with_id(
                app,
                "menu-go-projects",
                "Projects",
                true,
                Some("CmdOrCtrl+6"),
            )?,
            &MenuItem::with_id(app, "menu-go-roadmap", "Roadmap", true, Some("CmdOrCtrl+7"))?,
            &MenuItem::with_id(app, "menu-go-docs", "Documents", true, Some("CmdOrCtrl+8"))?,
            &MenuItem::with_id(
                app,
                "menu-go-customers",
                "Customers",
                true,
                Some("CmdOrCtrl+9"),
            )?,
            &MenuItem::with_id(app, "menu-go-agents", "Coding agents", true, None::<&str>)?,
        ],
    )?;

    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, Some("Zoom"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::close_window(app, None)?,
            #[cfg(target_os = "macos")]
            &PredefinedMenuItem::bring_all_to_front(app, None)?,
        ],
    )?;

    let help_menu = Submenu::with_items(
        app,
        "Help",
        true,
        &[
            &MenuItem::with_id(
                app,
                "menu-user-guide",
                "Verk User Guide",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "menu-report-issue",
                "Report an Issue…",
                true,
                None::<&str>,
            )?,
        ],
    )?;

    Menu::with_items(
        app,
        &[
            &app_menu,
            &file_menu,
            &edit_menu,
            &view_menu,
            &go_menu,
            &window_menu,
            &help_menu,
        ],
    )
}

fn open_quick_capture_window(app: &AppHandle, server_url: &str) {
    if let Some(existing) = app.get_webview_window("quick-capture") {
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }
    let url = format!("{server_url}/quick-capture");
    if let Ok(parsed) = url.parse() {
        let _ = WebviewWindowBuilder::new(app, "quick-capture", WebviewUrl::External(parsed))
            .title("Quick Capture — Verk")
            .inner_size(560.0, 380.0)
            .resizable(false)
            .center()
            .always_on_top(true)
            .build();
    }
}

#[tauri::command]
async fn get_desktop_status(
    app: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<DesktopStatus, String> {
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    Ok(DesktopStatus {
        version: env!("CARGO_PKG_VERSION"),
        server_url: state.server_url.clone(),
        data_dir: state.services.config.data_dir.display().to_string(),
        run_in_background: state.run_in_background.load(Ordering::Relaxed),
        autostart_enabled,
        keyring_available: state.services.secrets.keyring_available(),
    })
}

#[tauri::command]
async fn set_background_mode(
    enabled: bool,
    state: State<'_, DesktopState>,
) -> Result<bool, String> {
    state.run_in_background.store(enabled, Ordering::Relaxed);
    Ok(enabled)
}

#[tauri::command]
async fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| e.to_string())?;
    } else {
        mgr.disable().map_err(|e| e.to_string())?;
    }
    Ok(enabled)
}

#[tauri::command]
async fn send_native_notification(
    app: AppHandle,
    title: String,
    body: String,
) -> Result<(), String> {
    app.notification()
        .builder()
        .title(&title)
        .body(&body)
        .show()
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_new_window(
    app: AppHandle,
    state: State<'_, DesktopState>,
    path: String,
    title: Option<String>,
) -> Result<(), String> {
    let label = format!("window-{}", verk_domain::new_id());
    let full = format!("{}{}", state.server_url, path);
    let parsed = full.parse().map_err(|e| format!("Invalid URL: {e}"))?;
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .title(title.unwrap_or_else(|| "Verk".to_string()))
        .inner_size(1200.0, 800.0)
        .center();
    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false);
    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn open_quick_capture(app: AppHandle, state: State<'_, DesktopState>) -> Result<(), String> {
    open_quick_capture_window(&app, &state.server_url);
    Ok(())
}

#[tauri::command]
async fn open_external_link(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Err("Only HTTPS external links are allowed".to_string());
    }
    open_external_url(trimmed);
    Ok(())
}

const GITHUB_RELEASES_API: &str = "https://api.github.com/repos/rejisterjack/verk/releases/latest";
const GITHUB_RELEASE_DOWNLOAD_PREFIX: &str =
    "https://github.com/rejisterjack/verk/releases/download/";
const MAX_UPDATE_BYTES: u64 = 250 * 1024 * 1024;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
}

#[derive(Debug, Deserialize)]
struct GitHubLatestRelease {
    tag_name: String,
    name: Option<String>,
    body: Option<String>,
    html_url: String,
    published_at: Option<String>,
    assets: Vec<GitHubReleaseAsset>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub update_available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub release_name: String,
    pub notes: String,
    pub published_at: Option<String>,
    pub release_url: String,
    pub download_url: Option<String>,
    pub asset_name: Option<String>,
    pub asset_size: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressPayload {
    downloaded: u64,
    total: Option<u64>,
    percent: Option<u8>,
}

pub fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    let core = raw
        .trim()
        .trim_start_matches(['v', 'V'])
        .split(['-', '+'])
        .next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (
        parse_semver_triplet(current),
        parse_semver_triplet(candidate),
    ) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

fn has_allowed_installer_ext(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.ends_with(".exe")
        || lower.ends_with(".msi")
        || lower.ends_with(".dmg")
        || lower.ends_with(".appimage")
        || lower.ends_with(".deb")
}

pub fn validate_update_asset_name(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 160
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
        || name.contains(':')
        || name.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Invalid update installer filename".to_string());
    }
    if !has_allowed_installer_ext(name) {
        return Err("Unsupported installer file extension".to_string());
    }
    Ok(())
}

pub fn validate_github_release_download_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if !trimmed.starts_with(GITHUB_RELEASE_DOWNLOAD_PREFIX) {
        return Err("Update downloads must come from official Verk GitHub Releases".to_string());
    }
    if trimmed.contains("..")
        || trimmed.contains('\\')
        || trimmed.contains('@')
        || trimmed.contains('?')
        || trimmed.contains('#')
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("Invalid GitHub Release download URL".to_string());
    }
    let filename = trimmed.rsplit('/').next().unwrap_or_default();
    validate_update_asset_name(filename)?;
    Ok(())
}

pub fn select_platform_asset<'a>(
    assets: &'a [GitHubReleaseAsset],
    target_os: &str,
) -> Option<&'a GitHubReleaseAsset> {
    let find_matching = |pred: &dyn Fn(&str) -> bool| {
        assets
            .iter()
            .find(|asset| pred(&asset.name.to_ascii_lowercase()))
    };
    match target_os {
        "windows" => find_matching(&|n| n.ends_with("-setup.exe"))
            .or_else(|| find_matching(&|n| n.ends_with(".exe")))
            .or_else(|| find_matching(&|n| n.ends_with(".msi"))),
        "macos" => find_matching(&|n| n.contains("universal") && n.ends_with(".dmg"))
            .or_else(|| find_matching(&|n| n.ends_with(".dmg"))),
        "linux" => find_matching(&|n| n.ends_with(".appimage"))
            .or_else(|| find_matching(&|n| n.ends_with(".deb"))),
        _ => None,
    }
}

#[tauri::command]
async fn check_app_update() -> Result<AppUpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .user_agent(format!("Verk-Desktop/{current}"))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let response = client
        .get(GITHUB_RELEASES_API)
        .header(reqwest::header::ACCEPT, "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("Could not reach GitHub Releases: {e}"))?;

    if response.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(AppUpdateInfo {
            update_available: false,
            current_version: current.clone(),
            latest_version: current,
            release_name: "No published release yet".to_string(),
            notes: String::new(),
            published_at: None,
            release_url: "https://github.com/rejisterjack/verk/releases".to_string(),
            download_url: None,
            asset_name: None,
            asset_size: None,
        });
    }

    if !response.status().is_success() {
        return Err(format!(
            "GitHub Releases returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let release: GitHubLatestRelease = response
        .json()
        .await
        .map_err(|e| format!("Invalid GitHub Releases payload: {e}"))?;

    let latest_clean = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let update_available = is_newer_version(&current, &latest_clean);
    let asset = select_platform_asset(&release.assets, std::env::consts::OS);

    Ok(AppUpdateInfo {
        update_available,
        current_version: current,
        latest_version: latest_clean.clone(),
        release_name: release
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| format!("Verk v{latest_clean}")),
        notes: release.body.unwrap_or_default(),
        published_at: release.published_at,
        release_url: release.html_url,
        download_url: asset.map(|a| a.browser_download_url.clone()),
        asset_name: asset.map(|a| a.name.clone()),
        asset_size: asset.map(|a| a.size),
    })
}

#[tauri::command]
async fn download_app_update(
    app: AppHandle,
    state: State<'_, DesktopState>,
    download_url: String,
    asset_name: String,
) -> Result<String, String> {
    validate_github_release_download_url(&download_url)?;
    validate_update_asset_name(&asset_name)?;

    // Preserve pre-upgrade SQLite backup invariant before applying any update.
    create_backup(
        &state.services.db,
        &state.services.config.backups_dir,
        "pre-upgrade",
    )
    .await
    .map_err(|e| format!("Pre-update backup failed: {e}"))?;

    let updates_dir = state.services.config.data_dir.join("updates");
    std::fs::create_dir_all(&updates_dir).map_err(|e| e.to_string())?;
    let part_path = updates_dir.join(format!("{asset_name}.part"));
    let final_path = updates_dir.join(&asset_name);

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .user_agent(format!("Verk-Desktop/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("HTTP client error: {e}"))?;

    let mut response = client
        .get(&download_url)
        .send()
        .await
        .map_err(|e| format!("Download failed: {e}"))?;

    if !response.status().is_success() {
        return Err(format!(
            "Installer download returned HTTP {}",
            response.status().as_u16()
        ));
    }

    let total = response.content_length();
    if let Some(len) = total
        && len > MAX_UPDATE_BYTES
    {
        return Err("Update installer exceeds maximum allowed size".to_string());
    }

    let mut file = std::fs::File::create(&part_path).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut last_percent: Option<u8> = None;

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Interrupted download: {e}"))?
    {
        downloaded = downloaded.saturating_add(chunk.len() as u64);
        if downloaded > MAX_UPDATE_BYTES {
            let _ = std::fs::remove_file(&part_path);
            return Err("Update installer exceeds maximum allowed size".to_string());
        }
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        let percent = total
            .filter(|&t| t > 0)
            .map(|t| ((downloaded.saturating_mul(100)) / t).min(100) as u8);
        if percent != last_percent || total.is_none() {
            last_percent = percent;
            let _ = app.emit(
                "verk://update-progress",
                UpdateProgressPayload {
                    downloaded,
                    total,
                    percent,
                },
            );
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    if final_path.exists() {
        let _ = std::fs::remove_file(&final_path);
    }
    std::fs::rename(&part_path, &final_path).map_err(|e| e.to_string())?;
    let _ = app.emit(
        "verk://update-progress",
        UpdateProgressPayload {
            downloaded,
            total: Some(downloaded),
            percent: Some(100),
        },
    );

    Ok(final_path.display().to_string())
}

#[tauri::command]
async fn install_downloaded_update(
    app: AppHandle,
    state: State<'_, DesktopState>,
    installer_path: String,
) -> Result<(), String> {
    let updates_dir = state.services.config.data_dir.join("updates");
    let canonical_dir = std::fs::canonicalize(&updates_dir)
        .map_err(|_| "Update directory does not exist".to_string())?;
    let canonical_installer = std::fs::canonicalize(&installer_path)
        .map_err(|_| "Downloaded update installer was not found".to_string())?;
    if !canonical_installer.starts_with(&canonical_dir) || !canonical_installer.is_file() {
        return Err("Refusing to execute installer outside Verk updates directory".to_string());
    }

    let filename = canonical_installer
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Invalid installer path".to_string())?;
    validate_update_asset_name(filename)?;

    #[cfg(target_os = "windows")]
    {
        if filename.to_ascii_lowercase().ends_with(".msi") {
            std::process::Command::new("msiexec")
                .arg("/i")
                .arg(&canonical_installer)
                .arg("/passive")
                .spawn()
                .map_err(|e| format!("Failed to launch MSI installer: {e}"))?;
        } else {
            // NSIS passive mode updates Verk in-place without tedious wizard clicks.
            std::process::Command::new(&canonical_installer)
                .arg("/P")
                .spawn()
                .map_err(|e| format!("Failed to launch setup installer: {e}"))?;
        }
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&canonical_installer)
            .spawn()
            .map_err(|e| format!("Failed to open DMG installer: {e}"))?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&canonical_installer)
            .spawn()
            .map_err(|e| format!("Failed to open installer: {e}"))?;
    }

    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn trigger_local_backup(
    state: State<'_, DesktopState>,
    pre_upgrade: Option<bool>,
) -> Result<serde_json::Value, String> {
    create_backup(
        &state.services.db,
        &state.services.config.backups_dir,
        if pre_upgrade.unwrap_or(false) {
            "pre-upgrade"
        } else {
            "desktop"
        },
    )
    .await
    .map_err(|e| e.to_string())
}

/// Phase 7 Rollback Command: finds the most recent `pre-upgrade` SQLite backup, verifies its
/// integrity, and restores it safely (keeping a safety copy of the current DB).
#[tauri::command]
async fn rollback_last_upgrade(state: State<'_, DesktopState>) -> Result<String, String> {
    let dir = &state.services.config.backups_dir;
    let mut candidates: Vec<PathBuf> = std::fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("verk-backup-pre-upgrade-") && n.ends_with(".db"))
        })
        .collect();
    candidates.sort();
    let latest = candidates
        .pop()
        .ok_or_else(|| "No pre-upgrade backup found to roll back to".to_string())?;
    let pending = pending_restore_path(&state.services.config.db_path);
    let staged = verk_services::operations::restore_backup(&latest, &pending)
        .await
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "Verified rollback staged at {}. Restart Verk to apply it.",
        staged.display()
    ))
}

/// One-click MCP configuration installer for Cursor, Claude Desktop, Codex, VS Code, Windsurf.
/// When `api_key` is omitted or empty, writes a zero-secret OAuth 2.1 URL-only config so the
/// IDE/agent authenticates via Verk's OAuth consent screen without storing static keys on disk.
#[tauri::command]
async fn setup_mcp_client(
    state: State<'_, DesktopState>,
    client: String,
    api_key: Option<String>,
) -> Result<String, String> {
    let home = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    let target = match client.to_lowercase().as_str() {
        "cursor" => home.join(".cursor").join("mcp.json"),
        "claude" => home.join(".claude").join("mcp.json"),
        "claude-code" => home.join(".claude.json"),
        "codex" => home.join(".codex").join("mcp.json"),
        "vscode" => home.join(".vscode").join("mcp.json"),
        "windsurf" => home
            .join(".codeium")
            .join("windsurf")
            .join("mcp_config.json"),
        "postqode" => home.join(".postqode").join("mcp.json"),
        other => return Err(format!("Unsupported MCP client: {other}")),
    };

    write_mcp_client_config(&target, &state.server_url, api_key.as_deref().unwrap_or(""))?;
    Ok(target.display().to_string())
}

/// Writes the canonical Verk AI Agent skill bundle (`SKILL.md` + `references/*.md` + `agents/openai.yaml`)
/// into `target_dir` safely without traversing symlinked parent directories.
pub fn write_verk_skill_bundle(target_dir: &Path) -> Result<usize, String> {
    reject_symlinked_parents(target_dir)?;
    if target_dir
        .symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err("Refusing to write into a symlinked skill directory".to_string());
    }
    std::fs::create_dir_all(target_dir).map_err(|e| e.to_string())?;
    let mut written = 0usize;
    for (rel_path, content) in verk_services::skill_bundle::skill_bundle_files() {
        let dest = target_dir.join(rel_path);
        reject_symlinked_parents(&dest)?;
        if dest
            .symlink_metadata()
            .is_ok_and(|meta| meta.file_type().is_symlink())
        {
            return Err(format!(
                "Refusing to overwrite symlinked skill file {rel_path}"
            ));
        }
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let temp = dest.with_extension(format!("tmp-{}", verk_domain::new_id()));
        let write_result = (|| -> Result<(), String> {
            let mut options = OpenOptions::new();
            options.create_new(true).write(true);
            let mut file = options.open(&temp).map_err(|e| e.to_string())?;
            file.write_all(content.as_bytes())
                .map_err(|e| e.to_string())?;
            file.sync_all().map_err(|e| e.to_string())?;
            std::fs::rename(&temp, &dest).map_err(|e| e.to_string())?;
            Ok(())
        })();
        if write_result.is_err() {
            let _ = std::fs::remove_file(&temp);
        }
        write_result?;
        written += 1;
    }
    Ok(written)
}

/// One-click installer for the Verk AI agent skill (`SKILL.md` + references).
#[tauri::command]
async fn install_verk_skill(target: String) -> Result<String, String> {
    let home = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."));

    let dest = match target.to_lowercase().as_str() {
        "cursor" => home.join(".cursor").join("skills").join("verk"),
        "claude" => home.join(".claude").join("skills").join("verk"),
        "codex" => home.join(".codex").join("skills").join("verk"),
        "postqode" => home.join(".postqode").join("skills").join("verk"),
        "agents" => home.join(".agents").join("skills").join("verk"),
        other => return Err(format!("Unsupported skill target: {other}")),
    };

    let count = write_verk_skill_bundle(&dest)?;
    Ok(format!("Installed {count} files to {}", dest.display()))
}

pub fn run() {
    let filter = tracing_subscriber::EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt()
        .json()
        .with_env_filter(filter)
        .try_init();

    let runtime = tokio::runtime::Runtime::new().expect("Failed to start Tokio runtime");
    let mut config = AppConfig::from_env();
    config.host = "127.0.0.1".to_string();
    match runtime.block_on(apply_pending_restore(&config.db_path)) {
        Ok(Some(safety)) => info!(path = %safety.display(), "Applied pending offline rollback"),
        Ok(None) => {}
        Err(error) => {
            warn!(%error, "Pending rollback could not be applied; refusing to start");
            return;
        }
    }
    let server_url = format!("http://127.0.0.1:{}", config.port);
    let app_dir = std::env::var_os("APPDIR").map(PathBuf::from);
    let bundled_ui = std::env::current_exe()
        .ok()
        .and_then(|exe| resolve_bundled_ui(&exe, app_dir.as_deref()));
    if let Some(dir) = bundled_ui {
        config.ui_dist_dir = Some(dir);
    }
    let server_port = config.port;
    let version_marker = config.data_dir.join(".verk-version");
    let current_ver = env!("CARGO_PKG_VERSION");
    let upgrading = std::fs::read_to_string(&version_marker)
        .ok()
        .as_deref()
        .map(str::trim)
        != Some(current_ver);
    if upgrading
        && config.db_path.try_exists().unwrap_or(true)
        && let Err(error) = runtime.block_on(verk_services::operations::snapshot_before_upgrade(
            &config.db_path,
            &config.backups_dir,
        ))
    {
        warn!(%error, "Pre-upgrade backup failed; refusing to migrate");
        return;
    }
    let services = runtime
        .block_on(AppServices::initialize(config))
        .expect("Failed to initialize Verk services");
    if upgrading && let Err(error) = std::fs::write(&version_marker, current_ver) {
        warn!(%error, "Could not persist desktop version marker");
    }

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let srv_services = services.clone();
    runtime.spawn(async move {
        if let Err(e) = verk_server::serve(srv_services, async move {
            let _ = shutdown_rx.await;
        })
        .await
        {
            warn!(error = %e, "Embedded Verk server stopped with error");
        }
    });

    if !wait_for_server(server_port, 100, std::time::Duration::from_millis(50)) {
        warn!(
            server_port,
            "Embedded Verk server did not become ready; refusing to open the desktop shell"
        );
        return;
    }

    let run_in_background = Arc::new(AtomicBool::new(true));
    let bg_for_window = run_in_background.clone();
    let url_for_tray = server_url.clone();
    let url_for_shortcut = server_url.clone();

    let desktop_state = DesktopState {
        services,
        run_in_background,
        server_url: server_url.clone(),
    };

    let app_res = tauri::Builder::default()
        .manage(desktop_state)
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            let deep = args.iter().find(|a| a.starts_with("verk://"));
            let route = deep
                .map(|u| route_from_deep_link(u))
                .unwrap_or_else(|| "/".to_string());
            focus_and_navigate(app, &route);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, _shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        open_quick_capture_window(app, &url_for_shortcut);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            // The main window loads from the embedded server so relative `/api` calls work.
            let mut main_window = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("Missing main window config")?;
            main_window.url = WebviewUrl::External(url_for_tray.parse()?);
            #[cfg(target_os = "windows")]
            {
                // On Windows, render a unified single-row VS Code-style titlebar + menu inside
                // the WebView rather than stacking a separate Win32 menu bar beneath the caption.
                main_window.decorations = false;
            }
            WebviewWindowBuilder::from_config(app, &main_window)?.build()?;

            // Register global quick-capture shortcut (Ctrl+Shift+V / Cmd+Shift+V)
            if let Err(e) = app.global_shortcut().register("CmdOrCtrl+Shift+V") {
                warn!(error = %e, "Could not register global quick-capture shortcut");
            }

            // Deep link handler (`verk://...`)
            let handle_for_dl = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                if let Some(first) = event.urls().first() {
                    let route = route_from_deep_link(first.as_str());
                    focus_and_navigate(&handle_for_dl, &route);
                }
            });

            // Native Application Menu (macOS global menu bar / Linux native chrome;
            // Windows renders the unified single-row menu inside the custom titlebar).
            #[cfg(not(target_os = "windows"))]
            app.set_menu(build_application_menu(app.handle())?)?;

            // System Tray Icon & Menu
            let tray_show = MenuItem::with_id(app, "tray-show", "Show Verk", true, None::<&str>)?;
            let tray_quick = MenuItem::with_id(
                app,
                "tray-quick",
                "Quick Capture (Ctrl+Shift+V)",
                true,
                None::<&str>,
            )?;
            let tray_quit = MenuItem::with_id(app, "tray-quit", "Quit Verk", true, None::<&str>)?;
            let tray_menu = Menu::with_items(
                app,
                &[
                    &tray_show,
                    &tray_quick,
                    &PredefinedMenuItem::separator(app)?,
                    &tray_quit,
                ],
            )?;

            let url_tray_click = url_for_tray.clone();
            let mut tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Verk — Local-first Issue Tracker")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "tray-show" => focus_and_navigate(app, "/"),
                    "tray-quick" => open_quick_capture_window(app, &url_tray_click),
                    "tray-quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        focus_and_navigate(tray.app_handle(), "/");
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _ = tray_builder.build(app)?;

            let url_menu = url_for_tray.clone();
            app.on_menu_event(move |app, event| match event.id.as_ref() {
                "menu-new-window" => open_main_window(app, &url_menu),
                "menu-quick-capture" => open_quick_capture_window(app, &url_menu),
                "menu-backup" => {
                    if let Some(st) = app.try_state::<DesktopState>() {
                        let db = st.services.db.clone();
                        let dir = st.services.config.backups_dir.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = create_backup(&db, &dir, "menu").await;
                        });
                    }
                }
                "menu-command-palette" => {
                    emit_to_main(app, "verk://menu-action", "command-palette")
                }
                "menu-reload" => emit_to_main(app, "verk://menu-action", "reload"),
                "menu-toggle-theme" => emit_to_main(app, "verk://menu-action", "toggle-theme"),
                "menu-user-guide" => open_external_url(
                    "https://github.com/rejisterjack/verk/blob/dev/docs/desktop-user-guide.md",
                ),
                "menu-report-issue" => {
                    open_external_url("https://github.com/rejisterjack/verk/issues/new")
                }
                id => {
                    if let Some(section) = menu_section(id) {
                        emit_to_main(app, "verk://navigate-section", section);
                    }
                }
            });

            info!("Verk Desktop host ready");
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.label() == "main"
                && bg_for_window.load(Ordering::Relaxed)
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_status,
            set_background_mode,
            set_autostart,
            send_native_notification,
            open_new_window,
            open_quick_capture,
            trigger_local_backup,
            rollback_last_upgrade,
            setup_mcp_client,
            install_verk_skill,
            open_external_link,
            check_app_update,
            download_app_update,
            install_downloaded_update,
        ])
        .run(tauri::generate_context!());

    let _ = shutdown_tx.send(());
    if let Err(e) = app_res {
        eprintln!("Verk Desktop exited with error: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::{menu_section, route_from_deep_link};

    #[test]
    fn deep_links_map_to_application_routes() {
        assert_eq!(route_from_deep_link("verk://home"), "/");
        for invalid in [
            "verk:////other.host",
            "verk://t/../api",
            "verk://issue/ENG-2?redirect=elsewhere",
            "https://other.host",
        ] {
            assert_eq!(route_from_deep_link(invalid), "/");
        }
        assert_eq!(route_from_deep_link("verk://new"), "/quick-capture");
        assert_eq!(
            route_from_deep_link("verk://issue/ENG-42"),
            "/resolve/issue/ENG-42"
        );
        assert_eq!(
            route_from_deep_link("verk://t/acme/issues"),
            "/t/acme/issues"
        );
    }

    #[test]
    fn menu_ids_map_to_supported_sections() {
        assert_eq!(menu_section("menu-go-issues"), Some("issues"));
        assert_eq!(menu_section("menu-go-agents"), Some("agents"));
        assert_eq!(menu_section("menu-settings"), Some("settings"));
        assert_eq!(menu_section("menu-unknown"), None);
    }
}
