//! Multi-provider SCM issue linking for GitLab MRs, Bitbucket PRs, and Azure DevOps PRs.
//! Enforces workspace/team/project scope, fork & body suggestion trust boundaries,
//! persistent ignore/unlink decisions across resyncs, and unified issue Development projection.

use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GitHubLinkProvenance, GitHubLinkStatus, ScmProviderKind, TeamActor,
    ms_to_iso, new_id, now_ms, parse_scm_change_request_url, scm_cr_object_key,
};

use crate::github::linking::{
    IssueDevelopmentView, PullRequestDevelopmentCard, UpdateReferenceFlagsInput,
    get_issue_development,
};

use super::{require_private_access, storage_err};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkScmChangeRequestInput {
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub change_request_id: Option<String>,
    #[serde(default)]
    pub is_primary: Option<bool>,
}

#[derive(Debug, Clone)]
pub(crate) struct ScmLinkCandidate {
    pub workspace_id: String,
    pub team_id: String,
    pub project_id: Option<String>,
    pub provider: ScmProviderKind,
    pub repository_id: String,
    pub external_repo_id: String,
    pub change_request_id: String,
    pub number: i64,
    pub title: String,
    pub head_ref: String,
    pub body: String,
    pub is_fork: bool,
}

pub(crate) async fn reconcile_scm_issue_references_tx(
    tx: &mut verk_db::WriteTx,
    cr: &ScmLinkCandidate,
) -> DomainResult<Vec<String>> {
    let team_key: Option<String> =
        sqlx::query_scalar(r#"SELECT upper("key") FROM "Team" WHERE "id" = $1"#)
            .bind(&cr.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage_err)?;
    let Some(team_key) = team_key else {
        return Ok(Vec::new());
    };
    let aliases: Vec<String> =
        sqlx::query_scalar(r#"SELECT upper("key") FROM "TeamKeyAlias" WHERE "teamId" = $1"#)
            .bind(&cr.team_id)
            .fetch_all(tx.conn())
            .await
            .map_err(storage_err)?;
    let matches_team = |k: &str| k == team_key || aliases.iter().any(|a| a == k);

    let mut matched: Vec<(i64, GitHubLinkProvenance, GitHubLinkStatus)> = Vec::new();
    let mut push_match = |num: i64, prov: GitHubLinkProvenance, status: GitHubLinkStatus| {
        if !matched.iter().any(|(n, _, _)| *n == num) {
            matched.push((num, prov, status));
        }
    };

    for (k, num) in crate::webhooks_inbound::extract_issue_keys(&cr.head_ref) {
        if matches_team(&k) {
            if cr.is_fork {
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
    for (k, num) in crate::webhooks_inbound::extract_issue_keys(&cr.title) {
        if matches_team(&k) {
            if cr.is_fork {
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
    for (k, num) in crate::webhooks_inbound::extract_issue_keys(&cr.body) {
        if matches_team(&k) {
            let prov = if cr.is_fork {
                GitHubLinkProvenance::SuggestedFork
            } else {
                GitHubLinkProvenance::SuggestedBody
            };
            push_match(num, prov, GitHubLinkStatus::Suggested);
        }
    }

    let now = now_ms();
    let object_key = scm_cr_object_key(cr.provider, &cr.external_repo_id, cr.number);
    let mut confirmed_ids = Vec::new();

    for (number, provenance, status) in matched {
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
        .bind(&cr.team_id)
        .bind(number)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        let Some((issue_id, issue_project_id)) = issue_row else {
            continue;
        };
        if let Some(req_proj) = cr.project_id.as_deref()
            && issue_project_id.as_deref() != Some(req_proj)
        {
            continue;
        }

        let existing: Option<(String, String)> = sqlx::query_as(
            r#"SELECT "id", "status" FROM "ScmIssueReference"
               WHERE "issueId" = $1 AND "providerObjectKey" = $2"#,
        )
        .bind(&issue_id)
        .bind(&object_key)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?;

        if let Some((_, existing_status)) = existing {
            if existing_status == "confirmed" {
                confirmed_ids.push(issue_id);
            }
            continue;
        }

        sqlx::query(
            r#"
            INSERT INTO "ScmIssueReference"
                ("id", "workspaceId", "teamId", "issueId", "repositoryId", "changeRequestId",
                 "provider", "providerObjectKey", "provenance", "status", "isPrimary", "isRequired",
                 "firstSeenAt", "confirmedAt", "createdAt", "updatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 0, 0, $11, $12, $11, $11)
            ON CONFLICT ("issueId", "providerObjectKey") DO NOTHING
            "#,
        )
        .bind(new_id())
        .bind(&cr.workspace_id)
        .bind(&cr.team_id)
        .bind(&issue_id)
        .bind(&cr.repository_id)
        .bind(&cr.change_request_id)
        .bind(cr.provider.as_str())
        .bind(&object_key)
        .bind(provenance.as_str())
        .bind(status.as_str())
        .bind(now)
        .bind(if status == GitHubLinkStatus::Confirmed {
            Some(now)
        } else {
            None
        })
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;

        if status == GitHubLinkStatus::Confirmed {
            confirmed_ids.push(issue_id);
        }
    }

    Ok(confirmed_ids)
}

/// Loads all confirmed and suggested GitLab/Bitbucket/Azure DevOps change-request cards
/// for an issue so `get_issue_development` presents a single unified Development panel.
pub async fn load_issue_scm_cards(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
    issue_project_id: Option<&str>,
) -> DomainResult<(
    Vec<PullRequestDevelopmentCard>,
    Vec<PullRequestDevelopmentCard>,
    Vec<Value>,
)> {
    #[derive(sqlx::FromRow)]
    struct ScmDevRow {
        reference_id: String,
        change_request_id: String,
        repository_id: String,
        repository_full_name: String,
        private_repo: i64,
        provider: String,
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

    let rows: Vec<ScmDevRow> = sqlx::query_as(
        r#"
        SELECT ref."id" AS reference_id,
               cr."id" AS change_request_id,
               r."id" AS repository_id,
               r."fullName" AS repository_full_name,
               r."privateRepo" AS private_repo,
               cr."provider" AS provider,
               cr."number" AS number,
               cr."title" AS title,
               cr."htmlUrl" AS html_url,
               cr."state" AS state,
               cr."draft" AS draft,
               cr."headRef" AS head_ref,
               cr."headSha" AS head_sha,
               cr."baseRef" AS base_ref,
               cr."isFork" AS is_fork,
               cr."authorLogin" AS author_login,
               cr."authorType" AS author_type,
               cr."merged" AS merged,
               cr."mergedAt" AS merged_at,
               cr."providerUpdatedAt" AS provider_updated_at,
               cr."reviewSummaryState" AS review_summary_state,
               cr."reviewApprovedCount" AS review_approved_count,
               cr."reviewChangesRequestedCount" AS review_changes_requested_count,
               cr."reviewHeadSha" AS review_head_sha,
               cr."checkSummaryState" AS check_summary_state,
               cr."checkTotalCount" AS check_total_count,
               cr."checkPassingCount" AS check_passing_count,
               cr."checkFailingCount" AS check_failing_count,
               cr."checkPendingCount" AS check_pending_count,
               cr."checkHeadSha" AS check_head_sha,
               cr."checksSummaryJson" AS checks_summary_json,
               cr."reviewsSummaryJson" AS reviews_summary_json,
               ref."provenance" AS provenance,
               ref."status" AS status,
               ref."isPrimary" AS is_primary,
               ref."isRequired" AS is_required,
               cr."lastSyncedAt" AS last_synced_at
        FROM "ScmIssueReference" ref
        JOIN "ScmChangeRequest" cr ON cr."id" = ref."changeRequestId"
        JOIN "ScmRepository" r ON r."id" = ref."repositoryId"
        WHERE ref."issueId" = $1
          AND ref."teamId" = $2
          AND ref."status" IN ('confirmed', 'suggested')
          AND cr."hiddenByRevocation" = 0
          AND (r."projectId" IS NULL OR r."projectId" = $3)
        ORDER BY ref."isPrimary" DESC, cr."providerUpdatedAt" DESC
        "#,
    )
    .bind(issue_id)
    .bind(&actor.team_id)
    .bind(issue_project_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mut linked = Vec::new();
    let mut suggested = Vec::new();
    for row in rows {
        let head_sha = row.head_sha;
        let review_stale = row
            .review_head_sha
            .as_deref()
            .is_some_and(|s| !s.is_empty() && s != head_sha);
        let checks_stale = row
            .check_head_sha
            .as_deref()
            .is_some_and(|s| !s.is_empty() && s != head_sha);
        let card = PullRequestDevelopmentCard {
            provider: row.provider,
            reference_id: row.reference_id,
            pull_request_id: row.change_request_id,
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
            linked.push(card);
        } else {
            suggested.push(card);
        }
    }

    let repos: Vec<(String, String, String, i64, String, Option<String>)> = sqlx::query_as(
        r#"SELECT "id", "provider", "fullName", "privateRepo", "defaultBranch", "projectId"
           FROM "ScmRepository"
           WHERE "workspaceId" = $1 AND "teamId" = $2 AND "enabled" = 1
           ORDER BY "provider" ASC, lower("fullName") ASC"#,
    )
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mapped_repos = repos
        .into_iter()
        .filter(|(_, _, _, _, _, proj)| proj.is_none() || proj.as_deref() == issue_project_id)
        .map(|(id, provider, full_name, priv_repo, branch, proj)| {
            json!({
                "id": id,
                "provider": provider,
                "fullName": full_name,
                "private": priv_repo != 0,
                "defaultBranch": branch,
                "projectId": proj,
            })
        })
        .collect();

    Ok((linked, suggested, mapped_repos))
}

pub async fn link_scm_change_request_manual(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    provider: ScmProviderKind,
    input: LinkScmChangeRequestInput,
    allow_loopback_http: bool,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_private_access(db, actor).await?;

    let instance_url: String = sqlx::query_scalar(
        r#"SELECT "instanceUrl" FROM "ScmConnection" WHERE "workspaceId" = $1 AND "provider" = $2"#,
    )
    .bind(&actor.workspace_id)
    .bind(provider.as_str())
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?
    .unwrap_or_else(|| provider.default_instance_url().to_string());

    let cr_row: Option<(String, String, String, i64, Option<String>)> = if let Some(cr_id) = input
        .change_request_id
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        sqlx::query_as(
            r#"
                SELECT cr."id", r."id", r."externalRepoId", cr."number", r."projectId"
                FROM "ScmChangeRequest" cr
                JOIN "ScmRepository" r ON r."id" = cr."repositoryId"
                WHERE cr."id" = $1 AND r."workspaceId" = $2 AND r."teamId" = $3
                  AND cr."provider" = $4 AND r."enabled" = 1 AND cr."hiddenByRevocation" = 0
                "#,
        )
        .bind(cr_id.trim())
        .bind(&actor.workspace_id)
        .bind(&actor.team_id)
        .bind(provider.as_str())
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    } else if let Some(url) = input.url.as_deref().filter(|s| !s.trim().is_empty()) {
        let (full_name, number) =
            parse_scm_change_request_url(provider, url, &instance_url, allow_loopback_http)?;
        sqlx::query_as(
            r#"
                SELECT cr."id", r."id", r."externalRepoId", cr."number", r."projectId"
                FROM "ScmChangeRequest" cr
                JOIN "ScmRepository" r ON r."id" = cr."repositoryId"
                WHERE lower(r."fullName") = lower($1) AND cr."number" = $2
                  AND r."workspaceId" = $3 AND r."teamId" = $4
                  AND cr."provider" = $5 AND r."enabled" = 1 AND cr."hiddenByRevocation" = 0
                "#,
        )
        .bind(&full_name)
        .bind(number)
        .bind(&actor.workspace_id)
        .bind(&actor.team_id)
        .bind(provider.as_str())
        .fetch_optional(db.reader())
        .await
        .map_err(storage_err)?
    } else {
        return Err(DomainError::validation(
            "Provide a merge/pull request URL or changeRequestId.",
        ));
    };

    let (cr_id, repo_id, ext_repo_id, number, repo_proj) = cr_row.ok_or_else(|| {
        DomainError::not_found(format!(
            "{} {} not found in a repository mapped to this team. Run Sync now or check mapping.",
            provider.display_name(),
            provider.change_request_label()
        ))
    })?;

    if let Some(req_proj) = repo_proj.as_deref()
        && issue.project_id.as_deref() != Some(req_proj)
    {
        return Err(DomainError::forbidden(
            "This repository is scoped to a different project than the issue.",
        ));
    }

    let now = now_ms();
    let object_key = scm_cr_object_key(provider, &ext_repo_id, number);
    let is_primary = if input.is_primary.unwrap_or(false) {
        1
    } else {
        0
    };

    let mut tx = db.begin_write().await?;
    if is_primary == 1 {
        sqlx::query(
            r#"UPDATE "ScmIssueReference" SET "isPrimary" = 0, "updatedAt" = $1 WHERE "issueId" = $2 AND "provider" = $3"#,
        )
        .bind(now)
        .bind(&issue.id)
        .bind(provider.as_str())
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }

    sqlx::query(
        r#"
        INSERT INTO "ScmIssueReference"
            ("id", "workspaceId", "teamId", "issueId", "repositoryId", "changeRequestId",
             "provider", "providerObjectKey", "provenance", "status", "isPrimary", "isRequired",
             "firstSeenAt", "confirmedAt", "confirmedById", "ignoredAt", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'manual', 'confirmed', $9, 0, $10, $10, $11, NULL, $10, $10)
        ON CONFLICT ("issueId", "providerObjectKey") DO UPDATE SET
            "provenance" = 'manual',
            "status" = 'confirmed',
            "isPrimary" = CASE WHEN excluded."isPrimary" = 1 THEN 1 ELSE "ScmIssueReference"."isPrimary" END,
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
    .bind(&cr_id)
    .bind(provider.as_str())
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

pub async fn confirm_scm_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "ScmIssueReference"
           SET "status" = 'confirmed', "confirmedAt" = $1, "confirmedById" = $2, "ignoredAt" = NULL, "updatedAt" = $1
           WHERE "id" = $3 AND "issueId" = $4 AND "teamId" = $5"#,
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
        return Err(DomainError::not_found("SCM reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn ignore_scm_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "ScmIssueReference"
           SET "status" = 'ignored', "isPrimary" = 0, "isRequired" = 0, "ignoredAt" = $1, "updatedAt" = $1
           WHERE "id" = $2 AND "issueId" = $3 AND "teamId" = $4"#,
    )
    .bind(now)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("SCM reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn unlink_scm_reference(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"UPDATE "ScmIssueReference"
           SET "status" = 'unlinked', "isPrimary" = 0, "isRequired" = 0, "ignoredAt" = $1, "updatedAt" = $1
           WHERE "id" = $2 AND "issueId" = $3 AND "teamId" = $4"#,
    )
    .bind(now)
    .bind(reference_id)
    .bind(&issue.id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage_err)?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("SCM reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}

pub async fn update_scm_reference_flags(
    db: &Database,
    actor: &TeamActor,
    issue_id_or_ref: &str,
    reference_id: &str,
    input: UpdateReferenceFlagsInput,
) -> DomainResult<IssueDevelopmentView> {
    let issue = crate::issues::get_issue(db, actor, issue_id_or_ref).await?;
    require_private_access(db, actor).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if input.is_primary == Some(true) {
        sqlx::query(
            r#"UPDATE "ScmIssueReference" SET "isPrimary" = 0, "updatedAt" = $1 WHERE "issueId" = $2"#,
        )
        .bind(now)
        .bind(&issue.id)
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
    }
    let res = sqlx::query(
        r#"UPDATE "ScmIssueReference"
           SET "isPrimary" = COALESCE($1, "isPrimary"),
               "isRequired" = COALESCE($2, "isRequired"),
               "updatedAt" = $3
           WHERE "id" = $4 AND "issueId" = $5 AND "teamId" = $6 AND "status" = 'confirmed'"#,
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
        return Err(DomainError::not_found("Confirmed SCM reference not found"));
    }
    tx.commit().await?;
    get_issue_development(db, actor, &issue.id).await
}
