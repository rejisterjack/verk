//! Encrypted, device-only planning documents. No cloud credentials, server routes or
//! automatic synchronization. The connected workspace continues to use PostgreSQL.
use crate::SecretStore;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path, sync::Mutex};
use verk_domain::{DomainError, DomainResult};

static WRITER: Mutex<()> = Mutex::new(());
const MAX_BYTES: usize = 8 * 1024 * 1024;
fn unavailable<T>(_: T) -> DomainError {
    DomainError::Unavailable("Cannot read or save device work. Check disk space, file access and the signed-in workspace.".into())
}
#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Board {
    pub revision: i64,
    pub items: Vec<Task>,
}
#[derive(Deserialize, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub id: String,
    pub product: String,
    pub title: String,
    pub details: String,
    pub checks: String,
    pub decisions: String,
    pub priority: String,
    pub status: String,
    pub updated_at: i64,
}

impl Board {
    fn validate(&self) -> DomainResult<()> {
        let mut ids = std::collections::HashSet::new();
        for t in &self.items {
            if t.id.is_empty()
                || t.id.len() > 80
                || !t.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                || !ids.insert(&t.id)
                || t.product.trim().is_empty()
                || t.product.len() > 400
                || t.title.trim().is_empty()
                || t.title.len() > 1000
                || t.details.len() + t.checks.len() + t.decisions.len() > 100_000
                || !matches!(t.status.as_str(), "TODO" | "IN_PROGRESS" | "DONE")
                || !matches!(t.priority.as_str(), "LOW" | "MEDIUM" | "HIGH" | "URGENT")
            {
                return Err(DomainError::validation(
                    "Check the task title, product and content length.",
                ));
            }
        }
        Ok(())
    }
}

pub fn personal_board(
    root: &Path,
    key: &SecretStore,
    update: Option<Board>,
) -> DomainResult<Board> {
    let _guard = WRITER.lock().map_err(unavailable)?;
    let dir = root.join("device-planner");
    fs::create_dir_all(&dir).map_err(unavailable)?;
    if !dir.symlink_metadata().map_err(unavailable)?.is_dir() {
        return Err(unavailable(()));
    }
    let home = dir.join(key.local_namespace());
    fs::create_dir_all(&home).map_err(unavailable)?;
    if !home.symlink_metadata().map_err(unavailable)?.is_dir() {
        return Err(unavailable(()));
    }
    let file = home.join("board.enc");
    load_or_save(&file, &key.device_board(), update)
}

/// Import only on an explicit file selection. Never inspect the old vault or marker.
/// Stage both collections under the same parent so publication is one rename.
pub fn import_device_data(
    root: &Path,
    key: &SecretStore,
    source_key: &Path,
    verify_history: impl FnOnce(&Path, usize) -> bool,
) -> DomainResult<(usize, usize)> {
    let _guard = WRITER.lock().map_err(unavailable)?;
    let invalid = || {
        DomainError::validation(
            "Check the original device key and encrypted files. Nothing was imported.",
        )
    };
    let dir = root.join("device-planner");
    let history = root.join("run-history");
    if !dir.symlink_metadata().is_ok_and(|m| m.is_dir())
        || !source_key
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= 4096)
    {
        return Err(invalid());
    }
    let secret = zeroize::Zeroizing::new(fs::read_to_string(source_key).map_err(|_| invalid())?);
    if secret.trim().is_empty() {
        return Err(invalid());
    }
    let old = SecretStore::from_secret(secret.trim().into());
    let stage = tempfile::tempdir_in(&dir).map_err(unavailable)?;
    let board = load_or_save(&dir.join("board.enc"), &old, None).map_err(|_| invalid())?;
    let count = board.items.len();
    let board_file = stage.path().join("board.enc");
    let board_key = key.device_board();
    let snapshot = serde_json::to_string(&board).map_err(unavailable)?;
    fs::write(&board_file, board_key.encrypt(&snapshot)?).map_err(unavailable)?;
    let check = load_or_save(&board_file, &board_key, None)?;
    if serde_json::to_string(&check).map_err(unavailable)? != snapshot {
        return Err(invalid());
    }
    let staged = stage.path().join("history");
    fs::create_dir(&staged).map_err(unavailable)?;
    let mut runs = 0;
    let original = history.join("device");
    if original.try_exists().map_err(unavailable)? {
        if !history.symlink_metadata().is_ok_and(|m| m.is_dir())
            || !original.symlink_metadata().is_ok_and(|m| m.is_dir())
        {
            return Err(invalid());
        }
        let next = key.device_history();
        for item in fs::read_dir(original).map_err(unavailable)? {
            let item = item.map_err(unavailable)?;
            let path = item.path();
            if path.extension().is_none_or(|ext| ext != "enc") {
                continue;
            }
            if !path
                .symlink_metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 4 * 1024 * 1024)
                || !path.file_stem().and_then(|s| s.to_str()).is_some_and(|s| {
                    s.len() == 36 && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                })
            {
                return Err(invalid());
            }
            let clear = old
                .decrypt(&fs::read_to_string(path).map_err(unavailable)?)
                .map_err(|_| invalid())?;
            fs::write(staged.join(item.file_name()), next.encrypt(&clear)?).map_err(unavailable)?;
            runs += 1;
        }
    }
    if (count == 0 && runs == 0) || !verify_history(&staged, runs) {
        return Err(invalid());
    }
    let target = dir.join(key.local_namespace());
    // Empty directories can be created by viewing the board. Never replace content.
    if target.try_exists().map_err(unavailable)? {
        if !target.symlink_metadata().is_ok_and(|m| m.is_dir()) {
            return Err(invalid());
        }
        let _ = fs::remove_dir(target.join("history"));
        fs::remove_dir(&target).map_err(|_|DomainError::validation("This workspace already has device data. Import requires an empty device board and history."))?;
    }
    fs::rename(stage.path(), target).map_err(unavailable)?;
    Ok((count, runs))
}

fn load_or_save(file: &Path, store: &SecretStore, update: Option<Board>) -> DomainResult<Board> {
    let current: Board = match file.symlink_metadata() {
        Ok(meta) if meta.is_file() && meta.len() <= 2 * MAX_BYTES as u64 => {
            let clear = store
                .decrypt(&fs::read_to_string(file).map_err(unavailable)?)
                .map_err(unavailable)?;
            serde_json::from_str(&clear).map_err(unavailable)?
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Board::default(),
        _ => return Err(unavailable(())),
    };
    current.validate()?;
    let Some(mut next) = update else {
        return Ok(current);
    };
    if next.revision != current.revision {
        return Err(DomainError::conflict(
            "Device work changed in another window. Reload before saving.",
            Some(current.revision),
        ));
    }
    next.validate()?;
    next.revision = next
        .revision
        .checked_add(1)
        .ok_or_else(|| unavailable(()))?;
    let clear = serde_json::to_string(&next).map_err(unavailable)?;
    if clear.len() > MAX_BYTES {
        return Err(DomainError::validation(
            "Device workspace exceeds 8 MB. Export and remove finished tasks.",
        ));
    }
    let cipher = store.encrypt(&clear).map_err(unavailable)?;
    let mut temp = tempfile::NamedTempFile::new_in(file.parent().ok_or_else(|| unavailable(()))?)
        .map_err(unavailable)?;
    temp.write_all(cipher.as_bytes()).map_err(unavailable)?;
    temp.as_file().sync_all().map_err(unavailable)?;
    temp.persist(file).map_err(unavailable)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_needs_original_key_and_never_replaces_existing_data() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let key = SecretStore::initialize();
        personal_board(root, &key, None).unwrap();
        let old = SecretStore::from_secret("old".into());
        let legacy = root.join("device-planner/board.enc");
        let source = root.join("chosen");
        let board:Board=serde_json::from_value(serde_json::json!({"items":[{"id":"t0","product":"App","title":"Original","details":"","checks":"","decisions":"","priority":"HIGH","status":"TODO","updatedAt":1}],"revision":0})).unwrap();
        load_or_save(&legacy, &old, Some(board)).unwrap();
        let before = fs::read(&legacy).unwrap();
        fs::write(&source, "wrong").unwrap();
        assert!(import_device_data(root, &key, &source, |_, _| true).is_err());
        fs::write(&source, "old").unwrap();
        assert!(import_device_data(root, &key, &source, |_, _| false).is_err());
        assert_eq!(
            import_device_data(root, &key, &source, |_, _| true).unwrap(),
            (1, 0)
        );
        assert!(import_device_data(root, &key, &source, |_, _| true).is_err());
        assert_eq!(
            personal_board(root, &key, None).unwrap().items[0].title,
            "Original"
        );
        assert_eq!(fs::read(legacy).unwrap(), before);
        assert!(
            personal_board(root, &SecretStore::initialize(), None)
                .unwrap()
                .items
                .is_empty()
        );
    }

    #[test]
    fn offline_round_trip_conflicts_and_tampering() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("board.enc");
        let key = SecretStore::from_secret("device-only-test".into());
        let empty = load_or_save(&file, &key, None).unwrap();
        assert!(empty.items.is_empty());
        let board:Board=serde_json::from_value(serde_json::json!({"items":[{"id":"t0","product":"Billing","title":"Keep this private","details":"","checks":"","decisions":"One currency","priority":"HIGH","status":"TODO","updatedAt":1}],"revision":0})).unwrap();
        load_or_save(&file, &key, Some(board)).unwrap();
        assert!(
            !fs::read_to_string(&file)
                .unwrap()
                .contains("Keep this private")
        );
        assert_eq!(
            load_or_save(&file, &key, None).unwrap().items[0].decisions,
            "One currency"
        );
        assert!(load_or_save(&file, &key, Some(empty.clone())).is_err());
        fs::write(&file, "broken").unwrap();
        assert!(load_or_save(&file, &key, Some(empty)).is_err());
        assert_eq!(fs::read_to_string(&file).unwrap(), "broken");
    }
}
