//! Fixed-host, no-redirect REST & OAuth client adapters for GitLab, Bitbucket,
//! and Azure DevOps. Normalizes user identity, repositories, merge/pull requests,
//! review/approval summaries, and CI pipeline/build/policy checks.

use std::time::Duration;

use reqwest::header::{ACCEPT, AUTHORIZATION, ETAG, IF_NONE_MATCH, RETRY_AFTER, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;
use verk_domain::{
    DomainError, DomainResult, GITHUB_MAX_NAME_LEN, GITHUB_MAX_REF_LEN, GITHUB_MAX_TITLE_LEN,
    GitHubCheckSummaryState, GitHubPullRequestState, GitHubReviewSummaryState, ScmProviderKind,
    sanitize_provider_text,
};

use crate::github::client::parse_rfc3339_ms;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmEndpoints {
    pub auth_base: String,
    pub api_base: String,
    pub web_base: String,
    pub allow_loopback_http: bool,
}

impl ScmEndpoints {
    pub fn production(
        provider: ScmProviderKind,
        instance_url: &str,
        tenant_id: Option<&str>,
    ) -> Self {
        let base = instance_url.trim_end_matches('/').to_string();
        match provider {
            ScmProviderKind::GitLab => Self {
                auth_base: base.clone(),
                api_base: format!("{base}/api/v4"),
                web_base: base,
                allow_loopback_http: false,
            },
            ScmProviderKind::Bitbucket => Self {
                auth_base: "https://bitbucket.org".to_string(),
                api_base: "https://api.bitbucket.org/2.0".to_string(),
                web_base: "https://bitbucket.org".to_string(),
                allow_loopback_http: false,
            },
            ScmProviderKind::AzureDevOps => {
                let tenant = tenant_id.unwrap_or("organizations");
                Self {
                    auth_base: format!("https://login.microsoftonline.com/{tenant}/oauth2/v2.0"),
                    api_base: base.clone(),
                    web_base: base,
                    allow_loopback_http: false,
                }
            }
        }
    }

    pub fn for_local_mock(base_url: impl Into<String>) -> DomainResult<Self> {
        let base = base_url.into();
        let parsed =
            Url::parse(&base).map_err(|_| DomainError::validation("Invalid mock SCM base URL"))?;
        let host = parsed.host_str().unwrap_or("");
        if !matches!(host, "127.0.0.1" | "localhost") || parsed.scheme() != "http" {
            return Err(DomainError::validation(
                "Mock SCM endpoints must use http://127.0.0.1 or http://localhost",
            ));
        }
        let trimmed = base.trim_end_matches('/').to_string();
        Ok(Self {
            auth_base: trimmed.clone(),
            api_base: trimmed.clone(),
            web_base: trimmed,
            allow_loopback_http: true,
        })
    }
}

#[derive(Debug)]
pub enum ScmApiError {
    Unauthorized,
    RateLimited {
        retry_after_secs: u64,
        reset_at_ms: Option<i64>,
        message: String,
    },
    PermissionDenied(String),
    NotFound(String),
    Transient(String),
    Protocol(String),
}

impl ScmApiError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthorized => "SCM_UNAUTHORIZED",
            Self::RateLimited { .. } => "SCM_RATE_LIMITED",
            Self::PermissionDenied(_) => "SCM_PERMISSION_DENIED",
            Self::NotFound(_) => "SCM_NOT_FOUND",
            Self::Transient(_) => "SCM_TRANSIENT",
            Self::Protocol(_) => "SCM_PROTOCOL",
        }
    }

    pub fn message(&self) -> String {
        match self {
            Self::Unauthorized => "Provider authorization expired or was revoked.".to_string(),
            Self::RateLimited { message, .. }
            | Self::PermissionDenied(message)
            | Self::NotFound(message)
            | Self::Transient(message)
            | Self::Protocol(message) => message.clone(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct ScmDeviceCodeResponse {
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

#[derive(Debug, Clone, Deserialize)]
pub struct ScmTokenResponse {
    pub access_token: Option<String>,
    pub refresh_token: Option<String>,
    pub token_type: Option<String>,
    pub scope: Option<String>,
    pub expires_in: Option<i64>,
    pub error: Option<String>,
    pub error_description: Option<String>,
    pub interval: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedUser {
    pub external_id: String,
    pub login: String,
    pub display_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedRepo {
    pub external_repo_id: String,
    pub owner_namespace: String,
    pub name: String,
    pub full_name: String,
    pub private: bool,
    pub default_branch: String,
    pub html_url: String,
}

#[derive(Debug, Clone)]
pub struct NormalizedReviewSummary {
    pub state: GitHubReviewSummaryState,
    pub approved_count: i64,
    pub changes_requested_count: i64,
    pub head_sha: Option<String>,
    pub reviews_json: String,
}

#[derive(Debug, Clone)]
pub struct NormalizedCheckSummary {
    pub state: GitHubCheckSummaryState,
    pub total: i64,
    pub passing: i64,
    pub failing: i64,
    pub pending: i64,
    pub head_sha: Option<String>,
    pub checks_json: String,
}

#[derive(Debug, Clone)]
pub struct NormalizedChangeRequest {
    pub external_cr_id: String,
    pub number: i64,
    pub title: String,
    pub body: String,
    pub html_url: String,
    pub state: GitHubPullRequestState,
    pub draft: bool,
    pub head_ref: String,
    pub head_sha: String,
    pub is_fork: bool,
    pub base_ref: String,
    pub base_sha: String,
    pub author_login: String,
    pub author_type: String,
    pub merged: bool,
    pub merged_at: Option<i64>,
    pub closed_at: Option<i64>,
    pub provider_updated_at: i64,
    pub inline_reviews: Option<NormalizedReviewSummary>,
    pub inline_checks: Option<NormalizedCheckSummary>,
}

#[derive(Debug, Clone)]
pub struct ScmCrPage {
    pub items: Vec<NormalizedChangeRequest>,
    pub not_modified: bool,
    pub etag: Option<String>,
    pub rate_limit_remaining: Option<i64>,
}

#[derive(Clone)]
pub struct ScmClient {
    http: reqwest::Client,
    provider: ScmProviderKind,
    endpoints: ScmEndpoints,
}

impl ScmClient {
    pub fn new(provider: ScmProviderKind, endpoints: ScmEndpoints) -> DomainResult<Self> {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| DomainError::Internal(format!("Failed to build SCM HTTP client: {e}")))?;
        Ok(Self {
            http,
            provider,
            endpoints,
        })
    }

    fn validate_url(&self, raw: &str, allowed_base: &str) -> Result<Url, ScmApiError> {
        let base = Url::parse(allowed_base)
            .map_err(|_| ScmApiError::Protocol("Invalid SCM base URL".to_string()))?;
        let target = Url::parse(raw)
            .map_err(|_| ScmApiError::Protocol("Invalid SCM target URL".to_string()))?;
        if !self.endpoints.allow_loopback_http && target.scheme() != "https" {
            return Err(ScmApiError::Protocol(
                "SCM requests must use HTTPS".to_string(),
            ));
        }
        if target.host_str() != base.host_str() || target.port() != base.port() {
            return Err(ScmApiError::Protocol(
                "Blocked cross-host SCM request".to_string(),
            ));
        }
        if !target.username().is_empty() || target.password().is_some() {
            return Err(ScmApiError::Protocol(
                "SCM URL must not contain userinfo".to_string(),
            ));
        }
        Ok(target)
    }

    pub fn build_authorize_url(
        &self,
        client_id: &str,
        redirect_uri: &str,
        scopes: &str,
        state: &str,
        code_challenge: &str,
    ) -> DomainResult<String> {
        let path = match self.provider {
            ScmProviderKind::GitLab => format!("{}/oauth/authorize", self.endpoints.auth_base),
            ScmProviderKind::Bitbucket => {
                format!("{}/site/oauth2/authorize", self.endpoints.auth_base)
            }
            ScmProviderKind::AzureDevOps => format!("{}/authorize", self.endpoints.auth_base),
        };
        let url = Url::parse_with_params(
            &path,
            &[
                ("client_id", client_id),
                ("redirect_uri", redirect_uri),
                ("response_type", "code"),
                ("scope", scopes),
                ("state", state),
                ("code_challenge", code_challenge),
                ("code_challenge_method", "S256"),
            ],
        )
        .map_err(|_| DomainError::Internal("Failed to construct authorize URL".into()))?;
        Ok(url.into())
    }

    fn token_endpoint(&self) -> String {
        match self.provider {
            ScmProviderKind::GitLab => format!("{}/oauth/token", self.endpoints.auth_base),
            ScmProviderKind::Bitbucket => {
                format!("{}/site/oauth2/access_token", self.endpoints.auth_base)
            }
            ScmProviderKind::AzureDevOps => format!("{}/token", self.endpoints.auth_base),
        }
    }

    fn device_code_endpoint(&self) -> Result<String, ScmApiError> {
        match self.provider {
            ScmProviderKind::GitLab => Ok(format!(
                "{}/oauth/authorize_device",
                self.endpoints.auth_base
            )),
            ScmProviderKind::AzureDevOps => Ok(format!("{}/devicecode", self.endpoints.auth_base)),
            ScmProviderKind::Bitbucket => Err(ScmApiError::Protocol(
                "Bitbucket Cloud uses browser OAuth PKCE rather than device code flow.".to_string(),
            )),
        }
    }

    pub async fn start_device_flow(
        &self,
        client_id: &str,
        scopes: &str,
    ) -> Result<ScmDeviceCodeResponse, ScmApiError> {
        let endpoint = self.device_code_endpoint()?;
        let parsed = self.validate_url(&endpoint, &self.endpoints.auth_base)?;
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&[("client_id", client_id), ("scope", scopes)])
            .send()
            .await
            .map_err(|_| ScmApiError::Transient("Network error starting device flow.".into()))?;
        let status = resp.status().as_u16();
        if !resp.status().is_success() {
            return Err(if status >= 500 {
                ScmApiError::Transient(format!("Device authorization returned HTTP {status}."))
            } else {
                ScmApiError::Protocol(format!("Device authorization rejected (HTTP {status})."))
            });
        }
        resp.json::<ScmDeviceCodeResponse>()
            .await
            .map_err(|_| ScmApiError::Protocol("Invalid device code response.".into()))
    }

    pub async fn poll_device_token(
        &self,
        client_id: &str,
        device_code: &str,
    ) -> Result<ScmTokenResponse, ScmApiError> {
        let endpoint = self.token_endpoint();
        let parsed = self.validate_url(&endpoint, &self.endpoints.auth_base)?;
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
            .map_err(|_| ScmApiError::Transient("Network error polling authorization.".into()))?;
        if resp.status().as_u16() >= 500 {
            return Err(ScmApiError::Transient(
                "Authorization endpoint temporarily unavailable.".into(),
            ));
        }
        resp.json::<ScmTokenResponse>()
            .await
            .map_err(|_| ScmApiError::Protocol("Invalid token poll response.".into()))
    }

    pub async fn exchange_oauth_code(
        &self,
        client_id: &str,
        client_secret: Option<&str>,
        redirect_uri: &str,
        code: &str,
        code_verifier: &str,
    ) -> Result<ScmTokenResponse, ScmApiError> {
        let endpoint = self.token_endpoint();
        let parsed = self.validate_url(&endpoint, &self.endpoints.auth_base)?;
        let mut form = vec![
            ("client_id", client_id.to_string()),
            ("grant_type", "authorization_code".to_string()),
            ("code", code.to_string()),
            ("redirect_uri", redirect_uri.to_string()),
            ("code_verifier", code_verifier.to_string()),
        ];
        if let Some(secret) = client_secret.filter(|s| !s.is_empty()) {
            form.push(("client_secret", secret.to_string()));
        }
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&form)
            .send()
            .await
            .map_err(|_| ScmApiError::Transient("Network error exchanging OAuth code.".into()))?;
        if resp.status().as_u16() >= 500 {
            return Err(ScmApiError::Transient(
                "OAuth token endpoint temporarily unavailable.".into(),
            ));
        }
        resp.json::<ScmTokenResponse>()
            .await
            .map_err(|_| ScmApiError::Protocol("Invalid OAuth token exchange response.".into()))
    }

    pub async fn refresh_token(
        &self,
        client_id: &str,
        client_secret: Option<&str>,
        refresh_token: &str,
        scopes: &str,
    ) -> Result<ScmTokenResponse, ScmApiError> {
        let endpoint = self.token_endpoint();
        let parsed = self.validate_url(&endpoint, &self.endpoints.auth_base)?;
        let mut form = vec![
            ("client_id", client_id.to_string()),
            ("grant_type", "refresh_token".to_string()),
            ("refresh_token", refresh_token.to_string()),
        ];
        if let Some(secret) = client_secret.filter(|s| !s.is_empty()) {
            form.push(("client_secret", secret.to_string()));
        }
        if self.provider == ScmProviderKind::AzureDevOps {
            form.push(("scope", scopes.to_string()));
        }
        let resp = self
            .http
            .post(parsed)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop")
            .form(&form)
            .send()
            .await
            .map_err(|_| ScmApiError::Transient("Network error refreshing access token.".into()))?;
        if resp.status().as_u16() >= 500 {
            return Err(ScmApiError::Transient(
                "Token refresh temporarily unavailable.".into(),
            ));
        }
        resp.json::<ScmTokenResponse>()
            .await
            .map_err(|_| ScmApiError::Protocol("Invalid refresh token response.".into()))
    }

    async fn get_value(
        &self,
        access_token: &str,
        url: &str,
        etag: Option<&str>,
    ) -> Result<(Option<Value>, bool, Option<String>, Option<i64>), ScmApiError> {
        let parsed = self.validate_url(url, &self.endpoints.api_base)?;
        let mut req = self
            .http
            .get(parsed)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "verk-desktop");
        if let Some(tag) = etag.filter(|s| !s.trim().is_empty()) {
            req = req.header(IF_NONE_MATCH, tag);
        }
        let resp = req
            .send()
            .await
            .map_err(|_| ScmApiError::Transient("Network error contacting SCM API.".into()))?;
        let status = resp.status().as_u16();
        let headers = resp.headers().clone();
        let resp_etag = headers
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let rate_remaining = headers
            .get("ratelimit-remaining")
            .or_else(|| headers.get("x-ratelimit-remaining"))
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<i64>().ok());
        let retry_after = headers
            .get(RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok());

        if status == 304 {
            return Ok((
                None,
                true,
                resp_etag.or_else(|| etag.map(str::to_owned)),
                rate_remaining,
            ));
        }
        if status == 401 {
            return Err(ScmApiError::Unauthorized);
        }
        if status == 429 || (status == 403 && rate_remaining == Some(0)) {
            return Err(ScmApiError::RateLimited {
                retry_after_secs: retry_after.unwrap_or(60).clamp(5, 3600),
                reset_at_ms: None,
                message: format!(
                    "{} API rate limit reached. Sync will retry automatically.",
                    self.provider.display_name()
                ),
            });
        }
        if status == 403 {
            return Err(ScmApiError::PermissionDenied(format!(
                "{} denied access to this repository or resource.",
                self.provider.display_name()
            )));
        }
        if status == 404 {
            return Err(ScmApiError::NotFound(format!(
                "{} resource was not found or is no longer accessible.",
                self.provider.display_name()
            )));
        }
        if (300..400).contains(&status) {
            return Err(ScmApiError::Protocol(format!(
                "Blocked unexpected redirect from {} API (HTTP {status}).",
                self.provider.display_name()
            )));
        }
        if status >= 500 {
            return Err(ScmApiError::Transient(format!(
                "{} API temporarily returned HTTP {status}.",
                self.provider.display_name()
            )));
        }
        if !resp.status().is_success() {
            return Err(ScmApiError::Protocol(format!(
                "{} API returned HTTP {status}.",
                self.provider.display_name()
            )));
        }
        let val = resp
            .json::<Value>()
            .await
            .map_err(|_| ScmApiError::Protocol("Failed to parse SCM API JSON.".into()))?;
        Ok((Some(val), false, resp_etag, rate_remaining))
    }

    pub async fn get_authenticated_user(
        &self,
        access_token: &str,
        organization_name: Option<&str>,
    ) -> Result<NormalizedUser, ScmApiError> {
        match self.provider {
            ScmProviderKind::GitLab => {
                let url = format!("{}/user", self.endpoints.api_base);
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let v = val.ok_or_else(|| ScmApiError::Protocol("Empty GitLab user".into()))?;
                let id = v["id"]
                    .as_i64()
                    .map(|n| n.to_string())
                    .or_else(|| v["id"].as_str().map(str::to_owned))
                    .ok_or_else(|| ScmApiError::Protocol("Missing GitLab user id".into()))?;
                let login = v["username"].as_str().unwrap_or("gitlab-user").to_string();
                let name = v["name"].as_str().map(str::to_owned);
                Ok(NormalizedUser {
                    external_id: id,
                    login: sanitize_provider_text(&login, GITHUB_MAX_NAME_LEN),
                    display_name: name.map(|n| sanitize_provider_text(&n, GITHUB_MAX_NAME_LEN)),
                })
            }
            ScmProviderKind::Bitbucket => {
                let url = format!("{}/user", self.endpoints.api_base);
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let v = val.ok_or_else(|| ScmApiError::Protocol("Empty Bitbucket user".into()))?;
                let id = v["account_id"]
                    .as_str()
                    .or_else(|| v["uuid"].as_str())
                    .ok_or_else(|| ScmApiError::Protocol("Missing Bitbucket account_id".into()))?
                    .to_string();
                let login = v["username"]
                    .as_str()
                    .or_else(|| v["nickname"].as_str())
                    .unwrap_or("bitbucket-user")
                    .to_string();
                let name = v["display_name"].as_str().map(str::to_owned);
                Ok(NormalizedUser {
                    external_id: id,
                    login: sanitize_provider_text(&login, GITHUB_MAX_NAME_LEN),
                    display_name: name.map(|n| sanitize_provider_text(&n, GITHUB_MAX_NAME_LEN)),
                })
            }
            ScmProviderKind::AzureDevOps => {
                let org = organization_name
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        ScmApiError::Protocol("Azure DevOps organization name is required.".into())
                    })?;
                let url = format!(
                    "{}/{org}/_apis/connectionData?api-version=7.1-preview",
                    self.endpoints.api_base
                );
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let v =
                    val.ok_or_else(|| ScmApiError::Protocol("Empty Azure DevOps profile".into()))?;
                let auth_user = &v["authenticatedUser"];
                let id = auth_user["id"]
                    .as_str()
                    .or_else(|| v["id"].as_str())
                    .ok_or_else(|| ScmApiError::Protocol("Missing Azure DevOps user id".into()))?
                    .to_string();
                let login = auth_user
                    .pointer("/properties/Account/$value")
                    .and_then(Value::as_str)
                    .or_else(|| auth_user["providerDisplayName"].as_str())
                    .or_else(|| v["displayName"].as_str())
                    .unwrap_or("ado-user")
                    .to_string();
                let name = auth_user["providerDisplayName"]
                    .as_str()
                    .or_else(|| v["displayName"].as_str())
                    .map(str::to_owned);
                Ok(NormalizedUser {
                    external_id: id,
                    login: sanitize_provider_text(&login, GITHUB_MAX_NAME_LEN),
                    display_name: name.map(|n| sanitize_provider_text(&n, GITHUB_MAX_NAME_LEN)),
                })
            }
        }
    }

    pub async fn list_repositories(
        &self,
        access_token: &str,
        organization_name: Option<&str>,
    ) -> Result<Vec<NormalizedRepo>, ScmApiError> {
        match self.provider {
            ScmProviderKind::GitLab => {
                let url = format!(
                    "{}/projects?membership=true&simple=false&per_page=100&order_by=last_activity_at",
                    self.endpoints.api_base
                );
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let arr = val.and_then(|v| v.as_array().cloned()).unwrap_or_default();
                Ok(arr
                    .into_iter()
                    .filter_map(|p| {
                        let id = p["id"].as_i64()?.to_string();
                        let full = p["path_with_namespace"].as_str()?.to_string();
                        let name = p["name"].as_str().unwrap_or(&full).to_string();
                        let ns = p
                            .pointer("/namespace/full_path")
                            .and_then(Value::as_str)
                            .unwrap_or_else(|| full.rsplit_once('/').map_or("", |(a, _)| a))
                            .to_string();
                        let visibility = p["visibility"].as_str().unwrap_or("private");
                        let default_branch = p["default_branch"].as_str().unwrap_or("main");
                        let web_url = p["web_url"]
                            .as_str()
                            .map(str::to_owned)
                            .unwrap_or_else(|| format!("{}/{full}", self.endpoints.web_base));
                        Some(NormalizedRepo {
                            external_repo_id: id,
                            owner_namespace: sanitize_provider_text(&ns, GITHUB_MAX_NAME_LEN),
                            name: sanitize_provider_text(&name, GITHUB_MAX_NAME_LEN),
                            full_name: sanitize_provider_text(&full, GITHUB_MAX_NAME_LEN),
                            private: visibility != "public",
                            default_branch: sanitize_provider_text(
                                default_branch,
                                GITHUB_MAX_REF_LEN,
                            ),
                            html_url: web_url,
                        })
                    })
                    .collect())
            }
            ScmProviderKind::Bitbucket => {
                let url = format!(
                    "{}/repositories?role=member&pagelen=100",
                    self.endpoints.api_base
                );
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let arr = val
                    .and_then(|v| v.get("values").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                Ok(arr
                    .into_iter()
                    .filter_map(|r| {
                        let id = r["uuid"].as_str()?.to_string();
                        let full = r["full_name"].as_str()?.to_string();
                        let name = r["slug"]
                            .as_str()
                            .or_else(|| r["name"].as_str())
                            .unwrap_or(&full)
                            .to_string();
                        let ws = r
                            .pointer("/workspace/slug")
                            .and_then(Value::as_str)
                            .unwrap_or_else(|| full.split('/').next().unwrap_or(""))
                            .to_string();
                        let private = r["is_private"].as_bool().unwrap_or(true);
                        let default_branch = r
                            .pointer("/mainbranch/name")
                            .and_then(Value::as_str)
                            .unwrap_or("main");
                        let html_url = r
                            .pointer("/links/html/href")
                            .and_then(Value::as_str)
                            .map(str::to_owned)
                            .unwrap_or_else(|| format!("{}/{full}", self.endpoints.web_base));
                        Some(NormalizedRepo {
                            external_repo_id: id,
                            owner_namespace: sanitize_provider_text(&ws, GITHUB_MAX_NAME_LEN),
                            name: sanitize_provider_text(&name, GITHUB_MAX_NAME_LEN),
                            full_name: sanitize_provider_text(&full, GITHUB_MAX_NAME_LEN),
                            private,
                            default_branch: sanitize_provider_text(
                                default_branch,
                                GITHUB_MAX_REF_LEN,
                            ),
                            html_url,
                        })
                    })
                    .collect())
            }
            ScmProviderKind::AzureDevOps => {
                let org = organization_name
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        ScmApiError::Protocol("Azure DevOps organization name is required.".into())
                    })?;
                let url = format!(
                    "{}/{org}/_apis/git/repositories?api-version=7.1",
                    self.endpoints.api_base
                );
                let (val, _, _, _) = self.get_value(access_token, &url, None).await?;
                let arr = val
                    .and_then(|v| v.get("value").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                Ok(arr
                    .into_iter()
                    .filter_map(|r| {
                        let id = r["id"].as_str()?.to_string();
                        let name = r["name"].as_str()?.to_string();
                        let proj = r
                            .pointer("/project/name")
                            .and_then(Value::as_str)
                            .unwrap_or("DefaultProject");
                        let full = format!("{org}/{proj}/{name}");
                        let default_branch = r["defaultBranch"]
                            .as_str()
                            .unwrap_or("refs/heads/main")
                            .strip_prefix("refs/heads/")
                            .unwrap_or("main");
                        let private = r
                            .pointer("/project/visibility")
                            .and_then(Value::as_str)
                            .unwrap_or("private")
                            != "public";
                        let html_url =
                            r["webUrl"].as_str().map(str::to_owned).unwrap_or_else(|| {
                                format!("{}/{org}/{proj}/_git/{name}", self.endpoints.web_base)
                            });
                        Some(NormalizedRepo {
                            external_repo_id: id,
                            owner_namespace: sanitize_provider_text(
                                &format!("{org}/{proj}"),
                                GITHUB_MAX_NAME_LEN,
                            ),
                            name: sanitize_provider_text(&name, GITHUB_MAX_NAME_LEN),
                            full_name: sanitize_provider_text(&full, GITHUB_MAX_NAME_LEN),
                            private,
                            default_branch: sanitize_provider_text(
                                default_branch,
                                GITHUB_MAX_REF_LEN,
                            ),
                            html_url,
                        })
                    })
                    .collect())
            }
        }
    }

    /// Lists normalized Merge Requests / Pull Requests for a mapped repository.
    pub async fn list_change_requests(
        &self,
        access_token: &str,
        external_repo_id: &str,
        repo_full_name: &str,
        etag: Option<&str>,
    ) -> Result<ScmCrPage, ScmApiError> {
        let now = verk_domain::now_ms();
        match self.provider {
            ScmProviderKind::GitLab => {
                let encoded = percent_encoding::utf8_percent_encode(
                    external_repo_id,
                    percent_encoding::NON_ALPHANUMERIC,
                );
                let url = format!(
                    "{}/projects/{encoded}/merge_requests?state=all&order_by=updated_at&sort=desc&per_page=50",
                    self.endpoints.api_base
                );
                let (val, not_mod, resp_etag, rate) =
                    self.get_value(access_token, &url, etag).await?;
                if not_mod {
                    return Ok(ScmCrPage {
                        items: Vec::new(),
                        not_modified: true,
                        etag: resp_etag,
                        rate_limit_remaining: rate,
                    });
                }
                let arr = val.and_then(|v| v.as_array().cloned()).unwrap_or_default();
                let items = arr
                    .into_iter()
                    .filter_map(|mr| {
                        let iid = mr["iid"].as_i64()?;
                        let id = mr["id"].as_i64().unwrap_or(iid).to_string();
                        let state_raw = mr["state"].as_str().unwrap_or("opened");
                        let merged_at = mr["merged_at"].as_str().and_then(parse_rfc3339_ms);
                        let closed_at = mr["closed_at"].as_str().and_then(parse_rfc3339_ms);
                        let is_merged = state_raw == "merged" || merged_at.is_some();
                        let state = if is_merged {
                            GitHubPullRequestState::Merged
                        } else if state_raw == "opened" {
                            GitHubPullRequestState::Open
                        } else {
                            GitHubPullRequestState::Closed
                        };
                        let source_proj = mr["source_project_id"].as_i64().map(|n| n.to_string());
                        let target_proj = mr["target_project_id"].as_i64().map(|n| n.to_string());
                        let is_fork = source_proj.is_some()
                            && target_proj.is_some()
                            && source_proj != target_proj;
                        let head_sha = mr["sha"]
                            .as_str()
                            .or_else(|| mr.pointer("/diff_refs/head_sha").and_then(Value::as_str))
                            .unwrap_or("unknown")
                            .to_string();
                        let base_sha = mr
                            .pointer("/diff_refs/base_sha")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let inline_checks = mr.get("head_pipeline").and_then(|hp| {
                            let status = hp["status"].as_str()?;
                            let sha = hp["sha"].as_str().unwrap_or(&head_sha);
                            if sha != head_sha {
                                return None;
                            }
                            let (cs, pass, fail, pend) = match status {
                                "success" => (GitHubCheckSummaryState::Passing, 1, 0, 0),
                                "failed" | "canceled" => {
                                    (GitHubCheckSummaryState::Failing, 0, 1, 0)
                                }
                                "running" | "pending" | "created" | "preparing" => {
                                    (GitHubCheckSummaryState::Pending, 0, 0, 1)
                                }
                                _ => (GitHubCheckSummaryState::Unknown, 0, 0, 0),
                            };
                            Some(NormalizedCheckSummary {
                                state: cs,
                                total: 1,
                                passing: pass,
                                failing: fail,
                                pending: pend,
                                head_sha: Some(head_sha.clone()),
                                checks_json: json!([{
                                    "name": "GitLab Pipeline",
                                    "kind": "pipeline",
                                    "status": cs.as_str(),
                                    "conclusion": status,
                                }])
                                .to_string(),
                            })
                        });
                        let author_login = mr
                            .pointer("/author/username")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown");
                        let author_type = if mr
                            .pointer("/author/bot")
                            .and_then(Value::as_bool)
                            .unwrap_or(false)
                        {
                            "Bot"
                        } else {
                            "User"
                        };
                        Some(NormalizedChangeRequest {
                            external_cr_id: id,
                            number: iid,
                            title: sanitize_provider_text(
                                mr["title"].as_str().unwrap_or(""),
                                GITHUB_MAX_TITLE_LEN,
                            ),
                            body: mr["description"].as_str().unwrap_or("").to_string(),
                            html_url: mr["web_url"].as_str().map(str::to_owned).unwrap_or_else(
                                || {
                                    format!(
                                        "{}/{repo_full_name}/-/merge_requests/{iid}",
                                        self.endpoints.web_base
                                    )
                                },
                            ),
                            state,
                            draft: mr["draft"]
                                .as_bool()
                                .or_else(|| mr["work_in_progress"].as_bool())
                                .unwrap_or(false),
                            head_ref: sanitize_provider_text(
                                mr["source_branch"].as_str().unwrap_or(""),
                                GITHUB_MAX_REF_LEN,
                            ),
                            head_sha,
                            is_fork,
                            base_ref: sanitize_provider_text(
                                mr["target_branch"].as_str().unwrap_or("main"),
                                GITHUB_MAX_REF_LEN,
                            ),
                            base_sha,
                            author_login: sanitize_provider_text(author_login, GITHUB_MAX_NAME_LEN),
                            author_type: author_type.to_string(),
                            merged: is_merged,
                            merged_at,
                            closed_at,
                            provider_updated_at: mr["updated_at"]
                                .as_str()
                                .and_then(parse_rfc3339_ms)
                                .unwrap_or(now),
                            inline_reviews: None,
                            inline_checks,
                        })
                    })
                    .collect();
                Ok(ScmCrPage {
                    items,
                    not_modified: false,
                    etag: resp_etag,
                    rate_limit_remaining: rate,
                })
            }
            ScmProviderKind::Bitbucket => {
                let url = format!(
                    "{}/repositories/{repo_full_name}/pullrequests?state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED&pagelen=50",
                    self.endpoints.api_base
                );
                let (val, not_mod, resp_etag, rate) =
                    self.get_value(access_token, &url, etag).await?;
                if not_mod {
                    return Ok(ScmCrPage {
                        items: Vec::new(),
                        not_modified: true,
                        etag: resp_etag,
                        rate_limit_remaining: rate,
                    });
                }
                let arr = val
                    .and_then(|v| v.get("values").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                let items = arr
                    .into_iter()
                    .filter_map(|pr| {
                        let number = pr["id"].as_i64()?;
                        let state_raw = pr["state"].as_str().unwrap_or("OPEN");
                        let is_merged = state_raw.eq_ignore_ascii_case("MERGED");
                        let state = if is_merged {
                            GitHubPullRequestState::Merged
                        } else if state_raw.eq_ignore_ascii_case("OPEN") {
                            GitHubPullRequestState::Open
                        } else {
                            GitHubPullRequestState::Closed
                        };
                        let updated_ms = pr["updated_on"]
                            .as_str()
                            .and_then(parse_rfc3339_ms)
                            .unwrap_or(now);
                        let merged_at = if is_merged { Some(updated_ms) } else { None };
                        let head_sha = pr
                            .pointer("/source/commit/hash")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown")
                            .to_string();
                        let base_sha = pr
                            .pointer("/destination/commit/hash")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let src_repo = pr.pointer("/source/repository/full_name").and_then(Value::as_str);
                        let dst_repo = pr
                            .pointer("/destination/repository/full_name")
                            .and_then(Value::as_str);
                        let is_fork = src_repo.is_some()
                            && dst_repo.is_some()
                            && !src_repo.unwrap().eq_ignore_ascii_case(dst_repo.unwrap());

                        // Normalize Bitbucket participants into review summary
                        let inline_reviews = pr.get("participants").and_then(Value::as_array).map(|parts| {
                            let mut approved = 0i64;
                            let mut changes_req = 0i64;
                            let mut entries = Vec::new();
                            for p in parts {
                                let name = p
                                    .pointer("/user/nickname")
                                    .or_else(|| p.pointer("/user/display_name"))
                                    .and_then(Value::as_str)
                                    .unwrap_or("reviewer");
                                let p_state = p["state"].as_str().unwrap_or("");
                                if p["approved"].as_bool().unwrap_or(false)
                                    || p_state == "approved"
                                {
                                    approved += 1;
                                    entries.push(json!({"reviewer": name, "state": "approved", "currentHead": true}));
                                } else if p_state == "changes_requested" {
                                    changes_req += 1;
                                    entries.push(json!({"reviewer": name, "state": "changes_requested", "currentHead": true}));
                                }
                            }
                            let overall = if changes_req > 0 {
                                GitHubReviewSummaryState::ChangesRequested
                            } else if approved > 0 {
                                GitHubReviewSummaryState::Approved
                            } else {
                                GitHubReviewSummaryState::None
                            };
                            NormalizedReviewSummary {
                                state: overall,
                                approved_count: approved,
                                changes_requested_count: changes_req,
                                head_sha: Some(head_sha.clone()),
                                reviews_json: Value::Array(entries).to_string(),
                            }
                        });

                        let author_login = pr
                            .pointer("/author/nickname")
                            .or_else(|| pr.pointer("/author/display_name"))
                            .and_then(Value::as_str)
                            .unwrap_or("unknown");
                        let author_type = if pr
                            .pointer("/author/type")
                            .and_then(Value::as_str)
                            .is_some_and(|t| t.eq_ignore_ascii_case("app_user"))
                        {
                            "Bot"
                        } else {
                            "User"
                        };

                        Some(NormalizedChangeRequest {
                            external_cr_id: number.to_string(),
                            number,
                            title: sanitize_provider_text(
                                pr["title"].as_str().unwrap_or(""),
                                GITHUB_MAX_TITLE_LEN,
                            ),
                            body: pr["description"].as_str().unwrap_or("").to_string(),
                            html_url: pr
                                .pointer("/links/html/href")
                                .and_then(Value::as_str)
                                .map(str::to_owned)
                                .unwrap_or_else(|| {
                                    format!(
                                        "{}/{repo_full_name}/pull-requests/{number}",
                                        self.endpoints.web_base
                                    )
                                }),
                            state,
                            draft: pr["draft"].as_bool().unwrap_or(false),
                            head_ref: sanitize_provider_text(
                                pr.pointer("/source/branch/name")
                                    .and_then(Value::as_str)
                                    .unwrap_or(""),
                                GITHUB_MAX_REF_LEN,
                            ),
                            head_sha,
                            is_fork,
                            base_ref: sanitize_provider_text(
                                pr.pointer("/destination/branch/name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("main"),
                                GITHUB_MAX_REF_LEN,
                            ),
                            base_sha,
                            author_login: sanitize_provider_text(author_login, GITHUB_MAX_NAME_LEN),
                            author_type: author_type.to_string(),
                            merged: is_merged,
                            merged_at,
                            closed_at: if state != GitHubPullRequestState::Open {
                                Some(updated_ms)
                            } else {
                                None
                            },
                            provider_updated_at: updated_ms,
                            inline_reviews,
                            inline_checks: None,
                        })
                    })
                    .collect();
                Ok(ScmCrPage {
                    items,
                    not_modified: false,
                    etag: resp_etag,
                    rate_limit_remaining: rate,
                })
            }
            ScmProviderKind::AzureDevOps => {
                // repo_full_name is `org/project/repo`
                let parts: Vec<&str> = repo_full_name.split('/').collect();
                if parts.len() < 3 {
                    return Err(ScmApiError::Protocol(
                        "Invalid Azure DevOps repository path".into(),
                    ));
                }
                let (org, project) = (parts[0], parts[1]);
                let url = format!(
                    "{}/{org}/{project}/_apis/git/repositories/{external_repo_id}/pullrequests?searchCriteria.status=all&$top=50&api-version=7.1",
                    self.endpoints.api_base
                );
                let (val, not_mod, resp_etag, rate) =
                    self.get_value(access_token, &url, etag).await?;
                if not_mod {
                    return Ok(ScmCrPage {
                        items: Vec::new(),
                        not_modified: true,
                        etag: resp_etag,
                        rate_limit_remaining: rate,
                    });
                }
                let arr = val
                    .and_then(|v| v.get("value").and_then(Value::as_array).cloned())
                    .unwrap_or_default();
                let items = arr
                    .into_iter()
                    .filter_map(|pr| {
                        let number = pr["pullRequestId"].as_i64()?;
                        let status_raw = pr["status"].as_str().unwrap_or("active");
                        let is_merged = status_raw.eq_ignore_ascii_case("completed");
                        let state = if is_merged {
                            GitHubPullRequestState::Merged
                        } else if status_raw.eq_ignore_ascii_case("active") {
                            GitHubPullRequestState::Open
                        } else {
                            GitHubPullRequestState::Closed
                        };
                        let closed_at = pr["closedDate"].as_str().and_then(parse_rfc3339_ms);
                        let created_at = pr["creationDate"].as_str().and_then(parse_rfc3339_ms);
                        let updated_ms = closed_at.or(created_at).unwrap_or(now);
                        let merged_at = if is_merged { Some(updated_ms) } else { None };
                        let head_sha = pr
                            .pointer("/lastMergeSourceCommit/commitId")
                            .and_then(Value::as_str)
                            .unwrap_or("unknown")
                            .to_string();
                        let base_sha = pr
                            .pointer("/lastMergeTargetCommit/commitId")
                            .and_then(Value::as_str)
                            .unwrap_or("")
                            .to_string();
                        let is_fork = pr.get("forkSource").is_some_and(|v| !v.is_null());

                        // Normalize Azure DevOps reviewer votes: 10/5 approved, -5/-10 changes_requested
                        let inline_reviews = pr.get("reviewers").and_then(Value::as_array).map(|revs| {
                            let mut approved = 0i64;
                            let mut changes_req = 0i64;
                            let mut entries = Vec::new();
                            for r in revs {
                                let vote = r["vote"].as_i64().unwrap_or(0);
                                let name = r["displayName"]
                                    .as_str()
                                    .or_else(|| r["uniqueName"].as_str())
                                    .unwrap_or("reviewer");
                                if vote >= 5 {
                                    approved += 1;
                                    entries.push(json!({"reviewer": name, "state": "approved", "currentHead": true}));
                                } else if vote <= -5 {
                                    changes_req += 1;
                                    entries.push(json!({"reviewer": name, "state": "changes_requested", "currentHead": true}));
                                }
                            }
                            let overall = if changes_req > 0 {
                                GitHubReviewSummaryState::ChangesRequested
                            } else if approved > 0 {
                                GitHubReviewSummaryState::Approved
                            } else {
                                GitHubReviewSummaryState::None
                            };
                            NormalizedReviewSummary {
                                state: overall,
                                approved_count: approved,
                                changes_requested_count: changes_req,
                                head_sha: Some(head_sha.clone()),
                                reviews_json: Value::Array(entries).to_string(),
                            }
                        });

                        let author_login = pr
                            .pointer("/createdBy/uniqueName")
                            .or_else(|| pr.pointer("/createdBy/displayName"))
                            .and_then(Value::as_str)
                            .unwrap_or("unknown");

                        Some(NormalizedChangeRequest {
                            external_cr_id: number.to_string(),
                            number,
                            title: sanitize_provider_text(
                                pr["title"].as_str().unwrap_or(""),
                                GITHUB_MAX_TITLE_LEN,
                            ),
                            body: pr["description"].as_str().unwrap_or("").to_string(),
                            html_url: format!(
                                "{}/{org}/{project}/_git/{}/pullrequest/{number}",
                                self.endpoints.web_base,
                                parts[2]
                            ),
                            state,
                            draft: pr["isDraft"].as_bool().unwrap_or(false),
                            head_ref: sanitize_provider_text(
                                pr["sourceRefName"]
                                    .as_str()
                                    .unwrap_or("")
                                    .strip_prefix("refs/heads/")
                                    .unwrap_or(pr["sourceRefName"].as_str().unwrap_or("")),
                                GITHUB_MAX_REF_LEN,
                            ),
                            head_sha,
                            is_fork,
                            base_ref: sanitize_provider_text(
                                pr["targetRefName"]
                                    .as_str()
                                    .unwrap_or("main")
                                    .strip_prefix("refs/heads/")
                                    .unwrap_or(pr["targetRefName"].as_str().unwrap_or("main")),
                                GITHUB_MAX_REF_LEN,
                            ),
                            base_sha,
                            author_login: sanitize_provider_text(author_login, GITHUB_MAX_NAME_LEN),
                            author_type: "User".to_string(),
                            merged: is_merged,
                            merged_at,
                            closed_at,
                            provider_updated_at: updated_ms,
                            inline_reviews,
                            inline_checks: None,
                        })
                    })
                    .collect();
                Ok(ScmCrPage {
                    items,
                    not_modified: false,
                    etag: resp_etag,
                    rate_limit_remaining: rate,
                })
            }
        }
    }

    /// Enriches a single active change request with provider-specific review approvals
    /// and current-head CI checks/pipelines/build statuses.
    pub async fn enrich_change_request(
        &self,
        access_token: &str,
        external_repo_id: &str,
        repo_full_name: &str,
        cr: &NormalizedChangeRequest,
    ) -> (
        Option<NormalizedReviewSummary>,
        Option<NormalizedCheckSummary>,
    ) {
        match self.provider {
            ScmProviderKind::GitLab => {
                let encoded = percent_encoding::utf8_percent_encode(
                    external_repo_id,
                    percent_encoding::NON_ALPHANUMERIC,
                );
                let rev_url = format!(
                    "{}/projects/{encoded}/merge_requests/{}/approvals",
                    self.endpoints.api_base, cr.number
                );
                let rev = self
                    .get_value(access_token, &rev_url, None)
                    .await
                    .ok()
                    .and_then(|(v, _, _, _)| v)
                    .map(|v| {
                        let approved_by = v
                            .get("approved_by")
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        let approved = approved_by.len() as i64;
                        let entries: Vec<Value> = approved_by
                            .into_iter()
                            .take(20)
                            .map(|u| {
                                let name = u
                                    .pointer("/user/username")
                                    .and_then(Value::as_str)
                                    .unwrap_or("reviewer");
                                json!({"reviewer": name, "state": "approved", "currentHead": true})
                            })
                            .collect();
                        let state = if approved > 0 || v["approved"].as_bool().unwrap_or(false) {
                            GitHubReviewSummaryState::Approved
                        } else {
                            GitHubReviewSummaryState::Pending
                        };
                        NormalizedReviewSummary {
                            state,
                            approved_count: approved,
                            changes_requested_count: 0,
                            head_sha: Some(cr.head_sha.clone()),
                            reviews_json: Value::Array(entries).to_string(),
                        }
                    });
                let chk = if cr.inline_checks.is_some() {
                    cr.inline_checks.clone()
                } else {
                    let pipe_url = format!(
                        "{}/projects/{encoded}/merge_requests/{}/pipelines?per_page=5",
                        self.endpoints.api_base, cr.number
                    );
                    self.get_value(access_token, &pipe_url, None)
                        .await
                        .ok()
                        .and_then(|(v, _, _, _)| v)
                        .and_then(|v| v.as_array().and_then(|a| a.first()).cloned())
                        .and_then(|p| {
                            if p["sha"].as_str().is_some_and(|s| s != cr.head_sha) {
                                return None;
                            }
                            let status = p["status"].as_str().unwrap_or("unknown");
                            let (st, pass, fail, pend) = match status {
                                "success" => (GitHubCheckSummaryState::Passing, 1, 0, 0),
                                "failed" | "canceled" => {
                                    (GitHubCheckSummaryState::Failing, 0, 1, 0)
                                }
                                "running" | "pending" | "created" => {
                                    (GitHubCheckSummaryState::Pending, 0, 0, 1)
                                }
                                _ => (GitHubCheckSummaryState::Unknown, 0, 0, 0),
                            };
                            Some(NormalizedCheckSummary {
                                state: st,
                                total: 1,
                                passing: pass,
                                failing: fail,
                                pending: pend,
                                head_sha: Some(cr.head_sha.clone()),
                                checks_json: json!([{
                                    "name": "GitLab Pipeline",
                                    "kind": "pipeline",
                                    "status": st.as_str(),
                                    "conclusion": status,
                                }])
                                .to_string(),
                            })
                        })
                };
                (rev, chk)
            }
            ScmProviderKind::Bitbucket => {
                let st_url = format!(
                    "{}/repositories/{repo_full_name}/commit/{}/statuses?pagelen=50",
                    self.endpoints.api_base, cr.head_sha
                );
                let chk = self
                    .get_value(access_token, &st_url, None)
                    .await
                    .ok()
                    .and_then(|(v, _, _, _)| v)
                    .map(|v| {
                        let vals = v
                            .get("values")
                            .and_then(Value::as_array)
                            .cloned()
                            .unwrap_or_default();
                        let mut pass = 0i64;
                        let mut fail = 0i64;
                        let mut pend = 0i64;
                        let mut entries = Vec::new();
                        for s in vals.into_iter().take(25) {
                            let state = s["state"].as_str().unwrap_or("").to_ascii_uppercase();
                            let name = s["name"]
                                .as_str()
                                .or_else(|| s["key"].as_str())
                                .unwrap_or("build");
                            let bucket = match state.as_str() {
                                "SUCCESSFUL" => {
                                    pass += 1;
                                    "passing"
                                }
                                "FAILED" | "STOPPED" => {
                                    fail += 1;
                                    "failing"
                                }
                                _ => {
                                    pend += 1;
                                    "pending"
                                }
                            };
                            entries.push(json!({
                                "name": sanitize_provider_text(name, 120),
                                "kind": "build_status",
                                "status": bucket,
                                "conclusion": state.to_ascii_lowercase(),
                            }));
                        }
                        let total = pass + fail + pend;
                        let summary = if total == 0 {
                            GitHubCheckSummaryState::Missing
                        } else if fail > 0 {
                            GitHubCheckSummaryState::Failing
                        } else if pend > 0 {
                            GitHubCheckSummaryState::Pending
                        } else {
                            GitHubCheckSummaryState::Passing
                        };
                        NormalizedCheckSummary {
                            state: summary,
                            total,
                            passing: pass,
                            failing: fail,
                            pending: pend,
                            head_sha: Some(cr.head_sha.clone()),
                            checks_json: Value::Array(entries).to_string(),
                        }
                    });
                (cr.inline_reviews.clone(), chk)
            }
            ScmProviderKind::AzureDevOps => {
                let parts: Vec<&str> = repo_full_name.split('/').collect();
                let chk = if parts.len() >= 3 {
                    let st_url = format!(
                        "{}/{}/{}/_apis/git/repositories/{external_repo_id}/pullRequests/{}/statuses?api-version=7.1",
                        self.endpoints.api_base, parts[0], parts[1], cr.number
                    );
                    self.get_value(access_token, &st_url, None)
                        .await
                        .ok()
                        .and_then(|(v, _, _, _)| v)
                        .map(|v| {
                            let vals = v
                                .get("value")
                                .and_then(Value::as_array)
                                .cloned()
                                .unwrap_or_default();
                            let mut pass = 0i64;
                            let mut fail = 0i64;
                            let mut pend = 0i64;
                            let mut entries = Vec::new();
                            for s in vals.into_iter().take(25) {
                                let state = s["state"].as_str().unwrap_or("").to_ascii_lowercase();
                                let name = s
                                    .pointer("/context/name")
                                    .and_then(Value::as_str)
                                    .unwrap_or("status");
                                let bucket = match state.as_str() {
                                    "succeeded" => {
                                        pass += 1;
                                        "passing"
                                    }
                                    "failed" | "error" => {
                                        fail += 1;
                                        "failing"
                                    }
                                    _ => {
                                        pend += 1;
                                        "pending"
                                    }
                                };
                                entries.push(json!({
                                    "name": sanitize_provider_text(name, 120),
                                    "kind": "ado_status",
                                    "status": bucket,
                                    "conclusion": state,
                                }));
                            }
                            let total = pass + fail + pend;
                            let summary = if total == 0 {
                                GitHubCheckSummaryState::Missing
                            } else if fail > 0 {
                                GitHubCheckSummaryState::Failing
                            } else if pend > 0 {
                                GitHubCheckSummaryState::Pending
                            } else {
                                GitHubCheckSummaryState::Passing
                            };
                            NormalizedCheckSummary {
                                state: summary,
                                total,
                                passing: pass,
                                failing: fail,
                                pending: pend,
                                head_sha: Some(cr.head_sha.clone()),
                                checks_json: Value::Array(entries).to_string(),
                            }
                        })
                } else {
                    None
                };
                (cr.inline_reviews.clone(), chk)
            }
        }
    }
}
