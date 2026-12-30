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
        DELETE FROM _verk_migrations WHERE version >= 5;
        INSERT INTO "Workspace"(id,name,slug,"updatedAt")
            VALUES ('upgrade-fixture','Migration fixture','upgrade-fixture',1);
        INSERT INTO "WorkspaceEntitlement"("workspaceId","maxIssues","updatedAt")
            VALUES ('upgrade-fixture', 41, 1);
        INSERT INTO "User" (id,email,"updatedAt") VALUES ('owner','owner@verk.test',1);
        INSERT INTO "Team" (id,name,slug,"workspaceId","updatedAt")
            VALUES ('team','Team','team','upgrade-fixture',1);
        INSERT INTO "Issue" (id,"teamId",number,title,"creatorId","updatedAt")
            VALUES ('pending','team',1,'Pending','owner',1), ('completed','team',2,'Completed','owner',1);
        INSERT INTO "AgentClaim" ("issueId","teamId","agentUserId",state,"leaseExpiresAt",note,result,"updatedAt")
            VALUES ('pending','team','owner','released',1,'Review me','{}',2),
                   ('completed','team','owner','completed',1,'Done','{}',3);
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
    let history: Vec<(String, i64, i64)> = sqlx::query_as(
        r#"SELECT summary,completed,"issueRevision" FROM "AgentResult" ORDER BY "submittedAt""#,
    )
    .fetch_all(db.reader())
    .await
    .unwrap();
    assert_eq!(
        history,
        vec![("Review me".into(), 0, -1), ("Done".into(), 1, -1)]
    );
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
