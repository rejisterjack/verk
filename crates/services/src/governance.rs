use serde_json::{Value, json};
use sqlx::PgConnection;
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

use crate::issues::{UpdateIssueInput, get_issue};

// --- Approval Policies & Change Proposals ---

fn issue_update_from_proposal(
    payload: &Value,
    base_revision: i64,
) -> DomainResult<(String, UpdateIssueInput)> {
    let issue_id = payload
        .get("issueId")
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| DomainError::validation("issue.update payload requires issueId"))?;
    let mut changes = payload
        .get("changes")
        .cloned()
        .unwrap_or_else(|| payload.clone());
    let object = changes
        .as_object_mut()
        .ok_or_else(|| DomainError::validation("issue.update changes must be an object"))?;
    object.remove("issueId");
    object.remove("baseRevision");
    if object.is_empty() {
        return Err(DomainError::validation(
            "issue.update requires at least one changed field",
        ));
    }
    const ALLOWED_FIELDS: &[&str] = &[
        "title",
        "description",
        "status",
        "workflowStatusId",
        "priority",
        "priorityValue",
        "estimate",
        "dueDate",
        "startDate",
        "visibility",
        "order",
        "assigneeId",
        "cycleId",
        "projectId",
        "parentId",
        "labelIds",
    ];
    if let Some(field) = object
        .keys()
        .find(|field| !ALLOWED_FIELDS.contains(&field.as_str()))
    {
        return Err(DomainError::validation(format!(
            "Unsupported issue update field: {field}"
        )));
    }
    let mut input: UpdateIssueInput = serde_json::from_value(changes)
        .map_err(|error| DomainError::validation(format!("Invalid issue update: {error}")))?;
    input.revision = Some(base_revision);
    Ok((issue_id.to_string(), input))
}

pub async fn list_proposals(
    db: &Database,
    actor: &TeamActor,
    status_filter: Option<&str>,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    // Filter before LIMIT so private proposals cannot obscure the review queue.
    // Older clients could submit an issue key as well as the canonical ID.
    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<i64>,
        Option<String>,
        i64,
        i64,
        String,
        i64,Option<String>,
    )> = sqlx::query_as(
        r#"
        SELECT p."id",p."kind",p."status",p."reason",p."payload",p."baseRevision",
               p."lastError",p."createdAt",i."number",i."title",i."revision",p."proposedById"
        FROM "ChangeProposal" p
        JOIN "Issue" i ON i."teamId"=p."teamId"
            AND (p."payload"::jsonb->>'issueId') IN (i."id", $1 || '-' || i."number")
        WHERE NOT EXISTS(SELECT 1 FROM "IssueDeletion" x WHERE x."issueId"=i.id AND x."purgedAt" IS NULL) AND p."workspaceId"=$2 AND p."teamId"=$3 AND p."kind"='issue.update'
          AND ($4::text IS NULL OR p."status"=upper($5))
          AND (i."visibility"='TEAM' OR $6 OR i."creatorId"=$7 OR i."assigneeId"=$8)
        ORDER BY p."createdAt" DESC, p."id" LIMIT 100
        "#,
    )
    .bind(&actor.team_key)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(status_filter)
    .bind(status_filter)
    .bind(actor.role >= Role::Admin)
    .bind(&actor.principal.user_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|_| DomainError::Internal("Could not load change proposals".into()))?;

    let solo_owner = is_solo_owner_session_db(db, actor).await?;
    let mut proposals=rows.into_iter().map(
        |(id, kind, status, reason, payload, base_revision, last_error, created, number, title, revision,author)| {
            let own = author.as_ref() == Some(&actor.principal.user_id);
            let can_approve = actor.role.satisfies(Role::Admin)
                && actor.principal.via == verk_domain::AuthVia::Session
                && (!own || solo_owner);
            json!({
                "id": id, "kind": kind, "own": own, "canApprove": can_approve, "status": status, "reason": reason,
                "payload": serde_json::from_str::<Value>(&payload).unwrap_or(Value::Null),
                "baseRevision": base_revision, "lastError": last_error, "createdAt": ms_to_iso(created),
                "issue": { "identifier": format!("{}-{number}",actor.team_key), "title": title, "revision": revision }
            })
        }).collect::<Vec<_>>();
    if actor.principal.via == verk_domain::AuthVia::Session {
        let additional:Vec<(String,String,String,Option<String>,String,i64,i64,String,i64,String,Option<String>)>=sqlx::query_as(r#"
            SELECT p.id,p.kind,p.status,p.reason,p.payload,p."baseRevision",p."createdAt",
              coalesce(d.title,j.name),coalesce(d.revision,j.revision),coalesce(d.id,j.id),p."proposedById"
            FROM "ChangeProposal" p
            LEFT JOIN "Document" d ON p.kind='document.update' AND d."teamId"=p."teamId" AND d."workspaceId"=p."workspaceId"
              AND d.id=(p.payload::jsonb->>'documentId') AND d."archivedAt" IS NULL
            LEFT JOIN "Project" j ON p.kind='project.update' AND j."teamId"=p."teamId"
              AND j.id=(p.payload::jsonb->>'projectId') AND j."archivedAt" IS NULL
            WHERE p."workspaceId"=$1 AND p."teamId"=$2 AND ($3::text IS NULL OR p.status=upper($4))
              AND p."baseRevision" IS NOT NULL AND (d.id IS NOT NULL OR j.id IS NOT NULL)
            ORDER BY p."createdAt" DESC,p.id LIMIT 100
        "#).bind(&actor.workspace_id).bind(&actor.team_id).bind(status_filter).bind(status_filter)
          .fetch_all(db.reader()).await.map_err(proposal_storage)?;
        for (id, kind, status, reason, raw, base, created, title, revision, target, author) in
            additional
        {
            if kind == "document.update"
                && crate::knowledge::require_document_capability(
                    db,
                    actor,
                    &target,
                    crate::knowledge::KnowledgeCapability::Edit,
                )
                .await
                .is_err()
            {
                continue;
            }
            let own = author.as_ref() == Some(&actor.principal.user_id);
            let can_approve = actor.role.satisfies(Role::Admin)
                && actor.principal.via == verk_domain::AuthVia::Session
                && (!own || solo_owner);
            proposals.push(json!({"id":id,"kind":kind,"own":own,"canApprove":can_approve,"status":status,"reason":reason,"baseRevision":base,"createdAt":ms_to_iso(created),
                "payload":serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null),
                "target":{"identifier":if kind=="document.update"{"Document"}else{"Project"},"title":title,"revision":revision}}));
        }
    }
    proposals.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
    proposals.truncate(100);
    Ok(proposals)
}

fn proposal_storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Could not persist proposal".into())
}

/// Returns true iff `actor` is an interactive human OWNER session and the team has no other active
/// non-disabled ADMIN or OWNER who could serve as a second reviewer (solo-developer mode).
/// API keys, OAuth bearers, and service accounts NEVER satisfy this check.
pub(crate) async fn is_solo_owner_session_conn(
    conn: &mut sqlx::PgConnection,
    actor: &TeamActor,
) -> DomainResult<bool> {
    if actor.role != Role::Owner || actor.principal.via != verk_domain::AuthVia::Session {
        return Ok(false);
    }
    let admin_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM "Membership" m
        JOIN "User" u ON u."id" = m."userId"
        WHERE m."teamId" = $1 AND m."role" IN ('OWNER', 'ADMIN') AND u."disabled" = 0
        "#,
    )
    .bind(&actor.team_id)
    .fetch_one(conn)
    .await
    .map_err(proposal_storage)?;
    Ok(admin_count == 1)
}

pub(crate) async fn is_solo_owner_session_db(
    db: &Database,
    actor: &TeamActor,
) -> DomainResult<bool> {
    if actor.role != Role::Owner || actor.principal.via != verk_domain::AuthVia::Session {
        return Ok(false);
    }
    let admin_count: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM "Membership" m
        JOIN "User" u ON u."id" = m."userId"
        WHERE m."teamId" = $1 AND m."role" IN ('OWNER', 'ADMIN') AND u."disabled" = 0
        "#,
    )
    .bind(&actor.team_id)
    .fetch_one(db.reader())
    .await
    .map_err(proposal_storage)?;
    Ok(admin_count == 1)
}

fn target_patch<'a>(kind: &str, payload: &'a Value) -> DomainResult<(&'a str, &'a Value)> {
    let (key, allowed): (&str, &[&str]) = match kind {
        "project.update" => (
            "projectId",
            &["name", "summary", "targetDate", "status", "statusId"],
        ),
        "document.update" => ("documentId", &["title", "body"]),
        _ => return Err(DomainError::validation("Unsupported proposal kind")),
    };
    let id = payload[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| DomainError::validation("A target ID is required"))?;
    let changes = &payload["changes"];
    let fields = changes
        .as_object()
        .filter(|c| !c.is_empty())
        .ok_or_else(|| DomainError::validation("Specify the proposed changes"))?;
    for (field, value) in fields {
        if !allowed.contains(&field.as_str())
            || !(value.is_string() || (field == "targetDate" && value.is_null()))
            || (matches!(field.as_str(), "name" | "title")
                && value.as_str().is_none_or(|s| s.trim().is_empty()))
        {
            return Err(DomainError::validation(
                "Unsupported change for this target",
            ));
        }
    }
    Ok((id, changes))
}

pub async fn create_proposal(
    db: &Database,
    actor: &TeamActor,
    kind: &str,
    payload: Value,
    reason: Option<&str>,
    base_revision: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let base_revision = base_revision
        .or_else(|| payload["baseRevision"].as_i64())
        .ok_or_else(|| DomainError::validation("A base revision is required"))?;
    let mut payload = payload;
    let actual = if kind == "issue.update" {
        let (id, _) = issue_update_from_proposal(&payload, base_revision)?;
        let issue = get_issue(db, actor, &id).await?;
        if issue.archived_at.is_some() {
            return Err(DomainError::validation(
                "Restore the issue before proposing an update",
            ));
        }
        payload["issueId"] = json!(issue.id);
        issue.revision
    } else {
        if actor.principal.via != verk_domain::AuthVia::Session {
            return Err(DomainError::forbidden(
                "Sign in to propose project or document changes",
            ));
        }
        let (target, changes) = target_patch(kind, &payload)?;
        let (key, sql) = if kind == "document.update" {
            crate::knowledge::require_document_capability(
                db,
                actor,
                target,
                crate::knowledge::KnowledgeCapability::Edit,
            )
            .await?;
            (
                "documentId",
                r#"SELECT revision FROM "Document" WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#,
            )
        } else {
            (
                "projectId",
                r#"SELECT revision FROM "Project" WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#,
            )
        };
        let rev: i64 = sqlx::query_scalar(sql)
            .bind(target)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(proposal_storage)?
            .ok_or_else(|| DomainError::not_found("Target unavailable"))?;
        payload = json!({(key):target,"changes":changes});
        rev
    };
    if actual != base_revision {
        return Err(DomainError::conflict("Target has changed", Some(actual)));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "ChangeProposal"
            ("id", "workspaceId", "teamId", "proposedById", "kind", "payload", "status",
             "reason", "baseRevision", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, 'PENDING', $7, $8, $9, $10)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(kind)
    .bind(payload.to_string())
    .bind(reason)
    .bind(base_revision)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "proposal.created",
        "ChangeProposal",
        &id,
        kind,
    )
    .await?;
    tx.commit().await?;
    Ok(json!({
        "id": id,
        "kind": kind,
        "status": "PENDING",
        "baseRevision": base_revision,
        "createdAt": ms_to_iso(now),
    }))
}

pub async fn review_proposal(
    db: &Database,
    actor: &TeamActor,
    proposal_id: &str,
    decision: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Admin)?;
    let approve = match decision.to_uppercase().as_str() {
        "APPROVE" | "APPROVED" => true,
        "REJECT" | "REJECTED" => false,
        _ => {
            return Err(DomainError::validation(
                "Decision must be APPROVED or REJECTED",
            ));
        }
    };
    if actor.principal.via != verk_domain::AuthVia::Session {
        return Err(DomainError::forbidden(
            "A signed-in administrator must review changes",
        ));
    }
    let mut tx = db.begin_write().await?;
    let (kind,raw,revision,status,author,reviewer):(String,String,Option<i64>,String,Option<String>,Option<String>)=sqlx::query_as(
        r#"SELECT kind,payload,"baseRevision",status,"proposedById","reviewedById" FROM "ChangeProposal" WHERE id=$1 AND "workspaceId"=$2 AND "teamId"=$3"#)
        .bind(proposal_id).bind(&actor.workspace_id).bind(&actor.team_id)
        .fetch_optional(tx.conn()).await.map_err(proposal_storage)?.ok_or_else(||DomainError::not_found("Proposal not found"))?;
    if approve
        && author.as_ref() == Some(&actor.principal.user_id)
        && !is_solo_owner_session_conn(tx.conn(), actor).await?
    {
        return Err(DomainError::forbidden(
            "Another administrator must approve this change",
        ));
    }
    let outcome = if approve { "APPLIED" } else { "REJECTED" };
    if status == outcome && reviewer.as_ref() == Some(&actor.principal.user_id) {
        tx.commit().await?;
        return Ok(json!({"id":proposal_id,"status":status,"replayed":true}));
    }
    if status != "PENDING" {
        return Err(DomainError::conflict("Decision already recorded", None));
    }
    let mut event = None;
    let mut target = String::new();
    if approve {
        let author = author.ok_or_else(|| DomainError::forbidden("Proposer unavailable"))?;
        let (role,email,name):(String,String,Option<String>)=sqlx::query_as(
            r#"SELECT m.role,u.email,u.name FROM "Membership" m JOIN "User" u ON m."userId"=u.id AND u.disabled=0 WHERE m."teamId"=$1 AND m."userId"=$2 AND m.role<>'GUEST'"#)
            .bind(&actor.team_id).bind(&author).fetch_optional(tx.conn()).await.map_err(proposal_storage)?
            .ok_or_else(||DomainError::forbidden("Proposer is no longer an active member"))?;
        let mut proposer = actor.clone();
        proposer.role = role.parse()?;
        proposer.principal.user_id = author;
        proposer.principal.email = email;
        proposer.principal.name = name;
        let payload: Value =
            serde_json::from_str(&raw).map_err(|_| DomainError::validation("Invalid proposal"))?;
        let base = revision.ok_or_else(|| DomainError::validation("Missing base revision"))?;
        if kind == "issue.update" {
            let (id, changes) = issue_update_from_proposal(&payload, base)?;
            event = Some(
                crate::issues::apply_proposal_tx(&mut tx, &proposer, actor, &id, changes).await?,
            );
            target = id;
        } else {
            let (id, changes) = target_patch(&kind, &payload)?;
            target = id.to_owned();
            if kind == "document.update" {
                if crate::knowledge::document_capability_on(tx.conn(), &proposer, id).await?
                    < crate::knowledge::KnowledgeCapability::Edit
                {
                    return Err(DomainError::forbidden("Proposer no longer has edit access"));
                }
                crate::knowledge::write_document_tx(
                    &mut tx,
                    actor,
                    id,
                    changes["title"].as_str(),
                    changes["body"].as_str(),
                    Some(base),
                    None,
                    None,
                )
                .await?;
            } else {
                crate::planning::update_project_tx(&mut tx, actor, id, changes.clone(), Some(base))
                    .await?;
            }
        }
    }
    let now = now_ms();
    let changed=sqlx::query(r#"UPDATE "ChangeProposal" SET status=$1,"reviewedById"=$2,"reviewedAt"=$3,"updatedAt"=$4,"appliedAt"=$5
        WHERE id=$6 AND "teamId"=$7 AND "workspaceId"=$8 AND status='PENDING' AND EXISTS(
          SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" AND u.disabled=0 WHERE m."teamId"="ChangeProposal"."teamId" AND m."userId"=$9 AND m.role IN ('ADMIN','OWNER'))"#)
        .bind(outcome).bind(&actor.principal.user_id).bind(now).bind(now).bind(approve.then_some(now)).bind(proposal_id)
        .bind(&actor.team_id).bind(&actor.workspace_id).bind(&actor.principal.user_id).execute(tx.conn()).await.map_err(proposal_storage)?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::forbidden("Review permission no longer active"));
    }
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        if approve {
            "proposal.applied"
        } else {
            "proposal.rejected"
        },
        "ChangeProposal",
        proposal_id,
        &format!("{kind} {target}"),
    )
    .await?;
    tx.commit().await?;
    if let Some(event) = event {
        crate::events::dispatch_domain_event(db, false, &event).await;
    }
    Ok(json!({"id":proposal_id,"status":outcome}))
}

const DEFAULT_IMPORT_RUN_RETENTION_DAYS: i64 = 180;
const MAX_IMPORT_RUNS_PER_SWEEP: i64 = 500;

fn import_run_retention_days(retention: Option<&str>) -> i64 {
    retention
        .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
        .and_then(|value| value.get("importRuns").and_then(Value::as_i64))
        .filter(|days| (1..=3650).contains(days))
        .unwrap_or(DEFAULT_IMPORT_RUN_RETENTION_DAYS)
}

async fn prune_finished_import_runs(
    conn: &mut PgConnection,
    workspace_id: Option<&str>,
    cutoff: i64,
) -> DomainResult<u64> {
    let result = sqlx::query(
        r#"
        DELETE FROM "ImportRun"
        WHERE "id" IN (
            SELECT r."id"
            FROM "ImportRun" r
            JOIN "Team" t ON t."id" = r."teamId"
            WHERE (
                ($1::text IS NOT NULL AND t."workspaceId" = $2)
                OR
                ($3::text IS NULL AND NOT EXISTS (
                    SELECT 1 FROM "WorkspaceControl" c
                    WHERE c."workspaceId" = t."workspaceId"
                ))
            )
              AND r."status" IN ('failed', 'partial', 'completed', 'cancelled')
              AND COALESCE(r."finishedAt", r."updatedAt") < $4
              AND r."updatedAt" < $5
              AND NOT EXISTS (SELECT 1 FROM "ImportCheckpoint" c WHERE c."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "ImportManifest" m WHERE m."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "DeferredEdge" d WHERE d."runId" = r."id")
              AND NOT EXISTS (SELECT 1 FROM "ReconciliationItem" i WHERE i."runId" = r."id")
            ORDER BY r."updatedAt" ASC
            LIMIT $6
        )
        "#,
    )
    .bind(workspace_id)
    .bind(workspace_id)
    .bind(workspace_id)
    .bind(cutoff)
    .bind(cutoff)
    .bind(MAX_IMPORT_RUNS_PER_SWEEP)
    .execute(conn)
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(result.rows_affected())
}

/// Enforces import-run retention without touching workspaces under a future recovery hold.
/// Runs referenced by a checkpoint, manifest, deferred edge, or reconciliation item are retained.
pub async fn enforce_retention(db: &Database, now: i64) -> DomainResult<Value> {
    let controls: Vec<(String, Option<String>, Option<i64>)> = sqlx::query_as(
        r#"SELECT "workspaceId", "retention", "recoveryHoldUntil" FROM "WorkspaceControl""#,
    )
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let mut held_workspaces = 0_u64;
    let mut pruned_import_runs = 0_u64;
    let mut tx = db.begin_write().await?;
    for (workspace_id, retention, recovery_hold_until) in controls {
        if recovery_hold_until.is_some_and(|until| until > now) {
            held_workspaces += 1;
            continue;
        }
        let days = import_run_retention_days(retention.as_deref());
        let cutoff = now - days * 86_400_000;
        pruned_import_runs +=
            prune_finished_import_runs(tx.conn(), Some(&workspace_id), cutoff).await?;
    }
    let default_cutoff = now - DEFAULT_IMPORT_RUN_RETENTION_DAYS * 86_400_000;
    pruned_import_runs += prune_finished_import_runs(tx.conn(), None, default_cutoff).await?;
    tx.commit().await?;

    Ok(json!({
        "prunedImportRuns": pruned_import_runs,
        "heldWorkspaces": held_workspaces,
    }))
}

// --- Insight Reports & Dashboards ---

pub async fn list_insight_reports(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "measure", "dimension", "filter", "createdAt"
        FROM "InsightReport"
        WHERE "teamId" = $1 AND ("shared" = 1 OR "ownerId" = $2)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, measure, dimension, filter, created)| {
            json!({
                "id": id, "name": name, "measure": measure,
                "dimension": dimension, "filter": filter, "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

pub async fn create_insight_report(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    measure: &str,
    dimension: &str,
    filter: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    crate::dashboards::validate(name, measure, dimension, filter.unwrap_or_default())?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "InsightReport"
            ("id", "teamId", "ownerId", "name", "measure", "dimension", "filter", "shared", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, 1, $8, $9)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(measure)
    .bind(dimension)
    .bind(filter.unwrap_or(""))
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "measure": measure, "dimension": dimension }))
}

pub async fn list_dashboards(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, i64, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "shared", "createdAt"
        FROM "Dashboard"
        WHERE "teamId" = $1 AND ("shared" = 1 OR "ownerId" = $2)
        ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, shared, created)| {
            json!({ "id": id, "name": name, "shared": shared != 0, "createdAt": ms_to_iso(created) })
        })
        .collect())
}

pub async fn create_dashboard(db: &Database, actor: &TeamActor, name: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    if name.trim().is_empty() || name.len() > 160 {
        return Err(DomainError::validation("Choose a dashboard name"));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Dashboard" ("id", "teamId", "ownerId", "name", "shared", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, 1, $5, $6)
        "#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(name.trim())
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(json!({ "id": id, "name": name.trim(), "shared": true }))
}
