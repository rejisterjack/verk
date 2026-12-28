//! Opt-in GitHub workflow automation engine.
//! Every status-changing rule starts disabled by default. Supports:
//! - Dry-run preview against real matched issues before enabling
//! - Per-team kill switch & per-issue opt-out
//! - Fork & bot exclusion by default
//! - Completion rule: default/allowed target branch + primary/single or all-required PRs
//! - Custom team WorkflowStatus pairing, optimistic revision checks, manual-reopen guard,
//!   idempotent GitHubEffect log, IssueActivity explanations, and domain event dispatch.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GitHubCompletionMode, GitHubPolicyOutcome, GitHubPolicyRuleKind,
    TeamActor, ms_to_iso, new_id, now_ms,
};

use super::{require_github_private_access, storage_err};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubTeamPolicyView {
    pub team_id: String,
    pub kill_switch: bool,
    pub rule_version: i64,
    pub enable_development_started: bool,
    pub development_started_status_id: Option<String>,
    pub enable_review_ready: bool,
    pub review_ready_status_id: Option<String>,
    pub enable_merged_completion: bool,
    pub merged_completion_status_id: Option<String>,
    pub completion_mode: String,
    pub allowed_target_branches: Vec<String>,
    pub exclude_bots: bool,
    pub exclude_forks: bool,
    pub recent_effects: Vec<Value>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTeamPolicyInput {
    #[serde(default)]
    pub kill_switch: Option<bool>,
    #[serde(default)]
    pub enable_development_started: Option<bool>,
    #[serde(default)]
    pub development_started_status_id: Option<Option<String>>,
    #[serde(default)]
    pub enable_review_ready: Option<bool>,
    #[serde(default)]
    pub review_ready_status_id: Option<Option<String>>,
    #[serde(default)]
    pub enable_merged_completion: Option<bool>,
    #[serde(default)]
    pub merged_completion_status_id: Option<Option<String>>,
    #[serde(default)]
    pub completion_mode: Option<String>,
    #[serde(default)]
    pub allowed_target_branches: Option<Vec<String>>,
    #[serde(default)]
    pub exclude_bots: Option<bool>,
    #[serde(default)]
    pub exclude_forks: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPolicyPreviewItem {
    pub issue_id: String,
    pub issue_identifier: String,
    pub issue_title: String,
    pub current_status: String,
    pub pull_request_number: i64,
    pub repository_full_name: String,
    pub rule_kind: String,
    pub outcome: String,
    pub proposed_status_name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubPolicyPreviewResponse {
    pub team_id: String,
    pub kill_switch: bool,
    pub total_evaluated: usize,
    pub would_apply: usize,
    pub items: Vec<GitHubPolicyPreviewItem>,
}

#[derive(Debug, Clone)]
pub(crate) struct TeamPolicyRecord {
    pub team_id: String,
    pub kill_switch: bool,
    pub rule_version: i64,
    pub enable_development_started: bool,
    pub development_started_status_id: Option<String>,
    pub enable_review_ready: bool,
    pub review_ready_status_id: Option<String>,
    pub enable_merged_completion: bool,
    pub merged_completion_status_id: Option<String>,
    pub completion_mode: GitHubCompletionMode,
    pub allowed_target_branches: Vec<String>,
    pub exclude_bots: bool,
    pub exclude_forks: bool,
}

impl TeamPolicyRecord {
    fn default_for(team_id: &str) -> Self {
        Self {
            team_id: team_id.to_string(),
            kill_switch: false,
            rule_version: 1,
            enable_development_started: false,
            development_started_status_id: None,
            enable_review_ready: false,
            review_ready_status_id: None,
            enable_merged_completion: false,
            merged_completion_status_id: None,
            completion_mode: GitHubCompletionMode::PrimaryOrSingle,
            allowed_target_branches: Vec::new(),
            exclude_bots: true,
            exclude_forks: true,
        }
    }
}

pub(crate) async fn load_team_policy(
    db: &Database,
    team_id: &str,
) -> DomainResult<TeamPolicyRecord> {
    let row: Option<(
        i64,
        i64,
        i64,
        Option<String>,
        i64,
        Option<String>,
        i64,
        Option<String>,
        String,
        String,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "killSwitch", "ruleVersion",
               "enableDevelopmentStarted", "developmentStartedStatusId",
               "enableReviewReady", "reviewReadyStatusId",
               "enableMergedCompletion", "mergedCompletionStatusId",
               "completionMode", "allowedTargetBranchesJson",
               "excludeBots", "excludeForks"
        FROM "GitHubTeamPolicy"
        WHERE "teamId" = $1
        "#,
    )
    .bind(team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let Some(r) = row else {
        return Ok(TeamPolicyRecord::default_for(team_id));
    };
    let branches: Vec<String> = serde_json::from_str(&r.9).unwrap_or_default();
    let mode =
        r.8.parse::<GitHubCompletionMode>()
            .unwrap_or(GitHubCompletionMode::PrimaryOrSingle);
    Ok(TeamPolicyRecord {
        team_id: team_id.to_string(),
        kill_switch: r.0 != 0,
        rule_version: r.1,
        enable_development_started: r.2 != 0,
        development_started_status_id: r.3,
        enable_review_ready: r.4 != 0,
        review_ready_status_id: r.5,
        enable_merged_completion: r.6 != 0,
        merged_completion_status_id: r.7,
        completion_mode: mode,
        allowed_target_branches: branches,
        exclude_bots: r.10 != 0,
        exclude_forks: r.11 != 0,
    })
}

pub async fn get_team_policy(
    db: &Database,
    actor: &TeamActor,
) -> DomainResult<GitHubTeamPolicyView> {
    require_github_private_access(db, actor).await?;
    let policy = load_team_policy(db, &actor.team_id).await?;
    let effects_rows: Vec<(String, String, Option<String>, String, String, String, i64)> =
        sqlx::query_as(
            r#"
            SELECT "id", "issueId", "pullRequestId", "ruleKind", "outcome", "reason", "appliedAt"
            FROM "GitHubEffect"
            WHERE "teamId" = $1
            ORDER BY "appliedAt" DESC
            LIMIT 25
            "#,
        )
        .bind(&actor.team_id)
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?;

    let recent_effects = effects_rows
        .into_iter()
        .map(|(id, issue_id, pr_id, rule, outcome, reason, applied)| {
            json!({
                "id": id,
                "issueId": issue_id,
                "pullRequestId": pr_id,
                "ruleKind": rule,
                "outcome": outcome,
                "reason": reason,
                "appliedAt": ms_to_iso(applied),
            })
        })
        .collect();

    Ok(GitHubTeamPolicyView {
        team_id: policy.team_id,
        kill_switch: policy.kill_switch,
        rule_version: policy.rule_version,
        enable_development_started: policy.enable_development_started,
        development_started_status_id: policy.development_started_status_id,
        enable_review_ready: policy.enable_review_ready,
        review_ready_status_id: policy.review_ready_status_id,
        enable_merged_completion: policy.enable_merged_completion,
        merged_completion_status_id: policy.merged_completion_status_id,
        completion_mode: policy.completion_mode.as_str().to_string(),
        allowed_target_branches: policy.allowed_target_branches,
        exclude_bots: policy.exclude_bots,
        exclude_forks: policy.exclude_forks,
        recent_effects,
    })
}

async fn validate_team_workflow_status(
    db: &Database,
    team_id: &str,
    status_id: Option<&str>,
) -> DomainResult<Option<String>> {
    let Some(id) = status_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let exists: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2)"#,
    )
    .bind(id)
    .bind(team_id)
    .fetch_one(db.reader())
    .await
    .map_err(storage_err)?;
    if !exists {
        return Err(DomainError::validation(
            "Selected workflow status does not belong to this team.",
        ));
    }
    Ok(Some(id.to_string()))
}

pub async fn update_team_policy(
    db: &Database,
    actor: &TeamActor,
    input: UpdateTeamPolicyInput,
) -> DomainResult<GitHubTeamPolicyView> {
    require_github_private_access(db, actor).await?;
    let current = load_team_policy(db, &actor.team_id).await?;

    let kill_switch = input.kill_switch.unwrap_or(current.kill_switch);
    let enable_dev = input
        .enable_development_started
        .unwrap_or(current.enable_development_started);
    let dev_status = match input.development_started_status_id {
        Some(v) => validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?,
        None => current.development_started_status_id,
    };
    let enable_review = input
        .enable_review_ready
        .unwrap_or(current.enable_review_ready);
    let review_status = match input.review_ready_status_id {
        Some(v) => validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?,
        None => current.review_ready_status_id,
    };
    let enable_merged = input
        .enable_merged_completion
        .unwrap_or(current.enable_merged_completion);
    let merged_status = match input.merged_completion_status_id {
        Some(v) => validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?,
        None => current.merged_completion_status_id,
    };
    let mode = match input.completion_mode {
        Some(raw) => raw.parse::<GitHubCompletionMode>()?,
        None => current.completion_mode,
    };
    let branches: Vec<String> = input
        .allowed_target_branches
        .unwrap_or(current.allowed_target_branches)
        .into_iter()
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty() && b.len() <= 128)
        .take(20)
        .collect();
    let exclude_bots = input.exclude_bots.unwrap_or(current.exclude_bots);
    let exclude_forks = input.exclude_forks.unwrap_or(current.exclude_forks);

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "GitHubTeamPolicy"
            ("id", "workspaceId", "teamId", "killSwitch", "ruleVersion",
             "enableDevelopmentStarted", "developmentStartedStatusId",
             "enableReviewReady", "reviewReadyStatusId",
             "enableMergedCompletion", "mergedCompletionStatusId",
             "completionMode", "allowedTargetBranchesJson",
             "excludeBots", "excludeForks", "updatedById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)
        ON CONFLICT ("teamId") DO UPDATE SET
            "killSwitch" = excluded."killSwitch",
            "ruleVersion" = "GitHubTeamPolicy"."ruleVersion" + 1,
            "enableDevelopmentStarted" = excluded."enableDevelopmentStarted",
            "developmentStartedStatusId" = excluded."developmentStartedStatusId",
            "enableReviewReady" = excluded."enableReviewReady",
            "reviewReadyStatusId" = excluded."reviewReadyStatusId",
            "enableMergedCompletion" = excluded."enableMergedCompletion",
            "mergedCompletionStatusId" = excluded."mergedCompletionStatusId",
            "completionMode" = excluded."completionMode",
            "allowedTargetBranchesJson" = excluded."allowedTargetBranchesJson",
            "excludeBots" = excluded."excludeBots",
            "excludeForks" = excluded."excludeForks",
            "updatedById" = excluded."updatedById",
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(new_id())
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(if kill_switch { 1i64 } else { 0i64 })
    .bind(if enable_dev { 1i64 } else { 0i64 })
    .bind(&dev_status)
    .bind(if enable_review { 1i64 } else { 0i64 })
    .bind(&review_status)
    .bind(if enable_merged { 1i64 } else { 0i64 })
    .bind(&merged_status)
    .bind(mode.as_str())
    .bind(serde_json::to_string(&branches).unwrap_or_else(|_| "[]".into()))
    .bind(if exclude_bots { 1i64 } else { 0i64 })
    .bind(if exclude_forks { 1i64 } else { 0i64 })
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;

    get_team_policy(db, actor).await
}

struct EvaluatedTransition {
    rule_kind: GitHubPolicyRuleKind,
    transition_key: String,
    outcome: GitHubPolicyOutcome,
    target_workflow_status_id: Option<String>,
    target_workflow_status_name: Option<String>,
    reason: String,
}

async fn resolve_target_status(
    db: &Database,
    team_id: &str,
    configured_id: Option<&str>,
    fallback_type: &str,
) -> DomainResult<Option<(String, String, String)>> {
    if let Some(id) = configured_id {
        let row: Option<(String, String, String)> = sqlx::query_as(
            r#"SELECT "id", "name", "type" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(id)
        .bind(team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?;
        return Ok(row);
    }
    let row: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "id", "name", "type" FROM "WorkflowStatus"
           WHERE "teamId" = $1 AND "type" = $2
           ORDER BY "position" ASC LIMIT 1"#,
    )
    .bind(team_id)
    .bind(fallback_type)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;
    Ok(row)
}

#[derive(Debug)]
struct PrEvalRow {
    issue_id: String,
    issue_number: i64,
    issue_title: String,
    issue_status: String,
    issue_workflow_status_id: Option<String>,
    issue_revision: i64,
    issue_archived_at: Option<i64>,
    issue_opted_out: bool,
    pr_id: String,
    github_repo_id: i64,
    repo_full_name: String,
    repo_default_branch: String,
    pr_number: i64,
    pr_state: String,
    pr_draft: bool,
    pr_merged: bool,
    pr_head_sha: String,
    pr_base_ref: String,
    pr_is_fork: bool,
    pr_author_type: String,
    ref_status: String,
    ref_is_primary: bool,
}

async fn evaluate_single_pr_issue(
    db: &Database,
    policy: &TeamPolicyRecord,
    row: &PrEvalRow,
) -> DomainResult<EvaluatedTransition> {
    let (rule_kind, enabled, configured_status_id, fallback_type) = if row.pr_merged
        && row.pr_state == "merged"
    {
        (
            GitHubPolicyRuleKind::MergedCompletion,
            policy.enable_merged_completion,
            policy.merged_completion_status_id.as_deref(),
            "completed",
        )
    } else if row.pr_state == "open" && !row.pr_draft {
        (
            GitHubPolicyRuleKind::ReviewReady,
            policy.enable_review_ready,
            policy.review_ready_status_id.as_deref(),
            "started",
        )
    } else if row.pr_state == "open" && row.pr_draft {
        (
            GitHubPolicyRuleKind::DevelopmentStarted,
            policy.enable_development_started,
            policy.development_started_status_id.as_deref(),
            "started",
        )
    } else {
        // Closed without merge -> leave issue unchanged!
        return Ok(EvaluatedTransition {
            rule_kind: GitHubPolicyRuleKind::MergedCompletion,
            transition_key: format!(
                "pr:{}:{}:closed_unmerged:{}",
                row.github_repo_id, row.pr_number, row.pr_head_sha
            ),
            outcome: GitHubPolicyOutcome::SkippedNotEligible,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Pull request closed without merge; issue status left unchanged.".to_string(),
        });
    };

    let transition_key = format!(
        "pr:{}:{}:{}:{}",
        row.github_repo_id,
        row.pr_number,
        rule_kind.as_str(),
        row.pr_head_sha
    );

    if policy.kill_switch {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedKillSwitch,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Team GitHub automation kill switch is enabled.".to_string(),
        });
    }
    if !enabled {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedDisabled,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: format!("Rule '{}' is disabled.", rule_kind.as_str()),
        });
    }
    if row.issue_opted_out {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedOptOut,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Issue opted out of GitHub automation.".to_string(),
        });
    }
    if row.issue_archived_at.is_some() || row.issue_status == "CANCELLED" {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedNotEligible,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Archived or canceled issues are never transitioned automatically.".to_string(),
        });
    }
    if row.ref_status != "confirmed" {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedUntrusted,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Unconfirmed suggestion cannot trigger workflow transitions.".to_string(),
        });
    }
    if policy.exclude_forks && row.pr_is_fork {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedUntrusted,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Fork pull requests are excluded from automatic transitions.".to_string(),
        });
    }
    if policy.exclude_bots && row.pr_author_type.eq_ignore_ascii_case("Bot") {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedUntrusted,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Bot-authored pull requests are excluded from automatic transitions."
                .to_string(),
        });
    }

    // Reopening a PR never reopens a completed issue automatically.
    if row.issue_status == "DONE" && rule_kind != GitHubPolicyRuleKind::MergedCompletion {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedAlreadyDone,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Completed issues are never automatically reopened.".to_string(),
        });
    }

    if rule_kind == GitHubPolicyRuleKind::DevelopmentStarted
        && !matches!(row.issue_status.as_str(), "BACKLOG" | "TODO")
    {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedNotEligible,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Issue is already started or beyond Backlog/Todo.".to_string(),
        });
    }

    if rule_kind == GitHubPolicyRuleKind::ReviewReady
        && !matches!(
            row.issue_status.as_str(),
            "BACKLOG" | "TODO" | "IN_PROGRESS"
        )
    {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedNotEligible,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Issue is not eligible for In Review transition.".to_string(),
        });
    }

    if rule_kind == GitHubPolicyRuleKind::MergedCompletion {
        if row.issue_status == "DONE" {
            return Ok(EvaluatedTransition {
                rule_kind,
                transition_key,
                outcome: GitHubPolicyOutcome::SkippedAlreadyDone,
                target_workflow_status_id: None,
                target_workflow_status_name: None,
                reason: "Issue is already Done.".to_string(),
            });
        }
        // Check allowed target branch (default = repository default branch).
        let branch_allowed = if policy.allowed_target_branches.is_empty() {
            row.pr_base_ref == row.repo_default_branch
        } else {
            policy
                .allowed_target_branches
                .iter()
                .any(|b| b == &row.pr_base_ref)
        };
        if !branch_allowed {
            return Ok(EvaluatedTransition {
                rule_kind,
                transition_key,
                outcome: GitHubPolicyOutcome::SkippedNotEligible,
                target_workflow_status_id: None,
                target_workflow_status_name: None,
                reason: format!(
                    "Target branch '{}' is not an allowed completion branch.",
                    row.pr_base_ref
                ),
            });
        }

        // Check multiple linked PRs rule: primary/single vs all required!
        let confirmed_refs: Vec<(String, i64, i64, i64)> = sqlx::query_as(
            r#"
            SELECT ref."pullRequestId", ref."isPrimary", ref."isRequired", pr."merged"
            FROM "GitHubIssueReference" ref
            JOIN "GitHubPullRequest" pr ON pr."id" = ref."pullRequestId"
            WHERE ref."issueId" = $1 AND ref."status" = 'confirmed' AND pr."hiddenByRevocation" = 0
            "#,
        )
        .bind(&row.issue_id)
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?;

        match policy.completion_mode {
            GitHubCompletionMode::PrimaryOrSingle => {
                if confirmed_refs.len() > 1 && !row.ref_is_primary {
                    return Ok(EvaluatedTransition {
                        rule_kind,
                        transition_key,
                        outcome: GitHubPolicyOutcome::SkippedAmbiguous,
                        target_workflow_status_id: None,
                        target_workflow_status_name: None,
                        reason: "Multiple PRs are linked to this issue and no Primary PR matched; deferring completion.".to_string(),
                    });
                }
            }
            GitHubCompletionMode::AllRequired => {
                let required: Vec<_> = confirmed_refs.iter().filter(|r| r.2 != 0).collect();
                let check_set = if required.is_empty() {
                    confirmed_refs.iter().collect::<Vec<_>>()
                } else {
                    required
                };
                if check_set.iter().any(|r| r.3 == 0) {
                    return Ok(EvaluatedTransition {
                        rule_kind,
                        transition_key,
                        outcome: GitHubPolicyOutcome::SkippedNotEligible,
                        target_workflow_status_id: None,
                        target_workflow_status_name: None,
                        reason: "Not all required linked pull requests are merged yet.".to_string(),
                    });
                }
            }
        }

        // Manual reopen guard: if the same merge transition was already applied before
        // (even under an earlier ruleVersion), do NOT close a manually reopened issue again!
        let previously_applied: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(
                SELECT 1 FROM "GitHubEffect"
                WHERE "issueId" = $1 AND "transitionKey" = $2 AND "ruleKind" = 'merged_completion' AND "outcome" = 'applied'
            )"#,
        )
        .bind(&row.issue_id)
        .bind(&transition_key)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;
        if previously_applied {
            return Ok(EvaluatedTransition {
                rule_kind,
                transition_key,
                outcome: GitHubPolicyOutcome::SkippedManualOverride,
                target_workflow_status_id: None,
                target_workflow_status_name: None,
                reason: "This merge already completed the issue once; skipping because the issue was reopened manually.".to_string(),
            });
        }
    }

    // Check idempotency for current rule version.
    let dup: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(
            SELECT 1 FROM "GitHubEffect"
            WHERE "transitionKey" = $1 AND "issueId" = $2 AND "ruleKind" = $3 AND "ruleVersion" = $4
        )"#,
    )
    .bind(&transition_key)
    .bind(&row.issue_id)
    .bind(rule_kind.as_str())
    .bind(policy.rule_version)
    .fetch_one(db.reader())
    .await
    .map_err(storage_err)?;
    if dup {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedDuplicate,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "Transition already evaluated for this revision and policy version."
                .to_string(),
        });
    }

    let Some((target_id, target_name, _target_type)) =
        resolve_target_status(db, &policy.team_id, configured_status_id, fallback_type).await?
    else {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedInvalidMapping,
            target_workflow_status_id: None,
            target_workflow_status_name: None,
            reason: "No valid workflow status configured for this rule.".to_string(),
        });
    };

    if row.issue_workflow_status_id.as_deref() == Some(target_id.as_str()) {
        return Ok(EvaluatedTransition {
            rule_kind,
            transition_key,
            outcome: GitHubPolicyOutcome::SkippedAlreadyDone,
            target_workflow_status_id: Some(target_id),
            target_workflow_status_name: Some(target_name),
            reason: "Issue is already in the target workflow status.".to_string(),
        });
    }

    Ok(EvaluatedTransition {
        rule_kind,
        transition_key,
        outcome: GitHubPolicyOutcome::WouldApply,
        target_workflow_status_id: Some(target_id),
        target_workflow_status_name: Some(target_name.clone()),
        reason: format!(
            "PR #{} ({}) qualifies to move issue to '{}'.",
            row.pr_number, row.repo_full_name, target_name
        ),
    })
}

/// Runs a dry-run preview of a team's proposed or current automation rules against real
/// linked issues and PRs without mutating any issue or recording effects.
pub async fn preview_team_policy(
    db: &Database,
    actor: &TeamActor,
    proposed: Option<UpdateTeamPolicyInput>,
) -> DomainResult<GitHubPolicyPreviewResponse> {
    require_github_private_access(db, actor).await?;
    let mut policy = load_team_policy(db, &actor.team_id).await?;
    if let Some(input) = proposed {
        if let Some(v) = input.kill_switch {
            policy.kill_switch = v;
        }
        if let Some(v) = input.enable_development_started {
            policy.enable_development_started = v;
        }
        if let Some(v) = input.development_started_status_id {
            policy.development_started_status_id =
                validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(v) = input.enable_review_ready {
            policy.enable_review_ready = v;
        }
        if let Some(v) = input.review_ready_status_id {
            policy.review_ready_status_id =
                validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(v) = input.enable_merged_completion {
            policy.enable_merged_completion = v;
        }
        if let Some(v) = input.merged_completion_status_id {
            policy.merged_completion_status_id =
                validate_team_workflow_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(raw) = input.completion_mode {
            policy.completion_mode = raw.parse::<GitHubCompletionMode>()?;
        }
        if let Some(v) = input.allowed_target_branches {
            policy.allowed_target_branches = v;
        }
        if let Some(v) = input.exclude_bots {
            policy.exclude_bots = v;
        }
        if let Some(v) = input.exclude_forks {
            policy.exclude_forks = v;
        }
    }

    let team_key: String = sqlx::query_scalar(r#"SELECT "key" FROM "Team" WHERE "id" = $1"#)
        .bind(&actor.team_id)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;

    let rows = load_pr_eval_rows(db, &actor.team_id, None).await?;
    let mut items = Vec::new();
    let mut would_apply = 0usize;
    for row in &rows {
        let eval = evaluate_single_pr_issue(db, &policy, row).await?;
        if eval.outcome == GitHubPolicyOutcome::WouldApply {
            would_apply += 1;
        }
        items.push(GitHubPolicyPreviewItem {
            issue_id: row.issue_id.clone(),
            issue_identifier: format!("{team_key}-{}", row.issue_number),
            issue_title: row.issue_title.clone(),
            current_status: row.issue_status.clone(),
            pull_request_number: row.pr_number,
            repository_full_name: row.repo_full_name.clone(),
            rule_kind: eval.rule_kind.as_str().to_string(),
            outcome: eval.outcome.as_str().to_string(),
            proposed_status_name: eval.target_workflow_status_name,
            reason: eval.reason,
        });
    }

    Ok(GitHubPolicyPreviewResponse {
        team_id: actor.team_id.clone(),
        kill_switch: policy.kill_switch,
        total_evaluated: items.len(),
        would_apply,
        items,
    })
}

async fn load_pr_eval_rows(
    db: &Database,
    team_id: &str,
    pull_request_id: Option<&str>,
) -> DomainResult<Vec<PrEvalRow>> {
    #[derive(sqlx::FromRow)]
    struct RawEvalRow {
        issue_id: String,
        issue_number: i64,
        issue_title: String,
        issue_status: String,
        issue_workflow_status_id: Option<String>,
        issue_revision: i64,
        issue_archived_at: Option<i64>,
        issue_opted_out: i64,
        pr_id: String,
        github_repo_id: i64,
        repo_full_name: String,
        repo_default_branch: String,
        pr_number: i64,
        pr_state: String,
        pr_draft: i64,
        pr_merged: i64,
        pr_head_sha: String,
        pr_base_ref: String,
        pr_is_fork: i64,
        pr_author_type: String,
        ref_status: String,
        ref_is_primary: i64,
    }

    const SELECT_COLS: &str = r#"
            SELECT i."id" AS issue_id,
                   i."number" AS issue_number,
                   i."title" AS issue_title,
                   i."status" AS issue_status,
                   i."workflowStatusId" AS issue_workflow_status_id,
                   i."revision" AS issue_revision,
                   i."archivedAt" AS issue_archived_at,
                   COALESCE(opt."optedOut", 0) AS issue_opted_out,
                   pr."id" AS pr_id,
                   r."githubRepoId" AS github_repo_id,
                   r."fullName" AS repo_full_name,
                   r."defaultBranch" AS repo_default_branch,
                   pr."number" AS pr_number,
                   pr."state" AS pr_state,
                   pr."draft" AS pr_draft,
                   pr."merged" AS pr_merged,
                   pr."headSha" AS pr_head_sha,
                   pr."baseRef" AS pr_base_ref,
                   pr."isFork" AS pr_is_fork,
                   pr."authorType" AS pr_author_type,
                   ref."status" AS ref_status,
                   ref."isPrimary" AS ref_is_primary
            FROM "GitHubIssueReference" ref
            JOIN "Issue" i ON i."id" = ref."issueId"
            JOIN "GitHubPullRequest" pr ON pr."id" = ref."pullRequestId"
            JOIN "GitHubRepository" r ON r."id" = ref."repositoryId"
            LEFT JOIN "GitHubIssueOptOut" opt ON opt."issueId" = i."id"
    "#;

    let raw: Vec<RawEvalRow> = if let Some(pr_id) = pull_request_id {
        let sql = format!(
            r#"{SELECT_COLS}
            WHERE ref."teamId" = $1 AND pr."id" = $2
              AND ref."status" IN ('confirmed', 'suggested')
              AND pr."hiddenByRevocation" = 0
              AND r."enabled" = 1"#
        );
        sqlx::query_as(&sql)
            .bind(team_id)
            .bind(pr_id)
            .fetch_all(db.reader())
            .await
            .map_err(storage_err)?
    } else {
        let sql = format!(
            r#"{SELECT_COLS}
            WHERE ref."teamId" = $1
              AND ref."status" IN ('confirmed', 'suggested')
              AND pr."hiddenByRevocation" = 0
              AND r."enabled" = 1
            ORDER BY pr."providerUpdatedAt" DESC
            LIMIT 100"#
        );
        sqlx::query_as(&sql)
            .bind(team_id)
            .fetch_all(db.reader())
            .await
            .map_err(storage_err)?
    };

    Ok(raw
        .into_iter()
        .map(|r| PrEvalRow {
            issue_id: r.issue_id,
            issue_number: r.issue_number,
            issue_title: r.issue_title,
            issue_status: r.issue_status,
            issue_workflow_status_id: r.issue_workflow_status_id,
            issue_revision: r.issue_revision,
            issue_archived_at: r.issue_archived_at,
            issue_opted_out: r.issue_opted_out != 0,
            pr_id: r.pr_id,
            github_repo_id: r.github_repo_id,
            repo_full_name: r.repo_full_name,
            repo_default_branch: r.repo_default_branch,
            pr_number: r.pr_number,
            pr_state: r.pr_state,
            pr_draft: r.pr_draft != 0,
            pr_merged: r.pr_merged != 0,
            pr_head_sha: r.pr_head_sha,
            pr_base_ref: r.pr_base_ref,
            pr_is_fork: r.pr_is_fork != 0,
            pr_author_type: r.pr_author_type,
            ref_status: r.ref_status,
            ref_is_primary: r.ref_is_primary != 0,
        })
        .collect())
}

/// Evaluates and applies opt-in GitHub workflow transitions for a single synced PR
/// (called ONLY on live incremental sync after baseline is complete!).
pub(crate) async fn evaluate_and_apply_pr_policies(
    db: &Database,
    workspace_id: &str,
    team_id: &str,
    pull_request_id: &str,
    owner_user_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<usize> {
    let policy = load_team_policy(db, team_id).await?;
    if policy.kill_switch
        || (!policy.enable_development_started
            && !policy.enable_review_ready
            && !policy.enable_merged_completion)
    {
        return Ok(0);
    }

    let rows = load_pr_eval_rows(db, team_id, Some(pull_request_id)).await?;
    let mut applied_count = 0usize;

    for row in rows {
        let eval = evaluate_single_pr_issue(db, &policy, &row).await?;
        let now = now_ms();
        let snapshot = json!({
            "repository": row.repo_full_name,
            "prNumber": row.pr_number,
            "headSha": row.pr_head_sha,
            "baseRef": row.pr_base_ref,
            "state": row.pr_state,
            "merged": row.pr_merged,
        });

        if eval.outcome != GitHubPolicyOutcome::WouldApply {
            // Record non-duplicate skipped outcomes only when actionable (not disabled).
            if !matches!(
                eval.outcome,
                GitHubPolicyOutcome::SkippedDisabled | GitHubPolicyOutcome::SkippedDuplicate
            ) {
                let mut tx = db.begin_write().await?;
                sqlx::query(
                    r#"
                    INSERT INTO "GitHubEffect"
                        ("id", "workspaceId", "teamId", "issueId", "pullRequestId",
                         "transitionKey", "ruleKind", "ruleVersion", "sourceSnapshotJson",
                         "outcome", "reason", "issueRevisionBefore", "issueRevisionAfter", "appliedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13)
                    ON CONFLICT ("transitionKey", "issueId", "ruleKind", "ruleVersion") DO NOTHING
                    "#,
                )
                .bind(new_id())
                .bind(workspace_id)
                .bind(team_id)
                .bind(&row.issue_id)
                .bind(&row.pr_id)
                .bind(&eval.transition_key)
                .bind(eval.rule_kind.as_str())
                .bind(policy.rule_version)
                .bind(snapshot.to_string())
                .bind(eval.outcome.as_str())
                .bind(&eval.reason)
                .bind(row.issue_revision)
                .bind(now)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
                tx.commit().await?;
            }
            continue;
        }

        let Some(target_wf_id) = eval.target_workflow_status_id.as_deref() else {
            continue;
        };

        let mut tx = db.begin_write().await?;
        let transition = crate::issues::apply_github_status_transition_tx(
            &mut tx,
            &row.issue_id,
            team_id,
            target_wf_id,
            row.issue_revision,
            owner_user_id,
            &eval.reason,
        )
        .await;

        match transition {
            Ok((next_rev, event)) => {
                sqlx::query(
                    r#"
                    INSERT INTO "GitHubEffect"
                        ("id", "workspaceId", "teamId", "issueId", "pullRequestId",
                         "transitionKey", "ruleKind", "ruleVersion", "sourceSnapshotJson",
                         "outcome", "reason", "issueRevisionBefore", "issueRevisionAfter", "appliedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'applied', $10, $11, $12, $13)
                    ON CONFLICT ("transitionKey", "issueId", "ruleKind", "ruleVersion") DO NOTHING
                    "#,
                )
                .bind(new_id())
                .bind(workspace_id)
                .bind(team_id)
                .bind(&row.issue_id)
                .bind(&row.pr_id)
                .bind(&eval.transition_key)
                .bind(eval.rule_kind.as_str())
                .bind(policy.rule_version)
                .bind(snapshot.to_string())
                .bind(&eval.reason)
                .bind(row.issue_revision)
                .bind(next_rev)
                .bind(now)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;

                tx.commit().await?;
                crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;
                applied_count += 1;
            }
            Err(DomainError::Conflict { .. }) => {
                let _ = tx.rollback().await;
                // Record conflict & defer to user.
                let mut log_tx = db.begin_write().await?;
                sqlx::query(
                    r#"
                    INSERT INTO "GitHubEffect"
                        ("id", "workspaceId", "teamId", "issueId", "pullRequestId",
                         "transitionKey", "ruleKind", "ruleVersion", "sourceSnapshotJson",
                         "outcome", "reason", "issueRevisionBefore", "issueRevisionAfter", "appliedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'skipped_conflict', $10, $11, NULL, $12)
                    ON CONFLICT ("transitionKey", "issueId", "ruleKind", "ruleVersion") DO NOTHING
                    "#,
                )
                .bind(new_id())
                .bind(workspace_id)
                .bind(team_id)
                .bind(&row.issue_id)
                .bind(&row.pr_id)
                .bind(&eval.transition_key)
                .bind(eval.rule_kind.as_str())
                .bind(policy.rule_version)
                .bind(snapshot.to_string())
                .bind("Issue revision changed concurrently; deferred to user.")
                .bind(row.issue_revision)
                .bind(now)
                .execute(log_tx.conn())
                .await
                .map_err(storage_err)?;
                log_tx.commit().await?;
            }
            Err(err) => {
                let _ = tx.rollback().await;
                return Err(err);
            }
        }
    }

    Ok(applied_count)
}
