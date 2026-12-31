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
use std::sync::{Arc, LazyLock, RwLock};
use tokio::sync::{Mutex, broadcast, watch};
use tower::ServiceExt;
use tower_http::services::{ServeDir, ServeFile};
use verk_domain::{DomainError, constant_time_eq, random_token};
use verk_services::{
    AppConfig, AppServices,
    backup::transfer::{self, Transfer},
    cloud,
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
    purpose: Option<cloud::Lifecycle>,
}
impl Login {
    fn matches_attempt(&self, attempt: &str, purpose: Option<cloud::Lifecycle>) -> bool {
        !attempt.is_empty() && self.purpose == purpose && self.attempt == attempt
    }
}
struct Active {
    app: AppServices,
    router: Router,
    token: String,
    workers: Option<crate::Workers>,
    drive: Option<(bool, i64)>,
}
impl Drop for Active {
    fn drop(&mut self) {
        self.app.db.invalidate_session();
        zeroize::Zeroize::zeroize(&mut self.token);
    }
}
#[derive(Clone)]
pub struct Setup {
    pub config: AppConfig,
    ticket: String,
    bootstrap: Arc<std::sync::Mutex<Vec<(String, std::time::Instant)>>>,
    login: Arc<Mutex<Login>>,
    active: Arc<RwLock<Option<Active>>>,
    gate: Arc<Mutex<()>>,
    transfer: Arc<RwLock<Option<Transfer>>>,
    ended: watch::Sender<bool>,
    next: Option<&'static str>,
}

impl Setup {
    pub fn new(config: AppConfig) -> Self {
        Self {
            config,
            ticket: random_token(32),
            bootstrap: Default::default(),
            login: Default::default(),
            active: Default::default(),
            gate: Default::default(),
            transfer: Default::default(),
            ended: watch::channel(false).0,
            next: None,
        }
    }

    pub fn services(&self) -> Option<AppServices> {
        self.active.read().ok()?.as_ref().map(|a| a.app.clone())
    }

    pub async fn signed_out(&self) {
        let mut rx = self.ended.subscribe();
        let _ = rx.wait_for(|v| *v).await;
    }

    /// The launcher passes each window a short-lived, one-use exchange code.
    pub fn launch_code(&self) -> String {
        let code = random_token(32);
        let mut pending = self.bootstrap.lock().expect("bootstrap lock");
        pending.retain(|(_, deadline)| *deadline > std::time::Instant::now());
        if pending.len() >= 32 {
            pending.remove(0);
        }
        pending.push((
            verk_domain::sha256_hex(&code),
            std::time::Instant::now() + std::time::Duration::from_secs(120),
        ));
        code
    }
    fn authorize(&self, h: &HeaderMap) -> ApiResult<()> {
        let token = h
            .get("x-verk-setup")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("");
        if *self.ended.borrow() || !constant_time_eq(self.ticket.as_bytes(), token.as_bytes()) {
            return Err(DomainError::forbidden("Use the launching Verk window for setup.").into());
        }
        Ok(())
    }

    /// A recovery export requires a new, one-use owner verification in the main window.
    pub async fn recovery_key(
        &self,
        attempt: &str,
    ) -> Result<zeroize::Zeroizing<String>, DomainError> {
        let _guard = self.gate.lock().await;
        let app = self
            .services()
            .ok_or_else(|| DomainError::unauthorized("Sign in first."))?;
        let mut login = self.login.lock().await;
        if !login.matches_attempt(attempt, None) {
            return Err(DomainError::unauthorized(
                "Verify your Google account again.",
            ));
        }
        let who = login
            .identity
            .take()
            .ok_or_else(|| DomainError::unauthorized("Verify your Google account again."))?;
        cloud::recovery_key(&app, &who).await
    }

    fn activate(
        &self,
        app: AppServices,
        token: String,
        remembered: Option<bool>,
    ) -> ApiResult<Response> {
        let mut ready = crate::build_router(app.clone());
        ready = ready.layer(axum::middleware::from_fn(personal_auth));
        let mut active = self.active.write().expect("active session lock");
        if active.is_some() || *self.ended.borrow() {
            return Err(DomainError::conflict("Already connected or signed out", None).into());
        }
        let mut response = Json(json!({"ready":true,"remembered":remembered})).into_response();
        response
            .headers_mut()
            .insert(header::SET_COOKIE, build_session_cookie(&token, None));
        *active = Some(Active {
            router: ready,
            workers: Some(crate::start_workers(app.clone())),
            drive: remembered
                .filter(|v| *v)
                .map(|v| (v, verk_domain::now_ms())),
            app,
            token,
        });
        Ok(response)
    }
    // Do not allow a revoked owner to leave background clients or jobs unlocked.
    // Transport outages are not proof of revocation.
    async fn watch_session(&self) {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
            let current = self
                .active
                .read()
                .expect("active session lock")
                .as_ref()
                .map(|a| (a.app.db.clone(), zeroize::Zeroizing::new(a.token.clone())));
            let Some((db, token)) = current else { continue };
            let moving_here = self
                .transfer
                .read()
                .unwrap()
                .as_ref()
                .is_some_and(|t| matches!(t.status().phase, "switching" | "complete"));
            if (!moving_here && matches!(db.is_current().await, Ok(false)))
                || matches!(
                    verk_services::auth::authenticate_session(&db, &token).await,
                    Err(DomainError::Unauthorized(_) | DomainError::Forbidden(_))
                )
            {
                // A reset can revoke this session before its file cleanup completes.
                let Ok(_guard) = self.gate.try_lock() else {
                    continue;
                };
                self.active.write().expect("active session lock").take();
                self.ended.send_replace(true);
                db.reader().close().await;
                return;
            }
        }
    }
    pub async fn serve(
        mut self,
        listener: tokio::net::TcpListener,
        shutdown: impl std::future::Future<Output = ()> + Send + 'static,
    ) -> anyhow::Result<()> {
        anyhow::ensure!(
            listener.local_addr()?.to_string() == "127.0.0.1:23817",
            "Invalid local server address"
        );
        // A one-shot navigation hint survives the private WebView restart.
        // It contains no account or connection data and never starts OAuth.
        self.next = take_hint(&self.config.data_dir);
        let lifecycle = self.clone();
        let router = Router::new()
            .route("/api/setup/status", get(status))
            .route("/api/setup/google", post(start))
            .route("/api/setup/callback", get(callback))
            .route("/api/setup/connect", post(connect))
            .route("/api/setup/restore", post(restore))
            .route("/api/setup/profile", post(profile))
            .route("/api/setup/verify-owner", post(verify_owner))
            .route("/api/setup/workspace", post(workspace))
            .route(
                "/api/setup/transfer",
                get(transfer_status).post(transfer_action),
            )
            .route("/api/setup/bootstrap", post(bootstrap))
            .route("/api/setup/disconnect", post(disconnect))
            .route("/api/auth/logout", post(disconnect))
            .route("/api/setup/infrastructure", get(infrastructure))
            .fallback(forward)
            .with_state(self)
            .layer(axum::extract::DefaultBodyLimit::max(32 * 1024 * 1024))
            .layer(axum::middleware::from_fn(
                crate::middleware::local_security_middleware,
            ));
        axum::serve(listener, router)
            .with_graceful_shutdown(async move {
                tokio::select! {
                    _ = shutdown => {},
                    _ = lifecycle.signed_out() => {},
                    _ = lifecycle.watch_session() => {},
                }
            })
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
    if req.uri().path().starts_with("/api/")
        && s.transfer
            .read()
            .unwrap()
            .as_ref()
            .is_some_and(|job| job.status().phase == "complete")
    {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({
                "code": "WORKSPACE_MOVED",
                "error": "Workspace moved. Restart Verk to reconnect."
            })),
        )
            .into_response();
    }
    let router = s
        .active
        .read()
        .expect("active session lock")
        .as_ref()
        .map(|a| a.router.clone());
    if let Some(router) = router {
        return router.oneshot(req).await.unwrap();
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
async fn bootstrap(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Response> {
    let code = h
        .get("x-verk-setup")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    let digest = verk_domain::sha256_hex(code);
    let mut pending = s.bootstrap.lock().expect("bootstrap lock");
    let index = pending
        .iter()
        .position(|(hash, deadline)| {
            *deadline > std::time::Instant::now()
                && constant_time_eq(hash.as_bytes(), digest.as_bytes())
                && !*s.ended.borrow()
        })
        .ok_or_else(|| DomainError::forbidden("Reopen Verk to sign in."))?;
    pending.swap_remove(index);
    let mut out = Json(json!({"capability":s.ticket})).into_response();
    if let Some(active) = s.active.read().expect("active session lock").as_ref() {
        out.headers_mut().insert(
            header::SET_COOKIE,
            build_session_cookie(&active.token, None),
        );
    }
    out.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    Ok(out)
}

async fn status(State(s): State<Setup>, h: HeaderMap) -> Json<Value> {
    let ready = s.services().is_some();
    if s.authorize(&h).is_err() {
        return Json(json!({"needsDesktop":true}));
    }
    let login = s.login.lock().await;
    let identity = login
        .identity
        .as_ref()
        .filter(|i| login.purpose.is_none() && i.valid());
    Json(json!({
        "ready":ready,
        "next":s.next,
        "verified":identity.is_some(),
        "email":identity.map(|i| &i.email),
        "failed":login.failed
    }))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SignIn {
    purpose: Option<cloud::Lifecycle>,
}

async fn start(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(input): Json<SignIn>,
) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if let Some(app) = s.services() {
        require_session(&app, &h).await?;
    }
    if input.purpose.is_some() && s.services().is_none() {
        return Err(DomainError::unauthorized("Sign in first.").into());
    }
    let (pending, url) = Pending::start()?;
    let attempt = random_token(16);
    *s.login.lock().await = Login {
        pending: Some(pending),
        purpose: input.purpose,
        attempt: attempt.clone(),
        ..Default::default()
    };
    // Discard abandoned attempts and short-lived Drive tokens even on an idle desktop.
    let login = Arc::downgrade(&s.login);
    let current = attempt.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(600)).await;
        if let Some(login) = login.upgrade() {
            let mut login = login.lock().await;
            if login.attempt == current && login.identity.is_none() {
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
    let attempt = login.attempt.clone();
    drop(login);
    let result = match q.code {
        Some(code) => pending.finish(code).await.ok(),
        None => None,
    };
    let mut login = s.login.lock().await;
    if login.attempt != attempt || *s.ended.borrow() {
        return StatusCode::FORBIDDEN.into_response();
    }
    if let Some(identity) = result {
        login.identity = Some(identity);
        let state = Arc::downgrade(&s.login);
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(900)).await;
            if let Some(state) = state.upgrade() {
                let mut login = state.lock().await;
                if login.attempt == attempt {
                    *login = Login::default();
                }
            }
        });
        return "Signed in. You can close this tab and return to Verk.".into_response();
    }
    login.failed = true;
    "Google sign-in failed. Return to Verk and try again.".into_response()
}
async fn connect(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(input): Json<cloud::Connect>,
) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if s.services().is_some() {
        return Err(DomainError::conflict("Already connected", None).into());
    }
    let mut login = s.login.lock().await;
    let who = login
        .identity
        .as_ref()
        .ok_or_else(|| DomainError::unauthorized("Sign in with Google first."))?;
    match cloud::connect(s.config.clone(), who, input).await {
        Err(DomainError::WorkspaceDeleted) => {
            Ok(Json(json!({"cleanup":"deleted"})).into_response())
        }
        Err(DomainError::CleanupPending) => Ok(Json(json!({"cleanup":"pending"})).into_response()),
        Err(error) => Err(error.into()),
        Ok(None) => Ok(Json(json!({"authorizeStorage":true})).into_response()),
        Ok(Some(cloud::Connected {
            app,
            token,
            remembered,
        })) => {
            *login = Login::default();
            s.activate(app, token, remembered)
        }
    }
}
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Selection {
    id: Option<String>,
    #[serde(default)]
    choose: bool,
}
async fn restore(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(selection): Json<Selection>,
) -> ApiResult<Response> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    if s.services().is_some() {
        return Ok(Json(json!({"ready":true})).into_response());
    }
    let mut login = s.login.lock().await;
    let who = login
        .identity
        .as_ref()
        .filter(|who| who.valid())
        .ok_or_else(|| DomainError::unauthorized("Sign in with Google first."))?;
    let entries = cloud::saved_workspaces(who, selection.choose, selection.id.as_deref()).await?;
    let connection = match entries {
        cloud::Saved::Choices(list) => return Ok(Json(json!({"workspaces":list})).into_response()),
        cloud::Saved::Single(connection) => connection,
        cloud::Saved::Missing => return Ok(Json(json!({"manual":true})).into_response()),
    };
    match cloud::open_connection(s.config.clone(),who,*connection).await {
        Ok(Some((app, token))) => {
            *login = Login::default();
            s.activate(app, token, Some(true))
        }
        Ok(None) => Ok(Json(json!({"manual":true})).into_response()),
        Err(DomainError::WorkspaceDeleted) => Ok(Json(json!({"cleanup":"deleted"})).into_response()),
        Err(DomainError::CleanupPending) => Ok(Json(json!({"cleanup":"pending"})).into_response()),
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
    RemoveDuringSetup {
        id: Option<String>,
    },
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
    if let ProfileAction::RemoveDuringSetup { ref id } = action
        && s.services().is_none()
    {
        let who = login
            .identity
            .as_ref()
            .filter(|who| who.valid())
            .ok_or_else(expired)?;
        if let Some(id) = id {
            cloud::forget(who, id).await?;
        } else {
            return Err(DomainError::validation("Select the saved connection to remove.").into());
        }
        return Ok(StatusCode::NO_CONTENT);
    }
    let app = s.services().ok_or_else(expired)?;
    let user = require_session(&app, &h).await?.principal.user_id;
    if !app.db.is_current().await? {
        return Err(DomainError::validation("Workspace moved. Restart Verk.").into());
    }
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
        ProfileAction::RemoveDuringSetup { .. } | ProfileAction::Cancel { .. } => {
            return Err(expired().into());
        }
    };
    if !login.matches_attempt(&attempt, None) {
        return Err(expired().into());
    }
    let who = login
        .identity
        .take()
        .filter(|who| who.valid())
        .ok_or_else(expired)?;
    let saved = match &change {
        cloud::ProfileChange::Save(_) => Some(true),
        cloud::ProfileChange::Remove => Some(false),
        cloud::ProfileChange::RotateStorage { .. } => None,
    };
    let result = cloud::manage_profile(&app, &user, &who, change).await;
    if let Some(saved) = saved
        && let Some(active) = s.active.write().expect("active session lock").as_mut()
    {
        active.drive = result.is_ok().then(|| (saved, verk_domain::now_ms()));
    }
    result?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
enum TransferAction {
    Start {
        attempt: String,
        plan: Box<transfer::Plan>,
    },
    Cancel {
        id: String,
    },
    Switch {
        id: String,
    },
}

async fn transfer_status(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    let app = s
        .services()
        .ok_or_else(|| DomainError::unauthorized("Sign in first."))?;
    let status = s.transfer.read().unwrap().as_ref().map(Transfer::status);
    if status.is_none() {
        require_session(&app, &h).await?;
    }
    let archives = if status.as_ref().is_none_or(|t| t.phase == "failed") {
        transfer::archives(&app)
    } else {
        vec![]
    };
    Ok(Json(json!({"transfer":status,"archives":archives})))
}

async fn transfer_action(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(action): Json<TransferAction>,
) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    let expired = || DomainError::unauthorized("Verify your Google account again.");
    let app = s.services().ok_or_else(expired)?;
    let user = require_session(&app, &h).await?.principal.user_id;
    let job = match action {
        TransferAction::Start { attempt, plan } => {
            let gate = s
                .gate
                .clone()
                .try_lock_owned()
                .map_err(|_| DomainError::validation("Another operation is running."))?;
            let mut login = s.login.lock().await;
            if !login.matches_attempt(&attempt, None) {
                return Err(expired().into());
            }
            let who = login
                .identity
                .take()
                .filter(|w| w.valid())
                .ok_or_else(expired)?;
            let job = Transfer::default();
            *s.transfer.write().unwrap() = Some(job.clone());
            let runner = job.clone();
            let active = s.active.clone();
            tokio::spawn(async move {
                let _gate = gate;
                runner.run(app, user, who, *plan).await;
                if runner.status().phase == "complete"
                    && let Some(current) = active.write().unwrap().as_mut()
                {
                    current.workers.take();
                    current.drive = None;
                }
            });
            job
        }
        TransferAction::Cancel { ref id } | TransferAction::Switch { ref id } => {
            let job = s.transfer.read().unwrap().clone().ok_or_else(expired)?;
            job.control(
                id,
                if matches!(action, TransferAction::Cancel { .. }) {
                    "cancel"
                } else {
                    "switch"
                },
            )?;
            job
        }
    };
    Ok(Json(json!({"transfer":job.status()})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct OwnerCheck {
    attempt: String,
    action: cloud::Lifecycle,
}

async fn verify_owner(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(input): Json<OwnerCheck>,
) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    let _guard = s.gate.lock().await;
    let app = s
        .services()
        .ok_or_else(|| DomainError::unauthorized("Sign in first."))?;
    let user = require_session(&app, &h).await?.principal.user_id;
    let mut login = s.login.lock().await;
    if !login.matches_attempt(&input.attempt, Some(input.action)) || login.failed {
        return Ok(Json(json!({"failed":true})));
    }
    let Some(who) = login.identity.as_ref() else {
        return Ok(Json(json!({"verified":false})));
    };
    if !who.valid() {
        return Ok(Json(json!({"failed":true})));
    }
    if !cloud::is_workspace_owner(&app, &who.sub, &user).await? {
        *login = Login::default();
        return Ok(Json(json!({"ownerMismatch":true})));
    }
    Ok(Json(json!({"verified":who.valid()})))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkspaceAction {
    attempt: String,
    action: cloud::Lifecycle,
    confirmation: String,
}

async fn workspace(
    State(s): State<Setup>,
    h: HeaderMap,
    Json(input): Json<WorkspaceAction>,
) -> ApiResult<Json<Value>> {
    s.authorize(&h)?;
    let _guard = s
        .gate
        .try_lock()
        .map_err(|_| DomainError::validation("Another operation is running."))?;
    let expired = || DomainError::unauthorized("Confirm the workspace owner again.");
    let app = s.services().ok_or_else(expired)?;
    require_session(&app, &h).await?;
    let token =
        zeroize::Zeroizing::new(crate::extractors::extract_session_cookie(&h).ok_or_else(expired)?);
    let who = {
        let mut login = s.login.lock().await;
        if !login.matches_attempt(&input.attempt, Some(input.action)) {
            return Err(expired().into());
        }
        std::mem::take(&mut *login)
            .identity
            .filter(|w| w.valid())
            .ok_or_else(expired)?
    };
    let backup =
        cloud::change_workspace(&app, &token, &who, input.action, &input.confirmation).await?;
    // The desktop hides every window on sign-out. Carry only a success
    // notice through restart. A missing notice cannot undo a committed change.
    let notice = match input.action {
        cloud::Lifecycle::Reset => "reset-complete",
        cloud::Lifecycle::Delete => "delete-complete",
    };
    let _ = std::fs::File::create_new(s.config.data_dir.join(format!(".next-{notice}")));
    s.active.write().expect("active session lock").take();
    s.ended.send_replace(true);
    Ok(Json(json!({"backup":backup})))
}

#[derive(Deserialize)]
struct Navigation {
    next: Option<String>,
}
fn take_hint(dir: &std::path::Path) -> Option<&'static str> {
    for next in ["reset-complete", "delete-complete", "create", "choose"] {
        let path = dir.join(format!(".next-{next}"));
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if meta.is_file()
            && std::fs::remove_file(path).is_ok()
            && meta.modified().ok()?.elapsed().ok()?.as_secs() < 120
        {
            return Some(next);
        }
    }
    None
}

async fn disconnect(
    State(s): State<Setup>,
    h: HeaderMap,
    Query(nav): Query<Navigation>,
) -> ApiResult<Response> {
    s.authorize(&h)?;
    if let Some(next @ ("create" | "choose")) = nav.next.as_deref() {
        let app = s
            .services()
            .ok_or_else(|| DomainError::unauthorized("Sign in first."))?;
        require_session(&app, &h).await?;
        take_hint(&s.config.data_dir);
        std::fs::File::create_new(s.config.data_dir.join(format!(".next-{next}"))).map_err(
            |_| {
                DomainError::validation(
                    "Could not prepare the switch. Sign out and choose a workspace manually.",
                )
            },
        )?;
    }
    if let Some(job) = s.transfer.read().unwrap().as_ref() {
        let _ = job.control(&job.status().id, "cancel");
    }
    // Publish the local lock before attempting any network cleanup.
    let active = {
        let mut slot = s.active.write().expect("active session lock");
        let active = slot
            .take()
            .ok_or_else(|| DomainError::unauthorized("Sign in first."))?;
        active.app.db.invalidate_session();
        s.ended.send_replace(true);
        active
    };
    let db = active.app.db.clone();
    let token = zeroize::Zeroizing::new(active.token.clone());
    drop(active);
    if let Ok(mut login) = s.login.try_lock() {
        *login = Login::default();
    }
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), async {
        let _ = verk_services::auth::logout_session(&db, &token).await;
        db.reader().close().await;
    })
    .await;
    let mut out = StatusCode::NO_CONTENT.into_response();
    out.headers_mut()
        .insert(header::SET_COOKIE, build_session_cookie("", 0));
    Ok(out)
}

async fn infrastructure(State(s): State<Setup>, h: HeaderMap) -> ApiResult<Json<Value>> {
    let app = s
        .services()
        .ok_or_else(|| DomainError::Unavailable("Sign in first.".into()))?;
    require_session(&app, &h).await?;
    let drive = s
        .active
        .read()
        .expect("active session lock")
        .as_ref()
        .and_then(|a| a.drive)
        .map(|(saved, checked)| json!({"saved":saved,"checked":checked}));
    let start = std::time::Instant::now();
    let (id,version,bucket,db_bytes,files,pending,bytes):(String,String,String,i64,i64,i64,i64)=sqlx::query_as(
        "SELECT id,current_setting('server_version'),bucket,pg_database_size(current_database()),files,pending,bytes
           FROM installation CROSS JOIN (SELECT count(*) FILTER (WHERE state='ready') AS files,
           count(*) FILTER (WHERE state<>'ready') AS pending,
           coalesce(sum(size) FILTER (WHERE state='ready'),0)::bigint AS bytes FROM objects) usage WHERE ready",
    )
    .fetch_one(app.db.reader())
    .await
    .map_err(|_| DomainError::Unavailable("Database disconnected".into()))?;
    Ok(Json(
        json!({"installationId":id,"drive":drive,"version":version,"bucket":format!("s3://{bucket}"),"latency":start.elapsed().as_millis(),"bytes":bytes,"databaseBytes":db_bytes,"files":files,"pending":pending}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn owner_confirmation_is_bound_to_one_action() {
        use cloud::Lifecycle::{Delete, Reset};
        assert!(!Login::default().matches_attempt("", None));
        for purpose in [None, Some(Reset), Some(Delete)] {
            let login = Login {
                purpose,
                attempt: "fresh".into(),
                ..Default::default()
            };
            assert!(!login.matches_attempt("stale", purpose));
            for requested in [None, Some(Reset), Some(Delete)] {
                assert_eq!(
                    login.matches_attempt("fresh", requested),
                    purpose == requested
                );
            }
        }
    }

    #[test]
    fn workspace_navigation_is_consumed_once() {
        let dir = std::env::temp_dir().join(verk_domain::new_id());
        std::fs::create_dir(&dir).unwrap();
        for hint in ["reset-complete", "delete-complete", "create", "choose"] {
            std::fs::File::create_new(dir.join(format!(".next-{hint}"))).unwrap();
            assert_eq!(take_hint(&dir), Some(hint));
            assert_eq!(take_hint(&dir), None);
        }
        std::fs::remove_dir(dir).unwrap();
    }

    #[tokio::test]
    async fn workspace_changes_need_launch_ticket_and_active_session() {
        let setup = Setup::new(AppConfig::from_env());
        let mut headers = HeaderMap::new();
        for expected in [StatusCode::FORBIDDEN, StatusCode::UNAUTHORIZED] {
            for action in [cloud::Lifecycle::Reset, cloud::Lifecycle::Delete] {
                assert_eq!(
                    verify_owner(
                        State(setup.clone()),
                        headers.clone(),
                        Json(OwnerCheck {
                            attempt: "stale".into(),
                            action
                        })
                    )
                    .await
                    .into_response()
                    .status(),
                    expected
                );
                let request = WorkspaceAction {
                    attempt: "stale".into(),
                    confirmation: "invalid".into(),
                    action,
                };
                assert_eq!(
                    workspace(State(setup.clone()), headers.clone(), Json(request))
                        .await
                        .into_response()
                        .status(),
                    expected
                );
                assert_eq!(
                    start(
                        State(setup.clone()),
                        headers.clone(),
                        Json(SignIn {
                            purpose: Some(action)
                        })
                    )
                    .await
                    .into_response()
                    .status(),
                    expected
                );
            }
            headers.insert("x-verk-setup", setup.ticket.parse().unwrap());
        }
    }

    #[test]
    fn temporary_sign_in_does_not_request_a_persistent_cookie() {
        let temporary = build_session_cookie("fixture", None);
        let value = temporary.to_str().unwrap();
        assert!(value.contains("HttpOnly") && value.contains("SameSite=Lax"));
        assert!(!value.contains("Max-Age") && !value.contains("Expires"));
        assert!(
            build_session_cookie("fixture", 30 * 86400)
                .to_str()
                .unwrap()
                .ends_with("Max-Age=2592000")
        );
        assert!(
            build_session_cookie("", 0)
                .to_str()
                .unwrap()
                .ends_with("Max-Age=0")
        );
    }

    #[tokio::test]
    async fn one_use_window_code_never_reopens_a_workspace() {
        let setup = Setup::new(AppConfig::from_env());
        let mut headers = HeaderMap::new();
        headers.insert("x-verk-setup", setup.launch_code().parse().unwrap());
        let response = bootstrap(State(setup.clone()), headers.clone())
            .await
            .ok()
            .unwrap();
        assert!(!response.headers().contains_key(header::SET_COOKIE));
        assert!(
            bootstrap(State(setup.clone()), headers.clone())
                .await
                .is_err()
        );
        headers.insert("x-verk-setup", setup.ticket.parse().unwrap());
        let Json(body) = status(State(setup.clone()), headers.clone()).await;
        assert_eq!(body["ready"], false);
        assert!(body.get("canResume").is_none());
        assert!(
            Setup::new(AppConfig::from_env())
                .authorize(&headers)
                .is_err()
        );
    }

    #[tokio::test]
    async fn drive_actions_need_the_launch_ticket_and_google_identity() {
        let setup = Setup::new(AppConfig::from_env());
        let mut headers = HeaderMap::new();
        for status in [StatusCode::FORBIDDEN, StatusCode::UNAUTHORIZED] {
            assert_eq!(
                restore(
                    State(setup.clone()),
                    headers.clone(),
                    Json(Selection::default())
                )
                .await
                .into_response()
                .status(),
                status
            );
            for action in [
                ProfileAction::RemoveDuringSetup { id: None },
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

    #[tokio::test]
    async fn migration_requires_capability_and_active_session() {
        let setup = Setup::new(AppConfig::from_env());
        let mut headers = HeaderMap::new();
        for expected in [StatusCode::FORBIDDEN, StatusCode::UNAUTHORIZED] {
            assert_eq!(
                transfer_status(State(setup.clone()), headers.clone())
                    .await
                    .into_response()
                    .status(),
                expected
            );
            for action in [
                json!({"action":"start","attempt":"stale","plan":{"databaseUrl":"invalid","remember":false}}),
                json!({"action":"switch","id":"unknown"}),
                json!({"action":"cancel","id":"unknown"}),
            ] {
                let action = serde_json::from_value(action).unwrap();
                assert_eq!(
                    transfer_action(State(setup.clone()), headers.clone(), Json(action))
                        .await
                        .into_response()
                        .status(),
                    expected
                );
            }
            headers.insert("x-verk-setup", setup.ticket.parse().unwrap());
        }
        for action in [
            json!({"action":"start","attempt":"test","plan":{"remember":false,"force":true}}),
            json!({"action":"start","attempt":"test","plan":{"remember":false,"recoveryKey":"unexpected"}}),
            json!({"action":"switch","id":"unknown","databaseUrl":"unexpected"}),
        ] {
            assert!(serde_json::from_value::<TransferAction>(action).is_err());
        }
        assert!(setup.transfer.read().unwrap().is_none());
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
