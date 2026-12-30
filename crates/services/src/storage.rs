use object_store::{ObjectStore, aws::AmazonS3Builder, path::Path};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, new_id, validate_storage_key};

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bucket {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key: String,
    pub secret_key: String,
    #[serde(default)]
    pub path_style: bool,
}
fn unavailable<T>(_: T) -> DomainError {
    DomainError::Unavailable(
        "Storage operation failed. Check bucket access and connectivity.".into(),
    )
}
impl Drop for Bucket {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.access_key);
        zeroize::Zeroize::zeroize(&mut self.secret_key);
    }
}
impl Bucket {
    pub fn parse_url(raw: &str) -> DomainResult<String> {
        let invalid = || DomainError::validation("Enter an S3 bucket URL, e.g. s3://my-bucket.");
        let url = url::Url::parse(raw.trim()).map_err(|_| invalid())?;
        if url.query().is_some()
            || url.fragment().is_some()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(invalid());
        }
        let host = url.host_str().ok_or_else(invalid)?;
        let path = url.path().trim_matches('/');
        let bucket = match url.scheme() {
            "s3" if path.is_empty() && url.port().is_none() => host,
            "https" if !path.is_empty() => path,
            "https" if host.contains(".s3.") => host.split_once(".s3.").unwrap().0,
            _ => return Err(invalid()),
        };
        if !(3..=63).contains(&bucket.len())
            || bucket.contains("..")
            || !bucket
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'-'))
        {
            return Err(invalid());
        }
        Ok(bucket.into())
    }
    pub fn matches_url(&self, raw: &str) -> DomainResult<()> {
        let invalid = || {
            DomainError::validation("Storage URL does not match the configured bucket endpoint.")
        };
        let url = url::Url::parse(raw.trim()).map_err(|_| invalid())?;
        if Self::parse_url(raw)? != self.bucket {
            return Err(invalid());
        }
        if url.scheme() == "https" {
            let mut expected = url::Url::parse(&self.endpoint).map_err(|_| invalid())?;
            if url.path().trim_matches('/').is_empty() {
                let host = format!(
                    "{}.{}",
                    self.bucket,
                    expected.host_str().ok_or_else(invalid)?
                );
                expected.set_host(Some(&host)).map_err(|_| invalid())?;
            }
            if expected.origin() != url.origin() {
                return Err(invalid());
            }
        }
        Ok(())
    }
    pub fn client(&self) -> DomainResult<Arc<dyn ObjectStore>> {
        let invalid =
            || DomainError::validation("Enter a valid S3 endpoint, region and credentials.");
        let u = url::Url::parse(&self.endpoint).map_err(|_| invalid())?;
        let local = matches!(u.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
        if !(u.scheme() == "https" || local && u.scheme() == "http")
            || u.host_str().is_none()
            || !u.username().is_empty()
            || u.password().is_some()
            || u.query().is_some()
            || u.fragment().is_some()
            || u.path() != "/"
            || [
                self.region.trim(),
                self.access_key.trim(),
                self.secret_key.trim(),
            ]
            .contains(&"")
        {
            return Err(invalid());
        }
        Self::parse_url(&format!("s3://{}", self.bucket))?;
        let mut endpoint = u;
        if !self.path_style {
            let h = format!("{}.{}", self.bucket, endpoint.host_str().unwrap());
            endpoint.set_host(Some(&h)).map_err(|_| invalid())?;
        }
        let store = AmazonS3Builder::new()
            .with_endpoint(endpoint.as_str().trim_end_matches('/'))
            .with_region(&self.region)
            .with_bucket_name(&self.bucket)
            .with_virtual_hosted_style_request(!self.path_style)
            .with_access_key_id(&self.access_key)
            .with_secret_access_key(&self.secret_key)
            .with_allow_http(local)
            .build()
            .map_err(unavailable)?;
        Ok(Arc::new(store))
    }
    pub async fn validate(&self, id: &str) -> DomainResult<()> {
        let api = self.client()?;
        let path = Path::from(format!("verk/{id}/probe-{}", new_id()));
        let value = new_id();
        api.put(&path, value.clone().into_bytes().into())
            .await
            .map_err(unavailable)?;
        let read = async { api.get(&path).await?.bytes().await }.await;
        api.delete(&path).await.map_err(unavailable)?;
        if read.map_err(unavailable)?.as_ref() != value.as_bytes() {
            return Err(unavailable(()));
        }
        Ok(())
    }
}

#[derive(Clone)]
pub struct FileStorage {
    pub(crate) api: Arc<dyn ObjectStore>,
    pub(crate) prefix: String,
    db: Database,
    pub(crate) secrets: crate::SecretStore,
}
impl FileStorage {
    pub fn new(
        db: Database,
        api: Arc<dyn ObjectStore>,
        id: &str,
        secrets: crate::SecretStore,
    ) -> Self {
        Self {
            db,
            api,
            prefix: format!("verk/{id}/"),
            secrets,
        }
    }
    pub(crate) fn path(&self, key: &str) -> DomainResult<Path> {
        Self::scoped_path(&self.prefix, key)
    }
    pub(crate) fn scoped_path(prefix: &str, key: &str) -> DomainResult<Path> {
        if key.contains(':') {
            return Err(DomainError::validation("Invalid object key"));
        }
        Path::parse(format!("{}{}", prefix, validate_storage_key(key)?)).map_err(unavailable)
    }
    pub async fn put(&self, key: &str, bytes: &[u8]) -> DomainResult<String> {
        if bytes.len() > 25 * 1024 * 1024 {
            return Err(DomainError::validation(
                "File exceeds maximum allowed size (25 MB)",
            ));
        }
        let key = validate_storage_key(key)?;
        let path = self.path(&key)?;
        let hash = format!("{:x}", Sha256::digest(bytes));
        let claimed=sqlx::query("INSERT INTO objects(key,size,digest,state) VALUES($1,$2,$3,'uploading') ON CONFLICT DO NOTHING")
          .bind(&key).bind(bytes.len() as i64).bind(&hash).execute(self.db.reader()).await.map_err(unavailable)?;
        if claimed.rows_affected() == 0 {
            let same: bool = sqlx::query_scalar(
                "SELECT EXISTS(SELECT FROM objects WHERE key=$1 AND digest=$2 AND state='ready')",
            )
            .bind(&key)
            .bind(hash)
            .fetch_one(self.db.reader())
            .await
            .map_err(unavailable)?;
            if !same {
                return Err(DomainError::conflict("Storage key already exists", None));
            }
        } else {
            self.api
                .put(&path, bytes.to_vec().into())
                .await
                .map_err(unavailable)?;
            let stored = self
                .api
                .get(&path)
                .await
                .map_err(unavailable)?
                .bytes()
                .await
                .map_err(unavailable)?;
            if Sha256::digest(bytes) != Sha256::digest(&stored) {
                return Err(unavailable(()));
            }
            sqlx::query("UPDATE objects SET state='ready',changed=now() WHERE key=$1 AND state='uploading' RETURNING key").bind(&key).fetch_one(self.db.reader()).await.map_err(unavailable)?;
        }
        Ok(format!("/api/files/{key}"))
    }
    pub async fn get(&self, key: &str) -> DomainResult<Vec<u8>> {
        let path = self.path(key)?;
        let digest: Option<String> =
            sqlx::query_scalar("SELECT digest FROM objects WHERE key=$1 AND state='ready'")
                .bind(key)
                .fetch_optional(self.db.reader())
                .await
                .map_err(unavailable)?;
        let expected = digest.ok_or_else(|| DomainError::not_found("File not found"))?;
        let data = self
            .api
            .get(&path)
            .await
            .map_err(unavailable)?
            .bytes()
            .await
            .map_err(unavailable)?;
        if format!("{:x}", Sha256::digest(&data)) != expected {
            return Err(unavailable(()));
        }
        Ok(data.to_vec())
    }
    pub async fn delete(&self, key: &str) -> DomainResult<()> {
        self.path(key)?;
        sqlx::query("UPDATE objects SET state='deleting',changed=now() WHERE key=$1")
            .bind(key)
            .execute(self.db.reader())
            .await
            .map_err(unavailable)?;
        Ok(())
    }
    pub async fn collect(&self) -> DomainResult<()> {
        let mut conn = self.db.reader().acquire().await.map_err(unavailable)?;
        let lock: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(2381702)")
            .fetch_one(&mut *conn)
            .await
            .map_err(unavailable)?;
        if !lock {
            return Ok(());
        }
        conn.close_on_drop();
        if !self.db.is_current().await? {
            return Ok(());
        }
        let keys:Vec<String>=sqlx::query_scalar("SELECT key FROM objects WHERE state='deleting' OR (state='uploading' AND changed<now()-interval '1 day') LIMIT 50").fetch_all(&mut *conn).await.map_err(unavailable)?;
        for key in keys {
            self.api
                .delete(&self.path(&key)?)
                .await
                .map_err(unavailable)?;
            sqlx::query("DELETE FROM objects WHERE key=$1 AND state<>'ready'")
                .bind(key)
                .execute(&mut *conn)
                .await
                .map_err(unavailable)?;
        }
        Ok(())
    }
    /// Match the complete team path component, even when ids share prefixes.
    pub async fn team_bytes(&self, team_id: &str) -> DomainResult<i64> {
        sqlx::query_scalar("SELECT coalesce(sum(size),0)::bigint FROM objects WHERE state='ready' AND starts_with(key,$1)")
            .bind(format!("teams/{team_id}/")).fetch_one(self.db.reader()).await.map_err(unavailable)
    }

    pub async fn total_bytes(&self) -> DomainResult<i64> {
        sqlx::query_scalar("SELECT coalesce(sum(size),0)::bigint FROM objects WHERE state='ready'")
            .fetch_one(self.db.reader())
            .await
            .map_err(unavailable)
    }
}
