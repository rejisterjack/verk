//! Owner-confirmed reset and deletion. Fence other clients before taking a
//! verified snapshot. Persist a cleanup manifest before touching object storage.
use super::{owner_error, profile, recovery_key};
use crate::{AppServices, FileStorage, SecretStore, backup, google::Identity, storage::Bucket};
use serde::Deserialize;
use sqlx::{Connection, PgConnection};
use verk_domain::{DomainError, DomainResult, new_id, now_ms};

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Lifecycle {
    Reset,
    Delete,
}

impl Lifecycle {
    fn action(self) -> &'static str {
        match self {
            Self::Reset => "RESET",
            Self::Delete => "DELETE",
        }
    }
}
fn failed<T>(_: T) -> DomainError {
    DomainError::Unavailable("Could not finish workspace cleanup. Reconnect to this workspace to retry. Keep your backup and connection details.".into())
}

async fn manifest(conn: &mut PgConnection) -> DomainResult<Vec<(String, String)>> {
    sqlx::query_as("SELECT key,digest FROM objects ORDER BY key COLLATE \"C\"")
        .fetch_all(conn)
        .await
        .map_err(failed)
}

fn proof(op: &str, id: &str, generation: i64, files: &[(String, String)]) -> DomainResult<String> {
    Ok(verk_domain::sha256_hex(
        &serde_json::to_string(&("verk-cleanup-v1", op, id, generation, files)).map_err(failed)?,
    ))
}

/// Preview the owner check before presenting a destructive confirmation.
/// The actual change independently checks the identity, session and key under lock.
pub async fn is_workspace_owner(
    app: &AppServices,
    subject: &str,
    user: &str,
) -> DomainResult<bool> {
    sqlx::query_scalar(
        r#"SELECT EXISTS (SELECT 1 FROM installation i
        JOIN "Account" a ON a."providerAccountId"=i.owner_sub AND a.provider='google'
        WHERE i.ready AND i.owner_sub=$1 AND a."userId"=$2)"#,
    )
    .bind(subject)
    .bind(user)
    .fetch_one(app.db.reader())
    .await
    .map_err(|_| DomainError::Unavailable("Could not verify the workspace owner.".into()))
}

/// The UI gets only the backup filename. The operation targets the entire
/// installation, even when opened from a particular team.
pub async fn change_workspace(
    app: &AppServices,
    session: &str,
    who: &Identity,
    action: Lifecycle,
    confirmation: &str,
) -> DomainResult<String> {
    let key = recovery_key(app, who).await?;
    let mut guard = backup::transfer::freeze(&app.db).await?;
    let (id, bucket, user): (String, String, String) = sqlx::query_as(
        r#"SELECT i.id,i.bucket,a."userId" FROM installation i
        JOIN "Account" a ON a."providerAccountId"=i.owner_sub AND a.provider='google'
        WHERE i.ready AND i.owner_sub=$1"#,
    )
    .bind(&who.sub)
    .fetch_optional(&mut *guard)
    .await
    .map_err(failed)?
    .ok_or_else(owner_error)?;
    if confirmation != format!("{} {}", action.action(), id) {
        return Err(DomainError::validation(
            "Type the exact confirmation for this workspace.",
        ));
    }
    if crate::auth::authenticate_session(&app.db, session)
        .await?
        .user_id
        != user
    {
        return Err(owner_error());
    }
    let name = format!(
        "verk-before-{}-{}-{}.verkbackup",
        action.action().to_lowercase(),
        now_ms(),
        new_id()
    );
    backup::create_backup(app, Some(app.config.backups_dir.join(&name)), "workspace").await?;
    // Session expiry, logout or a lost freeze connection invalidates the review.
    if !who.valid()
        || crate::auth::authenticate_session(&app.db, session)
            .await?
            .user_id
            != user
    {
        return Err(owner_error());
    }
    let files = manifest(&mut guard).await?;
    for (path, _) in &files {
        app.storage.path(path)?;
    }
    let mut tx = guard.begin().await.map_err(failed)?;
    let next:i64=sqlx::query_scalar("SELECT generation+1 FROM transfer_guard WHERE state='live' AND generation=current_setting('verk.generation')::bigint FOR UPDATE")
        .fetch_one(&mut *tx).await.map_err(failed)?;
    let op = action.action();
    let marker = app.secrets.encrypt(&proof(op, &id, next, &files)?)?;
    app.db.clear_workspace_rows(&mut tx).await?;
    if action == Lifecycle::Reset {
        super::insert_owner(&mut tx, who).await?;
    }
    sqlx::query("UPDATE objects SET state='deleting',changed=now()")
        .execute(&mut *tx)
        .await
        .map_err(failed)?;
    sqlx::query(
        "UPDATE transfer_guard SET state='pending',generation=$1,operation=$2,destination=$3",
    )
    .bind(next)
    .bind(op)
    .bind(marker)
    .execute(&mut *tx)
    .await
    .map_err(failed)?;
    tx.commit().await.map_err(failed)?;
    finish(&mut guard, who, &id, &key, &bucket).await?;
    Ok(name)
}

// Called under the setup lock. A crash after the database commit must never
// reopen the old generation or run a second reset on a newly created workspace.
pub(super) async fn resume(
    conn: &mut PgConnection,
    who: &Identity,
    id: &str,
    key: &str,
    bucket: &str,
) -> DomainResult<()> {
    if finish(conn, who, id, key, bucket).await? == Some(Lifecycle::Delete) {
        return Err(DomainError::WorkspaceDeleted);
    }
    Ok(())
}

async fn finish(
    conn: &mut PgConnection,
    who: &Identity,
    id: &str,
    key: &str,
    bucket: &str,
) -> DomainResult<Option<Lifecycle>> {
    let Some((op,marker,generation,encrypted))=sqlx::query_as::<_,(String,String,i64,String)>(
        "SELECT operation,destination,generation,storage FROM transfer_guard CROSS JOIN installation
         WHERE state='pending' AND operation IN ('RESET','DELETE') AND id=$1 AND owner_sub=$2 AND ready")
        .bind(id).bind(&who.sub).fetch_optional(&mut *conn).await.map_err(failed)? else {return Ok(None)};
    // Only signal pending cleanup after observing a committed operation.
    finish_pending(
        conn,
        who,
        id,
        key,
        bucket,
        (&op, &marker, generation, &encrypted),
    )
    .await
    .map(Some)
    .map_err(|_| DomainError::CleanupPending)
}

async fn finish_pending(
    conn: &mut PgConnection,
    who: &Identity,
    id: &str,
    key: &str,
    bucket: &str,
    (op, marker, generation, encrypted): (&str, &str, i64, &str),
) -> DomainResult<Lifecycle> {
    let action = if op == "RESET" {
        Lifecycle::Reset
    } else {
        Lifecycle::Delete
    };
    let store = SecretStore::from_secret(key.to_owned());
    let files = manifest(conn).await?;
    if store.decrypt(marker).map_err(failed)? != proof(op, id, generation, &files)? {
        return Err(failed(()));
    }
    let settings: Bucket = serde_json::from_str(&zeroize::Zeroizing::new(
        store.decrypt(encrypted).map_err(failed)?,
    ))
    .map_err(failed)?;
    settings.matches_url(&format!("s3://{bucket}"))?;
    let api = settings.client()?;
    for (file, _) in &files {
        let path = FileStorage::scoped_path(&format!("verk/{id}/"), file)?;
        match api.delete(&path).await {
            Ok(()) | Err(object_store::Error::NotFound { .. }) => {}
            Err(_) => return Err(failed(())),
        }
    }
    if action == Lifecycle::Delete {
        profile::forget(who, id).await.map_err(failed)?;
    }
    let mut tx = conn.begin().await.map_err(failed)?;
    // Only this transaction sees the lifted fence until cleanup commits.
    sqlx::query("UPDATE transfer_guard SET state='live',operation=NULL,destination=NULL WHERE state='pending' AND generation=$1 AND destination=$2 RETURNING singleton")
        .bind(generation).bind(marker).fetch_one(&mut *tx).await.map_err(failed)?;
    sqlx::query("SELECT set_config('verk.generation',$1,true)")
        .bind(generation.to_string())
        .execute(&mut *tx)
        .await
        .map_err(failed)?;
    sqlx::query("DELETE FROM objects")
        .execute(&mut *tx)
        .await
        .map_err(failed)?;
    if action == Lifecycle::Delete {
        sqlx::query("DELETE FROM installation WHERE id=$1 AND owner_sub=$2 RETURNING id")
            .bind(id)
            .bind(&who.sub)
            .fetch_one(&mut *tx)
            .await
            .map_err(failed)?;
    }
    tx.commit().await.map_err(failed)?;
    Ok(action)
}
