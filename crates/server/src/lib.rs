#![recursion_limit = "512"]

pub mod collab;
pub mod extractors;
pub mod graphql;
pub mod linear_graphql;
pub mod mcp;
pub mod middleware;
pub mod openapi;
pub mod rate_limit;
pub mod rest;
pub mod rest_completion;
pub mod rest_extra;
pub mod rest_github;
pub mod rest_inbound;
pub mod rest_phase4;
pub mod rest_phase4_b;
pub mod rest_scm;
pub mod rest_wave2;
pub mod rest_workspace;
pub mod route_catalog;
pub mod setup;

use std::future::Future;
use std::net::SocketAddr;

use axum::Router;
use axum::middleware as axum_mw;
use tower_http::limit::RequestBodyLimitLayer;
use tower_http::services::{ServeDir, ServeFile};
use tower_http::trace::TraceLayer;
use tracing::{info, warn};
use verk_services::AppServices;

/// Builds the complete Verk Axum HTTP router (REST + GraphQL + MCP + Files + Vite UI SPA fallback).
pub fn build_router(services: AppServices) -> Router {
    let ui_dist = services.config.ui_dist_dir.clone();
    let catalog = route_catalog::build_catalog_router();
    let mut api = catalog
        .router
        .route("/api/events/ws", axum::routing::get(setup::events));
    if let Some(dist_dir) = ui_dist
        && dist_dir.exists()
    {
        let index = dist_dir.join("index.html");
        let serve_spa = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index));
        api = api.fallback_service(serve_spa);
    }

    api.layer(RequestBodyLimitLayer::new(30 * 1024 * 1024))
        .layer(TraceLayer::new_for_http().make_span_with(
            |request: &axum::http::Request<axum::body::Body>| {
                // Never record raw URIs. Share links, recovery links and OAuth
                // callbacks carry secrets in path segments and query parameters.
                let route = request
                    .extensions()
                    .get::<axum::extract::MatchedPath>()
                    .map_or("static", |path| path.as_str());
                tracing::debug_span!("http.request", method = %request.method(), route)
            },
        ))
        .layer(axum_mw::from_fn(middleware::local_security_middleware))
        .with_state(services)
}

/// Starts the loopback-only HTTP server on `127.0.0.1:<port>` with graceful shutdown.
pub async fn serve<F>(services: AppServices, shutdown: F) -> anyhow::Result<()>
where
    F: Future<Output = ()> + Send + 'static,
{
    let port = services.config.port;
    anyhow::ensure!(
        services.config.host == "127.0.0.1"
            && (port == 23817 || (cfg!(debug_assertions) && port == 23819)),
        "Invalid Verk bind address"
    );
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let router = build_router(services.clone());
    let router = if cfg!(debug_assertions) && port == 23819 {
        router
    } else {
        router.layer(axum_mw::from_fn(setup::personal_auth))
    };

    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(%addr, "Verk local server listening");

    let _workers = start_workers(services.clone());
    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown)
        .await?;
    services.db.reader().close().await;
    Ok(())
}
struct Workers(Vec<tokio::task::JoinHandle<()>>);
impl Drop for Workers {
    fn drop(&mut self) {
        for task in &self.0 {
            task.abort();
        }
    }
}
fn start_workers(services: AppServices) -> Workers {
    // Local submissions wake this worker after COMMIT. Retain the timer for
    // delayed jobs, other processes, expired leases and startup recovery.
    let job_services = services.clone();
    let job_worker = tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut more = false;
        loop {
            tokio::select! {
                _ = interval.tick() => {
                    if let Err(error) = verk_services::jobs::enqueue_periodic_jobs(&job_services.db).await {
                        warn!(code = error.code(), "Periodic job scheduling failed");
                    }
                }
                _ = job_services.db.wait_for_jobs() => {}
                _ = tokio::task::yield_now(), if more => {}
            }
            more = match verk_services::jobs::run_due_jobs(
                &job_services.db,
                &job_services.config,
                &job_services.storage,
                25,
            )
            .await
            {
                Ok(report) => report.claimed == 25,
                Err(error) => {
                    warn!(code = error.code(), "Periodic job execution failed");
                    false
                }
            };
        }
    });

    // Import network waits must never stall reminders or notification delivery.
    let imports = services.clone();
    let import_worker = tokio::spawn(async move {
        let mut delay = 3;
        loop {
            tokio::select! {
                _=tokio::time::sleep(std::time::Duration::from_secs(delay))=>{},
                _=imports.db.wait_for_import()=>{},
            }
            delay = match verk_services::import_export::linear::run_next(
                &imports.db,
                &imports.secrets,
                &imports.storage,
            )
            .await
            {
                Ok(true) => 3,
                Ok(false) => (delay * 2).min(30),
                Err(error) => {
                    warn!(code = error.code(), "Linear import worker tick failed");
                    30
                }
            };
        }
    });

    let mail_worker = verk_services::delivery::MailAdapter::configured().map(|adapter| {
        let app = services.clone();
        tokio::spawn(async move {
            loop {
                if adapter.deliver_next(&app).await.is_err() {
                    warn!("Recovery delivery failed. A retry is scheduled.");
                }
                if adapter.deliver_inbox(&app).await.is_err() {
                    warn!("Inbox delivery queue unavailable");
                }
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
            }
        })
    });
    let gh_services = services.clone();
    let github_worker = tokio::spawn(async move {
        let worker_id = format!("gh-bg-{}", verk_domain::new_id());
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(15)).await;
            let cfg = verk_services::github::GitHubAppConfig::from_env();
            if let Err(error) = verk_services::github::claim_and_run_due_sync(
                &gh_services.db,
                &gh_services.secrets,
                &cfg,
                &worker_id,
                4,
                gh_services.config.webhook_allow_private,
            )
            .await
            {
                warn!(code = error.code(), "GitHub sync worker tick failed");
            }
        }
    });

    let scm_services = services.clone();
    let scm_worker = tokio::spawn(async move {
        let worker_id = format!("scm-bg-{}", verk_domain::new_id());
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(15)).await;
            if let Err(error) = verk_services::scm::claim_and_run_due_scm_sync(
                &scm_services.db,
                &scm_services.secrets,
                None,
                None,
                &worker_id,
                4,
                scm_services.config.webhook_allow_private,
            )
            .await
            {
                warn!(code = error.code(), "SCM sync worker tick failed");
            }
        }
    });

    let mut tasks = vec![job_worker, import_worker, github_worker, scm_worker];
    tasks.extend(mail_worker);
    tasks.push(tokio::spawn(setup::listen(services.clone())));
    tasks.push(tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(300)).await;
            if services.storage.collect().await.is_err() {
                warn!("Object cleanup deferred");
            }
        }
    }));
    Workers(tasks)
}
