use super::*;
use crate::{
    backup::transfer::{Plan, Transfer},
    cloud,
};
use axum::{body::Bytes, http::Method, response::IntoResponse};

type Objects = Arc<Mutex<HashMap<String, Vec<u8>>>>;

async fn files(
    State(files): State<Objects>,
    Path(path): Path<String>,
    headers: HeaderMap,
    method: Method,
    body: Bytes,
) -> impl IntoResponse {
    let mut files = files.lock().unwrap();
    assert!(
        headers["authorization"]
            .to_str()
            .unwrap()
            .starts_with("AWS4-HMAC-SHA256")
    );
    let mut status = StatusCode::OK;
    let mut response = Vec::new();
    match method {
        Method::PUT => {
            if headers.contains_key("if-none-match") && files.contains_key(&path) {
                status = StatusCode::PRECONDITION_FAILED;
            } else {
                files.insert(path, body.to_vec());
            }
        }
        Method::GET if !path.trim_end_matches('/').contains('/') => {
            let mut result = String::from("<ListBucketResult><IsTruncated>false</IsTruncated>");
            let prefix = format!("{}/", path.trim_end_matches('/'));
            for (k, v) in files.iter() {
                if let Some(key) = k.strip_prefix(&prefix) {
                    result += &format!(
                        "<Contents><Key>{key}</Key><LastModified>2025-01-01T00:00:00Z</LastModified><Size>{}</Size><ETag>fixture</ETag></Contents>",
                        v.len()
                    );
                }
            }
            result += "</ListBucketResult>";
            response = result.into_bytes();
        }
        Method::GET => match files.get(&path) {
            Some(v) => response = v.clone(),
            None => status = StatusCode::NOT_FOUND,
        },
        Method::DELETE => {
            files.remove(&path);
        }
        _ => panic!("unexpected operation"),
    }
    (
        status,
        [
            ("etag", "\"fixture\""),
            ("last-modified", "Wed, 21 Oct 2015 07:28:00 GMT"),
        ],
        response,
    )
}

async fn run(app: &AppServices, owner: Identity, plan: Value, cancel: bool) {
    let user: String = sqlx::query_scalar(r#"SELECT id FROM "User""#)
        .fetch_one(app.db.reader())
        .await
        .unwrap();
    let job = Transfer::default();
    let controller = job.clone();
    let plan: Plan = serde_json::from_value(plan).unwrap();
    let current = app.clone();
    let task = tokio::spawn(async move { job.run(current, user, owner, plan).await });
    while !task.is_finished() {
        let state = controller.status();
        if state.phase == "review" {
            controller
                .control(&state.id, if cancel { "cancel" } else { "switch" })
                .unwrap();
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    task.await.unwrap();
    let status = serde_json::to_value(controller.status()).unwrap();
    if cancel {
        assert_eq!(status["phase"], "failed");
        assert!(status["message"].as_str().unwrap().contains("Cancelled"));
    } else {
        assert_eq!(status["phase"], "complete", "{status}");
        assert_eq!(status["remembered"], true);
    }
    assert!(!status.to_string().contains("fixture-password"));
    assert!(!status.to_string().contains("postgresql://"));
}

#[tokio::test]
#[ignore = "requires three disposable loopback verk_test databases. See docs/cloud.md"]
async fn move_between_providers() {
    assert_eq!(
        std::env::var("VERK_TRANSFER_FIXTURE").as_deref(),
        Ok("isolated")
    );
    let url = |port| {
        format!("postgresql://verk_test:verk_test@127.0.0.1:{port}/verk_test?sslmode=disable")
    };
    for port in [25435, 25436, 25437] {
        assert!(
            !Database::open(&url(port))
                .await
                .unwrap()
                .check_schema()
                .await
                .unwrap()
        );
    }
    let (origin, _) = remote().await;
    let who = || Identity::fixture_at(origin.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let s3 = Router::new()
        .route("/{*path}", any(files))
        .with_state(Objects::default());
    tokio::spawn(async move { axum::serve(listener, s3).await.unwrap() });
    let bucket = |name: &str| Bucket {
        bucket: name.into(),
        region: "auto".into(),
        access_key: "fixture".into(),
        secret_key: "fixture-password".into(),
        endpoint: endpoint.clone(),
        path_style: true,
    };
    let dir = tempfile::tempdir().unwrap();
    let mut config = AppConfig::from_env();
    config.backups_dir = dir.path().into();
    let input = Connect {
        database_url: url(25435),
        storage_url: "s3://source".into(),
        storage: Some(bucket("source")),
        remember: true,
        recovery_key: None,
        restore_drive_key: false,
        mode: Default::default(),
        label: None,
    };
    let first = cloud::connect(config.clone(), &who(), input)
        .await
        .unwrap()
        .unwrap()
        .app;
    let key = "teams/sample/blob.bin";
    first.storage.put(key, b"contents").await.unwrap();
    // Reconstruct the immediately preceding schema only inside this new fixture.
    sqlx::raw_sql(
        "DROP FUNCTION check_transfer() CASCADE; DROP TABLE transfer_guard;
        DELETE FROM _verk_migrations WHERE version=10;",
    )
    .execute(first.db.reader())
    .await
    .unwrap();
    drop(first);
    let (first, _) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert_eq!(first.db.schema_version().await.unwrap(), 10);
    let archived = crate::backup::transfer::archives(&first);
    assert_eq!(archived.len(), 1);
    assert!(archived[0].starts_with("verk-pre-migration-"));
    assert_eq!(first.storage.get(key).await.unwrap(), b"contents");
    let plan = json!({"databaseUrl":url(25436),"remember":true});
    run(&first, who(), plan.clone(), true).await;
    assert!(first.db.is_current().await.unwrap());
    assert!(
        !Database::open(&url(25436))
            .await
            .unwrap()
            .check_schema()
            .await
            .unwrap()
    );
    run(&first, who(), plan, false).await;
    assert!(!first.db.is_current().await.unwrap());
    let (second, _) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert_eq!(second.db.connection_url(), url(25436));
    assert_eq!(second.storage.get(key).await.unwrap(), b"contents");
    run(
        &second,
        who(),
        json!({"storage":bucket("second"),"remember":true}),
        false,
    )
    .await;
    assert!(!second.db.is_current().await.unwrap());
    let (third, _) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert_eq!(third.db.connection_url(), url(25436));
    assert_eq!(third.storage.get(key).await.unwrap(), b"contents");
    let both = json!({"databaseUrl":url(25437),"storage":bucket("third"),"remember":true});
    let archive = &archived[0];
    let mut restore_plan = both.clone();
    restore_plan["archive"] = json!(archive);
    run(&third, who(), restore_plan, true).await;
    run(&third, who(), both.clone(), true).await;
    run(&third, who(), both, false).await;
    let (last, _) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert_eq!(last.db.connection_url(), url(25437));
    assert_eq!(last.storage.get(key).await.unwrap(), b"contents");
    assert_eq!(first.storage.get(key).await.unwrap(), b"contents");
    // Simulate losing the app after the source retires and before activation.
    sqlx::query("UPDATE transfer_guard SET state='pending'")
        .execute(last.db.reader())
        .await
        .unwrap();
    let pointer = third.secrets.encrypt(last.db.connection_url()).unwrap();
    sqlx::query("UPDATE transfer_guard SET destination=$1")
        .bind(pointer)
        .execute(third.db.reader())
        .await
        .unwrap();
    assert!(restore(config.clone(), &who()).await.is_err());
    let old = Connect {
        database_url: url(25436),
        storage_url: "s3://second".into(),
        storage: None,
        recovery_key: None,
        remember: false,
        restore_drive_key: false,
        mode: Default::default(),
        label: None,
    };
    assert!(cloud::connect(config.clone(), &who(), old).await.is_err());
    assert!(last.db.is_current().await.unwrap());
    assert!(
        sqlx::query_scalar::<_, bool>("SELECT destination IS NULL FROM transfer_guard")
            .fetch_one(third.db.reader())
            .await
            .unwrap()
    );
    let (recovered, session) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert_eq!(recovered.storage.get(key).await.unwrap(), b"contents");

    let id = choices(&who()).await.unwrap().remove(0).id;
    sqlx::raw_sql(r#"INSERT INTO "Workspace"(id,name,slug,"updatedAt") VALUES ('work','Work','work',1);
        INSERT INTO "Team"(id,name,slug,"workspaceId","updatedAt") VALUES ('team','Demo','demo','work',1);"#)
        .execute(recovered.db.reader()).await.unwrap();
    cloud::change_workspace(
        &recovered,
        &session,
        &who(),
        cloud::Lifecycle::Reset,
        &format!("RESET {id}"),
    )
    .await
    .unwrap();
    assert!(!recovered.db.is_current().await.unwrap());
    let (empty, token) = restore(config.clone(), &who()).await.unwrap().unwrap();
    assert!(empty.storage.get(key).await.is_err());
    assert_eq!(
        sqlx::query_scalar::<_, i64>(r#"SELECT count(*) FROM "Team""#)
            .fetch_one(empty.db.reader())
            .await
            .unwrap(),
        0
    );
    cloud::change_workspace(
        &empty,
        &token,
        &who(),
        cloud::Lifecycle::Delete,
        &format!("DELETE {id}"),
    )
    .await
    .unwrap();
    assert!(restore(config.clone(), &who()).await.unwrap().is_none());
    let fresh = |mode| Connect {
        database_url: url(25437),
        storage_url: "s3://third".into(),
        storage: Some(bucket("third")),
        mode,
        label: Some("New workspace".into()),
        remember: true,
        recovery_key: None,
        restore_drive_key: false,
    };
    assert!(
        cloud::connect(config.clone(), &who(), fresh(cloud::Mode::Existing))
            .await
            .is_err()
    );
    assert!(
        cloud::connect(config.clone(), &who(), fresh(cloud::Mode::Create))
            .await
            .unwrap()
            .unwrap()
            .remembered
            .unwrap()
    );
    let saved = choices(&who()).await.unwrap().remove(0);
    assert_ne!(saved.id, id);
    assert_eq!(saved.label, "New workspace");
    assert!(restore(config, &who()).await.unwrap().is_some());
}
