//! One coordinator per launch window. The database fence is authoritative
//! across processes. No database write transaction spans S3 or Google calls.
use super::*;
use crate::{FileStorage, cloud, google::Identity};
use futures::TryStreamExt;
use sqlx::PgConnection;
use std::sync::{Arc, Mutex};
use verk_db::Database;
use verk_domain::new_id;
use zeroize::Zeroizing;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    database_url: Option<String>,
    storage: Option<Bucket>,
    archive: Option<String>,
    remember: bool,
}
impl Drop for Plan {
    fn drop(&mut self) {
        use zeroize::Zeroize;
        self.database_url.zeroize();
    }
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub id: String,
    pub phase: &'static str,
    done: usize,
    total: usize,
    message: String,
    backup: Option<String>,
    review: Option<Review>,
    remembered: Option<bool>,
    #[serde(skip)]
    cancelled: bool,
}
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Review {
    database: Option<String>,
    bucket: Option<String>,
    rows: u64,
    files: usize,
    snapshot_at: i64,
    restore: bool,
    remember: bool,
}
#[derive(Clone)]
pub struct Transfer(Arc<Mutex<Status>>);
impl Default for Transfer {
    fn default() -> Self {
        Self(Arc::new(Mutex::new(Status {
            id: new_id(),
            phase: "checking",
            done: 0,
            total: 0,
            message: String::new(),
            backup: None,
            review: None,
            remembered: None,
            cancelled: false,
        })))
    }
}
fn invalid(s: &str) -> DomainError {
    DomainError::validation(s)
}
fn stopped() -> DomainError {
    invalid("Cancelled. The original workspace remains active. Copied files were left in place.")
}
fn storage_error<T>(_: T) -> DomainError {
    invalid(
        "Storage verification failed. Check endpoint, listing, conditional writes, read and delete access.",
    )
}
fn interrupted<T>(_: T) -> DomainError {
    invalid(
        "Switch interrupted. Reconnect to the original database with Google to finish activation, then open the destination. Keep both databases.",
    )
}
impl Transfer {
    pub fn status(&self) -> Status {
        self.0.lock().unwrap().clone()
    }
    pub fn control(&self, id: &str, action: &str) -> DomainResult<()> {
        let mut state = self.0.lock().unwrap();
        if state.id != id || state.cancelled {
            return Err(invalid("Transfer is no longer active."));
        }
        match (action, state.phase) {
            ("cancel", "checking" | "backup" | "files" | "database" | "review") => {
                state.cancelled = true
            }
            ("switch", "review") => state.phase = "switching",
            _ => return Err(invalid("This action is unavailable at this stage.")),
        }
        Ok(())
    }
    fn step(&self, phase: &'static str, done: usize, total: usize) -> DomainResult<()> {
        let mut s = self.0.lock().unwrap();
        if s.cancelled {
            return Err(stopped());
        }
        s.phase = phase;
        s.done = done;
        s.total = total;
        Ok(())
    }
    async fn confirm(&self) -> DomainResult<()> {
        self.step("review", 0, 0)?;
        let end = tokio::time::Instant::now() + std::time::Duration::from_secs(120);
        loop {
            let s = self.status();
            if s.cancelled {
                return Err(stopped());
            }
            if s.phase == "switching" {
                return Ok(());
            }
            if tokio::time::Instant::now() >= end {
                return Err(invalid(
                    "Review timed out. The original workspace remains active.",
                ));
            }
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        }
    }
    pub async fn run(&self, app: AppServices, user: String, who: Identity, plan: Plan) {
        let result = self.execute(&app, &user, &who, &plan).await;
        let mut s = self.0.lock().unwrap();
        match result {
            Ok(saved) => {
                s.phase = "complete";
                s.remembered = saved;
            }
            Err(error) => {
                s.phase = "failed";
                s.message = match error {
                    DomainError::Internal(_) => {
                        "Transfer failed. Check connectivity and permissions.".into()
                    }
                    e => e.to_string(),
                };
            }
        }
    }

    async fn execute(
        &self,
        app: &AppServices,
        user: &str,
        who: &Identity,
        plan: &Plan,
    ) -> DomainResult<Option<bool>> {
        if plan.database_url.is_none() && plan.storage.is_none() {
            return Err(invalid("Choose a destination."));
        }
        if plan.archive.is_some() && (plan.database_url.is_none() || plan.storage.is_none()) {
            return Err(invalid(
                "Restore requires a new database and storage destination.",
            ));
        }
        let (id, encrypted): (String, String) = sqlx::query_as(
            r#"SELECT i.id,i.storage FROM installation i JOIN "Account" a
            ON a."providerAccountId"=i.owner_sub AND a.provider='google'
            WHERE i.ready AND i.owner_sub=$1 AND a."userId"=$2"#,
        )
        .bind(&who.sub)
        .bind(user)
        .fetch_optional(app.db.reader())
        .await
        .map_err(bad)?
        .ok_or_else(|| invalid("Verify the Google account that owns this workspace."))?;
        cloud::recovery_key(app, who).await?;
        let old: Bucket =
            serde_json::from_str(&Zeroizing::new(app.secrets.decrypt(&encrypted)?)).map_err(bad)?;
        let db = match &plan.database_url {
            Some(url) => Some(empty(url.trim()).await?),
            None => None,
        };
        let target = db.as_ref().unwrap_or(&app.db);
        let settings = plan.storage.as_ref().unwrap_or(&old);
        if plan.storage.is_some() {
            if settings.bucket == old.bucket
                && url::Url::parse(&settings.endpoint).ok() == url::Url::parse(&old.endpoint).ok()
            {
                return Err(invalid(
                    "Choose different storage or use Replace S3 access keys.",
                ));
            }
            probe(settings, &id).await?;
        }
        let store = FileStorage::new(target.clone(), settings.client()?, &id, app.secrets.clone());
        let cipher = app.secrets.archive_cipher();
        let previous = if let Some(name) = &plan.archive {
            let pair = open(&archive_path(app, name)?, &cipher)?;
            if pair.1.installation != id {
                return Err(invalid("Select a backup of this workspace."));
            }
            Some(pair)
        } else {
            None
        };
        let mut guard = freeze(&app.db).await?;
        let same: bool =
            sqlx::query_scalar("SELECT storage=$1 FROM installation WHERE id=$2 AND ready")
                .bind(&encrypted)
                .bind(&id)
                .fetch_one(&mut *guard)
                .await
                .map_err(bad)?;
        if !same {
            return Err(invalid(
                "Storage settings changed. Restart Verk before continuing.",
            ));
        }
        let name = format!("verk-transfer-{}-{}.verkbackup", now_ms(), new_id());
        let path = app.config.backups_dir.join(&name);
        snapshot::create(app, path.clone(), |n, m| self.step("backup", n, m)).await?;
        self.0.lock().unwrap().backup = Some(name);
        let (mut zip, snap) = match previous {
            Some(pair) => pair,
            None => open(&path, &cipher)?,
        };
        if snap.installation != id {
            return Err(bad(()));
        }
        if plan.storage.is_some() {
            copy_files(&store, &mut zip, &cipher, &snap, |i, n| {
                self.step("files", i, n)
            })
            .await?;
        }
        let replacement = app.secrets.encrypt(&Zeroizing::new(
            serde_json::to_string(settings).map_err(bad)?,
        ))?;
        let operation = new_id();
        let staged = if let Some(db) = &db {
            let mut tx = snapshot::import(db, &mut zip, &cipher, &snap, |i, n| {
                self.step("database", i, n)
            })
            .await?;
            if plan.archive.is_some() {
                reset(&mut tx).await?;
            }
            sqlx::query("UPDATE installation SET storage=$1,bucket=$2 WHERE id=$3 AND owner_sub=$4 AND ready RETURNING id")
                .bind(&replacement).bind(&settings.bucket).bind(&id).bind(&who.sub).fetch_one(tx.conn()).await.map_err(bad)?;
            sqlx::query(
                "UPDATE transfer_guard SET state='pending',operation=$1 RETURNING singleton",
            )
            .bind(&operation)
            .fetch_one(tx.conn())
            .await
            .map_err(bad)?;
            Some(tx)
        } else {
            None
        };
        self.0.lock().unwrap().review = Some(Review {
            database: db
                .as_ref()
                .map(|d| d.reader().connect_options().get_host().to_owned()),
            bucket: plan.storage.as_ref().map(|b| b.bucket.clone()),
            rows: snap.row_count(),
            files: snap.objects.len(),
            snapshot_at: snap.created,
            restore: plan.archive.is_some(),
            remember: plan.remember,
        });
        // Owner verification authorizes the transfer at start. The switch
        // requires a still-valid interactive session. Expired Google grants
        // can only prevent the optional Drive update after a long copy.
        self.confirm().await?;
        // The original connection must still own the exclusive session lock.
        sqlx::query("SELECT 1")
            .execute(&mut *guard)
            .await
            .map_err(bad)?;
        if let Some(tx) = staged {
            let pointer = app.secrets.encrypt(target.connection_url())?;
            tx.commit().await.map_err(interrupted)?;
            sqlx::query("UPDATE transfer_guard SET state='retired',operation=$1,destination=$2 WHERE state='live' RETURNING singleton")
                .bind(&operation).bind(pointer).fetch_one(&mut *guard).await.map_err(interrupted)?;
            activate(target, &operation, &id, &who.sub).await?;
            clear_pointer(&mut guard, &operation).await?;
        } else {
            // Atomic generation change forces all old pools to reconnect.
            sqlx::query("WITH changed AS (UPDATE installation SET storage=$1,bucket=$2 WHERE id=$3 RETURNING id)
                UPDATE transfer_guard SET generation=generation+1 WHERE state='live' AND EXISTS (SELECT FROM changed) RETURNING singleton")
                .bind(replacement).bind(&settings.bucket).bind(&id).fetch_one(&mut *guard).await.map_err(interrupted)?;
        }
        let saved = if plan.remember {
            Some(cloud::remember(target, who).await.is_ok())
        } else {
            None
        };
        Ok(saved)
    }
}

pub(crate) async fn freeze(
    db: &Database,
) -> DomainResult<sqlx::pool::PoolConnection<sqlx::Postgres>> {
    let mut guard = db.reader().acquire().await.map_err(bad)?;
    guard.close_on_drop();
    let acquired: bool = sqlx::query_scalar(
        "SELECT pg_try_advisory_lock(CASE WHEN current_schema()='verk' THEN 2381701 ELSE hashtextextended(current_schema(),2381701) END) AND pg_try_advisory_lock_shared(2381702)
        AND pg_try_advisory_lock(hashtextextended(current_schema(),2381703))",
    )
    .fetch_one(&mut *guard)
    .await
    .map_err(bad)?;
    if !acquired || !db.is_current().await? {
        return Err(invalid(
            "Another write, setup or transfer is active. Wait a moment and retry.",
        ));
    }
    let busy:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT FROM objects WHERE state<>'ready')
        OR EXISTS(SELECT FROM "BackgroundJob" WHERE status='running')
        OR EXISTS(SELECT FROM "ImportRun" WHERE status='running')
        OR EXISTS(SELECT FROM "WebhookDelivery" WHERE status='processing')
        OR EXISTS(SELECT FROM "AgentClaim" WHERE state='active' AND "leaseExpiresAt">$1)
        OR EXISTS(SELECT FROM "IsolatedCodingRun" WHERE status IN ('queued','running','validating') AND "leaseExpiresAt">$1)
        OR EXISTS(SELECT FROM "GitHubSyncState" WHERE "leaseExpiresAt">$1)
        OR EXISTS(SELECT FROM "ScmSyncState" WHERE "leaseExpiresAt">$1)"#)
        .bind(now_ms()).fetch_one(&mut *guard).await.map_err(bad)?;
    if busy {
        return Err(invalid(
            "Finish active agent tasks, uploads, file cleanup and background jobs before continuing.",
        ));
    }
    Ok(guard)
}
async fn activate(db: &Database, op: &str, id: &str, sub: &str) -> DomainResult<()> {
    sqlx::query("UPDATE transfer_guard SET state='live' WHERE operation=$1 AND state IN ('pending','live')
        AND EXISTS(SELECT FROM installation WHERE id=$2 AND owner_sub=$3 AND ready) RETURNING singleton")
        .bind(op).bind(id).bind(sub).fetch_one(db.reader()).await.map_err(interrupted)?;
    Ok(())
}
async fn clear_pointer(conn: &mut PgConnection, op: &str) -> DomainResult<()> {
    sqlx::query(
        "UPDATE transfer_guard SET destination=NULL WHERE state='retired' AND operation=$1",
    )
    .bind(op)
    .execute(conn)
    .await
    .map_err(interrupted)?;
    Ok(())
}
/// Called only on a verified owner login to the old database under its setup lock.
pub(crate) async fn recover(db: &Database, key: &str, id: &str, sub: &str) -> DomainResult<()> {
    if db.schema_version().await? < 10 {
        return Ok(());
    }
    let state: (String, Option<String>, Option<String>) =
        sqlx::query_as("SELECT state,operation,destination FROM transfer_guard")
            .fetch_one(db.reader())
            .await
            .map_err(bad)?;
    if state.0 == "live" {
        return Ok(());
    }
    if state.0 == "pending" {
        return Err(invalid(
            "Transfer incomplete. Reconnect to the original database first.",
        ));
    }
    if let (Some(op), Some(encrypted)) = (state.1, state.2) {
        let secrets = SecretStore::from_secret(key.to_owned());
        let url = Zeroizing::new(secrets.decrypt(&encrypted).map_err(interrupted)?);
        let target = Database::open(&url).await.map_err(interrupted)?;
        activate(&target, &op, id, sub).await?;
        let mut conn = db.reader().acquire().await.map_err(interrupted)?;
        clear_pointer(&mut conn, &op).await?;
    }
    Err(invalid(
        "This database has moved. Connect with the destination URL and bucket, then update Drive.",
    ))
}

fn archive_path(app: &AppServices, name: &str) -> DomainResult<PathBuf> {
    if !name.ends_with(".verkbackup")
        || name.contains(['/', '\\', ':'])
        || !name.starts_with("verk-")
    {
        return Err(bad(()));
    }
    let path = app.config.backups_dir.join(name);
    if !path.symlink_metadata().map_err(bad)?.is_file() {
        return Err(bad(()));
    }
    Ok(path)
}
pub fn archives(app: &AppServices) -> Vec<String> {
    let mut names: Vec<_> = std::fs::read_dir(&app.config.backups_dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| {
            archive_path(app, n)
                .ok()
                .and_then(|p| std::fs::File::open(p).ok())
                .and_then(|f| ZipArchive::new(f).ok())
                .is_some_and(|a| a.file_names().any(|entry| entry == "snapshot"))
        })
        .collect();
    names.sort();
    names
}
type Archive = ZipArchive<std::fs::File>;
fn open(path: &Path, cipher: &Aes256Gcm) -> DomainResult<(Archive, snapshot::Snapshot)> {
    let mut zip = ZipArchive::new(std::fs::File::open(path).map_err(bad)?).map_err(bad)?;
    let snap = snapshot::verify(&mut zip, cipher)?;
    Ok((zip, snap))
}
async fn empty(url: &str) -> DomainResult<Database> {
    let db = Database::open(url).await?;
    if db.check_schema().await? {
        return Err(invalid("Choose an empty PostgreSQL database."));
    }
    let allowed:bool=sqlx::query_scalar("SELECT has_database_privilege(current_database(),'CREATE') AND NOT current_setting('transaction_read_only')::boolean").fetch_one(db.reader()).await.map_err(bad)?;
    if !allowed {
        return Err(invalid(
            "Choose a writable database with permission to create a schema.",
        ));
    }
    Ok(db)
}

// Prove that the endpoint enforces create-only uploads even on an empty move.
// Touch only a unique probe, never an existing workspace file.
async fn probe(settings: &Bucket, id: &str) -> DomainResult<()> {
    let api = settings.client()?;
    let prefix = object_store::path::Path::from(format!("verk/{id}"));
    api.list(Some(&prefix))
        .try_next()
        .await
        .map_err(storage_error)?;
    let path = prefix.child(format!("probe-{}", new_id()));
    let value = new_id();
    let create = || {
        api.put_opts(
            &path,
            value.clone().into_bytes().into(),
            object_store::PutMode::Create.into(),
        )
    };
    create().await.map_err(storage_error)?;
    let duplicate = create().await;
    let read = async { api.get(&path).await?.bytes().await }.await;
    api.delete(&path).await.map_err(storage_error)?;
    if !matches!(
        duplicate,
        Err(object_store::Error::AlreadyExists { .. } | object_store::Error::Precondition { .. })
    ) || read.map_err(storage_error)?.as_ref() != value.as_bytes()
    {
        return Err(invalid(
            "The destination must support S3 conditional writes and read-back verification.",
        ));
    }
    Ok(())
}
pub(super) async fn copy_files(
    store: &FileStorage,
    zip: &mut Archive,
    cipher: &Aes256Gcm,
    snap: &snapshot::Snapshot,
    progress: impl Fn(usize, usize) -> DomainResult<()>,
) -> DomainResult<()> {
    let prefix = object_store::path::Path::from(store.prefix.as_str());
    let keys = snap
        .objects
        .iter()
        .map(|(k, _)| store.path(k))
        .collect::<DomainResult<std::collections::HashSet<_>>>()?;
    let mut existing = std::collections::HashSet::new();
    let mut listing = store.api.list(Some(&prefix));
    while let Some(item) = listing.try_next().await.map_err(storage_error)? {
        if !keys.contains(&item.location) {
            return Err(invalid(
                "The destination contains unrelated files under this workspace prefix.",
            ));
        }
        existing.insert(item.location);
    }
    for (i, (key, digest)) in snap.objects.iter().enumerate() {
        progress(i, snap.objects.len())?;
        let path = store.path(key)?;
        if !existing.contains(&path) {
            let bytes = unseal(zip, cipher, &format!("objects/{i}"))?;
            match store
                .api
                .put_opts(&path, bytes.into(), object_store::PutMode::Create.into())
                .await
            {
                Ok(_) | Err(object_store::Error::AlreadyExists { .. }) => (),
                Err(e) => return Err(storage_error(e)),
            }
        }
        let stored = store
            .api
            .get(&path)
            .await
            .map_err(storage_error)?
            .bytes()
            .await
            .map_err(storage_error)?;
        if format!("{:x}", Sha256::digest(stored)) != *digest {
            return Err(invalid(
                "Destination file differs from the backup. Choose unused storage.",
            ));
        }
    }
    progress(snap.objects.len(), snap.objects.len())
}
pub(super) async fn reset(tx: &mut verk_db::WriteTx) -> DomainResult<()> {
    crate::github::reset_restored_credentials(tx)
        .await
        .map_err(bad)?;
    crate::scm::reset_restored_scm_credentials(tx)
        .await
        .map_err(bad)
}
pub(super) async fn restore_snapshot(
    mut zip: Archive,
    url: &str,
    settings: &Bucket,
    secrets: &SecretStore,
) -> DomainResult<()> {
    let cipher = secrets.archive_cipher();
    let snap = snapshot::verify(&mut zip, &cipher)?;
    let db = empty(url).await?;
    probe(settings, &snap.installation).await?;
    let store = FileStorage::new(
        db.clone(),
        settings.client()?,
        &snap.installation,
        secrets.clone(),
    );
    let prefix = object_store::path::Path::from(store.prefix.as_str());
    if store
        .api
        .list(Some(&prefix))
        .try_next()
        .await
        .map_err(storage_error)?
        .is_some()
    {
        return Err(invalid("Choose an unused storage destination."));
    }
    copy_files(&store, &mut zip, &cipher, &snap, |_, _| Ok(())).await?;
    let mut tx = snapshot::import(&db, &mut zip, &cipher, &snap, |_, _| Ok(())).await?;
    reset(&mut tx).await?;
    let encrypted = secrets.encrypt(&Zeroizing::new(
        serde_json::to_string(settings).map_err(bad)?,
    ))?;
    sqlx::query("UPDATE installation SET storage=$1,bucket=$2 WHERE id=$3 AND ready RETURNING id")
        .bind(encrypted)
        .bind(&settings.bucket)
        .bind(snap.installation)
        .fetch_one(tx.conn())
        .await
        .map_err(bad)?;
    tx.commit().await.map_err(bad)
}
