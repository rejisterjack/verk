//! One opt-in default connection per Google account. The scoped Drive token,
//! plaintext profile and workspace key never travel back through the setup API.
use super::{Connect, connect_db, invalid, owner_error};
use crate::{AppConfig, AppServices, SecretStore, google::Identity, storage::Bucket};
use serde::{Deserialize, Serialize};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Envelope {
    format_version: u8,
    installation_id: String,
    key_version: i32,
    ciphertext: String,
}

// Deliberately independent of Device and Connect. Neither session tokens nor
// storage credentials nor recovery keys may ever enter this payload.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Connection {
    database_url: String,
    bucket: String,
}

impl Envelope {
    fn seal(
        connection: Connection,
        store: &SecretStore,
        subject: &str,
        id: String,
        version: i32,
    ) -> DomainResult<Self> {
        let ciphertext = store
            .connection_store(subject, &id, version)
            .encrypt(&serde_json::to_string(&connection).map_err(invalid)?)?;
        Ok(Self {
            format_version: 1,
            installation_id: id,
            key_version: version,
            ciphertext,
        })
    }

    fn open(&self, subject: &str, key: String) -> DomainResult<Connect> {
        if self.format_version != 1 {
            return Err(invalid(()));
        }
        let plaintext = SecretStore::from_secret(key.clone())
            .connection_store(subject, &self.installation_id, self.key_version)
            .decrypt(&self.ciphertext)
            .map_err(invalid)?;
        let connection: Connection = serde_json::from_str(&plaintext).map_err(invalid)?;
        let storage_url = format!("s3://{}", connection.bucket);
        if Bucket::parse_url(&storage_url)? != connection.bucket {
            return Err(invalid(()));
        }
        Ok(Connect {
            database_url: connection.database_url,
            storage_url,
            storage: None,
            recovery_key: Some(key),
            remember: false,
            restore_drive_key: false,
        })
    }
}

async fn lookup(who: &Identity) -> DomainResult<Option<(Connect, String, i32)>> {
    let Some(profile) = who.profile::<Envelope>().await? else {
        return Ok(None);
    };
    let key = who
        .key(&profile.installation_id, profile.key_version, false)
        .await?;
    let request = profile.open(&who.sub, key)?;
    Ok(Some((
        request,
        profile.installation_id,
        profile.key_version,
    )))
}

pub async fn restore(
    config: AppConfig,
    who: &Identity,
) -> DomainResult<Option<(AppServices, String)>> {
    let Some((request, id, version)) = lookup(who).await? else {
        return Ok(None);
    };
    let db = Database::open(&request.database_url).await?;
    connect_db(config, who, request, db, Some((&id, version)))
        .await
        .map(|result| result.map(|connected| (connected.app, connected.token)))
}

pub async fn remember(db: &Database, who: &Identity) -> DomainResult<()> {
    save(db, who, None).await
}

pub(super) async fn save(db: &Database, who: &Identity, repair: Option<&str>) -> DomainResult<()> {
    if !who.valid() {
        return Err(DomainError::unauthorized("Google sign-in expired."));
    }
    let (id, bucket, version, encrypted): (String, String, i32, String) = sqlx::query_as(
        "SELECT id,bucket,key_version,storage FROM installation WHERE ready AND owner_sub=$1",
    )
    .bind(&who.sub)
    .fetch_optional(db.reader())
    .await
    .map_err(invalid)?
    .ok_or_else(owner_error)?;
    // A recovery-key login must not publish a profile that Drive cannot unlock.
    let key = match repair {
        Some(verified) => verified.to_owned(),
        None => who.key(&id, version, false).await?,
    };
    let store = SecretStore::from_secret(key);
    let settings: Bucket =
        serde_json::from_str(&store.decrypt(&encrypted).map_err(invalid)?).map_err(invalid)?;
    settings.matches_url(&format!("s3://{bucket}"))?;
    if let Some(verified) = repair {
        who.ensure_recovered_key(&id, version, verified).await?;
    }
    let envelope = Envelope::seal(
        Connection {
            database_url: db.connection_url().into(),
            bucket,
        },
        &store,
        &who.sub,
        id,
        version,
    )?;
    who.put_profile(&serde_json::to_string(&envelope).map_err(invalid)?)
        .await
}

pub enum ProfileChange {
    Save(Option<String>),
    Remove,
    RotateStorage {
        access_key: String,
        secret_key: String,
    },
}

/// Settings require a new Google sign-in and a session belonging to that owner.
pub async fn manage_profile(
    app: &AppServices,
    user_id: &str,
    who: &Identity,
    change: ProfileChange,
) -> DomainResult<()> {
    if !who.valid() {
        return Err(DomainError::unauthorized("Google sign-in expired."));
    }
    let id: String = sqlx::query_scalar(
        r#"SELECT i.id FROM installation i JOIN "Account" a
           ON a."providerAccountId"=i.owner_sub AND a.provider='google'
           WHERE i.ready AND i.owner_sub=$1 AND a."userId"=$2"#,
    )
    .bind(&who.sub)
    .bind(user_id)
    .fetch_optional(app.db.reader())
    .await
    .map_err(invalid)?
    .ok_or_else(owner_error)?;
    let replacement = match change {
        ProfileChange::Remove => return who.remove_profile().await,
        ProfileChange::RotateStorage {
            access_key,
            secret_key,
        } => {
            return rotate_storage(app, &who.sub, &id, access_key, secret_key).await;
        }
        ProfileChange::Save(url) => url,
    };
    // Force a fresh authentication even when the current connection pool is healthy.
    let url = replacement
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(app.db.connection_url());
    let db = Database::open(url).await?;
    if !db.is_current().await?
        || !super::installation(&db)
            .await?
            .is_some_and(|row| row.0 == id && row.4 && row.1 == who.sub)
    {
        return Err(invalid(()));
    }
    remember(&db, who).await
}

async fn rotate_storage(
    app: &AppServices,
    sub: &str,
    id: &str,
    access_key: String,
    secret_key: String,
) -> DomainResult<()> {
    let previous: String = sqlx::query_scalar(
        "SELECT storage FROM installation WHERE id=$1 AND owner_sub=$2 AND ready",
    )
    .bind(id)
    .bind(sub)
    .fetch_one(app.db.reader())
    .await
    .map_err(invalid)?;
    let mut bucket: Bucket =
        serde_json::from_str(&app.secrets.decrypt(&previous).map_err(invalid)?).map_err(invalid)?;
    bucket.access_key = access_key.trim().into();
    bucket.secret_key = secret_key.trim().into();
    // Probe only the configured endpoint. Never hold a transaction across S3 I/O.
    bucket.validate(id).await?;
    let updated = app
        .secrets
        .encrypt(&serde_json::to_string(&bucket).map_err(invalid)?)?;
    let result = sqlx::query(
        "UPDATE installation SET storage=$1 WHERE id=$2 AND owner_sub=$3 AND ready AND storage=$4",
    )
    .bind(updated)
    .bind(id)
    .bind(sub)
    .bind(previous)
    .execute(app.db.reader())
    .await
    .map_err(invalid)?;
    if result.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "Storage changed on another device. Try again.",
            None,
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests;
