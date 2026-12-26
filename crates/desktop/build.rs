fn main() {
    // Declaring the app commands generates `allow-*` permissions, which the
    // localhost-served UI needs in order to call them.
    let manifest = tauri_build::AppManifest::new().commands(&[
        "get_desktop_status",
        "set_background_mode",
        "set_autostart",
        "send_native_notification",
        "open_new_window",
        "open_quick_capture",
        "trigger_local_backup",
        "rollback_last_upgrade",
        "setup_mcp_client",
        "open_external_link",
        "check_app_update",
        "download_app_update",
        "install_downloaded_update",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run tauri-build");
}
