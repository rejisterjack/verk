#![recursion_limit = "512"]

pub mod collab;
pub mod extractors;
pub mod graphql;
pub mod mcp;
pub mod middleware;
pub mod openapi;
pub mod rate_limit;
pub mod rest;
pub mod rest_completion;
pub mod rest_extra;
pub mod rest_inbound;
pub mod rest_phase4;
pub mod rest_phase4_b;
pub mod rest_wave2;
pub mod route_catalog;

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
    let api = catalog
        .router
        .layer(RequestBodyLimitLayer::new(30 * 1024 * 1024))
        .layer(TraceLayer::new_for_http())
        .layer(axum_mw::from_fn(middleware::local_security_middleware))
        .with_state(services);

    if let Some(dist_dir) = ui_dist
        && dist_dir.exists()
    {
        let index = dist_dir.join("index.html");
        let serve_spa = ServeDir::new(dist_dir).not_found_service(ServeFile::new(index));
        return api.fallback_service(serve_spa);
    }

    api
}

/// Starts the loopback-only HTTP server on `127.0.0.1:<port>` with graceful shutdown and WAL checkpoint.
pub async fn serve<F>(services: AppServices, shutdown: F) -> anyhow::Result<()>
where
    F: Future<Output = ()> + Send + 'static,
{
    let addr: SocketAddr = format!("{}:{}", services.config.host, services.config.port).parse()?;
    let router = build_router(services.clone());

    let listener = tokio::net::TcpListener::bind(addr).await?;
    info!(%addr, "Verk local server listening");

    // Periodic background job ticker (runs every 60s while app is open)
    let job_services = services.clone();
    let job_worker = tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            if let Err(error) = verk_services::jobs::enqueue_periodic_jobs(&job_services.db).await {
                warn!(%error, "Periodic job scheduling failed");
            }
            if let Err(error) = verk_services::jobs::run_due_jobs(
                &job_services.db,
                &job_services.config,
                &job_services.storage,
                25,
            )
            .await
            {
                warn!(%error, "Periodic job execution failed");
            }
        }
    });

    // Import network waits must never stall reminders or notification delivery.
    let imports = services.clone();
    let import_worker = tokio::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
            if let Err(error) =
                verk_services::import_export::linear::run_next(&imports.db, &imports.secrets).await
            {
                warn!(%error, "Linear import worker tick failed");
            }
        }
    });

    axum::serve(listener, router)
        .with_graceful_shutdown(shutdown)
        .await?;

    job_worker.abort();
    import_worker.abort();
    // Checkpoint WAL cleanly on exit
    let _ = services.db.checkpoint_wal().await;
    Ok(())
}
