//! Typed GitHub REST and Device Authorization client.
//! Enforces fixed-host HTTPS requests, disables cross-host redirects so bearer
//! credentials can never leak, pins the GitHub API version, tracks rate limits,
//! and supports conditional ETag requests and bounded pagination.

use std::collections::HashMap;
use std::time::Duration;

use reqwest::header::{ACCEPT, AUTHORIZATION, ETAG, IF_NONE_MATCH, LINK, RETRY_AFTER, USER_AGENT};
use serde::{Deserialize, Serialize};
use url::Url;
use verk_domain::{DomainError, DomainResult, GITHUB_API_VERSION};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubEndpoints {
    pub web_base: String,
    pub api_base: String,
    pub allow_loopback_http: bool,
}

impl GitHubEndpoints {
    pub fn production() -> Self {
        Self {
            web_base: "https://github.com".to_string(),
            api_base: "https://api.github.com".to_string(),
            allow_loopback_http: false,
        }
    }

    /// Explicitly scoped test constructor for local mock provider HTTP servers.
    pub fn for_local_mock(base_url: impl Into<String>) -> DomainResult<Self> {
        let base = base_url.into();
        let parsed = Url::parse(&base)
            .map_err(|_| DomainError::validation("Invalid mock GitHub base URL"))?;
        let host = parsed.host_str().unwrap_or("");
        if !matches!(host, "127.0.0.1" | "localhost") || parsed.scheme() != "http" {
            return Err(DomainError::validation(
                "Mock GitHub endpoints must use http://127.0.0.1 or http://localhost",
            ));
        }
        let trimmed = base.trim_end_matches('/').to_string();
        Ok(Self {
            web_base: trimmed.clone(),
            api_base: trimmed,
            allow_loopback_http: true,
        })
    }
}

#[derive(Debug, Clone, Default)]
pub struct RateLimitInfo {
    pub remaining: Option<i64>,
    pub reset_at_ms: Option<i64>,
    pub retry_after_secs: Option<u64>,
}

#[derive(Debug)]
pub enum GitHubApiError {
    Unauthorized,
    RateLimited {
        retry_after_secs: u64,
        reset_at_ms: Option<i64>,
        message: String,
    },
    PermissionDenied {
        status: u16,
        message: String,
    },
    NotFound {
        message: String,
    },
    Transient {
        status: u16,
        message: String,
    },
    Protocol(String),
}

impl GitHubApiError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized => "GITHUB_UNAUTHORIZED",
            Self::RateLimited { .. } => "GITHUB_RATE_LIMITED",
            Self::PermissionDenied { .. } => "GITHUB_PERMISSION_DENIED",
            Self::NotFound { .. } => "GITHUB_NOT_FOUND",
            Self::Transient { .. } => "GITHUB_TRANSIENT",
            Self::Protocol(_) => "GITHUB_PROTOCOL",
        }
    }

    pub fn sanitized_message(&self) -> String {
        match self {
            Self::Unauthorized => "GitHub authorization expired or was revoked.".to_string(),
            Self::RateLimited { message, .. } => message.clone(),
            Self::PermissionDenied { message, .. } => message.clone(),
            Self::NotFound { message } => message.clone(),
            Self::Transient { message, .. } => message.clone(),
            Self::Protocol(msg) => msg.clone(),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ConditionalResponse<T> {
    pub data: Option<T>,
    pub not_modified: bool,
    pub etag: Option<String>,
    pub next_url: Option<String>,
    pub rate_limit: RateLimitInfo,
}

#[derive(Debug, Deserialize)]
pub struct DeviceCodeResponse {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: i64,
    #[serde(default = "default_interval")]
    pub interval: i64,
}

fn default_interval() -> i64 {
    5
}

#[derive(Debug, Deserialize)]
pub struct OAuthTokenExchangeResponse {
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub token_type: Option<String>,
    pub scope: Option<String>,
    pub expires_in: Option<i64>,
    pub refresh_token_expires_in: Option<i64>,
    pub error: Option<String>,
    pub error_description: Option<String>,
    pub interval: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubUser {
    pub id: i64,
    pub login: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub r#type: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubInstallationsResponse {
    #[serde(default)]
    pub total_count: i64,
    #[serde(default)]
    pub installations: Vec<GitHubInstallationDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubInstallationDto {
    pub id: i64,
    pub account: GitHubAccountDto,
    #[serde(default)]
    pub target_type: Option<String>,
    #[serde(default)]
    pub repository_selection: Option<String>,
    #[serde(default)]
    pub permissions: HashMap<String, String>,
    #[serde(default)]
    pub suspended_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubAccountDto {
    pub id: i64,
    pub login: String,
    #[serde(default)]
    pub r#type: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubInstallationReposResponse {
    #[serde(default)]
    pub total_count: i64,
    #[serde(default)]
    pub repositories: Vec<GitHubRepoDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubRepoDto {
    pub id: i64,
    pub name: String,
    pub full_name: String,
    #[serde(default)]
    pub private: bool,
    #[serde(default)]
    pub default_branch: Option<String>,
    pub html_url: String,
    pub owner: GitHubAccountDto,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubPullRequestDto {
    pub id: i64,
    pub number: i64,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    pub html_url: String,
    pub state: String,
    #[serde(default)]
    pub draft: bool,
    pub head: GitHubPullBranchDto,
    pub base: GitHubPullBranchDto,
    #[serde(default)]
    pub user: Option<GitHubUser>,
    #[serde(default)]
    pub merged: Option<bool>,
    #[serde(default)]
    pub merged_at: Option<String>,
    #[serde(default)]
    pub closed_at: Option<String>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubPullBranchDto {
    #[serde(rename = "ref")]
    pub ref_name: String,
    pub sha: String,
    #[serde(default)]
    pub repo: Option<GitHubPullBranchRepoDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubPullBranchRepoDto {
    pub id: i64,
    pub full_name: String,
    #[serde(default)]
    pub fork: bool,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubReviewDto {
    pub id: i64,
    pub state: String,
    #[serde(default)]
    pub commit_id: Option<String>,
    #[serde(default)]
    pub submitted_at: Option<String>,
    #[serde(default)]
    pub user: Option<GitHubUser>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubCheckRunsResponse {
    #[serde(default)]
    pub total_count: i64,
    #[serde(default)]
    pub check_runs: Vec<GitHubCheckRunDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubCheckRunDto {
    pub id: i64,
    pub name: String,
    pub status: String,
    #[serde(default)]
    pub conclusion: Option<String>,
    #[serde(default)]
    pub head_sha: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubCombinedStatusDto {
    pub state: String,
    #[serde(default)]
    pub sha: Option<String>,
    #[serde(default)]
    pub statuses: Vec<GitHubCommitStatusDto>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubCommitStatusDto {
    pub context: String,
    pub state: String,
    #[serde(default)]
    pub target_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubIssueDto {
    pub id: i64,
    pub number: i64,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    pub state: String,
    pub html_url: String,
    pub updated_at: String,
    #[serde(default)]
    pub labels: Vec<GitHubLabelDto>,
    /// Present when the item returned by `/issues` is actually a pull request.
    #[serde(default)]
    pub pull_request: Option<serde_json::Value>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubLabelDto {
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubDeploymentDto {
    pub id: i64,
    pub sha: String,
    #[serde(default)]
    pub environment: Option<String>,
    pub updated_at: String,
}

#[derive(Clone)]
pub struct GitHubClient {
    http: reqwest::Client,
    endpoints: GitHubEndpoints,
}

impl GitHubClient {
    pub fn new(endpoints: GitHubEndpoints) -> DomainResult<Self> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| {
                DomainError::Internal(format!("Failed to initialize GitHub HTTP client: {e}"))
            })?;
        Ok(Self { http, endpoints })
    }

    pub fn endpoints(&self) -> &GitHubEndpoints {
        &self.endpoints
    }

    fn validate_target_url(&self, raw: &str, allowed_base: &str) -> Result<Url, GitHubApiError> {
        let base = Url::parse(allowed_base)
            .map_err(|_| GitHubApiError::Protocol("Invalid GitHub endpoint base".to_string()))?;
        let target = Url::parse(raw)
            .map_err(|_| GitHubApiError::Protocol("Invalid GitHub request URL".to_string()))?;
        if !self.endpoints.allow_loopback_http && target.scheme() != "https" {
            return Err(GitHubApiError::Protocol(
                "GitHub requests must use HTTPS".to_string(),
            ));
        }
        if target.host_str() != base.host_str() || target.port() != base.port() {
            return Err(GitHubApiError::Protocol(
                "Refused cross-host GitHub request".to_string(),
            ));
        }
        if !target.username().is_empty() || target.password().is_some() {
            return Err(GitHubApiError::Protocol(
                "GitHub request URL must not contain userinfo".to_string(),
            ));
        }
        Ok(target)
    }

    /// Starts GitHub App Device Authorization (`POST /login/device/code`).
    pub async fn start_device_flow(
        &self,
        client_id: &str,
    ) -> Result<DeviceCodeResponse, GitHubApiError> {
        let url = format!("{}/login/device/code", self.endpoints.web_base);
        let parsed = self.validate_target_url(&url, &self.endpoints.web_base)?;
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&[("client_id", client_id)])
            .send()
            .await
            .map_err(|_| GitHubApiError::Transient {
                status: 0,
                message: "Could not reach GitHub to start device authorization.".to_string(),
            })?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            return Err(if status >= 500 {
                GitHubApiError::Transient {
                    status,
                    message: "GitHub device authorization service temporarily unavailable."
                        .to_string(),
                }
            } else {
                GitHubApiError::Protocol(format!(
                    "GitHub device authorization rejected request (HTTP {status})."
                ))
            });
        }
        resp.json::<DeviceCodeResponse>().await.map_err(|_| {
            GitHubApiError::Protocol("Invalid device code response from GitHub.".to_string())
        })
    }

    /// Polls GitHub App Device Authorization token endpoint (`POST /login/oauth/access_token`).
    pub async fn poll_device_token(
        &self,
        client_id: &str,
        device_code: &str,
    ) -> Result<OAuthTokenExchangeResponse, GitHubApiError> {
        let url = format!("{}/login/oauth/access_token", self.endpoints.web_base);
        let parsed = self.validate_target_url(&url, &self.endpoints.web_base)?;
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&[
                ("client_id", client_id),
                ("device_code", device_code),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ])
            .send()
            .await
            .map_err(|_| GitHubApiError::Transient {
                status: 0,
                message: "Could not reach GitHub to check authorization status.".to_string(),
            })?;
        let status = resp.status().as_u16();
        if status >= 500 {
            return Err(GitHubApiError::Transient {
                status,
                message: "GitHub authorization service returned a temporary error.".to_string(),
            });
        }
        resp.json::<OAuthTokenExchangeResponse>()
            .await
            .map_err(|_| {
                GitHubApiError::Protocol("Invalid token poll response from GitHub.".to_string())
            })
    }

    /// Refreshes an expiring GitHub App user access token (`POST /login/oauth/access_token`).
    pub async fn refresh_user_token(
        &self,
        client_id: &str,
        refresh_token: &str,
    ) -> Result<OAuthTokenExchangeResponse, GitHubApiError> {
        let url = format!("{}/login/oauth/access_token", self.endpoints.web_base);
        let parsed = self.validate_target_url(&url, &self.endpoints.web_base)?;
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&[
                ("client_id", client_id),
                ("grant_type", "refresh_token"),
                ("refresh_token", refresh_token),
            ])
            .send()
            .await
            .map_err(|_| GitHubApiError::Transient {
                status: 0,
                message: "Could not reach GitHub to refresh access token.".to_string(),
            })?;
        let status = resp.status().as_u16();
        if status >= 500 {
            return Err(GitHubApiError::Transient {
                status,
                message: "GitHub token refresh temporarily unavailable.".to_string(),
            });
        }
        resp.json::<OAuthTokenExchangeResponse>()
            .await
            .map_err(|_| {
                GitHubApiError::Protocol("Invalid token refresh response from GitHub.".to_string())
            })
    }

    async fn get_json<T: for<'de> Deserialize<'de>>(
        &self,
        access_token: &str,
        url: &str,
        etag: Option<&str>,
    ) -> Result<ConditionalResponse<T>, GitHubApiError> {
        let parsed = self.validate_target_url(url, &self.endpoints.api_base)?;
        let mut req = self
            .http
            .get(parsed)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
            .header(USER_AGENT, "verk-desktop");
        if let Some(tag) = etag.filter(|s| !s.trim().is_empty()) {
            req = req.header(IF_NONE_MATCH, tag);
        }

        let resp = req.send().await.map_err(|_| GitHubApiError::Transient {
            status: 0,
            message: "Network error contacting GitHub API.".to_string(),
        })?;

        let status = resp.status().as_u16();
        let headers = resp.headers().clone();
        let rate_limit = parse_rate_limit(&headers);
        let resp_etag = headers
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let next_url = headers
            .get(LINK)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_next_link)
            .filter(|next| {
                self.validate_target_url(next, &self.endpoints.api_base)
                    .is_ok()
            });

        if status == 304 {
            return Ok(ConditionalResponse {
                data: None,
                not_modified: true,
                etag: resp_etag.or_else(|| etag.map(str::to_owned)),
                next_url: None,
                rate_limit,
            });
        }
        if status == 401 {
            return Err(GitHubApiError::Unauthorized);
        }
        if status == 429 || (status == 403 && is_quota_exhausted(&rate_limit, &headers)) {
            let retry_after = rate_limit
                .retry_after_secs
                .or_else(|| {
                    rate_limit.reset_at_ms.map(|reset| {
                        let now = verk_domain::now_ms();
                        ((reset - now).max(1000) / 1000) as u64
                    })
                })
                .unwrap_or(60);
            return Err(GitHubApiError::RateLimited {
                retry_after_secs: retry_after.clamp(5, 3600),
                reset_at_ms: rate_limit.reset_at_ms,
                message: "GitHub API rate limit reached. Sync will retry automatically."
                    .to_string(),
            });
        }
        if status == 403 {
            return Err(GitHubApiError::PermissionDenied {
                status,
                message: "GitHub denied access to this resource. Check repository permissions or installation approval.".to_string(),
            });
        }
        if status == 404 {
            return Err(GitHubApiError::NotFound {
                message: "GitHub resource was not found or is no longer accessible.".to_string(),
            });
        }
        if (300..400).contains(&status) {
            return Err(GitHubApiError::Protocol(format!(
                "Blocked unexpected redirect from GitHub API (HTTP {status})."
            )));
        }
        if status >= 500 {
            return Err(GitHubApiError::Transient {
                status,
                message: format!("GitHub API temporarily returned HTTP {status}."),
            });
        }
        if !resp.status().is_success() {
            return Err(GitHubApiError::Protocol(format!(
                "GitHub API returned unexpected HTTP {status}."
            )));
        }

        let data = resp.json::<T>().await.map_err(|_| {
            GitHubApiError::Protocol("Failed to parse GitHub API JSON response.".to_string())
        })?;

        Ok(ConditionalResponse {
            data: Some(data),
            not_modified: false,
            etag: resp_etag,
            next_url,
            rate_limit,
        })
    }

    pub async fn get_authenticated_user(
        &self,
        access_token: &str,
    ) -> Result<GitHubUser, GitHubApiError> {
        let url = format!("{}/user", self.endpoints.api_base);
        let resp = self
            .get_json::<GitHubUser>(access_token, &url, None)
            .await?;
        resp.data
            .ok_or_else(|| GitHubApiError::Protocol("Empty user response from GitHub.".to_string()))
    }

    pub async fn list_user_installations(
        &self,
        access_token: &str,
        max_pages: usize,
    ) -> Result<(Vec<GitHubInstallationDto>, RateLimitInfo), GitHubApiError> {
        let mut url = format!(
            "{}/user/installations?per_page=100",
            self.endpoints.api_base
        );
        let mut out = Vec::new();
        let mut last_rate = RateLimitInfo::default();
        for _ in 0..max_pages.max(1) {
            let resp = self
                .get_json::<GitHubInstallationsResponse>(access_token, &url, None)
                .await?;
            last_rate = resp.rate_limit;
            if let Some(page) = resp.data {
                out.extend(page.installations);
            }
            match resp.next_url {
                Some(next) => url = next,
                None => break,
            }
        }
        Ok((out, last_rate))
    }

    pub async fn list_installation_repositories(
        &self,
        access_token: &str,
        installation_id: i64,
        max_pages: usize,
    ) -> Result<(Vec<GitHubRepoDto>, RateLimitInfo), GitHubApiError> {
        let mut url = format!(
            "{}/user/installations/{installation_id}/repositories?per_page=100",
            self.endpoints.api_base
        );
        let mut out = Vec::new();
        let mut last_rate = RateLimitInfo::default();
        for _ in 0..max_pages.max(1) {
            let resp = self
                .get_json::<GitHubInstallationReposResponse>(access_token, &url, None)
                .await?;
            last_rate = resp.rate_limit;
            if let Some(page) = resp.data {
                out.extend(page.repositories);
            }
            match resp.next_url {
                Some(next) => url = next,
                None => break,
            }
        }
        Ok((out, last_rate))
    }

    pub async fn get_repository(
        &self,
        access_token: &str,
        full_name: &str,
        etag: Option<&str>,
    ) -> Result<ConditionalResponse<GitHubRepoDto>, GitHubApiError> {
        let url = format!("{}/repos/{full_name}", self.endpoints.api_base);
        self.get_json(access_token, &url, etag).await
    }

    pub async fn list_pull_requests_page(
        &self,
        access_token: &str,
        full_name: &str,
        page_url: Option<&str>,
        etag: Option<&str>,
    ) -> Result<ConditionalResponse<Vec<GitHubPullRequestDto>>, GitHubApiError> {
        let default_url = format!(
            "{}/repos/{full_name}/pulls?state=all&sort=updated&direction=desc&per_page=50",
            self.endpoints.api_base
        );
        let url = page_url.unwrap_or(&default_url);
        self.get_json(
            access_token,
            url,
            if page_url.is_none() { etag } else { None },
        )
        .await
    }

    pub async fn get_pull_request(
        &self,
        access_token: &str,
        full_name: &str,
        number: i64,
    ) -> Result<ConditionalResponse<GitHubPullRequestDto>, GitHubApiError> {
        let url = format!(
            "{}/repos/{full_name}/pulls/{number}",
            self.endpoints.api_base
        );
        self.get_json(access_token, &url, None).await
    }

    pub async fn list_pull_request_reviews(
        &self,
        access_token: &str,
        full_name: &str,
        number: i64,
    ) -> Result<ConditionalResponse<Vec<GitHubReviewDto>>, GitHubApiError> {
        let url = format!(
            "{}/repos/{full_name}/pulls/{number}/reviews?per_page=100",
            self.endpoints.api_base
        );
        self.get_json(access_token, &url, None).await
    }

    pub async fn list_check_runs(
        &self,
        access_token: &str,
        full_name: &str,
        head_sha: &str,
    ) -> Result<ConditionalResponse<GitHubCheckRunsResponse>, GitHubApiError> {
        let url = format!(
            "{}/repos/{full_name}/commits/{head_sha}/check-runs?per_page=100",
            self.endpoints.api_base
        );
        self.get_json(access_token, &url, None).await
    }

    pub async fn get_combined_status(
        &self,
        access_token: &str,
        full_name: &str,
        head_sha: &str,
    ) -> Result<ConditionalResponse<GitHubCombinedStatusDto>, GitHubApiError> {
        let url = format!(
            "{}/repos/{full_name}/commits/{head_sha}/status",
            self.endpoints.api_base
        );
        self.get_json(access_token, &url, None).await
    }

    pub async fn list_issues_page(
        &self,
        access_token: &str,
        full_name: &str,
        state: &str,
        page_url: Option<&str>,
    ) -> Result<ConditionalResponse<Vec<GitHubIssueDto>>, GitHubApiError> {
        let state = match state {
            "open" | "closed" | "all" => state,
            _ => "open",
        };
        let default_url = format!(
            "{}/repos/{full_name}/issues?state={state}&sort=updated&direction=desc&per_page=50",
            self.endpoints.api_base
        );
        let url = page_url.unwrap_or(&default_url);
        self.get_json(access_token, url, None).await
    }

    pub async fn list_deployments(
        &self,
        access_token: &str,
        full_name: &str,
    ) -> Result<ConditionalResponse<Vec<GitHubDeploymentDto>>, GitHubApiError> {
        let url = format!(
            "{}/repos/{full_name}/deployments?per_page=25",
            self.endpoints.api_base
        );
        self.get_json(access_token, &url, None).await
    }
}

fn parse_rate_limit(headers: &reqwest::header::HeaderMap) -> RateLimitInfo {
    let remaining = headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok());
    let reset_at_ms = headers
        .get("x-ratelimit-reset")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<i64>().ok())
        .map(|secs| secs * 1000);
    let retry_after_secs = headers
        .get(RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.parse::<u64>().ok());
    RateLimitInfo {
        remaining,
        reset_at_ms,
        retry_after_secs,
    }
}

fn is_quota_exhausted(rate_limit: &RateLimitInfo, headers: &reqwest::header::HeaderMap) -> bool {
    rate_limit.remaining == Some(0) || headers.contains_key(RETRY_AFTER)
}

fn parse_next_link(header_val: &str) -> Option<String> {
    for part in header_val.split(',') {
        let mut segments = part.split(';');
        let url_part = segments.next()?.trim();
        let is_next = segments.any(|s| s.trim().eq_ignore_ascii_case("rel=\"next\""));
        if is_next && url_part.starts_with('<') && url_part.ends_with('>') {
            return Some(url_part[1..url_part.len() - 1].to_string());
        }
    }
    None
}

pub fn parse_rfc3339_ms(raw: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(raw)
        .ok()
        .map(|dt| dt.timestamp_millis())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_rfc5988_next_link_header() {
        let header = r#"<https://api.github.com/repositories/1/pulls?page=2>; rel="next", <https://api.github.com/repositories/1/pulls?page=5>; rel="last""#;
        assert_eq!(
            parse_next_link(header).as_deref(),
            Some("https://api.github.com/repositories/1/pulls?page=2")
        );
        assert_eq!(
            parse_next_link(r#"<https://api.github.com/repositories/1/pulls?page=1>; rel="prev""#),
            None
        );
    }

    #[test]
    fn rejects_cross_host_and_non_https_in_production() {
        let client = GitHubClient::new(GitHubEndpoints::production()).unwrap();
        assert!(
            client
                .validate_target_url("https://api.github.com/user", &client.endpoints.api_base)
                .is_ok()
        );
        assert!(
            client
                .validate_target_url("http://api.github.com/user", &client.endpoints.api_base)
                .is_err()
        );
        assert!(
            client
                .validate_target_url("https://evil.example/user", &client.endpoints.api_base)
                .is_err()
        );
        assert!(
            client
                .validate_target_url(
                    "https://user:pass@api.github.com/user",
                    &client.endpoints.api_base
                )
                .is_err()
        );
    }
}
