use verk_db::Database;
#[tokio::test]
async fn interrupted_transaction_preserves_only_committed_data() {
    let db = Database::isolated_test().await.unwrap();
    let insert = "INSERT INTO objects(key,size,digest,state) VALUES($1,1,'hash','ready')";
    sqlx::query(insert)
        .bind("committed")
        .execute(db.writer())
        .await
        .unwrap();
    let mut tx = db.begin_write().await.unwrap();
    sqlx::query(insert)
        .bind("pending")
        .execute(tx.conn())
        .await
        .unwrap();
    drop(tx);
    let keys: Vec<String> = sqlx::query_scalar("SELECT key FROM objects")
        .fetch_all(db.reader())
        .await
        .unwrap();
    assert_eq!(keys, ["committed"]);
}
