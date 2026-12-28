use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

use crate::error::{DomainError, DomainResult};

pub const GITHUB_CREDENTIAL_NAMESPACE: &str = "github_desktop_app";
pub const GITHUB_API_VERSION: &str = "2022-11-28";
pub const GITHUB_MAX_TITLE_LEN: usize = 300;
pub const GITHUB_MAX_REF_LEN: usize = 256;
pub const GITHUB_MAX_NAME_LEN: usize = 200;
pub const GITHUB_MAX_ERROR_LEN: usize = 240;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubConnectionState {
    Disconnected,
    Connected,
    Paused,
    ReconnectRequired,
    Error,
}

impl GitHubConnectionState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Disconnected => "disconnected",
            Self::Connected => "connected",
            Self::Paused => "paused",
            Self::ReconnectRequired => "reconnect_required",
            Self::Error => "error",
        }
    }
}

impl fmt::Display for GitHubConnectionState {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for GitHubConnectionState {
    type Err = DomainError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "disconnected" => Ok(Self::Disconnected),
            "connected" => Ok(Self::Connected),
            "paused" => Ok(Self::Paused),
            "reconnect_required" => Ok(Self::ReconnectRequired),
            "error" => Ok(Self::Error),
            other => Err(DomainError::validation(format!(
                "Unknown GitHub connection state: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubPullRequestState {
    Open,
    Closed,
    Merged,
}

impl GitHubPullRequestState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Closed => "closed",
            Self::Merged => "merged",
        }
    }
}

impl FromStr for GitHubPullRequestState {
    type Err = DomainError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "open" => Ok(Self::Open),
            "closed" => Ok(Self::Closed),
            "merged" => Ok(Self::Merged),
            other => Err(DomainError::validation(format!(
                "Unknown GitHub PR state: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubReviewSummaryState {
    None,
    Pending,
    ChangesRequested,
    Approved,
    Commented,
    Dismissed,
    Unknown,
}

impl GitHubReviewSummaryState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Pending => "pending",
            Self::ChangesRequested => "changes_requested",
            Self::Approved => "approved",
            Self::Commented => "commented",
            Self::Dismissed => "dismissed",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubCheckSummaryState {
    Missing,
    Pending,
    Failing,
    Passing,
    Unknown,
}

impl GitHubCheckSummaryState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Missing => "missing",
            Self::Pending => "pending",
            Self::Failing => "failing",
            Self::Passing => "passing",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubLinkProvenance {
    AutoBranch,
    AutoTitle,
    AutoBody,
    SuggestedFork,
    SuggestedBody,
    Manual,
}

impl GitHubLinkProvenance {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::AutoBranch => "auto_branch",
            Self::AutoTitle => "auto_title",
            Self::AutoBody => "auto_body",
            Self::SuggestedFork => "suggested_fork",
            Self::SuggestedBody => "suggested_body",
            Self::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubLinkStatus {
    Confirmed,
    Suggested,
    Ignored,
    Unlinked,
}

impl GitHubLinkStatus {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Confirmed => "confirmed",
            Self::Suggested => "suggested",
            Self::Ignored => "ignored",
            Self::Unlinked => "unlinked",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubPolicyRuleKind {
    DevelopmentStarted,
    ReviewReady,
    MergedCompletion,
}

impl GitHubPolicyRuleKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::DevelopmentStarted => "development_started",
            Self::ReviewReady => "review_ready",
            Self::MergedCompletion => "merged_completion",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubPolicyOutcome {
    Applied,
    WouldApply,
    SkippedDisabled,
    SkippedKillSwitch,
    SkippedUntrusted,
    SkippedAmbiguous,
    SkippedOptOut,
    SkippedManualOverride,
    SkippedConflict,
    SkippedNotEligible,
    SkippedDuplicate,
    SkippedStale,
    SkippedInvalidMapping,
    SkippedAlreadyDone,
}

impl GitHubPolicyOutcome {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Applied => "applied",
            Self::WouldApply => "would_apply",
            Self::SkippedDisabled => "skipped_disabled",
            Self::SkippedKillSwitch => "skipped_kill_switch",
            Self::SkippedUntrusted => "skipped_untrusted",
            Self::SkippedAmbiguous => "skipped_ambiguous",
            Self::SkippedOptOut => "skipped_opt_out",
            Self::SkippedManualOverride => "skipped_manual_override",
            Self::SkippedConflict => "skipped_conflict",
            Self::SkippedNotEligible => "skipped_not_eligible",
            Self::SkippedDuplicate => "skipped_duplicate",
            Self::SkippedStale => "skipped_stale",
            Self::SkippedInvalidMapping => "skipped_invalid_mapping",
            Self::SkippedAlreadyDone => "skipped_already_done",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubCompletionMode {
    PrimaryOrSingle,
    AllRequired,
}

impl GitHubCompletionMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::PrimaryOrSingle => "primary_or_single",
            Self::AllRequired => "all_required",
        }
    }
}

impl FromStr for GitHubCompletionMode {
    type Err = DomainError;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "primary_or_single" => Ok(Self::PrimaryOrSingle),
            "all_required" => Ok(Self::AllRequired),
            other => Err(DomainError::validation(format!(
                "Unknown GitHub completion mode: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GitHubSyncResource {
    Installations,
    Repositories,
    PullRequests,
    ReviewsAndChecks,
    Backfill,
}

impl GitHubSyncResource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Installations => "installations",
            Self::Repositories => "repositories",
            Self::PullRequests => "pull_requests",
            Self::ReviewsAndChecks => "reviews_and_checks",
            Self::Backfill => "backfill",
        }
    }
}

/// Sanitizes untrusted external provider text: strips control characters, collapses newlines
/// to single spaces, trims whitespace, and bounds UTF-8 character count.
pub fn sanitize_provider_text(raw: &str, max_chars: usize) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c == '\n' || c == '\r' || c == '\t' || c.is_control() {
                ' '
            } else {
                c
            }
        })
        .collect();
    let mut out = String::with_capacity(cleaned.len().min(max_chars));
    let mut prev_space = false;
    for ch in cleaned.trim().chars() {
        if out.chars().count() >= max_chars {
            break;
        }
        if ch == ' ' {
            if !prev_space {
                out.push(' ');
            }
            prev_space = true;
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim().to_string()
}

/// Validates that an external web URL strictly points to `https://github.com/...`
/// with no embedded credentials or non-GitHub hosts.
pub fn validate_github_web_url(raw: &str) -> DomainResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(DomainError::validation("Invalid GitHub URL"));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|_| DomainError::validation("Invalid GitHub URL format"))?;
    if parsed.scheme() != "https" {
        return Err(DomainError::validation("GitHub URL must use HTTPS"));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(DomainError::validation(
            "GitHub URL must not contain credentials",
        ));
    }
    let host = parsed
        .host_str()
        .map(str::to_ascii_lowercase)
        .unwrap_or_default();
    if host != "github.com" {
        return Err(DomainError::validation(
            "URL must point to https://github.com",
        ));
    }
    if parsed.port().is_some() {
        return Err(DomainError::validation(
            "GitHub URL must not specify a custom port",
        ));
    }
    Ok(parsed.to_string())
}

/// Normalizes a GitHub URL for deduplication (lowercase host + path, no query/fragment/trailing slash).
pub fn normalize_github_url(raw: &str) -> Option<String> {
    let validated = validate_github_web_url(raw).ok()?;
    let mut parsed = url::Url::parse(&validated).ok()?;
    parsed.set_query(None);
    parsed.set_fragment(None);
    let path = parsed.path().trim_end_matches('/').to_ascii_lowercase();
    Some(format!("https://github.com{path}"))
}

/// Parses a GitHub pull request URL `https://github.com/{owner}/{repo}/pull/{number}`
/// into `(full_name, number)`.
pub fn parse_github_pr_url(raw: &str) -> DomainResult<(String, i64)> {
    let validated = validate_github_web_url(raw)?;
    let parsed = url::Url::parse(&validated)
        .map_err(|_| DomainError::validation("Invalid GitHub pull request URL"))?;
    let segments: Vec<&str> = parsed
        .path_segments()
        .map(|s| s.filter(|p| !p.is_empty()).collect())
        .unwrap_or_default();
    if segments.len() < 4 || segments[2] != "pull" {
        return Err(DomainError::validation(
            "Enter a GitHub pull request URL like https://github.com/owner/repo/pull/123",
        ));
    }
    let owner = segments[0];
    let repo = segments[1];
    let number: i64 = segments[3]
        .parse()
        .map_err(|_| DomainError::validation("Pull request number must be a positive integer"))?;
    if number < 1 || !is_valid_github_segment(owner) || !is_valid_github_segment(repo) {
        return Err(DomainError::validation(
            "Invalid GitHub repository or pull request number",
        ));
    }
    Ok((format!("{owner}/{repo}"), number))
}

fn is_valid_github_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg.len() <= 100
        && seg != "."
        && seg != ".."
        && seg
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// Builds a sanitized git branch suggestion from an issue identifier and title
/// (e.g. `VRK-142`, `"Fix login flow"` -> `"feat/VRK-142-fix-login-flow"`).
/// Copying this name never executes commands or mutates issue status.
pub fn suggest_branch_name(issue_identifier: &str, title: &str) -> String {
    let key: String = issue_identifier
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
        .take(24)
        .collect();
    let slug: String = title
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let mut compact = String::new();
    let mut prev_dash = false;
    for ch in slug.trim_matches('-').chars() {
        if compact.len() >= 40 {
            break;
        }
        if ch == '-' {
            if !prev_dash {
                compact.push('-');
            }
            prev_dash = true;
        } else {
            compact.push(ch);
            prev_dash = false;
        }
    }
    let compact = compact.trim_matches('-');
    if key.is_empty() {
        if compact.is_empty() {
            "feat/issue".to_string()
        } else {
            format!("feat/{compact}")
        }
    } else if compact.is_empty() {
        format!("feat/{key}")
    } else {
        format!("feat/{key}-{compact}")
    }
}

/// Builds a canonical provider object key for a GitHub pull request using the immutable numeric repo ID.
pub fn github_pr_object_key(github_repo_id: i64, pr_number: i64) -> String {
    format!("pr:{github_repo_id}:{pr_number}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_parses_github_pr_urls() {
        let (repo, num) =
            parse_github_pr_url("https://github.com/Acme-Org/verk-app/pull/284/files").unwrap();
        assert_eq!(repo, "Acme-Org/verk-app");
        assert_eq!(num, 284);

        assert!(parse_github_pr_url("http://github.com/acme/repo/pull/1").is_err());
        assert!(parse_github_pr_url("https://evil.com/acme/repo/pull/1").is_err());
        assert!(parse_github_pr_url("https://user:pass@github.com/acme/repo/pull/1").is_err());
        assert!(parse_github_pr_url("https://github.com/acme/repo/issues/1").is_err());
        assert!(parse_github_pr_url("javascript:alert(1)").is_err());
    }

    #[test]
    fn normalizes_github_urls_without_query_or_case() {
        assert_eq!(
            normalize_github_url("https://github.com/Acme/Repo/pull/42/?w=1#discussion"),
            Some("https://github.com/acme/repo/pull/42".to_string())
        );
        assert_eq!(normalize_github_url("https://gitlab.com/acme/repo"), None);
    }

    #[test]
    fn sanitizes_untrusted_text_and_builds_safe_branch_names() {
        assert_eq!(
            sanitize_provider_text("Fix \x00login\n\t  bug   now", 13),
            "Fix login bug"
        );
        assert_eq!(
            suggest_branch_name("VRK-142", "Login: fix OAuth2 $(rm -rf /) & retry!"),
            "feat/VRK-142-login-fix-oauth2-rm-rf-retry"
        );
        assert_eq!(suggest_branch_name("VRK-7", "   "), "feat/VRK-7");
    }
}
