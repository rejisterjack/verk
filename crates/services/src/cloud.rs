use crate::{
    AppConfig, AppServices, FileStorage, SecretStore, auth, google::Identity, storage::Bucket,
};
use serde::{Deserialize, Serialize};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, new_id, now_ms};

mod profile;
pub use profile::{ProfileChange, manage_profile, remember, restore};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connect {
    pub database_url: String,
    pub storage_url: String,
    pub storage: Option<Bucket>,
    pub recovery_key: Option<String>,
    #[serde(default)]
    pub remember: bool,
}

#[derive(Serialize, Deserialize)]
struct Device {
    url: String,
    id: String,
    sub: String,
    key: String,
    session: String,
}
fn vault() -> DomainResult<keyring::Entry> {
    keyring::Entry::new("dev.verk.desktop", "active-postgres-profile").map_err(|_| locked())
}
fn locked() -> DomainError {
    DomainError::Unavailable("Unlock your OS credential manager or sign in again.".into())
}
fn invalid<T>(_: T) -> DomainError {
    DomainError::Unavailable(
        "Cannot load the Verk installation. Verify database access and compatibility.".into(),
    )
}
fn owner_error() -> DomainError {
    DomainError::forbidden("This installation belongs to a different Google account.")
}
fn read() -> DomainResult<Device> {
    serde_json::from_str(&vault()?.get_password().map_err(|_| locked())?).map_err(|_| locked())
}
pub fn forget() -> DomainResult<()> {
    match vault()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(locked()),
    }
}
pub fn saved() -> bool {
    read().is_ok()
}
pub fn export_key() -> DomainResult<String> {
    Ok(read()?.key)
}
pub async fn recovery_key(app: &AppServices) -> DomainResult<String> {
    let profile = read()?;
    let principal = auth::authenticate_session(&app.db, &profile.session).await?;
    let encrypted:String=sqlx::query_scalar(r#"SELECT storage FROM installation i JOIN "Account" a ON a."providerAccountId"=i.owner_sub AND a.provider='google' WHERE i.id=$1 AND i.owner_sub=$2 AND a."userId"=$3 AND i.ready"#)
        .bind(profile.id).bind(profile.sub).bind(principal.user_id).fetch_one(app.db.reader()).await.map_err(invalid)?;
    SecretStore::from_secret(profile.key.clone(), true)
        .decrypt(&encrypted)
        .map_err(invalid)?;
    Ok(profile.key)
}
pub async fn logout() -> DomainResult<()> {
    let device = read()?;
    forget()?;
    if let Ok(db) = Database::open(&device.url).await {
        auth::logout_session(&db, &device.session).await?;
    }
    Ok(())
}
pub async fn resume(config: AppConfig) -> DomainResult<AppServices> {
    if let (Ok(url), Ok(key)) = (
        std::env::var("VERK_DATABASE_URL"),
        std::env::var("CREDENTIAL_ENCRYPTION_KEY"),
    ) {
        let db = Database::open(&url).await?;
        return load(config, db, &key, false).await;
    }
    Ok(reopen(config).await?.0)
}
pub async fn reopen(config: AppConfig) -> DomainResult<(AppServices, String)> {
    let profile = read()?;
    let db = Database::open(&profile.url).await?;
    let principal = auth::authenticate_session(&db, &profile.session).await?;
    let owns:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT FROM installation i JOIN "Account" a ON a."providerAccountId"=i.owner_sub AND a.provider='google' WHERE i.id=$1 AND i.owner_sub=$2 AND a."userId"=$3 AND i.ready)"#)
        .bind(profile.id).bind(profile.sub).bind(principal.user_id).fetch_one(db.reader()).await.map_err(invalid)?;
    if !owns {
        return Err(owner_error());
    }
    Ok((load(config, db, &profile.key, true).await?, profile.session))
}
async fn load(
    config: AppConfig,
    db: Database,
    key: &str,
    vault: bool,
) -> DomainResult<AppServices> {
    let (id, encrypted): (String, String) =
        sqlx::query_as("SELECT id,storage FROM installation WHERE ready")
            .fetch_one(db.reader())
            .await
            .map_err(invalid)?;
    let secrets = SecretStore::from_secret(key.into(), vault);
    let details = secrets
        .decrypt(&encrypted)
        .map_err(|_| DomainError::validation("The recovery key does not match this workspace."))?;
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
/// None requests the one-time storage form. No database changes occur until storage is authorized.
pub async fn connect(
    config: AppConfig,
    who: &Identity,
    request: Connect,
) -> DomainResult<Option<(AppServices, String, bool)>> {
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
) -> DomainResult<Option<(AppServices, String, bool)>> {
    let bucket = Bucket::parse_url(&request.storage_url)?;
    let url = request.database_url.trim();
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
        .bind(candidate)
        .bind(&who.sub)
        .bind(&bucket)
        .execute(db.reader())
        .await
        .map_err(invalid)?;
        install = installation(&db).await?;
    }
    let row = install.ok_or_else(|| invalid(()))?;
    verify_owner(&row, &who.sub, &bucket)?;
    let (ref id, _, _, version, ready) = row;
    // Session lock spans Drive requests, but never holds a write transaction open.
    let mut guard = db.reader().acquire().await.map_err(invalid)?;
    guard.close_on_drop();
    let acquired: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(2381701)")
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
    let key = match request.recovery_key.filter(|key| !key.is_empty()) {
        Some(key) if ready => key.trim().to_owned(),
        _ => who.key(id, version, !ready).await?,
    };
    let user = if !ready {
        let settings = request.storage.ok_or_else(|| invalid(()))?;
        let encrypted = SecretStore::from_secret(key.clone(), false)
            .encrypt(&serde_json::to_string(&settings).map_err(invalid)?)?;
        let user = new_id();
        let mut tx = db.begin_write().await?;
        sqlx::query(r#"INSERT INTO "User"(id,name,email,"emailVerified","createdAt","updatedAt") VALUES($1,$2,$3,$4,$4,$4)"#)
            .bind(&user).bind(&who.name).bind(&who.email).bind(now_ms()).execute(tx.conn()).await.map_err(invalid)?;
        sqlx::query(r#"INSERT INTO "Account"(id,"userId",type,provider,"providerAccountId") VALUES($1,$2,'oidc','google',$3)"#)
            .bind(new_id()).bind(&user).bind(&who.sub).execute(tx.conn()).await.map_err(invalid)?;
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
    let mut app = load(config, db, &key, false).await?;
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
    let device = Device {
        url: url.into(),
        id: id.clone(),
        sub: who.sub.clone(),
        key: key.clone(),
        session: token.clone(),
    };
    let json = serde_json::to_string(&device).map_err(invalid)?;
    let stored = !cfg!(test)
        && vault()
            .and_then(|entry| entry.set_password(&json).map_err(|_| locked()))
            .is_ok()
        && read().is_ok_and(|d| d.session == token);
    app.secrets = SecretStore::from_secret(key, stored);
    Ok(Some((app, token, stored)))
}
#[cfg(test)]
mod tests {
    use super::*;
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
        let (first, _, _) = connect(config.clone(), &owner, req(Some(storage)))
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
        let (second, _, _) = connect(config.clone(), &owner, req(None))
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
        let restored = load(config, db, &"a".repeat(64), false).await.unwrap();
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
