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
    if !matches!(
        provider.as_str(),
        "github" | "gitlab" | "bitbucket" | "azure_devops" | "local"
    ) {
        return Err(DomainError::validation(
            "Provider must be github, gitlab, bitbucket, azure_devops, or local",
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
        let authorized: bool = if provider == "github" {
            sqlx::query_scalar(
                r#"SELECT EXISTS(
                    SELECT 1 FROM "GitHubRepository" r
                    JOIN "GitHubConnection" c ON c."id" = r."connectionId"
                    WHERE r."teamId" = $1 AND r."enabled" = 1 AND r."ownerTransferPending" = 0
                      AND c."state" = 'connected' AND lower(r."fullName") = lower($3)
                ) OR EXISTS(
                    SELECT 1 FROM "Team" t
                    JOIN "ExtensionInstallation" e ON e."workspaceId"=t."workspaceId"
                    WHERE t.id=$1 AND e.provider=$2 AND e.status='active'
                    AND t."githubRepo"=$3
                    AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(e."grantedScopesJson"::jsonb) AS elements(value) WHERE value='reviews:write')
                )"#,
            )
            .bind(&actor.team_id)
            .bind(&provider)
            .bind(repo)
            .fetch_one(tx.conn())
            .await
            .map_err(storage)?
        } else {
            sqlx::query_scalar(
                r#"SELECT EXISTS(
                    SELECT 1 FROM "ScmRepository" r
                    JOIN "ScmConnection" c ON c."id" = r."connectionId"
                    WHERE r."teamId" = $1 AND r."provider" = $2
                      AND r."enabled" = 1 AND c."state" = 'connected'
                      AND lower(r."fullName") = lower($3)
                ) OR EXISTS(
                    SELECT 1 FROM "Team" t
                    JOIN "ExtensionInstallation" e ON e."workspaceId"=t."workspaceId"
                    WHERE t.id=$1 AND e.provider=$2 AND e.status='active'
                    AND t."gitlabProject"=$3
                    AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(e."grantedScopesJson"::jsonb) AS elements(value) WHERE value='reviews:write')
                )"#,
            )
            .bind(&actor.team_id)
            .bind(&provider)
            .bind(repo)
            .fetch_one(tx.conn())
            .await
            .map_err(storage)?
        };
        if !authorized {
            return Err(DomainError::forbidden(
                "Authorize this repository in workspace extensions or GitHub settings first",
            ));
        }
    }
    let existing: Option<(String, String, String, String)> = sqlx::query_as(
        r#"
        SELECT "id", "headSha","teamId","status" FROM "CodeReview"
        WHERE "workspaceId" = $1 AND "provider" = $2 AND "repository" = $3 AND "externalNumber" = $4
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
        if prev_sha == head_sha {
            let (prior_base, prior_diff): (String, String) =
                sqlx::query_as(r#"SELECT "baseSha","diffSummaryJson" FROM "CodeReview" WHERE id=$1"#)
                    .bind(&existing_id)
                    .fetch_one(tx.conn())
                    .await
                    .map_err(storage)?;
            if prior_base != base_sha
                || input
                    .diff_summary
                    .as_ref()
                    .is_some_and(|v| serde_json::to_string(v).is_ok_and(|s| s != prior_diff))
            {
                return Err(DomainError::conflict(
                    "Assign a new revision when changing the base or diff",
                    None,
                ));
            }
        } else if sqlx::query_scalar::<_, bool>(
            r#"SELECT EXISTS(SELECT 1 FROM "CodeReviewRevision" WHERE "reviewId"=$1 AND "headSha"=$2)"#,
        )
        .bind(&existing_id)
        .bind(head_sha)
        .fetch_one(tx.conn())
        .await
        .map_err(storage)?
        {
            return Err(DomainError::conflict(
                "This revision was superseded. Use a new head.",
                None,
            ));
        }
        sqlx::query(
            r#"
            UPDATE "CodeReview"
            SET "status"='open',"headSha" = $1, "baseSha" = $2, "title" = $3, "checksStatus" = $4,
                "issueId" = COALESCE($5, "issueId"),
                "diffSummaryJson" = COALESCE($6, "diffSummaryJson"),
                "updatedAt" = $7
            WHERE "id" = $8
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
                SET "status" = 'stale', "updatedAt" = $1
                WHERE "reviewId" = $2 AND "headSha" <> $3 AND "status" = 'open'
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
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', $10, $11, $12, $13, $14)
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
    sqlx::query(r#"INSERT INTO "CodeReviewRevision"("reviewId","headSha","baseSha","diffSummaryJson","createdAt") SELECT id,"headSha","baseSha","diffSummaryJson","updatedAt" FROM "CodeReview" WHERE id=$1 ON CONFLICT("reviewId","headSha") DO NOTHING"#)
        .bind(&review_id).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "review.snapshot",
        "CodeReview",
        &review_id,
        "Updated review snapshot",
    )
    .await?;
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
        WHERE "teamId" = $1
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
        WHERE "id" = $1 AND "teamId" = $2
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
            WHERE "reviewId" = $1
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
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT "id", "criterion", "severity", "filePath", "lineNumber", "headSha",
               "message", "status", "dismissReason", "createdAt","reportedById","scanId","decidedById"
        FROM "CodeReviewFinding"
        WHERE "reviewId" = $1
        ORDER BY "createdAt" ASC
        "#,
    )
    .bind(&id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;

    let scan:Option<(String,String,Option<String>,i64,i64,i64)>=sqlx::query_as(r#"SELECT id,engine,"actorId","addedLines","findingCount","createdAt" FROM "CodeReviewScan" WHERE "reviewId"=$1 AND "headSha"=$2 ORDER BY "createdAt" DESC LIMIT 1"#)
     .bind(&id).bind(&head).fetch_optional(db.reader()).await.map_err(storage)?;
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
        "scan":scan.map(|(id,engine,actor,lines,count,created)|json!({"id":id,"engine":engine,"actorId":actor,"addedLines":lines,"findingCount":count,"createdAt":ms_to_iso(created)})),
        "findings": findings.into_iter().map(|(fid, crit, sev, path, line, sha, msg, st, reason, created, author, scan, decided)| json!({
            "reportedById":author,"scanId":scan,"decidedById":decided,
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
        r#"SELECT "headSha" FROM "CodeReview" WHERE "id" = $1 AND "teamId" = $2 AND status='open'"#,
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
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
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
        SET "resolvedAt" = $1, "resolvedById" = $2, "updatedAt" = $3
        WHERE "id" = $4 AND "reviewId" = $5
          AND "resolvedAt" IS NULL AND EXISTS (SELECT 1 FROM "CodeReview" r WHERE r.id = "reviewId" AND r."teamId" = $6 AND r.status='open')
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
    if input.criterion.trim().starts_with("verk/")
        || input.criterion.trim().is_empty()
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
        r#"SELECT "headSha" FROM "CodeReview" WHERE "id" = $1 AND "teamId" = $2 AND status='open'"#,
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
        WHERE "reviewId" = $1 AND "headSha" = $2 AND "criterion" = $3 AND "filePath" = $4 AND "lineNumber" = $5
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
             "headSha", "message", "status", "createdAt", "updatedAt","reportedById")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, $11)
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
    .bind(&actor.principal.user_id)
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
        SET "status" = $1, "dismissReason" = $2, "decidedById" = $3, "updatedAt" = $4
        WHERE "id" = $5 AND "reviewId" = $6
          AND status='open' AND EXISTS (SELECT 1 FROM "CodeReview" r WHERE r.id = "reviewId" AND r."teamId" = $7 AND r.status='open' AND r."headSha"="CodeReviewFinding"."headSha")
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
        r#"SELECT "headSha", "status", "checksStatus" FROM "CodeReview" WHERE "id" = $1 AND "teamId" = $2"#,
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
        r#"SELECT COUNT(*) FROM "CodeReviewThread" WHERE "reviewId" = $1 AND "resolvedAt" IS NULL"#,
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
        r#"SELECT COUNT(*) FROM "CodeReviewFinding" WHERE "reviewId" = $1 AND "headSha" = $2 AND "severity" = 'error' AND "status" = 'open'"#,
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

    sqlx::query(
        r#"UPDATE "CodeReview" SET "status" = 'approved', "updatedAt" = $1 WHERE "id" = $2"#,
    )
    .bind(now)
    .bind(review_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    sqlx::query(
        r#"INSERT INTO "AuditLog" ("id", "teamId", "actorId", "action", "targetType", "targetId", "metadata", "createdAt") VALUES ($1, $2, $3, 'review.approved', 'CODE_REVIEW', $4, $5, $6)"#,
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

const ENGINE: &str = "verk/diff-v1";
struct Finding<'a> {
    file: &'a str,
    line: i64,
    criterion: &'static str,
    severity: &'static str,
    message: &'static str,
}
fn invalid_diff() -> DomainError {
    DomainError::validation(
        "Supply a complete unified diff with file paths and matching hunk ranges",
    )
}
fn range(raw: &str, prefix: char) -> DomainResult<(i64, i64)> {
    let raw = raw.strip_prefix(prefix).ok_or_else(invalid_diff)?;
    let (start, count) = raw.split_once(',').unwrap_or((raw, "1"));
    let start = start.parse::<u32>().map_err(|_| invalid_diff())?;
    let count = count.parse::<u32>().map_err(|_| invalid_diff())?;
    if start == 0 && count != 0 {
        return Err(invalid_diff());
    }
    Ok((start.into(), count.into()))
}

// Inspect only added lines. File names are labels and are never opened.
fn inspect(diff: &str) -> DomainResult<(i64, Vec<Finding<'_>>)> {
    let mut file = None;
    let mut old_header = false;
    let mut remaining = (0i64, 0i64);
    let mut next = 0;
    let mut lines = 0;
    let mut hunks = 0;
    let mut findings = Vec::new();
    for line in diff.lines() {
        if line.starts_with("\\ No newline at end of file") {
            continue;
        }
        if remaining == (0, 0) {
            if line.starts_with("diff --git ") {
                file = None;
                old_header = false;
                continue;
            }
            if line.starts_with("--- ") {
                old_header = true;
                file = None;
                continue;
            }
            if let Some(path) = line.strip_prefix("+++ ") {
                if !old_header {
                    return Err(invalid_diff());
                }
                let path = path.split('\t').next().unwrap_or_default().trim();
                if path.is_empty() || path.len() > 1024 {
                    return Err(invalid_diff());
                }
                file = Some(path.strip_prefix("b/").unwrap_or(path));
                old_header = false;
                continue;
            }
            if let Some(header) = line.strip_prefix("@@ ") {
                let mut parts = header.split_whitespace();
                let (_, old) = range(parts.next().ok_or_else(invalid_diff)?, '-')?;
                let (start, new) = range(parts.next().ok_or_else(invalid_diff)?, '+')?;
                if file.is_none() || parts.next() != Some("@@") || (old == 0 && new == 0) {
                    return Err(invalid_diff());
                }
                hunks += 1;
                remaining = (old, new);
                next = start;
                continue;
            }
            if line.starts_with(['+', '-', '@']) {
                return Err(invalid_diff());
            }
            continue;
        }
        match line.as_bytes().first() {
            Some(b'-') => remaining.0 -= 1,
            Some(b' ') => {
                remaining.0 -= 1;
                remaining.1 -= 1;
                next += 1;
            }
            Some(b'+') => {
                let file = file.ok_or_else(invalid_diff)?;
                if file == "/dev/null" {
                    return Err(invalid_diff());
                }
                let body = &line[1..];
                let trimmed = body.trim();
                if trimmed.starts_with("<<<<<<< ")
                    || trimmed == "======="
                    || trimmed.starts_with(">>>>>>> ")
                {
                    findings.push(Finding {
                        file,
                        line: next,
                        criterion: "verk/conflict-marker",
                        severity: "error",
                        message: "Resolve the merge conflict marker before approval.",
                    });
                }
                if body.ends_with([' ', '\t']) {
                    findings.push(Finding {
                        file,
                        line: next,
                        criterion: "verk/trailing-space",
                        severity: "info",
                        message: "Check whether the trailing whitespace is intentional.",
                    });
                }
                if trimmed.starts_with("debugger;")
                    || trimmed.starts_with("dbg!(")
                    || trimmed.starts_with("breakpoint()")
                {
                    findings.push(Finding {
                        file,
                        line: next,
                        criterion: "verk/debug-statement",
                        severity: "warning",
                        message: "Check whether this debugging statement should ship.",
                    });
                }
                if findings.len() > 500 {
                    return Err(DomainError::validation(
                        "Split this diff into smaller reviews before scanning",
                    ));
                }
                lines += 1;
                remaining.1 -= 1;
                next += 1;
            }
            _ => return Err(invalid_diff()),
        }
        if remaining.0 < 0 || remaining.1 < 0 {
            return Err(invalid_diff());
        }
    }
    if hunks == 0 || remaining != (0, 0) || old_header {
        return Err(invalid_diff());
    }
    Ok((lines, findings))
}

pub async fn scan(
    db: &Database,
    actor: &TeamActor,
    review: &str,
    head: &str,
) -> DomainResult<Value> {
    verk_domain::assert_role(actor.role, Role::Member)?;
    let raw:String=sqlx::query_scalar(r#"SELECT "diffSummaryJson" FROM "CodeReview" WHERE "teamId"=$1 AND id=$2 AND "headSha"=$3 AND status='open'"#)
        .bind(&actor.team_id).bind(review).bind(head).fetch_optional(db.reader()).await.map_err(storage)?.ok_or_else(||DomainError::conflict("Refresh the open review",None))?;
    let diff: String = serde_json::from_str(&raw).map_err(|_| invalid_diff())?;
    let (lines, findings) = inspect(&diff)?;
    let mut tx = db.begin_write().await?;
    let now = now_ms();
    let id = new_id();
    let current:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "CodeReview" WHERE id=$1 AND "teamId"=$2 AND "headSha"=$3 AND "diffSummaryJson"=$4 AND status='open')"#)
        .bind(review).bind(&actor.team_id).bind(head).bind(&raw).fetch_one(tx.conn()).await.map_err(storage)?;
    if !current {
        return Err(DomainError::conflict(
            "The revision changed during the scan",
            None,
        ));
    }
    if let Some(previous) = sqlx::query_scalar::<_, String>(
        r#"SELECT id FROM "CodeReviewScan" WHERE "reviewId"=$1 AND "headSha"=$2 AND engine=$3"#,
    )
    .bind(review)
    .bind(head)
    .bind(ENGINE)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    {
        tx.commit().await?;
        return Ok(json!({"id":previous,"replayed":true}));
    }
    sqlx::query(r#"INSERT INTO "CodeReviewScan"(id,"reviewId","headSha",engine,"actorId","addedLines","findingCount","createdAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8)"#)
        .bind(&id).bind(review).bind(head).bind(ENGINE).bind(&actor.principal.user_id).bind(lines).bind(findings.len() as i64).bind(now).execute(tx.conn()).await.map_err(storage)?;
    for f in findings {
        sqlx::query(r#"INSERT INTO "CodeReviewFinding"(id,"reviewId",criterion,severity,"filePath","lineNumber","headSha",message,"reportedById","scanId","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)"#)
            .bind(new_id()).bind(review).bind(f.criterion).bind(f.severity).bind(f.file).bind(f.line).bind(head).bind(f.message)
            .bind(&actor.principal.user_id).bind(&id).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?;
    }
    crate::reporting::actor_audit_tx(&mut tx, actor, "review.scan", "CodeReview", review, ENGINE)
        .await?;
    tx.commit().await?;
    Ok(json!({"id":id,"replayed":false}))
}
