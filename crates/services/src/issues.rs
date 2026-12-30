#[path = "issue_lifecycle.rs"]
pub mod lifecycle;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use verk_db::{
    CycleIssueSnapshot, CycleScopeContext, Database, ProgressTarget, TriageClockFields,
    apply_triage_clock_reset, record_cycle_scope_change, record_issue_workflow_change,
    revoke_linked_progress,
};
use verk_domain::{
    DomainError, DomainResult, IssueStatus, Priority, RelationType, Role, TeamActor, assert_role,
    can_see_issue, format_issue_key, ms_to_iso, new_id, now_ms, parse_iso_to_ms,
    parse_issue_identifier,
};

use crate::events::{dispatch_domain_event, record_domain_event_tx};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueDto {
    pub id: String,
    pub team_id: String,
    pub number: i64,
    pub identifier: String,
    pub title: String,
    pub description: String,
    pub status: String,
    pub workflow_status_id: Option<String>,
    pub priority: String,
    pub priority_value: i32,
    pub priority_label: String,
    pub estimate: String,
    pub due_date: Option<String>,
    pub start_date: Option<String>,
    pub visibility: String,
    pub order: f64,
    pub revision: i64,
    pub assignee_id: Option<String>,
    pub creator_id: String,
    pub cycle_id: Option<String>,
    pub project_id: Option<String>,
    pub milestone_id: Option<String>,
    pub parent_id: Option<String>,
    pub triage_at: Option<String>,
    pub archived_at: Option<String>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub canceled_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
    pub labels: Vec<Value>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateIssueInput {
    pub title: String,
    pub description: Option<String>,
    pub status: Option<String>,
    pub workflow_status_id: Option<String>,
    pub priority: Option<String>,
    pub priority_value: Option<i32>,
    pub estimate: Option<String>,
    pub due_date: Option<String>,
    pub start_date: Option<String>,
    pub visibility: Option<String>,
    pub assignee_id: Option<String>,
    pub cycle_id: Option<String>,
    pub project_id: Option<String>,
    pub milestone_id: Option<String>,
    pub parent_id: Option<String>,
    pub label_ids: Option<Vec<String>>,
    pub to_triage: Option<bool>,
}

// A missing PATCH field leaves the value alone. Explicit null clears it.
fn nullable_patch<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(d).map(Some)
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateIssueInput {
    pub title: Option<String>,
    pub description: Option<String>,
    pub status: Option<String>,
    pub workflow_status_id: Option<String>,
    pub priority: Option<String>,
    pub priority_value: Option<i32>,
    pub estimate: Option<String>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub due_date: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub start_date: Option<Option<String>>,
    pub visibility: Option<String>,
    pub order: Option<f64>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub assignee_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub cycle_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub project_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub milestone_id: Option<Option<String>>,
    #[serde(default, deserialize_with = "nullable_patch")]
    pub parent_id: Option<Option<String>>,
    pub label_ids: Option<Vec<String>>,
    pub revision: Option<i64>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListIssuesFilter {
    pub workflow_status_id: Option<String>,
    pub title_contains: Option<String>,
    pub title_equals: Option<String>,
    pub parent_id: Option<String>,
    pub roots_only: Option<bool>,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub assignee_id: Option<String>,
    pub project_id: Option<String>,
    pub cycle_id: Option<String>,
    pub include_archived: Option<bool>,
    pub search: Option<String>,
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

#[derive(sqlx::FromRow)]
struct IssueRow {
    id: String,
    #[sqlx(rename = "teamId")]
    team_id: String,
    number: i64,
    title: String,
    description: String,
    status: String,
    #[sqlx(rename = "workflowStatusId")]
    workflow_status_id: Option<String>,
    priority: String,
    estimate: String,
    #[sqlx(rename = "dueDate")]
    due_date: Option<i64>,
    #[sqlx(rename = "startDate")]
    start_date: Option<i64>,
    visibility: String,
    order: f64,
    revision: i64,
    #[sqlx(rename = "assigneeId")]
    assignee_id: Option<String>,
    #[sqlx(rename = "creatorId")]
    creator_id: String,
    #[sqlx(rename = "cycleId")]
    cycle_id: Option<String>,
    #[sqlx(rename = "milestoneId")]
    milestone_id: Option<String>,
    #[sqlx(rename = "projectId")]
    project_id: Option<String>,
    #[sqlx(rename = "parentId")]
    parent_id: Option<String>,
    #[sqlx(rename = "triageAt")]
    triage_at: Option<i64>,
    #[sqlx(rename = "triageElapsedHours")]
    triage_elapsed_hours: f64,
    #[sqlx(rename = "triageEscalatedAt")]
    triage_escalated_at: Option<i64>,
    #[sqlx(rename = "triageSnoozedAt")]
    triage_snoozed_at: Option<i64>,
    #[sqlx(rename = "archivedAt")]
    archived_at: Option<i64>,
    #[sqlx(rename = "startedAt")]
    started_at: Option<i64>,
    #[sqlx(rename = "completedAt")]
    completed_at: Option<i64>,
    #[sqlx(rename = "canceledAt")]
    canceled_at: Option<i64>,
    #[sqlx(rename = "createdAt")]
    created_at: i64,
    #[sqlx(rename = "updatedAt")]
    updated_at: i64,
}

impl IssueRow {
    fn to_cycle_snapshot(&self) -> CycleIssueSnapshot {
        CycleIssueSnapshot {
            id: self.id.clone(),
            team_id: self.team_id.clone(),
            number: self.number,
            cycle_id: self.cycle_id.clone(),
            estimate: self.estimate.clone(),
            status: self.status.clone(),
            assignee_id: self.assignee_id.clone(),
            archived_at: self.archived_at,
            created_at: self.created_at,
            updated_at: self.updated_at,
            started_at: self.started_at,
            completed_at: self.completed_at,
            canceled_at: self.canceled_at,
        }
    }

    fn into_dto(self, team_key: &str, labels: Vec<Value>) -> IssueDto {
        let prio: Priority = self.priority.parse().unwrap_or(Priority::None);
        IssueDto {
            identifier: format_issue_key(team_key, self.number),
            id: self.id,
            team_id: self.team_id,
            number: self.number,
            title: self.title,
            description: self.description,
            status: self.status,
            workflow_status_id: self.workflow_status_id,
            priority: self.priority,
            priority_value: prio.linear_value(),
            priority_label: prio.label().to_string(),
            estimate: self.estimate,
            due_date: self.due_date.map(ms_to_iso),
            start_date: self.start_date.map(ms_to_iso),
            visibility: self.visibility,
            order: self.order,
            revision: self.revision,
            assignee_id: self.assignee_id,
            creator_id: self.creator_id,
            cycle_id: self.cycle_id,
            project_id: self.project_id,
            milestone_id: self.milestone_id,
            parent_id: self.parent_id,
            triage_at: self.triage_at.map(ms_to_iso),
            archived_at: self.archived_at.map(ms_to_iso),
            started_at: self.started_at.map(ms_to_iso),
            completed_at: self.completed_at.map(ms_to_iso),
            canceled_at: self.canceled_at.map(ms_to_iso),
            created_at: ms_to_iso(self.created_at),
            updated_at: ms_to_iso(self.updated_at),
            labels,
        }
    }
}

const ISSUE_SELECT: &str = r#"
    SELECT "id", "teamId", "number", "title", "description", "status", "workflowStatusId",
           "priority", "estimate", "dueDate", "startDate", "visibility", "order", "revision",
           "assigneeId", "creatorId", "cycleId", "projectId", "milestoneId", "parentId", "triageAt",
           "triageElapsedHours", "triageEscalatedAt", "triageSnoozedAt",
           "archivedAt", "startedAt", "completedAt", "canceledAt", "createdAt", "updatedAt"
    FROM "Issue"
"#;

async fn fetch_labels_for_issue(db: &Database, issue_id: &str) -> Vec<Value> {
    let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT l."id", l."name", l."color", l."group"
        FROM "IssueLabel" il
        JOIN "Label" l ON l."id" = il."labelId"
        WHERE il."issueId" = $1
        ORDER BY l."name" ASC
        "#,
    )
    .bind(issue_id)
    .fetch_all(db.reader())
    .await
    .unwrap_or_default();

    rows.into_iter()
        .map(|(id, name, color, group)| {
            serde_json::json!({ "id": id, "name": name, "color": color, "group": group })
        })
        .collect()
}

// Keep connection counts and native pagination under the same visibility predicates.
pub(crate) fn issue_query<'a>(
    base: &str,
    actor: &'a TeamActor,
    filter: &'a ListIssuesFilter,
) -> sqlx::QueryBuilder<'a, sqlx::Postgres> {
    let mut q = sqlx::QueryBuilder::new(base.to_owned());
    q.push(r#" WHERE "teamId"="#)
        .push_bind(&actor.team_id)
        .push(r#" AND id NOT IN (SELECT "issueId" FROM "IssueDeletion" WHERE "purgedAt" IS NULL)"#);
    if !actor.role.satisfies(Role::Admin) {
        q.push(r#" AND (visibility<>'RESTRICTED' OR "creatorId"="#)
            .push_bind(&actor.principal.user_id)
            .push(r#" OR "assigneeId"="#)
            .push_bind(&actor.principal.user_id)
            .push(")");
    }
    if actor.role == Role::Guest && !actor.guest_project_ids.is_empty() {
        q.push(r#" AND "projectId" IN (SELECT jsonb_array_elements_text("#)
            .push_bind(serde_json::json!(actor.guest_project_ids).to_string())
            .push("::jsonb))");
    }
    if filter.roots_only.unwrap_or(false) {
        q.push(r#" AND "parentId" IS NULL"#);
    }
    if !filter.include_archived.unwrap_or(false) {
        q.push(r#" AND "archivedAt" IS NULL"#);
    }
    for (column, value) in [
        ("parentId", &filter.parent_id),
        ("assigneeId", &filter.assignee_id),
        ("cycleId", &filter.cycle_id),
        ("projectId", &filter.project_id),
        ("workflowStatusId", &filter.workflow_status_id),
        ("title", &filter.title_equals),
    ] {
        if let Some(v) = value {
            q.push(" AND \"").push(column).push("\"=").push_bind(v);
        }
    }
    if let Some(v) = &filter.status {
        q.push(" AND status=").push_bind(v.to_uppercase());
    }
    if let Some(v) = &filter.priority {
        q.push(" AND priority=").push_bind(v.to_uppercase());
    }
    if let Some(v) = &filter.title_contains {
        q.push(" AND strpos(lower(title),lower(")
            .push_bind(v)
            .push(")) > 0");
    }
    if let Some(search) = filter.search.as_ref().filter(|s| !s.trim().is_empty()) {
        let pattern = format!("%{}%", search.trim().to_lowercase());
        let number = parse_issue_identifier(search.trim())
            .filter(|(key, _)| {
                key.as_deref()
                    .is_none_or(|k| k.eq_ignore_ascii_case(&actor.team_key))
            })
            .map(|(_, n)| n);
        q.push(" AND (lower(title) LIKE ")
            .push_bind(pattern.clone())
            .push(" OR lower(description) LIKE ")
            .push_bind(pattern)
            .push(" OR number=")
            .push_bind(number)
            .push(")");
    }
    q
}

pub async fn count_filtered_issues(
    db: &Database,
    actor: &TeamActor,
    filter: &ListIssuesFilter,
) -> DomainResult<i64> {
    actor.principal.require_scope("issues:read")?;
    issue_query(r#"SELECT COUNT(*) FROM "Issue""#, actor, filter)
        .build_query_scalar::<i64>()
        .fetch_one(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))
}

pub async fn list_issues(
    db: &Database,
    actor: &TeamActor,
    filter: ListIssuesFilter,
) -> DomainResult<Vec<IssueDto>> {
    actor.principal.require_scope("issues:read")?;
    let mut q = issue_query(ISSUE_SELECT, actor, &filter);
    q.push(r#" ORDER BY "order" ASC, number DESC LIMIT "#)
        .push_bind(filter.limit.unwrap_or(200).clamp(1, 500))
        .push(" OFFSET ")
        .push_bind(filter.offset.unwrap_or(0).max(0));
    let rows = q
        .build_query_as::<IssueRow>()
        .fetch_all(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    if rows.is_empty() {
        return Ok(vec![]);
    }
    let ids = rows.iter().map(|row| row.id.as_str()).collect::<Vec<_>>();
    let labels: Vec<(String, String, String, String, Option<String>)> = sqlx::query_as(
        r#"
        SELECT il."issueId",l.id,l.name,l.color,l."group" FROM "IssueLabel" il
        JOIN "Label" l ON l.id=il."labelId"
        WHERE il."issueId" IN (SELECT value FROM jsonb_array_elements_text($1::jsonb) AS elements(value)) ORDER BY l.name,l.id
    "#,
    )
    .bind(serde_json::json!(ids).to_string())
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let mut by_issue = std::collections::HashMap::<String, Vec<Value>>::new();
    for (issue, id, name, color, group) in labels {
        by_issue
            .entry(issue)
            .or_default()
            .push(serde_json::json!({"id":id,"name":name,"color":color,"group":group}));
    }
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        if !can_see_issue(
            actor.role,
            &actor.principal.user_id,
            &actor.guest_project_ids,
            &row.visibility,
            row.project_id.as_deref(),
            &row.creator_id,
            row.assignee_id.as_deref(),
        ) {
            continue;
        }
        let labels = by_issue.remove(&row.id).unwrap_or_default();
        out.push(row.into_dto(&actor.team_key, labels));
    }
    Ok(out)
}

/// Resolves an issue by ID, number (`42`), or identifier (`ENG-42`) with permission checks.
pub async fn get_issue(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
) -> DomainResult<IssueDto> {
    actor.principal.require_scope("issues:read")?;
    let row = visible_issue_row(db, actor, id_or_ref).await?;
    let labels = fetch_labels_for_issue(db, &row.id).await;
    Ok(row.into_dto(&actor.team_key, labels))
}

async fn visible_issue_row(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
) -> DomainResult<IssueRow> {
    let row = fetch_issue_row(db, &actor.team_id, id_or_ref).await?;
    if sqlx::query_scalar::<_, bool>(
        r#"SELECT EXISTS(SELECT 1 FROM "IssueDeletion" WHERE "issueId"=$1 AND "purgedAt" IS NULL)"#,
    )
    .bind(&row.id)
    .fetch_one(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
        || !can_see_issue(
            actor.role,
            &actor.principal.user_id,
            &actor.guest_project_ids,
            &row.visibility,
            row.project_id.as_deref(),
            &row.creator_id,
            row.assignee_id.as_deref(),
        )
    {
        return Err(DomainError::not_found("Issue not found"));
    }
    Ok(row)
}

pub(crate) async fn guard_issue_tx(
    tx: &mut verk_db::WriteTx,
    id: &str,
    team: &str,
    revision: i64,
) -> DomainResult<CycleIssueSnapshot> {
    let row =
        sqlx::query_as::<_, IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE "id"=$1 AND "teamId"=$2"#))
            .bind(id)
            .bind(team)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .ok_or_else(|| DomainError::not_found("Issue not found"))?;
    if row.revision != revision {
        return Err(DomainError::conflict(
            "Issue changed before this operation",
            Some(row.revision),
        ));
    }
    Ok(row.to_cycle_snapshot())
}

async fn fetch_issue_row(db: &Database, team_id: &str, id_or_ref: &str) -> DomainResult<IssueRow> {
    let by_id: Option<IssueRow> = sqlx::query_as(&format!(
        r#"{ISSUE_SELECT} WHERE "teamId" = $1 AND "id" = $2"#
    ))
    .bind(team_id)
    .bind(id_or_ref)
    .fetch_optional(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if let Some(r) = by_id {
        return Ok(r);
    }

    if let Some((key, num)) = parse_issue_identifier(id_or_ref) {
        if let Some(key) = key {
            let valid: bool = sqlx::query_scalar(
                r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE "id"=$1 AND upper("key")=upper($2))"#,
            )
            .bind(team_id)
            .bind(key)
            .fetch_one(db.reader())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
            if !valid {
                return Err(DomainError::not_found("Issue not found"));
            }
        }
        let by_num: Option<IssueRow> = sqlx::query_as(&format!(
            r#"{ISSUE_SELECT} WHERE "teamId" = $1 AND "number" = $2"#
        ))
        .bind(team_id)
        .bind(num)
        .fetch_optional(db.reader())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if let Some(r) = by_num {
            return Ok(r);
        }
        // Check issue number alias (transferred issues)
        let alias_id: Option<(String,)> = sqlx::query_as(
            r#"SELECT "issueId" FROM "IssueNumberAlias" WHERE "teamId" = $1 AND "number" = $2"#,
        )
        .bind(team_id)
        .bind(num)
        .fetch_optional(db.reader())
        .await
        .ok()
        .flatten();
        if let Some((iid,)) = alias_id
            && let Some(r) = sqlx::query_as::<_, IssueRow>(&format!(
                r#"{ISSUE_SELECT} WHERE "id" = $1 AND "teamId" = $2"#
            ))
            .bind(&iid)
            .bind(team_id)
            .fetch_optional(db.reader())
            .await
            .ok()
            .flatten()
        {
            return Ok(r);
        }
    }

    Err(DomainError::not_found("Issue not found"))
}

/// An explicit column determines coarse status. A coarse-only move picks the
/// team's default column. Both lookups run inside the issue write transaction.
async fn workflow_pair(
    tx: &mut verk_db::WriteTx,
    team_id: &str,
    requested: Option<&str>,
    explicit: Option<String>,
) -> DomainResult<(IssueStatus, Option<String>)> {
    if let Some(id) = explicit {
        let kind: String = sqlx::query_scalar(
            r#"SELECT "type" FROM "WorkflowStatus" WHERE "id"=$1 AND "teamId"=$2"#,
        )
        .bind(&id)
        .bind(team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?
        .ok_or_else(|| DomainError::not_found("Workflow status not found"))?;
        return Ok((
            kind.parse::<verk_domain::WorkflowStatusType>()?
                .coarse_status(),
            Some(id),
        ));
    }
    let status: IssueStatus = requested.unwrap_or("BACKLOG").parse()?;
    let id = sqlx::query_scalar(
        r#"SELECT "id" FROM "WorkflowStatus"
        WHERE "teamId" = $1 AND "type" = $2
        ORDER BY "isDefault" DESC, "position" ASC, "id" ASC LIMIT 1"#,
    )
    .bind(team_id)
    .bind(status.default_workflow_type().as_str())
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok((status, id))
}

pub async fn create_issue(
    db: &Database,
    actor: &TeamActor,
    input: CreateIssueInput,
    webhook_allow_private: bool,
) -> DomainResult<IssueDto> {
    let mut tx = db.begin_write().await?;
    let (issue_id, event) = create_issue_tx(&mut tx, actor, input).await?;
    tx.commit().await?;

    // Dispatch event handlers (search-index, webhooks, notifications, automations last)
    dispatch_domain_event(db, webhook_allow_private, &event).await;

    // Re-read row so synchronous automation changes are reflected in the returned DTO
    get_issue(db, actor, &issue_id).await
}

async fn validate_parent_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    child: &str,
    parent: &str,
) -> DomainResult<()> {
    let row=sqlx::query_as::<_,IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE "teamId"=$1 AND "id"=$2 AND "archivedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL)"#))
        .bind(&actor.team_id).bind(parent).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?
        .filter(|row|can_see_issue(actor.role,&actor.principal.user_id,&actor.guest_project_ids,&row.visibility,row.project_id.as_deref(),&row.creator_id,row.assignee_id.as_deref()))
        .ok_or_else(||DomainError::not_found("Parent issue is unavailable"))?;
    // UNION terminates even if older imports contain a cycle.
    let invalid:bool=sqlx::query_scalar(r#"
        WITH RECURSIVE ancestors(id,"parentId") AS (
          SELECT id,"parentId" FROM "Issue" WHERE id=$1 AND "teamId"=$2
          UNION SELECT i.id,i."parentId" FROM "Issue" i JOIN ancestors a ON i.id=a."parentId" WHERE i."teamId"=$2
        ) SELECT EXISTS(SELECT 1 FROM ancestors WHERE id=$3) OR NOT EXISTS(SELECT 1 FROM ancestors WHERE "parentId" IS NULL)
    "#).bind(&row.id).bind(&actor.team_id).bind(child).fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if invalid {
        return Err(DomainError::validation(
            "An issue cannot be its own ancestor",
        ));
    }
    Ok(())
}

async fn validate_issue_refs(
    tx: &mut verk_db::WriteTx,
    team: &str,
    assignee: Option<&str>,
    project: Option<&str>,
    cycle: Option<&str>,
    labels: Option<&[String]>,
) -> DomainResult<()> {
    if assignee.is_none() && project.is_none() && cycle.is_none() && labels.is_none() {
        return Ok(());
    }
    let valid:bool=sqlx::query_scalar(r#"
       SELECT ($2::text IS NULL OR EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$1 AND u.id=$2 AND u.disabled=0))
       AND ($3::text IS NULL OR EXISTS(SELECT 1 FROM "Project" WHERE "teamId"=$1 AND id=$3))
       AND ($4::text IS NULL OR EXISTS(SELECT 1 FROM "Cycle" WHERE "teamId"=$1 AND id=$4))
       AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements_text($5::jsonb) WITH ORDINALITY AS j(value,key) WHERE NOT EXISTS (
          SELECT 1 FROM "Label" l JOIN "Team" t ON t."workspaceId"=l."workspaceId"
          WHERE l.id=j.value AND t.id=$1 AND (l."teamId"=$1 OR l."teamId" IS NULL)
          AND l."retiredAt" IS NULL AND l."isGroup"=0))
    "#).bind(team).bind(assignee).bind(project).bind(cycle).bind(serde_json::json!(labels.unwrap_or_default()).to_string()).fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    if !valid {
        return Err(DomainError::validation(
            "Choose an active team member, project, cycle and labels available to this team",
        ));
    }
    Ok(())
}

pub(crate) async fn create_issue_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    input: CreateIssueInput,
) -> DomainResult<(String, crate::events::DomainEventRecord)> {
    create_issue_with_id_tx(tx, actor, input, new_id()).await
}

async fn validate_milestone(
    tx: &mut verk_db::WriteTx,
    team: &str,
    project: Option<&str>,
    milestone: Option<&str>,
) -> DomainResult<()> {
    if let Some(id) = milestone {
        let valid: bool = sqlx::query_scalar(r#"SELECT EXISTS (SELECT 1 FROM "Milestone" m JOIN "Project" p ON p.id=m."projectId" WHERE m.id=$1 AND p.id=$2 AND p."teamId"=$3)"#)
            .bind(id).bind(project).bind(team).fetch_one(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        if !valid {
            return Err(DomainError::validation(
                "Select a milestone belonging to this project",
            ));
        }
    }
    Ok(())
}

pub(crate) async fn create_issue_with_id_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    mut input: CreateIssueInput,
    issue_id: String,
) -> DomainResult<(String, crate::events::DomainEventRecord)> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let title = input.title.trim();
    if title.is_empty() {
        return Err(DomainError::validation("Issue title is required"));
    }

    validate_issue_refs(
        tx,
        &actor.team_id,
        input.assignee_id.as_deref(),
        input.project_id.as_deref(),
        input.cycle_id.as_deref(),
        input.label_ids.as_deref(),
    )
    .await?;
    validate_milestone(
        tx,
        &actor.team_id,
        input.project_id.as_deref(),
        input.milestone_id.as_deref(),
    )
    .await?;
    let priority = if let Some(pv) = input.priority_value {
        Priority::from_linear_value(pv)?
    } else if let Some(p) = &input.priority {
        p.parse()?
    } else {
        Priority::None
    };

    let (status, wf_id) = workflow_pair(
        tx,
        &actor.team_id,
        input.status.as_deref(),
        input.workflow_status_id,
    )
    .await?;
    let estimate = input.estimate.as_deref().unwrap_or("NONE").to_uppercase();
    let visibility = input.visibility.as_deref().unwrap_or("TEAM").to_uppercase();
    let due_date = input.due_date.as_deref().and_then(parse_iso_to_ms);
    let start_date = input.start_date.as_deref().and_then(parse_iso_to_ms);

    let now = now_ms();

    if let Some(parent) = &input.parent_id {
        validate_parent_tx(tx, actor, &issue_id, parent).await?;
    }
    let started_at = (status == IssueStatus::InProgress).then_some(now);
    let completed_at = (status == IssueStatus::Done).then_some(now);
    let canceled_at = (status == IssueStatus::Cancelled).then_some(now);
    let triage_at =
        (input.to_triage.unwrap_or(false) && completed_at.is_none() && canceled_at.is_none())
            .then_some(now);
    if triage_at.is_some() && input.assignee_id.is_none() && visibility == "TEAM" {
        input.assignee_id = crate::triage::assignee(tx, &actor.team_id, now).await?;
    }

    // Atomically increment team's issueCounter inside the serialized write tx
    let (next_number,): (i64,) = sqlx::query_as(
        r#"
        UPDATE "Team"
        SET "issueCounter" = "issueCounter" + 1, "updatedAt" = $1
        WHERE "id" = $2
        RETURNING "issueCounter"
        "#,
    )
    .bind(now)
    .bind(&actor.team_id)
    .fetch_one(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to increment issue counter: {e}")))?;

    let (max_order,): (Option<f64>,) =
        sqlx::query_as(r#"SELECT max("order") FROM "Issue" WHERE "teamId" = $1 AND "status" = $2"#)
            .bind(&actor.team_id)
            .bind(status.as_str())
            .fetch_one(tx.conn())
            .await
            .unwrap_or((None,));
    let order = max_order.unwrap_or(0.0) + 1000.0;

    crate::entitlements::account(
        tx.conn(),
        &actor.workspace_id,
        crate::entitlements::Resource::Issue,
        &issue_id,
    )
    .await?;
    sqlx::query(
        r#"
        INSERT INTO "Issue"
            ("id", "teamId", "number", "title", "description", "status", "workflowStatusId",
             "priority", "estimate", "dueDate", "startDate", "visibility", "order", "revision",
             "assigneeId", "creatorId", "cycleId", "projectId", "parentId", "triageAt",
             "startedAt", "completedAt", "canceledAt", "createdAt", "updatedAt", "milestoneId")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 0, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25)
        "#,
    )
    .bind(&issue_id)
    .bind(&actor.team_id)
    .bind(next_number)
    .bind(title)
    .bind(input.description.as_deref().unwrap_or(""))
    .bind(status.as_str())
    .bind(&wf_id)
    .bind(priority.as_str())
    .bind(&estimate)
    .bind(due_date)
    .bind(start_date)
    .bind(&visibility)
    .bind(order)
    .bind(&input.assignee_id)
    .bind(&actor.principal.user_id)
    .bind(&input.cycle_id)
    .bind(&input.project_id)
    .bind(&input.parent_id)
    .bind(triage_at)
    .bind(started_at)
    .bind(completed_at)
    .bind(canceled_at)
    .bind(now)
    .bind(now)
    .bind(&input.milestone_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to insert issue: {e}")))?;

    if let Some(label_ids) = &input.label_ids {
        for lid in label_ids {
            sqlx::query(
                r#"INSERT INTO "IssueLabel" ("issueId", "labelId") VALUES ($1, $2) ON CONFLICT DO NOTHING"#,
            )
            .bind(&issue_id)
            .bind(lid)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }

    // Subscribe creator automatically
    let _ = sqlx::query(
        r#"INSERT INTO "IssueSubscription" ("id", "issueId", "userId", "createdAt") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING"#,
    )
    .bind(new_id())
    .bind(&issue_id)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await;

    // Activity log
    let _ = sqlx::query(
        r#"INSERT INTO "IssueActivity" ("id", "issueId", "actorId", "field", "fromValue", "toValue", "createdAt") VALUES ($1, $2, $3, 'created', '', $4, $5)"#,
    )
    .bind(new_id())
    .bind(&issue_id)
    .bind(&actor.principal.user_id)
    .bind(title)
    .bind(now)
    .execute(tx.conn())
    .await;

    // Explicit trigger equivalents inside the same transaction:
    // 1. Initial workflow history span
    record_issue_workflow_change(
        tx.conn(),
        &issue_id,
        &actor.team_id,
        status.as_str(),
        wf_id.as_deref(),
        false,
    )
    .await?;

    // 2. Cycle scope event if created inside a cycle
    let snap = CycleIssueSnapshot {
        id: issue_id.clone(),
        team_id: actor.team_id.clone(),
        number: next_number,
        cycle_id: input.cycle_id.clone(),
        estimate: estimate.clone(),
        status: status.as_str().to_string(),
        assignee_id: input.assignee_id.clone(),
        archived_at: None,
        created_at: now,
        updated_at: now,
        started_at,
        completed_at,
        canceled_at,
    };
    record_cycle_scope_change(tx.conn(), None, Some(&snap), &CycleScopeContext::default()).await?;

    // 3. Record domain event atomically
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "issue.created",
        Some(&actor.principal.user_id),
        "issue",
        Some(&issue_id),
        serde_json::json!({
            "id": issue_id,
            "number": next_number,
            "title": title,
            "status": status.as_str(),
            "priority": priority.as_str(),
            "assigneeId": input.assignee_id,
        }),
    )
    .await?;

    Ok((issue_id, event))
}

/// Reorder route (`{ status, order }` ≤2 business keys): re-pairs `workflowStatusId`
/// to match the target status so board columns never drift (AGENTS.md invariant).
pub async fn reorder_issue(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
    status_str: &str,
    order: f64,
    expected_revision: Option<i64>,
    webhook_allow_private: bool,
) -> DomainResult<IssueDto> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    update_issue(
        db,
        actor,
        id_or_ref,
        UpdateIssueInput {
            status: Some(status_str.to_string()),
            order: Some(order),
            revision: expected_revision,
            ..Default::default()
        },
        webhook_allow_private,
    )
    .await
}

/// Updates an issue with optimistic concurrency (`If-Match` / `revision` -> `409 Conflict`).
pub async fn update_issue(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
    input: UpdateIssueInput,
    webhook_allow_private: bool,
) -> DomainResult<IssueDto> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let old = visible_issue_row(db, actor, id_or_ref).await?;

    let mut tx = db.begin_write().await?;

    if let Some(Some(parent)) = &input.parent_id {
        validate_parent_tx(&mut tx, actor, &old.id, parent).await?;
    }
    let event = apply_update_tx(&mut tx, &old, input, Some(&actor.principal.user_id)).await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    get_issue(db, actor, &old.id).await
}

pub(crate) async fn apply_proposal_tx(
    tx: &mut verk_db::WriteTx,
    proposer: &TeamActor,
    reviewer: &TeamActor,
    id: &str,
    input: UpdateIssueInput,
) -> DomainResult<crate::events::DomainEventRecord> {
    let old = sqlx::query_as::<_, IssueRow>(&format!(
        r#"{ISSUE_SELECT} WHERE "teamId"=$1 AND id=$2 AND "archivedAt" IS NULL"#
    ))
    .bind(&reviewer.team_id)
    .bind(id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .filter(|r| {
        can_see_issue(
            proposer.role,
            &proposer.principal.user_id,
            &proposer.guest_project_ids,
            &r.visibility,
            r.project_id.as_deref(),
            &r.creator_id,
            r.assignee_id.as_deref(),
        )
    })
    .ok_or_else(|| DomainError::not_found("Issue unavailable"))?;
    if let Some(Some(parent)) = &input.parent_id {
        validate_parent_tx(tx, proposer, id, parent).await?
    }
    apply_update_tx(tx, &old, input, Some(&reviewer.principal.user_id)).await
}

/// Interactive integrations must commit status, event and delivery receipt together.
pub(crate) async fn update_inbound_status_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    issue_id: &str,
    status: &str,
) -> DomainResult<crate::events::DomainEventRecord> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let old = sqlx::query_as::<_, IssueRow>(&format!(
        r#"{ISSUE_SELECT} WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL)"#
    ))
    .bind(issue_id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::not_found("Issue not found"))?;
    if !can_see_issue(
        actor.role,
        &actor.principal.user_id,
        &actor.guest_project_ids,
        &old.visibility,
        old.project_id.as_deref(),
        &old.creator_id,
        old.assignee_id.as_deref(),
    ) {
        return Err(DomainError::not_found("Issue not found"));
    }
    apply_update_tx(
        tx,
        &old,
        UpdateIssueInput {
            status: Some(status.into()),
            revision: Some(old.revision),
            ..Default::default()
        },
        Some(&actor.principal.user_id),
    )
    .await
}

/// Webhook jobs have no human actor. Replays must not advance revision, reopen
/// an archived issue, or duplicate history and downstream effects.
pub(crate) async fn complete_merged_issue_tx(
    tx: &mut verk_db::WriteTx,
    issue_id: &str,
    team_id: &str,
) -> DomainResult<Option<crate::events::DomainEventRecord>> {
    let old = sqlx::query_as::<_, IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE "id"=$1 AND "teamId"=$2 AND "archivedAt" IS NULL AND "status" != 'DONE'"#))
        .bind(issue_id).bind(team_id).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    let Some(old) = old else { return Ok(None) };
    apply_update_tx(
        tx,
        &old,
        UpdateIssueInput {
            status: Some("DONE".into()),
            ..Default::default()
        },
        None,
    )
    .await
    .map(Some)
}

pub(crate) async fn automated_update_tx(
    tx: &mut verk_db::WriteTx,
    team: &str,
    id: &str,
    patch: UpdateIssueInput,
) -> DomainResult<crate::events::DomainEventRecord> {
    let old = sqlx::query_as::<_, IssueRow>(&format!(
        r#"{ISSUE_SELECT} WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#
    ))
    .bind(id)
    .bind(team)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::not_found("Issue unavailable"))?;
    let mut event = apply_update_tx(tx, &old, patch, None).await?;
    event.payload["automated"] = Value::Bool(true);
    sqlx::query(r#"UPDATE "DomainEvent" SET payload=$1 WHERE id=$2"#)
        .bind(event.payload.to_string())
        .bind(&event.id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    Ok(event)
}

/// Applies an opt-in GitHub workflow status transition inside an existing write transaction,
/// enforcing optimistic concurrency (`expected_revision`), workflow status pairing, all Rust
/// triggers, domain event creation, and a clear `"IssueActivity"` explanation.
pub(crate) async fn apply_github_status_transition_tx(
    tx: &mut verk_db::WriteTx,
    issue_id: &str,
    team_id: &str,
    workflow_status_id: &str,
    expected_revision: i64,
    actor_user_id: &str,
    reason: &str,
) -> DomainResult<(i64, crate::events::DomainEventRecord)> {
    apply_scm_status_transition_tx(
        tx,
        issue_id,
        team_id,
        workflow_status_id,
        expected_revision,
        actor_user_id,
        "github",
        reason,
    )
    .await
}

/// Applies an opt-in SCM (GitHub, GitLab, Bitbucket, Azure DevOps) workflow status transition
/// inside an existing write transaction, preserving optimistic concurrency, workflow pairing,
/// all Rust triggers, domain events, and `"IssueActivity"` auditability.
pub(crate) async fn apply_scm_status_transition_tx(
    tx: &mut verk_db::WriteTx,
    issue_id: &str,
    team_id: &str,
    workflow_status_id: &str,
    expected_revision: i64,
    actor_user_id: &str,
    provider: &str,
    reason: &str,
) -> DomainResult<(i64, crate::events::DomainEventRecord)> {
    let old = sqlx::query_as::<_, IssueRow>(&format!(
        r#"{ISSUE_SELECT} WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL"#
    ))
    .bind(issue_id)
    .bind(team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?
    .ok_or_else(|| DomainError::not_found("Issue unavailable"))?;

    if old.revision != expected_revision {
        return Err(DomainError::conflict(
            "Issue changed concurrently",
            Some(old.revision),
        ));
    }

    let wf: Option<(String, String)> = sqlx::query_as(
        r#"SELECT "name", "type" FROM "WorkflowStatus" WHERE "id" = $1 AND "teamId" = $2"#,
    )
    .bind(workflow_status_id)
    .bind(team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let (wf_name, wf_type) = wf.ok_or_else(|| {
        DomainError::validation("Configured SCM workflow status not found for team")
    })?;
    let coarse_status = match wf_type.as_str() {
        "backlog" => "BACKLOG",
        "unstarted" => "TODO",
        "started" => "IN_PROGRESS",
        "completed" => "DONE",
        "canceled" => "CANCELLED",
        _ => "IN_PROGRESS",
    };

    let patch = UpdateIssueInput {
        status: Some(coarse_status.to_string()),
        workflow_status_id: Some(workflow_status_id.to_string()),
        revision: Some(expected_revision),
        ..Default::default()
    };

    let mut event = apply_update_tx(tx, &old, patch, Some(actor_user_id)).await?;
    event.payload["automated"] = Value::Bool(true);
    event.payload["source"] = Value::String(provider.to_string());
    sqlx::query(r#"UPDATE "DomainEvent" SET payload=$1 WHERE id=$2"#)
        .bind(event.payload.to_string())
        .bind(&event.id)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;

    let field_name = format!("{provider}_automation");
    sqlx::query(
        r#"
        INSERT INTO "IssueActivity" ("id", "issueId", "actorId", "field", "fromValue", "toValue", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(new_id())
    .bind(issue_id)
    .bind(actor_user_id)
    .bind(&field_name)
    .bind(&old.status)
    .bind(format!("{wf_name} ({reason})"))
    .bind(now_ms())
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok((old.revision + 1, event))
}

async fn apply_update_tx(
    tx: &mut verk_db::WriteTx,
    old: &IssueRow,
    input: UpdateIssueInput,
    actor_id: Option<&str>,
) -> DomainResult<crate::events::DomainEventRecord> {
    // Guard the whole read snapshot, including writes without an explicit If-Match.
    let current_rev: i64 =
        sqlx::query_scalar(r#"SELECT "revision" FROM "Issue" WHERE "id" = $1 AND "teamId" = $2 AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL) FOR UPDATE"#)
            .bind(&old.id)
            .bind(&old.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .ok_or_else(|| DomainError::not_found("Issue not found"))?;
    let expected = input.revision.unwrap_or(old.revision);
    if current_rev != expected || current_rev != old.revision {
        return Err(DomainError::conflict(
            format!("Revision mismatch: expected {expected}, current is {current_rev}"),
            Some(current_rev),
        ));
    }

    validate_issue_refs(
        tx,
        &old.team_id,
        input.assignee_id.as_ref().and_then(|v| v.as_deref()),
        input.project_id.as_ref().and_then(|v| v.as_deref()),
        input.cycle_id.as_ref().and_then(|v| v.as_deref()),
        input.label_ids.as_deref(),
    )
    .await?;
    let now = now_ms();
    let new_title = input
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&old.title)
        .to_string();
    let new_description = input.description.unwrap_or_else(|| old.description.clone());

    let (new_status, new_wf_id) = if input.workflow_status_id.is_some()
        || input
            .status
            .as_deref()
            .is_some_and(|status| status != old.status || old.workflow_status_id.is_none())
    {
        let (status, column) = workflow_pair(
            tx,
            &old.team_id,
            input.status.as_deref(),
            input.workflow_status_id,
        )
        .await?;
        (status.as_str().to_owned(), column)
    } else {
        (old.status.clone(), old.workflow_status_id.clone())
    };

    // A generic status edit, reorder or automation must not skip the lease
    // and review workflow. The issue lock above serializes this with handoffs.
    if new_status != old.status {
        let held: bool = sqlx::query_scalar(
            r#"SELECT EXISTS (SELECT 1 FROM "AgentClaim" c WHERE c."issueId"=$1
                    AND c.state='active' AND c."leaseExpiresAt" > (extract(epoch FROM clock_timestamp()) * 1000)::bigint)
                OR EXISTS (SELECT 1 FROM "AgentResult" r WHERE r."issueId"=$1 AND r.completed=0
                    AND NOT EXISTS (SELECT 1 FROM "AgentResultReview" v WHERE v."resultId"=r.id))"#,
        )
        .bind(&old.id)
        .fetch_one(tx.conn())
        .await
        .map_err(|_|DomainError::Internal("Could not verify agent status".into()))?;
        if held {
            return Err(DomainError::conflict(
                "Release the active claim or review the pending submission before changing status.",
                Some(current_rev),
            ));
        }
    }
    let new_priority = if let Some(pv) = input.priority_value {
        Priority::from_linear_value(pv)?.as_str().to_string()
    } else if let Some(p) = &input.priority {
        p.parse::<Priority>()?.as_str().to_string()
    } else {
        old.priority.clone()
    };

    let new_estimate = input
        .estimate
        .map(|e| e.to_uppercase())
        .unwrap_or_else(|| old.estimate.clone());
    let new_visibility = input
        .visibility
        .map(|v| v.to_uppercase())
        .unwrap_or_else(|| old.visibility.clone());
    let new_order = input.order.unwrap_or(old.order);
    let new_due_date = match input.due_date {
        Some(opt) => opt.as_deref().and_then(parse_iso_to_ms),
        None => old.due_date,
    };
    let new_start_date = match input.start_date {
        Some(opt) => opt.as_deref().and_then(parse_iso_to_ms),
        None => old.start_date,
    };
    let new_assignee_id = input.assignee_id.unwrap_or_else(|| old.assignee_id.clone());
    let new_cycle_id = input.cycle_id.unwrap_or_else(|| old.cycle_id.clone());
    let new_project_id = input.project_id.unwrap_or_else(|| old.project_id.clone());
    let new_milestone_id = input.milestone_id.unwrap_or_else(|| {
        if new_project_id == old.project_id {
            old.milestone_id.clone()
        } else {
            None
        }
    });
    if new_milestone_id != old.milestone_id || new_project_id != old.project_id {
        validate_milestone(
            tx,
            &old.team_id,
            new_project_id.as_deref(),
            new_milestone_id.as_deref(),
        )
        .await?;
    }
    let new_parent_id = input.parent_id.unwrap_or_else(|| old.parent_id.clone());

    let new_started_at = if new_status == "IN_PROGRESS" && old.started_at.is_none() {
        Some(now)
    } else {
        old.started_at
    };
    let new_completed_at = if new_status == "DONE" && old.completed_at.is_none() {
        Some(now)
    } else if new_status != "DONE" {
        None
    } else {
        old.completed_at
    };
    let new_canceled_at = if new_status == "CANCELLED" && old.canceled_at.is_none() {
        Some(now)
    } else if new_status != "CANCELLED" {
        None
    } else {
        old.canceled_at
    };

    let triage_fields = apply_triage_clock_reset(
        old.triage_at,
        &old.team_id,
        old.archived_at,
        &old.team_id,
        old.archived_at,
        TriageClockFields {
            triage_at: if matches!(new_status.as_str(), "DONE" | "CANCELLED") {
                None
            } else {
                old.triage_at
            },
            triage_elapsed_hours: old.triage_elapsed_hours,
            triage_escalated_at: old.triage_escalated_at,
            triage_snoozed_at: old.triage_snoozed_at,
        },
    );

    let next_revision = current_rev + 1;

    let updated=sqlx::query(
        r#"
        UPDATE "Issue"
        SET "title" = $1, "description" = $2, "status" = $3, "workflowStatusId" = $4,
            "priority" = $5, "estimate" = $6, "dueDate" = $7, "startDate" = $8,
            "visibility" = $9, "order" = $10, "revision" = $11, "assigneeId" = $12,
            "cycleId" = $13, "projectId" = $14, "parentId" = $15,
            "triageAt" = $16, "triageElapsedHours" = $17, "triageEscalatedAt" = $18, "triageSnoozedAt" = $19,
            "startedAt" = $20, "completedAt" = $21, "canceledAt" = $22, "updatedAt" = $23, "milestoneId" = $26
        WHERE "id" = $24 AND "revision" = $25
        "#,
    )
    .bind(&new_title)
    .bind(&new_description)
    .bind(&new_status)
    .bind(&new_wf_id)
    .bind(&new_priority)
    .bind(&new_estimate)
    .bind(new_due_date)
    .bind(new_start_date)
    .bind(&new_visibility)
    .bind(new_order)
    .bind(next_revision)
    .bind(&new_assignee_id)
    .bind(&new_cycle_id)
    .bind(&new_project_id)
    .bind(&new_parent_id)
    .bind(triage_fields.triage_at)
    .bind(triage_fields.triage_elapsed_hours)
    .bind(triage_fields.triage_escalated_at)
    .bind(triage_fields.triage_snoozed_at)
    .bind(new_started_at)
    .bind(new_completed_at)
    .bind(new_canceled_at)
    .bind(now)
    .bind(&old.id)
    .bind(current_rev)
    .bind(&new_milestone_id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(format!("Failed to update issue: {e}")))?;
    if updated.rows_affected() != 1 {
        return Err(DomainError::conflict("Issue revision changed", None));
    }

    if let Some(label_ids) = &input.label_ids {
        sqlx::query(r#"DELETE FROM "IssueLabel" WHERE "issueId" = $1"#)
            .bind(&old.id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        for lid in label_ids {
            sqlx::query(
                r#"INSERT INTO "IssueLabel" ("issueId", "labelId") VALUES ($1, $2) ON CONFLICT DO NOTHING"#,
            )
            .bind(&old.id)
            .bind(lid)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }

    // Record field activities
    let changed_pairs: Vec<(&str, String, String)> = [
        ("title", old.title.clone(), new_title.clone()),
        ("status", old.status.clone(), new_status.clone()),
        ("priority", old.priority.clone(), new_priority.clone()),
        ("estimate", old.estimate.clone(), new_estimate.clone()),
        (
            "parentId",
            old.parent_id.clone().unwrap_or_default(),
            new_parent_id.clone().unwrap_or_default(),
        ),
        (
            "assigneeId",
            old.assignee_id.clone().unwrap_or_default(),
            new_assignee_id.clone().unwrap_or_default(),
        ),
        (
            "projectId",
            old.project_id.clone().unwrap_or_default(),
            new_project_id.clone().unwrap_or_default(),
        ),
        (
            "milestoneId",
            old.milestone_id.clone().unwrap_or_default(),
            new_milestone_id.clone().unwrap_or_default(),
        ),
        (
            "cycleId",
            old.cycle_id.clone().unwrap_or_default(),
            new_cycle_id.clone().unwrap_or_default(),
        ),
    ]
    .into_iter()
    .filter(|(_, a, b)| a != b)
    .collect();

    if let Some(user_id) = actor_id {
        for (field, from_val, to_val) in &changed_pairs {
            sqlx::query(
                r#"
            INSERT INTO "IssueActivity"
                ("id", "issueId", "actorId", "field", "fromValue", "toValue", "createdAt")
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
            )
            .bind(new_id())
            .bind(&old.id)
            .bind(user_id)
            .bind(field)
            .bind(from_val)
            .bind(to_val)
            .bind(now)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        }
    }

    // Explicit trigger 1: workflow state history
    if old.status != new_status || old.workflow_status_id != new_wf_id {
        record_issue_workflow_change(
            tx.conn(),
            &old.id,
            &old.team_id,
            &new_status,
            new_wf_id.as_deref(),
            false,
        )
        .await?;
    }

    // Explicit trigger 2: cycle scope event
    let old_snap = old.to_cycle_snapshot();
    let new_snap = CycleIssueSnapshot {
        id: old.id.clone(),
        team_id: old.team_id.clone(),
        number: old.number,
        cycle_id: new_cycle_id.clone(),
        estimate: new_estimate.clone(),
        status: new_status.clone(),
        assignee_id: new_assignee_id.clone(),
        archived_at: old.archived_at,
        created_at: old.created_at,
        updated_at: now,
        started_at: new_started_at,
        completed_at: new_completed_at,
        canceled_at: new_canceled_at,
    };
    record_cycle_scope_change(
        tx.conn(),
        Some(&old_snap),
        Some(&new_snap),
        &CycleScopeContext::default(),
    )
    .await?;

    let event = record_domain_event_tx(
        tx.conn(),
        &old.team_id,
        None,
        "issue.updated",
        actor_id,
        "issue",
        Some(&old.id),
        serde_json::json!({
            "id": old.id,
            "number": old.number,
            "title": new_title,
            "status": new_status,
            "previousStatus": old.status,
            "priority": new_priority,
            "assigneeId": new_assignee_id,
            "revision": next_revision,
        }),
    )
    .await?;

    Ok(event)
}

// Import updates share normal revision checks and trigger handling. The caller holds
// the source mapping and checkpoint in the same write transaction.
pub(crate) async fn import_patch_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    id: &str,
    patch: UpdateIssueInput,
) -> DomainResult<crate::events::DomainEventRecord> {
    let old =
        sqlx::query_as::<_, IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE "teamId"=$1 AND id=$2"#))
            .bind(&actor.team_id)
            .bind(id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if let Some(Some(parent)) = &patch.parent_id {
        validate_parent_tx(tx, actor, id, parent).await?
    }
    apply_update_tx(tx, &old, patch, Some(&actor.principal.user_id)).await
}
pub(crate) async fn import_archive_tx(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    id: &str,
    archive: bool,
) -> DomainResult<crate::events::DomainEventRecord> {
    let old =
        sqlx::query_as::<_, IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE "teamId"=$1 AND id=$2"#))
            .bind(&actor.team_id)
            .bind(id)
            .fetch_one(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    change_archive_tx(tx, &old, archive, Some(&actor.principal.user_id)).await
}

pub async fn archive_issue(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
    archive: bool,
    webhook_allow_private: bool,
) -> DomainResult<IssueDto> {
    archive_issue_checked(db, actor, id_or_ref, archive, None, webhook_allow_private).await
}

pub async fn archive_issue_checked(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
    archive: bool,
    revision: Option<i64>,
    webhook_allow_private: bool,
) -> DomainResult<IssueDto> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let old = visible_issue_row(db, actor, id_or_ref).await?;
    if revision.is_some_and(|v| v != old.revision) {
        return Err(DomainError::conflict(
            "Issue changed since you opened it",
            Some(old.revision),
        ));
    }
    if old.archived_at.is_some() == archive {
        return get_issue(db, actor, &old.id).await;
    }
    let mut tx = db.begin_write().await?;
    let event = change_archive_tx(&mut tx, &old, archive, Some(&actor.principal.user_id)).await?;
    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    get_issue(db, actor, &old.id).await
}

async fn change_archive_tx(
    tx: &mut verk_db::WriteTx,
    old: &IssueRow,
    archive: bool,
    user: Option<&str>,
) -> DomainResult<crate::events::DomainEventRecord> {
    let now = now_ms();
    let new_archived = archive.then_some(now);

    guard_issue_tx(tx, &old.id, &old.team_id, old.revision).await?;
    sqlx::query(
        r#"
        UPDATE "Issue"
        SET "archivedAt" = $1, "archivedById" = $2, "revision" = "revision" + 1, "updatedAt" = $3
        WHERE "id" = $4
        "#,
    )
    .bind(new_archived)
    .bind(user.filter(|_| archive))
    .bind(now)
    .bind(&old.id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    if archive {
        crate::schedules::archive_tx(tx, &old.id).await?;
        // Explicit trigger 5: revoke customer progress links when archiving an issue
        revoke_linked_progress(tx.conn(), ProgressTarget::Issue, &old.id).await?;
    }

    let old_snap = old.to_cycle_snapshot();
    let mut new_snap = old_snap.clone();
    new_snap.archived_at = new_archived;
    record_cycle_scope_change(
        tx.conn(),
        Some(&old_snap),
        Some(&new_snap),
        &CycleScopeContext::default(),
    )
    .await?;

    let event_type = if archive {
        "issue.archived"
    } else {
        "issue.restored"
    };
    let event = record_domain_event_tx(
        tx.conn(),
        &old.team_id,
        None,
        event_type,
        user,
        "issue",
        Some(&old.id),
        serde_json::json!({ "id": old.id, "number": old.number, "title": old.title }),
    )
    .await?;

    Ok(event)
}

pub async fn delete_issue(
    db: &Database,
    actor: &TeamActor,
    id_or_ref: &str,
    permanent: bool,
    webhook_allow_private: bool,
) -> DomainResult<()> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let old = visible_issue_row(db, actor, id_or_ref).await?;
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    guard_issue_tx(&mut tx, &old.id, &actor.team_id, old.revision).await?;
    crate::schedules::archive_tx(&mut tx, &old.id).await?;

    // Trigger 5: revoke shared customer progress links
    revoke_linked_progress(tx.conn(), ProgressTarget::Issue, &old.id).await?;

    // Trigger 2: record cycle removal
    let old_snap = old.to_cycle_snapshot();
    record_cycle_scope_change(
        tx.conn(),
        Some(&old_snap),
        None,
        &CycleScopeContext::default(),
    )
    .await?;

    if permanent {
        sqlx::query(r#"DELETE FROM "Issue" WHERE "id" = $1"#)
            .bind(&old.id)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    } else {
        sqlx::query(r#"UPDATE "Issue" SET revision=revision+1,"updatedAt"=$1,"archivedAt"=coalesce("archivedAt",$2) WHERE id=$3"#)
            .bind(now).bind(now).bind(&old.id).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
        sqlx::query(
            r#"
            INSERT INTO "IssueDeletion"
                ("issueId", "teamId", "deletedAt", "deletedById", "wasArchived")
            VALUES ($1, $2, $3, $4, $5) ON CONFLICT ("issueId") DO UPDATE SET "teamId"=EXCLUDED."teamId","deletedAt"=EXCLUDED."deletedAt","deletedById"=EXCLUDED."deletedById","wasArchived"=EXCLUDED."wasArchived""#,
        )
        .bind(&old.id)
        .bind(&actor.team_id)
        .bind(now)
        .bind(&actor.principal.user_id)
        .bind(if old.archived_at.is_some() { 1 } else { 0 })
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
    }

    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        if permanent {
            "issue.purged"
        } else {
            "issue.deleted"
        },
        "Issue",
        &old.id,
        if permanent {
            "Permanently deleted issue"
        } else {
            "Moved issue to deleted issues"
        },
    )
    .await?;
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "issue.deleted",
        Some(&actor.principal.user_id),
        "issue",
        Some(&old.id),
        serde_json::json!({ "id": old.id, "number": old.number }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(())
}

pub async fn recover_tombstone(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    revision: Option<i64>,
    allow_private: bool,
) -> DomainResult<()> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let mut row =
        sqlx::query_as::<_, IssueRow>(&format!(r#"{ISSUE_SELECT} WHERE id=$1 AND "teamId"=$2"#))
            .bind(id)
            .bind(&actor.team_id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?
            .filter(|r| {
                can_see_issue(
                    actor.role,
                    &actor.principal.user_id,
                    &actor.guest_project_ids,
                    &r.visibility,
                    r.project_id.as_deref(),
                    &r.creator_id,
                    r.assignee_id.as_deref(),
                )
            })
            .ok_or_else(|| DomainError::not_found("Deleted issue not found"))?;
    let archived:bool=sqlx::query_scalar(r#"DELETE FROM "IssueDeletion" WHERE "issueId"=$1 AND "teamId"=$2 AND "purgedAt" IS NULL RETURNING "wasArchived"<>0"#)
        .bind(id).bind(&actor.team_id).fetch_optional(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?
        .ok_or_else(||DomainError::not_found("Deleted issue not found"))?;
    if revision.is_some_and(|v| v != row.revision) {
        return Err(DomainError::conflict(
            "Deleted issue changed",
            Some(row.revision),
        ));
    }
    if !archived {
        row.archived_at = None;
    }
    sqlx::query(
        r#"UPDATE "Issue" SET "archivedAt"=$1,revision=revision+1,"updatedAt"=$2 WHERE id=$3"#,
    )
    .bind(row.archived_at)
    .bind(now_ms())
    .bind(id)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    let snap = row.to_cycle_snapshot();
    record_cycle_scope_change(tx.conn(), None, Some(&snap), &CycleScopeContext::default()).await?;
    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "issue.restored",
        Some(&actor.principal.user_id),
        "issue",
        Some(id),
        serde_json::json!({"id":id,"number":row.number,"title":row.title,"archived":archived}),
    )
    .await?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "issue.recovered",
        "Issue",
        id,
        "Recovered deleted issue",
    )
    .await?;
    tx.commit().await?;
    dispatch_domain_event(db, allow_private, &event).await;
    Ok(())
}

// --- Comments & Reactions ---

pub async fn list_comments(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let rows: Vec<(
        String,
        String,
        String,
        Option<String>,
        String,
        Option<String>,
        Option<i64>,
        i64,
        i64,
        bool,
    )> = sqlx::query_as(
        r#"
        SELECT c."id", c."body", u."id", u."name", u."email", c."parentId",
               c."resolvedAt", c."createdAt", c."updatedAt", c."isDecision"=1
        FROM "Comment" c
        JOIN "User" u ON u."id" = c."authorId"
        WHERE c."issueId" = $1
        ORDER BY c."createdAt" ASC
        "#,
    )
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(
            |(
                id,
                body,
                uid,
                uname,
                uemail,
                parent_id,
                resolved_at,
                created,
                updated,
                is_decision,
            )| {
                serde_json::json!({
                    "id": id,
                    "issueId": issue.id,
                    "body": body,
                    "isDecision": is_decision,
                    "parentId": parent_id,
                    "resolvedAt": resolved_at.map(ms_to_iso),
                    "author": { "id": uid, "name": uname, "email": uemail },
                    "createdAt": ms_to_iso(created),
                    "updatedAt": ms_to_iso(updated),
                })
            },
        )
        .collect())
}

pub async fn add_comment(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    body: &str,
    parent_id: Option<&str>,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let clean = body.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Comment body is required"));
    }
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    guard_issue_tx(&mut tx, &issue.id, &actor.team_id, issue.revision).await?;
    if let Some(parent) = parent_id {
        let valid: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "Comment" WHERE id=$1 AND "issueId"=$2)"#,
        )
        .bind(parent)
        .bind(&issue.id)
        .fetch_one(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        if !valid {
            return Err(DomainError::not_found("Parent comment unavailable"));
        }
    }
    sqlx::query(
        r#"
        INSERT INTO "Comment"
            ("id", "issueId", "authorId", "body", "parentId", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        "#,
    )
    .bind(&id)
    .bind(&issue.id)
    .bind(&actor.principal.user_id)
    .bind(clean)
    .bind(parent_id)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "comment.created",
        Some(&actor.principal.user_id),
        "comment",
        Some(&id),
        serde_json::json!({
            "id": id,
            "issueId": issue.id,
            "issueTitle": issue.title,
            "body": clean,
        }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;

    Ok(serde_json::json!({
        "id": id,
        "issueId": issue.id,
        "body": clean,
        "parentId": parent_id,
        "isDecision": false,
        "author": {
            "id": actor.principal.user_id,
            "name": actor.principal.name,
            "email": actor.principal.email,
        },
        "createdAt": ms_to_iso(now),
        "updatedAt": ms_to_iso(now),
    }))
}

pub async fn toggle_comment_reaction(
    db: &Database,
    actor: &TeamActor,
    comment_id: &str,
    emoji: &str,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let existing: Option<(String,)> = sqlx::query_as(
        r#"SELECT "id" FROM "CommentReaction" WHERE "commentId" = $1 AND "userId" = $2 AND "emoji" = $3"#,
    )
    .bind(comment_id)
    .bind(&actor.principal.user_id)
    .bind(emoji)
    .fetch_optional(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let added = if let Some((rid,)) = existing {
        sqlx::query(r#"DELETE FROM "CommentReaction" WHERE "id" = $1"#)
            .bind(&rid)
            .execute(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
        false
    } else {
        sqlx::query(
            r#"INSERT INTO "CommentReaction" ("id", "commentId", "userId", "emoji") VALUES ($1, $2, $3, $4)"#,
        )
        .bind(new_id())
        .bind(comment_id)
        .bind(&actor.principal.user_id)
        .bind(emoji)
        .execute(tx.conn())
        .await
        .map_err(|e| DomainError::Internal(e.to_string()))?;
        true
    };
    tx.commit().await?;
    Ok(serde_json::json!({ "added": added, "emoji": emoji }))
}

// --- Labels ---

pub async fn list_labels(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    let rows: Vec<(String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "name", "color", "group", "isGroup"
        FROM "Label"
        WHERE ("teamId" = $1 OR ("teamId" IS NULL AND "workspaceId" = $2))
          AND "retiredAt" IS NULL
        ORDER BY "name" ASC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.workspace_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, name, color, group, is_group)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "color": color,
                "group": group,
                "isGroup": is_group != 0,
            })
        })
        .collect())
}

pub async fn create_label(
    db: &Database,
    actor: &TeamActor,
    name: &str,
    color: Option<&str>,
    group: Option<&str>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let clean = name.trim();
    if clean.is_empty() {
        return Err(DomainError::validation("Label name is required"));
    }
    let id = new_id();
    let now = now_ms();
    let col = color.unwrap_or("#0f766e");
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "Label"
            ("id", "workspaceId", "teamId", "name", "color", "group", "createdAt", "updatedAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&actor.workspace_id)
    .bind(&actor.team_id)
    .bind(clean)
    .bind(col)
    .bind(group)
    .bind(now)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(serde_json::json!({ "id": id, "name": clean, "color": col, "group": group }))
}

// --- Relations ---

pub async fn add_relation(
    db: &Database,
    actor: &TeamActor,
    from_ref: &str,
    to_ref: &str,
    rel_type: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let from = get_issue(db, actor, from_ref).await?;
    let to = get_issue(db, actor, to_ref).await?;
    if from.id == to.id {
        return Err(DomainError::validation("Cannot relate an issue to itself"));
    }
    let kind: RelationType = rel_type.parse()?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    sqlx::query(
        r#"
        INSERT INTO "IssueRelation" ("id", "fromIssueId", "toIssueId", "type", "createdAt")
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(&id)
    .bind(&from.id)
    .bind(&to.id)
    .bind(kind.as_str())
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(serde_json::json!({
        "id": id,
        "fromIssueId": from.id,
        "toIssueId": to.id,
        "type": kind.as_str(),
        "inverseType": kind.inverse().as_str(),
    }))
}

pub async fn list_relations(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let rows: Vec<(String, String, String, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "fromIssueId", "toIssueId", "type", "createdAt"
        FROM "IssueRelation"
        WHERE "fromIssueId" = $1 OR "toIssueId" = $2
        ORDER BY "createdAt" ASC
        "#,
    )
    .bind(&issue.id)
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, from, to, kind, created)| {
            serde_json::json!({
                "id": id,
                "fromIssueId": from,
                "toIssueId": to,
                "type": kind,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

// --- Attachments ---

pub async fn create_attachment_record(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    name: &str,
    url: &str,
    size: i64,
    content_type: &str,
    webhook_allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let id = new_id();
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    if size < 0 {
        return Err(DomainError::validation("Invalid attachment size"));
    }
    crate::entitlements::account(
        tx.conn(),
        &actor.workspace_id,
        crate::entitlements::Resource::Attachment(size),
        &id,
    )
    .await?;
    sqlx::query(
        r#"
        INSERT INTO "Attachment"
            ("id", "issueId", "url", "name", "size", "contentType", "createdById", "createdAt")
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        "#,
    )
    .bind(&id)
    .bind(&issue.id)
    .bind(url)
    .bind(name)
    .bind(size)
    .bind(content_type)
    .bind(&actor.principal.user_id)
    .bind(now)
    .execute(tx.conn())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    let event = record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "attachment.created",
        Some(&actor.principal.user_id),
        "attachment",
        Some(&id),
        serde_json::json!({ "id": id, "issueId": issue.id, "name": name }),
    )
    .await?;

    tx.commit().await?;
    dispatch_domain_event(db, webhook_allow_private, &event).await;
    Ok(serde_json::json!({
        "id": id,
        "issueId": issue.id,
        "url": url,
        "name": name,
        "size": size,
        "contentType": content_type,
        "createdAt": ms_to_iso(now),
    }))
}

/// Previously uploaded files share a flat namespace with unlinked team uploads.
/// New issue uploads must retain a matching attachment record to be readable.
pub async fn authorize_team_file(db: &Database, actor: &TeamActor, key: &str) -> DomainResult<()> {
    actor.principal.require_scope("issues:read")?;
    let missing = || DomainError::not_found("File not found");
    let prefix = format!("teams/{}/", actor.team_id);
    let path = key.strip_prefix(&prefix).ok_or_else(missing)?;
    let segments: Vec<_> = path.split('/').collect();
    let linked = match segments.as_slice() {
        [_] => None,
        ["issues", id, _] => Some(*id),
        _ => return Err(missing()),
    };
    let url = format!("/api/files/{key}");
    let records: Vec<(String, String)> = sqlx::query_as(
        r#"SELECT "issueId","url" FROM "Attachment" WHERE lower("url") = lower($1)"#,
    )
    .bind(&url)
    .fetch_all(db.reader())
    .await
    .map_err(|_| DomainError::Internal("Could not check attachment access".into()))?;
    if linked.is_some() && records.is_empty() {
        return Err(missing());
    }
    for (id, recorded) in records {
        if recorded != url || linked.is_some_and(|expected| expected != id) {
            return Err(missing());
        }
        visible_issue_row(db, actor, &id).await?;
    }
    Ok(())
}

pub async fn list_attachments(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let rows: Vec<(String, String, String, i64, String, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "url", "name", "size", "contentType", "createdAt"
        FROM "Attachment" WHERE "issueId" = $1 ORDER BY "createdAt" DESC
        "#,
    )
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, url, name, size, content_type, created)| {
            serde_json::json!({
                "id": id,
                "url": url,
                "name": name,
                "size": size,
                "contentType": content_type,
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

// --- Activity & Workflow History ---

pub async fn list_issue_activity(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Vec<Value>> {
    let issue = get_issue(db, actor, issue_ref).await?;
    let rows: Vec<(String, String, String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT a."id", a."field", a."fromValue", a."toValue", u."id", u."name", a."createdAt"
        FROM "IssueActivity" a
        JOIN "User" u ON u."id" = a."actorId"
        WHERE a."issueId" = $1
        ORDER BY a."createdAt" DESC
        LIMIT 100
        "#,
    )
    .bind(&issue.id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, field, from, to, uid, uname, created)| {
            serde_json::json!({
                "id": id,
                "field": field,
                "fromValue": from,
                "toValue": to,
                "actor": { "id": uid, "name": uname },
                "createdAt": ms_to_iso(created),
            })
        })
        .collect())
}

// --- Drafts ---

pub async fn list_drafts(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<(String, String, String, Option<String>, i64)> = sqlx::query_as(
        r#"
        SELECT "id", "title", "fields", "contextKey", "updatedAt"
        FROM "IssueDraft"
        WHERE "teamId" = $1 AND "userId" = $2
        ORDER BY "updatedAt" DESC
        "#,
    )
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(|e| DomainError::Internal(e.to_string()))?;

    Ok(rows
        .into_iter()
        .map(|(id, title, fields, ctx, updated)| {
            serde_json::json!({
                "id": id,
                "title": title,
                "fields": serde_json::from_str::<Value>(&fields).unwrap_or(Value::Object(Default::default())),
                "contextKey": ctx, "revision":updated,
                "updatedAt": ms_to_iso(updated),
            })
        })
        .collect())
}

pub async fn save_draft(
    db: &Database,
    actor: &TeamActor,
    draft_id: Option<&str>,
    title: &str,
    fields: Value,
) -> DomainResult<Value> {
    save_draft_checked(db, actor, draft_id, title, fields, None).await
}

pub async fn save_draft_checked(
    db: &Database,
    actor: &TeamActor,
    draft_id: Option<&str>,
    title: &str,
    fields: Value,
    expected: Option<i64>,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:write")?;
    assert_role(actor.role, Role::Member)?;
    if !fields.is_object() || title.len() > 500 || fields.to_string().len() > 250000 {
        return Err(DomainError::validation("Invalid draft fields or length"));
    }
    let id = draft_id.map(str::to_owned).unwrap_or_else(new_id);
    let mut tx = db.begin_write().await?;
    let current: Option<(String, String, i64)> =
        sqlx::query_as(r#"SELECT "userId","teamId","updatedAt" FROM "IssueDraft" WHERE id=$1"#)
            .bind(&id)
            .fetch_optional(tx.conn())
            .await
            .map_err(|e| DomainError::Internal(e.to_string()))?;
    if let Some((user, team, _)) = &current
        && (user != &actor.principal.user_id || team != &actor.team_id)
    {
        return Err(DomainError::not_found("Draft not found"));
    }
    let revision = current.map(|(_, _, rev)| rev);
    if expected.is_some_and(|value| value != revision.unwrap_or(0)) {
        return Err(DomainError::conflict(
            "Draft changed or was published",
            revision,
        ));
    }
    let now = now_ms().max(revision.unwrap_or_default().saturating_add(1));
    sqlx::query(r#"INSERT INTO "IssueDraft"(id,"teamId","userId",title,fields,"createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title,fields=excluded.fields,"updatedAt"=excluded."updatedAt"
        WHERE "IssueDraft"."userId"=excluded."userId" AND "IssueDraft"."teamId"=excluded."teamId""#)
        .bind(&id).bind(&actor.team_id).bind(&actor.principal.user_id).bind(title).bind(fields.to_string())
        .bind(now).bind(now).execute(tx.conn()).await.map_err(|e|DomainError::Internal(e.to_string()))?;
    tx.commit().await?;
    Ok(
        serde_json::json!({"id":id,"title":title,"fields":fields,"updatedAt":ms_to_iso(now),"revision":now}),
    )
}
