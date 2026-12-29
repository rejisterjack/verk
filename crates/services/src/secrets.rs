use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::Engine;
use rand::Rng;
use sha2::{Digest, Sha256};
use verk_domain::{DomainError, DomainResult, random_token};

use zeroize::{Zeroize, Zeroizing};

/// Key material is supplied by the authenticated caller. No ambient or device fallback.
#[derive(Clone)]
pub struct SecretStore {
    master_key: [u8; 32],
}
impl Drop for SecretStore {
    fn drop(&mut self) {
        self.master_key.zeroize();
    }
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
        }
    }

    pub(crate) fn archive_cipher(&self) -> Aes256Gcm {
        use hmac::{Hmac, Mac};
        let mut mac =
            <Hmac<Sha256> as Mac>::new_from_slice(&self.master_key).expect("fixed size key");
        mac.update(b"verkbackup/v1");
        Aes256Gcm::new(&mac.finalize().into_bytes())
    }

    pub fn initialize() -> Self {
        Self::from_secret(random_token(32))
    }

    pub(crate) fn from_secret(value: String) -> Self {
        let secret = Zeroizing::new(value);
        Self {
            master_key: Sha256::digest(secret.as_bytes()).into(),
        }
    }

    /// Separate local data from the Drive profile, archive and database credentials.
    pub fn device_board(&self) -> Self {
        self.derive_local(b"verk/device-board/v2")
    }
    pub fn device_history(&self) -> Self {
        self.derive_local(b"verk/device-history/v2")
    }
    pub fn local_namespace(&self) -> String {
        hex::encode(self.derive_local(b"verk/local-directory/v2").master_key)
    }
    fn derive_local(&self, context: &[u8]) -> Self {
        use hmac::{Hmac, Mac};
        let mut mac =
            <Hmac<Sha256> as Mac>::new_from_slice(&self.master_key).expect("fixed size key");
        mac.update(context);
        Self {
            master_key: mac.finalize().into_bytes().into(),
        }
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
    fn memory_keys_are_scoped_and_compatible_across_authenticated_launches() {
        let original = SecretStore::from_secret("fixture".into());
        let next = SecretStore::from_secret("fixture".into());
        let other = SecretStore::initialize();
        assert_eq!(original.local_namespace(), next.local_namespace());
        assert_ne!(original.local_namespace(), other.local_namespace());
        let sealed = original.device_board().encrypt("private").unwrap();
        assert_eq!(next.device_board().decrypt(&sealed).unwrap(), "private");
        for store in [other.device_board(), original.device_history(), original] {
            assert!(store.decrypt(&sealed).is_err());
        }
    }
}
