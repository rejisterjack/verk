use super::{Response, Session, confirm};
use crate::DesktopState;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use verk_services::mcp_hosts::{McpHost, install_with_backup, team_entry};

const STORAGE: &str = "Cannot read or update the encrypted repository list.";
const GIT: &str =
    "Git could not complete this operation. Check the repository and Git installation.";
static LOCK: Mutex<()> = Mutex::new(());

pub(super) fn executable(name: &str) -> Option<PathBuf> {
    let mut dirs = Vec::new();
    if cfg!(unix) {
        if name == "git" {
            dirs.push(PathBuf::from("/usr/bin"));
        }
        if let Some(base) = directories::BaseDirs::new() {
            dirs.push(base.home_dir().join(".local/bin"));
        }
        dirs.extend([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ]);
    }
    dirs.extend(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    ));
    let file = format!("{name}{}", std::env::consts::EXE_SUFFIX);
    dirs.into_iter()
        .filter(|p| p.is_absolute())
        .map(|p| p.join(&file))
        .find(|p| p.is_file())
}
pub(super) fn clean(command: &mut Command) {
    command.env_clear();
    for k in [
        "HOME",
        "USERPROFILE",
        "USER",
        "PATH",
        "SystemRoot",
        "WINDIR",
        "LOCALAPPDATA",
        "APPDATA",
        "TEMP",
        "TMP",
        "TMPDIR",
        "LANG",
        "LC_ALL",
        "PATHEXT",
    ] {
        if let Some(v) = std::env::var_os(k) {
            command.env(k, v);
        }
    }
}
pub(super) fn git(root: &Path, args: &[&str]) -> Response<String> {
    let mut cmd =
        Command::new(executable("git").ok_or("Install Git before connecting a repository.")?);
    clean(&mut cmd);
    let mut child = cmd
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            if cfg!(windows) {
                "core.hooksPath=NUL"
            } else {
                "core.hooksPath=/dev/null"
            },
        ])
        .args(args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| GIT)?;
    // Cap before allocating the output. A small working copy can replace
    // a very large tracked blob, so metadata on disk is insufficient.
    const LIMIT: u64 = 4 * 1024 * 1024;
    let mut out = Vec::new();
    if !child
        .stdout
        .take()
        .is_some_and(|r| r.take(LIMIT + 1).read_to_end(&mut out).is_ok())
        || out.len() as u64 > LIMIT
    {
        let _ = child.kill();
        let _ = child.wait();
        return Err(
            "Git output unavailable or larger than 4 MB. Inspect the checkout in your editor."
                .into(),
        );
    }
    if !child.wait().is_ok_and(|s| s.success()) {
        return Err(GIT.into());
    }
    Ok(String::from_utf8_lossy(&out)
        .trim_end_matches(['\r', '\n'])
        .to_owned())
}
#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Repo {
    pub id: String,
    pub root: PathBuf,
}
impl Repo {
    pub fn name(&self) -> String {
        self.root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .chars()
            .filter(|c| !c.is_control())
            .collect()
    }
    pub fn head(&self) -> Response<String> {
        if !self.root.join(".git").exists()
            || self.root.canonicalize().ok().as_ref() != Some(&self.root)
            || Path::new(&git(&self.root, &["rev-parse", "--show-toplevel"])?)
                .canonicalize()
                .ok()
                .as_ref()
                != Some(&self.root)
        {
            return Err("Select the root of a Git checkout.".into());
        }
        git(&self.root, &["rev-parse", "--verify", "HEAD^{commit}"])
    }
    pub fn origin(&self) -> Option<String> {
        let remote = git(&self.root, &["remote", "get-url", "origin"]).ok()?;
        let path = remote
            .strip_prefix("git@github.com:")
            .or_else(|| remote.strip_prefix("https://github.com/"))
            .or_else(|| remote.strip_prefix("ssh://git@github.com/"))?
            .trim_end_matches('/')
            .trim_end_matches(".git");
        (path.split('/').count() == 2
            && path
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_./".contains(&b)))
        .then(|| path.to_owned())
    }
    pub fn find(s: &Session, id: &str) -> Response<Self> {
        registry(s, None)?
            .into_iter()
            .find(|r| r.id == id)
            .ok_or_else(|| "Choose a repository in MCP Hub.".into())
    }
    pub(super) fn guide(&self) -> String {
        // Use known manifest names, script keys and dependency names only.
        let present = |file: &str| {
            self.root
                .join(file)
                .symlink_metadata()
                .is_ok_and(|m| m.is_file())
        };
        let mut files = vec![];
        let mut checks = vec![];
        for (file, cmd) in [
            ("Cargo.toml", "cargo test"),
            ("go.mod", "go test ./..."),
            ("pyproject.toml", "python -m pytest"),
            ("AGENTS.md", ""),
            ("CONTRIBUTING.md", ""),
            ("README.md", ""),
            ("Dockerfile", ""),
            ("package.json", ""),
        ] {
            if present(file) {
                files.push(file);
                if !cmd.is_empty() {
                    checks.push(cmd.to_string());
                }
            }
        }
        let mut layout = Vec::new();
        let directory = |path: &Path| path.symlink_metadata().is_ok_and(|m| m.is_dir());
        let safe = |name: &str| {
            !name.is_empty()
                && name.len() <= 72
                && name.starts_with(|c: char| c.is_ascii_alphanumeric())
                && name
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        };
        let mut roots = vec![String::new()];
        for child in [
            "ui", "web", "frontend", "backend", "api", "server", "sdk", "desktop", "mobile",
        ] {
            if directory(&self.root.join(child)) {
                roots.push(child.into())
            }
        }
        for group in ["apps", "packages", "services", "crates"] {
            let dir = self.root.join(group);
            if !directory(&dir) {
                continue;
            }
            if let Ok(entries) = fs::read_dir(&dir) {
                let mut names = entries
                    .take(128)
                    .flatten()
                    .filter_map(|e| {
                        let name = e.file_name().into_string().ok()?;
                        (safe(&name) && directory(&e.path())).then(|| format!("{group}/{name}"))
                    })
                    .collect::<Vec<_>>();
                names.sort();
                roots.extend(names.into_iter().take(12));
            }
        }
        for sub in roots.iter().take(32) {
            let dir = self.root.join(sub);
            let exists = |f: &str| dir.join(f).symlink_metadata().is_ok_and(|m| m.is_file());
            let mut stack = Vec::new();
            for (manifest, label) in [
                ("Cargo.toml", "Rust"),
                ("package.json", "JavaScript"),
                ("go.mod", "Go"),
                ("pyproject.toml", "Python"),
                ("tsconfig.json", "TypeScript"),
                ("tauri.conf.json", "Tauri"),
                ("Dockerfile", "Docker"),
            ] {
                if exists(manifest) {
                    stack.push(label)
                }
            }
            let manifest = dir.join("package.json");
            if manifest
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() < 512_000)
                && let Ok(raw) = fs::read(manifest)
                && let Ok(pkg) = serde_json::from_slice::<Value>(&raw)
            {
                for name in [
                    "react",
                    "next",
                    "vite",
                    "@tauri-apps/api",
                    "expo",
                    "vue",
                    "svelte",
                    "vitest",
                    "@playwright/test",
                    "prisma",
                    "express",
                ] {
                    if ["dependencies", "devDependencies"]
                        .iter()
                        .any(|key| pkg[key][name].is_string())
                    {
                        stack.push(name)
                    }
                }
                let managers = [
                    ("bun.lock", "bun"),
                    ("bun.lockb", "bun"),
                    ("pnpm-lock.yaml", "pnpm"),
                    ("yarn.lock", "yarn"),
                    ("package-lock.json", "npm"),
                ];
                let manager = managers
                    .iter()
                    .find(|(lock, _)| exists(lock))
                    .or_else(|| managers.iter().find(|(lock, _)| present(lock)))
                    .map(|(_, name)| *name)
                    .unwrap_or("npm");
                for key in ["lint", "typecheck", "test", "build"] {
                    if pkg["scripts"][key].is_string() {
                        let task = format!("{manager} run {key}");
                        checks.push(if sub.is_empty() {
                            task
                        } else {
                            format!("In {sub} · {task}")
                        });
                    }
                }
            }
            if !stack.is_empty() {
                layout.push(format!(
                    "- {} · {}",
                    if sub.is_empty() { "Root" } else { sub },
                    stack.join(", ")
                ))
            }
        }
        let workflows = self.root.join(".github/workflows");
        if directory(&self.root.join(".github"))
            && directory(&workflows)
            && let Ok(entries) = fs::read_dir(workflows)
        {
            let mut files = entries
                .take(128)
                .flatten()
                .filter_map(|e| {
                    let name = e.file_name().into_string().ok()?;
                    (safe(&name)
                        && (name.ends_with(".yml") || name.ends_with(".yaml"))
                        && e.file_type().is_ok_and(|f| f.is_file()))
                    .then_some(name)
                })
                .collect::<Vec<_>>();
            files.sort();
            for file in files.into_iter().take(12) {
                layout.push(format!("- CI · .github/workflows/{file}"))
            }
        }
        let mut guide = format!(
            "<!-- verk:product-memory -->\n# {}\n\n## Repository and architecture\nFiles detected at the root · {}\n{}\n\n## Suggested checks to verify\n",
            self.name(),
            if files.is_empty() {
                "No recognized manifests".into()
            } else {
                files.join(", ")
            },
            layout.join("\n")
        );
        for c in checks {
            guide.push_str(&format!("- {c}\n"))
        }
        guide.push_str("\n## Conventions and boundaries\n\n## Release process and known risks\n");
        guide
    }
}
enum Change {
    Add(Repo),
    Remove(String),
}
fn registry(session: &Session, change: Option<Change>) -> Response<Vec<Repo>> {
    let _lock = LOCK.lock().map_err(|_| STORAGE)?;
    let dir = &session.services.config.data_dir;
    let path = dir.join(format!("repos-{}.enc", session.owner()));
    let secrets = &session.services.secrets;
    let mut list: Vec<Repo> = match path.symlink_metadata() {
        Ok(m) if m.is_file() && m.len() < 1_048_576 => {
            let data = secrets
                .decrypt(&fs::read_to_string(&path).map_err(|_| STORAGE)?)
                .map_err(|_| STORAGE)?;
            serde_json::from_str(&data).map_err(|_| STORAGE)?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        _ => return Err(STORAGE.into()),
    };
    match change {
        None => return Ok(list),
        Some(Change::Add(repo)) if !list.iter().any(|r| r.root == repo.root) => list.push(repo),
        Some(Change::Remove(id)) => list.retain(|r| r.id != id),
        _ => return Ok(list),
    }
    let cipher = secrets
        .encrypt(&serde_json::to_string(&list).map_err(|_| STORAGE)?)
        .map_err(|_| STORAGE)?;
    if cipher.len() >= 1_048_576 || list.len() > 64 {
        return Err("Forget an unused repository first.".into());
    }
    let mut f = tempfile::NamedTempFile::new_in(dir).map_err(|_| STORAGE)?;
    f.write_all(cipher.as_bytes()).map_err(|_| STORAGE)?;
    f.as_file().sync_all().map_err(|_| STORAGE)?;
    f.persist(path).map_err(|_| STORAGE)?;
    Ok(list)
}
#[tauri::command]
pub async fn repository_list(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    team_id: String,
) -> Response<Value> {
    let session = Session::open(&window, &state, &team_id).await?;
    let list = registry(&session, None)?;
    tokio::task::spawn_blocking(move || {
        let repos: Vec<_> = list
            .into_iter()
            .map(|r| {
                let head = r.head().unwrap_or_default();
                let guide = if head.is_empty() {
                    String::new()
                } else {
                    r.guide()
                };
                json!({"id":r.id,"name":r.name(),"root":r.root,"head":head,"brief":guide})
            })
            .collect();
        json!({"codex":executable("codex").is_some(),"repos":repos})
    })
    .await
    .map_err(|_| STORAGE.into())
}
#[tauri::command]
pub async fn repository_select(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    team_id: String,
    repo_id: Option<String>,
) -> Response<String> {
    let session = Session::open(&window, &state, &team_id).await?;
    if let Some(id) = repo_id {
        registry(&session, Some(Change::Remove(id)))?;
        return Ok("Repository forgotten on this device.".into());
    }
    let Some(folder) = app
        .dialog()
        .file()
        .set_title("Select a trusted Git repository")
        .blocking_pick_folder()
    else {
        return Ok("Selection cancelled.".into());
    };
    let root = folder
        .into_path()
        .map_err(|_| GIT)?
        .canonicalize()
        .map_err(|_| GIT)?;
    let repo = Repo {
        id: verk_domain::new_uuid(),
        root,
    };
    repo.head()?;
    session.refresh().await?;
    registry(&session, Some(Change::Add(repo)))?;
    Ok("Checkout saved on this device.".into())
}
#[tauri::command]
pub async fn repository_bind(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    team_id: String,
    repo_id: String,
    client: String,
) -> Response<String> {
    let s = Session::open(&window, &state, &team_id).await?;
    let repo = Repo::find(&s, &repo_id)?;
    repo.head()?;
    let host = McpHost::parse(&client).map_err(|e| e.to_string())?;
    let target = host
        .repository_config(&repo.root)
        .map_err(|e| e.to_string())?;
    let entry = team_entry(host, &state.server_url, Some(&s.actor.team_id), None)
        .map_err(|e| e.to_string())?;
    if !confirm(
        &app,
        format!(
            "Install OAuth configuration for {} in {}? Check the file before committing it.",
            s.actor.team_slug,
            target.display()
        ),
    ) {
        return Ok("Installation cancelled.".into());
    }
    s.refresh().await?;
    repo.head()?;
    install_with_backup(host, &target, entry, Some(&state.config.data_dir))
        .map_err(|e| e.to_string())?;
    Ok(format!(
        "Installed {}. Restart the editor and approve access.",
        target.display()
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn guide_lists_only_known_files_and_tasks() {
        let temp = tempfile::tempdir().unwrap();
        let repo = Repo {
            id: "example".into(),
            root: temp.path().into(),
        };
        fs::write(
            repo.root.join("package.json"),
            r#"{"scripts":{"build":"never show this","install":"danger"}} "#,
        )
        .unwrap();
        fs::write(repo.root.join("bun.lock"), "").unwrap();
        fs::write(repo.root.join("Cargo.toml"), "secret").unwrap();
        fs::create_dir_all(repo.root.join("apps/shop")).unwrap();
        fs::write(
            repo.root.join("apps/shop/package.json"),
            r#"{"dependencies":{"react":"secret"},"scripts":{"test":"secret"}}"#,
        )
        .unwrap();
        fs::create_dir_all(repo.root.join(".github/workflows")).unwrap();
        fs::write(repo.root.join(".github/workflows/main.yml"), "secret").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(repo.root.join("apps/shop"), repo.root.join("apps/link"))
            .unwrap();
        let guide = repo.guide();
        assert!(
            guide.contains("apps/shop · JavaScript, react")
                && guide.contains("In apps/shop · bun run test")
                && guide.contains(".github/workflows/main.yml")
                && !guide.contains("apps/link")
        );
        assert!(guide.contains("bun run build") && guide.contains("cargo test"));
        assert!(
            !guide.contains("never show")
                && !guide.contains("secret")
                && !guide.contains("install")
        );
    }
}
