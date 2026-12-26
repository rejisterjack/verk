use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::time::{SystemTime, UNIX_EPOCH};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("CLI crate is in the workspace crates directory")
        .to_path_buf()
}

fn temp_dir(test: &str) -> PathBuf {
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("clock is after Unix epoch")
        .as_nanos();
    std::env::temp_dir().join(format!(
        "verk-export-types-{test}-{}-{nonce}",
        std::process::id()
    ))
}

fn run(current_dir: &Path, arguments: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_verk"))
        .current_dir(current_dir)
        .args(arguments)
        .output()
        .expect("export-types command runs")
}

#[test]
fn one_command_generates_identical_ui_and_sdk_contracts() {
    let root = temp_dir("dual-output");
    fs::create_dir_all(&root).expect("temporary root is created");

    let output = run(&root, &["export-types"]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );

    let generated_ui = fs::read(root.join("ui/src/lib/generated-types.ts")).unwrap();
    let generated_sdk = fs::read(root.join("sdk/generated-types.ts")).unwrap();
    assert_eq!(generated_ui, generated_sdk);
    assert_eq!(
        generated_ui,
        fs::read(workspace_root().join("ui/src/lib/generated-types.ts")).unwrap()
    );
    assert_eq!(
        generated_sdk,
        fs::read(workspace_root().join("sdk/generated-types.ts")).unwrap()
    );

    fs::remove_dir_all(root).expect("temporary root is removed");
}

#[test]
fn check_mode_is_byte_for_byte_and_rejects_drift() {
    let root = workspace_root();
    let current = run(&root, &["export-types", "--check"]);
    assert!(
        current.status.success(),
        "{}",
        String::from_utf8_lossy(&current.stderr)
    );

    let temporary = temp_dir("check");
    fs::create_dir_all(&temporary).expect("temporary root is created");
    let stale = temporary.join("generated-types.ts");
    fs::write(&stale, "// stale\n").unwrap();
    let drift = run(
        &root,
        &[
            "export-types",
            "--check",
            "--output",
            stale.to_str().unwrap(),
        ],
    );
    assert!(!drift.status.success());
    assert!(
        String::from_utf8_lossy(&drift.stderr).contains("generated TypeScript contracts are stale")
    );

    fs::remove_dir_all(temporary).expect("temporary root is removed");
}
