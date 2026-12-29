//! Loopback bootstrap. Setup requests require a capability delivered to the launching window.
use crate::extractors::{ApiResult, build_session_cookie, require_session};
use axum::{
    Json, Router,
    extract::{Query, Request, State, WebSocketUpgrade, ws::Message},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::sync::{Arc, LazyLock, OnceLock};
use tokio::sync::{Mutex, broadcast};
use tower::ServiceExt;
use tower_http::services::{ServeDir, ServeFile};
use verk_domain::{DomainError, constant_time_eq, random_token};
use verk_services::{
    AppConfig, AppServices, cloud,
    google::{Identity, Pending},
};

static CHANGES: LazyLock<broadcast::Sender<()>> = LazyLock::new(|| broadcast::channel(16).0);
pub fn subscribe() -> broadcast::Receiver<()> {
    CHANGES.subscribe()
}
pub async fn listen(app: AppServices) {
    loop {
        let options = app.db.reader().connect_options();
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(1)
            .connect_lazy_with((*options).clone());
        if let Ok(mut listener) = sqlx::postgres::PgListener::connect_with(&pool).await
            && listener.listen("verk_changes").await.is_ok()
        {
            let _ = CHANGES.send(());
            while let Ok(Some(_)) = listener.try_recv().await {
                let _ = CHANGES.send(());
            }
        }
        tokio::time::sleep(std::time::Duration::from_secs(3)).await;
    }
}
pub async fn events(
    State(app): State<AppServices>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> ApiResult<Response> {
    require_session(&app, &headers).await?;
    Ok(ws.on_upgrade(move|mut socket|async move{
        let mut feed=subscribe();
        let mut ticker=tokio::time::interval(std::time::Duration::from_secs(60));
        loop{
            tokio::select!{
                _=feed.recv()=>{},
                _=ticker.tick()=>{},
                frame=socket.recv()=>match frame{None|Some(Err(_))|Some(Ok(Message::Close(_)))=>break,_=>continue}
            }
            if require_session(&app,&headers).await.is_err()||socket.send(Message::Text("refresh".into())).await.is_err(){break}
        }
    }))
}
#[derive(Default)]
struct Login {
    pending: Option<Pending>,
    attempt: String,
    identity: Option<Identity>,
    failed: bool,
}
struct Active {
    router: Router,
    workers: Mutex<Option<crate::Workers>>,
}
#[derive(Clone)]
pub struct Setup {
    pub config: AppConfig,
    pub app: Arc<OnceLock<AppServices>>,
    ticket: String,
    login: Arc<Mutex<Login>>,
    active: Arc<OnceLock<Active>>,
    gate: Arc<Mutex<()>>,
}
impl Setup {
    pub fn new(config: AppConfig) -> Self {
        Self {
            config,
            app: Default::default(),
            ticket: random_token(32),
            login: Default::default(),
            active: Default::default(),
            gate: Default::default(),
        }
    }
    pub fn fragment(&self) -> String {
        format!("#verk-setup={}", self.ticket)
    }
    fn authorize(&self, h: &HeaderMap) -> ApiResult<()> {
        let token = h
            .get("x-verk-setup")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if !constant_time_eq(self.ticket.as_bytes(), token.as_bytes()) {
            return Err(DomainError::forbidden("Use the launching Verk window for setup.").into());
        }
        Ok(())
    }
    fn activate(
        &self,
        app: AppServices,
        token: String,
        saved: bool,
        remembered: Option<bool>,
    ) -> ApiResult<Response> {
        if self.app.set(app.clone()).is_err() {
            return Err(DomainError::conflict("Already connected", None).into());
        }
        let mut ready = crate::build_router(app.clone());
        ready = ready.layer(axum::middleware::from_fn(personal_auth));
        let _ = self.active.set(Active {
            router: ready,
            workers: Mutex::new(Some(crate::start_workers(app))),
        });
        let mut response =
            Json(json!({"ready":true,"saved":saved,"remembered":remembered})).into_response();
        response
            .headers_mut()
            .insert(header::SET_COOKIE, build_session_cookie(&token, 30 * 86400));
        Ok(response)
    }
    pub async fn serve(
        self,
        listener: tokio::net::TcpListener,
        shutdown: impl std::future::Future<Output = ()> + Send + 'static,
    ) -> anyhow::Result<()> {
        anyhow::ensure!(
            listener.local_addr()?.to_string() == "127.0.0.1:23817",
            "Invalid local server address"
        );
        let router = Router::new()
            .route("/api/setup/status", get(status))
            .route("/api/setup/google", post(start))
            .route("/api/setup/callback", get(callback))
            .route("/api/setup/connect", post(connect))
            .route("/api/setup/restore", post(restore))
            .route("/api/setup/profile", post(profile))
            .route("/api/setup/resume", post(resume))
            .route("/api/setup/disconnect", post(disconnect))
            .route("/api/setup/infrastructure", get(infrastructure))
            .fallback(forward)
            .with_state(self)
            .layer(axum::extract::DefaultBodyLimit::max(32 * 1024 * 1024))
            .layer(axum::middleware::from_fn(
                crate::middleware::local_security_middleware,
            ));
        axum::serve(listener, router)
            .with_graceful_shutdown(shutdown)
            .await?;
        Ok(())
    }
}
pub async fn personal_auth(req: Request, next: axum::middleware::Next) -> Response {
    let path = req.uri().path();
    if path.starts_with("/api/auth/") && !matches!(path, "/api/auth/logout" | "/api/auth/me") {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(req).await
}
async fn forward(State(s): State<Setup>, req: Request) -> Response {
    if let Some(active) = s.active.get() {
        return active.router.clone().oneshot(req).await.unwrap();
    }
    if req.uri().path() == "/api/health" && req.method() == axum::http::Method::GET {
        return Json(json!({"ok":true, "runtime":"verk-desktop-rust", "version":env!("CARGO_PKG_VERSION"), "state":"setup"})).into_response();
    }
    if req.uri().path().starts_with("/api/") {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    if let Some(dir) = &s.config.ui_dist_dir {
        return ServeDir::new(dir)
            .not_found_service(ServeFile::new(dir.join("index.html")))
            .oneshot(req)
            .await
            .unwrap()
            .into_response();
    }
    StatusCode::NOT_FOUND.into_response()
}
async fn status(State(s): State<Setup>, h: HeaderMap) -> Json<Value> {
    if s.active.get().is_some() {
        if s.authorize(&h).is_err() {
            return Json(json!({"ready":true}));
        }
        let login = s.login.lock().await;
        return Json(
            json!({"ready":true,"verified":login.identity.as_ref().is_some_and(Identity::valid),"failed":login.failed}),
        );
    }
    if s.authorize(&h).is_err() {
        return Json(json!({"needsDesktop":true}));
    }
    let login = s.login.lock().await;
    let saved = std::env::var("VERK_DISABLE_RESUME").as_deref() != Ok("1") && cloud::saved();
    Json(
        json!({"ready":false,"saved":saved,"email":login.identity.as_ref().filter(|i|i.valid()).map(|i|&i.email),"failed":login.failed}),
    )
}
async fn start(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    if let Some(app) = s.app.get() {
        require_session(app, &h).await?;
    }
    let (pending, url) = Pending::start()?;
    let attempt = random_token(16);
    *s.login.lock().await = Login {
        pending: Some(pending),
        attempt: attempt.clone(),
        ..Default::default()
    };
    // Discard abandoned attempts and short-lived Drive tokens even on an idle desktop.
    let login = Arc::downgrade(&s.login);
    let current = attempt.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(26 * 60)).await;
        if let Some(login) = login.upgrade() {
            let mut login = login.lock().await;
            if login.attempt == current {
                *login = Login::default();
            }
        }
    });
    Ok(Json(json!({"url":url,"attempt":attempt})))
}
#[derive(Deserialize)]
struct Callback {
    state: String,
    code: Option<String>,
}
async fn callback(State(s): State<Setup>, Query(q): Query<Callback>) -> Response {
    let mut login = s.login.lock().await;
    if !login.pending.as_ref().is_some_and(|p| p.matches(&q.state)) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let pending = login.pending.take().unwrap();
    if let Some(code) = q.code
        && let Ok(identity) = pending.finish(code).await
    {
        login.identity = Some(identity);
        return "Signed in. You can close this tab and return to Verk.".into_response();
    }
    login.failed = true;
    "Google sign-in failed. Return to Verk and try again.".into_response()
}
async fn resume(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if s.active.get().is_some() {
        return Ok(Json(json!({"ready":true})).into_response());
    }
    let (app, token) = cloud::reopen(s.config.clone()).await?;
    *s.login.lock().await = Login::default();
    s.activate(app, token, true, None)
}
async fn connect(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(input): Json<cloud::Connect>,
) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if s.active.get().is_some() {
        return Err(DomainError::conflict("Already connected", None).into());
    }
    let mut login = s.login.lock().await;
    let who = login
        .identity
        .as_ref()
        .ok_or_else(|| DomainError::unauthorized("Sign in with Google first."))?;
    let remember = input.remember;
    match cloud::connect(s.config.clone(), who, input).await? {
        None => Ok(Json(json!({"authorizeStorage":true})).into_response()),
        Some((app, token, saved)) => {
            // Saving is optional. A Drive failure must not strand a working installation.
            let remembered = if remember {
                Some(cloud::remember(&app.db, who).await.is_ok())
            } else {
                None
            };
            *login = Login::default();
            s.activate(app, token, saved, remembered)
        }
    }
}
async fn restore(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if s.active.get().is_some() {
        return Ok(Json(json!({"ready":true})).into_response());
    }
    let mut login = s.login.lock().await;
    let who = login
        .identity
        .as_ref()
        .filter(|who| who.valid())
        .ok_or_else(|| DomainError::unauthorized("Sign in with Google first."))?;
    match cloud::restore(s.config.clone(), who).await {
        Ok(Some((app, token, saved))) => {
            *login = Login::default();
            s.activate(app, token, saved, None)
        }
        Ok(None) => Ok(Json(json!({"manual":true})).into_response()),
        Err(_) => Err(DomainError::Unavailable(
            "Could not restore the saved connection. Retry Google sign-in or enter the connection details manually.".into()).into()),
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum ProfileAction {
    Save {
        attempt: String,
        #[serde(rename = "databaseUrl")]
        database_url: Option<String>,
    },
    Remove {
        attempt: String,
    },
    RotateStorage {
        attempt: String,
        #[serde(rename = "accessKey")]
        access_key: String,
        #[serde(rename = "secretKey")]
        secret_key: String,
    },
    Cancel {
        attempt: String,
    },
    RemoveDuringSetup,
}

async fn profile(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(action): Json<ProfileAction>,
) -> ApiResult<StatusCode> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    let mut login = s.login.lock().await;
    let expired = || DomainError::unauthorized("Sign in with Google again.");
    if let ProfileAction::Cancel { ref attempt } = action {
        if *attempt == login.attempt {
            *login = Login::default();
        }
        return Ok(StatusCode::NO_CONTENT);
    }
    if matches!(action, ProfileAction::RemoveDuringSetup) && s.app.get().is_none() {
        let who = login
            .identity
            .as_ref()
            .filter(|who| who.valid())
            .ok_or_else(expired)?;
        who.remove_profile().await?;
        return Ok(StatusCode::NO_CONTENT);
    }
    let app = s.app.get().ok_or_else(expired)?;
    let user = require_session(app, &h).await?.principal.user_id;
    let (attempt, change) = match action {
        ProfileAction::Save {
            attempt,
            database_url,
        } => (attempt, cloud::ProfileChange::Save(database_url)),
        ProfileAction::Remove { attempt } => (attempt, cloud::ProfileChange::Remove),
        ProfileAction::RotateStorage {
            attempt,
            access_key,
            secret_key,
        } => (
            attempt,
            cloud::ProfileChange::RotateStorage {
                access_key,
                secret_key,
            },
        ),
        ProfileAction::RemoveDuringSetup | ProfileAction::Cancel { .. } => {
            return Err(expired().into());
        }
    };
    if attempt != login.attempt {
        return Err(expired().into());
    }
    let who = login
        .identity
        .take()
        .filter(|who| who.valid())
        .ok_or_else(expired)?;
    cloud::manage_profile(app, &user, &who, change).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn disconnect(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    *s.login.lock().await = Login::default();
    cloud::forget()?;
    if let Some(active) = s.active.get() {
        active.workers.lock().await.take();
    }
    if let Some(app) = s.app.get() {
        if let Some(token) = crate::extractors::extract_session_cookie(&h) {
            let _ = verk_services::auth::logout_session(&app.db, &token).await;
        }
        app.db.reader().close().await;
    }
    let mut out = StatusCode::NO_CONTENT.into_response();
    out.headers_mut()
        .insert(header::SET_COOKIE, build_session_cookie("", 0));
    Ok(out)
}

async fn infrastructure(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let app = s
        .app
        .get()
        .ok_or_else(|| DomainError::Unavailable("Sign in first.".into()))?;
    require_session(app, &h).await?;
    let start = std::time::Instant::now();
    let (version, bucket): (String, String) = sqlx::query_as(
        "SELECT current_setting('server_version'),bucket FROM installation WHERE ready",
    )
    .fetch_one(app.db.reader())
    .await
    .map_err(|_| DomainError::Unavailable("Database disconnected".into()))?;
    Ok(Json(
        json!({"version":version,"bucket":format!("s3://{bucket}"),"latency":start.elapsed().as_millis(),"bytes":app.storage.total_bytes().await?,"saved":app.secrets.keyring_available()}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn drive_actions_need_the_launch_ticket_and_google_identity() {
        let setup = Setup::new(AppConfig::from_env());
        let mut headers = HeaderMap::new();
        for status in [StatusCode::FORBIDDEN, StatusCode::UNAUTHORIZED] {
            assert_eq!(
                restore(State(setup.clone()), headers.clone())
                    .await
                    .into_response()
                    .status(),
                status
            );
            for action in [
                ProfileAction::RemoveDuringSetup,
                ProfileAction::Save {
                    attempt: "stale".into(),
                    database_url: None,
                },
                ProfileAction::Remove {
                    attempt: "stale".into(),
                },
            ] {
                assert_eq!(
                    profile(State(setup.clone()), headers.clone(), Json(action))
                        .await
                        .into_response()
                        .status(),
                    status
                );
            }
            headers.insert("x-verk-setup", setup.ticket.parse().unwrap());
        }
    }

    #[test]
    fn profile_actions_do_not_accept_unrelated_fields() {
        for body in [
            json!({"action":"remove","attempt":"ok","databaseUrl":"unrelated"}),
            json!({"action":"save","attempt":"ok","recoveryKey":"unexpected"}),
            json!({"action":"rotateStorage","attempt":"ok","endpoint":"https://example.test","accessKey":"a","secretKey":"b"}),
        ] {
            assert!(serde_json::from_value::<ProfileAction>(body).is_err());
        }
    }
}
