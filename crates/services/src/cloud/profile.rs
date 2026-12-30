//! One opt-in connection per installation, including the original single-profile format. The scoped Drive token,
//! plaintext profile and workspace key never travel back through the setup API.
use super::{Connect, connect_db, invalid, owner_error};
use crate::{AppConfig, AppServices, SecretStore, google::Identity, storage::Bucket};
use futures::{StreamExt, stream};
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    label: Option<String>,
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
            mode: Default::default(),
            label: connection.label,
        })
    }
}

const LEGACY: &str = "verk-connection.json";
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
pub(super) fn valid_label(label: &str) -> bool {
    !label.trim().is_empty() && label.chars().count() <= 60 && !label.chars().any(char::is_control)
}

#[derive(Serialize)]
pub struct Choice {
    pub id: String,
    pub label: String,
    pub available: bool,
}

struct Entry {
    files: Vec<String>,
    id: String,
    envelope: Option<Envelope>,
    legacy: bool,
}
type Catalog = std::collections::BTreeMap<String, Entry>;

// Only file IDs from the scoped inventory may be downloaded or deleted.
// A damaged named connection must not hide independent installations.
async fn catalog(who: &Identity) -> DomainResult<Catalog> {
    if !who.valid() {
        return Err(owner_error());
    }
    let mut all = Catalog::new();
    for (file, name) in who.profile_files().await? {
        let legacy = name == LEGACY;
        let named = name
            .strip_prefix("verk-connection-")
            .and_then(|v| v.strip_suffix(".json"))
            .filter(|v| valid_id(v));
        if !legacy && named.is_none() {
            continue;
        }
        // The original filename had no ID. Named profiles are downloaded
        // only when requested so a broken sibling cannot block selection.
        let body = if legacy {
            who.legacy_profile(&file).await?
        } else {
            serde_json::Value::Null
        };
        let id = if legacy {
            body["installationId"]
                .as_str()
                .filter(|v| valid_id(v))
                .unwrap_or("_legacy")
        } else {
            named.ok_or_else(|| invalid(()))?
        }
        .to_owned();
        let entry = all.entry(id.clone()).or_insert_with(|| Entry {
            id: id.clone(),
            files: vec![],
            envelope: None,
            legacy,
        });
        entry.files.push(file);
        entry.envelope = serde_json::from_value::<Envelope>(body)
            .ok()
            .filter(|v| v.installation_id == id && entry.files.len() == 1);
    }
    Ok(all)
}

async fn unlock(who: &Identity, entry: &Entry) -> DomainResult<(Connect, String, i32)> {
    let [file] = entry.files.as_slice() else {
        return Err(invalid(()));
    };
    let named;
    let profile = if entry.legacy {
        entry.envelope.as_ref().ok_or_else(|| invalid(()))?
    } else {
        named = who.download::<Envelope>(file).await?;
        if named.installation_id != entry.id {
            return Err(invalid(()));
        }
        &named
    };
    let key = who
        .key(&profile.installation_id, profile.key_version, false)
        .await?;
    Ok((
        profile.open(&who.sub, key)?,
        profile.installation_id.clone(),
        profile.key_version,
    ))
}

#[cfg(test)]
async fn choices(who: &Identity) -> DomainResult<Vec<Choice>> {
    describe(who, catalog(who).await?).await
}
async fn describe(who: &Identity, entries: Catalog) -> DomainResult<Vec<Choice>> {
    let mut items: Vec<Choice> = stream::iter(entries)
        .map(|(id, entry)| async move {
            let result = unlock(who, &entry).await;
            let available = result.is_ok();
            let label = result
                .ok()
                .and_then(|v| v.0.label)
                .filter(|s| valid_label(s))
                .unwrap_or_else(|| "Saved workspace".into());
            Choice {
                id,
                label,
                available,
            }
        })
        .buffered(4)
        .collect()
        .await;
    items.sort_by(|a, b| a.label.cmp(&b.label));
    Ok(items)
}

pub async fn forget(who: &Identity, id: &str) -> DomainResult<()> {
    let mut entries = catalog(who).await?;
    if let Some(entry) = entries.remove(id) {
        for file in entry.files {
            who.remove_connection_file(&file).await?;
        }
        if catalog(who).await?.contains_key(id) {
            return Err(invalid(()));
        }
    }
    Ok(())
}

pub struct SavedConnection(Connect, String, i32);
pub enum Saved {
    Missing,
    Choices(Vec<Choice>),
    Single(Box<SavedConnection>),
}

pub async fn saved_workspaces(
    who: &Identity,
    choose: bool,
    selected: Option<&str>,
) -> DomainResult<Saved> {
    let entries = catalog(who).await?;
    if choose || (selected.is_none() && entries.len() > 1) {
        return Ok(Saved::Choices(describe(who, entries).await?));
    }
    let entry = match selected {
        Some(id) => entries
            .get(id)
            .ok_or_else(|| DomainError::validation("This connection is no longer saved."))?,
        None => match entries.values().next() {
            Some(v) => v,
            None => return Ok(Saved::Missing),
        },
    };
    match unlock(who, entry).await {
        Ok((req, id, version)) => Ok(Saved::Single(Box::new(SavedConnection(req, id, version)))),
        Err(_) if selected.is_none() => Ok(Saved::Choices(describe(who, entries).await?)),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
async fn lookup(who: &Identity) -> DomainResult<Option<(Connect, String, i32)>> {
    match saved_workspaces(who, false, None).await? {
        Saved::Missing => Ok(None),
        Saved::Choices(_) => Err(DomainError::validation("Choose a saved workspace.")),
        Saved::Single(saved) => {
            let SavedConnection(req, id, version) = *saved;
            Ok(Some((req, id, version)))
        }
    }
}

pub async fn restore(
    config: AppConfig,
    who: &Identity,
) -> DomainResult<Option<(AppServices, String)>> {
    match saved_workspaces(who, false, None).await? {
        Saved::Missing => Ok(None),
        Saved::Choices(_) => Err(DomainError::validation("Choose a saved workspace.")),
        Saved::Single(saved) => open_connection(config, who, *saved).await,
    }
}

pub async fn open_connection(
    config: AppConfig,
    who: &Identity,
    saved: SavedConnection,
) -> DomainResult<Option<(AppServices, String)>> {
    let SavedConnection(request, id, version) = saved;
    let db = Database::open(&request.database_url).await?;
    connect_db(config, who, request, db, Some((&id, version)))
        .await
        .map(|result| result.map(|connected| (connected.app, connected.token)))
}

pub async fn remember(db: &Database, who: &Identity) -> DomainResult<()> {
    save(db, who, None, None).await
}

pub(super) async fn save(
    db: &Database,
    who: &Identity,
    repair: Option<&str>,
    label: Option<&str>,
) -> DomainResult<()> {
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
    if !valid_id(&id) {
        return Err(invalid(()));
    }
    let entries = catalog(who).await?;
    let previous = entries.get(&id);
    if previous.is_some_and(|entry| entry.files.len() != 1) {
        return Err(DomainError::validation(
            "Remove the duplicate saved connection before saving again.",
        ));
    }
    let legacy = previous.is_some_and(|entry| entry.legacy);
    let name = if legacy {
        LEGACY.to_owned()
    } else {
        format!("verk-connection-{id}.json")
    };
    let label = match label {
        Some(label) => Some(label.trim().to_owned()),
        None if legacy => None,
        None => {
            let old = match previous {
                Some(entry) => unlock(who, entry).await.ok().and_then(|v| v.0.label),
                None => None,
            };
            match old {
                Some(label) => Some(label),
                None => sqlx::query_scalar::<_, String>(
                    r#"SELECT name FROM "Team" ORDER BY id LIMIT 1"#,
                )
                .fetch_optional(db.reader())
                .await
                .map_err(invalid)?
                .filter(|s| valid_label(s)),
            }
        }
    };
    let envelope = Envelope::seal(
        Connection {
            database_url: db.connection_url().into(),
            bucket,
            label,
        },
        &store,
        &who.sub,
        id,
        version,
    )?;
    who.put_profile(&name, &serde_json::to_string(&envelope).map_err(invalid)?)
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
        ProfileChange::Remove => return forget(who, &id).await,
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
