use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::events::{dispatch_domain_event, record_domain_event_tx};
use crate::issues::{UpdateIssueInput, archive_issue, delete_issue, get_issue, update_issue};

/// Bulk issue mutation (`POST /api/teams/{teamId}/issues/bulk`) returning per-issue outcomes.
pub async fn bulk_update_issues(
    db: &Database,
    actor: &TeamActor,
    issue_ids: Vec<String>,
    action: &str,
    patch: Value,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    if issue_ids.len() > 200 {
        return Err(DomainError::validation(
            "Bulk limit is 200 issues per request",
        ));
    }
    let mut results = Vec::with_capacity(issue_ids.len());
    let mut succeeded = 0usize;
    let mut failed = 0usize;

    for id in issue_ids {
        let outcome = match action {
            "archive" => archive_issue(db, actor, &id, true, webhook_allow_private)
                .await
                .map(|_| ()),
            "restore" => archive_issue(db, actor, &id, false, webhook_allow_private)
                .await
                .map(|_| ()),
            "delete" => delete_issue(db, actor, &id, false, webhook_allow_private).await,
            _ => {
                let input: UpdateIssueInput = serde_json::from_value(patch.clone())
                    .map_err(|e| DomainError::validation(e.to_string()))?;
                update_issue(db, actor, &id, input, webhook_allow_private)
                    .await
                    .map(|_| ())
            }
        };
        match outcome {
            Ok(()) => {
                succeeded += 1;
                results.push(json!({ "id": id, "ok": true }));
            }
            Err(e) => {
                failed += 1;
                results.push(json!({ "id": id, "ok": false, "error": e.to_string() }));
            }
        }
    }

    Ok(json!({
        "succeeded": succeeded,
        "failed": failed,
        "results": results,
    }))
}

/// Transfers an issue to another team in the same workspace, preserving an `IssueNumberAlias`
/// so old links/keys continue resolving seamlessly.
pub async fn move_issue_to_team(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    target_team_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    if actor.principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "Moving between teams requires a personal session",
        ));
    }
    assert_role(actor.role, Role::Member)?;
    let issue = get_issue(db, actor, issue_ref).await?;
    if target_team_id == actor.team_id {
        return Err(DomainError::validation("Issue is already in target team"));
    }

    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let before =
        crate::issues::guard_issue_tx(&mut tx, &issue.id, &actor.team_id, issue.revision).await?;
    // Verify membership in the target workspace and team under the writer lock.
    let target_member: Option<(String, String)> = sqlx::query_as(
        r#"
        SELECT m."role", COALESCE(t."key", 'VRK')
        FROM "Membership" m
        JOIN "Team" t ON t."id" = m."teamId"
        WHERE m."teamId" = ? AND m."userId" = ? AND t."workspaceId" = ?
        "#,
    )
    .bind(target_team_id)
    .bind(&actor.principal.user_id)
    .bind(&actor.workspace_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((t_role_str, target_key)) = target_member else {
        return Err(DomainError::forbidden("Not a member of target team"));
    };
    let t_role: Role = t_role_str.parse()?;
    assert_role(t_role, Role::Member)?;

    let (new_number,): (i64,) = sqlx::query_as(
        r#"
        UPDATE "Team" SET "issueCounter" = "issueCounter" + 1, "updatedAt" = ?
        WHERE "id" = ? RETURNING "issueCounter"
        "#,
    )
    .bind(now)
    .bind(target_team_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Save alias for old team + number
    sqlx::query(
        r#"
        INSERT OR REPLACE INTO "IssueNumberAlias" ("teamId", "number", "issueId", "movedAt")
        VALUES (?, ?, ?, ?)
        "#,
    )
    .bind(&actor.team_id)
    .bind(issue.number)
    .bind(&issue.id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    // Re-pair workflow status in target team
    let wf_id: Option<String> = sqlx::query_scalar(
        r#"SELECT "id" FROM "WorkflowStatus" WHERE "teamId" = ? AND "type"=? ORDER BY "isDefault" DESC, "position" ASC LIMIT 1"#,
    )
    .bind(target_team_id)
    .bind(issue.status.parse::<verk_domain::IssueStatus>()?.default_workflow_type().as_str())
    .fetch_optional(tx.conn())
    .await.map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        UPDATE "Issue"
        SET "teamId" = ?, "number" = ?, "workflowStatusId" = ?, "cycleId" = NULL,
            "projectId" = NULL, "triageElapsedHours" = 0, "triageEscalatedAt" = NULL,
            "triageSnoozedAt" = NULL, "revision" = "revision" + 1, "updatedAt" = ?
        WHERE "id" = ?
        "#,
    )
    .bind(target_team_id)
    .bind(new_number)
    .bind(&wf_id)
    .bind(now)
    .bind(&issue.id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    crate::schedules::archive_tx(&mut tx, &issue.id).await?;
    verk_db::record_issue_workflow_change(
        tx.conn(),
        &issue.id,
        target_team_id,
        &issue.status,
        wf_id.as_deref(),
        false,
    )
    .await?;
    verk_db::record_cycle_scope_change(
        tx.conn(),
        Some(&before),
        None,
        &verk_db::CycleScopeContext::default(),
    )
    .await?;
    verk_db::revoke_linked_progress(tx.conn(), verk_db::ProgressTarget::Issue, &issue.id).await?;
    let left = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "issue.transferred_out",
        Some(&actor.principal.user_id),
        "issue",
        Some(&issue.id),
        json!({ "id": issue.id, "fromNumber": issue.number, "targetTeamId": target_team_id }),
    )
    .await?;

    let entered = record_domain_event_tx(
        tx.conn(),
        target_team_id,
        Some(&actor.workspace_id),
        "issue.transferred_in",
        Some(&actor.principal.user_id),
        "issue",
        Some(&issue.id),
        json!({ "id": issue.id, "number": new_number, "sourceTeamId": actor.team_id }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &left).await;
    dispatch_domain_event(db, webhook_allow_private, &entered).await;

    Ok(json!({
        "id": issue.id,
        "teamId": target_team_id,
        "number": new_number,
        "identifier": format!("{target_key}-{new_number}"),
    }))
}

/// Lists soft-deleted issues eligible for recovery (`IssueDeletion`).
pub async fn list_deleted_issues(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT i."id", i."number", i."title", d."deletedAt"
        FROM "IssueDeletion" d
        JOIN "Issue" i ON i."id" = d."issueId"
        WHERE d."teamId" = ? AND d."purgedAt" IS NULL
        ORDER BY d."deletedAt" DESC
        LIMIT 100
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, deleted_at)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "deletedAt": ms_to_iso(deleted_at),
            })
        })
        .collect())
}

pub async fn recover_deleted_issue(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "IssueDeletion" WHERE "issueId" = ? AND "teamId" = ?"#)
        .bind(issue_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Deleted issue not found"));
    }
    tx.commit().await?;
    Ok(())
}

// --- Comment edit / delete / resolve ---

pub async fn update_comment(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
    body: &str,
) -> DomainResult<Value> {
    let clean = body.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Comment body cannot be empty"));
    }
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(
        r#"
        UPDATE "Comment"
        SET "body" = ?, "editedAt" = ?, "updatedAt" = ?
        WHERE "id" = ? AND ("authorId" = ? OR ? >= 2)
        "#,
    )
    .bind(clean)
    .bind(now)
    .bind(now)
    .bind(comment_id)
    .bind(&actor.principal.user_id)
    .bind(actor.role.rank() as i64)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Comment not found or forbidden"));
    }
    tx.commit().await?;
    Ok(json!({ "id": comment_id, "body": clean, "editedAt": ms_to_iso(now) }))
}

pub async fn delete_comment(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let res = sqlx::query(r#"DELETE FROM "Comment" WHERE "id" = ? AND ("authorId" = ? OR ? >= 2)"#)
        .bind(comment_id)
        .bind(&actor.principal.user_id)
        .bind(actor.role.rank() as i64)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    if res.rows_affected() == 0 {
        return Err(DomainError::not_found("Comment not found or forbidden"));
    }
    tx.commit().await?;
    Ok(())
}

pub async fn resolve_comment(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
    resolved: bool,
) -> DomainResult<Value> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"UPDATE "Comment" SET "resolvedAt" = ?, "resolvingUserId" = ?, "updatedAt" = ? WHERE "id" = ?"#,
    )
    .bind(resolved.then_some(now))
    .bind(resolved.then_some(actor.principal.user_id.as_str()))
    .bind(now)
    .bind(comment_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": comment_id, "resolved": resolved }))
}

// --- Labels update / retire / restore ---

pub async fn update_label(
    db: &Database,
    actor: &TeamActor,
    label_id: &str,
    name: Option<&str>,
    color: Option<&str>,
    retired: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if let Some(n) = name.map(str::trim).filter(|s| !s.is_empty()) {
        sqlx::query(
            r#"UPDATE "Label" SET "name" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
        )
        .bind(n)
        .bind(now)
        .bind(label_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(c) = color {
        sqlx::query(
            r#"UPDATE "Label" SET "color" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
        )
        .bind(c)
        .bind(now)
        .bind(label_id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    if let Some(ret) = retired {
        sqlx::query(r#"UPDATE "Label" SET "retiredAt" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#)
            .bind(ret.then_some(now))
            .bind(now)
            .bind(label_id)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    }
    tx.commit().await?;
    Ok(json!({ "id": label_id, "updatedAt": ms_to_iso(now) }))
}

// --- Issue Templates ---

pub async fn list_templates(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        String,
        String,
        String,
        String,
        String,
        Option<String>,
    )> = sqlx::query_as(
        r#"
            SELECT "id", "name", "title", "description", "priority", "estimate", "labelId"
            FROM "IssueTemplate" WHERE "teamId" = ? ORDER BY "name" ASC
            "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, title, desc, prio, est, lid)| {
            json!({
                "id": id, "name": name, "title": title, "description": desc,
                "priority": prio, "estimate": est, "labelId": lid,
            })
        })
        .collect())
}

pub async fn create_template(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    title: &str,
    description: &str,
    priority: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let id = new_id();
    let now = now_ms();
    let prio = priority.unwrap_or("NONE").to_uppercase();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "IssueTemplate"
            ("id", "teamId", "name", "title", "description", "priority", "estimate", "createdAt", "updatedAt")
        VALUES (?, ?, ?, ?, ?, ?, 'NONE', ?, ?)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(name.trim())
    .bind(title.trim())
    .bind(description)
    .bind(&prio)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "title": title.trim(), "priority": prio }))
}

// --- Issue Subscriptions, Presence, External Links ---

pub async fn set_issue_subscription(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    subscribed: bool,
) -> DomainResult<Value> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let mut tx = db.begin_write().await?;
    if subscribed {
        let _ = sqlx::query(
            r#"INSERT OR IGNORE INTO "IssueSubscription" ("id", "issueId", "userId", "createdAt") VALUES (?, ?, ?, ?)"#,
        )
        .bind(new_id())
        .bind(&issue.id)
        .bind(&actor.principal.user_id)
        .bind(now_ms())
        .execute(tx.conn())
        .await;
    } else {
        let _ =
            sqlx::query(r#"DELETE FROM "IssueSubscription" WHERE "issueId" = ? AND "userId" = ?"#)
                .bind(&issue.id)
                .bind(&actor.principal.user_id)
                .execute(tx.conn())
                .await;
    }
    tx.commit().await?;
    Ok(json!({ "issueId": issue.id, "subscribed": subscribed }))
}

pub async fn touch_issue_presence(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let _ = sqlx::query(
        r#"
        INSERT INTO "IssuePresence" ("issueId", "userId", "seenAt")
        VALUES (?, ?, ?)
        ON CONFLICT ("issueId", "userId") DO UPDATE SET "seenAt" = excluded."seenAt"
        "#,
    )
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await;
    tx.commit().await?;

    let cutoff = now - 60_000;
    let rows: Vec<(String, Option<String>, String, i64)> = sqlx::query_as(
        r#"
        SELECT u."id", u."name", u."email", p."seenAt"
        FROM "IssuePresence" p
        JOIN "User" u ON u."id" = p."userId"
        WHERE p."issueId" = ? AND p."seenAt" >= ?
        "#,
    )
    .bind(&issue.id)
    .bind(cutoff)
    .fetch_all(db.reader())
    .await
    .unwrap_or_default();

    Ok(rows
        .into_iter()
        .map(|(uid, name, email, seen)| {
            json!({ "userId": uid, "name": name, "email": email, "seenAt": ms_to_iso(seen) })
        })
        .collect())
}

pub async fn list_issue_links(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let rows: Vec<(String, String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "kind", "url", "title", "checkStatus", "deployStatus", "createdAt"
        FROM "IssueLink" WHERE "issueId" = ? ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, kind, url, title, chk, dep, created)| {
            json!({
                "id": id, "kind": kind, "url": url, "title": title,
                "checkStatus": chk, "deployStatus": dep, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn add_issue_link(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    url: &str,
    title: Option<&str>,
    kind: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let id = new_id();
    let now = now_ms();
    let inferred_kind = kind.unwrap_or_else(|| {
        if url.contains("github.com") && url.contains("/pull/") {
            "github_pr"
        } else if url.contains("gitlab") && url.contains("merge_requests") {
            "gitlab_mr"
        } else {
            "url"
        }
    });
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"INSERT INTO "IssueLink" ("id", "issueId", "kind", "url", "title", "createdAt") VALUES (?, ?, ?, ?, ?, ?)"#,
    )
    .bind(&id)
    .bind(&issue.id)
    .bind(inferred_kind)
    .bind(url)
    .bind(title.unwrap_or(url))
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "kind": inferred_kind, "url": url, "title": title.unwrap_or(url) }))
}
