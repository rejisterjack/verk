use verk_db::Database;
#[tokio::test]
async fn migrations_are_checksum_pinned_and_idempotent() {
    let db = Database::isolated_test().await.unwrap();
    db.initialize_schema().await.unwrap();
    assert!(db.check_schema().await.unwrap());
    let users: i64 = sqlx::query_scalar(r#"SELECT count(*) FROM "User""#)
        .fetch_one(db.reader())
        .await
        .unwrap();
    assert_eq!(users, 0);
    sqlx::query("UPDATE _verk_migrations SET checksum='tampered'")
        .execute(db.reader())
        .await
        .unwrap();
    assert!(db.check_schema().await.is_err());
    assert!(db.initialize_schema().await.is_err());
}
#[tokio::test]
async fn future_schema_is_refused() {
    let db = Database::isolated_test().await.unwrap();
    sqlx::query("INSERT INTO _verk_migrations VALUES(3,'future')")
        .execute(db.reader())
        .await
        .unwrap();
    assert!(db.check_schema().await.is_err());
}
#[test]
fn rejects_pooled_or_insecure_urls() {
    for url in [
        "postgres://user@demo-pooler.example/db",
        "postgres://pooled.db.prisma.io/db",
        "postgres://host/db?sslmode=disable",
        "postgres://host/db?host=localhost",
        "sqlite://database",
    ] {
        assert!(verk_db::connection_options(url).is_err())
    }
}
