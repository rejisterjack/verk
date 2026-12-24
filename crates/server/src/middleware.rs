use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use verk_domain::new_uuid;

fn is_allowed_host(host: &str) -> bool {
    let bare = host.split(':').next().unwrap_or(host).trim().to_lowercase();
    matches!(
        bare.as_str(),
        "localhost" | "127.0.0.1" | "::1" | "[::1]" | "tauri.localhost"
    )
}

fn is_allowed_origin(origin: &str) -> bool {
    let lower = origin.trim().to_lowercase();
    lower.starts_with("http://localhost:")
        || lower == "http://localhost"
        || lower.starts_with("http://127.0.0.1:")
        || lower == "http://127.0.0.1"
        || lower.starts_with("http://tauri.localhost")
        || lower.starts_with("https://tauri.localhost")
        || lower.starts_with("tauri://")
}

/// Security guard for the local loopback server:
/// 1. Rejects non-loopback `Host` headers (blocks DNS rebinding).
/// 2. Rejects cross-site `Origin` headers (blocks arbitrary websites reaching localhost:23817).
/// 3. Attaches `X-Request-Id` and strict security response headers.
pub async fn local_security_middleware(req: Request<Body>, next: Next) -> Response {
    if let Some(host) = req
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        && !is_allowed_host(host)
    {
        return (
            StatusCode::FORBIDDEN,
            axum::Json(serde_json::json!({
                "error": "Forbidden Host header",
                "code": "FORBIDDEN_HOST"
            })),
        )
            .into_response();
    }

    if let Some(origin) = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|v| v.to_str().ok())
        && !is_allowed_origin(origin)
    {
        return (
            StatusCode::FORBIDDEN,
            axum::Json(serde_json::json!({
                "error": "Cross-origin requests to the local Verk server are blocked",
                "code": "FORBIDDEN_ORIGIN"
            })),
        )
            .into_response();
    }

    let request_id = req
        .headers()
        .get("x-request-id")
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.is_empty() && s.len() <= 128)
        .map(ToOwned::to_owned)
        .unwrap_or_else(new_uuid);

    let mut resp = next.run(req).await;
    let headers = resp.headers_mut();
    if let Ok(val) = HeaderValue::from_str(&request_id) {
        headers.insert(HeaderName::from_static("x-request-id"), val);
    }
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    resp
}
