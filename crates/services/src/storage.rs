use std::path::{Path, PathBuf};

use verk_domain::{DomainError, DomainResult, validate_storage_key};

/// Local filesystem object storage rooted under `<data_dir>/files`.
/// Rejects any key that escapes the storage root (`../`, `\\`, NUL, symlinks outside root).
#[derive(Debug, Clone)]
pub struct FileStorage {
    root: PathBuf,
}

impl FileStorage {
    pub fn new(root: PathBuf) -> DomainResult<Self> {
        std::fs::create_dir_all(&root).map_err(|e| {
            DomainError::Internal(format!("Failed to initialize local file storage: {e}"))
        })?;
        let canonical =
            std::fs::canonicalize(&root).map_err(|e| DomainError::Internal(e.to_string()))?;
        Ok(Self { root: canonical })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn resolve_path(&self, key: &str) -> DomainResult<PathBuf> {
        let clean = validate_storage_key(key)?;
        // The final file often does not exist on upload. Validate each existing
        // component before creating directories, including dangling symlinks.
        let mut target = self.root.clone();
        for component in clean.split('/') {
            if component.contains(':') {
                return Err(DomainError::validation("Invalid storage path"));
            }
            target.push(component);
            match target.symlink_metadata() {
                Ok(meta) => {
                    if meta.is_symlink()
                        || !target
                            .canonicalize()
                            .is_ok_and(|p| p.starts_with(&self.root))
                    {
                        return Err(DomainError::forbidden("File key escapes storage root"));
                    }
                }
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => return Err(DomainError::Internal(error.to_string())),
            }
        }
        Ok(target)
    }

    pub async fn put(&self, key: &str, bytes: &[u8]) -> DomainResult<String> {
        const MAX_BYTES: usize = 25 * 1024 * 1024;
        if bytes.len() > MAX_BYTES {
            return Err(DomainError::validation(
                "File exceeds maximum allowed size (25 MB)",
            ));
        }
        let clean = validate_storage_key(key)?;
        let target = self.resolve_path(&clean)?;
        if let Some(parent) = target.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| DomainError::Internal(format!("Failed to create dir: {e}")))?;
            let canon_parent = std::fs::canonicalize(parent)
                .map_err(|e| DomainError::Internal(format!("Failed to verify storage dir: {e}")))?;
            if !canon_parent.starts_with(&self.root) {
                return Err(DomainError::forbidden("File key escapes storage root"));
            }
        }
        tokio::fs::write(&target, bytes)
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to write file: {e}")))?;
        Ok(format!("/api/files/{clean}"))
    }

    pub async fn get(&self, key: &str) -> DomainResult<Vec<u8>> {
        let target = self.resolve_path(key)?;
        if !target.exists() {
            return Err(DomainError::not_found("File not found"));
        }
        let canon =
            std::fs::canonicalize(&target).map_err(|_| DomainError::not_found("File not found"))?;
        if !canon.starts_with(&self.root) {
            return Err(DomainError::forbidden("File key escapes storage root"));
        }
        tokio::fs::read(&canon)
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to read file: {e}")))
    }

    pub async fn delete(&self, key: &str) -> DomainResult<()> {
        let target = self.resolve_path(key)?;
        match tokio::fs::remove_file(&target).await {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(DomainError::Internal(error.to_string())),
        }
    }

    pub fn total_bytes(&self) -> u64 {
        fn walk(dir: &Path) -> u64 {
            let Ok(entries) = std::fs::read_dir(dir) else {
                return 0;
            };
            let mut sum = 0u64;
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_symlink() {
                    continue;
                }
                if p.is_dir() {
                    sum += walk(&p);
                } else if let Ok(meta) = entry.metadata() {
                    sum += meta.len();
                }
            }
            sum
        }
        walk(&self.root)
    }
}
