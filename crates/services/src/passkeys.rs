use crate::{
    AppConfig,
    auth::{AuthResult, create_session_for_user},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    AuthVia, DomainError, DomainResult, Principal, ms_to_iso, new_id, now_ms, random_token,
    sha256_hex,
};
use webauthn_rs::prelude::*;

fn session(p: &Principal) -> DomainResult<()> {
    if p.via != AuthVia::Session {
        return Err(DomainError::forbidden("Sign in to manage passkeys"));
    }
    Ok(())
}

fn rejected() -> DomainError {
    DomainError::unauthorized("Passkey verification failed. Start again or use your password.")
}
fn storage(_: impl std::fmt::Display) -> DomainError {
    DomainError::Internal("Passkey storage unavailable".into())
}

fn verifier(config: &AppConfig) -> DomainResult<Webauthn> {
    let origin = Url::parse(&format!("http://localhost:{}", config.port)).map_err(storage)?;
    WebauthnBuilder::new("localhost", &origin)
        .map_err(storage)?
        .rp_name("Verk")
        .build()
        .map_err(storage)
}

// Ceremony state is never sent to the client. Commit the deletion even when
// subsequent verification fails, so competing requests cannot reuse a challenge.
async fn issue(
    db: &Database,
    user: &str,
    kind: &str,
    state: impl Serialize,
    options: impl Serialize,
) -> DomainResult<Value> {
    let token = random_token(32);
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"DELETE FROM "AuthCeremony" WHERE "expiresAt" <= $1"#)
        .bind(now_ms())
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    sqlx::query(r#"INSERT INTO "AuthCeremony"(digest,kind,"userId",state,"expiresAt") VALUES ($1,$2,$3,$4,$5)"#)
        .bind(sha256_hex(&token))
        .bind(kind)
        .bind(user)
        .bind(serde_json::to_string(&state).map_err(storage)?)
        .bind(now_ms() + 120_000)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    tx.commit().await?;
    let mut response = serde_json::to_value(options).map_err(storage)?;
    response["ceremony"] = json!(token);
    Ok(response)
}

async fn take<T: DeserializeOwned>(
    db: &Database,
    token: &str,
    kind: &str,
) -> DomainResult<(String, T)> {
    let mut tx = db.begin_write().await?;
    let row: Option<(String, String, i64)> = sqlx::query_as(
        r#"DELETE FROM "AuthCeremony" WHERE digest=$1 AND kind=$2 RETURNING "userId",state,"expiresAt""#,
    )
    .bind(sha256_hex(token))
    .bind(kind)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    let (user, state, expires) = row.ok_or_else(rejected)?;
    if expires <= now_ms() {
        return Err(rejected());
    }
    Ok((user, serde_json::from_str(&state).map_err(|_| rejected())?))
}

async fn enrolled(db: &Database, user: &str) -> DomainResult<Vec<(String, Passkey)>> {
    let rows: Vec<(String, String)> = sqlx::query_as(
        r#"SELECT id,"publicKey" FROM "Passkey" WHERE "userId"=$1 AND "webauthnVersion"=1"#,
    )
    .bind(user)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    rows.into_iter()
        .map(|(id, key)| Ok((id, serde_json::from_str(&key).map_err(storage)?)))
        .collect()
}

#[derive(Deserialize)]
pub struct PasskeyRegisterFinishInput {
    ceremony: String,
    credential: RegisterPublicKeyCredential,
    name: String,
}
#[derive(Deserialize)]
pub struct PasskeyLoginFinishInput {
    ceremony: String,
    credential: PublicKeyCredential,
}

pub async fn begin_passkey_registration(
    db: &Database,
    config: &AppConfig,
    p: &Principal,
) -> DomainResult<Value> {
    session(p)?;
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "WebauthnUser"("userId",handle) VALUES($1,$2) ON CONFLICT("userId") DO NOTHING"#,
    )
    .bind(&p.user_id)
    .bind(Uuid::new_v4().to_string())
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    let handle: String =
        sqlx::query_scalar(r#"SELECT handle FROM "WebauthnUser" WHERE "userId"=$1"#)
            .bind(&p.user_id)
            .fetch_one(tx.conn())
            .await
            .map_err(storage)?;
    tx.commit().await?;
    let ids = enrolled(db, &p.user_id)
        .await?
        .into_iter()
        .map(|(_, k)| k.cred_id().clone())
        .collect();
    let (options, state) = verifier(config)?
        .start_passkey_registration(
            Uuid::parse_str(&handle).map_err(storage)?,
            &p.email,
            p.name.as_deref().unwrap_or(&p.email),
            Some(ids),
        )
        .map_err(|_| rejected())?;
    issue(db, &p.user_id, "register", state, options).await
}

pub async fn finish_passkey_registration(
    db: &Database,
    config: &AppConfig,
    p: &Principal,
    input: PasskeyRegisterFinishInput,
) -> DomainResult<PasskeySummary> {
    session(p)?;
    let (user, state) = take::<PasskeyRegistration>(db, &input.ceremony, "register").await?;
    let c = input.credential;
    if user != p.user_id || c.type_ != "public-key" || c.id != URL_SAFE_NO_PAD.encode(&c.raw_id) {
        return Err(rejected());
    }
    let name = input.name.trim().to_owned();
    if name.is_empty() || name.chars().count() > 80 {
        return Err(DomainError::validation(
            "Choose a passkey name up to 80 characters",
        ));
    }
    let key = verifier(config)?
        .finish_passkey_registration(&c, &state)
        .map_err(|_| rejected())?;
    if key.cred_id() != &c.raw_id {
        return Err(rejected());
    }
    let transports =
        serde_json::to_string(&c.response.transports.unwrap_or_default()).map_err(storage)?;
    let metadata: Credential = key.clone().into();
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let changed=sqlx::query(r#"INSERT INTO "Passkey"(id,"userId","credentialId","publicKey",counter,transports,"deviceType","backedUp",name,"createdAt","webauthnVersion") VALUES($1,$2,$3,$4,$5,$6,'webauthn',$7,$8,$9,1) ON CONFLICT("credentialId") DO NOTHING"#)
        .bind(&id).bind(user).bind(c.id).bind(serde_json::to_string(&key).map_err(storage)?)
        .bind(i64::from(metadata.counter)).bind(&transports).bind(i64::from(metadata.backup_state)).bind(&name).bind(now)
        .execute(tx.conn()).await.map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::conflict("Passkey already enrolled", None));
    }
    tx.commit().await?;
    Ok(PasskeySummary {
        id,
        needs_enrollment: false,
        name,
        device_type: "webauthn".into(),
        backed_up: metadata.backup_state,
        transports: serde_json::from_str(&transports).map_err(storage)?,
        created_at: ms_to_iso(now),
        last_used_at: None,
    })
}

pub async fn begin_passkey_login(
    db: &Database,
    config: &AppConfig,
    email: Option<&str>,
) -> DomainResult<Value> {
    let email = email.unwrap_or_default().trim().to_lowercase();
    let user: String =
        sqlx::query_scalar(r#"SELECT id FROM "User" WHERE lower(email)=$1 AND disabled=0"#)
            .bind(email)
            .fetch_optional(db.reader())
            .await
            .map_err(storage)?
            .ok_or_else(rejected)?;
    let (ids, keys): (Vec<_>, Vec<_>) = enrolled(db, &user).await?.into_iter().unzip();
    if keys.is_empty() {
        return Err(rejected());
    }
    let (options, state) = verifier(config)?
        .start_passkey_authentication(&keys)
        .map_err(|_| rejected())?;
    issue(db, &user, "login", (ids, state), options).await
}

pub async fn finish_passkey_login(
    db: &Database,
    config: &AppConfig,
    input: PasskeyLoginFinishInput,
) -> DomainResult<AuthResult> {
    let (user, (ids, state)) =
        take::<(Vec<String>, PasskeyAuthentication)>(db, &input.ceremony, "login").await?;
    let c = input.credential;
    if c.type_ != "public-key" || c.id != URL_SAFE_NO_PAD.encode(&c.raw_id) {
        return Err(rejected());
    }
    let assertion = verifier(config)?
        .finish_passkey_authentication(&c, &state)
        .map_err(|_| rejected())?;
    if !assertion.user_verified() {
        return Err(rejected());
    }
    let mut tx = db.begin_write().await?;
    let (id,encoded,counter,handle):(String,String,i64,String)=sqlx::query_as(r#"SELECT p.id,p."publicKey",p.counter,w.handle FROM "Passkey" p JOIN "WebauthnUser" w ON w."userId"=p."userId" JOIN "User" u ON u.id=p."userId" WHERE p."userId"=$1 AND p."credentialId"=$2 AND p."webauthnVersion"=1 AND u.disabled=0"#)
        .bind(&user).bind(&c.id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(rejected)?;
    let handle = Uuid::parse_str(&handle).map_err(storage)?;
    if !ids.contains(&id)
        || c.get_user_unique_id()
            .is_some_and(|v| v != handle.as_bytes())
        || !counter_valid(counter, assertion.counter())
    {
        return Err(rejected());
    }
    let mut key: Passkey = serde_json::from_str(&encoded).map_err(storage)?;
    key.update_credential(&assertion).ok_or_else(rejected)?;
    sqlx::query(r#"UPDATE "Passkey" SET "publicKey"=$1,counter=$2,"backedUp"=$3,"lastUsedAt"=$4 WHERE id=$5"#)
        .bind(serde_json::to_string(&key).map_err(storage)?)
        .bind(i64::from(assertion.counter()))
        .bind(i64::from(assertion.backup_state()))
        .bind(now_ms())
        .bind(id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    tx.commit().await?;
    create_session_for_user(db, &user).await
}

fn counter_valid(previous: i64, next: u32) -> bool {
    (previous == 0 && next == 0) || i64::from(next) > previous
}

#[test]
fn counterless_and_counting_authenticators() {
    assert!(counter_valid(0, 0));
    assert!(counter_valid(0, 1));
    assert!(counter_valid(4, 5));
    assert!(!counter_valid(4, 4));
    assert!(!counter_valid(4, 0));
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PasskeySummary {
    pub id: String,
    pub needs_enrollment: bool,
    pub name: String,
    pub device_type: String,
    pub backed_up: bool,
    pub transports: Vec<String>,
    pub created_at: String,
    pub last_used_at: Option<String>,
}

pub async fn list_passkeys(
    db: &Database,
    principal: &Principal,
) -> DomainResult<Vec<PasskeySummary>> {
    session(principal)?;
    let rows: Vec<(
        String,
        i64,
        String,
        String,
        i64,
        String,
        i64,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "webauthnVersion", "name", "deviceType", "backedUp", "transports", "createdAt", "lastUsedAt"
        FROM "Passkey"
        WHERE "userId" = $1
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(id, version, name, device_type, backed_up, transports, created_at, last_used)| {
                PasskeySummary {
                    id,
                    needs_enrollment: version != 1,
                    name,
                    device_type,
                    backed_up: backed_up != 0,
                    transports: serde_json::from_str(&transports).unwrap_or_default(),
                    created_at: ms_to_iso(created_at),
                    last_used_at: last_used.map(ms_to_iso),
                }
            },
        )
        .collect())
}

pub async fn delete_passkey(
    db: &Database,
    principal: &Principal,
    passkey_id: &str,
) -> DomainResult<()> {
    session(principal)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Passkey" WHERE "id" = $1 AND "userId" = $2"#)
        .bind(passkey_id)
        .bind(&principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Passkey not found"));
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PasskeyHandoffCreateInput {
    pub kind: String,
    pub email: Option<String>,
}

// The initiating window alone holds the WebAuthn ceremony and pickup token.
// Only public browser options and the signed answer cross the browser bridge.
// Domain-separated digests cannot be redeemed by the normal finish endpoints.
fn bridge_digest(stage: &str, token: &str) -> String {
    sha256_hex(&format!("passkey-bridge:{stage}:{token}"))
}

pub async fn create_passkey_handoff(
    db: &Database,
    config: &AppConfig,
    principal: Option<&Principal>,
    input: PasskeyHandoffCreateInput,
) -> DomainResult<Value> {
    let kind = input.kind.as_str();
    let options = match kind {
        "login" => begin_passkey_login(db, config, input.email.as_deref()).await?,
        "register" => {
            begin_passkey_registration(db, config, principal.ok_or_else(rejected)?).await?
        }
        _ => return Err(DomainError::validation("Invalid passkey operation")),
    };
    let ceremony = options["ceremony"].as_str().ok_or_else(rejected)?;
    let browser = random_token(32);
    let pickup = random_token(32);
    let mut tx = db.begin_write().await?;
    let (user, expires): (String, i64) = sqlx::query_as(
        r#"SELECT "userId","expiresAt" FROM "AuthCeremony" WHERE digest=$1 AND kind=$2"#,
    )
    .bind(sha256_hex(ceremony))
    .bind(kind)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    let pickup_hash = bridge_digest("pickup", &pickup);
    for (digest, state) in [
        (
            bridge_digest("open", &browser),
            json!({"pickup":pickup_hash,"publicKey":options["publicKey"]}),
        ),
        (pickup_hash, json!({"pending":true})),
    ] {
        sqlx::query(
            r#"INSERT INTO "AuthCeremony"(digest,kind,"userId",state,"expiresAt") VALUES($1,$2,$3,$4,$5)"#,
        )
        .bind(digest)
        .bind(kind)
        .bind(&user)
        .bind(state.to_string())
        .bind(expires)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    }
    tx.commit().await?;
    Ok(
        json!({"browserToken":browser,"pickupToken":pickup,"ceremony":ceremony,"expiresAt":ms_to_iso(expires)}),
    )
}

pub async fn consume_passkey_handoff(db: &Database, token: &str) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let (user,kind,state,expires):(String,String,String,i64)=sqlx::query_as(
        r#"DELETE FROM "AuthCeremony" WHERE digest=$1 AND "expiresAt">$2 RETURNING "userId",kind,state,"expiresAt""#)
        .bind(bridge_digest("open",token)).bind(now_ms()).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(rejected)?;
    let data: Value = serde_json::from_str(&state).map_err(storage)?;
    let answer = random_token(32);
    sqlx::query(r#"INSERT INTO "AuthCeremony"(digest,kind,"userId",state,"expiresAt") VALUES($1,$2,$3,$4,$5)"#)
        .bind(bridge_digest("answer", &answer))
        .bind(&kind)
        .bind(user)
        .bind(data["pickup"].as_str().ok_or_else(rejected)?)
        .bind(expires)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    tx.commit().await?;
    Ok(json!({"kind":kind,"publicKey":data["publicKey"],"answerToken":answer}))
}

pub async fn answer_passkey_handoff(
    db: &Database,
    token: &str,
    credential: &Value,
) -> DomainResult<Value> {
    if !credential.is_null() && (!credential.is_object() || credential.to_string().len() > 131072) {
        return Err(rejected());
    }
    let mut tx = db.begin_write().await?;
    let pickup: String = sqlx::query_scalar(
        r#"DELETE FROM "AuthCeremony" WHERE digest=$1 AND "expiresAt">$2 RETURNING state"#,
    )
    .bind(bridge_digest("answer", token))
    .bind(now_ms())
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(rejected)?;
    let changed =
        sqlx::query(r#"UPDATE "AuthCeremony" SET state=$1 WHERE digest=$2 AND "expiresAt">$3"#)
            .bind(json!({"pending":false,"credential":credential}).to_string())
            .bind(pickup)
            .bind(now_ms())
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(rejected());
    }
    tx.commit().await?;
    Ok(json!({"ok":true}))
}

pub async fn pickup_passkey_handoff(db: &Database, token: &str) -> DomainResult<Value> {
    let digest = bridge_digest("pickup", token);
    let state: String = sqlx::query_scalar(
        r#"SELECT state FROM "AuthCeremony" WHERE digest=$1 AND "expiresAt">$2"#,
    )
    .bind(&digest)
    .bind(now_ms())
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?
    .ok_or_else(rejected)?;
    let data: Value = serde_json::from_str(&state).map_err(storage)?;
    if data["pending"] == true {
        return Ok(data);
    }
    let mut tx = db.begin_write().await?;
    let changed = sqlx::query(r#"DELETE FROM "AuthCeremony" WHERE digest=$1 AND "expiresAt">$2"#)
        .bind(digest)
        .bind(now_ms())
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(rejected());
    }
    tx.commit().await?;
    Ok(data)
}
