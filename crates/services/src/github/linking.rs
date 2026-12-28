//! Issue <-> GitHub Pull Request linking, trust boundaries (fork & body mentions
//! require confirmation), manual linking, ignore/unlink persistence across resync,
//! primary/required PR controls, branch suggestions, and scoped issue Development reads.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GitHubLinkProvenance, GitHubLinkStatus, TeamActor,
    github_pr_object_key, ms_to_iso, new_id, now_ms, parse_github_pr_url, suggest_branch_name,
};

use super::{require_github_private_access, storage_err};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PullRequestDevelopmentCard {
    pub provider: String,
    pub reference_id: String,
    pub pull_request_id: String,
    pub repository_id: String,
    pub repository_full_name: String,
    pub private_repo: bool,
    pub number: i64,
    pub title: String,
    pub html_url: String,
    pub state: String,
    pub draft: bool,
    pub head_ref: String,
    pub head_sha: String,
    pub base_ref: String,
    pub is_fork: bool,
    pub author_login: String,
    pub author_type: String,
    pub merged: bool,
    pub merged_at: Option<String>,
    pub provider_updated_at: String,
    pub review_summary_state: String,
    pub review_approved_count: i64,
    pub review_changes_requested_count: i64,
    pub review_stale: bool,
    pub check_summary_state: String,
    pub check_total_count: i64,
    pub check_passing_count: i64,
    pub check_failing_count: i64,
    pub check_pending_count: i64,
    pub checks_stale: bool,
    pub checks: Value,
    pub reviews: Value,
    pub provenance: String,
    pub status: String,
    pub is_primary: bool,
    pub is_required: bool,
    pub last_synced_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDevelopmentView {
    pub issue_id: String,
    pub issue_identifier: String,
    pub suggested_branch: String,
    pub automation_opted_out: bool,
    pub connected: bool,
    pub connection_state: String,
    pub connected_providers: Vec<String>,
    pub mapped_repositories: Vec<Value>,
    pub linked_pull_requests: Vec<PullRequestDevelopmentCard>,
    pub suggested_pull_requests: Vec<PullRequestDevelopmentCard>,
    pub delivery_signals: Vec<Value>,
    pub last_sync_at: Option<String>,
    pub stale: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPrManualInput {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub pull_request_id: Option<String>,
    #[serde(default)]
    pub is_primary: Option<bool>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateReferenceFlagsInput {
    #[serde(default)]
    pub is_primary: Option<bool>,
    #[serde(default)]
    pub is_required: Option<bool>,
}

#[derive(Debug, Clone)]
pub(crate) struct PrLinkCandidate {
    pub workspace_id: String,
    pub team_id: String,
    pub project_id: Option<String>,
    pub repository_id: String,
    pub github_repo_id: i64,
    pub pull_request_id: String,
    pub pr_number: i64,
    pub title: String,
    pub head_ref: String,
    pub body: String,
    pub is_fork: bool,
}

/// Reconciles issue references for a synced PR inside the caller's write transaction.
/// - Matches canonical keys (`KEY-123`) using the existing key parser strictly within
///   the mapped workspace, team, and optional project.
/// - Rejects archived, deleted, inaccessible, cross-team, or out-of-project issues.
/// - Same-repo non-fork branch/title matches become `confirmed`; body mentions and
///   fork PRs become `suggested` requiring explicit confirmation.
/// - Never resurrects `ignored` or `unlinked` references so user decisions survive resync.
pub(crate) async fn reconcile_pr_issue_references_tx(
    tx: &mut verk_db::WriteTx,
    pr: &PrLinkCandidate,
) -> DomainResult<Vec<String>> {
    let team_key: Option<String> =
        sqlx::query_scalar(r#"SELECT upper("key") FROM "Team" WHERE "id" = $1"#)
            .bind(&pr.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage_err)?;
    let Some(team_key) = team_key else {
        return Ok(Vec::new());
    };

    // Collect key aliases for the mapped team too.
    let aliases: Vec<String> =
        sqlx::query_scalar(r#"SELECT upper("key") FROM "TeamKeyAlias" WHERE "teamId" = $1"#)
            .bind(&pr.team_id)
            .fetch_all(tx.conn())
            .await
            .map_err(storage_err)?;

    let matches_team = |k: &str| k == team_key || aliases.iter().any(|a| a == k);

    let branch_keys = crate::webhooks_inbound::extract_issue_keys(&pr.head_ref);
    let title_keys = crate::webhooks_inbound::extract_issue_keys(&pr.title);
    let body_keys = crate::webhooks_inbound::extract_issue_keys(&pr.body);

    // Map issue_number -> strongest provenance
    let mut matched_numbers: Vec<(i64, GitHubLinkProvenance, GitHubLinkStatus)> = Vec::new();
    let mut push_match = |num: i64, prov: GitHubLinkProvenance, status: GitHubLinkStatus| {
        if !matched_numbers
            .iter()
            .any(|(existing, _, _)| *existing == num)
        {
            matched_numbers.push((num, prov, status));
        }
    };

    for (k, num) in branch_keys {
        if matches_team(&k) {
            if pr.is_fork {
                push_match(
                    num,
                    GitHubLinkProvenance::SuggestedFork,
                    GitHubLinkStatus::Suggested,
                );
            } else {
                push_match(
                    num,
                    GitHubLinkProvenance::AutoBranch,
                    GitHubLinkStatus::Confirmed,
                );
            }
        }
    }
    for (k, num) in title_keys {
        if matches_team(&k) {
            if pr.is_fork {
                push_match(
                    num,
                    GitHubLinkProvenance::SuggestedFork,
                    GitHubLinkStatus::Suggested,
                );
            } else {
                push_match(
                    num,
                    GitHubLinkProvenance::AutoTitle,
                    GitHubLinkStatus::Confirmed,
                );
            }
        }
    }
    for (k, num) in body_keys {
        if matches_team(&k) {
            // Free-form body text & fork mentions are ALWAYS suggestions requiring confirmation.
            let prov = if pr.is_fork {
                GitHubLinkProvenance::SuggestedFork
            } else {
                GitHubLinkProvenance::SuggestedBody
            };
            push_match(num, prov, GitHubLinkStatus::Suggested);
        }
    }

    let now = now_ms();
    let object_key = github_pr_object_key(pr.github_repo_id, pr.pr_number);
    let mut confirmed_issue_ids = Vec::new();

    for (number, provenance, status) in matched_numbers {
        // Resolve strictly within mapped team & optional project, rejecting archived/deleted issues.
        let issue_row: Option<(String, Option<String>)> = sqlx::query_as(
            r#"
            SELECT i."id", i."projectId"
            FROM "Issue" i
            WHERE i."teamId" = $1
              AND i."number" = $2
              AND i."archivedAt" IS NULL
              AND NOT EXISTS (
                  SELECT 1 FROM "IssueDeletion" d
                  WHERE d."issueId" = i."id" AND d."purgedAt" IS NULL
              )
            LIMIT 1
            "#,
        )
        .bind(&pr.team_id)
        .bind(number)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        let Some((issue_id, issue_project_id)) = issue_row else {
            continue;
        };

        // Enforce optional project scope on the repository mapping.
        if let Some(required_project) = pr.project_id.as_deref()
            && issue_project_id.as_deref() != Some(required_project)
        {
            continue;
        }

        let existing: Option<(String, String)> = sqlx::query_as(
            r#"SELECT "id", "status" FROM "GitHubIssueReference"
               WHERE "issueId" = $1 AND "providerObjectKey" = $2"#,
        )
        .bind(&issue_id)
        .bind(&object_key)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        if let Some((_ref_id, existing_status)) = existing {
            // Respect user decisions: never resurrects ignored or unlinked references.
            if existing_status == "confirmed" {
                confirmed_issue_ids.push(issue_id);
            }
            continue;
        }

        let ref_id = new_id();
        let confirmed_at = if status == GitHubLinkStatus::Confirmed {
            Some(now)
        } else {
            None
        };
        sqlx::query(
            r#"
            INSERT INTO "GitHubIssueReference"
                ("id", "workspaceId", "teamId", "issueId", "repositoryId", "pullRequestId",
                 "providerObjectKey", "provenance", "status", "isPrimary", "isRequired",
                 "firstSeenAt", "confirmedAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 0, 0, $10, $11, $10, $10)
            ON CONFLICT ("issueId", "providerObjectKey") DO NOTHING
            "#,
        )
        .bind(&ref_id)
        .bind(&pr.workspace_id)
        .bind(&pr.team_id)
        .bind(&issue_id)
        .bind(&pr.repository_id)
        .bind(&pr.pull_request_id)
        .bind(&object_key)
        .bind(provenance.as_str())
        .bind(status.as_str())
        .bind(now)
        .bind(confirmed_at)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

        if status == GitHubLinkStatus::Confirmed {
            confirmed_issue_ids.push(issue_id);
        }
    }

    Ok(confirmed_issue_ids)
}

/// Reads the Development section for a specific issue, enforcing issue visibility,
/// team membership, project scope, and workspace owner private-metadata access.
pub async fn get_issue_development(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
) -> DomainResult<IssueDevelopmentView> {
    // Verify issue exists & caller can view it under normal Verk visibility rules.
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    // Enforce v1 private GitHub metadata policy (owner session only; no guests/agents/API keys).
    require_github_private_access(db, actor).await?;

    let suggested_branch = suggest_branch_name(&issue.identifier, &issue.title);

    let opted_out: bool = sqlx::query_scalar::<_, i64>(
        r#"SELECT "optedOut" FROM "GitHubIssueOptOut" WHERE "issueId" = $1"#,
    )
    .bind(&issue.id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?
    .unwrap_or(0)
        != 0;

    let conn_state: Option<String> =
        sqlx::query_scalar(r#"SELECT "state" FROM "GitHubConnection" WHERE "workspaceId" = $1"#)
            .bind(&actor.workspace_id)
            .fetch_optional(db.reader())
            .await
            .map_err(storage_err)?;
    let connection_state = conn_state.unwrap_or_else(|| "disconnected".to_string());

    let repo_rows: Vec<(String, String, i64, String, Option<String>)> = sqlx::query_as(
        r#"SELECT "id", "fullName", "privateRepo", "defaultBranch", "projectId"
           FROM "GitHubRepository"
           WHERE "workspaceId" = $1 AND "teamId" = $2 AND "enabled" = 1
           ORDER BY lower("fullName") ASC"#,
    )
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mapped_repositories: Vec<Value> = repo_rows
        .into_iter()
        .filter(|(_, _, _, _, proj)| {
            proj.is_none() || proj.as_deref() == issue.project_id.as_deref()
        })
        .map(|(id, full_name, priv_repo, branch, proj)| {
            json!({
                "id": id,
                "provider": "github",
                "fullName": full_name,
                "private": priv_repo != 0,
                "defaultBranch": branch,
                "projectId": proj,
            })
        })
        .collect();
    let mut mapped_repositories = mapped_repositories;

    #[derive(sqlx::FromRow)]
    struct IssueDevPrRow {
        reference_id: String,
        pull_request_id: String,
        repository_id: String,
        repository_full_name: String,
        private_repo: i64,
        number: i64,
        title: String,
        html_url: String,
        state: String,
        draft: i64,
        head_ref: String,
        head_sha: String,
        base_ref: String,
        is_fork: i64,
        author_login: String,
        author_type: String,
        merged: i64,
        merged_at: Option<i64>,
        provider_updated_at: i64,
        review_summary_state: String,
        review_approved_count: i64,
        review_changes_requested_count: i64,
        review_head_sha: Option<String>,
        check_summary_state: String,
        check_total_count: i64,
        check_passing_count: i64,
        check_failing_count: i64,
        check_pending_count: i64,
        check_head_sha: Option<String>,
        checks_summary_json: String,
        reviews_summary_json: String,
        provenance: String,
        status: String,
        is_primary: i64,
        is_required: i64,
        last_synced_at: i64,
    }

    let rows: Vec<IssueDevPrRow> = sqlx::query_as(
        r#"
        SELECT ref."id" AS reference_id,
               pr."id" AS pull_request_id,
               r."id" AS repository_id,
               r."fullName" AS repository_full_name,
               r."privateRepo" AS private_repo,
               pr."number" AS number,
               pr."title" AS title,
               pr."htmlUrl" AS html_url,
               pr."state" AS state,
               pr."draft" AS draft,
               pr."headRef" AS head_ref,
               pr."headSha" AS head_sha,
               pr."baseRef" AS base_ref,
               pr."isFork" AS is_fork,
               pr."authorLogin" AS author_login,
               pr."authorType" AS author_type,
               pr."merged" AS merged,
               pr."mergedAt" AS merged_at,
               pr."providerUpdatedAt" AS provider_updated_at,
               pr."reviewSummaryState" AS review_summary_state,
               pr."reviewApprovedCount" AS review_approved_count,
               pr."reviewChangesRequestedCount" AS review_changes_requested_count,
               pr."reviewHeadSha" AS review_head_sha,
               pr."checkSummaryState" AS check_summary_state,
               pr."checkTotalCount" AS check_total_count,
               pr."checkPassingCount" AS check_passing_count,
               pr."checkFailingCount" AS check_failing_count,
               pr."checkPendingCount" AS check_pending_count,
               pr."checkHeadSha" AS check_head_sha,
               pr."checksSummaryJson" AS checks_summary_json,
               pr."reviewsSummaryJson" AS reviews_summary_json,
               ref."provenance" AS provenance,
               ref."status" AS status,
               ref."isPrimary" AS is_primary,
               ref."isRequired" AS is_required,
               pr."lastSyncedAt" AS last_synced_at
        FROM "GitHubIssueReference" ref
        JOIN "GitHubPullRequest" pr ON pr."id" = ref."pullRequestId"
        JOIN "GitHubRepository" r ON r."id" = ref."repositoryId"
        WHERE ref."issueId" = $1
          AND ref."teamId" = $2
          AND ref."status" IN ('confirmed', 'suggested')
          AND pr."hiddenByRevocation" = 0
          AND (r."projectId" IS NULL OR r."projectId" = $3)
        ORDER BY ref."isPrimary" DESC, pr."providerUpdatedAt" DESC
        "#,
    )
    .bind(&issue.id)
    .bind(&actor.team_id)
    .bind(&issue.project_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mut linked = Vec::new();
    let mut suggested = Vec::new();
    let mut linked_pr_ids = Vec::new();

    for row in rows {
        let head_sha = row.head_sha;
        let review_stale = row
            .review_head_sha
            .as_deref()
            .is_some_and(|sha| !sha.is_empty() && sha != head_sha);
        let checks_stale = row
            .check_head_sha
            .as_deref()
            .is_some_and(|sha| !sha.is_empty() && sha != head_sha);
        let card = PullRequestDevelopmentCard {
            provider: "github".to_string(),
            reference_id: row.reference_id,
            pull_request_id: row.pull_request_id.clone(),
            repository_id: row.repository_id,
            repository_full_name: row.repository_full_name,
            private_repo: row.private_repo != 0,
            number: row.number,
            title: row.title,
            html_url: row.html_url,
            state: row.state,
            draft: row.draft != 0,
            head_ref: row.head_ref,
            head_sha,
            base_ref: row.base_ref,
            is_fork: row.is_fork != 0,
            author_login: row.author_login,
            author_type: row.author_type,
            merged: row.merged != 0,
            merged_at: row.merged_at.map(ms_to_iso),
            provider_updated_at: ms_to_iso(row.provider_updated_at),
            review_summary_state: if review_stale {
                "pending".to_string()
            } else {
                row.review_summary_state
            },
            review_approved_count: if review_stale {
                0
            } else {
                row.review_approved_count
            },
            review_changes_requested_count: if review_stale {
                0
            } else {
                row.review_changes_requested_count
            },
            review_stale,
            check_summary_state: if checks_stale {
                "pending".to_string()
            } else {
                row.check_summary_state
            },
            check_total_count: row.check_total_count,
            check_passing_count: if checks_stale {
                0
            } else {
                row.check_passing_count
            },
            check_failing_count: if checks_stale {
                0
            } else {
                row.check_failing_count
            },
            check_pending_count: row.check_pending_count,
            checks_stale,
            checks: serde_json::from_str(&row.checks_summary_json).unwrap_or_else(|_| json!([])),
            reviews: serde_json::from_str(&row.reviews_summary_json).unwrap_or_else(|_| json!([])),
            provenance: row.provenance,
            status: row.status.clone(),
            is_primary: row.is_primary != 0,
            is_required: row.is_required != 0,
            last_synced_at: ms_to_iso(row.last_synced_at),
        };
        if row.status == "confirmed" {
            linked_pr_ids.push(row.pull_request_id);
            linked.push(card);
        } else {
            suggested.push(card);
        }
    }

    // Load delivery signals (deployments / releases / workflow runs) linked to the issue's PRs.
    let mut delivery_signals = Vec::new();
    if !linked_pr_ids.is_empty() {
        let sig_rows: Vec<(String, String, String, Option<String>, Option<String>, String, String, i64)> =
            sqlx::query_as(
                r#"
                SELECT "id", "kind", "name", "sha", "environment", "state", "htmlUrl", "providerUpdatedAt"
                FROM "GitHubDeliverySignal"
                WHERE "teamId" = $1 AND "linkedPrId" = ANY($2)
                ORDER BY "providerUpdatedAt" DESC
                LIMIT 20
                "#,
            )
            .bind(&actor.team_id)
            .bind(&linked_pr_ids)
            .fetch_all(db.reader())
            .await
            .map_err(storage_err)?;
        for (id, kind, name, sha, env, state, html_url, updated) in sig_rows {
            delivery_signals.push(json!({
                "id": id,
                "kind": kind,
                "name": name,
                "sha": sha,
                "environment": env,
                "state": state,
                "htmlUrl": html_url,
                "providerUpdatedAt": ms_to_iso(updated),
            }));
        }
    }

    // Merge synced change requests from GitLab, Bitbucket, and Azure DevOps into the unified Development panel.
    let (scm_linked, scm_suggested, scm_repos) =
        crate::scm::load_issue_scm_cards(db, actor, &issue.id, issue.project_id.as_deref()).await?;
    linked.extend(scm_linked);
    suggested.extend(scm_suggested);
    mapped_repositories.extend(scm_repos);

    let mut connected_providers = Vec::new();
    if connection_state == "connected" {
        connected_providers.push("github".to_string());
    }
    let scm_connected: Vec<String> = sqlx::query_scalar(
        r#"SELECT "provider" FROM "ScmConnection" WHERE "workspaceId" = $1 AND "state" = 'connected' ORDER BY "provider" ASC"#,
    )
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .unwrap_or_default();
    connected_providers.extend(scm_connected);

    let gh_last_sync: Option<i64> = sqlx::query_scalar(
        r#"
        SELECT max(s."lastSuccessAt")
        FROM "GitHubSyncState" s
        JOIN "GitHubRepository" r ON r."id" = s."repositoryId"
        WHERE r."teamId" = $1 AND r."enabled" = 1
        "#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .ok()
    .flatten();
    let scm_last_sync: Option<i64> = sqlx::query_scalar(
        r#"
        SELECT max(s."lastSuccessAt")
        FROM "ScmSyncState" s
        JOIN "ScmRepository" r ON r."id" = s."repositoryId"
        WHERE r."teamId" = $1 AND r."enabled" = 1
        "#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .ok()
    .flatten();
    let last_sync = match (gh_last_sync, scm_last_sync) {
        (Some(a), Some(b)) => Some(a.max(b)),
        (a, b) => a.or(b),
    };

    let now = now_ms();
    let any_connected = !connected_providers.is_empty();
    let stale = any_connected && last_sync.is_some_and(|ts| now - ts > 30 * 60 * 1000);

    Ok(IssueDevelopmentView {
        issue_id: issue.id,
        issue_identifier: issue.identifier,
        suggested_branch,
        automation_opted_out: opted_out,
        connected: any_connected,
        connection_state,
        connected_providers,
        mapped_repositories,
        linked_pull_requests: linked,
        suggested_pull_requests: suggested,
        delivery_signals,
        last_sync_at: last_sync.map(ms_to_iso),
        stale,
    })
}

/// Manually links a synced pull request to an issue by URL (`https://github.com/owner/repo/pull/N`)
/// or `pullRequestId`. Validates that the repository is mapped to the issue's team/project.
pub async fn link_pr_manual(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    input: LinkPrManualInput,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;

    let pr_row: Option<(String, String, i64, i64, Option<String>)> = if let Some(pr_id) = input
        .pull_request_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        sqlx::query_as(
            r#"
                SELECT pr."id", r."id", r."githubRepoId", pr."number", r."projectId"
                FROM "GitHubPullRequest" pr
                JOIN "GitHubRepository" r ON r."id" = pr."repositoryId"
                WHERE pr."id" = $1 AND r."workspaceId" = $2 AND r."teamId" = $3
                  AND r."enabled" = 1 AND pr."hiddenByRevocation" = 0
                "#,
        )
        .bind(pr_id.trim())
        .bind(&actor.workspace_id)
        .bind(&actor.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    } else if let Some(url) = input.url.as_deref().filter(|s| !s.trim().is_empty()) {
        let (full_name, number) = parse_github_pr_url(url)?;
        sqlx::query_as(
            r#"
                SELECT pr."id", r."id", r."githubRepoId", pr."number", r."projectId"
                FROM "GitHubPullRequest" pr
                JOIN "GitHubRepository" r ON r."id" = pr."repositoryId"
                WHERE lower(r."fullName") = lower($1) AND pr."number" = $2
                  AND r."workspaceId" = $3 AND r."teamId" = $4
                  AND r."enabled" = 1 AND pr."hiddenByRevocation" = 0
                "#,
        )
        .bind(&full_name)
        .bind(number)
        .bind(&actor.workspace_id)
        .bind(&actor.team_id)
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    } else {
        return Err(DomainError::validation(
            "Provide a GitHub pull request URL or pullRequestId.",
        ));
    };

    let (pr_id, repo_id, gh_repo_id, pr_number, repo_project_id) = pr_row.ok_or_else(|| {
        DomainError::not_found(
            "Pull request not found in a repository mapped to this team. Run Sync now or check repository mapping.",
        )
    })?;

    if let Some(required_proj) = repo_project_id.as_deref()
        && issue.project_id.as_deref() != Some(required_proj)
    {
        return Err(DomainError::forbidden(
            "This repository is scoped to a different project than the issue.",
        ));
    }

    let now = now_ms();
    let object_key = github_pr_object_key(gh_repo_id, pr_number);
    let is_primary = if input.is_primary.unwrap_or(false) {
        1
    } else {
        0
    };

    let mut tx = db.begin_write().await?;
    if is_primary == 1 {
        sqlx::query(
            r#"UPDATE "GitHubIssueReference" SET "isPrimary" = 0, "updatedAt" = $1 WHERE "issueId" = $2"#,
        )
        .bind(now)
        .bind(&issue.id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }

    sqlx::query(
        r#"
        INSERT INTO "GitHubIssueReference"
            ("id", "workspaceId", "teamId", "issueId", "repositoryId", "pullRequestId",
             "providerObjectKey", "provenance", "status", "isPrimary", "isRequired",
             "firstSeenAt", "confirmedAt", "confirmedById", "ignoredAt", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'manual', 'confirmed', $8, 0, $9, $9, $10, NULL, $9, $9)
        ON CONFLICT ("issueId", "providerObjectKey") DO UPDATE SET
            "provenance" = 'manual',
            "status" = 'confirmed',
            "isPrimary" = CASE WHEN excluded."isPrimary" = 1 THEN 1 ELSE "GitHubIssueReference"."isPrimary" END,
            "confirmedAt" = excluded."confirmedAt",
            "confirmedById" = excluded."confirmedById",
            "ignoredAt" = NULL,
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(new_id())
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(&issue.id)
    .bind(&repo_id)
    .bind(&pr_id)
    .bind(&object_key)
    .bind(is_primary)
    .bind(now)
    .bind(&actor.principal.user_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn confirm_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "GitHubIssueReference"
        SET "status" = 'confirmed', "confirmedAt" = $1, "confirmedById" = $2, "ignoredAt" = NULL, "updatedAt" = $1
        WHERE "id" = $3 AND "issueId" = $4 AND "teamId" = $5
        "#,
    )
    .bind(now)
    .bind(&actor.principal.user_id)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Pull request reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn ignore_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "GitHubIssueReference"
        SET "status" = 'ignored', "isPrimary" = 0, "isRequired" = 0, "ignoredAt" = $1, "updatedAt" = $1
        WHERE "id" = $2 AND "issueId" = $3 AND "teamId" = $4
        "#,
    )
    .bind(now)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Pull request reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

/// Unlinks a PR from an issue by marking the reference `unlinked` (rather than deleting
/// the row) so future resyncs respect the user's decision and never silently re-link it.
pub async fn unlink_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "GitHubIssueReference"
        SET "status" = 'unlinked', "isPrimary" = 0, "isRequired" = 0, "ignoredAt" = $1, "updatedAt" = $1
        WHERE "id" = $2 AND "issueId" = $3 AND "teamId" = $4
        "#,
    )
    .bind(now)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Pull request reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn update_reference_flags(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
    input: UpdateReferenceFlagsInput,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;

    if input.is_primary == Some(true) {
        sqlx::query(
            r#"UPDATE "GitHubIssueReference" SET "isPrimary" = 0, "updatedAt" = $1 WHERE "issueId" = $2"#,
        )
        .bind(now)
        .bind(&issue.id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }

    let res = sqlx::query(
        r#"
        UPDATE "GitHubIssueReference"
        SET "isPrimary" = COALESCE($1, "isPrimary"),
            "isRequired" = COALESCE($2, "isRequired"),
            "updatedAt" = $3
        WHERE "id" = $4 AND "issueId" = $5 AND "teamId" = $6 AND "status" = 'confirmed'
        "#,
    )
    .bind(input.is_primary.map(|b| if b { 1i64 } else { 0i64 }))
    .bind(input.is_required.map(|b| if b { 1i64 } else { 0i64 }))
    .bind(now)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;

    if res.rows_affected() == 0 {
        return Err(DomainError::not_found(
            "Confirmed pull request reference not found",
        ));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn set_issue_opt_out(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    opted_out: bool,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_github_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "GitHubIssueOptOut" ("issueId", "teamId", "optedOut", "updatedById", "updatedAt")
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT ("issueId") DO UPDATE SET
            "optedOut" = excluded."optedOut",
            "updatedById" = excluded."updatedById",
            "updatedAt" = excluded."updatedAt"
        "#,
    )
    .bind(&issue.id)
    .bind(&actor.team_id)
    .bind(if opted_out { 1i64 } else { 0i64 })
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}
