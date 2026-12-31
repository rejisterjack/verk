use super::*;
mod migration;
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    routing::{any, get, patch, post},
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

#[test]
fn encrypted_connection_is_bound_to_account_installation_and_version() {
    let key = "a".repeat(64);
    let seal = || {
        Envelope::seal(
            Connection {
                database_url: "postgresql://someone:private@database.example.test/verk".into(),
                bucket: "file-bucket".into(),
                label: None,
            },
            &SecretStore::from_secret(key.clone()),
            "owner",
            "workspace".into(),
            1,
        )
        .unwrap()
    };
    let mut profile = seal();
    assert_ne!(profile.ciphertext, seal().ciphertext);
    let encoded = serde_json::to_string(&profile).unwrap();
    for secret in [
        "someone",
        "private",
        "database.example.test",
        "file-bucket",
        "owner",
        key.as_str(),
    ] {
        assert!(!encoded.contains(secret));
    }
    assert!(profile.open("owner", key.clone()).is_ok());
    assert!(profile.open("another", key.clone()).is_err());
    assert!(profile.open("owner", "b".repeat(64)).is_err());
    profile.installation_id.push('x');
    assert!(profile.open("owner", key.clone()).is_err());
    profile = seal();
    profile.key_version += 1;
    assert!(profile.open("owner", key.clone()).is_err());
    profile = seal();
    profile.format_version += 1;
    assert!(profile.open("owner", key.clone()).is_err());
    profile = seal();
    profile.ciphertext.replace_range(3..7, "AAAA");
    assert!(profile.open("owner", key).is_err());
}

#[test]
fn old_clients_do_not_opt_in() {
    let input: Connect =
        serde_json::from_value(json!({"databaseUrl":"url","storageUrl":"s3://files"})).unwrap();
    assert!(!input.remember && !input.restore_drive_key);
}

#[derive(Default)]
struct Remote {
    files: HashMap<String, (String, Value)>,
    object: Vec<u8>,
    fail: bool,
    block_delete: bool,
}
type Shared = Arc<Mutex<Remote>>;

async fn list(
    State(remote): State<Shared>,
    Query(q): Query<HashMap<String, String>>,
    headers: HeaderMap,
) -> Result<Json<Value>, (StatusCode, &'static str)> {
    assert_eq!(headers["authorization"], "Bearer fixture");
    assert_eq!(q["spaces"], "appDataFolder");
    let remote = remote.lock().unwrap();
    if remote.fail {
        return Err((StatusCode::FORBIDDEN, "provider-secret"));
    }
    let files: Vec<_> = remote
        .files
        .iter()
        .filter(|(_, (name, _))| {
            q["q"] == format!("name = '{name}' and trashed = false")
                || (q["q"] == "name contains 'verk-connection' and trashed = false"
                    && name.starts_with("verk-connection"))
        })
        .map(|(id, (name, _))| json!({"id":id,"name":name}))
        .collect();
    Ok(Json(json!({"files":files})))
}

async fn create(State(remote): State<Shared>, headers: HeaderMap, body: String) -> Json<Value> {
    assert!(
        headers["content-type"]
            .to_str()
            .unwrap()
            .starts_with("multipart/related; boundary=")
    );
    let mut parts = body
        .lines()
        .filter(|line| line.starts_with('{'))
        .map(|line| serde_json::from_str::<Value>(line).unwrap());
    let metadata = parts.next().unwrap();
    assert_eq!(metadata["parents"], json!(["appDataFolder"]));
    let id = verk_domain::new_id();
    remote.lock().unwrap().files.insert(
        id.clone(),
        (
            metadata["name"].as_str().unwrap().into(),
            parts.next().unwrap(),
        ),
    );
    Json(json!({"id":id}))
}

async fn update(
    State(s): State<Shared>,
    Path(id): Path<String>,
    Json(value): Json<Value>,
) -> Json<Value> {
    s.lock().unwrap().files.get_mut(&id).unwrap().1 = value;
    Json(json!({"id":id}))
}

async fn download(State(s): State<Shared>, Path(id): Path<String>) -> Json<Value> {
    Json(s.lock().unwrap().files[&id].1.clone())
}

async fn remove(State(s): State<Shared>, Path(id): Path<String>) -> StatusCode {
    s.lock().unwrap().files.remove(&id);
    StatusCode::NO_CONTENT
}

async fn object(
    State(s): State<Shared>,
    method: axum::http::Method,
    body: axum::body::Bytes,
) -> impl axum::response::IntoResponse {
    let mut remote = s.lock().unwrap();
    let mut response = vec![];
    match method.as_str() {
        "PUT" => remote.object = body.to_vec(),
        "GET" => response = remote.object.clone(),
        "DELETE" if remote.block_delete => {
            return (
                StatusCode::FORBIDDEN,
                [("etag", ""), ("last-modified", "")],
                vec![],
            );
        }
        "DELETE" => remote.object.clear(),
        _ => panic!("unexpected S3 operation"),
    }
    (
        StatusCode::OK,
        [
            ("etag", "\"fixture\""),
            ("last-modified", "Wed, 21 Oct 2015 07:28:00 GMT"),
        ],
        response,
    )
}

async fn remote() -> (String, Shared) {
    let state = Shared::default();
    let app = Router::new()
        .route("/drive/v3/files", get(list))
        .route("/upload/drive/v3/files", post(create))
        .route("/upload/drive/v3/files/{id}", patch(update))
        .route("/drive/v3/files/{id}", get(download).delete(remove))
        .route("/fixture-bucket/{*key}", any(object))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (origin, state)
}

#[tokio::test]
async fn drive_errors_duplicates_and_removal_preserve_key() {
    let (origin, remote) = remote().await;
    let owner = Identity::fixture_at(origin);
    assert!(lookup(&owner).await.unwrap().is_none());
    let key = owner.key("installation", 1, true).await.unwrap();
    let data = json!({"formatVersion":1,"installationId":"installation","keyVersion":1,"ciphertext":"broken"});
    owner.put_profile(LEGACY, &data.to_string()).await.unwrap();
    assert!(lookup(&owner).await.is_err());
    remote
        .lock()
        .unwrap()
        .files
        .insert("duplicate".into(), ("verk-connection.json".into(), data));
    assert!(owner.profile::<Value>().await.is_err());
    assert!(owner.put_profile(LEGACY, "{}").await.is_err());
    remote.lock().unwrap().fail = true;
    let error = owner.profile::<Value>().await.unwrap_err();
    assert!(!error.to_string().contains("provider-secret"));
    assert!(forget(&owner, "installation").await.is_err());
    remote.lock().unwrap().fail = false;
    forget(&owner, "installation").await.unwrap();
    forget(&owner, "installation").await.unwrap();
    assert_eq!(remote.lock().unwrap().files.len(), 1);
    assert_eq!(owner.key("installation", 1, false).await.unwrap(), key);
}

#[tokio::test]
async fn two_devices_restore_existing_installation_without_reentering_credentials() {
    let (origin, remote) = remote().await;
    let owner = Identity::fixture_at(origin.clone());
    let db = Database::isolated_test().await.unwrap();
    let config = AppConfig::from_env();
    let input = Connect {
        database_url: db.connection_url().into(),
        storage_url: "s3://fixture-bucket".into(),
        storage: Some(Bucket {
            bucket: "fixture-bucket".into(),
            region: "auto".into(),
            endpoint: origin.clone(),
            access_key: "access-fixture".into(),
            secret_key: "secret-fixture".into(),
            path_style: true,
        }),
        recovery_key: None,
        remember: false,
        restore_drive_key: false,
        mode: Default::default(),
        label: None,
    };
    let super::super::Connected {
        app: first,
        token: session,
        ..
    } = connect_db(config.clone(), &owner, input, db.clone(), None)
        .await
        .unwrap()
        .unwrap();
    assert!(lookup(&owner).await.unwrap().is_none());
    remember(&db, &owner).await.unwrap();
    let before = owner.profile::<Value>().await.unwrap().unwrap();
    remember(&db, &owner).await.unwrap();
    let after = owner.profile::<Value>().await.unwrap().unwrap();
    assert_ne!(before, after);
    assert_eq!(remote.lock().unwrap().files.len(), 2);
    for secret in [
        "fixture-bucket",
        "access-fixture",
        "secret-fixture",
        db.connection_url(),
        &session,
    ] {
        assert!(!after.to_string().contains(secret));
    }
    let mut other = Identity::fixture_at(origin.clone());
    other.sub = "other-owner".into();
    assert!(lookup(&other).await.is_err());
    assert!(remember(&db, &other).await.is_err());
    assert!(
        manage_profile(&first, "wrong-user", &owner, ProfileChange::Remove)
            .await
            .is_err()
    );
    let second = Identity::fixture_at(origin);
    let (request, id, version) = lookup(&second).await.unwrap().unwrap();
    assert!(request.storage.is_none() && request.database_url == db.connection_url());
    assert!(
        connect_db(
            config.clone(),
            &second,
            request,
            db.clone(),
            Some(("wrong", version))
        )
        .await
        .is_err()
    );
    let (request, _, _) = lookup(&second).await.unwrap().unwrap();
    let super::super::Connected {
        app: reopened,
        token: new_session,
        ..
    } = connect_db(config, &second, request, db.clone(), Some((&id, version)))
        .await
        .unwrap()
        .unwrap();
    assert_ne!(session, new_session);
    use crate::auth::{authenticate_bearer, authenticate_session};
    assert!(authenticate_session(&first.db, &new_session).await.is_err());
    assert!(authenticate_session(&reopened.db, &session).await.is_err());
    assert!(authenticate_bearer(&reopened.db, &session).await.is_err());
    assert!(
        authenticate_session(&reopened.db, &new_session)
            .await
            .is_ok()
    );
    first.db.invalidate_session();
    assert!(authenticate_session(&first.db, &session).await.is_err());
    let principal = crate::auth::authenticate_session(&db, &new_session)
        .await
        .unwrap();
    let rotate = |secret_key: &str| ProfileChange::RotateStorage {
        access_key: "next-access".into(),
        secret_key: secret_key.into(),
    };
    assert!(
        manage_profile(&first, &principal.user_id, &owner, rotate(""))
            .await
            .is_err()
    );
    manage_profile(&first, &principal.user_id, &owner, rotate("next-secret"))
        .await
        .unwrap();
    let encrypted: String = sqlx::query_scalar("SELECT storage FROM installation")
        .fetch_one(db.reader())
        .await
        .unwrap();
    let settings: Bucket =
        serde_json::from_str(&first.secrets.decrypt(&encrypted).unwrap()).unwrap();
    assert_eq!(settings.secret_key, "next-secret");
    assert_eq!(settings.access_key, "next-access");
    assert_eq!(settings.bucket, "fixture-bucket");
    assert_eq!(owner.profile::<Value>().await.unwrap().unwrap(), after);
    manage_profile(&first, &principal.user_id, &owner, ProfileChange::Remove)
        .await
        .unwrap();
    assert!(lookup(&second).await.unwrap().is_none());
    let key = second.key(&id, version, false).await.unwrap();
    let (new_origin, drive) = self::remote().await;
    let new_client = Identity::fixture_at(new_origin);
    let recover = |secret: &str, remember, restore_drive_key| Connect {
        database_url: db.connection_url().into(),
        storage_url: "s3://fixture-bucket".into(),
        storage: None,
        recovery_key: Some(secret.into()),
        remember,
        restore_drive_key,
        mode: Default::default(),
        label: None,
    };
    let login = |request| {
        connect_db(
            AppConfig::from_env(),
            &new_client,
            request,
            db.clone(),
            None,
        )
    };
    assert!(login(recover(&key, false, true)).await.is_err());
    assert!(login(recover(&"b".repeat(64), true, true)).await.is_err());
    assert_eq!(
        login(recover(&key, true, false))
            .await
            .unwrap()
            .unwrap()
            .remembered,
        Some(false)
    );
    assert!(drive.lock().unwrap().files.is_empty());
    assert_eq!(
        login(recover(&key, true, true))
            .await
            .unwrap()
            .unwrap()
            .remembered,
        Some(true)
    );
    let (saved, saved_id, saved_version) = lookup(&new_client).await.unwrap().unwrap();
    assert_eq!(saved_id, id);
    assert_eq!(saved_version, version);
    assert!(login(saved).await.unwrap().is_some());
    assert_eq!(drive.lock().unwrap().files.len(), 2);
    let previous = new_client.profile::<Value>().await.unwrap();
    for (_, value) in drive.lock().unwrap().files.values_mut() {
        if value.get("workspaceKey").is_some() {
            value["workspaceKey"] = json!("c".repeat(64));
        }
    }
    assert_eq!(
        login(recover(&key, true, true))
            .await
            .unwrap()
            .unwrap()
            .remembered,
        Some(false)
    );
    assert_eq!(new_client.profile::<Value>().await.unwrap(), previous);
    assert_eq!(
        new_client.key(&id, version, false).await.unwrap(),
        "c".repeat(64)
    );
}

async fn workspace(
    origin: &str,
    owner: &Identity,
    label: &str,
    config: AppConfig,
) -> super::super::Connected {
    let db = Database::isolated_test().await.unwrap();
    let req = Connect {
        database_url: db.connection_url().into(),
        storage_url: "s3://fixture-bucket".into(),
        storage: Some(Bucket {
            bucket: "fixture-bucket".into(),
            region: "auto".into(),
            endpoint: origin.into(),
            access_key: "fixture".into(),
            secret_key: "fixture".into(),
            path_style: true,
        }),
        recovery_key: None,
        remember: true,
        restore_drive_key: false,
        mode: super::super::Mode::Create,
        label: Some(label.into()),
    };
    connect_db(config, owner, req, db, None)
        .await
        .unwrap()
        .unwrap()
}

#[tokio::test]
async fn multi_workspace_legacy_selection_and_scoped_removal() {
    let (origin, state) = remote().await;
    let owner = Identity::fixture_at(origin.clone());
    let first = workspace(&origin, &owner, "Agency", AppConfig::from_env()).await;
    let (_, first_id, _) = lookup(&owner).await.unwrap().unwrap();
    for (name, _) in state.lock().unwrap().files.values_mut() {
        if name.starts_with("verk-connection-") {
            *name = LEGACY.into();
        }
    }
    let second = workspace(&origin, &owner, "Personal", AppConfig::from_env()).await;
    assert_eq!(second.remembered, Some(true));
    assert!(lookup(&owner).await.is_err());
    let list = choices(&owner).await.unwrap();
    assert_eq!(
        list.iter().map(|v| v.label.as_str()).collect::<Vec<_>>(),
        ["Agency", "Personal"]
    );
    let view = serde_json::to_string(&list).unwrap();
    assert!(
        !view.contains("postgres")
            && !view.contains("fixture-bucket")
            && !view.contains("ciphertext")
    );
    assert!(!format!("{:?}", state.lock().unwrap().files).contains("Agency"));
    assert_eq!(list[0].id, first_id);
    let entries = catalog(&owner).await.unwrap();
    let (mut request, id, version) = unlock(&owner, &entries[&first_id]).await.unwrap();
    request.mode = super::super::Mode::Create;
    assert!(
        connect_db(
            AppConfig::from_env(),
            &owner,
            request,
            first.app.db.clone(),
            None
        )
        .await
        .is_err()
    );
    let (request, _, _) = unlock(&owner, &entries[&first_id]).await.unwrap();
    assert!(
        connect_db(
            AppConfig::from_env(),
            &owner,
            request,
            second.app.db.clone(),
            Some((&id, version))
        )
        .await
        .is_err()
    );
    forget(&owner, &first_id).await.unwrap();
    assert_eq!(lookup(&owner).await.unwrap().unwrap().1, list[1].id);
    assert!(owner.key(&first_id, 1, false).await.is_ok());
}

#[tokio::test]
async fn reset_and_delete_require_the_owner_backup_and_exact_target() {
    use crate::cloud::{Lifecycle, change_workspace};
    for action in [Lifecycle::Reset, Lifecycle::Delete] {
        let (origin, state) = remote().await;
        let owner = Identity::fixture_at(origin.clone());
        let dir = tempfile::tempdir().unwrap();
        let mut config = AppConfig::from_env();
        config.backups_dir = dir.path().join("backups");
        let connected = workspace(&origin, &owner, "Lifecycle", config).await;
        let app = &connected.app;
        let token = &connected.token;
        let id = choices(&owner).await.unwrap().remove(0).id;
        let confirmation = format!(
            "{} {id}",
            if action == Lifecycle::Reset {
                "RESET"
            } else {
                "DELETE"
            }
        );
        let user = crate::auth::authenticate_session(&app.db, token)
            .await
            .unwrap()
            .user_id;
        assert!(
            crate::cloud::is_workspace_owner(app, &owner.sub, &user)
                .await
                .unwrap()
        );
        assert!(
            !crate::cloud::is_workspace_owner(app, &owner.sub, "other-session")
                .await
                .unwrap()
        );
        let mut other = Identity::fixture_at(origin);
        other.sub = "another".into();
        assert!(
            !crate::cloud::is_workspace_owner(app, &other.sub, &user)
                .await
                .unwrap()
        );
        app.storage
            .put("teams/test/file.bin", b"original")
            .await
            .unwrap();
        assert!(
            change_workspace(app, token, &other, action, &confirmation)
                .await
                .is_err()
        );
        assert!(
            change_workspace(app, token, &owner, action, "wrong")
                .await
                .is_err()
        );
        assert!(
            change_workspace(app, "wrong", &owner, action, &confirmation)
                .await
                .is_err()
        );
        std::fs::write(&app.config.backups_dir, b"blocked").unwrap();
        assert!(
            change_workspace(app, token, &owner, action, &confirmation)
                .await
                .is_err()
        );
        std::fs::remove_file(&app.config.backups_dir).unwrap();
        assert_eq!(
            app.storage.get("teams/test/file.bin").await.unwrap(),
            b"original"
        );
        sqlx::query("CREATE TABLE unrelated (id text)")
            .execute(app.db.reader())
            .await
            .unwrap();
        assert!(
            change_workspace(app, token, &owner, action, &confirmation)
                .await
                .is_err()
        );
        sqlx::query("DROP TABLE unrelated")
            .execute(app.db.reader())
            .await
            .unwrap();
        assert_eq!(
            app.storage.get("teams/test/file.bin").await.unwrap(),
            b"original"
        );
        let name = change_workspace(app, token, &owner, action, &confirmation)
            .await
            .unwrap();
        assert!(app.config.backups_dir.join(name).is_file());
        assert!(state.lock().unwrap().object.is_empty());
        assert!(!app.db.is_current().await.unwrap());
        let counts:(i64,i64,i64,i64)=sqlx::query_as(r#"SELECT (SELECT count(*) FROM "User"),(SELECT count(*) FROM "Session"),(SELECT count(*) FROM objects),(SELECT count(*) FROM installation)"#).fetch_one(app.db.reader()).await.unwrap();
        let keep = i64::from(action == Lifecycle::Reset);
        assert_eq!(counts, (keep, 0, 0, keep));
        assert_eq!(choices(&owner).await.unwrap().len(), keep as usize);
        assert!(owner.key(&id, 1, false).await.is_ok());
        assert!(
            change_workspace(app, token, &owner, action, &confirmation)
                .await
                .is_err()
        );
    }
}

#[tokio::test]
async fn interrupted_deletion_is_fenced_and_retried_with_the_original_key() {
    let (origin, state) = remote().await;
    let owner = Identity::fixture_at(origin.clone());
    let dir = tempfile::tempdir().unwrap();
    let mut config = AppConfig::from_env();
    config.backups_dir = dir.path().to_owned();
    let connected = workspace(&origin, &owner, "Pending", config).await;
    let app = &connected.app;
    let id = choices(&owner).await.unwrap().remove(0).id;
    app.storage
        .put("teams/test/file.bin", b"pending")
        .await
        .unwrap();
    state.lock().unwrap().block_delete = true;
    assert!(
        crate::cloud::change_workspace(
            app,
            &connected.token,
            &owner,
            crate::cloud::Lifecycle::Delete,
            &format!("DELETE {id}")
        )
        .await
        .is_err()
    );
    assert!(!app.db.is_current().await.unwrap());
    assert!(
        app.storage
            .put("teams/test/other.bin", b"blocked")
            .await
            .is_err()
    );
    assert_eq!(choices(&owner).await.unwrap().len(), 1);
    assert_eq!(state.lock().unwrap().object, b"pending");
    for blocked in [true, false] {
        state.lock().unwrap().block_delete = blocked;
        let (req, _, _) = lookup(&owner).await.unwrap().unwrap();
        let result = connect_db(AppConfig::from_env(), &owner, req, app.db.clone(), None).await;
        if blocked {
            assert!(matches!(
                result,
                Err(verk_domain::DomainError::CleanupPending)
            ));
            assert_eq!(choices(&owner).await.unwrap().len(), 1);
        } else {
            assert!(matches!(
                result,
                Err(verk_domain::DomainError::WorkspaceDeleted)
            ));
        }
    }
    assert!(state.lock().unwrap().object.is_empty());
    assert!(choices(&owner).await.unwrap().is_empty());
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM installation")
            .fetch_one(app.db.reader())
            .await
            .unwrap(),
        0
    );
}
