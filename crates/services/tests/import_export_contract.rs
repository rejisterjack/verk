use serde_json::{Value, json};
use verk_domain::{DomainError, Role, TeamActor, new_id};
use verk_services::AppServices;
use verk_services::auth::{authenticate_session, register_user, resolve_team_actor};
use verk_services::import_export::{
    CsvColumnMapping, MAX_CSV_BYTES, MAX_CSV_ROWS, create_import_run, import_csv_issues,
    import_csv_issues_with_mapping, list_import_runs, plan_csv_import, process_linear_export_job,
    run_import_step,
};
use verk_services::issues::{CreateIssueInput, create_issue};
use verk_services::jobs::{EnqueueJobInput, enqueue_job};
use verk_services::teams::{CreateTeamInput, create_team};

async fn admin_fixture(suffix: &str) -> (AppServices, TeamActor, String) {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(
        &services.db,
        &format!("Import {suffix}"),
        &format!("import-{suffix}@verk.local"),
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: format!("Imports {suffix}"),
            slug: None,
            key: Some(format!("I{}", suffix.to_uppercase())),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Admin, None)
        .await
        .unwrap();
    (services, actor, team.id)
}

#[test]
fn csv_plan_uses_typed_mapping_and_reports_every_bad_row() {
    let mapping = CsvColumnMapping {
        title: "Work item".into(),
        description: Some("Notes".into()),
        status: Some("Phase".into()),
        priority: Some("Rank".into()),
        source_id: Some("External key".into()),
    };
    let csv = "External key,Work item,Notes,Phase,Rank\nA-1,Ship it,Multiline ok,In Review,2\nA-2,,Missing title,Unknown,9\nA-2,Duplicate source,Duplicate key,Done,Low\n";
    let plan = plan_csv_import(csv, Some(mapping.clone())).unwrap();

    assert_eq!(plan.mapping, mapping);
    assert_eq!(plan.total_rows, 3);
    assert_eq!(plan.valid_rows, 1);
    assert!(!plan.ready);
    assert_eq!(plan.source.byte_size, csv.len());
    assert_eq!(plan.source.sha256.len(), 64);
    assert_eq!(plan.errors.iter().filter(|error| error.row == 3).count(), 3);
    assert!(
        plan.errors
            .iter()
            .any(|error| error.row == 4 && error.code == "duplicate")
    );

    let same_plan = plan_csv_import(csv, Some(mapping)).unwrap();
    assert_eq!(same_plan.source.sha256, plan.source.sha256);
}

#[test]
fn csv_plan_enforces_hard_byte_and_row_limits() {
    let oversized = format!("Title\n{}", "x".repeat(MAX_CSV_BYTES));
    assert!(matches!(
        plan_csv_import(&oversized, None),
        Err(DomainError::Validation(message)) if message.contains("size limit")
    ));

    let mut too_many_rows = String::from("Title\n");
    for index in 0..=MAX_CSV_ROWS {
        too_many_rows.push_str(&format!("Issue {index}\n"));
    }
    assert!(matches!(
        plan_csv_import(&too_many_rows, None),
        Err(DomainError::Validation(message)) if message.contains("row limit")
    ));
}

#[tokio::test]
async fn csv_dry_run_and_row_errors_never_write_partial_issues() {
    let (services, actor, team_id) = admin_fixture("dryrun").await;
    let invalid = "Title,Status\nValid row,Todo\n,Done\n";
    let report = import_csv_issues(&services.db, &actor, invalid, false)
        .await
        .unwrap();
    assert_eq!(report["ready"], false);
    assert_eq!(report["errors"][0]["row"], 3);

    let valid = "Title,Status\nDry only,Todo\n";
    let report = import_csv_issues_with_mapping(&services.db, &actor, valid, None, true, false)
        .await
        .unwrap();
    assert_eq!(report["ready"], true);

    let issue_count: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "Issue" WHERE "teamId" = $1"#)
            .bind(&team_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    let run_count: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "ImportRun" WHERE "teamId" = $1"#)
            .bind(&team_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(issue_count, 0);
    assert_eq!(run_count, 0);
}

#[tokio::test]
async fn csv_commit_is_atomic_idempotent_and_checkpointed() {
    let (services, actor, team_id) = admin_fixture("commit").await;
    let csv = "ID,Title,Description,Status,Priority\nSRC-1,First,One,Todo,High\nSRC-2,Second,Two,Done,4\n";
    let first = import_csv_issues(&services.db, &actor, csv, false)
        .await
        .unwrap();
    assert_eq!(first["created"], 2);
    assert_eq!(first["skipped"], 0);
    assert_eq!(first["dryRun"], false);
    assert!(first["checkpointId"].as_str().is_some());

    let run_id = first["runId"].as_str().unwrap();
    let run: (String, String, String, String, String) = sqlx::query_as(
        r#"SELECT "status", "stage", "cursor", "counts", "report" FROM "ImportRun" WHERE "id" = $1"#,
    )
    .bind(run_id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(run.0, "completed");
    assert_eq!(run.1, "done");
    assert_eq!(
        serde_json::from_str::<Value>(&run.2).unwrap()["complete"],
        true
    );
    assert_eq!(serde_json::from_str::<Value>(&run.3).unwrap()["created"], 2);
    assert_eq!(
        serde_json::from_str::<Value>(&run.4).unwrap()["restartable"],
        false
    );
    assert_eq!(
        serde_json::from_str::<Value>(&run.4).unwrap()["idempotentReplay"],
        true
    );

    let mappings: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "ImportMapping" WHERE "runId" = $1"#)
            .bind(run_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(mappings, 2);

    let second = import_csv_issues(&services.db, &actor, csv, false)
        .await
        .unwrap();
    assert_eq!(second["created"], 0);
    assert_eq!(second["skipped"], 2);
    let issue_count: i64 =
        sqlx::query_scalar(r#"SELECT COUNT(*) FROM "Issue" WHERE "teamId" = $1"#)
            .bind(&team_id)
            .fetch_one(services.db.reader())
            .await
            .unwrap();
    assert_eq!(issue_count, 2);
}

#[tokio::test]
async fn linear_exports_are_isolated_to_the_persisted_job_team() {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(
        &services.db,
        "Export Owner",
        "export-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let alpha = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Export Alpha".into(),
            slug: None,
            key: Some("EXA".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let beta = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Export Beta".into(),
            slug: None,
            key: Some("EXB".into()),
            workspace_id: Some(alpha.workspace_id.clone()),
        },
    )
    .await
    .unwrap();
    let alpha_actor = resolve_team_actor(
        &services.db,
        principal.clone(),
        &alpha.id,
        Role::Member,
        None,
    )
    .await
    .unwrap();
    let beta_actor = resolve_team_actor(&services.db, principal, &beta.id, Role::Member, None)
        .await
        .unwrap();
    create_issue(
        &services.db,
        &alpha_actor,
        CreateIssueInput {
            title: "Alpha only".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    create_issue(
        &services.db,
        &beta_actor,
        CreateIssueInput {
            title: "Beta only".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();

    let alpha_run = new_id();
    enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "export.linear".into(),
            payload: json!({ "runId": alpha_run, "teamId": alpha.id }),
            team_id: Some(alpha.id.clone()),
            workspace_id: Some(alpha.workspace_id.clone()),
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: None,
        },
    )
    .await
    .unwrap();
    let beta_run = new_id();
    enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "export.linear".into(),
            payload: json!({ "runId": beta_run, "teamId": beta.id }),
            team_id: Some(beta.id.clone()),
            workspace_id: Some(beta.workspace_id.clone()),
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: None,
        },
    )
    .await
    .unwrap();

    process_linear_export_job(&services.db, &services.storage, &alpha_run)
        .await
        .unwrap();
    process_linear_export_job(&services.db, &services.storage, &beta_run)
        .await
        .unwrap();
    let alpha_payload: Value = serde_json::from_slice(
        &services
            .storage
            .get(&format!("exports/linear/{}/{alpha_run}.json", alpha.id))
            .await
            .unwrap(),
    )
    .unwrap();
    let beta_payload: Value = serde_json::from_slice(
        &services
            .storage
            .get(&format!("exports/linear/{}/{beta_run}.json", beta.id))
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(alpha_payload["teamId"], alpha.id);
    assert_eq!(alpha_payload["issues"].as_array().unwrap().len(), 1);
    assert_eq!(alpha_payload["issues"][0]["title"], "Alpha only");
    assert_eq!(beta_payload["teamId"], beta.id);
    assert_eq!(beta_payload["issues"].as_array().unwrap().len(), 1);
    assert_eq!(beta_payload["issues"][0]["title"], "Beta only");

    let mismatched_run = new_id();
    enqueue_job(
        &services.db,
        EnqueueJobInput {
            kind: "export.linear".into(),
            payload: json!({ "runId": mismatched_run, "teamId": beta.id }),
            team_id: Some(alpha.id.clone()),
            workspace_id: Some(alpha.workspace_id.clone()),
            run_at_ms: None,
            max_attempts: None,
            dedupe_key: None,
        },
    )
    .await
    .unwrap();
    assert!(matches!(
        process_linear_export_job(&services.db, &services.storage, &mismatched_run).await,
        Err(DomainError::Forbidden(_))
    ));
}

#[tokio::test]
async fn unconfigured_import_fails_without_touching_the_network_and_remains_retryable() {
    let services = AppServices::initialize_test().await.unwrap();
    let auth = register_user(
        &services.db,
        "Import Owner",
        "import-owner@verk.local",
        "password123",
    )
    .await
    .unwrap();
    let principal = authenticate_session(&services.db, &auth.session_token)
        .await
        .unwrap();
    let team = create_team(
        &services.db,
        &principal,
        CreateTeamInput {
            name: "Imports".into(),
            slug: None,
            key: Some("IMP".into()),
            workspace_id: None,
        },
    )
    .await
    .unwrap();
    let actor = resolve_team_actor(&services.db, principal, &team.id, Role::Admin, None)
        .await
        .unwrap();
    let run_id = create_import_run(&services.db, &actor, "linear")
        .await
        .unwrap();

    let error = run_import_step(&services.db, &run_id, &services.storage)
        .await
        .unwrap_err();
    assert!(matches!(error, DomainError::Unavailable(_)));
    let row: (String, String, Option<String>, Option<i64>) = sqlx::query_as(
        r#"SELECT "status", "stage", "error", "finishedAt" FROM "ImportRun" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(&run_id)
    .bind(&team.id)
    .fetch_one(services.db.reader())
    .await
    .unwrap();
    assert_eq!(row.0, "failed");
    assert_eq!(row.1, "source_required");
    assert!(row.2.unwrap().contains("Missing source configuration"));
    assert!(row.3.is_some());

    let retry_error = run_import_step(&services.db, &run_id, &services.storage)
        .await
        .unwrap_err();
    assert!(matches!(retry_error, DomainError::Unavailable(_)));

    let listed = list_import_runs(&services.db, &actor).await.unwrap();
    assert_eq!(listed[0]["status"], "failed");
    assert_eq!(listed[0]["stage"], "source_required");
    assert_eq!(listed[0]["report"]["implemented"], false);
    assert_eq!(listed[0]["report"]["restartable"], false);
    assert_eq!(listed[0]["report"]["retryable"], true);
    assert_eq!(listed[0]["cursor"]["complete"], false);
    assert!(
        listed[0]["error"]
            .as_str()
            .unwrap()
            .contains("Missing source configuration")
    );
}

#[tokio::test]
async fn archive_round_trip_has_hashes_owner_guard_and_enforced_expiry() {
    use sha2::{Digest, Sha256};
    use std::io::{Cursor, Read};
    use verk_services::import_export::{archive, cleanup_linear_export};
    let (app, actor, team) = admin_fixture("zip").await;
    let issue = create_issue(
        &app.db,
        &actor,
        CreateIssueInput {
            title: "=Safe CSV".into(),
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let url = app
        .storage
        .put(&format!("teams/{team}/test"), b"contents")
        .await
        .unwrap();
    verk_services::issues::create_attachment_record(
        &app.db,
        &actor,
        &issue.id,
        "../test.txt",
        &url,
        8,
        "text/plain",
        false,
    )
    .await
    .unwrap();
    verk_services::knowledge::create_document(
        &app.db,
        &actor,
        "Document",
        "Test markdown",
        None,
        None,
    )
    .await
    .unwrap();
    let run = archive::start(&app.db, &actor).await.unwrap();
    let id = run["runId"].as_str().unwrap();
    assert!(
        archive::download(&app.db, &app.storage, &actor, id)
            .await
            .is_err()
    );
    let jobs = verk_services::jobs::run_due_jobs(&app.db, &app.config, &app.storage, 20)
        .await
        .unwrap();
    assert_eq!(jobs.failed, 0);
    let bytes = archive::download(&app.db, &app.storage, &actor, id)
        .await
        .unwrap();
    verify_metered_restore(&bytes).await;
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let manifest: Value = serde_json::from_reader(zip.by_name("manifest.json").unwrap()).unwrap();
    assert_eq!(manifest["summary"]["issues"], 1);
    assert_eq!(manifest["summary"]["documents"], 1);
    assert_eq!(manifest["summary"]["attachments"], 1);
    for file in manifest["files"].as_array().unwrap() {
        let path = file["path"].as_str().unwrap();
        assert!(!path.contains(".."));
        let mut bytes = vec![];
        zip.by_name(path).unwrap().read_to_end(&mut bytes).unwrap();
        assert_eq!(file["sha256"], format!("{:x}", Sha256::digest(&bytes)));
        if path == "issues.csv" {
            assert!(String::from_utf8(bytes).unwrap().contains("'=Safe CSV"));
        }
    }
    let mut other = actor.clone();
    other.principal.user_id = new_id();
    assert!(
        archive::download(&app.db, &app.storage, &other, id)
            .await
            .is_err()
    );
    other = actor.clone();
    other.team_id = new_id();
    assert!(
        archive::download(&app.db, &app.storage, &other, id)
            .await
            .is_err()
    );
    assert!(
        cleanup_linear_export(&app.db, &app.storage, id)
            .await
            .is_err()
    );
    let key = format!("exports/linear/{team}/{id}.zip");
    assert!(app.storage.put(&key, b"modified").await.is_err());
    sqlx::query(r#"UPDATE "LinearExportPart" SET sha256='modified' WHERE "runId"=$1"#)
        .bind(id)
        .execute(app.db.reader())
        .await
        .unwrap();
    assert!(matches!(
        archive::download(&app.db, &app.storage, &actor, id).await,
        Err(DomainError::Validation(_))
    ));
    let mut tx = app.db.begin_write().await.unwrap();
    sqlx::query(r#"UPDATE "LinearExportRun" SET "expiresAt"=0 WHERE "id"=$1"#)
        .bind(id)
        .execute(tx.conn())
        .await
        .unwrap();
    tx.commit().await.unwrap();
    assert!(matches!(
        archive::download(&app.db, &app.storage, &actor, id).await,
        Err(DomainError::NotFound(_))
    ));
    cleanup_linear_export(&app.db, &app.storage, id)
        .await
        .unwrap();
    assert!(app.storage.get(&key).await.is_err());
}

async fn configure_usage(app: &AppServices, actor: &TeamActor, cap: i64, bytes: i64) {
    let limits = serde_json::from_value(
        serde_json::json!({"enforcementEnabled":true,"maxIssues":cap,"maxStorageBytes":bytes}),
    )
    .unwrap();
    verk_services::entitlements::set_limits(&app.db, &actor.principal, &actor.workspace_id, limits)
        .await
        .unwrap();
}

async fn metered(app: &AppServices, actor: &TeamActor) -> Value {
    verk_services::entitlements::usage(&app.db, &actor.principal, &actor.workspace_id)
        .await
        .unwrap()
}

async fn verify_metered_restore(bytes: &[u8]) {
    use verk_services::import_export::restore::restore;
    let (app, actor, team) = admin_fixture("meter").await;
    let db = &app.db;
    configure_usage(&app, &actor, 1, 7).await;
    assert!(matches!(
        restore(db, &app.storage, &actor, bytes.to_vec(), None).await,
        Err(DomainError::Forbidden(_))
    ));
    let empty = metered(&app, &actor).await;
    assert_eq!(empty["used"]["issues"], 0);
    assert_eq!(empty["periods"], serde_json::json!([]));
    configure_usage(&app, &actor, 1, 8).await;
    let preview = restore(db, &app.storage, &actor, bytes.to_vec(), None)
        .await
        .unwrap();
    assert_eq!(
        metered(&app, &actor).await["periods"],
        serde_json::json!([])
    );
    let confirm = Some(preview["sha256"].as_str().unwrap());
    let applied = restore(db, &app.storage, &actor, bytes.to_vec(), confirm)
        .await
        .unwrap();
    assert_eq!(applied["applied"], true);
    let replay = restore(db, &app.storage, &actor, bytes.to_vec(), confirm)
        .await
        .unwrap();
    assert_eq!(replay["replayed"], true);
    let usage = metered(&app, &actor).await;
    assert_eq!(usage["used"]["storageBytes"], 8);
    assert_eq!(usage["used"]["issues"], 1);
    let restored_name: String = sqlx::query_scalar(r#"SELECT name FROM "Attachment""#)
        .fetch_one(db.reader())
        .await
        .unwrap();
    assert_eq!(restored_name, "test.txt");
    let periods = usage["periods"].as_array().unwrap();
    assert_eq!(periods.len(), 2);
    assert!(
        periods
            .iter()
            .any(|v| v["metric"] == "storageBytes" && v["added"] == 8)
    );
    assert!(
        periods
            .iter()
            .any(|v| v["metric"] == "issues" && v["added"] == 1)
    );
    let id: String = sqlx::query_scalar(r#"SELECT id FROM "Issue" WHERE "teamId"=$1"#)
        .bind(&team)
        .fetch_one(db.reader())
        .await
        .unwrap();
    let add = || {
        verk_services::issues::create_attachment_record(
            db,
            &actor,
            &id,
            "b.txt",
            "/api/files/b.txt",
            8,
            "text/plain",
            false,
        )
    };
    assert!(matches!(add().await, Err(DomainError::Forbidden(_))));
    // Model a completed purge. Historical additions stay immutable.
    sqlx::query(r#"DELETE FROM "Attachment" WHERE "issueId"=$1"#)
        .bind(&id)
        .execute(db.reader())
        .await
        .unwrap();
    let freed = metered(&app, &actor).await;
    assert_eq!(freed["used"]["storageBytes"], 0);
    assert_eq!(freed["periods"], usage["periods"]);
    add().await.unwrap();
    let restored = metered(&app, &actor).await;
    assert_eq!(restored["used"]["storageBytes"], 8);
    assert_eq!(
        restored["periods"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|v| v["metric"] == "storageBytes")
            .map(|v| v["added"].as_i64().unwrap())
            .sum::<i64>(),
        16
    );
}

#[tokio::test]
async fn metered_csv_import_rolls_back_and_deduplicates_at_capacity() {
    let (app, actor, _) = admin_fixture("meters").await;
    let csv = "ID,Title,Status\nS-1,First,Todo\nS-2,Second,Todo\n";
    configure_usage(&app, &actor, 1, 0).await;
    assert!(matches!(
        import_csv_issues(&app.db, &actor, csv, false).await,
        Err(DomainError::Forbidden(_))
    ));
    assert_eq!(
        metered(&app, &actor).await["periods"],
        serde_json::json!([])
    );
    configure_usage(&app, &actor, 2, 0).await;
    let first = import_csv_issues(&app.db, &actor, csv, false)
        .await
        .unwrap();
    assert_eq!(first["created"], 2);
    let replay = import_csv_issues(&app.db, &actor, csv, false)
        .await
        .unwrap();
    assert_eq!(replay["skipped"], 2);
    let usage = metered(&app, &actor).await;
    assert_eq!(usage["used"]["issues"], 2);
    assert_eq!(usage["periods"][0]["added"], 2);
}
