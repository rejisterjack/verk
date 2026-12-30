use super::*;
use crate::FileStorage;
use std::sync::Arc;
use verk_db::Database;

#[tokio::test]
async fn native_transfer_round_trip() {
    let app = AppServices::initialize_test().await.unwrap();
    sqlx::raw_sql(r#"INSERT INTO installation(id,owner_sub,bucket,storage,ready) VALUES ('test','owner','source','encrypted',true);
    INSERT INTO "User"(id,email,name,"updatedAt") VALUES ('user','user@example.test',E'Name\nTab\t🥯',1);
    INSERT INTO "Session"(id,"sessionToken","userId",expires) VALUES ('s','private','user',100);
    INSERT INTO "Workspace"(id,name,slug,"updatedAt") VALUES ('work','workspace','example',2);
    INSERT INTO "WorkspaceEntitlementChange"("workspaceId","actorId",limits,"createdAt") VALUES ('work','user','{"a":1}',3);"#).execute(app.db.reader()).await.unwrap();
    sqlx::query(r#"INSERT INTO "Team"(id,name,slug,"workspaceId","updatedAt") VALUES ('team','Demo','demo','work',1)"#).execute(app.db.reader()).await.unwrap();
    for _ in 0..2 {
        assert_eq!(
            crate::jobs::enqueue_periodic_jobs(&app.db).await.unwrap(),
            8
        );
    }
    assert_eq!(
        sqlx::query_scalar::<_, i64>(
            r#"SELECT count(*) FROM "BackgroundJob" WHERE "teamId"='team' AND "workspaceId"='work'"#
        )
        .fetch_one(app.db.reader())
        .await
        .unwrap(),
        3
    );
    let key = "teams/sample/file.bin";
    app.storage.put(key, b"verified").await.unwrap();
    let file = app.config.backups_dir.join("verk-snapshot.verkbackup");
    create_backup(&app, Some(file.clone()), "test")
        .await
        .unwrap();
    let mut zip = ZipArchive::new(std::fs::File::open(&file).unwrap()).unwrap();
    assert!(
        snapshot::verify(
            &mut zip,
            &SecretStore::from_secret("wrong".into()).archive_cipher()
        )
        .is_err()
    );
    let cipher = app.secrets.archive_cipher();
    let snap = snapshot::verify(&mut zip, &cipher).unwrap();
    let target = Database::empty_test().await.unwrap();
    let store = FileStorage::new(
        target.clone(),
        Arc::new(object_store::memory::InMemory::new()),
        "test",
        app.secrets.clone(),
    );
    for _ in 0..2 {
        transfer::copy_files(&store, &mut zip, &cipher, &snap, |_, _| Ok(()))
            .await
            .unwrap();
    }
    let tx = snapshot::import(&target, &mut zip, &cipher, &snap, |_, _| Ok(()))
        .await
        .unwrap();
    tx.rollback().await.unwrap();
    assert!(!target.check_schema().await.unwrap());
    let mut tx = snapshot::import(&target, &mut zip, &cipher, &snap, |_, _| Ok(()))
        .await
        .unwrap();
    transfer::reset(&mut tx).await.unwrap();
    tx.commit().await.unwrap();
    assert!(target.check_schema().await.unwrap());
    assert_eq!(store.get(key).await.unwrap(), b"verified");
    assert_eq!(
        sqlx::query_scalar::<_, String>(r#"SELECT name FROM "User""#)
            .fetch_one(target.reader())
            .await
            .unwrap(),
        "Name\nTab\t🥯"
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>(r#"SELECT count(*) FROM "Session""#)
            .fetch_one(target.reader())
            .await
            .unwrap(),
        0
    );
    assert_eq!(sqlx::query_scalar::<_,i64>(r#"INSERT INTO "WorkspaceEntitlementChange"("workspaceId",limits,"createdAt") VALUES ('work','{}',4) RETURNING sequence"#).fetch_one(target.reader()).await.unwrap(),2);
    assert!(
        snapshot::import(&target, &mut zip, &cipher, &snap, |_, _| Ok(()))
            .await
            .is_err()
    );
    store
        .api
        .put(&store.path(key).unwrap(), b"other".to_vec().into())
        .await
        .unwrap();
    assert!(
        transfer::copy_files(&store, &mut zip, &cipher, &snap, |_, _| Ok(()))
            .await
            .is_err()
    );
    assert!(store.get(key).await.is_err());
}

#[tokio::test]
async fn transfer_fences_stale_sessions_and_releases_on_cancel() {
    let db = Database::isolated_test().await.unwrap();
    let guard = transfer::freeze(&db).await.unwrap();
    let write = || sqlx::query("DELETE FROM objects").execute(db.reader());
    assert!(write().await.is_err());
    drop(guard);
    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    write().await.unwrap();
    sqlx::query("UPDATE transfer_guard SET generation=1")
        .execute(db.reader())
        .await
        .unwrap();
    assert!(!db.is_current().await.unwrap());
    assert!(write().await.is_err());
    let transfer = transfer::Transfer::default();
    assert!(transfer.control("wrong", "cancel").is_err());
    assert!(transfer.control(&transfer.status().id, "switch").is_err());
    transfer.control(&transfer.status().id, "cancel").unwrap();
    let app = AppServices::initialize_test().await.unwrap();
    assert!(transfer::archives(&app).is_empty());
    sqlx::query("INSERT INTO objects(key,size,digest,state) VALUES('busy',1,'x','uploading')")
        .execute(app.db.reader())
        .await
        .unwrap();
    assert!(transfer::freeze(&app.db).await.is_err());
}
