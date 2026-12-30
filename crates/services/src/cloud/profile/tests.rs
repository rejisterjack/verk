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
        .filter(|(_, (name, _))| q["q"] == format!("name = '{name}' and trashed = false"))
        .map(|(id, _)| json!({"id":id}))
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
        "DELETE" => remote.object.clear(),
        _ => panic!("unexpected S3 operation"),
    }
    (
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
    owner.put_profile(&data.to_string()).await.unwrap();
    assert!(lookup(&owner).await.is_err());
    remote
        .lock()
        .unwrap()
        .files
        .insert("duplicate".into(), ("verk-connection.json".into(), data));
    assert!(owner.profile::<Value>().await.is_err());
    assert!(owner.put_profile("{}").await.is_err());
    remote.lock().unwrap().fail = true;
    let error = owner.profile::<Value>().await.unwrap_err();
    assert!(!error.to_string().contains("provider-secret"));
    assert!(owner.remove_profile().await.is_err());
    remote.lock().unwrap().fail = false;
    owner.remove_profile().await.unwrap();
    owner.remove_profile().await.unwrap();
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
