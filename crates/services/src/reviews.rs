//! Team code review inbox, line-anchored threads, review criteria findings
//! pinned to head SHA, staleness invalidation on revision changes, and explicit approval gating.
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Role, TeamActor, ms_to_iso, new_id, now_ms};

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpsertCodeReviewInput {
    pub provider: String,
    pub repository: String,
    pub external_number: i64,
    pub head_sha: String,
    pub base_sha: String,
    pub title: String,
    #[serde(default)]
    pub checks_status: Option<String>,
    #[serde(default)]
    pub issue_id: Option<String>,
    #[serde(default)]
    pub diff_summary: Option<Value>,
}

pub async fn upsert_code_review(
    db: &Database,
    actor: &TeamActor,
    input: UpsertCodeReviewInput,
) -> DomainResult<Value> {
    verk_domain::assert_role(actor.role, Role::Admin)?;
    if input.external_number < 1
        || input
            .diff_summary
            .as_ref()
            .is_some_and(|v| !v.is_string() || v.as_str().unwrap_or_default().len() > 500_000)
    {
        return Err(DomainError::validation(
            "Supply a positive review number and a text diff up to 500 KB",
        ));
    }
    if let Some(id) = &input.issue_id {
        let issue = crate::issues::get_issue(db, actor, id).await?;
        if issue.visibility != "TEAM" || issue.id != *id {
            return Err(DomainError::forbidden(
                "Only team-visible issues can be linked",
            ));
        }
    }
    let provider = input.provider.trim().to_ascii_lowercase();
    if !matches!(provider.as_str(), "github" | "gitlab" | "local") {
        return Err(DomainError::validation(
            "Provider must be github, gitlab, or local",
        ));
    }
    let repo = input.repository.trim();
    let head_sha = input.head_sha.trim();
    let base_sha = input.base_sha.trim();
    let title = input.title.trim();
    if repo.is_empty() || head_sha.is_empty() || base_sha.is_empty() || title.is_empty() {
        return Err(DomainError::validation(
            "repository, headSha, baseSha, and title are required",
        ));
    }
    let checks = input
        .checks_status
        .as_deref()
        .unwrap_or("pending")
        .to_ascii_lowercase();
    if !matches!(checks.as_str(), "pending" | "passing" | "failing") {
        return Err(DomainError::validation(
            "checksStatus must be pending, passing, or failing",
        ));
    }

    let workspace_id = &actor.workspace_id;
    let now = now_ms();
    let id = new_id();
    let mut tx = db.begin_write().await?;
    if provider != "local" {
        let authorized: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM Team t
          JOIN ExtensionInstallation e ON e.workspaceId=t.workspaceId
          WHERE t.id=? AND e.provider=? AND e.status='active'
          AND (CASE e.provider WHEN 'github' THEN t.githubRepo ELSE t.gitlabProject END)=?
          AND EXISTS (SELECT 1 FROM json_each(e.grantedScopesJson) WHERE value='reviews:write'))",
        )
        .bind(&actor.team_id)
        .bind(&provider)
        .bind(repo)
        .fetch_one(tx.conn())
        .await
        .map_err(storage)?;
        if !authorized {
            return Err(DomainError::forbidden(
                "Authorize this repository in workspace extensions first",
            ));
        }
    }
    let existing: Option<(String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "headSha","teamId","status" FROM "CodeReview"
        WHERE "workspaceId" = ? AND "provider" = ? AND "repository" = ? AND "externalNumber" = ?
        "#,
    )
    .bind(workspace_id)
    .bind(&provider)
    .bind(repo)
    .bind(input.external_number)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;

    let review_id = if let Some((existing_id, prev_sha, team, status)) = existing {
        if team != actor.team_id {
            return Err(DomainError::not_found("Review not found"));
        }
        if matches!(status.as_str(), "closed" | "merged") {
            return Err(DomainError::conflict("This review is closed", None));
        }
        if prev_sha != head_sha && input.diff_summary.is_none() {
            return Err(DomainError::validation(
                "A new revision requires a new diff",
            ));
        }
        sqlx::query(
            r#"
            UPDATE "CodeReview"
            SET "status"='open',"headSha" = ?, "baseSha" = ?, "title" = ?, "checksStatus" = ?,
                "issueId" = COALESCE(?, "issueId"),
                "diffSummaryJson" = COALESCE(?, "diffSummaryJson"),
                "updatedAt" = ?
            WHERE "id" = ?
            "#,
        )
        .bind(head_sha)
        .bind(base_sha)
        .bind(title)
        .bind(&checks)
        .bind(&input.issue_id)
        .bind(input.diff_summary.as_ref().map(Value::to_string))
        .bind(now)
        .bind(&existing_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;

        // Invalidate findings anchored to an older headSha so stale approvals/findings are explicit.
        if prev_sha != head_sha {
            sqlx::query(
                r#"
                UPDATE "CodeReviewFinding"
                SET "status" = 'stale', "updatedAt" = ?
                WHERE "reviewId" = ? AND "headSha" <> ? AND "status" = 'open'
                "#,
            )
            .bind(now)
            .bind(&existing_id)
            .bind(head_sha)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
        }
        existing_id
    } else {
        sqlx::query(
            r#"
            INSERT INTO "CodeReview"
                ("id", "workspaceId", "teamId", "provider", "repository", "externalNumber",
                 "headSha", "baseSha", "title", "status", "checksStatus", "issueId",
                 "diffSummaryJson", "createdAt", "updatedAt")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?)
            "#,
        )
        .bind(&id)
        .bind(workspace_id)
        .bind(&actor.team_id)
        .bind(&provider)
        .bind(repo)
        .bind(input.external_number)
        .bind(head_sha)
        .bind(base_sha)
        .bind(title)
        .bind(&checks)
        .bind(&input.issue_id)
        .bind(input.diff_summary.unwrap_or_else(|| json!({})).to_string())
        .bind(now)
        .bind(now)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
        id
    };
    tx.commit().await?;

    get_code_review(db, actor, &review_id).await
}

pub async fn list_code_reviews(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    verk_domain::assert_role(actor.role, Role::Member)?;
    let rows: Vec<(
        String,
        String,
        String,
        i64,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "repository", "externalNumber", "headSha", "baseSha",
               "title", "status", "checksStatus", "issueId", "updatedAt"
        FROM "CodeReview"
        WHERE "teamId" = ?
        ORDER BY "updatedAt" DESC
        LIMIT 100
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    Ok(rows
        .into_iter()
        .map(
            |(id, provider, repo, num, head, base, title, status, checks, issue_id, updated)| {
                json!({
                    "id": id,
                    "provider": provider,
                    "repository": repo,
                    "externalNumber": num,
                    "headSha": head,
                    "baseSha": base,
                    "title": title,
                    "status": status,
                    "checksStatus": checks,
                    "issueId": issue_id,
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect())
}

pub async fn get_code_review(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
) -> DomainResult<Value> {
    verk_domain::assert_role(actor.role, Role::Member)?;
    let row: Option<(
        String,
        String,
        String,
        i64,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
        String,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "provider", "repository", "externalNumber", "headSha", "baseSha",
               "title", "status", "checksStatus", "issueId", "diffSummaryJson", "updatedAt"
        FROM "CodeReview"
        WHERE "id" = ? AND "teamId" = ?
        "#,
    )
    .bind(review_id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader())
    .await
    .map_err(storage)?;
    let (id, provider, repo, num, head, base, title, status, checks, issue_id, diff, updated) =
        row.ok_or_else(|| DomainError::not_found("Code review not found"))?;

    let threads: Vec<(String, String, i64, String, Option<String>, String, Option<i64>, i64)> =
        sqlx::query_as(
            r#"
            SELECT "id", "filePath", "lineNumber", "headSha", "authorId", "body", "resolvedAt", "createdAt"
            FROM "CodeReviewThread"
            WHERE "reviewId" = ?
            ORDER BY "createdAt" ASC
            "#,
        )
        .bind(&id)
        .fetch_all(db.reader())
        .await
        .map_err(storage)?;

    let findings: Vec<(
        String,
        String,
        String,
        String,
        i64,
        String,
        String,
        String,
        Option<String>,
        i64,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "criterion", "severity", "filePath", "lineNumber", "headSha",
               "message", "status", "dismissReason", "createdAt"
        FROM "CodeReviewFinding"
        WHERE "reviewId" = ?
        ORDER BY "createdAt" ASC
        "#,
    )
    .bind(&id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    Ok(json!({
        "id": id,
        "provider": provider,
        "repository": repo,
        "externalNumber": num,
        "headSha": head,
        "baseSha": base,
        "title": title,
        "status": status,
        "checksStatus": checks,
        "issueId": issue_id,
        "diffSummary": serde_json::from_str::<Value>(&diff).unwrap_or_else(|_| json!({})),
        "updatedAt": ms_to_iso(updated),
        "threads": threads.into_iter().map(|(tid, path, line, sha, author, body, resolved, created)| json!({
            "id": tid,
            "filePath": path,
            "lineNumber": line,
            "headSha": sha,
            "authorId": author,
            "body": body,
            "resolvedAt": resolved.map(ms_to_iso),
            "createdAt": ms_to_iso(created),
        })).collect::<Vec<_>>(),
        "findings": findings.into_iter().map(|(fid, crit, sev, path, line, sha, msg, st, reason, created)| json!({
            "id": fid,
            "criterion": crit,
            "severity": sev,
            "filePath": path,
            "lineNumber": line,
            "headSha": sha,
            "message": msg,
            "status": st,
            "dismissReason": reason,
            "createdAt": ms_to_iso(created),
        })).collect::<Vec<_>>(),
    }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddReviewThreadInput {
    pub expected_head_sha: String,
    pub file_path: String,
    pub line_number: i64,
    pub body: String,
}

pub async fn add_review_thread(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
    input: AddReviewThreadInput,
) -> DomainResult<Value> {
    if actor.role == Role::Guest {
        return Err(DomainError::forbidden("Guests cannot post review comments"));
    }
    if input.file_path.trim().is_empty() || input.line_number < 1 || input.body.trim().is_empty() {
        return Err(DomainError::validation(
            "filePath, lineNumber >= 1, and body are required",
        ));
    }
    let mut tx = db.begin_write().await?;
    let head_sha: String = sqlx::query_scalar(
        r#"SELECT "headSha" FROM "CodeReview" WHERE "id" = ? AND "teamId" = ? AND status='open'"#,
    )
    .bind(review_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(|| DomainError::not_found("Open review not found"))?;
    if head_sha != input.expected_head_sha {
        return Err(DomainError::conflict(
            "Revision changed. Refresh the review.",
            None,
        ));
    }

    let id = new_id();
    let now = now_ms();
    sqlx::query(
        r#"
        INSERT INTO "CodeReviewThread"
            ("id", "reviewId", "filePath", "lineNumber", "headSha", "authorId", "body", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        "#,
    )
    .bind(&id)
    .bind(review_id)
    .bind(input.file_path.trim())
    .bind(input.line_number)
    .bind(&head_sha)
    .bind(&actor.principal.user_id)
    .bind(input.body.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "reviewId": review_id,
        "filePath": input.file_path.trim(),
        "lineNumber": input.line_number,
        "headSha": head_sha,
        "body": input.body.trim(),
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn resolve_review_thread(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
    thread_id: &str,
) -> DomainResult<Value> {
    if actor.role == Role::Guest {
        return Err(DomainError::forbidden(
            "Guests cannot resolve review threads",
        ));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "CodeReviewThread"
        SET "resolvedAt" = ?, "resolvedById" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "reviewId" = ?
          AND resolvedAt IS NULL AND EXISTS (SELECT 1 FROM CodeReview r WHERE r.id = reviewId AND r.teamId = ? AND r.status='open')
        "#,
    )
    .bind(now)
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(thread_id)
    .bind(review_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Review thread not found"));
    }
    Ok(json!({ "id": thread_id, "resolvedAt": ms_to_iso(now) }))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordReviewFindingInput {
    pub expected_head_sha: String,
    pub criterion: String,
    pub severity: String,
    pub file_path: String,
    pub line_number: i64,
    pub message: String,
}

/// Anchors an attributable review-agent finding to the current `headSha` (deduplicated per SHA/file/line/criterion).
pub async fn record_review_finding(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
    input: RecordReviewFindingInput,
) -> DomainResult<Value> {
    if actor.role == Role::Guest {
        return Err(DomainError::forbidden("Guests cannot record findings"));
    }
    if input.criterion.trim().is_empty()
        || input.message.trim().is_empty()
        || input.line_number < 1
        || input.file_path.trim().is_empty()
    {
        return Err(DomainError::validation(
            "A criterion, message, file and line are required",
        ));
    }
    let severity = input.severity.trim().to_ascii_lowercase();
    if !matches!(severity.as_str(), "info" | "warning" | "error") {
        return Err(DomainError::validation(
            "severity must be info, warning, or error",
        ));
    }
    let mut tx = db.begin_write().await?;
    let head_sha: String = sqlx::query_scalar(
        r#"SELECT "headSha" FROM "CodeReview" WHERE "id" = ? AND "teamId" = ? AND status='open'"#,
    )
    .bind(review_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(|| DomainError::not_found("Open review not found"))?;
    if head_sha != input.expected_head_sha {
        return Err(DomainError::conflict(
            "Revision changed. Refresh the review.",
            None,
        ));
    }

    let existing: Option<String> = sqlx::query_scalar(
        r#"
        SELECT "id" FROM "CodeReviewFinding"
        WHERE "reviewId" = ? AND "headSha" = ? AND "criterion" = ? AND "filePath" = ? AND "lineNumber" = ?
        LIMIT 1
        "#,
    )
    .bind(review_id)
    .bind(&head_sha)
    .bind(input.criterion.trim())
    .bind(input.file_path.trim())
    .bind(input.line_number)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;
    if let Some(eid) = existing {
        return Ok(json!({ "id": eid, "deduplicated": true, "headSha": head_sha }));
    }

    let id = new_id();
    let now = now_ms();
    sqlx::query(
        r#"
        INSERT INTO "CodeReviewFinding"
            ("id", "reviewId", "criterion", "severity", "filePath", "lineNumber",
             "headSha", "message", "status", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(review_id)
    .bind(input.criterion.trim())
    .bind(&severity)
    .bind(input.file_path.trim())
    .bind(input.line_number.max(1))
    .bind(&head_sha)
    .bind(input.message.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;

    Ok(json!({
        "id": id,
        "deduplicated": false,
        "headSha": head_sha,
        "status": "open",
    }))
}

pub async fn decide_review_finding(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
    finding_id: &str,
    decision: &str,
    reason: Option<&str>,
) -> DomainResult<Value> {
    if actor.role == Role::Guest {
        return Err(DomainError::forbidden(
            "Guests cannot decide review findings",
        ));
    }
    let status = match decision.trim().to_ascii_lowercase().as_str() {
        "dismiss" | "dismissed" => "dismissed",
        "resolve" | "resolved" => "resolved",
        _ => {
            return Err(DomainError::validation(
                "decision must be dismissed or resolved",
            ));
        }
    };
    if status == "dismissed" && reason.map(str::trim).unwrap_or("").is_empty() {
        return Err(DomainError::validation(
            "Dismissing a finding requires a rationale",
        ));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "CodeReviewFinding"
        SET "status" = ?, "dismissReason" = ?, "decidedById" = ?, "updatedAt" = ?
        WHERE "id" = ? AND "reviewId" = ?
          AND status='open' AND EXISTS (SELECT 1 FROM CodeReview r WHERE r.id = reviewId AND r.teamId = ? AND r.status='open' AND r.headSha=CodeReviewFinding.headSha)
        "#,
    )
    .bind(status)
    .bind(reason.map(str::trim))
    .bind(&actor.principal.user_id)
    .bind(now)
    .bind(finding_id)
    .bind(review_id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Review finding not found"));
    }
    Ok(json!({ "id": finding_id, "status": status, "dismissReason": reason }))
}

/// Records a local approval without asserting a remote merge. Requires all of the following.
/// 1. Caller passes the exact current `expectedHeadSha` (prevents stale-revision merges),
/// 2. CI checks are `passing`,
/// 3. Zero unresolved review threads exist, and
/// 4. Zero open `error`-severity findings exist for the current `headSha`.
pub async fn approve_code_review(
    db: &Database,
    actor: &TeamActor,
    review_id: &str,
    expected_head_sha: &str,
) -> DomainResult<Value> {
    verk_domain::assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let row: Option<(String, String, String)> = sqlx::query_as(
        r#"SELECT "headSha", "status", "checksStatus" FROM "CodeReview" WHERE "id" = ? AND "teamId" = ?"#,
    )
    .bind(review_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;
    let Some((head_sha, status, checks)) = row else {
        return Err(DomainError::not_found("Code review not found"));
    };
    if status != "open" {
        return Err(DomainError::conflict("Review is no longer open", None));
    }
    if head_sha != expected_head_sha.trim() {
        return Err(DomainError::conflict(
            "Head revision changed; refresh the diff before approval",
            None,
        ));
    }
    if checks != "passing" {
        return Err(DomainError::validation(
            "Cannot approve while required status checks are not passing",
        ));
    }
    let unresolved_threads: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM "CodeReviewThread" WHERE "reviewId" = ? AND "resolvedAt" IS NULL"#,
    )
    .bind(review_id)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    if unresolved_threads > 0 {
        return Err(DomainError::validation(
            "Resolve all review threads before approval",
        ));
    }
    let blocking_findings: i64 = sqlx::query_scalar(
        r#"SELECT COUNT(*) FROM "CodeReviewFinding" WHERE "reviewId" = ? AND "headSha" = ? AND "severity" = 'error' AND "status" = 'open'"#,
    )
    .bind(review_id)
    .bind(&head_sha)
    .fetch_one(tx.conn())
    .await
    .map_err(storage)?;
    if blocking_findings > 0 {
        return Err(DomainError::validation(
            "Resolve or dismiss all blocking error findings before approval",
        ));
    }

    sqlx::query(r#"UPDATE "CodeReview" SET "status" = 'approved', "updatedAt" = ? WHERE "id" = ?"#)
        .bind(now)
        .bind(review_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    sqlx::query(
        r#"INSERT INTO "AuditLog" ("id", "teamId", "actorId", "action", "targetType", "targetId", "metadata", "createdAt") VALUES (?, ?, ?, 'review.approved', 'CODE_REVIEW', ?, ?, ?)"#,
    )
    .bind(new_id())
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(review_id)
    .bind(json!({ "headSha": head_sha }).to_string())
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;

    Ok(
        json!({ "id": review_id, "status": "approved", "headSha": head_sha, "approvedAt": ms_to_iso(now) }),
    )
}
