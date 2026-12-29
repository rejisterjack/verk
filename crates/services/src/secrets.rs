use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::Rng;
use sha2::{Digest, Sha256};
use verk_domain::{DomainError, DomainResult, random_token};

const KEYRING_SERVICE: &str = "dev.verk.desktop";

/// Manages local secrets via the OS credential store (`keyring`) with a durable
/// local key-file fallback under `<data_dir>/.master-key` so encrypted credentials
/// survive restarts even in headless or keyring-free environments.
#[derive(Clone)]
pub struct SecretStore {
    master_key: [u8; 32],
    keyring_available: bool,
}

impl SecretStore {
    pub(crate) fn connection_store(&self, subject: &str, id: &str, version: i32) -> Self {
        use hmac::{Hmac, Mac};
        let mut mac =
            <Hmac<Sha256> as Mac>::new_from_slice(&self.master_key).expect("fixed size key");
        mac.update(b"verk/drive-connection/v1");
        mac.update(&(subject.len() as u64).to_be_bytes());
        mac.update(subject.as_bytes());
        mac.update(id.as_bytes());
        mac.update(&version.to_be_bytes());
        Self {
            master_key: mac.finalize().into_bytes().into(),
            keyring_available: false,
        }
    }

    pub(crate) fn archive_cipher(&self) -> Aes256Gcm {
        use hmac::{Hmac, Mac};
        let mut mac =
            <Hmac<Sha256> as Mac>::new_from_slice(&self.master_key).expect("fixed size key");
        mac.update(b"verkbackup/v1");
        Aes256Gcm::new(&mac.finalize().into_bytes())
    }

    // In-memory databases must never write to the user's OS credential vault.
    pub fn initialize() -> Self {
        Self::from_secret(
            Self::configured().unwrap_or_else(|| random_token(32)),
            false,
        )
    }

    fn configured() -> Option<String> {
        ["CREDENTIAL_ENCRYPTION_KEY", "AUTH_SECRET"]
            .into_iter()
            .filter_map(|name| std::env::var(name).ok())
            .find(|value| !value.trim().is_empty())
    }

    pub(crate) fn from_secret(value: String, keyring_available: bool) -> Self {
        Self {
            master_key: Sha256::digest(value.as_bytes()).into(),
            keyring_available,
        }
    }

    pub fn open(data_dir: &Path, allow_create: bool) -> DomainResult<Self> {
        if let Some(secret) = Self::configured() {
            return Ok(Self::from_secret(secret, false));
        }
        Self::persistent(
            data_dir,
            allow_create,
            cfg!(any(
                target_os = "windows",
                target_os = "macos",
                target_os = "linux"
            )),
        )
    }

    fn persistent(dir: &Path, allow_create: bool, use_vault: bool) -> DomainResult<Self> {
        let unavailable = || {
            DomainError::Unavailable(
            "Credential key unavailable. Unlock the system credential store or restore the original key.".into())
        };
        let file = dir.join(".master-key");
        let marker = dir.join(".master-key-id");
        let read = |path: &Path| -> DomainResult<Option<String>> {
            match std::fs::read_to_string(path) {
                Ok(value) if !value.trim().is_empty() => Ok(Some(value.trim().to_owned())),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
                _ => Err(unavailable()),
            }
        };
        let persist = |path: &Path, value: &str| -> DomainResult<()> {
            let mut opts = OpenOptions::new();
            opts.create_new(true).write(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            let mut handle = opts.open(path).map_err(|_| unavailable())?;
            handle
                .write_all(value.as_bytes())
                .and_then(|_| handle.sync_all())
                .map_err(|_| unavailable())
        };
        // Never switch an existing profile to a new key when the backend changes.
        if let Some(id) = read(&marker)? {
            let entry = keyring::Entry::new(KEYRING_SERVICE, &id).map_err(|_| unavailable())?;
            let secret = entry.get_password().map_err(|_| unavailable())?;
            if secret.is_empty() {
                return Err(unavailable());
            }
            return Ok(Self::from_secret(secret, true));
        }
        if let Some(value) = read(&file)? {
            return Ok(Self::from_secret(value, false));
        }
        if !allow_create {
            return Err(unavailable());
        }
        let secret = random_token(32);
        let id = format!("master-{}", verk_domain::new_id());
        if use_vault
            && let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &id)
            && entry.set_password(&secret).is_ok()
        {
            // A new entry must find the same key. An entry-only mock cannot pass.
            let recovered =
                keyring::Entry::new(KEYRING_SERVICE, &id).and_then(|e| e.get_password());
            if recovered.as_deref().ok() == Some(secret.as_str()) {
                if let Err(error) = persist(&marker, &id) {
                    let _ = entry.delete_credential();
                    return Err(error);
                }
                return Ok(Self::from_secret(secret, true));
            }
            let _ = entry.delete_credential();
        }
        persist(&file, &secret)?;
        Ok(Self::from_secret(secret, false))
    }

    pub fn keyring_available(&self) -> bool {
        self.keyring_available
    }

    /// Store a named secret directly in the OS credential store.
    pub fn set_os_secret(&self, name: &str, value: &str) -> DomainResult<()> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, name)
            .map_err(|e| DomainError::Internal(format!("Keyring init failed: {e}")))?;
        entry
            .set_password(value)
            .map_err(|e| DomainError::Internal(format!("Keyring write failed: {e}")))
    }

    pub fn get_os_secret(&self, name: &str) -> Option<String> {
        keyring::Entry::new(KEYRING_SERVICE, name)
            .ok()?
            .get_password()
            .ok()
    }

    /// Encrypts plaintext using AES-256-GCM; returns `v1:<base64(nonce || ciphertext)>`.
    pub fn encrypt(&self, plaintext: &str) -> DomainResult<String> {
        let cipher = Aes256Gcm::new_from_slice(&self.master_key)
            .map_err(|e| DomainError::Internal(format!("Cipher init failed: {e}")))?;
        let mut nonce_bytes = [0u8; 12];
        rand::rng().fill(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_bytes())
            .map_err(|_| DomainError::Internal("Encryption failed".to_string()))?;

        let mut combined = Vec::with_capacity(12 + ciphertext.len());
        combined.extend_from_slice(&nonce_bytes);
        combined.extend_from_slice(&ciphertext);
        Ok(format!(
            "v1:{}",
            base64::engine::general_purpose::STANDARD.encode(combined)
        ))
    }

    pub fn decrypt(&self, encoded: &str) -> DomainResult<String> {
        let b64 = encoded
            .strip_prefix("v1:")
            .ok_or_else(|| DomainError::Validation("Unsupported secret envelope".to_string()))?;
        let combined = base64::engine::general_purpose::STANDARD
            .decode(b64)
            .map_err(|_| DomainError::Validation("Invalid secret base64".to_string()))?;
        if combined.len() < 13 {
            return Err(DomainError::Validation(
                "Truncated secret payload".to_string(),
            ));
        }
        let (nonce_bytes, ciphertext) = combined.split_at(12);
        let cipher = Aes256Gcm::new_from_slice(&self.master_key)
            .map_err(|e| DomainError::Internal(format!("Cipher init failed: {e}")))?;
        let plaintext = cipher
            .decrypt(Nonce::from_slice(nonce_bytes), ciphertext)
            .map_err(|_| DomainError::Internal("Decryption failed".to_string()))?;
        String::from_utf8(plaintext)
            .map_err(|_| DomainError::Internal("Decrypted secret is not UTF-8".to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Qualification check for a host with an unlocked native credential vault.
    /// Both processes use a new temporary profile, never the installed app profile.
    #[test]
    #[ignore = "requires an unlocked OS credential store"]
    fn native_key_survives_a_cold_process() {
        let dir = std::env::temp_dir().join(format!("verk-vault-test-{}", verk_domain::new_id()));
        std::fs::create_dir(&dir).unwrap();
        let store = SecretStore::persistent(&dir, true, true).unwrap();
        if !store.keyring_available() {
            std::fs::remove_dir_all(&dir).unwrap();
            panic!("Native vault unavailable on this host");
        }
        let id = std::fs::read_to_string(dir.join(".master-key-id")).unwrap();
        let entry = keyring::Entry::new(KEYRING_SERVICE, &id).unwrap();
        let result = (|| -> std::io::Result<_> {
            std::fs::write(dir.join("fixture"), store.encrypt("vault-fixture").unwrap())?;
            std::process::Command::new(std::env::current_exe()?)
                .args(["--exact", "secrets::tests::read_vault_fixture", "--ignored"])
                .env("VERK_VAULT_TEST_DIR", &dir)
                .status()
        })();
        entry.delete_credential().unwrap();
        let locked = SecretStore::persistent(&dir, true, true);
        let preserved = std::fs::read_to_string(dir.join(".master-key-id")).unwrap() == id
            && !dir.join(".master-key").exists();
        let confirmed = dir.join("confirmed").is_file();
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(result.unwrap().success() && confirmed);
        assert!(locked.is_err() && preserved);
    }

    #[test]
    #[ignore = "child of native_key_survives_a_cold_process"]
    fn read_vault_fixture() {
        let Some(dir) = std::env::var_os("VERK_VAULT_TEST_DIR") else {
            return;
        };
        let dir = Path::new(&dir);
        assert_eq!(dir.parent(), Some(std::env::temp_dir().as_path()));
        assert!(
            dir.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("verk-vault-test-")
        );
        let store = SecretStore::persistent(dir, false, true).unwrap();
        let ciphertext = std::fs::read_to_string(dir.join("fixture")).unwrap();
        assert!(
            store.keyring_available() && store.decrypt(&ciphertext).unwrap() == "vault-fixture"
        );
        std::fs::File::create_new(dir.join("confirmed")).unwrap();
    }

    #[test]
    fn fallback_master_key_persists_across_restarts_without_keyring() {
        let dir = std::env::temp_dir().join(format!("verk-secret-test-{}", verk_domain::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(SecretStore::persistent(&dir, false, false).is_err());
        assert!(!dir.join(".master-key").exists());
        let store1 = SecretStore::persistent(&dir, true, false).unwrap();
        assert!(!store1.keyring_available());
        let ciphertext = store1.encrypt("super-secret-token").unwrap();

        // Simulate a fresh process restart reading from the same data directory.
        let store2 = SecretStore::persistent(&dir, false, true).unwrap();
        let decrypted = store2.decrypt(&ciphertext).unwrap();
        assert_eq!(decrypted, "super-secret-token");

        std::fs::write(dir.join(".master-key"), "").unwrap();
        assert!(SecretStore::persistent(&dir, true, false).is_err());
        assert_eq!(std::fs::metadata(dir.join(".master-key")).unwrap().len(), 0);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
