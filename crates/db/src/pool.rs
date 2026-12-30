use sha2::{Digest, Sha256};
use sqlx::{
    ConnectOptions, Executor, PgConnection, PgPool,
    postgres::{PgConnectOptions, PgPoolOptions, PgSslMode},
};
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Notify;
use verk_domain::{DomainError, DomainResult, new_id};
const MIGRATIONS: &[&str] = &[
    include_str!("../postgres/0001_initial.sql"),
    include_str!("../postgres/0002_notifications.sql"),
    include_str!("../postgres/0003_github_desktop.sql"),
    include_str!("../postgres/0004_scm_providers.sql"),
    include_str!("../postgres/0005_entitlement_history.sql"),
    include_str!("../postgres/0006_agent_handoffs.sql"),
    include_str!("../postgres/0007_agent_safety.sql"),
    include_str!("../postgres/0008_product_memory.sql"),
    include_str!("../postgres/0009_context_recovery.sql"),
    include_str!("../postgres/0010_transfers.sql"),
];

#[derive(Clone)]
pub struct Database {
    reader: PgPool,
    generation: i64,
    imports_ready: Arc<Notify>,
    jobs_ready: Arc<Notify>,
    schema: String,
    url: Arc<zeroize::Zeroizing<String>>,
    interactive: Option<Arc<std::sync::RwLock<Option<String>>>>,
}

fn unavailable(_: sqlx::Error) -> DomainError {
    DomainError::Unavailable(
        "PostgreSQL operation failed. Check connectivity and database privileges.".into(),
    )
}

pub fn connection_options(raw: &str) -> DomainResult<PgConnectOptions> {
    let invalid = || DomainError::validation("Enter a direct PostgreSQL URL.");
    let url = url::Url::parse(raw).map_err(|_| invalid())?;
    let host = url.host_str().ok_or_else(invalid)?;
    if !matches!(url.scheme(), "postgresql" | "postgres")
        || url.path().len() < 2
        || host.contains("-pooler.")
        || host.starts_with("pooled.")
        || host.ends_with(".pooler.supabase.com")
        || url.fragment().is_some()
    {
        return Err(invalid());
    }
    let local = matches!(host, "127.0.0.1" | "localhost" | "[::1]");
    for (k, v) in url.query_pairs() {
        if !matches!(
            &*k,
            "sslmode" | "channel_binding" | "connect_timeout" | "application_name"
        ) || (!local && k == "sslmode" && v == "disable")
        {
            return Err(invalid());
        }
    }
    let mut opts = PgConnectOptions::from_str(raw)
        .map_err(|_| invalid())?
        .disable_statement_logging();
    if opts
        .get_database()
        .is_none_or(|name| name.contains(['=', '/', '\n', '\r']))
    {
        return Err(invalid());
    }
    if !local {
        opts = opts.ssl_mode(PgSslMode::VerifyFull);
    }
    Ok(opts)
}

pub struct WriteTx {
    conn: sqlx::Transaction<'static, sqlx::Postgres>,

    jobs_ready: Arc<Notify>,
    wake_jobs: bool,
}

impl WriteTx {
    pub fn conn(&mut self) -> &mut PgConnection {
        &mut self.conn
    }

    /// Wake a local consumer only if the enclosing write commits.
    pub fn notify_jobs_on_commit(&mut self) {
        self.wake_jobs = true;
    }

    pub async fn commit(self) -> DomainResult<()> {
        self.conn
            .commit()
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to commit transaction: {e}")))?;
        if self.wake_jobs {
            self.jobs_ready.notify_one();
        }
        Ok(())
    }

    pub async fn rollback(self) -> DomainResult<()> {
        self.conn
            .rollback()
            .await
            .map_err(|e| DomainError::Internal(format!("Failed to rollback transaction: {e}")))
    }
}

impl Database {
    /// Pin interactive authentication to this connection handle and its descendants.
    /// Independently scoped agent grants keep their own authorization checks.
    pub fn bind_session(&mut self, digest: String) {
        self.interactive = Some(Arc::new(std::sync::RwLock::new(Some(digest))));
    }
    pub fn accepts_session(&self, digest: &str) -> bool {
        self.interactive.as_ref().is_none_or(|slot| {
            slot.read().is_ok_and(|guard| {
                guard.as_ref().is_some_and(|value| {
                    verk_domain::constant_time_eq(value.as_bytes(), digest.as_bytes())
                })
            })
        })
    }
    pub fn invalidate_session(&self) {
        if let Some(slot) = &self.interactive
            && let Ok(mut guard) = slot.write()
        {
            *guard = None;
        }
    }

    pub fn schema_name(&self) -> &str {
        &self.schema
    }
    pub fn connection_url(&self) -> &str {
        &self.url
    }
    async fn connect(raw: &str, schema: String, generation: i64) -> DomainResult<Self> {
        let opts = connection_options(raw)?;
        let setup = format!(
            "SET search_path TO {schema}, pg_catalog; SET TIME ZONE 'UTC'; SET lock_timeout='10s'; SET verk.generation='{generation}'"
        );
        let reader = PgPoolOptions::new()
            .max_connections(5)
            .min_connections(0)
            .acquire_timeout(Duration::from_secs(15))
            .idle_timeout(Duration::from_secs(300))
            .max_lifetime(Duration::from_secs(1800))
            .after_connect(move |conn, _| {
                let setup = setup.clone();
                Box::pin(async move {
                    conn.execute(setup.as_str()).await?;
                    Ok(())
                })
            })
            .connect_with(opts)
            .await
            .map_err(unavailable)?;
        let version: String = sqlx::query_scalar("SHOW server_version_num")
            .fetch_one(&reader)
            .await
            .map_err(unavailable)?;
        if version.parse::<i32>().unwrap_or(0) < 160000 {
            return Err(DomainError::validation(
                "PostgreSQL 16 or newer is required.",
            ));
        }
        Ok(Self {
            url: Arc::new(zeroize::Zeroizing::new(raw.into())),
            interactive: None,
            reader,
            generation,
            imports_ready: Arc::new(Notify::new()),
            jobs_ready: Arc::new(Notify::new()),
            schema,
        })
    }
    pub async fn open(raw: &str) -> DomainResult<Self> {
        let mut db = Self::connect(raw, "verk".into(), 0).await?;
        if db.schema_version().await? >= 10 {
            let generation: i64 = sqlx::query_scalar("SELECT generation FROM transfer_guard")
                .fetch_one(db.reader())
                .await
                .map_err(unavailable)?;
            if generation != 0 {
                db.reader.close().await;
                db = Self::connect(raw, "verk".into(), generation).await?;
            }
        }
        // Verify a persistent listener can receive a commit from another connection.
        let mut listener = sqlx::postgres::PgListener::connect_with(&db.reader)
            .await
            .map_err(unavailable)?;
        let channel = format!("probe_{}", verk_domain::random_token(12));
        listener.listen(&channel).await.map_err(unavailable)?;
        sqlx::query("SELECT pg_notify($1,'')")
            .bind(&channel)
            .execute(&db.reader)
            .await
            .map_err(unavailable)?;
        if !matches!(tokio::time::timeout(Duration::from_secs(5),listener.try_recv()).await, Ok(Ok(Some(n))) if n.channel()==channel)
        {
            return Err(DomainError::validation(
                "PostgreSQL change notifications unavailable. Use a direct connection.",
            ));
        }
        Ok(db)
    }
    pub async fn check_schema(&self) -> DomainResult<bool> {
        Ok(self.schema_version().await? > 0)
    }
    pub async fn upgrade_pending(&self) -> DomainResult<bool> {
        let version = self.schema_version().await?;
        Ok(version > 0 && version < MIGRATIONS.len())
    }
    pub async fn is_current(&self) -> DomainResult<bool> {
        sqlx::query_scalar("SELECT state='live' AND generation=$1 FROM transfer_guard")
            .bind(self.generation)
            .fetch_one(self.reader())
            .await
            .map_err(unavailable)
    }
    pub async fn schema_version(&self) -> DomainResult<usize> {
        let exists: bool = sqlx::query_scalar("SELECT to_regclass('_verk_migrations') IS NOT NULL")
            .fetch_one(&self.reader)
            .await
            .map_err(unavailable)?;
        if !exists {
            if self.schema == "verk" {
                let occupied:bool=sqlx::query_scalar("SELECT EXISTS(SELECT FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_%') OR to_regnamespace('verk') IS NOT NULL").fetch_one(&self.reader).await.map_err(unavailable)?;
                if occupied {
                    return Err(DomainError::validation(
                        "Choose an empty PostgreSQL database or a Verk installation.",
                    ));
                }
            }
            return Ok(0);
        }
        let migrations: Vec<(i32, String)> =
            sqlx::query_as("SELECT version, checksum FROM _verk_migrations ORDER BY version")
                .fetch_all(&self.reader)
                .await
                .map_err(unavailable)?;
        if migrations.is_empty()
            || migrations.len() > MIGRATIONS.len()
            || migrations
                .iter()
                .enumerate()
                .any(|(idx, (version, checksum))| {
                    *version != idx as i32 + 1
                        || *checksum != format!("{:x}", Sha256::digest(MIGRATIONS[idx]))
                })
        {
            return Err(DomainError::validation(
                "Incompatible Verk version or migration checksum. Upgrade Verk before opening this database.",
            ));
        }
        Ok(migrations.len())
    }
    /// Only remove application tables declared by the bundled migrations.
    /// Refuse schema drift, inheritance and external dependencies. Never CASCADE.
    pub async fn clear_workspace_rows(
        &self,
        tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    ) -> DomainResult<()> {
        let mut expected: Vec<_> = MIGRATIONS
            .iter()
            .flat_map(|sql| sql.lines())
            .filter_map(|line| line.trim().strip_prefix("CREATE TABLE "))
            .filter_map(|v| v.split_whitespace().next())
            .map(|v| v.trim_matches('"'))
            .collect();
        expected.push("_verk_migrations");
        expected.sort_unstable();
        let actual:Vec<String>=sqlx::query_scalar("SELECT tablename::text FROM pg_tables WHERE schemaname=current_schema() ORDER BY tablename::text COLLATE \"C\"")
            .fetch_all(&mut **tx).await.map_err(unavailable)?;
        if actual != expected
            || self.schema
                != sqlx::query_scalar::<_, String>("SELECT current_schema()::text")
                    .fetch_one(&mut **tx)
                    .await
                    .map_err(unavailable)?
        {
            return Err(DomainError::validation(
                "This database has unexpected tables. No workspace data was cleared.",
            ));
        }
        let targets = expected
            .into_iter()
            .filter(|v| {
                !matches!(
                    *v,
                    "_verk_migrations" | "objects" | "installation" | "transfer_guard"
                )
            })
            .map(|v| format!("ONLY \"{v}\""))
            .collect::<Vec<_>>()
            .join(",");
        sqlx::query(&format!("TRUNCATE {targets} RESTART IDENTITY RESTRICT"))
            .execute(&mut **tx)
            .await
            .map_err(unavailable)?;
        Ok(())
    }

    pub async fn initialize_schema(&self) -> DomainResult<()> {
        self.apply_schema(false).await
    }
    pub async fn upgrade_after_backup(&self) -> DomainResult<()> {
        self.apply_schema(true).await
    }
    async fn apply_schema(&self, backed_up: bool) -> DomainResult<()> {
        let tx = self.prepare_schema(backed_up, false).await?;
        tx.commit().await
    }
    /// Keep schema creation and the complete import in a single transaction.
    pub async fn prepare_import(&self) -> DomainResult<WriteTx> {
        if self.check_schema().await? {
            return Err(DomainError::validation("Choose an empty database."));
        }
        self.prepare_schema(false, true).await
    }
    async fn prepare_schema(&self, backed_up: bool, require_empty: bool) -> DomainResult<WriteTx> {
        let mut tx = self.reader.begin().await.map_err(unavailable)?;
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(&self.schema)
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        let version = self.schema_version().await?;
        if require_empty && version != 0 {
            return Err(DomainError::validation("Choose an empty database."));
        }
        if version > 0 && version < MIGRATIONS.len() && !backed_up {
            return Err(DomainError::validation(
                "Create a verified backup before upgrading.",
            ));
        }
        if version == 0 {
            sqlx::query(&format!("CREATE SCHEMA {}", self.schema))
                .execute(&mut *tx)
                .await
                .map_err(unavailable)?;
            sqlx::query(
                "CREATE TABLE _verk_migrations(version integer PRIMARY KEY,checksum text NOT NULL)",
            )
            .execute(&mut *tx)
            .await
            .map_err(unavailable)?;
        }
        for (index, migration) in MIGRATIONS.iter().enumerate().skip(version) {
            tx.execute(*migration).await.map_err(unavailable)?;
            sqlx::query("INSERT INTO _verk_migrations VALUES($1,$2)")
                .bind(index as i32 + 1)
                .bind(format!("{:x}", Sha256::digest(migration)))
                .execute(&mut *tx)
                .await
                .map_err(unavailable)?;
        }
        Ok(WriteTx {
            conn: tx,
            jobs_ready: self.jobs_ready.clone(),
            wake_jobs: false,
        })
    }
    /// Every test owns a schema in an explicitly disposable local test database.
    pub async fn isolated_test() -> DomainResult<Self> {
        static SCHEMAS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
        let _permit = SCHEMAS.acquire().await.expect("test semaphore stays open");
        let db = Self::empty_test().await?;
        db.initialize_schema().await?;
        Ok(db)
    }

    /// A blank, randomly named destination for restore tests only.
    pub async fn empty_test() -> DomainResult<Self> {
        let raw = std::env::var("VERK_TEST_DATABASE_URL").map_err(|_| {
            DomainError::validation(
                "Set VERK_TEST_DATABASE_URL for a disposable local verk_test database.",
            )
        })?;
        let url =
            url::Url::parse(&raw).map_err(|_| DomainError::validation("Invalid test database."))?;
        if url.path() != "/verk_test" || !matches!(url.host_str(), Some("127.0.0.1" | "localhost"))
        {
            return Err(DomainError::validation("Tests require localhost/verk_test"));
        }
        let schema = format!("test_{}", new_id().replace('-', "")).to_ascii_lowercase();
        Self::connect(&raw, schema, 0).await
    }
    pub fn notify_import(&self) {
        self.imports_ready.notify_one();
    }
    pub async fn wait_for_import(&self) {
        self.imports_ready.notified().await;
    }
    /// The durable queue remains authoritative on restart and across processes.
    pub async fn wait_for_jobs(&self) {
        self.jobs_ready.notified().await;
    }

    pub fn reader(&self) -> &PgPool {
        &self.reader
    }

    pub fn writer(&self) -> &PgPool {
        &self.reader
    }

    pub async fn with_write_tx<F, T>(&self, f: F) -> DomainResult<T>
    where
        F: for<'c> FnOnce(
            &'c mut PgConnection,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = DomainResult<T>> + Send + 'c>,
        >,
    {
        let mut tx = self.begin_write().await?;
        match f(tx.conn()).await {
            Ok(val) => {
                tx.commit().await?;
                Ok(val)
            }
            Err(err) => {
                let _ = tx.rollback().await;
                Err(err)
            }
        }
    }

    pub async fn begin_write(&self) -> DomainResult<WriteTx> {
        let conn = self.reader.begin().await.map_err(unavailable)?;
        Ok(WriteTx {
            conn,
            jobs_ready: self.jobs_ready.clone(),
            wake_jobs: false,
        })
    }
    pub async fn verify_integrity(&self) -> DomainResult<IntegrityReport> {
        let ok = self.check_schema().await?;
        let table_count =
            sqlx::query_scalar("SELECT count(*) FROM pg_tables WHERE schemaname=current_schema()")
                .fetch_one(&self.reader)
                .await
                .map_err(unavailable)?;
        let unvalidated:i64=sqlx::query_scalar(
            "SELECT count(*) FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f' AND NOT convalidated"
        ).fetch_one(&self.reader).await.map_err(unavailable)?;
        let ok = ok && unvalidated == 0;
        Ok(IntegrityReport {
            ok,
            integrity_check: if ok {
                "ok"
            } else {
                "missing schema or unvalidated constraints"
            }
            .into(),
            foreign_key_violations: unvalidated as usize,
            table_count,
        })
    }
}
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IntegrityReport {
    pub ok: bool,
    pub integrity_check: String,
    pub foreign_key_violations: usize,
    pub table_count: i64,
}
