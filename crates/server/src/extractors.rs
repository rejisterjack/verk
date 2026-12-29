use axum::Json;
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use verk_domain::{DomainError, Principal, Role, TeamActor};
use verk_services::AppServices;
use verk_services::auth::{
    SESSION_COOKIE_NAME, authenticate_bearer, authenticate_session, resolve_team_actor,
};

/// Wraps `DomainError` as a canonical Axum JSON HTTP response.
pub struct ApiError(pub DomainError);

impl From<DomainError> for ApiError {
    fn from(value: DomainError) -> Self {
        Self(value)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.status_code()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let body = self.0.to_body();
        let mut resp = (status, Json(body)).into_response();
        if let DomainError::RateLimited {
            retry_after_secs, ..
        } = self.0
            && let Ok(v) = HeaderValue::from_str(&retry_after_secs.to_string())
        {
            resp.headers_mut().insert(header::RETRY_AFTER, v);
        }
        resp
    }
}

pub type ApiResult<T> = Result<T, ApiError>;

pub struct ResolvedAuth {
    pub principal: Principal,
    pub scoped_team_id: Option<String>,
    pub key_role_cap: Option<Role>,
}

/// Extracts session token from the `Cookie` header.
pub fn extract_session_cookie(headers: &HeaderMap) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let trimmed = part.trim();
        if let Some(val) = trimmed.strip_prefix(&format!("{SESSION_COOKIE_NAME}="))
            && !val.is_empty()
        {
            return Some(val.to_string());
        }
    }
    None
}

/// Authenticates a request via `Authorization: Bearer <token>` or `verk_session` cookie.
pub async fn authenticate_request(
    services: &AppServices,
    headers: &HeaderMap,
) -> Result<ResolvedAuth, ApiError> {
    if let Some(auth_val) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        && let Some(token) = auth_val
            .strip_prefix("Bearer ")
            .or_else(|| auth_val.strip_prefix("bearer "))
    {
        let (principal, scoped_team_id, key_role_cap) =
            authenticate_bearer(&services.db, token.trim()).await?;
        return Ok(ResolvedAuth {
            principal,
            scoped_team_id,
            key_role_cap,
        });
    }

    if let Some(cookie_token) = extract_session_cookie(headers) {
        let principal = authenticate_session(&services.db, &cookie_token).await?;
        return Ok(ResolvedAuth {
            principal,
            scoped_team_id: None,
            key_role_cap: None,
        });
    }

    Err(ApiError(DomainError::unauthorized(
        "Authentication required",
    )))
}

/// Personal and organization administration must not inherit the human
/// creator's authority from a scoped API, OAuth or service credential.
pub async fn require_session(
    services: &AppServices,
    headers: &HeaderMap,
) -> ApiResult<ResolvedAuth> {
    let auth = authenticate_request(services, headers).await?;
    if auth.principal.via != verk_domain::AuthVia::Session {
        return Err(ApiError(DomainError::forbidden(
            "A signed-in user session is required",
        )));
    }
    Ok(auth)
}

/// Authenticates and resolves team membership + role cap + guest scoping.
pub async fn authenticate_team(
    services: &AppServices,
    headers: &HeaderMap,
    team_id_or_slug: &str,
    min_role: Role,
) -> Result<TeamActor, ApiError> {
    let auth = authenticate_request(services, headers).await?;
    let actor = resolve_team_actor(
        &services.db,
        auth.principal,
        team_id_or_slug,
        min_role,
        auth.key_role_cap,
    )
    .await?;
    if let Some(scoped) = auth.scoped_team_id
        && scoped != actor.team_id
    {
        return Err(ApiError(DomainError::forbidden(
            "Credential is scoped to a different team",
        )));
    }
    Ok(actor)
}

/// Parses `If-Match` header (`"3"`, `3`, `W/"3"`) into an optimistic concurrency revision integer.
pub fn parse_if_match(headers: &HeaderMap) -> Option<i64> {
    let raw = headers.get(header::IF_MATCH)?.to_str().ok()?.trim();
    let stripped = raw
        .strip_prefix("W/")
        .unwrap_or(raw)
        .trim_matches('"')
        .trim();
    stripped.parse::<i64>().ok()
}

/// None requests a session cookie. Zero explicitly clears the cookie on sign-out.
pub fn build_session_cookie(token: &str, max_age_secs: impl Into<Option<i64>>) -> HeaderValue {
    let mut cookie = format!("{SESSION_COOKIE_NAME}={token}; Path=/; HttpOnly; SameSite=Lax");
    if let Some(seconds) = max_age_secs.into() {
        cookie.push_str(&format!("; Max-Age={seconds}"));
    }
    HeaderValue::from_str(&cookie).unwrap_or_else(|_| HeaderValue::from_static(""))
}
