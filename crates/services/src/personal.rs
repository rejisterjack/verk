//! Encrypted, device-only planning documents. No cloud credentials, server routes or
//! automatic synchronization. The connected workspace continues to use PostgreSQL.
use crate::SecretStore;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path, sync::Mutex};
use verk_domain::{DomainError, DomainResult};

static WRITER: Mutex<()> = Mutex::new(());
const MAX_BYTES: usize = 8 * 1024 * 1024;
fn unavailable<T>(_: T) -> DomainError {
    DomainError::Unavailable("Cannot read or save device work. Check disk space, file access and the OS credential store.".into())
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

pub fn personal_board(root: &Path, update: Option<Board>) -> DomainResult<(Board, bool)> {
    let _guard = WRITER.lock().map_err(unavailable)?;
    let dir = root.join("device-planner");
    fs::create_dir_all(&dir).map_err(unavailable)?;
    if dir.symlink_metadata().map_err(unavailable)?.is_symlink() {
        return Err(unavailable(()));
    }
    let file = dir.join("board.enc");
    let store = SecretStore::open(&dir, !file.try_exists().map_err(unavailable)?)?;
    Ok((
        load_or_save(&file, &store, update)?,
        store.keyring_available(),
    ))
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
    fn offline_round_trip_conflicts_and_tampering() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("board.enc");
        let key = SecretStore::from_secret("device-only-test".into(), false);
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
