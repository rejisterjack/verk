//! Crash recovery keeps local metadata and sanitized reports, never session/lease
//! credentials, prompts, command lines or patches. A restart cannot start a process.
use super::*;
use serde::Deserialize;
use std::{fs, io::Write};
use verk_domain::now_ms;
use verk_services::SecretStore;
const JOURNAL: &str =
    "Unable to save or read run history. Check device storage and the current workspace.";
const MAX_FILE: u64 = 4 * 1024 * 1024;
pub(super) const DEVICE: &str = "device";

#[derive(Clone)]
pub(super) struct Archive {
    dir: PathBuf,
    store: SecretStore,
}
#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Trace {
    pub base: String,
    pub started_at: i64,
    pub ended_at: Option<i64>,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub events: Vec<(i64, String)>,
    pub label: String,
    pub model: Option<String>,
    pub resumes: usize,
    pub review: Option<String>,
    pub reviewing: bool,
    pub previous: Vec<Attempt>,
    pub storage_warning: bool,
    pub notes: Vec<Note>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(super) struct Attempt {
    started_at: i64,
    status: String,
    report: Option<String>,
    review: Option<String>,
    model: Option<String>,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
}
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(super) struct Note {
    pub file: String,
    pub line: usize,
    pub text: String,
}
impl Trace {
    pub fn new(base: String, label: String, model: Option<String>) -> Self {
        Self {
            base,
            started_at: now_ms(),
            label,
            model,
            ..Default::default()
        }
    }
    pub fn event(&mut self, message: &str) {
        if self.events.len() >= 80 {
            self.events.remove(0);
        }
        self.events.push((now_ms(), message.to_owned()));
    }
    pub fn usage(&mut self, report: &Submission) {
        self.input_tokens = report.input_tokens;
        self.output_tokens = report.output_tokens;
    }
}
#[derive(Serialize, Deserialize)]
struct Entry {
    scope: String,
    repo: PathBuf,
    run: Run,
}
fn prepare(path: &Path) -> Response<()> {
    fs::create_dir_all(path).map_err(|_| JOURNAL)?;
    if !fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()) {
        return Err(JOURNAL.into());
    }
    Ok(())
}
impl Archive {
    fn open(root: &Path, scope: &str, key: Option<&SecretStore>) -> Response<Self> {
        let parent = root.join("run-history");
        prepare(&parent)?;
        let key = key.ok_or(ACCESS)?;
        let (dir, store) = if scope == DEVICE {
            let local = root.join("device-planner");
            prepare(&local)?;
            let home = local.join(key.local_namespace());
            prepare(&home)?;
            (home.join("history"), key.device_history())
        } else {
            (parent.join(scope), key.clone())
        };
        prepare(&dir)?;
        Ok(Self { dir, store })
    }
    fn save(&self, run: &Run) -> Response<()> {
        let entry = Entry {
            scope: run.owner.clone(),
            repo: run.repo.clone(),
            run: run.clone(),
        };
        let text = serde_json::to_string(&entry).map_err(|_| JOURNAL)?;
        let enc = self.store.encrypt(&text).map_err(|_| JOURNAL)?;
        if enc.len() > MAX_FILE as usize {
            return Err(JOURNAL.into());
        }
        let mut f = tempfile::NamedTempFile::new_in(&self.dir).map_err(|_| JOURNAL)?;
        f.write_all(enc.as_bytes()).map_err(|_| JOURNAL)?;
        f.as_file().sync_all().map_err(|_| JOURNAL)?;
        f.persist(self.dir.join(format!("{}.enc", run.id)))
            .map_err(|_| JOURNAL)?;
        Ok(())
    }
    fn read(&self, owner: &str) -> Response<Vec<Run>> {
        let mut found = Vec::new();
        for item in fs::read_dir(&self.dir).map_err(|_| JOURNAL)? {
            let path = item.map_err(|_| JOURNAL)?.path();
            if !path.extension().is_some_and(|e| e == "enc") {
                continue;
            }
            if !path
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= MAX_FILE)
            {
                return Err(JOURNAL.into());
            }
            let encrypted = fs::read_to_string(&path).map_err(|_| JOURNAL)?;
            let text = self.store.decrypt(&encrypted).map_err(|_| JOURNAL)?;
            let Entry {
                mut run,
                scope,
                repo,
            } = serde_json::from_str(&text).map_err(|_| JOURNAL)?;
            if scope != owner
                || path.file_stem().and_then(|f| f.to_str()) != Some(&run.id)
                || run.branch != format!("verk/{}", run.id)
            {
                return Err(JOURNAL.into());
            }
            run.repo = repo;
            run.owner = scope;
            if run.trace.reviewing {
                run.trace.reviewing = false;
                run.trace.event("Read-only review interrupted by restart");
                self.save(&run)?;
            }
            if run.busy() {
                run.status = "Interrupted".into();
                run.detail="The desktop session ended. Inspect changes and check for an existing submission or lease before resuming.".into();
                run.trace.event("Previous desktop session ended");
                run.trace.ended_at = Some(now_ms());
                self.save(&run)?;
            }
            found.push(run);
        }
        found.sort_by_key(|r| r.trace.started_at);
        Ok(found)
    }
}
impl Run {
    pub fn busy(&self) -> bool {
        self.trace.reviewing
            || matches!(
                self.status.as_str(),
                "Running" | "Inspect changes" | "Submitting" | "Reviewing" | "Cleaning"
            )
    }
    pub fn recoverable(&self) -> bool {
        !self.trace.reviewing
            && matches!(
                self.status.as_str(),
                "Stopped" | "Failed" | "Interrupted" | "Local review" | "In review"
            )
    }
}
impl Runner {
    pub(crate) fn import_device(
        &self,
        root: &Path,
        key: &SecretStore,
        source: &Path,
    ) -> Response<()> {
        let runs = self.0.lock().map_err(|_| JOURNAL)?;
        let mut archives = self.1.lock().map_err(|_| JOURNAL)?;
        if runs.iter().any(|r| r.owner == DEVICE) {
            return Err("Import requires empty device history.".into());
        }
        verk_services::personal::import_device_data(root, key, source, |dir, count| {
            let archive = Archive {
                dir: dir.into(),
                store: key.device_history(),
            };
            archive
                .read(DEVICE)
                .is_ok_and(|entries| entries.len() == count)
        })
        .map_err(public)?;
        archives.remove(DEVICE);
        Ok(())
    }

    pub(super) fn load(&self, root: &Path, owner: &str, key: Option<&SecretStore>) -> Response<()> {
        let mut runs = self.0.lock().map_err(|_| JOURNAL)?;
        let mut archives = self.1.lock().map_err(|_| JOURNAL)?;
        if !archives.contains_key(owner) {
            let archive = Archive::open(root, owner, key)?;
            runs.extend(archive.read(owner)?);
            archives.insert(owner.into(), archive);
        }
        Ok(())
    }
    pub(super) fn persist(&self, run: &Run) -> Response<()> {
        if let Some(a) = self.1.lock().map_err(|_| JOURNAL)?.get(&run.owner) {
            a.save(run)?
        }
        Ok(())
    }
    pub(super) fn insert(&self, mut run: Run, resuming: bool) -> Response<()> {
        let mut rows = self.0.lock().map_err(|_| JOURNAL)?;
        if rows
            .iter()
            .any(|r| r.owner == run.owner && r.issue == run.issue && r.busy())
        {
            return Err("This task already has an active run.".into());
        }
        let pos = rows
            .iter()
            .position(|r| r.owner == run.owner && r.id == run.id);
        if let Some(i) = pos {
            let prev = &rows[i];
            if !resuming
                || !prev.recoverable()
                || run.issue != prev.issue
                || run.repo != prev.repo
                || run.path != prev.path
            {
                return Err("Refresh the run before continuing.".into());
            }
            run.trace.events.clone_from(&prev.trace.events);
            run.trace.notes.clone_from(&prev.trace.notes);
            run.trace.previous.clone_from(&prev.trace.previous);
            if run.trace.previous.len() >= 8 {
                run.trace.previous.remove(0);
            }
            run.trace.previous.push(Attempt {
                started_at: prev.trace.started_at,
                status: prev.status.clone(),
                report: prev.report.clone(),
                review: prev.trace.review.clone(),
                model: prev.trace.model.clone(),
                input_tokens: prev.trace.input_tokens,
                output_tokens: prev.trace.output_tokens,
            });
            run.trace.resumes = prev.trace.resumes + 1;
            run.trace.event("Resumed from retained worktree");
        } else if resuming {
            return Err("Run is no longer available.".into());
        } else {
            run.trace.event("Run approved");
        }
        self.persist(&run)?;
        if let Some(i) = pos {
            rows.remove(i);
        }
        rows.push(run);
        Ok(())
    }
    pub(super) fn forget(&self, run: &Run) -> Response<()> {
        let mut rows = self.0.lock().map_err(|_| JOURNAL)?;
        let index = rows
            .iter()
            .position(|r| {
                r.id == run.id
                    && r.owner == run.owner
                    && !r.busy()
                    && r.trace.started_at == run.trace.started_at
            })
            .ok_or("The run has changed or is still active.")?;
        let archives = self.1.lock().map_err(|_| JOURNAL)?;
        let archive = archives.get(&run.owner).ok_or(JOURNAL)?;
        fs::remove_file(archive.dir.join(format!("{}.enc", run.id))).map_err(|_| JOURNAL)?;
        rows.remove(index);
        Ok(())
    }
    pub(super) fn record(&self, id: &str, message: &str) {
        self.update(id, |r| r.trace.event(message));
    }
    pub(super) fn entry(&self, owner: &str, id: &str) -> Response<Run> {
        self.0
            .lock()
            .map_err(|_| JOURNAL)?
            .iter()
            .find(|r| r.owner == owner && r.id == id)
            .cloned()
            .ok_or("Run not found.".into())
    }
    pub(super) async fn scope(
        &self,
        window: &WebviewWindow,
        state: &DesktopState,
        team: Option<&str>,
    ) -> Response<String> {
        let session = match team {
            Some(id) => Some(Session::open(window, state, id).await?),
            None => None,
        };
        let owner = session
            .as_ref()
            .map(Session::owner)
            .unwrap_or_else(|| DEVICE.into());
        let key = session
            .map(|s| s.services.secrets)
            .or_else(|| state.setup.services().map(|app| app.secrets));
        let (runner, root, scope) = (self.clone(), state.config.data_dir.clone(), owner.clone());
        tokio::task::spawn_blocking(move || runner.load(&root, &scope, key.as_ref()))
            .await
            .map_err(|_| JOURNAL)??;
        Ok(owner)
    }
}
pub(super) fn stop_sender() -> watch::Sender<bool> {
    watch::channel(false).0
}
pub(super) fn report_sender() -> watch::Sender<Option<String>> {
    watch::channel(None).0
}
