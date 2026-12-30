//! Phase 5 Development Dashboard (open PRs, requested reviews, failed checks,
//! delivery signals with verifiable SHA links, muted repositories) and Phase 6
//! One-Way GitHub Issues Import (preview, explicit field mapping, resumable
//! deduplication by repo ID + issue number, PR exclusion, and flow metrics).

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, GITHUB_MAX_TITLE_LEN, Principal, ms_to_iso, new_id, now_ms,
    sanitize_provider_text,
};

use crate::secrets::SecretStore;

use super::auth::acquire_access_token;
use super::client::{GitHubClient, parse_rfc3339_ms};
use super::{
    GitHubAppConfig, require_workspace_owner_session, sanitize_error_message, storage_err,
};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportIssuesInput {
    pub repository_id: String,
    #[serde(default = "default_open")]
    pub state: String,
    #[serde(default)]
    pub default_status: Option<String>,
    #[serde(default)]
    pub default_priority: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    #[serde(default)]
    pub max_items: Option<usize>,
}

fn default_open() -> String {
    "open".to_string()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubImportIssuePreview {
    pub github_issue_number: i64,
    pub title: String,
    pub state: String,
    pub html_url: String,
    pub labels: Vec<String>,
    pub already_imported: bool,
    pub existing_issue_id: Option<String>,
    pub action: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubImportPreviewResponse {
    pub repository_id: String,
    pub repository_full_name: String,
    pub team_id: String,
    pub skipped_pull_requests: usize,
    pub already_imported: usize,
    pub to_create: usize,
    pub items: Vec<GitHubImportIssuePreview>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubImportRunResponse {
    pub repository_id: String,
    pub created: usize,
    pub skipped_existing: usize,
    pub skipped_pull_requests: usize,
    pub created_issue_ids: Vec<String>,
}

/// Returns the Phase 5 Development Dashboard & Phase 6 delivery metrics for a workspace.
/// Respects muted repositories and explicitly reports sample windows and missing measurements.
pub async fn get_development_dashboard(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
    team_id: Option<&str>,
    window_days: i64,
) -> DomainResult<Value> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let window_days = window_days.clamp(7, 365);
    let now = now_ms();
    let cutoff = now - window_days * 86_400_000;

    let open_prs: Vec<(
        String,
        String,
        String,
        String,
        i64,
        String,
        String,
        i64,
        String,
        String,
        String,
        i64,
        i64,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT pr."id", r."id", r."fullName", pr."teamId", pr."number",
               pr."title", pr."htmlUrl", pr."draft", pr."authorLogin",
               pr."reviewSummaryState", pr."checkSummaryState",
               pr."checkFailingCount", r."muted", pr."providerUpdatedAt"
        FROM "GitHubPullRequest" pr
        JOIN "GitHubRepository" r ON r."id" = pr."repositoryId"
        WHERE pr."workspaceId" = $1
          AND ($2::text IS NULL OR pr."teamId" = $2)
          AND pr."state" = 'open'
          AND pr."hiddenByRevocation" = 0
          AND r."enabled" = 1
        ORDER BY pr."providerUpdatedAt" DESC
        LIMIT 100
        "#,
    )
    .bind(workspace_id)
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mut failing_checks = Vec::new();
    let mut needs_review = Vec::new();
    let mut open_items = Vec::new();

    for r in open_prs {
        let muted = r.12 != 0;
        let item = json!({
            "pullRequestId": r.0,
            "repositoryId": r.1,
            "repositoryFullName": r.2,
            "teamId": r.3,
            "number": r.4,
            "title": r.5,
            "htmlUrl": r.6,
            "draft": r.7 != 0,
            "authorLogin": r.8,
            "reviewSummaryState": r.9,
            "checkSummaryState": r.10,
            "checkFailingCount": r.11,
            "muted": muted,
            "providerUpdatedAt": ms_to_iso(r.13),
        });
        if !muted && r.10 == "failing" {
            failing_checks.push(item.clone());
        }
        if !muted && r.7 == 0 && matches!(r.9.as_str(), "none" | "pending" | "changes_requested") {
            needs_review.push(item.clone());
        }
        open_items.push(item);
    }

    // Delivery signals (deployments, releases, workflow runs) linked by SHA.
    let signals: Vec<(
        String,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        String,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
            SELECT s."id", r."fullName", s."kind", s."name", s."sha", s."environment",
                   s."state", s."htmlUrl", s."linkedPrId", s."providerUpdatedAt"
            FROM "GitHubDeliverySignal" s
            JOIN "GitHubRepository" r ON r."id" = s."repositoryId"
            WHERE s."workspaceId" = $1
              AND ($2::text IS NULL OR s."teamId" = $2)
              AND r."enabled" = 1
            ORDER BY s."providerUpdatedAt" DESC
            LIMIT 50
            "#,
    )
    .bind(workspace_id)
    .bind(team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let delivery_signals: Vec<Value> = signals
        .into_iter()
        .map(|s| {
            json!({
                "id": s.0,
                "repositoryFullName": s.1,
                "kind": s.2,
                "name": s.3,
                "sha": s.4,
                "environment": s.5,
                "state": s.6,
                "htmlUrl": s.7,
                "linkedPrId": s.8,
                "shaVerified": s.4.is_some() && s.8.is_some(),
                "providerUpdatedAt": ms_to_iso(s.9),
            })
        })
        .collect();

    // Flow metrics over explicit sample window (merged PRs in window).
    let merged_rows: Vec<(i64, Option<i64>, i64)> = sqlx::query_as(
        r#"
        SELECT "createdAt", "mergedAt", "providerUpdatedAt"
        FROM "GitHubPullRequest"
        WHERE "workspaceId" = $1
          AND ($2::text IS NULL OR "teamId" = $2)
          AND "merged" = 1
          AND "hiddenByRevocation" = 0
          AND COALESCE("mergedAt", "providerUpdatedAt") >= $3
        "#,
    )
    .bind(workspace_id)
    .bind(team_id)
    .bind(cutoff)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;

    let mut merge_durations_hours = Vec::new();
    let mut missing_merge_timestamps = 0usize;
    for (created, merged_at, _) in &merged_rows {
        if let Some(m) = merged_at {
            if *m >= *created {
                merge_durations_hours.push((*m - *created) as f64 / 3_600_000.0);
            }
        } else {
            missing_merge_timestamps += 1;
        }
    }
    let avg_merge_hours = if merge_durations_hours.is_empty() {
        None
    } else {
        Some(
            (merge_durations_hours.iter().sum::<f64>() / merge_durations_hours.len() as f64 * 10.0)
                .round()
                / 10.0,
        )
    };

    Ok(json!({
        "windowDays": window_days,
        "windowStart": ms_to_iso(cutoff),
        "windowEnd": ms_to_iso(now),
        "openPullRequests": open_items,
        "failingChecks": failing_checks,
        "needsReview": needs_review,
        "deliverySignals": delivery_signals,
        "metrics": {
            "mergedSampleSize": merged_rows.len(),
            "measuredMergeTimes": merge_durations_hours.len(),
            "missingMeasurements": missing_merge_timestamps,
            "averageMergeTimeHours": avg_merge_hours,
            "historyComplete": false,
            "note": "Metrics cover synced pull requests inside the explicit sample window and never alter authoritative Verk issue completion counts.",
        }
    }))
}

async fn fetch_importable_issues(
    db: &Database,
    secrets: &SecretStore,
    workspace_id: &str,
    input: &ImportIssuesInput,
    config: &GitHubAppConfig,
) -> DomainResult<(
    String,
    i64,
    String,
    Vec<super::client::GitHubIssueDto>,
    usize,
)> {
    let repo_row: Option<(String, i64, String, String)> = sqlx::query_as(
        r#"
        SELECT r."connectionId", r."githubRepoId", r."fullName", r."teamId"
        FROM "GitHubRepository" r
        JOIN "GitHubConnection" c ON c."id" = r."connectionId"
        WHERE r."id" = $1 AND r."workspaceId" = $2 AND c."state" = 'connected'
        "#,
    )
    .bind(&input.repository_id)
    .bind(workspace_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage_err)?;

    let (connection_id, gh_repo_id, full_name, team_id) =
        repo_row.ok_or_else(|| DomainError::not_found("Connected repository mapping not found"))?;

    let (token, _) = acquire_access_token(
        db,
        secrets,
        &connection_id,
        config,
        &format!("import-{}", new_id()),
        false,
        None,
    )
    .await?;

    let client = GitHubClient::new(config.endpoints.clone())?;
    let max_items = input.max_items.unwrap_or(50).clamp(1, 200);
    let mut issues = Vec::new();
    let mut skipped_prs = 0usize;
    let mut page_url: Option<String> = None;

    for _ in 0..4 {
        let resp = client
            .list_issues_page(&token, &full_name, &input.state, page_url.as_deref())
            .await
            .map_err(|err| {
                DomainError::Unavailable(sanitize_error_message(&err.sanitized_message()))
            })?;
        let batch = resp.data.unwrap_or_default();
        if batch.is_empty() {
            break;
        }
        for item in batch {
            // GitHub's /issues endpoint returns PRs too; strictly separate PRs from issues!
            if item.pull_request.is_some() {
                skipped_prs += 1;
                continue;
            }
            issues.push(item);
            if issues.len() >= max_items {
                break;
            }
        }
        if issues.len() >= max_items {
            break;
        }
        match resp.next_url {
            Some(next) => page_url = Some(next),
            None => break,
        }
    }

    Ok((full_name, gh_repo_id, team_id, issues, skipped_prs))
}

/// Dry-run preview of one-way GitHub Issues import with deduplication by `(workspaceId, githubRepoId, githubIssueNumber)`.
pub async fn preview_issue_import(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    input: ImportIssuesInput,
    config: &GitHubAppConfig,
) -> DomainResult<GitHubImportPreviewResponse> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let (full_name, gh_repo_id, team_id, issues, skipped_prs) =
        fetch_importable_issues(db, secrets, workspace_id, &input, config).await?;

    let existing_rows: Vec<(i64, String)> = sqlx::query_as(
        r#"SELECT "githubIssueNumber", "issueId" FROM "GitHubImportedIssue"
           WHERE "workspaceId" = $1 AND "githubRepoId" = $2"#,
    )
    .bind(workspace_id)
    .bind(gh_repo_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage_err)?;
    let existing_map: std::collections::HashMap<i64, String> = existing_rows.into_iter().collect();

    let mut items = Vec::with_capacity(issues.len());
    let mut already_imported = 0usize;
    let mut to_create = 0usize;

    for gh in issues {
        let existing_id = existing_map.get(&gh.number).cloned();
        let imported = existing_id.is_some();
        if imported {
            already_imported += 1;
        } else {
            to_create += 1;
        }
        items.push(GitHubImportIssuePreview {
            github_issue_number: gh.number,
            title: sanitize_provider_text(&gh.title, GITHUB_MAX_TITLE_LEN),
            state: gh.state,
            html_url: gh.html_url,
            labels: gh
                .labels
                .into_iter()
                .map(|l| sanitize_provider_text(&l.name, 64))
                .collect(),
            already_imported: imported,
            existing_issue_id: existing_id,
            action: if imported {
                "skip_existing".to_string()
            } else {
                "create_issue".to_string()
            },
        });
    }

    Ok(GitHubImportPreviewResponse {
        repository_id: input.repository_id,
        repository_full_name: full_name,
        team_id,
        skipped_pull_requests: skipped_prs,
        already_imported,
        to_create,
        items,
    })
}

/// Runs resumable one-way GitHub Issues import. Never overwrites local edits on retry!
pub async fn run_issue_import(
    db: &Database,
    secrets: &SecretStore,
    principal: &Principal,
    workspace_id: &str,
    input: ImportIssuesInput,
    config: &GitHubAppConfig,
    webhook_allow_private: bool,
) -> DomainResult<GitHubImportRunResponse> {
    require_workspace_owner_session(db, principal, workspace_id).await?;
    let (full_name, gh_repo_id, team_id, issues, skipped_prs) =
        fetch_importable_issues(db, secrets, workspace_id, &input, config).await?;

    let actor = crate::auth::resolve_team_actor(
        db,
        principal.clone(),
        &team_id,
        verk_domain::Role::Member,
        None,
    )
    .await?;

    let mut created = 0usize;
    let mut skipped_existing = 0usize;
    let mut created_issue_ids = Vec::new();

    for gh in issues {
        // Revalidate the mapping after the network fetch. Serialize imports of this
        // repository before testing the receipt, including the first delivery.
        let mut tx = db.begin_write().await?;
        sqlx::query_scalar::<_, String>(
            r#"SELECT r.id FROM "GitHubRepository" r
               JOIN "GitHubConnection" c ON c.id=r."connectionId"
               WHERE r.id=$1 AND r."workspaceId"=$2 AND r."teamId"=$3
                 AND r."githubRepoId"=$4 AND c.state='connected'
               FOR UPDATE OF r FOR SHARE OF c"#,
        )
        .bind(&input.repository_id)
        .bind(workspace_id)
        .bind(&team_id)
        .bind(gh_repo_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage_err)?
        .ok_or_else(|| DomainError::conflict("Repository mapping changed during import", None))?;
        let exists: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(
                SELECT 1 FROM "GitHubImportedIssue"
                WHERE "workspaceId" = $1 AND "githubRepoId" = $2 AND "githubIssueNumber" = $3
            )"#,
        )
        .bind(workspace_id)
        .bind(gh_repo_id)
        .bind(gh.number)
        .fetch_one(tx.conn())
        .await
        .map_err(storage_err)?;
        if exists {
            tx.rollback().await?;
            skipped_existing += 1;
            continue;
        }

        let title = sanitize_provider_text(&gh.title, GITHUB_MAX_TITLE_LEN);
        let provenance_header = format!(
            "Imported from GitHub: {full_name}#{} ({})",
            gh.number, gh.html_url
        );
        let raw_body = gh.body.as_deref().unwrap_or("");
        let bounded_body: String = raw_body.chars().take(12_000).collect();
        let description = if bounded_body.trim().is_empty() {
            provenance_header
        } else {
            format!("{provenance_header}\n\n{bounded_body}")
        };

        let status = if gh.state.eq_ignore_ascii_case("closed") {
            "DONE".to_string()
        } else {
            input
                .default_status
                .clone()
                .unwrap_or_else(|| "BACKLOG".to_string())
        };
        let priority = input
            .default_priority
            .clone()
            .unwrap_or_else(|| "NONE".to_string());

        let (issue_id, event) = crate::issues::create_issue_tx(
            &mut tx,
            &actor,
            crate::issues::CreateIssueInput {
                title,
                description: Some(description),
                status: Some(status),
                workflow_status_id: None,
                priority: Some(priority),
                priority_value: None,
                estimate: None,
                due_date: None,
                start_date: None,
                visibility: None,
                assignee_id: None,
                cycle_id: None,
                project_id: input.project_id.clone(),
                milestone_id: None,
                parent_id: None,
                label_ids: None,
                to_triage: None,
            },
        )
        .await?;

        let now = now_ms();
        let mapped = sqlx::query(
            r#"
            INSERT INTO "GitHubImportedIssue"
                ("id", "workspaceId", "repositoryId", "teamId", "githubRepoId",
                 "githubIssueNumber", "issueId", "importedAt", "sourceUpdatedAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT ("workspaceId", "githubRepoId", "githubIssueNumber") DO NOTHING
            "#,
        )
        .bind(new_id())
        .bind(workspace_id)
        .bind(&input.repository_id)
        .bind(&team_id)
        .bind(gh_repo_id)
        .bind(gh.number)
        .bind(&issue_id)
        .bind(now)
        .bind(parse_rfc3339_ms(&gh.updated_at))
        .execute(tx.conn())
        .await
        .map_err(storage_err)?;
        if mapped.rows_affected() == 0 {
            tx.rollback().await?;
            skipped_existing += 1;
            continue;
        }
        tx.commit().await?;
        crate::events::dispatch_domain_event(db, webhook_allow_private, &event).await;

        created += 1;
        created_issue_ids.push(issue_id);
    }

    Ok(GitHubImportRunResponse {
        repository_id: input.repository_id,
        created,
        skipped_existing,
        skipped_pull_requests: skipped_prs,
        created_issue_ids,
    })
}
