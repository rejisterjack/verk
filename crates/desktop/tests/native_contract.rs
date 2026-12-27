use std::net::TcpListener;
use std::path::Path;
use std::time::Duration;

use verk_desktop_lib::{
    GitHubReleaseAsset, apply_pending_restore, bundled_ui_candidates, is_newer_version,
    pending_restore_path, resolve_bundled_ui, route_from_deep_link, select_platform_asset,
    validate_github_release_download_url, validate_update_asset_name, wait_for_server,
    write_mcp_client_config,
};

fn temporary_dir(name: &str) -> std::path::PathBuf {
    let path = std::env::temp_dir().join(format!("verk-desktop-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&path);
    std::fs::create_dir_all(&path).unwrap();
    #[cfg(unix)]
    let path = path.canonicalize().unwrap();
    path
}

#[test]
fn packaged_ui_candidates_cover_macos_linux_and_appimage_layouts() {
    let executable = Path::new("/Applications/Verk.app/Contents/MacOS/verk-desktop");
    let app_dir = Path::new("/tmp/.mount_verk");
    let candidates = bundled_ui_candidates(executable, Some(app_dir));

    assert!(candidates.contains(&Path::new("/Applications/Verk.app/Contents/Resources/ui").into()));
    assert!(candidates.contains(&Path::new("/tmp/.mount_verk/usr/lib/Verk/ui").into()));
}

#[test]
fn packaged_ui_resolution_requires_an_index_document() {
    let root = temporary_dir("resources");
    let executable = root.join("Verk.app/Contents/MacOS/verk-desktop");
    let resources = root.join("Verk.app/Contents/Resources/ui");
    std::fs::create_dir_all(&resources).unwrap();
    std::fs::write(resources.join("index.html"), "<!doctype html>").unwrap();

    assert_eq!(resolve_bundled_ui(&executable, None), Some(resources));
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn mcp_configuration_is_merged_atomically_without_losing_other_servers() {
    let root = temporary_dir("mcp");
    let target = root.join("mcp.json");
    std::fs::write(
        &target,
        r#"{"mcpServers":{"existing":{"url":"https://example.test/mcp"}}}"#,
    )
    .unwrap();

    write_mcp_client_config(&target, "http://127.0.0.1:23817", "secret-token").unwrap();
    let document: serde_json::Value =
        serde_json::from_slice(&std::fs::read(&target).unwrap()).unwrap();
    assert_eq!(
        document["mcpServers"]["existing"]["url"],
        "https://example.test/mcp"
    );
    assert_eq!(
        document["mcpServers"]["verk"]["url"],
        "http://127.0.0.1:23817/api/mcp"
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        assert_eq!(
            std::fs::metadata(&target).unwrap().permissions().mode() & 0o777,
            0o600
        );
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn readiness_probe_and_deep_links_are_deterministic() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    assert!(wait_for_server(port, 1, Duration::from_millis(1)));
    assert_eq!(
        route_from_deep_link("verk://issue/ENG-42"),
        "/resolve/issue/ENG-42"
    );
    assert_eq!(
        route_from_deep_link("verk://oauth/authorize?client_id=verk_client_1&state=xyz"),
        "/oauth/authorize?client_id=verk_client_1&state=xyz"
    );
    assert_eq!(
        route_from_deep_link("verk://oauth/authorize?client_id=../bad"),
        "/"
    );

    // Zero-key OAuth MCP config omits headers/API keys so the IDE triggers OAuth discovery.
    let root = temporary_dir("mcp-oauth-zero-key");
    let config_path = root.join("cursor").join("mcp.json");
    write_mcp_client_config(&config_path, "http://127.0.0.1:23817", "").unwrap();
    let parsed: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(&config_path).unwrap()).unwrap();
    assert_eq!(
        parsed["mcpServers"]["verk"]["url"],
        "http://127.0.0.1:23817/api/mcp"
    );
    assert!(parsed["mcpServers"]["verk"].get("headers").is_none());

    // Verk AI agent skill bundle installer writes SKILL.md + references atomically.
    let skill_dir = root.join("skills").join("verk");
    let count = verk_desktop_lib::write_verk_skill_bundle(&skill_dir).unwrap();
    assert!(count >= 5);
    assert!(skill_dir.join("SKILL.md").is_file());
    assert!(
        skill_dir
            .join("references")
            .join("mcp-operations.md")
            .is_file()
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn pending_restore_is_applied_before_sqlite_opens_and_preserves_sidecars() {
    let root = temporary_dir("rollback");
    let database = root.join("verk.db");
    let wal = root.join("verk.db-wal");
    std::fs::write(&database, b"current").unwrap();
    std::fs::write(&wal, b"wal").unwrap();
    let mut cfg = verk_services::AppConfig::from_env();
    cfg.data_dir = root.join("source");
    cfg.db_path = cfg.data_dir.join("source.db");
    cfg.backups_dir = cfg.data_dir.join("backups");
    cfg.logs_dir = cfg.data_dir.join("logs");
    cfg.files_dir = cfg.data_dir.join("files");
    let services = verk_services::AppServices::initialize(cfg).await.unwrap();
    let staged = pending_restore_path(&database);
    std::fs::write(&staged, b"corrupt").unwrap();
    assert!(apply_pending_restore(&database).await.is_err());
    assert_eq!(std::fs::read(&database).unwrap(), b"current");
    std::fs::remove_file(&staged).unwrap();
    services.db.backup_to(&staged).await.unwrap();
    // Wait for SQLx to close the SQLite handles before deleting the fixture on Windows.
    services.db.reader().close().await;
    services.db.writer().close().await;
    drop(services);
    let expected = std::fs::read(&staged).unwrap();

    let safety = apply_pending_restore(&database).await.unwrap().unwrap();
    assert_eq!(std::fs::read(&database).unwrap(), expected);
    assert_eq!(std::fs::read(&safety).unwrap(), b"current");
    let mut safety_wal = safety.as_os_str().to_os_string();
    safety_wal.push("-wal");
    assert_eq!(std::fs::read(safety_wal).unwrap(), b"wal");
    assert!(!pending_restore_path(&database).exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(unix)]
#[test]
fn mcp_configuration_rejects_symlinked_parent_directories() {
    use std::os::unix::fs::symlink;

    let root = temporary_dir("mcp-symlink-parent");
    let real = root.join("real");
    let linked = root.join("linked");
    std::fs::create_dir(&real).unwrap();
    symlink(&real, &linked).unwrap();

    let error = write_mcp_client_config(
        &linked.join("mcp.json"),
        "http://127.0.0.1:23817",
        "secret-token",
    )
    .unwrap_err();
    assert!(error.contains("symlinked configuration directory"));
    assert!(!real.join("mcp.json").exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn in_app_updater_validates_versions_github_urls_and_platform_assets() {
    assert!(is_newer_version("0.2.0", "0.2.1"));
    assert!(is_newer_version("0.2.0", "v0.3.0"));
    assert!(is_newer_version("0.2.9", "1.0.0"));
    assert!(!is_newer_version("0.2.0", "0.2.0"));
    assert!(!is_newer_version("0.2.1", "0.2.0"));
    assert!(!is_newer_version("0.2.0", "invalid"));

    assert!(
        validate_github_release_download_url(
            "https://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_x64-setup.exe"
        )
        .is_ok()
    );
    assert!(
        validate_github_release_download_url(
            "http://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_x64-setup.exe"
        )
        .is_err()
    );
    assert!(
        validate_github_release_download_url(
            "https://evil.example/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_x64-setup.exe"
        )
        .is_err()
    );
    assert!(
        validate_github_release_download_url(
            "https://github.com/rejisterjack/verk/releases/download/v0.2.1/../../evil.exe"
        )
        .is_err()
    );
    assert!(validate_update_asset_name("Verk_0.2.1_x64-setup.exe").is_ok());
    assert!(validate_update_asset_name("../Verk_0.2.1_x64-setup.exe").is_err());
    assert!(validate_update_asset_name("payload.ps1").is_err());

    let assets = vec![
        GitHubReleaseAsset {
            name: "Verk_0.2.1_x64_en-US.msi".into(),
            browser_download_url: "https://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_x64_en-US.msi".into(),
            size: 17_000_000,
        },
        GitHubReleaseAsset {
            name: "Verk_0.2.1_x64-setup.exe".into(),
            browser_download_url: "https://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_x64-setup.exe".into(),
            size: 11_000_000,
        },
        GitHubReleaseAsset {
            name: "Verk_0.2.1_universal.dmg".into(),
            browser_download_url: "https://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_universal.dmg".into(),
            size: 14_000_000,
        },
        GitHubReleaseAsset {
            name: "Verk_0.2.1_amd64.AppImage".into(),
            browser_download_url: "https://github.com/rejisterjack/verk/releases/download/v0.2.1/Verk_0.2.1_amd64.AppImage".into(),
            size: 18_000_000,
        },
    ];
    assert_eq!(
        select_platform_asset(&assets, "windows").map(|a| a.name.as_str()),
        Some("Verk_0.2.1_x64-setup.exe")
    );
    assert_eq!(
        select_platform_asset(&assets, "macos").map(|a| a.name.as_str()),
        Some("Verk_0.2.1_universal.dmg")
    );
    assert_eq!(
        select_platform_asset(&assets, "linux").map(|a| a.name.as_str()),
        Some("Verk_0.2.1_amd64.AppImage")
    );
}

#[test]
fn mcp_setup_is_repeatable_and_preserves_malformed_settings() {
    let root = temporary_dir("mcp-safe");
    let target = root.join("mcp.json");
    let install = || write_mcp_client_config(&target, "http://127.0.0.1:23817", "");
    install().unwrap();
    let first = std::fs::read(&target).unwrap();
    install().unwrap();
    assert_eq!(std::fs::read(&target).unwrap(), first);
    for malformed in [
        r#"{"mcpServers":[]}"#,
        r#"{"mcpServers":{"verk":"custom"}}"#,
        "{",
    ] {
        std::fs::write(&target, malformed).unwrap();
        assert!(install().is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), malformed);
    }
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn native_setup_and_installation_are_limited_to_workspace_windows() {
    let basic: serde_json::Value =
        serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
    let workspace: serde_json::Value =
        serde_json::from_str(include_str!("../capabilities/workspace.json")).unwrap();
    assert_eq!(
        workspace["windows"],
        serde_json::json!(["main", "window-*"])
    );
    for permission in [
        "allow-install-verk-skill",
        "allow-setup-mcp-client",
        "updater:allow-install",
        "allow-rollback-last-upgrade",
    ] {
        let value = serde_json::json!(permission);
        assert!(!basic["permissions"].as_array().unwrap().contains(&value));
        assert!(
            workspace["permissions"]
                .as_array()
                .unwrap()
                .contains(&value)
        );
    }
}
