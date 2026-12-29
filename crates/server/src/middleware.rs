use axum::body::Body;
use axum::extract::Request;
use axum::http::{HeaderName, HeaderValue, StatusCode, header};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use verk_domain::new_uuid;

fn is_allowed_host(host: &str) -> bool {
    let trimmed = host.trim();
    if let Some((_, port)) = trimmed.rsplit_once(':')
        && !trimmed.ends_with(']')
        && port != "23817"
        && !(cfg!(debug_assertions) && matches!(port, "23818" | "23819"))
    {
        return false;
    }
    if trimmed.is_empty() {
        return false;
    }
    let bare = if let Some(rest) = trimmed.strip_prefix('[') {
        let Some((ipv6, tail)) = rest.split_once(']') else {
            return false;
        };
        if !tail.is_empty()
            && !tail
                .strip_prefix(':')
                .is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
        {
            return false;
        }
        ipv6.to_lowercase()
    } else {
        let mut parts = trimmed.split(':');
        let name = parts.next().unwrap_or("");
        if let Some(port) = parts.next()
            && (port.is_empty() || !port.bytes().all(|b| b.is_ascii_digit()))
        {
            return false;
        }
        if parts.next().is_some() {
            return false;
        }
        name.to_lowercase()
    };
    matches!(
        bare.as_str(),
        "localhost" | "127.0.0.1" | "::1" | "tauri.localhost"
    )
}

fn is_allowed_origin(origin: &str) -> bool {
    let trimmed = origin.trim();
    let Ok(uri) = trimmed.parse::<axum::http::Uri>() else {
        return false;
    };
    // Origins must not contain paths, queries, or userinfo.
    if uri.path_and_query().is_some_and(|pq| pq.as_str() != "/") {
        return false;
    }
    let Some(authority) = uri.authority() else {
        return false;
    };
    if authority.as_str().contains('@') {
        return false;
    }
    let Some(scheme) = uri.scheme_str() else {
        return false;
    };
    if !is_allowed_host(authority.as_str()) {
        return false;
    }
    let host = authority.host().to_lowercase();
    match scheme.to_ascii_lowercase().as_str() {
        "http" => matches!(
            host.as_str(),
            "localhost" | "127.0.0.1" | "[::1]" | "::1" | "tauri.localhost"
        ),
        "https" => host == "tauri.localhost",
        "tauri" => host == "localhost",
        _ => false,
    }
}

/// Security guard for the local loopback server:
/// 1. Rejects non-loopback `Host` headers (blocks DNS rebinding).
/// 2. Rejects cross-site `Origin` headers (blocks arbitrary websites reaching localhost:23817).
/// 3. Attaches `X-Request-Id` and strict security response headers.
pub async fn local_security_middleware(req: Request<Body>, next: Next) -> Response {
    if req.headers().get_all(header::HOST).iter().count() > 1
        || req
            .headers()
            .get(header::HOST)
            .is_some_and(|v| !v.to_str().is_ok_and(is_allowed_host))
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

    if req.headers().get_all(header::ORIGIN).iter().count() > 1
        || req
            .headers()
            .get(header::ORIGIN)
            .is_some_and(|v| !v.to_str().is_ok_and(is_allowed_origin))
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

    let setup = req.uri().path().starts_with("/api/setup/");
    let mut resp = next.run(req).await;
    if setup {
        resp.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origin_validation_rejects_prefix_and_userinfo_spoofs() {
        assert!(is_allowed_origin("http://localhost:23817"));
        assert_eq!(
            is_allowed_origin("http://127.0.0.1:23818"),
            cfg!(debug_assertions)
        );
        assert!(!is_allowed_origin("http://127.0.0.1:5999"));
        assert!(!is_allowed_host("localhost:65536"));
        assert!(is_allowed_origin("http://tauri.localhost"));
        assert!(is_allowed_origin("https://tauri.localhost"));
        assert!(is_allowed_origin("tauri://localhost"));

        assert!(!is_allowed_origin("http://tauri.localhost.evil.com"));
        assert!(!is_allowed_origin("https://tauri.localhost.attacker.io"));
        assert!(!is_allowed_origin("tauri://evil.com"));
        assert!(!is_allowed_origin("http://localhost@evil.com"));
        assert!(!is_allowed_origin("https://localhost:23817"));
        assert!(!is_allowed_origin("http://127.0.0.1.evil.com"));
    }

    #[test]
    fn host_validation_accepts_loopback_and_rejects_spoofs() {
        assert!(is_allowed_host("localhost:23817"));
        assert!(is_allowed_host("127.0.0.1:23817"));
        assert!(is_allowed_host("[::1]:23817"));
        assert!(is_allowed_host("tauri.localhost"));

        assert!(!is_allowed_host("evil.com"));
        assert!(!is_allowed_host("localhost.evil.com"));
        assert!(!is_allowed_host("tauri.localhost.evil.com"));
    }
}
