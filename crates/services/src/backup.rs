//! Portable backups use authenticated encrypted chunks. Current versions use
//! native COPY. The legacy v1 path stages a custom dump in a private directory.
mod snapshot;
#[cfg(test)]
mod tests;
pub mod transfer;
use crate::{AppServices, SecretStore, storage::Bucket};
use aes_gcm::{
    Aes256Gcm, Nonce,
    aead::{Aead, Payload},
};
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
};
use tokio::process::Command;
use verk_domain::{DomainError, DomainResult, now_ms};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

const CHUNK: usize = 4 * 1024 * 1024;
fn bad<T>(_: T) -> DomainError {
    DomainError::Unavailable(
        "Backup verification failed. Check the archive, key, permissions and available disk space."
            .into(),
    )
}
fn tools<T>(_: T) -> DomainError {
    DomainError::Unavailable("PostgreSQL client tool failed. Install compatible pg_dump and pg_restore tools and check database access.".into())
}
#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u8,
    installation: String,
    created: i64,
    parts: usize,
    dump_hash: String,
    objects: Vec<(String, String)>,
}
fn seal(
    zip: &mut ZipWriter<std::fs::File>,
    key: &Aes256Gcm,
    label: &str,
    bytes: &[u8],
) -> DomainResult<()> {
    let nonce: [u8; 12] = rand::rng().random();
    let data = key
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: bytes,
                aad: label.as_bytes(),
            },
        )
        .map_err(bad)?;
    zip.start_file(
        label,
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
    )
    .map_err(bad)?;
    zip.write_all(&nonce).map_err(bad)?;
    zip.write_all(&data).map_err(bad)
}
fn unseal(
    zip: &mut ZipArchive<std::fs::File>,
    key: &Aes256Gcm,
    label: &str,
) -> DomainResult<Vec<u8>> {
    let mut buf = Vec::new();
    zip.by_name(label)
        .map_err(bad)?
        .take(32 * 1024 * 1024)
        .read_to_end(&mut buf)
        .map_err(bad)?;
    if buf.len() < 28 {
        return Err(bad(()));
    }
    key.decrypt(
        Nonce::from_slice(&buf[..12]),
        Payload {
            msg: &buf[12..],
            aad: label.as_bytes(),
        },
    )
    .map_err(bad)
}
async fn run(tool: &str, url: &str, dir: &Path, args: &[&str]) -> DomainResult<()> {
    let opts = verk_db::connection_options(url)?;
    let parsed = url::Url::parse(url).map_err(tools)?;
    let password = percent_encoding::percent_decode_str(parsed.password().unwrap_or(""))
        .decode_utf8()
        .map_err(tools)?;
    if password.contains(['\n', '\r']) {
        return Err(tools(()));
    }
    // Force libpq's prompt to use a private anonymous pipe. Detach the
    // controlling terminal so it cannot open /dev/tty or a Windows console.
    let needs_secret = !args.contains(&"--list") && !password.is_empty();
    let mut cmd = Command::new(tool);
    cmd.env_clear();
    for name in [
        "PATH",
        "SystemRoot",
        "WINDIR",
        "TMP",
        "TEMP",
        "TMPDIR",
        "LANG",
        "LC_ALL",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ] {
        if let Some(value) = std::env::var_os(name) {
            cmd.env(name, value);
        }
    }
    cmd.current_dir(dir)
        .arg(if needs_secret {
            "--password"
        } else {
            "--no-password"
        })
        .env("PGHOST", opts.get_host())
        .env("PGPORT", opts.get_port().to_string())
        .env("PGUSER", opts.get_username())
        .env("PGDATABASE", opts.get_database().ok_or_else(|| tools(()))?)
        .env("PGPASSFILE", dir.join("no-credentials"))
        .env(
            "PGSSLMODE",
            if matches!(opts.get_host(), "127.0.0.1" | "localhost" | "::1") {
                "prefer"
            } else {
                "verify-full"
            },
        )
        .env("PGSSLROOTCERT", "system")
        .env("PGCONNECT_TIMEOUT", "15")
        .args(args)
        .stdin(if needs_secret {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if matches!(opts.get_host(), "127.0.0.1" | "localhost" | "::1") {
        cmd.env_remove("PGSSLROOTCERT");
    }
    #[cfg(windows)]
    cmd.creation_flags(0x00000008); // DETACHED_PROCESS
    #[cfg(unix)]
    // SAFETY: setsid is async-signal-safe and no parent state is modified.
    unsafe {
        cmd.pre_exec(|| {
            if libc::setsid() == -1 {
                Err(std::io::Error::last_os_error())
            } else {
                Ok(())
            }
        });
    }
    let mut child = cmd.spawn().map_err(tools)?;
    if needs_secret {
        use tokio::io::AsyncWriteExt;
        let mut pipe = child.stdin.take().ok_or_else(|| tools(()))?;
        pipe.write_all(password.as_bytes()).await.map_err(tools)?;
        pipe.write_all(b"\n").await.map_err(tools)?;
    }
    if !child.wait().await.map_err(tools)?.success() {
        return Err(tools(()));
    }
    Ok(())
}
pub async fn create_backup(
    app: &AppServices,
    dest: Option<PathBuf>,
    kind: &str,
) -> DomainResult<serde_json::Value> {
    let url = app.db.connection_url();
    let dest = dest.unwrap_or_else(|| {
        app.config
            .backups_dir
            .join(format!("verk-{kind}-{}.verkbackup", now_ms()))
    });
    if app.db.schema_version().await? >= 9 {
        return snapshot::create(app, dest, |_, _| Ok(())).await;
    }
    let parent = dest
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    std::fs::create_dir_all(parent).map_err(bad)?;
    let mut archive = tempfile::NamedTempFile::new_in(parent).map_err(bad)?;
    let dir = tempfile::tempdir().map_err(bad)?;
    let mut conn = app.db.reader().acquire().await.map_err(bad)?;
    conn.close_on_drop();
    sqlx::query("SELECT pg_advisory_lock_shared(2381702)")
        .execute(&mut *conn)
        .await
        .map_err(bad)?;
    sqlx::query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *conn)
        .await
        .map_err(bad)?;
    let (installation, snapshot): (String, String) =
        sqlx::query_as("SELECT id,pg_export_snapshot() FROM installation WHERE ready")
            .fetch_one(&mut *conn)
            .await
            .map_err(bad)?;
    let objects: Vec<(String, String)> =
        sqlx::query_as("SELECT key,digest FROM objects WHERE state='ready' ORDER BY key")
            .fetch_all(&mut *conn)
            .await
            .map_err(bad)?;
    run(
        "pg_dump",
        url,
        dir.path(),
        &[
            "--schema=verk",
            r#"--exclude-table-data=verk."Session""#,
            r#"--exclude-table-data=verk."TrackedSession""#,
            "--no-owner",
            "--no-privileges",
            "--format=custom",
            "--file=database.dump",
            "--snapshot",
            &snapshot,
        ],
    )
    .await?;
    sqlx::query("COMMIT")
        .execute(&mut *conn)
        .await
        .map_err(bad)?;
    run("pg_restore", url, dir.path(), &["--list", "database.dump"]).await?;
    let cipher = app.secrets.archive_cipher();
    let mut zip = ZipWriter::new(archive.reopen().map_err(bad)?);
    let mut file = std::fs::File::open(dir.path().join("database.dump")).map_err(bad)?;
    let mut buf = vec![0; CHUNK];
    let mut parts = 0;
    let mut hash = Sha256::new();
    loop {
        let n = file.read(&mut buf).map_err(bad)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        seal(&mut zip, &cipher, &format!("database/{parts}"), &buf[..n])?;
        parts += 1;
    }
    for (i, (key, digest)) in objects.iter().enumerate() {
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
    let manifest = Manifest {
        version: 1,
        created: now_ms(),
        installation,
        parts,
        dump_hash: format!("{:x}", hash.finalize()),
        objects,
    };
    seal(
        &mut zip,
        &cipher,
        "manifest",
        &serde_json::to_vec(&manifest).map_err(bad)?,
    )?;
    zip.finish().map_err(bad)?.sync_all().map_err(bad)?;
    let mut check = ZipArchive::new(archive.reopen().map_err(bad)?).map_err(bad)?;
    verify(&mut check, &cipher, None)?;
    drop(check);
    archive.flush().map_err(bad)?;
    archive.persist_noclobber(&dest).map_err(bad)?;
    Ok(
        serde_json::json!({"path":dest,"objects":manifest.objects.len(),"createdAt":manifest.created}),
    )
}
fn verify(
    zip: &mut ZipArchive<std::fs::File>,
    cipher: &Aes256Gcm,
    mut file: Option<&mut std::fs::File>,
) -> DomainResult<Manifest> {
    let manifest: Manifest =
        serde_json::from_slice(&unseal(zip, cipher, "manifest")?).map_err(bad)?;
    if manifest.version != 1
        || manifest.parts == 0
        || manifest.parts + manifest.objects.len() + 1 != zip.len()
    {
        return Err(bad(()));
    }
    let mut hash = Sha256::new();
    for n in 0..manifest.parts {
        let data = unseal(zip, cipher, &format!("database/{n}"))?;
        if let Some(out) = file.as_mut() {
            out.write_all(&data).map_err(bad)?
        }
        hash.update(data);
    }
    if format!("{:x}", hash.finalize()) != manifest.dump_hash {
        return Err(bad(()));
    }
    for (i, (key, digest)) in manifest.objects.iter().enumerate() {
        verk_domain::validate_storage_key(key)?;
        if format!(
            "{:x}",
            Sha256::digest(unseal(zip, cipher, &format!("objects/{i}"))?)
        ) != *digest
        {
            return Err(bad(()));
        }
    }
    Ok(manifest)
}
pub async fn restore(path: &Path) -> DomainResult<()> {
    use futures::TryStreamExt;
    let url = std::env::var("VERK_RESTORE_DATABASE_URL").map_err(|_| {
        DomainError::validation("Set VERK_RESTORE_DATABASE_URL to an empty database.")
    })?;
    let settings: Bucket =
        serde_json::from_str(&std::env::var("VERK_RESTORE_STORAGE").map_err(|_| {
            DomainError::validation("Set VERK_RESTORE_STORAGE to the new bucket configuration.")
        })?)
        .map_err(bad)?;
    let key = std::env::var("CREDENTIAL_ENCRYPTION_KEY").map_err(bad)?;
    let secrets = SecretStore::from_secret(key);
    let cipher = secrets.archive_cipher();
    let mut zip = ZipArchive::new(std::fs::File::open(path).map_err(bad)?).map_err(bad)?;
    if zip.file_names().any(|n| n == "snapshot") {
        return transfer::restore_snapshot(zip, &url, &settings, &secrets).await;
    }
    let dir = tempfile::tempdir().map_err(bad)?;
    let mut file = std::fs::File::create(dir.path().join("database.dump")).map_err(bad)?;
    let manifest = verify(&mut zip, &cipher, Some(&mut file))?;
    file.sync_all().map_err(bad)?;
    drop(file);
    let db = verk_db::Database::open(&url).await?;
    if db.check_schema().await? {
        return Err(DomainError::validation(
            "Restore requires an empty database.",
        ));
    }
    let store = crate::FileStorage::new(
        db.clone(),
        settings.client()?,
        &manifest.installation,
        secrets.clone(),
    );
    let prefix = object_store::path::Path::from(store.prefix.as_str());
    if store
        .api
        .list(Some(&prefix))
        .try_next()
        .await
        .map_err(bad)?
        .is_some()
    {
        return Err(DomainError::validation(
            "Choose an unused storage destination.",
        ));
    }
    settings.validate(&manifest.installation).await?;
    for (i, (key, digest)) in manifest.objects.iter().enumerate() {
        let path = store.path(key)?;
        let bytes = unseal(&mut zip, &cipher, &format!("objects/{i}"))?;
        store
            .api
            .put_opts(&path, bytes.into(), object_store::PutMode::Create.into())
            .await
            .map_err(bad)?;
        let stored = store
            .api
            .get(&path)
            .await
            .map_err(bad)?
            .bytes()
            .await
            .map_err(bad)?;
        if format!("{:x}", Sha256::digest(stored)) != *digest {
            return Err(bad(()));
        }
    }
    run(
        "pg_restore",
        &url,
        dir.path(),
        &[
            "--single-transaction",
            "--no-owner",
            "--no-privileges",
            "--dbname",
            verk_db::connection_options(&url)?
                .get_database()
                .ok_or_else(|| tools(()))?,
            "database.dump",
        ],
    )
    .await?;
    if !db.check_schema().await? {
        return Err(bad(()));
    }
    let encrypted = secrets.encrypt(&serde_json::to_string(&settings).map_err(bad)?)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "Session""#)
        .execute(tx.conn())
        .await
        .map_err(bad)?;
    crate::github::reset_restored_credentials(&mut tx).await?;
    crate::scm::reset_restored_scm_credentials(&mut tx).await?;
    sqlx::query("UPDATE installation SET storage=$1,bucket=$2 WHERE id=$3 RETURNING id")
        .bind(encrypted)
        .bind(&settings.bucket)
        .bind(manifest.installation)
        .fetch_one(tx.conn())
        .await
        .map_err(bad)?;
    let actual: Vec<(String, String)> =
        sqlx::query_as("SELECT key,digest FROM objects WHERE state='ready' ORDER BY key")
            .fetch_all(tx.conn())
            .await
            .map_err(bad)?;
    if actual != manifest.objects {
        return Err(bad(()));
    }
    tx.commit().await
}
