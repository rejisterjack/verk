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
        WHERE m."teamId" = $1 AND m."userId" = $2 AND t."workspaceId" = $3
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
        UPDATE "Team" SET "issueCounter" = "issueCounter" + 1, "updatedAt" = $1
        WHERE "id" = $2 RETURNING "issueCounter"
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
        INSERT INTO "IssueNumberAlias" ("teamId", "number", "issueId", "movedAt")
        VALUES ($1, $2, $3, $4) ON CONFLICT ("teamId","number") DO UPDATE SET "issueId"=EXCLUDED."issueId","movedAt"=EXCLUDED."movedAt""#,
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
        r#"SELECT "id" FROM "WorkflowStatus" WHERE "teamId" = $1 AND "type"=$2 ORDER BY "isDefault" DESC, "position" ASC LIMIT 1"#,
    )
    .bind(target_team_id)
    .bind(issue.status.parse::<verk_domain::IssueStatus>()?.default_workflow_type().as_str())
    .fetch_optional(tx.conn())
    .await.map_err(|e| DomainError::Internal(e.to_string()))?;

    sqlx::query(
        r#"
        UPDATE "Issue"
        SET "teamId" = $1, "number" = $2, "workflowStatusId" = $3, "cycleId" = NULL,
            "projectId" = NULL, "milestoneId" = NULL, "triageElapsedHours" = 0, "triageEscalatedAt" = NULL,
            "triageSnoozedAt" = NULL, "revision" = "revision" + 1, "updatedAt" = $4
        WHERE "id" = $5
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
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, i64, String, i64, i64, bool)> = sqlx::query_as(
        r#"
        SELECT i."id", i."number", i."title", d."deletedAt",i.revision,d."wasArchived"<>0
        FROM "IssueDeletion" d
        JOIN "Issue" i ON i."id" = d."issueId"
        WHERE d."teamId" = $1 AND d."purgedAt" IS NULL AND d."teamId"=i."teamId"
          AND (i.visibility<>'RESTRICTED' OR $2 OR $3 IN (i."creatorId",i."assigneeId"))
        ORDER BY d."deletedAt" DESC
        LIMIT 100
        "#,
    )
    .bind(&actor.team_id)
    .bind(actor.role.satisfies(Role::Admin))
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, deleted_at, revision, archived)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "deletedAt": ms_to_iso(deleted_at),"revision":revision,"wasArchived":archived,
            })
        })
        .collect())
}

pub async fn recover_deleted_issue(
    db: &Database,
    actor: &TeamActor,
    issue_id: &str,
) -> DomainResult<()> {
    crate::issues::recover_tombstone(db, actor, issue_id, None, false).await
}

// --- Comment edit / delete / resolve ---

async fn comment_issue(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
) -> DomainResult<crate::issues::IssueDto> {
    actor.principal.require_scope("issues:write")?;
    let issue_id: String = sqlx::query_scalar(r#"SELECT "issueId" FROM "Comment" WHERE id=$1"#)
        .bind(comment_id)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .ok_or_else(|| DomainError::not_found("Comment not found"))?;
    get_issue(db, actor, &issue_id).await
}

/// Only an interactive member can promote discussion into a pinned decision.
/// Require the exact version they saw, even if the comment author is an agent.
pub async fn set_comment_decision(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
    pinned: bool,
    updated_at: i64,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    if actor.principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden("Sign in to mark a decision"));
    }
    let issue = comment_issue(db, actor, comment_id).await?;
    let mut tx = db.begin_write().await?;
    // A changed requirement invalidates a pending submission. Lock the issue
    // first, in the same order as claim and review transactions.
    let revision: i64 = sqlx::query_scalar(
        r#"UPDATE "Issue" SET revision=revision+1,"updatedAt"=$1
            WHERE id=$2 AND "teamId"=$3 AND revision=$4 AND "archivedAt" IS NULL
              AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" WHERE "issueId"=$2 AND "purgedAt" IS NULL)
            RETURNING revision"#,
    )
    .bind(now_ms())
    .bind(&issue.id)
    .bind(&actor.team_id)
    .bind(issue.revision)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::conflict("Issue changed. Refresh and check the latest requirements.", None))?;
    let changed: i64 = sqlx::query_scalar(
        r#"UPDATE "Comment" SET "isDecision"=$1, "updatedAt"=GREATEST($2,"updatedAt"+1)
           WHERE "id"=$3 AND "issueId"=$4 AND "updatedAt"=$5 AND "isDecision"<>$1
           RETURNING "updatedAt""#,
    )
    .bind(i64::from(pinned))
    .bind(now_ms())
    .bind(comment_id)
    .bind(&issue.id)
    .bind(updated_at)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| {
        DomainError::conflict(
            "Comment changed. Check the latest text and try again.",
            None,
        )
    })?;
    sqlx::query(
        r#"INSERT INTO "IssueActivity" (id,"issueId","actorId",field,"toValue","createdAt")
           VALUES ($1,$2,$3,'decision',$4,$5)"#,
    )
    .bind(new_id())
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .bind(if pinned { "Pinned" } else { "Unpinned" })
    .bind(changed)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(
        json!({"id":comment_id, "issueId":issue.id, "revision":revision,"isDecision":pinned,"updatedAt":ms_to_iso(changed)}),
    )
}

pub async fn recent_decisions(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String,String,i64,String,String,i64)> = sqlx::query_as(
        r#"SELECT c.id,i.id,i.number,i.title,left(c.body,1200),c."updatedAt"
           FROM "Comment" c JOIN "Issue" i ON i.id=c."issueId"
           WHERE c."isDecision"=1 AND i."teamId"=$1 AND i."archivedAt" IS NULL
             AND (i.visibility <> 'RESTRICTED' OR $2 OR i."creatorId"=$3 OR i."assigneeId"=$3)
             AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
           ORDER BY c."updatedAt" DESC,c.id LIMIT 25"#,
    )
    .bind(&actor.team_id)
    .bind(actor.role >= Role::Admin)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows.into_iter().map(|(id,issue_id,number,title,body,updated)| json!({
        "id":id, "issueId":issue_id, "identifier":verk_domain::format_issue_key(&actor.team_key, number),
        "title":title,"body":body,"updatedAt":ms_to_iso(updated)
    })).collect())
}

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
    let issue = comment_issue(db, actor, comment_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    crate::issues::guard_issue_tx(&mut tx, &issue.id, &actor.team_id, issue.revision).await?;
    let res = sqlx::query(
        r#"
        UPDATE "Comment"
        SET "body" = $1, "editedAt" = $2, "updatedAt" = GREATEST($3,"updatedAt"+1)
        WHERE "id" = $4 AND ("authorId" = $5 OR $6 >= 2) AND "isDecision"=0 AND "issueId"=$7
        "#,
    )
    .bind(clean)
    .bind(now)
    .bind(now)
    .bind(comment_id)
    .bind(&actor.principal.user_id)
    .bind(actor.role.rank() as i64)
    .bind(&issue.id)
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
    let issue = comment_issue(db, actor, comment_id).await?;
    let mut tx = db.begin_write().await?;
    crate::issues::guard_issue_tx(&mut tx, &issue.id, &actor.team_id, issue.revision).await?;
    let res =
        sqlx::query(r#"DELETE FROM "Comment" WHERE "id" = $1 AND ("authorId" = $2 OR $3 >= 2) AND "isDecision"=0 AND "issueId"=$4"#)
            .bind(comment_id)
            .bind(&actor.principal.user_id)
            .bind(actor.role.rank() as i64)
            .bind(&issue.id)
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
    let issue = comment_issue(db, actor, comment_id).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    crate::issues::guard_issue_tx(&mut tx, &issue.id, &actor.team_id, issue.revision).await?;
    sqlx::query(
        r#"UPDATE "Comment" SET "resolvedAt" = $1, "resolvingUserId" = $2, "updatedAt" = GREATEST($3,"updatedAt"+1) WHERE "id" = $4 AND "issueId"=$5"#,
    )
    .bind(resolved.then_some(now))
    .bind(resolved.then_some(actor.principal.user_id.as_str()))
    .bind(now)
    .bind(comment_id)
    .bind(&issue.id)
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
            r#"UPDATE "Label" SET "name" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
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
            r#"UPDATE "Label" SET "color" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#,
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
        sqlx::query(r#"UPDATE "Label" SET "retiredAt" = $1, "updatedAt" = $2 WHERE "id" = $3 AND "teamId" = $4"#)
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
            FROM "IssueTemplate" WHERE "teamId" = $1 ORDER BY "name" ASC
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
        VALUES ($1, $2, $3, $4, $5, $6, 'NONE', $7, $8)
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

pub async fn issue_people(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Value> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let people = issue_people_rows(db, &issue, None, actor).await?;
    let subscribed = people
        .iter()
        .any(|p| p["self"] == true && p["watching"] == true);
    Ok(json!({"people":people, "subscribed":subscribed}))
}

async fn issue_people_rows(
    db: &Database,
    issue: &crate::issues::IssueDto,
    cutoff: Option<i64>,
    actor: &TeamActor,
) -> DomainResult<Vec<Value>> {
    let rows: Vec<(
        String,
        Option<String>,
        String,
        String,
        bool,
        bool,
        Option<i64>,
    )> = sqlx::query_as(
        r#"
        WITH participants(uid) AS (
            SELECT "userId" FROM "IssuePresence" WHERE "issueId"=$1 AND "seenAt">=$2
            UNION SELECT "authorId" FROM "Comment" WHERE $2::text IS NULL AND "issueId"=$1
            UNION SELECT "userId" FROM "IssueSubscription" WHERE $2::text IS NULL AND "issueId"=$1
            UNION SELECT $3 WHERE $2::text IS NULL
            UNION SELECT $4 WHERE $2::text IS NULL
        )
        SELECT u.id,u.name,m.role,m."guestProjectIds",
            EXISTS(SELECT 1 FROM "IssueSubscription" s WHERE s."issueId"=$1 AND s."userId"=u.id),
            EXISTS(SELECT 1 FROM "Comment" c WHERE c."issueId"=$1 AND c."authorId"=u.id), p."seenAt"
        FROM participants JOIN "User" u ON u.id=participants.uid
        JOIN "Membership" m ON m."userId"=u.id AND m."teamId"=$5
        LEFT JOIN "IssuePresence" p ON p."issueId"=$1 AND p."userId"=u.id
        WHERE u.disabled=0 ORDER BY lower(u.name),u.id
    "#,
    )
    .bind(&issue.id)
    .bind(cutoff)
    .bind(&issue.creator_id)
    .bind(&issue.assignee_id)
    .bind(&issue.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(rows
        .into_iter()
        .filter_map(|(uid, name, role, projects, watching, commented, seen)| {
            let role: Role = role.parse().ok()?;
            let scope: Vec<String> = if role == Role::Guest {
                serde_json::from_str(&projects).ok()?
            } else {
                Vec::new()
            };
            if !verk_domain::can_see_issue(
                role,
                &uid,
                &scope,
                &issue.visibility,
                issue.project_id.as_deref(),
                &issue.creator_id,
                issue.assignee_id.as_deref(),
            ) {
                return None;
            }
            let mut person = json!({"userId":uid,"name":name,"self":uid==actor.principal.user_id});
            if cutoff.is_some() {
                person["seenAt"] = json!(seen.map(ms_to_iso));
            } else {
                person["watching"] = json!(watching);
                person["creator"] = json!(uid == issue.creator_id);
                person["assignee"] = json!(issue.assignee_id.as_ref() == Some(&uid));
                person["commented"] = json!(commented);
            }
            Some(person)
        })
        .collect())
}

pub async fn set_issue_subscription(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    subscribed: bool,
) -> DomainResult<Value> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let mut tx = db.begin_write().await?;
    actor.principal.require_scope("issues:write")?;
    if subscribed {
        sqlx::query(
            r#"INSERT INTO "IssueSubscription" ("id", "issueId", "userId", "createdAt") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING"#,
        )
        .bind(new_id())
        .bind(&issue.id)
        .bind(&actor.principal.user_id)
        .bind(now_ms())
        .execute(tx.conn())
        .await.map_err(|e| DomainError::Internal(e.to_string()))?;
    } else {
        sqlx::query(r#"DELETE FROM "IssueSubscription" WHERE "issueId" = $1 AND "userId" = $2"#)
            .bind(&issue.id)
            .bind(&actor.principal.user_id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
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
    sqlx::query(
        r#"
        INSERT INTO "IssuePresence" ("issueId", "userId", "seenAt")
        VALUES ($1, $2, $3)
        ON CONFLICT ("issueId", "userId") DO UPDATE SET "seenAt" = excluded."seenAt"
        "#,
    )
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;

    let cutoff = now - 60_000;
    issue_people_rows(db, &issue, Some(cutoff), actor).await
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
        FROM "IssueLink" WHERE "issueId" = $1 ORDER BY "createdAt" DESC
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
    actor.principal.require_scope("issues:write")?;
    let url = url.trim();
    let parsed =
        url::Url::parse(url).map_err(|_| DomainError::validation("Enter a valid web address"))?;
    if !matches!(parsed.scheme(), "http" | "https")
        || !parsed.has_host()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || url.len() > 4096
        || url.chars().any(char::is_control)
    {
        return Err(DomainError::validation(
            "Use an HTTP or HTTPS address without credentials",
        ));
    }
    let url = parsed.as_str();
    let title = title.map(str::trim).filter(|t| !t.is_empty());
    if title.is_some_and(|t| t.chars().count() > 256) {
        return Err(DomainError::validation(
            "Link titles can contain up to 256 characters",
        ));
    }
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
    if sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS(SELECT 1 FROM "IssueLink" WHERE "issueId"=$1 AND url=$2)"#,
    )
    .bind(&issue.id)
    .bind(url)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    {
        return Err(DomainError::validation("This link is already attached"));
    }
    sqlx::query(
        r#"INSERT INTO "IssueLink" ("id", "issueId", "kind", "url", "title", "createdAt") VALUES ($1, $2, $3, $4, $5, $6)"#,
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

pub async fn remove_issue_link(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    link: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:write")?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let mut tx = db.begin_write().await?;
    if sqlx::query(r#"DELETE FROM "IssueLink" WHERE id=$1 AND "issueId"=$2"#)
        .bind(link)
        .bind(&issue.id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .rows_affected()
        == 0
    {
        return Err(DomainError::not_found("Issue link not found"));
    }
    tx.commit().await?;
    Ok(())
}
