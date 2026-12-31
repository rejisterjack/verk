use crate::{
    AppConfig, AppServices, FileStorage, SecretStore, auth, google::Identity, storage::Bucket,
};
use serde::Deserialize;
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, new_id, now_ms};

mod lifecycle;
mod profile;
pub use lifecycle::{Lifecycle, change_workspace, is_workspace_owner};
pub use profile::{
    ProfileChange, Saved, forget, manage_profile, open_connection, remember, restore,
    saved_workspaces,
};

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Mode {
    #[default]
    Auto,
    Create,
    Existing,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Connect {
    pub database_url: String,
    pub storage_url: String,
    pub storage: Option<Bucket>,
    pub recovery_key: Option<String>,
    #[serde(default)]
    pub remember: bool,
    #[serde(default)]
    pub restore_drive_key: bool,
    #[serde(default)]
    pub mode: Mode,
    pub label: Option<String>,
}

pub struct Connected {
    pub app: AppServices,
    pub token: String,
    pub remembered: Option<bool>,
}
fn invalid<T>(_: T) -> DomainError {
    DomainError::Unavailable(
        "Cannot load the Verk installation. Verify database access and compatibility.".into(),
    )
}
fn owner_error() -> DomainError {
    DomainError::forbidden("This installation belongs to a different Google account.")
}
/// Only explicit CLI maintenance commands may supply operator credentials.
pub(crate) async fn operator(config: AppConfig) -> DomainResult<AppServices> {
    let missing = |_| {
        DomainError::Unavailable("Supply operator credentials for this maintenance command or use the signed-in desktop.".into())
    };
    let url = zeroize::Zeroizing::new(std::env::var("VERK_DATABASE_URL").map_err(missing)?);
    let key = zeroize::Zeroizing::new(std::env::var("CREDENTIAL_ENCRYPTION_KEY").map_err(missing)?);
    load(config, Database::open(&url).await?, &key).await
}

pub async fn recovery_key(
    app: &AppServices,
    who: &Identity,
) -> DomainResult<zeroize::Zeroizing<String>> {
    if !who.valid() {
        return Err(owner_error());
    }
    let (id, version, encrypted): (String, i32, String) = sqlx::query_as(
        "SELECT id,key_version,storage FROM installation WHERE ready AND owner_sub=$1",
    )
    .bind(&who.sub)
    .fetch_optional(app.db.reader())
    .await
    .map_err(invalid)?
    .ok_or_else(owner_error)?;
    let key = zeroize::Zeroizing::new(who.key(&id, version, false).await?);
    let store = SecretStore::from_secret(key.to_string());
    store.decrypt(&encrypted).map_err(invalid)?;
    if store.local_namespace() != app.secrets.local_namespace() {
        return Err(invalid(()));
    }
    Ok(key)
}

async fn load(config: AppConfig, db: Database, key: &str) -> DomainResult<AppServices> {
    let (id, encrypted): (String, String) =
        sqlx::query_as("SELECT id,storage FROM installation WHERE ready")
            .fetch_one(db.reader())
            .await
            .map_err(invalid)?;
    let secrets = SecretStore::from_secret(key.into());
    let details =
        zeroize::Zeroizing::new(secrets.decrypt(&encrypted).map_err(|_| {
            DomainError::validation("The recovery key does not match this workspace.")
        })?);
    let bucket: Bucket = serde_json::from_str(&details).map_err(invalid)?;
    let storage = FileStorage::new(db.clone(), bucket.client()?, &id, secrets.clone());
    let app = AppServices {
        db,
        storage,
        secrets,
        config: config.into(),
    };
    if app.db.upgrade_pending().await? {
        crate::backup::create_backup(&app, None, "pre-migration").await?;
        app.db.upgrade_after_backup().await?;
    }
    if !app.db.is_current().await? {
        return Err(DomainError::validation(
            "This database has moved or is awaiting activation. Reconnect using the new workspace settings.",
        ));
    }
    Ok(app)
}
type Install = (String, String, String, i32, bool);
async fn installation(db: &Database) -> DomainResult<Option<Install>> {
    sqlx::query_as("SELECT id,owner_sub,bucket,key_version,ready FROM installation")
        .fetch_optional(db.reader())
        .await
        .map_err(invalid)
}
fn verify_owner(row: &Install, sub: &str, bucket: &str) -> DomainResult<()> {
    if row.1 != sub {
        return Err(owner_error());
    }
    if row.2 != bucket {
        return Err(DomainError::validation(
            "Storage URL does not match this workspace.",
        ));
    }
    Ok(())
}
async fn insert_owner(conn: &mut sqlx::PgConnection, who: &Identity) -> DomainResult<String> {
    let user = new_id();

    sqlx::query(r#"INSERT INTO "User"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$2,$3,$4,$4,$4)"#)
            .bind(&user).bind(&who.name).bind(&who.email).bind(now_ms()).execute(&mut *conn).await.map_err(invalid)?;
    sqlx::query(r#"INSERT INTO "Account"(id,"userId",type,provider,"providerAccountId") VALUES($1,$2,'oidc','google',$3)"#)
            .bind(new_id()).bind(&user).bind(&who.sub).execute(&mut *conn).await.map_err(invalid)?;

    Ok(user)
}
/// None requests the one-time storage form. No database changes occur until storage is authorized.
pub async fn connect(
    config: AppConfig,
    who: &Identity,
    request: Connect,
) -> DomainResult<Option<Connected>> {
    if !who.valid() {
        return Err(DomainError::unauthorized("Google sign-in expired."));
    }
    Bucket::parse_url(&request.storage_url)?;
    let db = Database::open(request.database_url.trim()).await?;
    connect_db(config, who, request, db, None).await
}

async fn connect_db(
    config: AppConfig,
    who: &Identity,
    request: Connect,
    db: Database,
    expected: Option<(&str, i32)>,
) -> DomainResult<Option<Connected>> {
    let _database_url = zeroize::Zeroizing::new(request.database_url);
    let bucket = Bucket::parse_url(&request.storage_url)?;
    let recovery = request.recovery_key.map(zeroize::Zeroizing::new);
    let recovery = recovery
        .as_ref()
        .map(|key| key.trim())
        .filter(|key| !key.is_empty());
    if request.restore_drive_key
        && (!request.remember
            || !recovery.is_some_and(|k| k.len() == 64 && k.bytes().all(|c| c.is_ascii_hexdigit())))
    {
        return Err(DomainError::validation(
            "Confirm saving the connection and supply an exported Verk recovery key.",
        ));
    }
    let mut install = if db.check_schema().await? {
        installation(&db).await?
    } else {
        None
    };
    if let Some((id, version)) = expected
        && !install
            .as_ref()
            .is_some_and(|row| row.4 && row.0 == id && row.3 == version)
    {
        return Err(invalid(()));
    }
    if let Some(row) = &install {
        verify_owner(row, &who.sub, &bucket)?
    }
    let fresh = !install.as_ref().is_some_and(|row| row.4);
    if let Some(label) = &request.label
        && !profile::valid_label(label)
    {
        return Err(DomainError::validation(
            "Choose a workspace name of 1–60 characters.",
        ));
    }
    if request.mode == Mode::Create && !fresh {
        return Err(DomainError::validation(
            "This database already has a workspace. Choose an empty database or connect to the existing workspace.",
        ));
    }
    if fresh && (recovery.is_some() || request.mode == Mode::Existing) {
        return Err(DomainError::validation(
            "No existing workspace found. Check the database URL before recovering.",
        ));
    }
    if fresh {
        let Some(settings) = request.storage.as_ref() else {
            return Ok(None);
        };
        if settings.bucket != bucket {
            return Err(DomainError::validation(
                "Bucket name does not match the storage URL.",
            ));
        }
        let candidate = install
            .as_ref()
            .map(|row| row.0.clone())
            .unwrap_or_else(new_id);
        settings.matches_url(&request.storage_url)?;
        settings.validate(&candidate).await?;
        db.initialize_schema().await?;
        sqlx::query(
            "INSERT INTO installation(id,owner_sub,bucket) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
        )
        .bind(&candidate)
        .bind(&who.sub)
        .bind(&bucket)
        .execute(db.reader())
        .await
        .map_err(invalid)?;
        install = installation(&db).await?;
        if request.mode == Mode::Create
            && install
                .as_ref()
                .is_none_or(|row| row.0 != candidate || row.4)
        {
            return Err(DomainError::conflict(
                "Another setup is in progress. Check your database.",
                None,
            ));
        }
    }
    let row = install.ok_or_else(|| invalid(()))?;
    verify_owner(&row, &who.sub, &bucket)?;
    let (ref id, _, _, version, ready) = row;
    // Session lock spans Drive requests, but never holds a write transaction open.
    let mut guard = db.reader().acquire().await.map_err(invalid)?;
    guard.close_on_drop();
    let acquired: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(CASE WHEN current_schema()='verk' THEN 2381701 ELSE hashtextextended(current_schema(),2381701) END)")
        .fetch_one(&mut *guard)
        .await
        .map_err(invalid)?;
    if !acquired {
        return Err(DomainError::Unavailable(
            "Setup is in progress on another device. Retry shortly.".into(),
        ));
    }
    if installation(&db).await?.as_ref() != Some(&row) {
        return Err(invalid(()));
    }
    let key = zeroize::Zeroizing::new(match recovery {
        Some(key) => key.to_owned(),
        _ => who.key(id, version, !ready).await?,
    });
    if ready {
        if db.schema_version().await? >= 10 {
            lifecycle::resume(&mut guard, who, id, &key, &bucket).await?;
        }
        crate::backup::transfer::recover(&db, &key, id, &who.sub).await?;
    }
    let user = if !ready {
        let settings = request.storage.ok_or_else(|| invalid(()))?;
        let encrypted = SecretStore::from_secret(key.to_string())
            .encrypt(&serde_json::to_string(&settings).map_err(invalid)?)?;
        let mut tx = db.begin_write().await?;
        let user = insert_owner(tx.conn(), who).await?;
        sqlx::query(
            "UPDATE installation SET storage=$1,ready=true WHERE id=$2 AND NOT ready RETURNING id",
        )
        .bind(encrypted)
        .bind(id)
        .fetch_one(tx.conn())
        .await
        .map_err(invalid)?;
        tx.commit().await?;
        user
    } else {
        sqlx::query_scalar(
            r#"SELECT "userId" FROM "Account" WHERE provider='google' AND "providerAccountId"=$1"#,
        )
        .bind(&who.sub)
        .fetch_one(db.reader())
        .await
        .map_err(invalid)?
    };
    let mut app = load(config, db, &key).await?;
    let encrypted: String = sqlx::query_scalar("SELECT storage FROM installation WHERE ready")
        .fetch_one(app.db.reader())
        .await
        .map_err(invalid)?;
    let bucket: Bucket =
        serde_json::from_str(&app.secrets.decrypt(&encrypted)?).map_err(invalid)?;
    bucket.matches_url(&request.storage_url)?;
    if !who.valid() {
        return Err(DomainError::unauthorized("Google sign-in expired."));
    }
    let token = auth::create_session_for_user(&app.db, &user)
        .await?
        .session_token;
    app.db.bind_session(verk_domain::sha256_hex(&token));
    // Serialize Drive repairs under the setup lock. A failed save must leave
    // the authenticated workspace usable and surface a warning on this device.
    let remembered = if request.remember {
        let repair = request.restore_drive_key.then_some(key.as_str());
        Some(
            profile::save(&app.db, who, repair, request.label.as_deref())
                .await
                .is_ok(),
        )
    } else {
        None
    };
    Ok(Some(Connected {
        app,
        token,
        remembered,
    }))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn manual_setup_rejects_device_login_secrets() {
        assert!(
            serde_json::from_str::<Connect>(
                r#"{"databaseUrl":"url","storageUrl":"s3://files","session":"stale"}"#
            )
            .is_err()
        );
    }
    #[test]
    fn owner_and_bucket_must_both_match() {
        let install = ("id".into(), "sub".into(), "files".into(), 1, true);
        assert!(verify_owner(&install, "sub", "files").is_ok());
        assert!(verify_owner(&install, "different", "files").is_err());
        assert!(verify_owner(&install, "sub", "other").is_err());
    }

    #[tokio::test]
    #[ignore = "requires disposable PostgreSQL, S3 and pg_dump/pg_restore. See docs/cloud.md"]
    async fn two_devices_and_portable_restore() {
        let url = std::env::var("VERK_TEST_CLOUD_URL").unwrap();
        assert_eq!(
            url,
            "postgresql://verk_test:verk_test@127.0.0.1:25437/verk_roundtrip?sslmode=disable"
        );
        let storage = Bucket {
            bucket: "verk-test".into(),
            region: "us-east-1".into(),
            endpoint: "http://127.0.0.1:25439".into(),
            access_key: "verk_test".into(),
            secret_key: "verk_test_only".into(),
            path_style: true,
        };
        let req = |storage| Connect {
            database_url: url.clone(),
            storage_url: "s3://verk-test".into(),
            storage,
            recovery_key: None,
            remember: false,
            restore_drive_key: false,
            mode: Default::default(),
            label: None,
        };
        let owner = Identity::fixture();
        let dir = tempfile::tempdir().unwrap();
        let mut config = AppConfig::from_env();
        config.backups_dir = dir.path().join("pre-upgrade");
        assert!(
            connect(config.clone(), &owner, req(None))
                .await
                .unwrap()
                .is_none()
        );
        let Connected { app: first, .. } = connect(config.clone(), &owner, req(Some(storage)))
            .await
            .unwrap()
            .unwrap();
        let mut other = Identity::fixture();
        other.sub = "someone-else".into();
        assert!(connect(config.clone(), &other, req(None)).await.is_err());
        first
            .storage
            .put("teams/sample/example.bin", b"preserved")
            .await
            .unwrap();
        // Reconstruct the previous release inside this empty fixture. A gap in
        // migration history is corruption, not a valid upgrade starting point.
        sqlx::raw_sql(
            r#"
            DROP INDEX "IssueActivity_today_recent", "Issue_today_ready", "Issue_today_done";
            DROP FUNCTION check_transfer() CASCADE;
            DROP TABLE transfer_guard;
            DROP TRIGGER preserve_unfinished_claim ON "AgentClaim";
            DROP FUNCTION preserve_unfinished_claim();
            DROP TABLE "AgentClaimHistory";
            DROP TABLE "ProductDecision", "TaskPlan", "AgentSession";
            DROP TABLE "AgentAcceptancePolicy";
            ALTER TABLE "AgentClaim" DROP COLUMN "issueRevision", DROP COLUMN "contextHash", DROP COLUMN "overrideReason";
            DROP TABLE "AgentResultReview", "AgentResult";
            ALTER TABLE "AgentClaim" DROP COLUMN "claimId", DROP COLUMN "tokenHash", DROP COLUMN "agentName";
            ALTER TABLE "Comment" DROP COLUMN "isDecision";
            DELETE FROM _verk_migrations WHERE version >= 6;
            "#,
        )
        .execute(first.db.reader())
        .await
        .unwrap();
        assert!(first.db.upgrade_pending().await.unwrap());
        assert!(first.db.initialize_schema().await.is_err());
        let mut wrong = req(None);
        wrong.recovery_key = Some("b".repeat(64));
        assert!(connect(config.clone(), &owner, wrong).await.is_err());
        assert!(first.db.upgrade_pending().await.unwrap());
        let Connected { app: second, .. } = connect(config.clone(), &owner, req(None))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(
            second
                .storage
                .get("teams/sample/example.bin")
                .await
                .unwrap(),
            b"preserved"
        );
        assert!(!second.db.upgrade_pending().await.unwrap());
        let archive = std::fs::read_dir(&config.backups_dir)
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(archive.extension().unwrap(), "verkbackup");
        let mut listener = sqlx::postgres::PgListener::connect_with(first.db.reader())
            .await
            .unwrap();
        listener.listen("verk_changes").await.unwrap();
        sqlx::query(r#"UPDATE "User" SET name='Updated'"#)
            .execute(second.db.reader())
            .await
            .unwrap();
        let change = tokio::time::timeout(std::time::Duration::from_secs(3), listener.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(change.payload(), "");
        let file = dir.path().join("test.verkbackup");
        crate::backup::create_backup(&second, Some(file.clone()), "test")
            .await
            .unwrap();
        let target = std::env::var("VERK_RESTORE_DATABASE_URL").unwrap();
        assert_eq!(target, url.replace("verk_roundtrip", "verk_roundtrip_copy"));
        assert_eq!(
            std::env::var("CREDENTIAL_ENCRYPTION_KEY").unwrap(),
            "a".repeat(64)
        );
        let dest: Bucket =
            serde_json::from_str(&std::env::var("VERK_RESTORE_STORAGE").unwrap()).unwrap();
        assert_eq!(dest.endpoint, "http://127.0.0.1:25439");
        assert_eq!(dest.bucket, "verk-restore");
        crate::backup::restore(&file).await.unwrap();
        let db = Database::open(&target).await.unwrap();
        let restored = load(config, db, &"a".repeat(64)).await.unwrap();
        assert_eq!(
            restored
                .storage
                .get("teams/sample/example.bin")
                .await
                .unwrap(),
            b"preserved"
        );
        assert_eq!(
            sqlx::query_scalar::<_, i64>(r#"SELECT count(*) FROM "Session""#)
                .fetch_one(restored.db.reader())
                .await
                .unwrap(),
            0
        );
        assert!(crate::backup::restore(&file).await.is_err());
    }
}
