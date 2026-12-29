//! Isolated coding jobs with repository allowlists, protected-branch guards,
//! short-lived task credentials, emergency kill switch, redacted validation logs,
//! and independent human-reviewed pull-request handoff (T128).
use regex::Regex;
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

use crate::issues::get_issue;
use crate::reporting::actor_audit_tx;

const DEFAULT_PROTECTED_BRANCHES: &[&str] = &["main", "master", "production", "release/*"];
const MAX_DIFF_BYTES: usize = 500_000;
const MAX_LOG_BYTES: usize = 128_000;

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}

/// Redacts credentials, tokens, private keys, and URL basic-auth segments before persisting logs.
pub fn redact_log(raw: &str) -> String {
    // Legacy log scrubbing also hides hyphenated prefixes. In project text
    // these are usually crate names and branch labels (e.g. verk-services).
    static LEGACY: std::sync::LazyLock<Regex> = std::sync::LazyLock::new(|| {
        Regex::new(r"\b(?:verk|vwk|vksa|vkt)-[A-Za-z0-9_\-]{6,}\b")
            .expect("legacy credential pattern")
    });
    let clean = redact_credentials(&LEGACY.replace_all(raw, "[REDACTED]"));
    if clean.len() > MAX_LOG_BYTES {
        format!(
            "{}…\n[truncated {} bytes]",
            &clean[..clean.floor_char_boundary(MAX_LOG_BYTES)],
            clean.len() - MAX_LOG_BYTES
        )
    } else {
        clean
    }
}

/// Apply the same safeguards to handoff text before truncating. A token or
/// private key that crosses a source or output boundary must stay redacted.
pub(crate) fn redact_credentials(raw: &str) -> String {
    static PATTERNS: std::sync::LazyLock<Vec<Regex>> = std::sync::LazyLock::new(|| {
        [
            r"(?i)bearer\s+[A-Za-z0-9._\-+/=]{8,}",
            r"\b(?:verk_|vwk_|vksa_|vkt_|(?:ghp|gho|ghu|ghs|glpat|xoxb|xoxp|sk)[-_])[A-Za-z0-9_\-]{6,}",
            r"(?i)\b(?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis)://[^/\s:@]+:[^/\s@]+@",
            r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)",
        ].into_iter().map(|pattern| Regex::new(pattern).expect("constant credential expression")).collect()
    });
    let mut out = raw.to_string();
    for re in PATTERNS.iter() {
        if let std::borrow::Cow::Owned(redacted) = re.replace_all(&out, "[REDACTED]") {
            out = redacted;
        }
    }
    out
}

fn valid_repo(repo: &str) -> bool {
    let repo = repo.trim();
    if repo.is_empty() || repo.len() > 200 || repo.contains("..") {
        return false;
    }
    let parts: Vec<&str> = repo.split('/').collect();
    parts.len() == 2
        && parts.iter().all(|seg| {
            !seg.is_empty()
                && seg
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        })
}

fn valid_branch(branch: &str) -> bool {
    let b = branch.trim();
    !b.is_empty()
        && b.len() <= 120
        && !b.starts_with('/')
        && !b.ends_with('/')
        && !b.contains("..")
        && !b.contains("//")
        && b.bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.' | b'/'))
}

fn matches_protected(branch: &str, patterns: &[String]) -> bool {
    let candidate = branch.trim().to_ascii_lowercase();
    patterns.iter().any(|pattern| {
        let p = pattern.trim().to_ascii_lowercase();
        if let Some(prefix) = p.strip_suffix('*') {
            candidate.starts_with(prefix)
        } else {
            candidate == p
        }
    })
}

#[derive(Debug, Clone)]
struct PolicyRow {
    emergency_disabled: bool,
    allowlisted_repos: Vec<String>,
    protected_branches: Vec<String>,
    max_duration_seconds: i64,
    max_budget_cents: i64,
    network_egress: String,
    updated_at: i64,
}

async fn load_policy(db: &Database, workspace_id: &str) -> DomainResult<PolicyRow> {
    let row: Option<(i64, String, String, i64, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT "emergencyDisabled", "allowlistedReposJson", "protectedBranchesJson",
               "maxDurationSeconds", "maxBudgetCents", "networkEgress", "updatedAt"
        FROM "IsolatedRunPolicy"
        WHERE "workspaceId" = $1
        "#,
    )
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;

    let Some((disabled, repos_json, branches_json, duration, budget, egress, updated)) = row else {
        return Ok(PolicyRow {
            emergency_disabled: false,
            allowlisted_repos: Vec::new(),
            protected_branches: DEFAULT_PROTECTED_BRANCHES
                .iter()
                .map(|s| (*s).to_string())
                .collect(),
            max_duration_seconds: 900,
            max_budget_cents: 500,
            network_egress: "none".to_string(),
            updated_at: now_ms(),
        });
    };

    Ok(PolicyRow {
        emergency_disabled: disabled != 0,
        allowlisted_repos: serde_json::from_str(&repos_json).unwrap_or_default(),
        protected_branches: serde_json::from_str(&branches_json).unwrap_or_else(|_| {
            DEFAULT_PROTECTED_BRANCHES
                .iter()
                .map(|s| (*s).to_string())
                .collect()
        }),
        max_duration_seconds: duration,
        max_budget_cents: budget,
        network_egress: egress,
        updated_at: updated,
    })
}

pub async fn get_policy(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let p = load_policy(db, &actor.workspace_id).await?;
    Ok(json!({
        "workspaceId": actor.workspace_id,
        "emergencyDisabled": p.emergency_disabled,
        "allowlistedRepos": p.allowlisted_repos,
        "protectedBranches": p.protected_branches,
        "maxDurationSeconds": p.max_duration_seconds,
        "maxBudgetCents": p.max_budget_cents,
        "networkEgress": p.network_egress,
        "updatedAt": ms_to_iso(p.updated_at),
    }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdatePolicyInput {
    #[serde(default)]
    pub emergency_disabled: Option<bool>,
    #[serde(default)]
    pub allowlisted_repos: Option<Vec<String>>,
    #[serde(default)]
    pub protected_branches: Option<Vec<String>>,
    #[serde(default)]
    pub max_duration_seconds: Option<i64>,
    #[serde(default)]
    pub max_budget_cents: Option<i64>,
    #[serde(default)]
    pub network_egress: Option<String>,
}

pub async fn update_policy(
    db: &Database,
    actor: &TeamActor,
    input: UpdatePolicyInput,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let current = load_policy(db, &actor.workspace_id).await?;

    let emergency_disabled = input
        .emergency_disabled
        .unwrap_or(current.emergency_disabled);
    let mut repos = input.allowlisted_repos.unwrap_or(current.allowlisted_repos);
    for r in &repos {
        if !valid_repo(r) {
            return Err(DomainError::validation(format!(
                "Invalid repository format (expected owner/repo): {r}"
            )));
        }
    }
    repos = repos
        .into_iter()
        .map(|s| s.trim().to_string())
        .collect::<Vec<_>>();
    repos.sort();
    repos.dedup();
    if repos.len() > 100 {
        return Err(DomainError::validation(
            "At most 100 allowlisted repositories",
        ));
    }

    let mut branches = input
        .protected_branches
        .unwrap_or(current.protected_branches);
    if branches.is_empty() {
        branches = DEFAULT_PROTECTED_BRANCHES
            .iter()
            .map(|s| (*s).to_string())
            .collect();
    }
    branches.sort();
    branches.dedup();

    let max_duration = input
        .max_duration_seconds
        .unwrap_or(current.max_duration_seconds);
    if !(30..=7200).contains(&max_duration) {
        return Err(DomainError::validation(
            "maxDurationSeconds must be between 30 and 7200",
        ));
    }

    let max_budget = input.max_budget_cents.unwrap_or(current.max_budget_cents);
    if max_budget < 0 {
        return Err(DomainError::validation("maxBudgetCents must be >= 0"));
    }

    let egress = input
        .network_egress
        .unwrap_or(current.network_egress)
        .to_ascii_lowercase();
    if !matches!(egress.as_str(), "none" | "loopback" | "allowlist") {
        return Err(DomainError::validation(
            "networkEgress must be none, loopback, or allowlist",
        ));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "IsolatedRunPolicy"
          ("workspaceId", "emergencyDisabled", "allowlistedReposJson", "protectedBranchesJson",
           "maxDurationSeconds", "maxBudgetCents", "networkEgress", "updatedById", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        ON CONFLICT("workspaceId") DO UPDATE SET
          "emergencyDisabled" = excluded."emergencyDisabled",
          "allowlistedReposJson" = excluded."allowlistedReposJson",
          "protectedBranchesJson" = excluded."protectedBranchesJson",
          "maxDurationSeconds" = excluded."maxDurationSeconds",
          "maxBudgetCents" = excluded."maxBudgetCents",
          "networkEgress" = excluded."networkEgress",
          "updatedById" = excluded."updatedById",
          "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(&actor.workspace_id)
    .bind(if emergency_disabled { 1 } else { 0 })
    .bind(json!(repos).to_string())
    .bind(json!(branches).to_string())
    .bind(max_duration)
    .bind(max_budget)
    .bind(&egress)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;

    let mut canceled_active: u64 = 0;
    if emergency_disabled {
        // Kill switch: immediately revoke task tokens and cancel active runs.
        let res = sqlx::query(
            r#"
            UPDATE "IsolatedCodingRun"
            SET "status" = 'canceled',
                "taskTokenHash" = NULL,
                "taskTokenExpiresAt" = $1,
                "decisionById" = $2,
                "decisionReason" = 'Emergency kill switch activated by workspace administrator',
                "decidedAt" = $3,
                "updatedAt" = $4
            WHERE "workspaceId" = $5 AND "status" IN ('queued', 'running', 'validating')
            "#,
        )
        .bind(now)
        .bind(&actor.principal.user_id)
        .bind(now)
        .bind(now)
        .bind(&actor.workspace_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
        canceled_active = res.rows_affected();
        actor_audit_tx(
            &mut tx,
            actor,
            "isolated_run.emergency_disabled",
            "Workspace",
            &actor.workspace_id,
            &format!("Emergency kill switch engaged; canceled {canceled_active} active runs"),
        )
        .await?;
    } else {
        actor_audit_tx(
            &mut tx,
            actor,
            "isolated_run.policy_updated",
            "Workspace",
            &actor.workspace_id,
            "Updated isolated coding run policy",
        )
        .await?;
    }
    tx.commit().await?;

    let mut out = get_policy(db, actor).await?;
    out["canceledActiveRuns"] = json!(canceled_active);
    Ok(out)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateIsolatedRunInput {
    pub issue_id: String,
    pub repository: String,
    #[serde(default)]
    pub base_branch: Option<String>,
    pub working_branch: String,
    #[serde(default)]
    pub budget_cents: Option<i64>,
    #[serde(default)]
    pub max_duration_seconds: Option<i64>,
}

pub async fn create_run(
    db: &Database,
    actor: &TeamActor,
    input: CreateIsolatedRunInput,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:write")?;

    let policy = load_policy(db, &actor.workspace_id).await?;
    if policy.emergency_disabled {
        return Err(DomainError::forbidden(
            "Isolated coding jobs are disabled by workspace emergency kill switch",
        ));
    }

    let repo = input.repository.trim();
    if !valid_repo(repo) {
        return Err(DomainError::validation(
            "Repository must be in owner/repo format",
        ));
    }
    if !policy.allowlisted_repos.iter().any(|r| r == repo) {
        return Err(DomainError::forbidden(format!(
            "Repository '{repo}' is not in the workspace allowlist"
        )));
    }

    let base_branch = input
        .base_branch
        .as_deref()
        .unwrap_or("main")
        .trim()
        .to_string();
    let working_branch = input.working_branch.trim().to_string();
    if !valid_branch(&base_branch) || !valid_branch(&working_branch) {
        return Err(DomainError::validation("Invalid git branch name"));
    }
    if working_branch.eq_ignore_ascii_case(&base_branch)
        || matches_protected(&working_branch, &policy.protected_branches)
    {
        return Err(DomainError::forbidden(format!(
            "Branch '{working_branch}' is protected; isolated runs must target an unprotected working branch"
        )));
    }

    let budget = input.budget_cents.unwrap_or(policy.max_budget_cents);
    if budget < 0 || budget > policy.max_budget_cents {
        return Err(DomainError::validation(format!(
            "budgetCents must be between 0 and {}",
            policy.max_budget_cents
        )));
    }
    let duration = input
        .max_duration_seconds
        .unwrap_or(policy.max_duration_seconds);
    if duration < 30 || duration > policy.max_duration_seconds {
        return Err(DomainError::validation(format!(
            "maxDurationSeconds must be between 30 and {}",
            policy.max_duration_seconds
        )));
    }

    let issue = get_issue(db, actor, &input.issue_id).await?;
    if issue.archived_at.is_some() {
        return Err(DomainError::validation(
            "Cannot start an isolated coding run for an archived issue",
        ));
    }

    let id = new_id();
    let now = now_ms();
    let lease_expires = now + duration * 1000;
    let raw_task_token = format!("vkt_{}", random_token(24));
    let token_hash = sha256_hex(&raw_task_token);
    let sandbox_path = format!("sandbox/{}/{}", actor.workspace_id, id);

    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "IsolatedCodingRun"
          ("id", "workspaceId", "teamId", "issueId", "actorId", "repository", "baseBranch",
           "workingBranch", "taskTokenHash", "taskTokenExpiresAt", "status", "budgetCents",
           "spentCents", "maxDurationSeconds", "sandboxPath", "leaseExpiresAt",
           "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'running', $11, 0, $12, $13, $14, $15, $16)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .bind(repo)
    .bind(&base_branch)
    .bind(&working_branch)
    .bind(&token_hash)
    .bind(lease_expires)
    .bind(budget)
    .bind(duration)
    .bind(&sandbox_path)
    .bind(lease_expires)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;

    actor_audit_tx(
        &mut tx,
        actor,
        "isolated_run.created",
        "IsolatedCodingRun",
        &id,
        &format!(
            "Started isolated run for {} on {repo} ({working_branch})",
            issue.identifier
        ),
    )
    .await?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "issueId": issue.id,
        "identifier": issue.identifier,
        "repository": repo,
        "baseBranch": base_branch,
        "workingBranch": working_branch,
        "status": "running",
        "sandboxPath": sandbox_path,
        "networkEgress": policy.network_egress,
        "budgetCents": budget,
        "maxDurationSeconds": duration,
        "leaseExpiresAt": ms_to_iso(lease_expires),
        "taskToken": raw_task_token,
        "createdAt": ms_to_iso(now),
    }))
}

#[derive(sqlx::FromRow)]
struct IsolatedRunRow {
    id: String,
    #[sqlx(rename = "issueId")]
    issue_id: String,
    #[sqlx(rename = "actorId")]
    actor_id: Option<String>,
    repository: String,
    #[sqlx(rename = "baseBranch")]
    base_branch: String,
    #[sqlx(rename = "workingBranch")]
    working_branch: String,
    status: String,
    #[sqlx(rename = "budgetCents")]
    budget_cents: i64,
    #[sqlx(rename = "spentCents")]
    spent_cents: i64,
    #[sqlx(rename = "maxDurationSeconds")]
    max_duration_seconds: i64,
    #[sqlx(rename = "baseSha")]
    base_sha: Option<String>,
    #[sqlx(rename = "headSha")]
    head_sha: Option<String>,
    #[sqlx(rename = "validationPassed")]
    validation_passed: i64,
    #[sqlx(rename = "validationLog")]
    validation_log: String,
    #[sqlx(rename = "reviewId")]
    review_id: Option<String>,
    #[sqlx(rename = "decisionById")]
    decision_by_id: Option<String>,
    #[sqlx(rename = "decisionReason")]
    decision_reason: Option<String>,
    #[sqlx(rename = "leaseExpiresAt")]
    lease_expires_at: i64,
    #[sqlx(rename = "createdAt")]
    created_at: i64,
}

pub async fn list_runs(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let _ = expire_stale_runs(db).await;

    let rows: Vec<IsolatedRunRow> = sqlx::query_as(
        r#"
        SELECT r."id", r."issueId", r."actorId", r."repository", r."baseBranch",
               r."workingBranch", r."status", r."budgetCents", r."spentCents",
               r."maxDurationSeconds", r."baseSha", r."headSha", r."validationPassed",
               r."validationLog", r."reviewId", r."decisionById", r."decisionReason",
               r."leaseExpiresAt", r."createdAt"
        FROM "IsolatedCodingRun" r
        WHERE r."teamId" = $1 AND r."workspaceId" = $2
        ORDER BY r."createdAt" DESC, r."id" DESC
        LIMIT 100
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    let solo_owner = crate::governance::is_solo_owner_session_db(db, actor).await?;
    let runs: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let own = r.actor_id.as_deref() == Some(actor.principal.user_id.as_str());
            let can_approve = actor.role.satisfies(Role::Admin)
                && actor.principal.via == verk_domain::AuthVia::Session
                && (!own || solo_owner);
            json!({
                "id": r.id,
                "issueId": r.issue_id,
                "actorId": r.actor_id,
                "own": own,
                "canApprove": can_approve,
                "repository": r.repository,
                "baseBranch": r.base_branch,
                "workingBranch": r.working_branch,
                "status": r.status,
                "budgetCents": r.budget_cents,
                "spentCents": r.spent_cents,
                "maxDurationSeconds": r.max_duration_seconds,
                "baseSha": r.base_sha,
                "headSha": r.head_sha,
                "validationPassed": r.validation_passed != 0,
                "validationLog": r.validation_log,
                "reviewId": r.review_id,
                "decisionById": r.decision_by_id,
                "decisionReason": r.decision_reason,
                "leaseExpiresAt": ms_to_iso(r.lease_expires_at),
                "createdAt": ms_to_iso(r.created_at),
            })
        })
        .collect();

    Ok(json!({ "runs": runs }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubmitValidationInput {
    pub base_sha: String,
    pub head_sha: String,
    pub diff_text: String,
    pub validation_passed: bool,
    #[serde(default)]
    pub validation_log: String,
    #[serde(default)]
    pub spent_cents: i64,
}

pub async fn submit_validation(
    db: &Database,
    actor: &TeamActor,
    run_id: &str,
    input: SubmitValidationInput,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:write")?;

    let policy = load_policy(db, &actor.workspace_id).await?;
    if policy.emergency_disabled {
        return Err(DomainError::forbidden(
            "Isolated coding jobs are disabled by workspace emergency kill switch",
        ));
    }

    let base_sha = input.base_sha.trim();
    let head_sha = input.head_sha.trim();
    if !(7..=64).contains(&base_sha.len())
        || !(7..=64).contains(&head_sha.len())
        || !base_sha.bytes().all(|c| c.is_ascii_hexdigit())
        || !head_sha.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(DomainError::validation(
            "baseSha and headSha must be valid hex commit hashes",
        ));
    }
    if input.diff_text.len() > MAX_DIFF_BYTES {
        return Err(DomainError::validation("Diff exceeds 500 KB limit"));
    }
    if input.spent_cents < 0 {
        return Err(DomainError::validation("spentCents must be >= 0"));
    }

    let safe_log = redact_log(&input.validation_log);
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    let row: Option<(String, String, String, String, i64, i64, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "issueId", "repository", "workingBranch", "status", "budgetCents", "leaseExpiresAt", "actorId"
        FROM "IsolatedCodingRun"
        WHERE "id" = $1 AND "teamId" = $2 AND "workspaceId" = $3
        "#,
    )
    .bind(run_id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;

    let Some((issue_id, repo, branch, status, budget_cents, lease_expires, owner_id)) = row else {
        return Err(DomainError::not_found("Isolated run not found"));
    };
    if !matches!(status.as_str(), "queued" | "running" | "validating") {
        return Err(DomainError::conflict(
            format!("Run cannot accept validation in status '{status}'"),
            None,
        ));
    }
    if lease_expires <= now {
        sqlx::query(
            r#"UPDATE "IsolatedCodingRun" SET "status" = 'expired', "taskTokenHash" = NULL, "updatedAt" = $1 WHERE "id" = $2"#,
        )
        .bind(now)
        .bind(run_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
        tx.commit().await?;
        return Err(DomainError::forbidden("Run lease has expired"));
    }
    if input.spent_cents > budget_cents {
        return Err(DomainError::validation(format!(
            "spentCents ({}) exceeds allocated budget ({budget_cents})",
            input.spent_cents
        )));
    }
    if owner_id.as_deref() != Some(actor.principal.user_id.as_str())
        && !actor.role.satisfies(Role::Admin)
    {
        return Err(DomainError::forbidden(
            "Only the initiating actor or a team admin may submit run results",
        ));
    }

    let (next_status, review_id) = if !input.validation_passed {
        // Failed validation blocks PR handoff.
        ("failed", None)
    } else {
        let rev_id = new_id();
        let next_num: i64 = sqlx::query_scalar(
            r#"SELECT COALESCE(MAX("externalNumber"), 0) + 1 FROM "CodeReview" WHERE "workspaceId" = $1 AND "provider" = 'local' AND "repository" = $2"#,
        )
        .bind(&actor.workspace_id)
        .bind(&repo)
        .fetch_one(tx.conn())
        .await
        .map_err(storage)?;

        let title = format!("Isolated agent patch ({branch})");
        sqlx::query(
            r#"
            INSERT INTO "CodeReview"
              ("id", "workspaceId", "teamId", "issueId", "provider", "repository",
               "externalNumber", "headSha", "baseSha", "title", "status", "checksStatus",
               "diffSummaryJson", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, 'local', $5, $6, $7, $8, $9, 'open', 'passing', $10, $11, $12)
            "#,
        )
        .bind(&rev_id)
        .bind(&actor.workspace_id)
        .bind(&actor.team_id)
        .bind(&issue_id)
        .bind(&repo)
        .bind(next_num)
        .bind(head_sha)
        .bind(base_sha)
        .bind(&title)
        .bind(json!(input.diff_text).to_string())
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage)?;

        ("awaiting_review", Some(rev_id))
    };

    // Revoke short-lived task credential immediately once result is submitted.
    sqlx::query(
        r#"
        UPDATE "IsolatedCodingRun"
        SET "status" = $1,
            "baseSha" = $2,
            "headSha" = $3,
            "diffText" = $4,
            "validationPassed" = $5,
            "validationLog" = $6,
            "spentCents" = $7,
            "reviewId" = $8,
            "taskTokenHash" = NULL,
            "taskTokenExpiresAt" = $9,
            "updatedAt" = $10
        WHERE "id" = $11 AND "teamId" = $12
        "#,
    )
    .bind(next_status)
    .bind(base_sha)
    .bind(head_sha)
    .bind(&input.diff_text)
    .bind(if input.validation_passed { 1 } else { 0 })
    .bind(&safe_log)
    .bind(input.spent_cents)
    .bind(&review_id)
    .bind(now)
    .bind(now)
    .bind(run_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;

    actor_audit_tx(
        &mut tx,
        actor,
        "isolated_run.validated",
        "IsolatedCodingRun",
        run_id,
        &format!("Validation status: {next_status}"),
    )
    .await?;
    tx.commit().await?;

    Ok(json!({
        "id": run_id,
        "status": next_status,
        "validationPassed": input.validation_passed,
        "reviewId": review_id,
        "spentCents": input.spent_cents,
    }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DecideRunInput {
    pub decision: String,
    #[serde(default)]
    pub reason: Option<String>,
}

pub async fn decide_run(
    db: &Database,
    actor: &TeamActor,
    run_id: &str,
    input: DecideRunInput,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let decision = input.decision.trim().to_ascii_lowercase();
    if !matches!(decision.as_str(), "approve" | "reject") {
        return Err(DomainError::validation(
            "decision must be 'approve' or 'reject'",
        ));
    }
    let reason = input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToOwned::to_owned);
    if decision == "reject" && reason.is_none() {
        return Err(DomainError::validation("A rejection reason is required"));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let row: Option<(String, Option<String>, i64, Option<String>)> = sqlx::query_as(
        r#"
        SELECT "status", "actorId", "validationPassed", "reviewId"
        FROM "IsolatedCodingRun"
        WHERE "id" = $1 AND "teamId" = $2 AND "workspaceId" = $3
        "#,
    )
    .bind(run_id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;

    let Some((status, initiator, passed, review_id)) = row else {
        return Err(DomainError::not_found("Isolated run not found"));
    };
    if status != "awaiting_review" {
        return Err(DomainError::conflict(
            format!("Run must be awaiting_review before decision (currently '{status}')"),
            None,
        ));
    }
    if decision == "approve" && passed == 0 {
        return Err(DomainError::validation(
            "Cannot approve an isolated run whose validation failed",
        ));
    }
    // Independent human review required whenever another admin exists; in solo-owner workspaces
    // only an interactive signed-in owner session (never an API key/agent token) may approve.
    if initiator.as_deref() == Some(actor.principal.user_id.as_str())
        && !crate::governance::is_solo_owner_session_conn(tx.conn(), actor).await?
    {
        return Err(DomainError::forbidden(
            "An independent human reviewer must approve or reject this coding run",
        ));
    }

    let next_status = if decision == "approve" {
        "approved"
    } else {
        "rejected"
    };

    sqlx::query(
        r#"
        UPDATE "IsolatedCodingRun"
        SET "status" = $1,
            "decisionById" = $2,
            "decisionReason" = $3,
            "decidedAt" = $4,
            "updatedAt" = $5
        WHERE "id" = $6 AND "teamId" = $7
        "#,
    )
    .bind(next_status)
    .bind(&actor.principal.user_id)
    .bind(&reason)
    .bind(now)
    .bind(now)
    .bind(run_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;

    if let Some(ref rid) = review_id {
        let rev_status = if decision == "approve" {
            "approved"
        } else {
            "changes_requested"
        };
        sqlx::query(
            r#"UPDATE "CodeReview" SET "status" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
        )
        .bind(rev_status)
        .bind(now)
        .bind(rid)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    }

    actor_audit_tx(
        &mut tx,
        actor,
        &format!("isolated_run.{next_status}"),
        "IsolatedCodingRun",
        run_id,
        reason.as_deref().unwrap_or("Human review recorded"),
    )
    .await?;
    tx.commit().await?;

    Ok(json!({
        "id": run_id,
        "status": next_status,
        "reviewId": review_id,
        "decisionById": actor.principal.user_id,
        "decidedAt": ms_to_iso(now),
    }))
}

pub async fn cancel_run(
    db: &Database,
    actor: &TeamActor,
    run_id: &str,
    reason: Option<String>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        r#"SELECT "status", "actorId" FROM "IsolatedCodingRun" WHERE "id" = $1 AND "teamId" = $2 AND "workspaceId" = $3"#,
    )
    .bind(run_id)
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;

    let Some((status, initiator)) = row else {
        return Err(DomainError::not_found("Isolated run not found"));
    };
    if initiator.as_deref() != Some(actor.principal.user_id.as_str())
        && !actor.role.satisfies(Role::Admin)
    {
        return Err(DomainError::forbidden(
            "Only the initiating actor or an admin may cancel this run",
        ));
    }
    if !matches!(
        status.as_str(),
        "queued" | "running" | "validating" | "awaiting_review"
    ) {
        return Err(DomainError::conflict(
            format!("Run is already in terminal state '{status}'"),
            None,
        ));
    }

    let note = reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Canceled by user");

    sqlx::query(
        r#"
        UPDATE "IsolatedCodingRun"
        SET "status" = 'canceled',
            "taskTokenHash" = NULL,
            "taskTokenExpiresAt" = $1,
            "decisionById" = $2,
            "decisionReason" = $3,
            "decidedAt" = $4,
            "updatedAt" = $5
        WHERE "id" = $6 AND "teamId" = $7
        "#,
    )
    .bind(now)
    .bind(&actor.principal.user_id)
    .bind(note)
    .bind(now)
    .bind(now)
    .bind(run_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;

    actor_audit_tx(
        &mut tx,
        actor,
        "isolated_run.canceled",
        "IsolatedCodingRun",
        run_id,
        note,
    )
    .await?;
    tx.commit().await?;

    Ok(json!({ "id": run_id, "status": "canceled" }))
}

pub async fn expire_stale_runs(db: &Database) -> DomainResult<u64> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "IsolatedCodingRun"
        SET "status" = 'expired',
            "taskTokenHash" = NULL,
            "taskTokenExpiresAt" = $1,
            "updatedAt" = $2
        WHERE "status" IN ('queued', 'running', 'validating') AND "leaseExpiresAt" <= $3
        "#,
    )
    .bind(now)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    Ok(res.rows_affected())
}
