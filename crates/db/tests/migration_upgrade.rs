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
async fn policy_history_upgrade_requires_backup_and_preserves_workspace_limits() {
    let db = Database::isolated_test().await.unwrap();
    // Reconstruct v4 inside the freshly allocated test schema only.
    sqlx::raw_sql(
        r#"
        DROP TABLE "WorkspaceEntitlementChange";
        DROP INDEX "WorkspaceUsageEvent_period_idx";
        DELETE FROM _verk_migrations WHERE version = 5;
        INSERT INTO "Workspace"(id,name,slug,"updatedAt")
            VALUES ('upgrade-fixture','Migration fixture','upgrade-fixture',1);
        INSERT INTO "WorkspaceEntitlement"("workspaceId","maxIssues","updatedAt")
            VALUES ('upgrade-fixture', 41, 1);
    "#,
    )
    .execute(db.reader())
    .await
    .unwrap();
    assert!(db.initialize_schema().await.is_err());
    db.upgrade_after_backup().await.unwrap();
    db.initialize_schema().await.unwrap();
    let state: (i64, i64) = sqlx::query_as(
        r#"SELECT "maxIssues",
        (SELECT count(*) FROM "WorkspaceEntitlementChange") FROM "WorkspaceEntitlement"
        WHERE "workspaceId"='upgrade-fixture'"#,
    )
    .fetch_one(db.reader())
    .await
    .unwrap();
    assert_eq!(state, (41, 0));
}

#[tokio::test]
async fn future_schema_is_refused() {
    let db = Database::isolated_test().await.unwrap();
    sqlx::query(
        "INSERT INTO _verk_migrations SELECT max(version)+1,'future' FROM _verk_migrations",
    )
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
