fn main() {
    // Declaring the app commands generates `allow-*` permissions, which the
    // localhost-served UI needs in order to call them.
    let manifest = tauri_build::AppManifest::new().commands(&[
        "get_desktop_status",
        "setup_code",
        "set_background_mode",
        "set_autostart",
        "send_native_notification",
        "open_new_window",
        "open_quick_capture",
        "trigger_local_backup",
        "export_recovery_key",
        "save_attachment",
        "rollback_last_upgrade",
        "setup_mcp_client",
        "install_verk_skill",
        "device_board",
        "rollback_mcp_client",
        "deliver_mcp_callback",
        "repository_select",
        "repository_list",
        "repository_bind",
        "start_native_run",
        "native_runs",
        "inspect_run",
        "device_repository",
        "device_run",
        "submit_native_run",
        "cancel_native_run",
        "open_external_link",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run tauri-build");
}
