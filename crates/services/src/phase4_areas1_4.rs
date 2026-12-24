use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Principal, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    parse_iso_to_ms, sha256_hex,
};

use crate::auth::resolve_workspace_role;
use crate::issues::{CreateIssueInput, create_issue, get_issue};
use crate::jobs::{EnqueueJobInput, enqueue_job};

// ============================================================================
// AREA 1: Complete Teams, Invites, Leave, Delete & Workspace Members/Invites
// ============================================================================

pub async fn accept_team_invite(
    db: &Database,
    principal: &Principal,
    raw_token: &str,
) -> DomainResult<Value> {
    let hash = sha256_hex(raw_token);
    let now = now_ms();
    db.with_write_tx(|conn| {
        let hash = hash.clone();
        let uid = principal.user_id.clone();
        Box::pin(async move {
            let row: Option<(String, String, String, i64, Option<i64>)> = sqlx::query_as(
                r#"SELECT "id","teamId","role","expiresAt","acceptedAt" FROM "Invite" WHERE "tokenHash" = ?"#,
            )
            .bind(&hash)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            let Some((inv_id, team_id, role, expires, accepted)) = row else {
                return Err(DomainError::not_found("Invite not found"));
            };
            if accepted.is_some() || expires <= now {
                return Err(DomainError::forbidden("Invite expired or already accepted"));
            }

            let ws_id: Option<String> =
                sqlx::query_scalar(r#"SELECT "workspaceId" FROM "Team" WHERE "id" = ?"#)
                    .bind(&team_id)
                    .fetch_optional(&mut *conn)
                    .await
                    .ok()
                    .flatten();

            let existing: Option<(String,)> = sqlx::query_as(
                r#"SELECT "id" FROM "Membership" WHERE "teamId" = ? AND "userId" = ?"#,
            )
            .bind(&team_id)
            .bind(&uid)
            .fetch_optional(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;

            if existing.is_none() {
                sqlx::query(
                    r#"
                    INSERT INTO "Membership" ("id","userId","teamId","role","guestProjectIds","createdAt","updatedAt")
                    VALUES (?, ?, ?, ?, '[]', ?, ?)
                    "#,
                )
                .bind(new_id())
                .bind(&uid)
                .bind(&team_id)
                .bind(&role)
                .bind(now)
                .bind(now)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }

            if let Some(ws) = ws_id {
                let ws_exists: Option<(String,)> = sqlx::query_as(
                    r#"SELECT "id" FROM "WorkspaceMember" WHERE "workspaceId" = ? AND "userId" = ?"#,
                )
                .bind(&ws)
                .bind(&uid)
                .fetch_optional(&mut *conn)
                .await
                .ok()
                .flatten();
                if ws_exists.is_none() {
                    let _ = sqlx::query(
                        r#"INSERT INTO "WorkspaceMember" ("id","workspaceId","userId","role","createdAt") VALUES (?,?,?,'MEMBER',?)"#,
                    )
                    .bind(new_id())
                    .bind(&ws)
                    .bind(&uid)
                    .bind(now)
                    .execute(&mut *conn)
                    .await;
                }
            }

            sqlx::query(r#"UPDATE "Invite" SET "acceptedAt" = ? WHERE "id" = ?"#)
                .bind(now)
                .bind(&inv_id)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;

            Ok(json!({ "ok": true, "teamId": team_id, "role": role }))
        })
    })
    .await
}

pub async fn revoke_team_invite(
    db: &Database,
    actor: &TeamActor,
    invite_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    db.with_write_tx(|conn| {
        let iid = invite_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(r#"DELETE FROM "Invite" WHERE "id" = ? AND "teamId" = ?"#)
                .bind(&iid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Invite not found"));
            }
            Ok(())
        })
    })
    .await
}

/// Leaves a team; refuses if the caller is the team's sole remaining OWNER.
pub async fn leave_team(db: &Database, actor: &TeamActor) -> DomainResult<()> {
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        let uid = actor.principal.user_id.clone();
        let is_owner = actor.role == Role::Owner;
        Box::pin(async move {
            if is_owner {
                let owners: (i64,) = sqlx::query_as(
                    r#"SELECT count(*) FROM "Membership" WHERE "teamId" = ? AND "role" = 'OWNER'"#,
                )
                .bind(&tid)
                .fetch_one(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
                if owners.0 <= 1 {
                    return Err(DomainError::validation(
                        "Cannot leave team as the sole remaining OWNER",
                    ));
                }
            }
            sqlx::query(r#"DELETE FROM "Membership" WHERE "teamId" = ? AND "userId" = ?"#)
                .bind(&tid)
                .bind(&uid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(())
        })
    })
    .await
}

pub async fn delete_team(db: &Database, actor: &TeamActor, confirm_slug: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Owner)?;
    if confirm_slug.trim() != actor.team_slug {
        return Err(DomainError::validation(format!(
            "Confirmation must match team slug '{}'",
            actor.team_slug
        )));
    }
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        Box::pin(async move {
            sqlx::query(r#"DELETE FROM "Team" WHERE "id" = ?"#)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(())
        })
    })
    .await
}

pub async fn list_workspace_members(
    db: &Database,
    principal: &Principal,
    workspace_id: &str,
) -> DomainResult<Vec<Value>> {
    let (ws_id, _) =
        resolve_workspace_role(db, &principal.user_id, workspace_id, Role::Guest).await?;
    let rows: Vec<(String, String, String, Option<String>, String, i64)> = sqlx::query_as(
        r#"
        SELECT wm."id", u."id", u."email", u."name", wm."role", wm."createdAt"
        FROM "WorkspaceMember" wm
        JOIN "User" u ON u."id" = wm."userId"
        WHERE wm."workspaceId" = ?
        ORDER BY wm."createdAt" ASC
        "#,
    )
    .bind(&ws_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, uid, email, name, role, created)| {
            json!({
                "id": id, "userId": uid, "email": email, "name": name,
                "role": role, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

// ============================================================================
// AREA 2: Sub-issues, Draft Publish/Delete, Relation/Attachment Delete, Schedules
// ============================================================================

pub async fn list_sub_issues(
    db: &Database,
    actor: &TeamActor,
    parent_ref: &str,
) -> DomainResult<Vec<Value>> {
    let parent = get_issue(db, actor, parent_ref).await?;
    let rows: Vec<(String, i64, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id","number","title","status","priority","revision"
        FROM "Issue"
        WHERE "teamId" = ? AND "parentId" = ? AND "archivedAt" IS NULL
        ORDER BY "order" ASC, "number" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&parent.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, status, priority, rev)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "status": status,
                "priority": priority,
                "revision": rev,
            })
        })
        .collect())
}

pub async fn delete_relation(
    db: &Database,
    actor: &TeamActor,
    relation_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    db.with_write_tx(|conn| {
        let rid = relation_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(
                r#"
                DELETE FROM "IssueRelation"
                WHERE "id" = ? AND "fromIssueId" IN (SELECT "id" FROM "Issue" WHERE "teamId" = ?)
                "#,
            )
            .bind(&rid)
            .bind(&tid)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Relation not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn delete_attachment(
    db: &Database,
    actor: &TeamActor,
    attachment_id: &str,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    db.with_write_tx(|conn| {
        let aid = attachment_id.to_string();
        let tid = actor.team_id.clone();
        Box::pin(async move {
            let res = sqlx::query(
                r#"
                DELETE FROM "Attachment"
                WHERE "id" = ? AND "issueId" IN (SELECT "id" FROM "Issue" WHERE "teamId" = ?)
                "#,
            )
            .bind(&aid)
            .bind(&tid)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if res.rows_affected() == 0 {
                return Err(DomainError::not_found("Attachment not found"));
            }
            Ok(())
        })
    })
    .await
}

pub async fn delete_draft(db: &Database, actor: &TeamActor, draft_id: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    db.with_write_tx(|conn| {
        let did = draft_id.to_string();
        let tid = actor.team_id.clone();
        let uid = actor.principal.user_id.clone();
        Box::pin(async move {
            sqlx::query(
                r#"DELETE FROM "IssueDraft" WHERE "id" = ? AND "teamId" = ? AND "userId" = ?"#,
            )
            .bind(&did)
            .bind(&tid)
            .bind(&uid)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(())
        })
    })
    .await
}

pub async fn publish_draft(
    db: &Database,
    actor: &TeamActor,
    draft_id: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let row: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "title","fields" FROM "IssueDraft" WHERE "id" = ? AND "teamId" = ? AND "userId" = ?"#,
    )
    .bind(draft_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let Some((title, fields_json)) = row else {
        return Err(DomainError::not_found("Draft not found"));
    };
    let fields: Value = serde_json::from_str(&fields_json).unwrap_or_else(|_| json!({}));
    let created = create_issue(
        db,
        actor,
        CreateIssueInput {
            title,
            description: fields
                .get("description")
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned),
            status: fields
                .get("status")
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned),
            priority: fields
                .get("priority")
                .and_then(|v| v.as_str())
                .map(ToOwned::to_owned),
            ..Default::default()
        },
        webhook_allow_private,
    )
    .await?;

    delete_draft(db, actor, draft_id).await?;
    Ok(serde_json::to_value(created).unwrap_or(Value::Null))
}

pub async fn schedule_issue_reminder(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    remind_at_iso: &str,
) -> DomainResult<Value> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let run_at = parse_iso_to_ms(remind_at_iso)
        .ok_or_else(|| DomainError::validation("Invalid remindAt ISO timestamp"))?;
    let job_id = enqueue_job(
        db,
        EnqueueJobInput {
            kind: "issue.remind".to_string(),
            payload: json!({ "issueId": issue.id, "userId": actor.principal.user_id }),
            team_id: Some(actor.team_id.clone()),
            workspace_id: Some(actor.workspace_id.clone()),
            run_at_ms: Some(run_at),
            max_attempts: Some(3),
            dedupe_key: None,
        },
    )
    .await?;
    Ok(json!({ "jobId": job_id, "issueId": issue.id, "remindAt": ms_to_iso(run_at) }))
}

// ============================================================================
// AREA 3: Workflow Update/Reorder/Default + Triage & Status Rules
// ============================================================================

pub async fn update_workflow_status(
    db: &Database,
    actor: &TeamActor,
    status_id: &str,
    name: Option<&str>,
    color: Option<&str>,
    is_default: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    db.with_write_tx(|conn| {
        let sid = status_id.to_string();
        let tid = actor.team_id.clone();
        let name = name.map(|s| s.trim().to_string());
        let color = color.map(ToOwned::to_owned);
        Box::pin(async move {
            if let Some(n) = name.filter(|s| !s.is_empty()) {
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "name" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(&n)
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(c) = color {
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "color" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(&c)
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if is_default == Some(true) {
                sqlx::query(r#"UPDATE "WorkflowStatus" SET "isDefault" = 0 WHERE "teamId" = ?"#)
                    .bind(&tid)
                    .execute(&mut *conn)
                    .await
                    .map_err(|e| DomainError::Internal(e.to_string()))?;
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "isDefault" = 1 WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(&sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(json!({ "id": sid, "ok": true }))
        })
    })
    .await
}

pub async fn reorder_workflow_statuses(
    db: &Database,
    actor: &TeamActor,
    ordered_ids: Vec<String>,
) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    db.with_write_tx(|conn| {
        let tid = actor.team_id.clone();
        Box::pin(async move {
            for (idx, sid) in ordered_ids.iter().enumerate() {
                sqlx::query(
                    r#"UPDATE "WorkflowStatus" SET "position" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(idx as i64)
                .bind(sid)
                .bind(&tid)
                .execute(&mut *conn)
                .await
                .map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(())
        })
    })
    .await
}

pub async fn list_triage_rules(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT "id","titleContains","priority","setAssigneeId","setStatus"
        FROM "TriageRule" WHERE "teamId" = ? ORDER BY "position" ASC
        "#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, contains, prio, assignee, status)| {
            json!({
                "id": id, "titleContains": contains, "priority": prio,
                "setAssigneeId": assignee, "setStatus": status,
            })
        })
        .collect())
}

pub async fn create_triage_rule(
    db: &Database,
    actor: &TeamActor,
    title_contains: &str,
    set_status: Option<&str>,
    set_assignee_id: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let id = new_id();
    let now = now_ms();
    db.with_write_tx(|conn| {
        let id = id.clone();
        let tid = actor.team_id.clone();
        let contains = title_contains.trim().to_string();
        let status = set_status.map(|s| s.to_uppercase());
        let assignee = set_assignee_id.map(ToOwned::to_owned);
        Box::pin(async move {
            sqlx::query(
                r#"
                INSERT INTO "TriageRule"
                    ("id","teamId","titleContains","setStatus","setAssigneeId","createdAt")
                VALUES (?, ?, ?, ?, ?, ?)
                "#,
            )
            .bind(&id)
            .bind(&tid)
            .bind(&contains)
            .bind(&status)
            .bind(&assignee)
            .bind(now)
            .execute(&mut *conn)
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            Ok(json!({ "id": id, "titleContains": contains, "setStatus": status }))
        })
    })
    .await
}

// ============================================================================
// AREA 4: My Issues, Saved View Update & Search Reindex
// ============================================================================

pub async fn list_my_issues(
    db: &Database,
    actor: &TeamActor,
    tab: &str,
) -> DomainResult<Vec<Value>> {
    let sql = match tab {
        "created" => {
            r#"
            SELECT "id","number","title","status","priority","revision","updatedAt"
            FROM "Issue"
            WHERE "teamId" = ? AND "creatorId" = ? AND "archivedAt" IS NULL
            ORDER BY "updatedAt" DESC LIMIT 100
            "#
        }
        "subscribed" => {
            r#"
            SELECT i."id",i."number",i."title",i."status",i."priority",i."revision",i."updatedAt"
            FROM "Issue" i
            JOIN "IssueSubscription" s ON s."issueId" = i."id"
            WHERE i."teamId" = ? AND s."userId" = ? AND i."archivedAt" IS NULL
            ORDER BY i."updatedAt" DESC LIMIT 100
            "#
        }
        _ => {
            r#"
            SELECT "id","number","title","status","priority","revision","updatedAt"
            FROM "Issue"
            WHERE "teamId" = ? AND "assigneeId" = ? AND "archivedAt" IS NULL
            ORDER BY "updatedAt" DESC LIMIT 100
            "#
        }
    };

    let rows: Vec<(String, i64, String, String, String, i64, i64)> = sqlx::query_as(sql)
        .bind(&actor.team_id)
        .bind(&actor.principal.user_id)
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, num, title, status, priority, rev, updated)| {
            json!({
                "id": id,
                "number": num,
                "identifier": format!("{}-{num}", actor.team_key),
                "title": title,
                "status": status,
                "priority": priority,
                "revision": rev,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

pub async fn update_view(
    db: &Database,
    actor: &TeamActor,
    view_id: &str,
    name: Option<&str>,
    filter: Option<Value>,
    pinned: Option<bool>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let now = now_ms();
    db.with_write_tx(|conn| {
        let vid = view_id.to_string();
        let tid = actor.team_id.clone();
        let name = name.map(|s| s.trim().to_string());
        let filter_str = filter.map(|v| v.to_string());
        Box::pin(async move {
            if let Some(n) = name.filter(|s| !s.is_empty()) {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "name" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(&n).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(f) = filter_str {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "filterJson" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(&f).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            if let Some(p) = pinned {
                sqlx::query(
                    r#"UPDATE "SavedView" SET "pinned" = ?, "updatedAt" = ? WHERE "id" = ? AND "teamId" = ?"#,
                )
                .bind(if p { 1 } else { 0 }).bind(now).bind(&vid).bind(&tid)
                .execute(&mut *conn).await.map_err(|e| DomainError::Internal(e.to_string()))?;
            }
            Ok(json!({ "id": vid, "updatedAt": ms_to_iso(now) }))
        })
    })
    .await
}
