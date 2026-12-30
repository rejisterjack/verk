//! Portable v2 archives. Only data crosses the trust boundary. Schema, column
//! lists, constraints and trigger definitions come from the installed migrations.
use super::*;
use futures::TryStreamExt;
use sqlx::{Executor, PgConnection};
use verk_db::{Database, WriteTx};

type Archive = ZipArchive<std::fs::File>;
type Columns = Vec<(String, String)>;
type Sequences = Vec<(String, Option<i64>)>;
#[derive(Serialize, Deserialize)]
struct Table {
    name: String,
    columns: String,
    parts: usize,
    rows: u64,
    hash: String,
}
#[derive(Serialize, Deserialize)]
pub(super) struct Snapshot {
    version: u8,
    schema: usize,
    pub(super) installation: String,
    pub(super) created: i64,
    tables: Vec<Table>,
    sequences: Sequences,
    pub(super) objects: Vec<(String, String)>,
}

impl Snapshot {
    pub(super) fn row_count(&self) -> u64 {
        self.tables.iter().map(|t| t.rows).sum()
    }
}

async fn inventory(conn: &mut PgConnection) -> DomainResult<Columns> {
    sqlx::query_as(r#"SELECT quote_ident(table_name),string_agg(quote_ident(column_name),',' ORDER BY column_name COLLATE "C")
      FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name NOT IN ('_verk_migrations','transfer_guard','Session','TrackedSession')
      AND is_generated='NEVER' GROUP BY table_name ORDER BY table_name COLLATE "C""#)
    .fetch_all(conn).await.map_err(bad)
}
async fn sequences(conn: &mut PgConnection) -> DomainResult<Sequences> {
    sqlx::query_as(
        r#"SELECT quote_ident(sequencename),last_value FROM pg_sequences
        WHERE schemaname=current_schema() ORDER BY sequencename COLLATE "C""#,
    )
    .fetch_all(conn)
    .await
    .map_err(bad)
}
async fn nonempty(conn: &mut PgConnection, columns: &Columns) -> DomainResult<Vec<bool>> {
    let query = columns
        .iter()
        .enumerate()
        .map(|(i, (name, _))| {
            let filter = if name == "objects" {
                " WHERE state='ready'"
            } else {
                ""
            };
            format!("SELECT {i} AS idx, EXISTS(SELECT FROM {name}{filter}) AS present")
        })
        .collect::<Vec<_>>()
        .join(" UNION ALL ");
    sqlx::query_scalar(&format!("SELECT present FROM ({query}) t ORDER BY idx"))
        .fetch_all(conn)
        .await
        .map_err(bad)
}
async fn stream(
    conn: &mut PgConnection,
    name: &str,
    columns: &str,
    mut write: impl FnMut(&[u8]) -> DomainResult<()>,
) -> DomainResult<(String, u64)> {
    let filter = if name == "objects" {
        " WHERE state='ready'"
    } else {
        ""
    };
    let stmt = format!(
        r#"COPY (SELECT {columns} FROM {name}{filter} ORDER BY ROW({columns})::text COLLATE "C") TO STDOUT"#
    );
    let mut stream = conn.copy_out_raw(&stmt).await.map_err(bad)?;
    let mut hash = Sha256::new();
    let mut rows = 0;
    while let Some(bytes) = stream.try_next().await.map_err(bad)? {
        // Text COPY escapes embedded line feeds.
        rows += bytes.iter().filter(|b| **b == b'\n').count() as u64;
        hash.update(&bytes);
        write(&bytes)?;
    }
    Ok((format!("{:x}", hash.finalize()), rows))
}

pub(super) async fn create(
    app: &AppServices,
    dest: PathBuf,
    progress: impl Fn(usize, usize) -> DomainResult<()>,
) -> DomainResult<serde_json::Value> {
    let parent = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    std::fs::create_dir_all(parent).map_err(bad)?;
    let archive = tempfile::NamedTempFile::new_in(parent).map_err(bad)?;
    let mut zip = ZipWriter::new(archive.reopen().map_err(bad)?);
    let cipher = app.secrets.archive_cipher();
    let schema = app.db.schema_version().await?;
    let mut conn = app.db.reader().acquire().await.map_err(bad)?;
    conn.close_on_drop();
    conn.execute("SELECT pg_advisory_lock_shared(2381702)")
        .await
        .map_err(bad)?;
    conn.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL DateStyle='ISO, YMD'")
        .await
        .map_err(bad)?;
    if schema >= 10 {
        let current:bool=sqlx::query_scalar("SELECT state='live' AND generation=current_setting('verk.generation')::bigint FROM transfer_guard").fetch_one(&mut *conn).await.map_err(bad)?;
        if !current {
            return Err(bad(()));
        }
    }
    let installation = sqlx::query_scalar("SELECT id FROM installation WHERE ready")
        .fetch_one(&mut *conn)
        .await
        .map_err(bad)?;
    let objects: Vec<(String, String)> = sqlx::query_as(
        "SELECT key,digest FROM objects WHERE state='ready' ORDER BY key COLLATE \"C\"",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(bad)?;
    let cols = inventory(&mut conn).await?;
    let present = nonempty(&mut conn, &cols).await?;
    let mut tables = Vec::new();
    let mut buf = Vec::with_capacity(CHUNK);
    let total = cols.len() + objects.len();
    for (i, ((name, columns), present)) in cols.into_iter().zip(present).enumerate() {
        progress(i, total)?;
        let mut parts = 0;
        let (hash, rows) = if present {
            let result = stream(&mut conn, &name, &columns, |mut bytes| {
                while !bytes.is_empty() {
                    let n = bytes.len().min(CHUNK - buf.len());
                    buf.extend_from_slice(&bytes[..n]);
                    bytes = &bytes[n..];
                    if buf.len() == CHUNK {
                        seal(&mut zip, &cipher, &format!("tables/{i}/{parts}"), &buf)?;
                        parts += 1;
                        buf.clear();
                        progress(i, total)?;
                    }
                }
                Ok(())
            })
            .await?;
            if !buf.is_empty() {
                seal(&mut zip, &cipher, &format!("tables/{i}/{parts}"), &buf)?;
                parts += 1;
                buf.clear();
            }
            result
        } else {
            (String::new(), 0)
        };
        tables.push(Table {
            name,
            columns,
            parts,
            hash,
            rows,
        });
    }
    let sequences = sequences(&mut conn).await?;
    conn.execute("COMMIT").await.map_err(bad)?;
    for (i, (key, digest)) in objects.iter().enumerate() {
        progress(tables.len() + i, total)?;
        let bytes = app
            .storage
            .api
            .get(&app.storage.path(key)?)
            .await
            .map_err(bad)?
            .bytes()
            .await
            .map_err(bad)?;
        if format!("{:x}", Sha256::digest(&bytes)) != *digest {
            return Err(bad(()));
        }
        seal(&mut zip, &cipher, &format!("objects/{i}"), &bytes)?;
    }
    progress(total, total)?;
    let snapshot = Snapshot {
        version: 2,
        schema,
        installation,
        created: now_ms(),
        tables,
        sequences,
        objects,
    };
    seal(
        &mut zip,
        &cipher,
        "snapshot",
        &serde_json::to_vec(&snapshot).map_err(bad)?,
    )?;
    zip.finish().map_err(bad)?.sync_all().map_err(bad)?;
    let mut check = ZipArchive::new(archive.reopen().map_err(bad)?).map_err(bad)?;
    verify(&mut check, &cipher)?;
    drop(check);
    archive.persist_noclobber(&dest).map_err(bad)?;
    Ok(
        serde_json::json!({"path":dest,"objects":snapshot.objects.len(),"createdAt":snapshot.created}),
    )
}

pub(super) fn verify(zip: &mut Archive, cipher: &Aes256Gcm) -> DomainResult<Snapshot> {
    let snapshot: Snapshot =
        serde_json::from_slice(&unseal(zip, cipher, "snapshot")?).map_err(bad)?;
    if snapshot.version != 2 || !matches!(snapshot.schema, 9 | 10) {
        return Err(bad(()));
    }
    let mut entries = 1 + snapshot.objects.len();
    for (i, table) in snapshot.tables.iter().enumerate() {
        if table.parts == 0 && table.rows == 0 {
            continue;
        }
        let mut hash = Sha256::new();
        for n in 0..table.parts {
            hash.update(unseal(zip, cipher, &format!("tables/{i}/{n}"))?);
            entries += 1;
        }
        if table.rows == 0 || format!("{:x}", hash.finalize()) != table.hash {
            return Err(bad(()));
        }
    }
    if entries != zip.len() {
        return Err(bad(()));
    }
    for (i, (key, digest)) in snapshot.objects.iter().enumerate() {
        verk_domain::validate_storage_key(key)?;
        if format!(
            "{:x}",
            Sha256::digest(unseal(zip, cipher, &format!("objects/{i}"))?)
        ) != *digest
        {
            return Err(bad(()));
        }
    }
    Ok(snapshot)
}

pub(super) async fn import(
    db: &Database,
    zip: &mut Archive,
    cipher: &Aes256Gcm,
    snap: &Snapshot,
    progress: impl Fn(usize, usize) -> DomainResult<()>,
) -> DomainResult<WriteTx> {
    let mut tx = db.prepare_import().await?;
    let conn = tx.conn();
    conn.execute("SET LOCAL DateStyle='ISO, YMD'")
        .await
        .map_err(bad)?;
    let cols = inventory(conn).await?;
    let seq = sequences(conn).await?;
    if !cols
        .iter()
        .map(|(n, c)| (n, c))
        .eq(snap.tables.iter().map(|t| (&t.name, &t.columns)))
        || !seq
            .iter()
            .map(|s| &s.0)
            .eq(snap.sequences.iter().map(|s| &s.0))
    {
        return Err(bad(()));
    }

    // Revalidate all foreign keys after loading cyclic references. All DDL
    // runs before the new schema is visible. No superuser privileges required.
    let (remove,restore):(String,String)=sqlx::query_as(
        "SELECT string_agg(format('ALTER TABLE %s DROP CONSTRAINT %I;',conrelid::regclass,conname),''),
        string_agg(format('ALTER TABLE %s ADD CONSTRAINT %I %s;',conrelid::regclass,conname,pg_get_constraintdef(oid)),'')
        FROM pg_constraint WHERE connamespace=current_schema()::regnamespace AND contype='f'").fetch_one(&mut *conn).await.map_err(bad)?;
    conn.execute(remove.as_str()).await.map_err(bad)?;
    let mut enable = String::new();
    let mut disable = String::new();
    for t in snap.tables.iter().filter(|t| t.rows > 0) {
        disable += &format!("ALTER TABLE {} DISABLE TRIGGER USER;", t.name);
        enable += &format!("ALTER TABLE {} ENABLE TRIGGER USER;", t.name);
    }
    conn.execute(disable.as_str()).await.map_err(bad)?;
    let total = 2 * cols.len();
    for (i, (name, columns)) in cols.iter().enumerate() {
        progress(i, total)?;
        let t = &snap.tables[i];
        if t.rows == 0 {
            continue;
        }
        let mut copy = conn
            .copy_in_raw(&format!("COPY {name} ({columns}) FROM STDIN"))
            .await
            .map_err(bad)?;
        for n in 0..t.parts {
            copy.send(unseal(zip, cipher, &format!("tables/{i}/{n}"))?)
                .await
                .map_err(bad)?;
        }
        if copy.finish().await.map_err(bad)? != t.rows {
            return Err(bad(()));
        }
    }
    conn.execute((enable + &restore).as_str())
        .await
        .map_err(bad)?;
    for ((name, _), (_, value)) in seq.iter().zip(&snap.sequences) {
        if let Some(value) = value {
            sqlx::query("SELECT setval($1::regclass,$2)")
                .bind(name)
                .bind(value)
                .execute(&mut *conn)
                .await
                .map_err(bad)?;
        }
    }
    let present = nonempty(conn, &cols).await?;
    for (i, t) in snap.tables.iter().enumerate() {
        progress(cols.len() + i, total)?;
        if present[i] != (t.rows > 0) {
            return Err(bad(()));
        }
        if present[i]
            && stream(conn, &t.name, &t.columns, |_| Ok(())).await? != (t.hash.clone(), t.rows)
        {
            return Err(bad(()));
        }
    }
    let objects: Vec<(String, String)> = sqlx::query_as(
        "SELECT key,digest FROM objects WHERE state='ready' ORDER BY key COLLATE \"C\"",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(bad)?;
    if objects != snap.objects || sequences(conn).await? != snap.sequences {
        return Err(bad(()));
    }
    progress(total, total)?;
    Ok(tx)
}
