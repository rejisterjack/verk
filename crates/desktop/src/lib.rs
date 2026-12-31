mod launch;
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
use verk_services::AppConfig;
use verk_services::backup::create_backup;

#[tauri::command]
async fn device_board(
    handle: AppHandle,
    runner: State<'_, launch::Runner>,
    import_legacy: Option<bool>,
    state: State<'_, DesktopState>,
    update: Option<verk_services::personal::Board>,
) -> Result<serde_json::Value, String> {
    let dir = state.config.data_dir.clone();
    let key = state
        .setup
        .services()
        .ok_or("Sign in to use saved device tasks")?
        .secrets;
    if import_legacy.unwrap_or(false) {
        use tauri_plugin_dialog::DialogExt;
        if update.is_some() {
            return Err("Import separately from saving a task.".into());
        }
        let source = handle
            .dialog()
            .file()
            .set_title("Select the original device board key file")
            .blocking_pick_file()
            .ok_or("Import cancelled.")?
            .into_path()
            .map_err(|_| "Choose a local file.")?;
        state.setup.services().ok_or("Session ended")?;
        let (worker, root, secret) = (runner.inner().clone(), dir.clone(), key.clone());
        tokio::task::spawn_blocking(move || worker.import_device(&root, &secret, &source))
            .await
            .map_err(|_| "Import failed.")??;
    }
    let legacy = (dir.join("device-planner/board.enc").exists()
        || dir.join("run-history/device").exists())
        && !dir
            .join("device-planner")
            .join(key.local_namespace())
            .join("board.enc")
            .exists();
    let board = tokio::task::spawn_blocking(move || {
        verk_services::personal::personal_board(&dir, &key, update)
    })
    .await
    .map_err(|_| "Unable to access device work")?
    .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({"board":board,"legacy":legacy}))
}

pub struct DesktopState {
    pub setup: verk_server::setup::Setup,
    pub config: AppConfig,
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
    pub updater_configured: bool,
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
    if let Some(servers) = existing.get("mcpServers") {
        if !servers.is_object() || servers.get("verk").is_some_and(|value| !value.is_object()) {
            return Err("Existing MCP configuration contains invalid server settings".into());
        }
    } else {
        existing["mcpServers"] = serde_json::json!({});
    }
    if !api_key.trim().is_empty() {
        return Err("Use OAuth discovery instead of writing API keys to editor settings.".into());
    }
    existing["mcpServers"]["verk"] = serde_json::json!({"url": format!("{server_url}/api/mcp")});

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
        if !query.is_empty()
            && query.len() <= 8192
            && !query.chars().any(char::is_control)
            && !query.contains(['#', '\\', '\r', '\n'])
            && !query.contains("..")
        {
            return format!("/oauth/authorize?{query}");
        }
        return "/".into();
    }
    let (trimmed, suffix) = trimmed.split_at(trimmed.find(['?', '#']).unwrap_or(trimmed.len()));
    if trimmed.starts_with('/')
        || trimmed.len() + suffix.len() > 4096
        || !trimmed
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'/'))
        || trimmed.contains("//")
        || suffix.contains(['\\', '\r', '\n'])
        || suffix.chars().any(char::is_control)
    {
        return "/".into();
    }
    let (query, fragment) = suffix.split_once('#').unwrap_or((suffix, ""));
    if !fragment
        .bytes()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return "/".into();
    }
    if !query.is_empty()
        && !query.trim_start_matches('?').split('&').all(|pair| {
            pair.split_once('=').is_some_and(|(key, val)| {
                matches!(
                    key,
                    "issue"
                        | "project"
                        | "document"
                        | "view"
                        | "cycle"
                        | "initiative"
                        | "tab"
                        | "priority"
                        | "status"
                        | "mode"
                ) && !val.is_empty()
                    && val
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
            })
        })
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
            return format!("/resolve/issue/{ident}{suffix}");
        }
        return "/".into();
    }
    let segments: Vec<_> = trimmed.split('/').collect();
    if matches!(
        segments.as_slice(),
        ["t", _, _, ..]
            | ["w", _]
            | ["w", _, "knowledge", ..]
            | [
                _,
                "team" | "project" | "document" | "issue" | "cycle" | "view" | "initiative",
                _,
                ..
            ]
    ) && segments[0] != "api"
    {
        format!("/{trimmed}{suffix}")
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
    if app.state::<DesktopState>().setup.services().is_none() {
        focus_and_navigate(app, "/");
        return;
    }
    let label = format!("window-{}", verk_domain::new_id());
    if let Ok(parsed) = server_url.parse() {
        let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::External(parsed))
            .incognito(true)
            .title("Verk")
            .disable_drag_drop_handler()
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
    let result = std::process::Command::new("rundll32.exe")
        .args(["url.dll,FileProtocolHandler", url])
        .spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(url).spawn();

    if let Err(error) = result {
        warn!(%error, "Could not open external URL");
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

fn capture_url(server_url: &str, team_id: Option<&str>) -> Result<tauri::Url, String> {
    let mut url = tauri::Url::parse(&format!("{server_url}/quick-capture"))
        .map_err(|_| "Invalid capture URL")?;
    if let Some(id) = team_id {
        url.query_pairs_mut().append_pair("teamId", id);
    }
    Ok(url)
}

fn open_quick_capture_window(
    app: &AppHandle,
    server_url: &str,
    team_id: Option<&str>,
) -> Result<(), String> {
    if app.state::<DesktopState>().setup.services().is_none() {
        focus_and_navigate(app, "/");
        return Ok(());
    }
    // Isolate drafts. A reused window may already contain a draft for a
    // different team, even when both launches originated on the same page.
    let label = format!("window-capture-{}", verk_domain::new_id());
    let url = capture_url(server_url, team_id)?;
    WebviewWindowBuilder::new(app, &label, WebviewUrl::External(url))
        .incognito(true)
        .title("Quick Capture — Verk")
        .inner_size(560.0, 420.0)
        .resizable(false)
        .center()
        .always_on_top(true)
        .build()
        .map_err(|_| "Could not open Quick Capture".to_owned())?;
    Ok(())
}

#[tauri::command]
fn setup_code(
    window: tauri::WebviewWindow,
    state: State<'_, DesktopState>,
) -> Result<String, String> {
    let url = window.url().map_err(|_| "Invalid window")?;
    if url.origin().ascii_serialization() != state.server_url
        || (window.label() != "main" && state.setup.services().is_none())
    {
        return Err("Sign in from the main Verk window.".into());
    }
    Ok(state.setup.launch_code())
}

// Report the presence of a signed feed. The updater plugin remains
// responsible for validating the key and verifying each download.
fn updater_configured(config: &serde_json::Value) -> bool {
    config["pubkey"]
        .as_str()
        .is_some_and(|key| !key.trim().is_empty())
        && config["endpoints"].as_array().is_some_and(|urls| {
            !urls.is_empty()
                && urls.iter().all(|value| {
                    value
                        .as_str()
                        .and_then(|url| tauri::Url::parse(url).ok())
                        .is_some_and(|url| url.scheme() == "https" && url.host().is_some())
                })
        })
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
        data_dir: state.config.data_dir.display().to_string(),
        run_in_background: state.run_in_background.load(Ordering::Relaxed),
        autostart_enabled,
        updater_configured: app
            .config()
            .plugins
            .0
            .get("updater")
            .is_some_and(updater_configured),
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
fn enable_inbox_alerts(app: AppHandle) -> Result<bool, String> {
    app.notification()
        .request_permission()
        .map(|p| p == tauri_plugin_notification::PermissionState::Granted)
        .map_err(|_| "Could not request permission to send alerts".to_owned())
}

#[tauri::command]
fn notify_inbox(app: AppHandle, ticket: String) -> Result<(), String> {
    if ticket.len() != 36 || !ticket.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
        return Err("Invalid alert reference".into());
    }
    let notifications = app.notification();
    if !matches!(
        notifications.permission_state(),
        Ok(tauri_plugin_notification::PermissionState::Granted)
    ) {
        return Err("Desktop alerts are disabled".into());
    }
    notifications
        .builder()
        .title("Verk")
        .body("New activity in your inbox")
        .extra("ticket", ticket)
        .show()
        .map_err(|_| "Could not show a desktop alert".to_owned())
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
    state.setup.services().ok_or("Sign in first")?;
    if !path.starts_with('/') || path.starts_with("//") || path.contains('\\') {
        return Err("Invalid window path".into());
    }
    let full = format!("{}{}", state.server_url, path);
    let parsed = full.parse().map_err(|e| format!("Invalid URL: {e}"))?;
    let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(parsed))
        .incognito(true)
        .title(title.unwrap_or_else(|| "Verk".to_string()))
        .disable_drag_drop_handler()
        .inner_size(1200.0, 800.0)
        .center();
    #[cfg(target_os = "windows")]
    let builder = builder.decorations(false);
    builder.build().map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
async fn open_quick_capture(
    app: AppHandle,
    state: State<'_, DesktopState>,
    team_id: Option<String>,
) -> Result<(), String> {
    open_quick_capture_window(&app, &state.server_url, team_id.as_deref())
}

#[tauri::command]
async fn open_passkey_browser(token: String) -> Result<bool, String> {
    if token.len() != 58 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid passkey handoff".into());
    }
    let destination = format!("http://localhost:23817/passkey-browser#{token}");
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer.exe")
        .arg(destination)
        .spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(destination).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let result = std::process::Command::new("xdg-open")
        .arg(destination)
        .spawn();
    result
        .map(|_| true)
        .map_err(|_| "Could not launch the passkey browser".into())
}

/// Deliver only loopback OAuth callbacks here. Navigating the primary WebView
/// would replace the running workspace with the editor's callback page.
fn local_callback(raw: &str) -> Result<reqwest::Url, String> {
    let uri = reqwest::Url::parse(raw).map_err(|_| "Invalid callback URL")?;
    if uri.scheme() != "http"
        || !matches!(uri.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))
        || !uri.port().is_some_and(|p| p > 0 && p != 23817)
        || !uri.username().is_empty()
        || uri.password().is_some()
        || uri.fragment().is_some()
        || !uri
            .query_pairs()
            .any(|(k, v)| (k == "code" && !v.is_empty()) || (k == "error" && v == "access_denied"))
    {
        return Err("Expected a local OAuth callback".into());
    }
    Ok(uri)
}

#[tauri::command]
async fn deliver_mcp_callback(url: String) -> Result<bool, String> {
    let callback = local_callback(&url)?;
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|_| "Could not start the callback")?;
    let response = client
        .get(callback)
        .send()
        .await
        .map_err(|_| "The editor did not receive the callback. Reconnect from the editor.")?;
    if !response.status().is_success() && !response.status().is_redirection() {
        return Err("The editor rejected the callback. Reconnect from the editor.".into());
    }
    Ok(true)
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

const GITHUB_RELEASE_DOWNLOAD_PREFIX: &str =
    "https://github.com/rejisterjack/verk/releases/download/";

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct GitHubReleaseAsset {
    pub name: String,
    pub browser_download_url: String,
    pub size: u64,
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

// Only accept bytes already fetched with the signed-in webview's session.
// Never resolve a caller-supplied URL or local path in the native host.
#[tauri::command]
async fn save_attachment(
    name: String,
    data: String,
    handle: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<bool, String> {
    use base64::Engine;
    use std::io::Write;
    use tauri_plugin_dialog::DialogExt;
    const MAX: usize = 25 * 1024 * 1024;
    state.setup.services().ok_or("Session ended")?;
    if data.len() > MAX.div_ceil(3) * 4 {
        return Err("Attachment too large".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|_| "Invalid attachment")?;
    if bytes.len() > MAX {
        return Err("Attachment too large".into());
    }
    let suggestion: String = name
        .chars()
        .take(180)
        .map(|c| {
            if c.is_alphanumeric() || " ._-()".contains(c) {
                c
            } else {
                '_'
            }
        })
        .collect();
    let suggestion = suggestion.trim_matches(['.', ' ']);
    let Some(target) = handle
        .dialog()
        .file()
        .set_title("Save Verk attachment")
        .set_file_name(if suggestion.is_empty() {
            "attachment"
        } else {
            suggestion
        })
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = target.into_path().map_err(|_| "Select a local file")?;
    state.setup.services().ok_or("Session ended")?;
    let mut opts = std::fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts
        .open(&path)
        .map_err(|_| "Choose a new filename in a writable folder")?;
    if file
        .write_all(&bytes)
        .and_then(|_| file.sync_all())
        .is_err()
    {
        drop(file);
        let _ = std::fs::remove_file(path);
        return Err("Could not save the attachment".into());
    }
    Ok(true)
}

#[tauri::command]
async fn export_recovery_key(
    attempt: String,
    handle: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<bool, String> {
    use std::io::Write;
    use tauri_plugin_dialog::DialogExt;
    let key = state
        .setup
        .recovery_key(&attempt)
        .await
        .map_err(|_| "Confirm the workspace owner and check Drive access")?;
    let Some(target) = handle
        .dialog()
        .file()
        .set_title("Save private Verk recovery key")
        .set_file_name("verk-recovery-key.txt")
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = target.into_path().map_err(|_| "Select a local file")?;
    state.setup.services().ok_or("Session ended")?;
    let mut opts = std::fs::OpenOptions::new();
    opts.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path).map_err(|_| "Choose a new private file")?;
    file.write_all(key.as_bytes())
        .and_then(|_| file.sync_all())
        .map_err(|_| "Could not save the key")?;
    Ok(true)
}

#[tauri::command]
async fn trigger_local_backup(
    state: State<'_, DesktopState>,
    pre_upgrade: Option<bool>,
) -> Result<serde_json::Value, String> {
    let app = state.setup.services().ok_or("Connect a workspace first")?;
    create_backup(
        &app,
        None,
        if pre_upgrade.unwrap_or(false) {
            "pre-upgrade"
        } else {
            "desktop"
        },
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn rollback_last_upgrade() -> Result<String, String> {
    Err("Restore a verified .verkbackup into a fresh database with verk restore.".into())
}

/// One-click MCP configuration installer for Cursor, Claude Desktop, Codex, VS Code, Windsurf.
/// When `api_key` is omitted or empty, writes a zero-secret OAuth 2.1 URL-only config so the
/// IDE/agent authenticates via Verk's OAuth consent screen without storing static keys on disk.
#[tauri::command]
async fn setup_mcp_client(
    state: State<'_, DesktopState>,
    client: String,
    team_id: String,
) -> Result<String, String> {
    state.setup.services().ok_or("Sign in first")?;
    let home = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_path_buf())
        .ok_or("Could not locate the user home directory")?;
    let host = verk_services::mcp_hosts::McpHost::parse(&client).map_err(|e| e.to_string())?;
    let target = host.config_path(&home);
    let entry = verk_services::mcp_hosts::team_entry(host, &state.server_url, Some(&team_id), None)
        .map_err(|e| e.to_string())?;
    let outcome =
        verk_services::mcp_hosts::install_entry(host, &target, entry).map_err(|e| e.to_string())?;
    Ok(outcome.target.display().to_string())
}

#[tauri::command]
async fn rollback_mcp_client(client: String) -> Result<String, String> {
    let home = directories::BaseDirs::new()
        .map(|b| b.home_dir().to_path_buf())
        .ok_or("Could not locate the user home directory")?;
    let host = verk_services::mcp_hosts::McpHost::parse(&client).map_err(|e| e.to_string())?;
    let target = host.config_path(&home);
    let restored =
        verk_services::mcp_hosts::rollback_host_config_at(&target).map_err(|e| e.to_string())?;
    Ok(restored.display().to_string())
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
        .ok_or("Could not locate the user home directory")?;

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
    // WebAuthn requires a DNS relying party. The listener remains IPv4 loopback only.
    let server_url = format!("http://localhost:{}", config.port);
    let app_dir = std::env::var_os("APPDIR").map(PathBuf::from);
    let bundled_ui = std::env::current_exe()
        .ok()
        .and_then(|exe| resolve_bundled_ui(&exe, app_dir.as_deref()));
    if let Some(dir) = bundled_ui {
        config.ui_dist_dir = Some(dir);
    }
    let listener = match runtime.block_on(tokio::net::TcpListener::bind("127.0.0.1:23817")) {
        Ok(listener) => listener,
        Err(_) => {
            warn!("Verk could not acquire the loopback port");
            return;
        }
    };
    let setup = verk_server::setup::Setup::new(config.clone());
    let host = setup.clone();
    let lifecycle = setup.clone();
    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    runtime.spawn(async move {
        if setup
            .serve(listener, async move {
                let _ = shutdown_rx.await;
            })
            .await
            .is_err()
        {
            warn!("Embedded Verk server stopped");
        }
    });

    let run_in_background = Arc::new(AtomicBool::new(true));
    let bg_for_window = run_in_background.clone();
    let url_for_tray = server_url.clone();
    let url_for_shortcut = server_url.clone();

    let desktop_state = DesktopState {
        config,
        setup: host,
        run_in_background,
        server_url: server_url.clone(),
    };

    let app_res = tauri::Builder::default()
        .manage(desktop_state)
        .manage(launch::Runner::default())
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
                        let _ = open_quick_capture_window(app, &url_for_shortcut, None);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                lifecycle.signed_out().await;
                handle.state::<launch::Runner>().stop_all();
                for window in handle.webview_windows().values() {
                    let _ = window.hide();
                }
                // Give in-flight logout and managed child cancellation a bounded drain.
                tokio::time::sleep(std::time::Duration::from_millis(2200)).await;
                handle.restart();
            });
            // The main window loads from the embedded server so relative `/api` calls work.
            let mut main_window = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or("Missing main window config")?;
            let initial = std::env::args_os()
                .skip(1)
                .find_map(|arg| {
                    arg.to_str()
                        .filter(|arg| arg.starts_with("verk://"))
                        .map(route_from_deep_link)
                })
                .unwrap_or_else(|| "/".into());
            main_window.url = WebviewUrl::External(format!("{url_for_tray}{initial}").parse()?);
            #[cfg(target_os = "windows")]
            {
                // On Windows, render a unified single-row VS Code-style titlebar + menu inside
                // the WebView rather than stacking a separate Win32 menu bar beneath the caption.
                main_window.decorations = false;
            }
            WebviewWindowBuilder::from_config(app, &main_window)?
                .incognito(true)
                .build()?;

            // Register global quick-capture shortcut (Ctrl+Shift+V / Cmd+Shift+V)
            if let Err(e) = app.global_shortcut().register("CmdOrCtrl+Shift+V") {
                warn!(error = %e, "Could not register global quick-capture shortcut");
            }

            let alert_app = app.handle().clone();
            app.notification().on_action(move |action| {
                if action.action_id() == "tap"
                    && let Some(ticket) = action
                        .notification()
                        .and_then(|n| n.extra().get("ticket"))
                        .and_then(serde_json::Value::as_str)
                {
                    emit_to_main(&alert_app, "verk://inbox-alert", ticket);
                }
            })?;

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
            let tray_builder = TrayIconBuilder::new()
                .menu(&tray_menu)
                .tooltip("Verk — Local-first Issue Tracker")
                .on_menu_event(move |app, event| match event.id.as_ref() {
                    "tray-show" => focus_and_navigate(app, "/"),
                    "tray-quick" => {
                        let _ = open_quick_capture_window(app, &url_tray_click, None);
                    }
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

            #[cfg(target_os = "macos")]
            let tray_builder =
                tray_builder.icon_templated(tauri::include_image!("icons/tray-template.png"));
            #[cfg(not(target_os = "macos"))]
            let tray_builder = match app.default_window_icon() {
                Some(icon) => tray_builder.icon(icon.clone()),
                None => tray_builder,
            };
            let _ = tray_builder.build(app)?;

            let url_menu = url_for_tray.clone();
            app.on_menu_event(move |app, event| match event.id.as_ref() {
                "menu-new-window" => open_main_window(app, &url_menu),
                "menu-quick-capture" => {
                    let _ = open_quick_capture_window(app, &url_menu, None);
                }
                "menu-backup" => {
                    if let Some(app) = app
                        .try_state::<DesktopState>()
                        .and_then(|s| s.setup.services())
                    {
                        tauri::async_runtime::spawn(async move {
                            let _ = create_backup(&app, None, "menu").await;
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
            device_board,
            launch::repository::repository_select,
            launch::repository::repository_list,
            launch::repository::repository_bind,
            launch::start_native_run,
            launch::native_runs,
            launch::inspect::inspect_run,
            launch::device::device_repository,
            launch::device::device_run,
            launch::submit_native_run,
            launch::cancel_native_run,
            get_desktop_status,
            setup_code,
            set_background_mode,
            set_autostart,
            send_native_notification,
            enable_inbox_alerts,
            notify_inbox,
            open_new_window,
            open_quick_capture,
            trigger_local_backup,
            export_recovery_key,
            save_attachment,
            rollback_last_upgrade,
            setup_mcp_client,
            rollback_mcp_client,
            install_verk_skill,
            open_passkey_browser,
            open_external_link,
            deliver_mcp_callback,
        ])
        .run(tauri::generate_context!());

    let _ = shutdown_tx.send(());
    if let Err(e) = app_res {
        eprintln!("Verk Desktop exited with error: {e}");
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn updater_needs_a_public_key_and_secure_feed() {
        use serde_json::json;
        let mut config = json!({"pubkey":"", "endpoints":[]});
        assert!(!super::updater_configured(&config));
        config["pubkey"] = json!("public-key");
        assert!(!super::updater_configured(&config));
        config["endpoints"] = json!(["http://example.org/latest.json"]);
        assert!(!super::updater_configured(&config));
        config["endpoints"] = json!(["https://example.org/latest.json"]);
        assert!(super::updater_configured(&config));
        config["pubkey"] = json!("  ");
        assert!(!super::updater_configured(&config));
    }

    use super::{capture_url, menu_section, route_from_deep_link};

    #[test]
    fn only_local_oauth_listeners_receive_desktop_callbacks() {
        assert!(super::local_callback("http://127.0.0.1:54123/oauth/callback?code=test").is_ok());
        for invalid in [
            "http://127.0.0.1:23817/api?code=t",
            "http://localhost:1234/",
            "http://external.test:1234/?code=t",
            "http://localhost@example.test:1111/?code=t",
        ] {
            assert!(super::local_callback(invalid).is_err());
        }
        assert_eq!(
            route_from_deep_link("verk://oauth/authorize?client_id=editor&state=abc"),
            "/oauth/authorize?client_id=editor&state=abc"
        );
    }

    #[test]
    fn capture_preserves_the_requested_team_as_a_single_parameter() {
        let base = "http://127.0.0.1:23817";
        assert!(capture_url(base, None).unwrap().query().is_none());
        let url = capture_url(base, Some("alpha&teamId=beta")).unwrap();
        assert_eq!(url.path(), "/quick-capture");
        assert_eq!(url.query_pairs().count(), 1);
        assert_eq!(url.query_pairs().next().unwrap().1, "alpha&teamId=beta");
    }

    #[test]
    fn deep_links_map_to_application_routes() {
        assert_eq!(route_from_deep_link("verk://home"), "/");
        for invalid in [
            "verk:////other.host",
            "verk://t/../api",
            "verk://api/team/id",
            "verk://t/acme/docs?document=../private",
            "verk://t/acme/%2e%2e/api",
            "verk://issue/ENG-2?redirect=elsewhere",
            "https://other.host",
        ] {
            assert_eq!(route_from_deep_link(invalid), "/");
        }
        for path in [
            "t/acme/docs?document=doc-1#intro",
            "acme/project/p1?mode=detail",
            "w/acme/knowledge/doc-1",
            "acme/view/v1",
            "acme/team/ENG/board?priority=HIGH",
        ] {
            assert_eq!(
                route_from_deep_link(&format!("verk://{path}")),
                format!("/{path}")
            );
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
