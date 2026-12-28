//! Shared domain types, URL validation, and change-request URL parsing for
//! multi-provider SCM integrations: GitLab, Bitbucket, and Azure DevOps.

use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

use crate::error::{DomainError, DomainResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScmProviderKind {
    GitLab,
    Bitbucket,
    AzureDevOps,
}

impl ScmProviderKind {
    pub const ALL: &'static [Self] = &[Self::GitLab, Self::Bitbucket, Self::AzureDevOps];

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::GitLab => "gitlab",
            Self::Bitbucket => "bitbucket",
            Self::AzureDevOps => "azure_devops",
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::GitLab => "GitLab",
            Self::Bitbucket => "Bitbucket",
            Self::AzureDevOps => "Azure DevOps",
        }
    }

    pub const fn credential_namespace(self) -> &'static str {
        match self {
            Self::GitLab => "gitlab_desktop_app",
            Self::Bitbucket => "bitbucket_desktop_app",
            Self::AzureDevOps => "azure_devops_desktop_app",
        }
    }

    pub const fn change_request_label(self) -> &'static str {
        match self {
            Self::GitLab => "Merge Request",
            Self::Bitbucket | Self::AzureDevOps => "Pull Request",
        }
    }

    pub const fn number_prefix(self) -> &'static str {
        match self {
            Self::GitLab => "!",
            Self::Bitbucket | Self::AzureDevOps => "#",
        }
    }

    pub const fn default_instance_url(self) -> &'static str {
        match self {
            Self::GitLab => "https://gitlab.com",
            Self::Bitbucket => "https://bitbucket.org",
            Self::AzureDevOps => "https://dev.azure.com",
        }
    }

    pub fn revoke_url(self, instance_url: &str) -> String {
        match self {
            Self::GitLab => {
                let base = instance_url.trim_end_matches('/');
                format!("{base}/-/user_settings/applications")
            }
            Self::Bitbucket => {
                "https://bitbucket.org/account/settings/app-authorizations/".to_string()
            }
            Self::AzureDevOps => "https://myapplications.microsoft.com/".to_string(),
        }
    }
}

impl fmt::Display for ScmProviderKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for ScmProviderKind {
    type Err = DomainError;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "gitlab" => Ok(Self::GitLab),
            "bitbucket" => Ok(Self::Bitbucket),
            "azure_devops" | "azure-devops" | "ado" => Ok(Self::AzureDevOps),
            other => Err(DomainError::validation(format!(
                "Unsupported SCM provider: {other}. Expected gitlab, bitbucket, or azure_devops."
            ))),
        }
    }
}

/// Validates and normalizes a provider instance base URL (e.g. `https://gitlab.com`
/// or a self-hosted HTTPS GitLab URL). Disallows embedded credentials, query/fragment,
/// and non-HTTPS schemes in production.
pub fn validate_scm_instance_url(
    provider: ScmProviderKind,
    raw: &str,
    allow_loopback_http: bool,
) -> DomainResult<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err(DomainError::validation("Invalid provider instance URL"));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| DomainError::validation("Invalid provider instance URL format"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(DomainError::validation(
            "Provider URL must not contain credentials",
        ));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(DomainError::validation(
            "Provider instance URL must not contain query parameters or fragments",
        ));
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let is_loopback = matches!(host.as_str(), "127.0.0.1" | "localhost");
    if !(allow_loopback_http && is_loopback && parsed.scheme() == "http")
        && parsed.scheme() != "https"
    {
        return Err(DomainError::validation(
            "Provider instance URL must use HTTPS",
        ));
    }
    if !allow_loopback_http {
        match provider {
            ScmProviderKind::Bitbucket => {
                if host != "bitbucket.org" {
                    return Err(DomainError::validation(
                        "Bitbucket Cloud URL must use https://bitbucket.org",
                    ));
                }
            }
            ScmProviderKind::AzureDevOps => {
                if host != "dev.azure.com" && !host.ends_with(".visualstudio.com") {
                    return Err(DomainError::validation(
                        "Azure DevOps URL must use https://dev.azure.com",
                    ));
                }
            }
            ScmProviderKind::GitLab => {
                // Allows gitlab.com and self-hosted HTTPS GitLab instances, blocking loopback/IP literals.
                if is_loopback
                    || parsed
                        .host()
                        .is_some_and(|h| matches!(h, url::Host::Ipv4(_) | url::Host::Ipv6(_)))
                {
                    return Err(DomainError::validation(
                        "GitLab instance URL must use a public HTTPS hostname",
                    ));
                }
            }
        }
    }
    Ok(trimmed.to_string())
}

/// Validates an external change-request or repository web URL against the provider's
/// expected host (or configured instance URL).
pub fn validate_scm_web_url(
    provider: ScmProviderKind,
    raw: &str,
    instance_url: &str,
    allow_loopback_http: bool,
) -> DomainResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(DomainError::validation("Invalid provider web URL"));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| DomainError::validation("Invalid provider web URL format"))?;
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(DomainError::validation(
            "Provider URL must not contain credentials",
        ));
    }
    let base = url::Url::parse(instance_url)
        .map_err(|_| DomainError::validation("Invalid provider instance URL"))?;
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let expected_host = base
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    let is_loopback = matches!(host.as_str(), "127.0.0.1" | "localhost");
    if !(allow_loopback_http && is_loopback && parsed.scheme() == "http")
        && parsed.scheme() != "https"
    {
        return Err(DomainError::validation("Provider URL must use HTTPS"));
    }
    let host_ok = host == expected_host
        || (provider == ScmProviderKind::AzureDevOps && host.ends_with(".visualstudio.com"));
    if !host_ok {
        return Err(DomainError::validation(format!(
            "URL host must match configured {} host ({expected_host})",
            provider.display_name()
        )));
    }
    Ok(parsed.to_string())
}

/// Parses a provider Merge Request or Pull Request web URL into `(repo_full_name, number)`:
/// - GitLab: `https://{host}/{group/.../project}/-/merge_requests/{iid}` -> `("group/.../project", iid)`
/// - Bitbucket: `https://bitbucket.org/{workspace}/{repo}/pull-requests/{id}` -> `("workspace/repo", id)`
/// - Azure DevOps: `https://dev.azure.com/{org}/{project}/_git/{repo}/pullrequest/{id}` -> `("org/project/repo", id)`
pub fn parse_scm_change_request_url(
    provider: ScmProviderKind,
    raw: &str,
    instance_url: &str,
    allow_loopback_http: bool,
) -> DomainResult<(String, i64)> {
    let validated = validate_scm_web_url(provider, raw, instance_url, allow_loopback_http)?;
    let parsed = url::Url::parse(&validated)
        .map_err(|_| DomainError::validation("Invalid change request URL"))?;
    let segments: Vec<&str> = parsed
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default();

    match provider {
        ScmProviderKind::GitLab => {
            // Support both `/group/project/-/merge_requests/12` and legacy `/group/project/merge_requests/12`.
            let mr_pos = segments
                .iter()
                .position(|&s| s == "merge_requests")
                .ok_or_else(|| {
                    DomainError::validation(
                        "Enter a GitLab merge request URL like https://gitlab.com/group/project/-/merge_requests/12",
                    )
                })?;
            let number: i64 = segments
                .get(mr_pos + 1)
                .and_then(|s| s.parse().ok())
                .filter(|n: &i64| *n > 0)
                .ok_or_else(|| {
                    DomainError::validation("Merge request number must be a positive integer")
                })?;
            let repo_end = if mr_pos > 0 && segments[mr_pos - 1] == "-" {
                mr_pos - 1
            } else {
                mr_pos
            };
            if repo_end < 2 {
                return Err(DomainError::validation(
                    "Invalid GitLab project path in URL",
                ));
            }
            Ok((segments[..repo_end].join("/"), number))
        }
        ScmProviderKind::Bitbucket => {
            if segments.len() < 4 || segments[2] != "pull-requests" {
                return Err(DomainError::validation(
                    "Enter a Bitbucket pull request URL like https://bitbucket.org/workspace/repo/pull-requests/12",
                ));
            }
            let number: i64 = segments[3]
                .parse()
                .ok()
                .filter(|n: &i64| *n > 0)
                .ok_or_else(|| {
                    DomainError::validation("Pull request number must be a positive integer")
                })?;
            Ok((format!("{}/{}", segments[0], segments[1]), number))
        }
        ScmProviderKind::AzureDevOps => {
            // https://dev.azure.com/{org}/{project}/_git/{repo}/pullrequest/{id}
            let git_pos = segments
                .iter()
                .position(|&s| s == "_git")
                .ok_or_else(|| {
                    DomainError::validation(
                        "Enter an Azure DevOps pull request URL like https://dev.azure.com/org/project/_git/repo/pullrequest/12",
                    )
                })?;
            if git_pos < 2
                || segments.len() < git_pos + 4
                || !segments[git_pos + 2].eq_ignore_ascii_case("pullrequest")
            {
                return Err(DomainError::validation(
                    "Enter an Azure DevOps pull request URL like https://dev.azure.com/org/project/_git/repo/pullrequest/12",
                ));
            }
            let org = segments[git_pos - 2];
            let project = segments[git_pos - 1];
            let repo = segments[git_pos + 1];
            let number: i64 = segments[git_pos + 3]
                .parse()
                .ok()
                .filter(|n: &i64| *n > 0)
                .ok_or_else(|| {
                    DomainError::validation("Pull request number must be a positive integer")
                })?;
            Ok((format!("{org}/{project}/{repo}"), number))
        }
    }
}

/// Builds a canonical provider object key for an SCM change request using the immutable external repo ID.
pub fn scm_cr_object_key(provider: ScmProviderKind, external_repo_id: &str, number: i64) -> String {
    format!("{}:cr:{external_repo_id}:{number}", provider.as_str())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_gitlab_bitbucket_and_azure_devops_urls() {
        let (gl_repo, gl_num) = parse_scm_change_request_url(
            ScmProviderKind::GitLab,
            "https://gitlab.com/acme/platform/api/-/merge_requests/48/diffs",
            "https://gitlab.com",
            false,
        )
        .unwrap();
        assert_eq!(gl_repo, "acme/platform/api");
        assert_eq!(gl_num, 48);

        let (bb_repo, bb_num) = parse_scm_change_request_url(
            ScmProviderKind::Bitbucket,
            "https://bitbucket.org/acme-ws/verk-core/pull-requests/19",
            "https://bitbucket.org",
            false,
        )
        .unwrap();
        assert_eq!(bb_repo, "acme-ws/verk-core");
        assert_eq!(bb_num, 19);

        let (ado_repo, ado_num) = parse_scm_change_request_url(
            ScmProviderKind::AzureDevOps,
            "https://dev.azure.com/acmeorg/MainProject/_git/verk-app/pullrequest/305",
            "https://dev.azure.com",
            false,
        )
        .unwrap();
        assert_eq!(ado_repo, "acmeorg/MainProject/verk-app");
        assert_eq!(ado_num, 305);
    }

    #[test]
    fn rejects_invalid_hosts_and_non_https_urls() {
        assert!(
            parse_scm_change_request_url(
                ScmProviderKind::Bitbucket,
                "https://evil.com/ws/repo/pull-requests/1",
                "https://bitbucket.org",
                false,
            )
            .is_err()
        );
        assert!(
            validate_scm_instance_url(ScmProviderKind::GitLab, "http://gitlab.com", false).is_err()
        );
        assert!(
            validate_scm_instance_url(
                ScmProviderKind::GitLab,
                "https://gitlab.internal.company.com/",
                false
            )
            .is_ok()
        );
    }
}
