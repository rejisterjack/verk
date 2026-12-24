use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::Rng;
use sha2::{Digest, Sha256};
use tracing::warn;
use verk_domain::{DomainError, DomainResult, random_token};

const KEYRING_SERVICE: &str = "dev.verk.desktop";

/// Manages local secrets via the OS credential store (`keyring`) and provides
/// AES-256-GCM encryption for stored integration credentials.
#[derive(Clone)]
pub struct SecretStore {
    master_key: [u8; 32],
    keyring_available: bool,
}

impl SecretStore {
    pub fn initialize() -> Self {
        let mut keyring_available = false;
        let raw_secret = if let Ok(env_secret) = std::env::var("CREDENTIAL_ENCRYPTION_KEY") {
            if !env_secret.trim().is_empty() {
                env_secret
            } else {
                Self::load_or_create_keyring_secret(&mut keyring_available)
            }
        } else if let Ok(auth_secret) = std::env::var("AUTH_SECRET") {
            if !auth_secret.trim().is_empty() {
                auth_secret
            } else {
                Self::load_or_create_keyring_secret(&mut keyring_available)
            }
        } else {
            Self::load_or_create_keyring_secret(&mut keyring_available)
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

    fn load_or_create_keyring_secret(available: &mut bool) -> String {
        match keyring::Entry::new(KEYRING_SERVICE, "master_key") {
            Ok(entry) => match entry.get_password() {
                Ok(secret) if !secret.is_empty() => {
                    *available = true;
                    secret
                }
                _ => {
                    let fresh = random_token(32);
                    if entry.set_password(&fresh).is_ok() {
                        *available = true;
                    } else {
                        warn!("OS credential store unavailable; using ephemeral key");
                    }
                    fresh
                }
            },
            Err(_) => {
                warn!("OS credential store unavailable; using ephemeral key");
                random_token(32)
            }
        }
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
