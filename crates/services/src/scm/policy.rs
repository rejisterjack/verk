//! Opt-in workflow automation engine for GitLab, Bitbucket, and Azure DevOps.
//! Every status-changing rule starts disabled. Supports dry-run preview, per-team
//! kill switch, per-issue opt-out, fork/bot exclusion, multi-CR completion rules,
//! manual-reopen guard, optimistic revision checks, idempotent ScmEffect records,
//! IssueActivity explanations, and domain event dispatch.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GitHubCompletionMode, GitHubPolicyOutcome, GitHubPolicyRuleKind,
    ScmProviderKind, TeamActor, ms_to_iso, new_id, now_ms,
};

use super::{require_private_access, storage_err};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmTeamPolicyView {
    pub team_id: String,
    pub provider: String,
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

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateScmTeamPolicyInput {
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
pub struct ScmPolicyPreviewItem {
    pub issue_id: String,
    pub issue_identifier: String,
    pub issue_title: String,
    pub current_status: String,
    pub change_request_number: i64,
    pub repository_full_name: String,
    pub rule_kind: String,
    pub outcome: String,
    pub proposed_status_name: Option<String>,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScmPolicyPreviewResponse {
    pub team_id: String,
    pub provider: String,
    pub kill_switch: bool,
    pub total_evaluated: usize,
    pub would_apply: usize,
    pub items: Vec<ScmPolicyPreviewItem>,
}

#[derive(Debug, Clone)]
struct ScmPolicyRecord {
    team_id: String,
    provider: ScmProviderKind,
    kill_switch: bool,
    rule_version: i64,
    enable_development_started: bool,
    development_started_status_id: Option<String>,
    enable_review_ready: bool,
    review_ready_status_id: Option<String>,
    enable_merged_completion: bool,
    merged_completion_status_id: Option<String>,
    completion_mode: GitHubCompletionMode,
    allowed_target_branches: Vec<String>,
    exclude_bots: bool,
    exclude_forks: bool,
}

impl ScmPolicyRecord {
    fn default_for(team_id: &str, provider: ScmProviderKind) -> Self {
        Self {
            team_id: team_id.to_string(),
            provider,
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

async fn load_policy(
    db: &Database,
    team_id: &str,
    provider: ScmProviderKind,
) -> DomainResult<ScmPolicyRecord> {
    #[derive(sqlx::FromRow)]
    struct PolicyRow {
        kill_switch: i64,
        rule_version: i64,
        enable_development_started: i64,
        development_started_status_id: Option<String>,
        enable_review_ready: i64,
        review_ready_status_id: Option<String>,
        enable_merged_completion: i64,
        merged_completion_status_id: Option<String>,
        completion_mode: String,
        allowed_target_branches_json: String,
        exclude_bots: i64,
        exclude_forks: i64,
    }

    let row: Option<PolicyRow> = sqlx::query_as(
        r#"
        SELECT "killSwitch" AS kill_switch,
               "ruleVersion" AS rule_version,
               "enableDevelopmentStarted" AS enable_development_started,
               "developmentStartedStatusId" AS development_started_status_id,
               "enableReviewReady" AS enable_review_ready,
               "reviewReadyStatusId" AS review_ready_status_id,
               "enableMergedCompletion" AS enable_merged_completion,
               "mergedCompletionStatusId" AS merged_completion_status_id,
               "completionMode" AS completion_mode,
               "allowedTargetBranchesJson" AS allowed_target_branches_json,
               "excludeBots" AS exclude_bots,
               "excludeForks" AS exclude_forks
        FROM "ScmTeamPolicy"
        WHERE "teamId" = $1 AND "provider" = $2
        "#,
    )
    .bind(team_id)
    .bind(provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let Some(r) = row else {
        return Ok(ScmPolicyRecord::default_for(team_id, provider));
    };
    Ok(ScmPolicyRecord {
        team_id: team_id.to_string(),
        provider,
        kill_switch: r.kill_switch != 0,
        rule_version: r.rule_version,
        enable_development_started: r.enable_development_started != 0,
        development_started_status_id: r.development_started_status_id,
        enable_review_ready: r.enable_review_ready != 0,
        review_ready_status_id: r.review_ready_status_id,
        enable_merged_completion: r.enable_merged_completion != 0,
        merged_completion_status_id: r.merged_completion_status_id,
        completion_mode: r
            .completion_mode
            .parse()
            .unwrap_or(GitHubCompletionMode::PrimaryOrSingle),
        allowed_target_branches: serde_json::from_str(&r.allowed_target_branches_json)
            .unwrap_or_default(),
        exclude_bots: r.exclude_bots != 0,
        exclude_forks: r.exclude_forks != 0,
    })
}

async fn validate_status(
    db: &Database,
    team_id: &str,
    status_id: Option<&str>,
) -> DomainResult<Option<String>> {
    let Some(id) = status_id.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let ok: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2)"#,
    )
    .bind(id)
    .bind(team_id)
    .fetch_one(db.reader())
    .await
    .map_err(storage_err)?;
    if !ok {
        return Err(DomainError::validation(
            "Selected workflow status does not belong to this team.",
        ));
    }
    Ok(Some(id.to_string()))
}

pub async fn get_scm_team_policy(
    db: &Database,
    actor: &TeamActor,
    provider: ScmProviderKind,
) -> DomainResult<ScmTeamPolicyView> {
    require_private_access(db, actor).await?;
    let policy = load_policy(db, &actor.team_id, provider).await?;
    let effects: Vec<(String, String, Option<String>, String, String, String, i64)> =
        sqlx::query_as(
            r#"
            SELECT "id", "issueId", "changeRequestId", "ruleKind", "outcome", "reason", "appliedAt"
            FROM "ScmEffect"
            WHERE "teamId" = $1 AND "provider" = $2
            ORDER BY "appliedAt" DESC
            LIMIT 25
            "#,
        )
        .bind(&actor.team_id)
        .bind(provider.as_str())
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?;

    Ok(ScmTeamPolicyView {
        team_id: policy.team_id,
        provider: provider.as_str().to_string(),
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
        recent_effects: effects
            .into_iter()
            .map(|(id, issue_id, cr_id, rule, outcome, reason, applied)| {
                json!({
                    "id": id,
                    "issueId": issue_id,
                    "changeRequestId": cr_id,
                    "ruleKind": rule,
                    "outcome": outcome,
                    "reason": reason,
                    "appliedAt": ms_to_iso(applied),
                })
            })
            .collect(),
    })
}

pub async fn update_scm_team_policy(
    db: &Database,
    actor: &TeamActor,
    provider: ScmProviderKind,
    input: UpdateScmTeamPolicyInput,
) -> DomainResult<ScmTeamPolicyView> {
    require_private_access(db, actor).await?;
    let cur = load_policy(db, &actor.team_id, provider).await?;

    let kill_switch = input.kill_switch.unwrap_or(cur.kill_switch);
    let enable_dev = input
        .enable_development_started
        .unwrap_or(cur.enable_development_started);
    let dev_status = match input.development_started_status_id {
        Some(v) => validate_status(db, &actor.team_id, v.as_deref()).await?,
        None => cur.development_started_status_id,
    };
    let enable_rev = input.enable_review_ready.unwrap_or(cur.enable_review_ready);
    let rev_status = match input.review_ready_status_id {
        Some(v) => validate_status(db, &actor.team_id, v.as_deref()).await?,
        None => cur.review_ready_status_id,
    };
    let enable_merged = input
        .enable_merged_completion
        .unwrap_or(cur.enable_merged_completion);
    let merged_status = match input.merged_completion_status_id {
        Some(v) => validate_status(db, &actor.team_id, v.as_deref()).await?,
        None => cur.merged_completion_status_id,
    };
    let mode = match input.completion_mode {
        Some(raw) => raw.parse::<GitHubCompletionMode>()?,
        None => cur.completion_mode,
    };
    let branches: Vec<String> = input
        .allowed_target_branches
        .unwrap_or(cur.allowed_target_branches)
        .into_iter()
        .map(|b| b.trim().to_string())
        .filter(|b| !b.is_empty() && b.len() <= 128)
        .take(20)
        .collect();
    let exclude_bots = input.exclude_bots.unwrap_or(cur.exclude_bots);
    let exclude_forks = input.exclude_forks.unwrap_or(cur.exclude_forks);

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ScmTeamPolicy"
            ("id", "workspaceId", "teamId", "provider", "killSwitch", "ruleVersion",
             "enableDevelopmentStarted", "developmentStartedStatusId",
             "enableReviewReady", "reviewReadyStatusId",
             "enableMergedCompletion", "mergedCompletionStatusId",
             "completionMode", "allowedTargetBranchesJson",
             "excludeBots", "excludeForks", "updatedById", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, 1, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $17)
        ON CONFLICT ("teamId", "provider") DO UPDATE SET
            "killSwitch" = excluded."killSwitch",
            "ruleVersion" = "ScmTeamPolicy"."ruleVersion" + 1,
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
    .bind(provider.as_str())
    .bind(if kill_switch { 1i64 } else { 0i64 })
    .bind(if enable_dev { 1i64 } else { 0i64 })
    .bind(&dev_status)
    .bind(if enable_rev { 1i64 } else { 0i64 })
    .bind(&rev_status)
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
    get_scm_team_policy(db, actor, provider).await
}

#[derive(sqlx::FromRow)]
struct CrEvalRow {
    issue_id: String,
    issue_number: i64,
    issue_title: String,
    issue_status: String,
    issue_workflow_status_id: Option<String>,
    issue_revision: i64,
    issue_archived_at: Option<i64>,
    issue_opted_out: i64,
    cr_id: String,
    external_repo_id: String,
    repo_full_name: String,
    repo_default_branch: String,
    cr_number: i64,
    cr_state: String,
    cr_draft: i64,
    cr_merged: i64,
    cr_head_sha: String,
    cr_base_ref: String,
    cr_is_fork: i64,
    cr_author_type: String,
    ref_status: String,
    ref_is_primary: i64,
}

async fn load_eval_rows(
    db: &Database,
    team_id: &str,
    provider: ScmProviderKind,
    change_request_id: Option<&str>,
) -> DomainResult<Vec<CrEvalRow>> {
    const SELECT_SQL: &str = r#"
        SELECT i."id" AS issue_id,
               i."number" AS issue_number,
               i."title" AS issue_title,
               i."status" AS issue_status,
               i."workflowStatusId" AS issue_workflow_status_id,
               i."revision" AS issue_revision,
               i."archivedAt" AS issue_archived_at,
               COALESCE(opt."optedOut", 0) AS issue_opted_out,
               cr."id" AS cr_id,
               r."externalRepoId" AS external_repo_id,
               r."fullName" AS repo_full_name,
               r."defaultBranch" AS repo_default_branch,
               cr."number" AS cr_number,
               cr."state" AS cr_state,
               cr."draft" AS cr_draft,
               cr."merged" AS cr_merged,
               cr."headSha" AS cr_head_sha,
               cr."baseRef" AS cr_base_ref,
               cr."isFork" AS cr_is_fork,
               cr."authorType" AS cr_author_type,
               ref."status" AS ref_status,
               ref."isPrimary" AS ref_is_primary
        FROM "ScmIssueReference" ref
        JOIN "Issue" i ON i."id" = ref."issueId"
        JOIN "ScmChangeRequest" cr ON cr."id" = ref."changeRequestId"
        JOIN "ScmRepository" r ON r."id" = ref."repositoryId"
        LEFT JOIN "GitHubIssueOptOut" opt ON opt."issueId" = i."id"
    "#;
    if let Some(cr_id) = change_request_id {
        let sql = format!(
            r#"{SELECT_SQL}
            WHERE ref."teamId" = $1 AND ref."provider" = $2 AND cr."id" = $3
              AND ref."status" IN ('confirmed', 'suggested')
              AND cr."hiddenByRevocation" = 0 AND r."enabled" = 1"#
        );
        sqlx::query_as(&sql)
            .bind(team_id)
            .bind(provider.as_str())
            .bind(cr_id)
            .fetch_all(db.reader())
            .await
            .map_err(storage_err)
    } else {
        let sql = format!(
            r#"{SELECT_SQL}
            WHERE ref."teamId" = $1 AND ref."provider" = $2
              AND ref."status" IN ('confirmed', 'suggested')
              AND cr."hiddenByRevocation" = 0 AND r."enabled" = 1
            ORDER BY cr."providerUpdatedAt" DESC
            LIMIT 100"#
        );
        sqlx::query_as(&sql)
            .bind(team_id)
            .bind(provider.as_str())
            .fetch_all(db.reader())
            .await
            .map_err(storage_err)
    }
}

struct ScmEvalResult {
    rule_kind: GitHubPolicyRuleKind,
    transition_key: String,
    outcome: GitHubPolicyOutcome,
    target_wf_id: Option<String>,
    target_wf_name: Option<String>,
    reason: String,
}

async fn resolve_target(
    db: &Database,
    team_id: &str,
    configured: Option<&str>,
    fallback_type: &str,
) -> DomainResult<Option<(String, String)>> {
    if let Some(id) = configured {
        return sqlx::query_as(
            r#"SELECT "id", "name" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
        )
        .bind(id)
        .bind(team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err);
    }
    sqlx::query_as(
        r#"SELECT "id", "name" FROM "WorkflowStatus"
           WHERE "teamId" = $1 AND "type" = $2 ORDER BY "position" ASC LIMIT 1"#,
    )
    .bind(team_id)
    .bind(fallback_type)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)
}

async fn evaluate_row(
    db: &Database,
    policy: &ScmPolicyRecord,
    row: &CrEvalRow,
) -> DomainResult<ScmEvalResult> {
    let prefix = policy.provider.number_prefix();
    let cr_label = policy.provider.change_request_label();
    let (rule_kind, enabled, configured, fallback) =
        if row.cr_merged != 0 && row.cr_state == "merged" {
            (
                GitHubPolicyRuleKind::MergedCompletion,
                policy.enable_merged_completion,
                policy.merged_completion_status_id.as_deref(),
                "completed",
            )
        } else if row.cr_state == "open" && row.cr_draft == 0 {
            (
                GitHubPolicyRuleKind::ReviewReady,
                policy.enable_review_ready,
                policy.review_ready_status_id.as_deref(),
                "started",
            )
        } else if row.cr_state == "open" && row.cr_draft != 0 {
            (
                GitHubPolicyRuleKind::DevelopmentStarted,
                policy.enable_development_started,
                policy.development_started_status_id.as_deref(),
                "started",
            )
        } else {
            return Ok(ScmEvalResult {
                rule_kind: GitHubPolicyRuleKind::MergedCompletion,
                transition_key: format!(
                    "{}:{}:{}:closed:{}",
                    policy.provider.as_str(),
                    row.external_repo_id,
                    row.cr_number,
                    row.cr_head_sha
                ),
                outcome: GitHubPolicyOutcome::SkippedNotEligible,
                target_wf_id: None,
                target_wf_name: None,
                reason: format!("{cr_label} closed without merge; issue unchanged."),
            });
        };

    let transition_key = format!(
        "{}:{}:{}:{}:{}",
        policy.provider.as_str(),
        row.external_repo_id,
        row.cr_number,
        rule_kind.as_str(),
        row.cr_head_sha
    );

    let skip = |outcome: GitHubPolicyOutcome, reason: String| {
        Ok(ScmEvalResult {
            rule_kind,
            transition_key: transition_key.clone(),
            outcome,
            target_wf_id: None,
            target_wf_name: None,
            reason,
        })
    };

    if policy.kill_switch {
        return skip(
            GitHubPolicyOutcome::SkippedKillSwitch,
            "Team automation kill switch is enabled.".into(),
        );
    }
    if !enabled {
        return skip(
            GitHubPolicyOutcome::SkippedDisabled,
            format!("Rule '{}' is disabled.", rule_kind.as_str()),
        );
    }
    if row.issue_opted_out != 0 {
        return skip(
            GitHubPolicyOutcome::SkippedOptOut,
            "Issue opted out of SCM status automation.".into(),
        );
    }
    if row.issue_archived_at.is_some() || row.issue_status == "CANCELLED" {
        return skip(
            GitHubPolicyOutcome::SkippedNotEligible,
            "Archived or canceled issues are never transitioned automatically.".into(),
        );
    }
    if row.ref_status != "confirmed" {
        return skip(
            GitHubPolicyOutcome::SkippedUntrusted,
            "Unconfirmed suggestion cannot trigger transitions.".into(),
        );
    }
    if policy.exclude_forks && row.cr_is_fork != 0 {
        return skip(
            GitHubPolicyOutcome::SkippedUntrusted,
            "Fork change requests are excluded from automatic transitions.".into(),
        );
    }
    if policy.exclude_bots && row.cr_author_type.eq_ignore_ascii_case("Bot") {
        return skip(
            GitHubPolicyOutcome::SkippedUntrusted,
            "Bot-authored change requests are excluded.".into(),
        );
    }
    if row.issue_status == "DONE" && rule_kind != GitHubPolicyRuleKind::MergedCompletion {
        return skip(
            GitHubPolicyOutcome::SkippedAlreadyDone,
            "Completed issues are never automatically reopened.".into(),
        );
    }
    if rule_kind == GitHubPolicyRuleKind::DevelopmentStarted
        && !matches!(row.issue_status.as_str(), "BACKLOG" | "TODO")
    {
        return skip(
            GitHubPolicyOutcome::SkippedNotEligible,
            "Issue is already started or beyond Backlog/Todo.".into(),
        );
    }
    if rule_kind == GitHubPolicyRuleKind::MergedCompletion {
        if row.issue_status == "DONE" {
            return skip(
                GitHubPolicyOutcome::SkippedAlreadyDone,
                "Issue is already Done.".into(),
            );
        }
        let branch_ok = if policy.allowed_target_branches.is_empty() {
            row.cr_base_ref == row.repo_default_branch
        } else {
            policy
                .allowed_target_branches
                .iter()
                .any(|b| b == &row.cr_base_ref)
        };
        if !branch_ok {
            return skip(
                GitHubPolicyOutcome::SkippedNotEligible,
                format!("Target branch '{}' is not allowed.", row.cr_base_ref),
            );
        }
        let refs: Vec<(String, i64, i64, i64)> = sqlx::query_as(
            r#"
            SELECT ref."changeRequestId", ref."isPrimary", ref."isRequired", cr."merged"
            FROM "ScmIssueReference" ref
            JOIN "ScmChangeRequest" cr ON cr."id" = ref."changeRequestId"
            WHERE ref."issueId" = $1 AND ref."provider" = $2
              AND ref."status" = 'confirmed' AND cr."hiddenByRevocation" = 0
            "#,
        )
        .bind(&row.issue_id)
        .bind(policy.provider.as_str())
        .fetch_all(db.reader())
        .await
        .map_err(storage_err)?;

        match policy.completion_mode {
            GitHubCompletionMode::PrimaryOrSingle => {
                if refs.len() > 1 && row.ref_is_primary == 0 {
                    return skip(
                        GitHubPolicyOutcome::SkippedAmbiguous,
                        "Multiple linked change requests without a selected Primary; deferring."
                            .into(),
                    );
                }
            }
            GitHubCompletionMode::AllRequired => {
                let req: Vec<_> = refs.iter().filter(|r| r.2 != 0).collect();
                let set = if req.is_empty() {
                    refs.iter().collect::<Vec<_>>()
                } else {
                    req
                };
                if set.iter().any(|r| r.3 == 0) {
                    return skip(
                        GitHubPolicyOutcome::SkippedNotEligible,
                        "Not all required change requests are merged yet.".into(),
                    );
                }
            }
        }

        let previously_applied: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(
                SELECT 1 FROM "ScmEffect"
                WHERE "issueId" = $1 AND "transitionKey" = $2
                  AND "ruleKind" = 'merged_completion' AND "outcome" = 'applied'
            )"#,
        )
        .bind(&row.issue_id)
        .bind(&transition_key)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;
        if previously_applied {
            return skip(
                GitHubPolicyOutcome::SkippedManualOverride,
                "Already completed by this merge; skipping because issue was reopened manually."
                    .into(),
            );
        }
    }

    let dup: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(
            SELECT 1 FROM "ScmEffect"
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
        return skip(
            GitHubPolicyOutcome::SkippedDuplicate,
            "Transition already evaluated.".into(),
        );
    }

    let Some((wf_id, wf_name)) = resolve_target(db, &policy.team_id, configured, fallback).await?
    else {
        return skip(
            GitHubPolicyOutcome::SkippedInvalidMapping,
            "No valid workflow status configured.".into(),
        );
    };

    if row.issue_workflow_status_id.as_deref() == Some(wf_id.as_str()) {
        return skip(
            GitHubPolicyOutcome::SkippedAlreadyDone,
            "Issue is already in the target workflow status.".into(),
        );
    }

    Ok(ScmEvalResult {
        rule_kind,
        transition_key,
        outcome: GitHubPolicyOutcome::WouldApply,
        target_wf_id: Some(wf_id),
        target_wf_name: Some(wf_name.clone()),
        reason: format!(
            "{} {prefix}{} ({}) qualifies to move issue to '{wf_name}'.",
            policy.provider.display_name(),
            row.cr_number,
            row.repo_full_name
        ),
    })
}

pub async fn preview_scm_team_policy(
    db: &Database,
    actor: &TeamActor,
    provider: ScmProviderKind,
    proposed: Option<UpdateScmTeamPolicyInput>,
) -> DomainResult<ScmPolicyPreviewResponse> {
    require_private_access(db, actor).await?;
    let mut policy = load_policy(db, &actor.team_id, provider).await?;
    if let Some(inp) = proposed {
        if let Some(v) = inp.kill_switch {
            policy.kill_switch = v;
        }
        if let Some(v) = inp.enable_development_started {
            policy.enable_development_started = v;
        }
        if let Some(v) = inp.development_started_status_id {
            policy.development_started_status_id =
                validate_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(v) = inp.enable_review_ready {
            policy.enable_review_ready = v;
        }
        if let Some(v) = inp.review_ready_status_id {
            policy.review_ready_status_id =
                validate_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(v) = inp.enable_merged_completion {
            policy.enable_merged_completion = v;
        }
        if let Some(v) = inp.merged_completion_status_id {
            policy.merged_completion_status_id =
                validate_status(db, &actor.team_id, v.as_deref()).await?;
        }
        if let Some(raw) = inp.completion_mode {
            policy.completion_mode = raw.parse()?;
        }
        if let Some(v) = inp.allowed_target_branches {
            policy.allowed_target_branches = v;
        }
        if let Some(v) = inp.exclude_bots {
            policy.exclude_bots = v;
        }
        if let Some(v) = inp.exclude_forks {
            policy.exclude_forks = v;
        }
    }

    let team_key: String = sqlx::query_scalar(r#"SELECT "key" FROM "Team" WHERE "id" = $1"#)
        .bind(&actor.team_id)
        .fetch_one(db.reader())
        .await
        .map_err(storage_err)?;
    let rows = load_eval_rows(db, &actor.team_id, provider, None).await?;
    let mut items = Vec::new();
    let mut would_apply = 0usize;
    for row in &rows {
        let eval = evaluate_row(db, &policy, row).await?;
        if eval.outcome == GitHubPolicyOutcome::WouldApply {
            would_apply += 1;
        }
        items.push(ScmPolicyPreviewItem {
            issue_id: row.issue_id.clone(),
            issue_identifier: format!("{team_key}-{}", row.issue_number),
            issue_title: row.issue_title.clone(),
            current_status: row.issue_status.clone(),
            change_request_number: row.cr_number,
            repository_full_name: row.repo_full_name.clone(),
            rule_kind: eval.rule_kind.as_str().to_string(),
            outcome: eval.outcome.as_str().to_string(),
            proposed_status_name: eval.target_wf_name,
            reason: eval.reason,
        });
    }

    Ok(ScmPolicyPreviewResponse {
        team_id: actor.team_id.clone(),
        provider: provider.as_str().to_string(),
        kill_switch: policy.kill_switch,
        total_evaluated: items.len(),
        would_apply,
        items,
    })
}

pub(crate) async fn evaluate_and_apply_scm_policies(
    db: &Database,
    workspace_id: &str,
    team_id: &str,
    provider: ScmProviderKind,
    change_request_id: &str,
    owner_user_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<usize> {
    let policy = load_policy(db, team_id, provider).await?;
    if policy.kill_switch
        || (!policy.enable_development_started
            && !policy.enable_review_ready
            && !policy.enable_merged_completion)
    {
        return Ok(0);
    }

    let rows = load_eval_rows(db, team_id, provider, Some(change_request_id)).await?;
    let mut applied = 0usize;

    for row in rows {
        let eval = evaluate_row(db, &policy, &row).await?;
        let now = now_ms();
        let snap = json!({
            "provider": provider.as_str(),
            "repository": row.repo_full_name,
            "number": row.cr_number,
            "headSha": row.cr_head_sha,
            "baseRef": row.cr_base_ref,
            "state": row.cr_state,
            "merged": row.cr_merged != 0,
        });

        if eval.outcome != GitHubPolicyOutcome::WouldApply {
            if !matches!(
                eval.outcome,
                GitHubPolicyOutcome::SkippedDisabled | GitHubPolicyOutcome::SkippedDuplicate
            ) {
                let mut tx = db.begin_write().await?;
                sqlx::query(
                    r#"
                    INSERT INTO "ScmEffect"
                        ("id", "workspaceId", "teamId", "provider", "issueId", "changeRequestId",
                         "transitionKey", "ruleKind", "ruleVersion", "sourceSnapshotJson",
                         "outcome", "reason", "issueRevisionBefore", "issueRevisionAfter", "appliedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, $14)
                    ON CONFLICT ("transitionKey", "issueId", "ruleKind", "ruleVersion") DO NOTHING
                    "#,
                )
                .bind(new_id())
                .bind(workspace_id)
                .bind(team_id)
                .bind(provider.as_str())
                .bind(&row.issue_id)
                .bind(&row.cr_id)
                .bind(&eval.transition_key)
                .bind(eval.rule_kind.as_str())
                .bind(policy.rule_version)
                .bind(snap.to_string())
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

        let Some(wf_id) = eval.target_wf_id.as_deref() else {
            continue;
        };
        let mut tx = db.begin_write().await?;
        match crate::issues::apply_scm_status_transition_tx(
            &mut tx,
            &row.issue_id,
            team_id,
            wf_id,
            row.issue_revision,
            owner_user_id,
            provider.as_str(),
            &eval.reason,
        )
        .await
        {
            Ok((next_rev, event)) => {
                sqlx::query(
                    r#"
                    INSERT INTO "ScmEffect"
                        ("id", "workspaceId", "teamId", "provider", "issueId", "changeRequestId",
                         "transitionKey", "ruleKind", "ruleVersion", "sourceSnapshotJson",
                         "outcome", "reason", "issueRevisionBefore", "issueRevisionAfter", "appliedAt")
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'applied', $11, $12, $13, $14)
                    ON CONFLICT ("transitionKey", "issueId", "ruleKind", "ruleVersion") DO NOTHING
                    "#,
                )
                .bind(new_id())
                .bind(workspace_id)
                .bind(team_id)
                .bind(provider.as_str())
                .bind(&row.issue_id)
                .bind(&row.cr_id)
                .bind(&eval.transition_key)
                .bind(eval.rule_kind.as_str())
                .bind(policy.rule_version)
                .bind(snap.to_string())
                .bind(&eval.reason)
                .bind(row.issue_revision)
                .bind(next_rev)
                .bind(now)
                .execute(tx.conn())
                .await
                .map_err(storage_err)?;
                tx.commit().await?;
                crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;
                applied += 1;
            }
            Err(DomainError::Conflict { .. }) => {
                let _ = tx.rollback().await;
            }
            Err(err) => {
                let _ = tx.rollback().await;
                return Err(err);
            }
        }
    }

    Ok(applied)
}
