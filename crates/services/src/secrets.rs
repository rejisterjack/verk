use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::Rng;
use sha2::{Digest, Sha256};
use tracing::warn;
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
    pub fn initialize() -> Self {
        Self::initialize_inner(None, true)
    }

    pub fn initialize_with_data_dir(data_dir: &Path) -> Self {
        Self::initialize_inner(Some(data_dir), true)
    }

    fn initialize_inner(data_dir: Option<&Path>, try_keyring: bool) -> Self {
        let mut keyring_available = false;
        let raw_secret = if let Ok(env_secret) = std::env::var("CREDENTIAL_ENCRYPTION_KEY")
            && !env_secret.trim().is_empty()
        {
            env_secret
        } else if let Ok(auth_secret) = std::env::var("AUTH_SECRET")
            && !auth_secret.trim().is_empty()
        {
            auth_secret
        } else {
            Self::load_or_create_persistent_secret(data_dir, try_keyring, &mut keyring_available)
        };

        let mut hasher = Sha256::new();
        hasher.update(raw_secret.as_bytes());
        let digest = hasher.finalize();
        let mut master_key = [0u8; 32];
        master_key.copy_from_slice(&digest[..32]);

        Self {
            master_key,
            keyring_available,
        }
    }

    fn load_or_create_persistent_secret(
        data_dir: Option<&Path>,
        try_keyring: bool,
        available: &mut bool,
    ) -> String {
        if try_keyring && let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, "master_key") {
            match entry.get_password() {
                Ok(secret) if !secret.is_empty() => {
                    *available = true;
                    return secret;
                }
                _ => {
                    let fresh = random_token(32);
                    if entry.set_password(&fresh).is_ok() {
                        *available = true;
                        return fresh;
                    }
                }
            }
        }

        if let Some(dir) = data_dir {
            let key_path = dir.join(".master-key");
            if let Ok(existing) = std::fs::read_to_string(&key_path) {
                let trimmed = existing.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
            let fresh = random_token(32);
            let _ = std::fs::create_dir_all(dir);
            let mut opts = OpenOptions::new();
            opts.create_new(true).write(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            match opts.open(&key_path) {
                Ok(mut file) => {
                    let _ = file.write_all(fresh.as_bytes());
                    let _ = file.sync_all();
                    return fresh;
                }
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => {
                    if let Ok(existing) = std::fs::read_to_string(&key_path) {
                        let trimmed = existing.trim();
                        if !trimmed.is_empty() {
                            return trimmed.to_string();
                        }
                    }
                }
                Err(err) => {
                    warn!(error = %err, "Failed to persist fallback master key; using ephemeral key");
                }
            }
            return fresh;
        }

        warn!("OS credential store unavailable and no data_dir provided; using ephemeral key");
        random_token(32)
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

    #[test]
    fn fallback_master_key_persists_across_restarts_without_keyring() {
        let dir = std::env::temp_dir().join(format!("verk-secret-test-{}", verk_domain::new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let store1 = SecretStore::initialize_inner(Some(&dir), false);
        assert!(!store1.keyring_available());
        let ciphertext = store1.encrypt("super-secret-token").unwrap();

        // Simulate a fresh process restart reading from the same data directory.
        let store2 = SecretStore::initialize_inner(Some(&dir), false);
        let decrypted = store2.decrypt(&ciphertext).unwrap();
        assert_eq!(decrypted, "super-secret-token");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
