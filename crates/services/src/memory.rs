//! Decisions and plans start as reviewable drafts. No model output is applied
//! without a separate, interactive review against the current source issue.
use crate::isolated_runs::redact_credentials;
use crate::issues::{
    CreateIssueInput, IssueDto, ListIssuesFilter, create_issue_tx, get_issue, issue_query,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use verk_db::Database;
use verk_domain::{
    AuthVia, DomainError, DomainResult, Role, TeamActor, assert_role, new_id, now_ms,
    parse_iso_to_ms,
};

fn storage(e: sqlx::Error) -> DomainError {
    if e.as_database_error()
        .is_some_and(|d| d.is_unique_violation())
    {
        return DomainError::conflict(
            "A decision already exists for this topic. Refresh and review the existing record.",
            None,
        );
    }
    DomainError::Internal("Unable to access product memory".into())
}

fn clean(value: &str, max: usize) -> DomainResult<String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max || value.contains('\0') {
        return Err(DomainError::validation(format!(
            "Provide text between 1 and {max} characters"
        )));
    }
    Ok(redact_credentials(value))
}
fn member(actor: &TeamActor, scope: &str) -> DomainResult<()> {
    actor.principal.require_scope(scope)?;
    assert_role(actor.role, Role::Member)
}
fn reviewer(actor: &TeamActor) -> DomainResult<()> {
    member(actor, "issues:write")?;
    if actor.principal.via != AuthVia::Session || actor.role < Role::Admin {
        return Err(DomainError::forbidden(
            "Review requires a signed-in administrator",
        ));
    }
    Ok(())
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Proposal {
    pub issue: String,
    pub topic: String,
    pub statement: String,
    pub rationale: String,
    pub component: String,
    pub result_id: Option<String>,
    pub expires_at: Option<String>,
}

/// Save a deterministic recap of this execution. Capture explicit labelled
/// decision notes as proposals only. Ordinary prose stays in the recap.
pub(crate) async fn capture_tx(
    conn: &mut PgConnection,
    actor: &TeamActor,
    issue: &IssueDto,
    result_id: &str,
) -> DomainResult<()> {
    let summary:String=sqlx::query_scalar(
      r#"WITH recorded AS (
       INSERT INTO "AgentSession" ("resultId","teamId","issueId",progress,"createdAt")
       SELECT r.id,r."teamId",r."issueId",coalesce((SELECT jsonb_agg(p.note ORDER BY p.at)
         FROM (SELECT a."toValue" AS note,a."createdAt" AS at FROM "IssueActivity" a
           WHERE a."issueId"=r."issueId" AND a.field='agentProgress' AND a."createdAt">=c."claimedAt"
           ORDER BY a."createdAt" DESC LIMIT 8) p),'[]'),r."submittedAt"
       FROM "AgentResult" r JOIN "AgentClaim" c ON c."claimId"=r.id
       WHERE r.id=$1 AND r."teamId"=$2 AND r."issueId"=$3
       RETURNING "resultId")
       SELECT r.summary FROM recorded s JOIN "AgentResult" r ON r.id=s."resultId""#
    ).bind(result_id).bind(&actor.team_id).bind(&issue.id).fetch_one(&mut *conn).await.map_err(storage)?;
    let field = |tag: &str| {
        summary
            .lines()
            .find_map(|l| l.trim().strip_prefix(tag).map(str::trim))
            .unwrap_or_default()
            .to_owned()
    };
    let p = Proposal {
        topic: field("Topic:"),
        statement: field("Decision:"),
        component: field("Component:"),
        rationale: field("Rationale:"),
        result_id: Some(result_id.into()),
        expires_at: Some(field("Expires:")).filter(|s| !s.is_empty()),
        ..Default::default()
    };
    if let Ok(valid) = validated(p) {
        insert_decision(conn, actor, issue, valid).await?;
    }
    Ok(())
}

struct Draft {
    topic: String,
    component: String,
    statement: String,
    rationale: String,
    result: Option<String>,
    expires: Option<i64>,
}
fn validated(p: Proposal) -> DomainResult<Draft> {
    let expires = p
        .expires_at
        .map(|s| {
            parse_iso_to_ms(&s)
                .filter(|t| *t > now_ms())
                .ok_or_else(|| DomainError::validation("Choose a future expiration date"))
        })
        .transpose()?;
    let topic = clean(
        &p.topic.split_whitespace().collect::<Vec<_>>().join(" "),
        100,
    )?;
    Ok(Draft {
        topic,
        component: clean(&p.component, 200)?,
        statement: clean(&p.statement, 2400)?,
        rationale: clean(&p.rationale, 2400)?,
        result: p.result_id,
        expires,
    })
}

async fn insert_decision(
    conn: &mut PgConnection,
    actor: &TeamActor,
    issue: &IssueDto,
    p: Draft,
) -> DomainResult<Value> {
    let id = new_id();
    sqlx::query(r#"INSERT INTO "ProductDecision"
       (id,"teamId","issueId","projectId","resultId","authorId","sourceRevision",topic,component,statement,rationale,"expiresAt","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)"#)
      .bind(&id).bind(&actor.team_id).bind(&issue.id).bind(&issue.project_id).bind(p.result).bind(&actor.principal.user_id)
      .bind(issue.revision).bind(p.topic).bind(p.component).bind(p.statement).bind(p.rationale).bind(p.expires).bind(now_ms())
      .execute(conn).await.map_err(storage)?;
    Ok(json!({"id":id,"status":"proposed"}))
}

pub async fn propose(db: &Database, actor: &TeamActor, p: Proposal) -> DomainResult<Value> {
    member(actor, "issues:write")?;
    let issue = get_issue(db, actor, &p.issue).await?;
    let p = validated(p)?;
    let mut tx = db.begin_write().await?;
    if let Some(result) = &p.result {
        let valid: bool = sqlx::query_scalar(
            r#"SELECT EXISTS(SELECT 1 FROM "AgentResult"
          WHERE id=$1 AND "issueId"=$2 AND "teamId"=$3)"#,
        )
        .bind(result)
        .bind(&issue.id)
        .bind(&actor.team_id)
        .fetch_one(tx.conn())
        .await
        .map_err(storage)?;
        if !valid {
            return Err(DomainError::not_found("Submission not found"));
        }
    }
    let out = insert_decision(tx.conn(), actor, &issue, p).await?;
    tx.commit().await?;
    Ok(out)
}

pub async fn overview(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let decisions = decisions(db, actor, None).await?;
    let proposed = decisions
        .iter()
        .filter(|d| d["status"] == "proposed")
        .collect::<Vec<_>>();
    Ok(
        json!({"pending":proposed.len(),"stale":decisions.iter().filter(|d|d["stale"]==true).count(),
        "proposals":proposed.iter().take(5).collect::<Vec<_>>()}),
    )
}

pub(crate) async fn decisions(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&IssueDto>,
) -> DomainResult<Vec<Value>> {
    decision_rows(db, actor, issue, false).await
}

pub(crate) async fn decision_rows(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&IssueDto>,
    brief: bool,
) -> DomainResult<Vec<Value>> {
    member(actor, "issues:read")?;
    let filter = ListIssuesFilter::default();
    let mut q = issue_query(
        r#"WITH visible AS (SELECT id,title,number,revision,"projectId" FROM "Issue""#,
        actor,
        &filter,
    );
    q.push(r#"), available AS (
      SELECT d.*, i.title,i.number, i.revision AS current_revision, v.decision AS verdict,
        d."expiresAt" IS NOT NULL AND d."expiresAt" <= (extract(epoch FROM statement_timestamp())*1000)::bigint AS expired
      FROM "ProductDecision" d JOIN visible i ON i.id=d."issueId" AND d."projectId" IS NOT DISTINCT FROM i."projectId"
      LEFT JOIN "AgentResultReview" v ON v."resultId"=d."resultId"
      WHERE d."teamId"="#).push_bind(&actor.team_id);
    if let Some(issue) = issue {
        q.push(r#" AND (d."projectId" IS NULL OR d."projectId"="#)
            .push_bind(&issue.project_id)
            .push(")");
    }
    q.push(r#") SELECT to_jsonb(d) || jsonb_build_object(
         'critical', d.critical=1,
         'conflicting',EXISTS(SELECT 1 FROM available n WHERE n.id<>d.id AND lower(n.topic)=lower(d.topic)
           AND n.status IN ('accepted','proposed') AND NOT n.expired AND n.statement<>d.statement
           AND (n."projectId" IS NULL OR d."projectId" IS NULL OR n."projectId"=d."projectId")
           AND n.verdict IS DISTINCT FROM 'request_changes'
           AND (n.status='accepted' OR n."resultId" IS NOT NULL OR n.current_revision=n."sourceRevision")),
         'identifier',"#).push_bind(&actor.team_key).push(r#"::text || '-' || d.number,
         'stale', (d.status IN ('accepted','proposed') AND d.expired)
          OR (d.status='proposed' AND (d.verdict IS NOT DISTINCT FROM 'request_changes'
            OR (d."resultId" IS NULL AND d.current_revision<>d."sourceRevision"))),
         'replacedById',(SELECT n.id FROM available n WHERE n."replacesId"=d.id LIMIT 1),
         'conflictId', old.id,'conflictStatement',old.statement,
         'replacesId', previous.id)
       FROM available d LEFT JOIN available old ON old.status='accepted'
         AND d.status='proposed' AND lower(d.topic)=lower(old.topic)
         AND d."projectId" IS NOT DISTINCT FROM old."projectId"
       LEFT JOIN available previous ON previous.id=d."replacesId"
       "#);
    if brief {
        q.push(
            r#" WHERE d.status='accepted' ORDER BY d.expired, (d."issueId" IS NOT DISTINCT FROM "#,
        )
        .push_bind(issue.map(|i| &i.id))
        .push(r#") DESC, d.critical DESC,d."reviewedAt" DESC,d.id LIMIT 501"#);
    } else {
        q.push(r#" ORDER BY CASE d.status WHEN 'proposed' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, d."createdAt" DESC,d.id LIMIT 500"#);
    }
    q.build_query_scalar()
        .fetch_all(db.reader())
        .await
        .map_err(storage)
}

pub async fn list(
    db: &Database,
    actor: &TeamActor,
    issue_ref: Option<&str>,
) -> DomainResult<Value> {
    member(actor, "issues:read")?;
    let issue = match issue_ref {
        Some(r) => Some(get_issue(db, actor, r).await?),
        None => None,
    };
    let decisions = decisions(db, actor, issue.as_ref()).await?;
    let filter = ListIssuesFilter::default();
    let mut q = issue_query(
        r#"WITH visible AS (SELECT id,number,title,revision FROM "Issue""#,
        actor,
        &filter,
    );
    if let Some(issue) = &issue {
        q.push(" AND id=").push_bind(&issue.id);
    }
    q.push(r#"), unfinished AS (
      SELECT h."claimId",h."teamId",h."issueId",h."agentName",h."claimedAt",h."endedAt",h.state,h.note
      FROM "AgentClaimHistory" h JOIN visible i ON h."issueId"=i.id WHERE h."teamId"="#)
      .push_bind(&actor.team_id).push(r#"
      UNION ALL
      SELECT c."claimId",c."teamId",c."issueId",c."agentName",c."claimedAt",
          CASE WHEN c.state='active' AND c."leaseExpiresAt"<=(extract(epoch FROM statement_timestamp())*1000)::bigint
               THEN c."leaseExpiresAt" ELSE c."updatedAt" END,
          CASE WHEN c.state='released' THEN 'released' WHEN c."leaseExpiresAt"<=(extract(epoch FROM statement_timestamp())*1000)::bigint THEN 'expired' ELSE 'active' END,
          c.note FROM "AgentClaim" c JOIN visible i ON i.id=c."issueId" WHERE c.state IN ('active','released') AND c.result IS NULL AND c."teamId"="#)
      .push_bind(&actor.team_id).push(r#" ORDER BY "endedAt" DESC,"claimId" LIMIT 25
    ), sessions AS (
      SELECT s."resultId",s."createdAt",s.progress,r."agentName",r."issueId",r.summary,r.tests,r.risks,
           r.branch,r."commit",r."resultUrl",i.title,i.number,v.decision,v.note,
           r."inputTokens",r."outputTokens",r."costMicros",'submitted'::text AS state,s."resultId" AS "sessionId"
      FROM "AgentSession" s JOIN "AgentResult" r ON s."resultId"=r.id AND r."teamId"=s."teamId"
      JOIN visible i ON i.id=s."issueId" LEFT JOIN "AgentResultReview" v ON v."resultId"=s."resultId"
      WHERE s."teamId"="#).push_bind(&actor.team_id).push(r#"
      UNION ALL
      SELECT NULL,u."endedAt",coalesce((SELECT jsonb_agg(p.note ORDER BY p.at) FROM
          (SELECT a."toValue" AS note,a."createdAt" AS at FROM "IssueActivity" a
           WHERE a."issueId"=u."issueId" AND a.field='agentProgress' AND a."createdAt" BETWEEN u."claimedAt" AND u."endedAt"
           ORDER BY a."createdAt" DESC LIMIT 8) p),'[]'),
           u."agentName",u."issueId",u.note,'','','','','',i.title,i.number,NULL,NULL,NULL,NULL,NULL,u.state,u."claimId"
      FROM unfinished u JOIN visible i ON i.id=u."issueId"
      ORDER BY "createdAt" DESC,"sessionId" LIMIT 25
    ), plans AS (
       SELECT p.*,i.title,i.number,p."sourceRevision"<>i.revision AS stale
       FROM "TaskPlan" p JOIN visible i ON i.id=p."issueId" WHERE p."teamId"="#)
      .push_bind(&actor.team_id).push(r#" ORDER BY p.status='proposed' DESC,p."createdAt" DESC LIMIT 50)
       SELECT jsonb_build_object('sessions',coalesce((SELECT jsonb_agg(s) FROM sessions s),'[]'),
             'plans',coalesce((SELECT jsonb_agg(p) FROM plans p),'[]'))"#);
    let mut data: Value = q
        .build_query_scalar()
        .fetch_one(db.reader())
        .await
        .map_err(storage)?;
    if let Some(sessions) = data["sessions"].as_array_mut() {
        for session in sessions {
            for field in [
                "summary",
                "tests",
                "risks",
                "note",
                "agentName",
                "branch",
                "commit",
            ] {
                if let Some(value) = session[field].as_str() {
                    session[field] = Value::String(redact_credentials(value));
                }
            }
            if let Some(notes) = session["progress"].as_array_mut() {
                for note in notes {
                    if let Some(value) = note.as_str() {
                        *note = Value::String(redact_credentials(value));
                    }
                }
            }
        }
    }
    data["decisions"] = Value::Array(decisions);
    Ok(data)
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Review {
    pub action: String,
    #[serde(default)]
    pub critical: bool,
    pub replaces_id: Option<String>,
    #[serde(default)]
    pub note: String,
}

async fn lock_source(
    tx: &mut verk_db::WriteTx,
    actor: &TeamActor,
    issue: &IssueDto,
) -> DomainResult<()> {
    let current:Option<i64>=sqlx::query_scalar(
        r#"SELECT revision FROM "Issue" WHERE id=$1 AND "teamId"=$2 AND "archivedAt" IS NULL
           AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" WHERE "issueId"=$1 AND "purgedAt" IS NULL) FOR UPDATE"#)
        .bind(&issue.id).bind(&actor.team_id).fetch_optional(tx.conn()).await.map_err(storage)?;
    if current != Some(issue.revision) {
        return Err(DomainError::conflict(
            "Source issue changed. Refresh and review again.",
            current,
        ));
    }
    Ok(())
}

pub async fn review(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    input: Review,
) -> DomainResult<Value> {
    reviewer(actor)?;
    let accept = match input.action.as_str() {
        "accept" => true,
        "reject" => false,
        _ => return Err(DomainError::validation("Choose accept or reject")),
    };
    let note = if input.note.trim().is_empty() {
        String::new()
    } else {
        clean(&input.note, 1200)?
    };
    let d = decisions(db, actor, None)
        .await?
        .into_iter()
        .find(|d| d["id"] == id)
        .ok_or_else(|| DomainError::not_found("Decision not found"))?;
    let issue = get_issue(db, actor, d["issueId"].as_str().unwrap_or_default()).await?;
    if d["status"] != "proposed" || (accept && d["stale"] == true) {
        return Err(DomainError::conflict(
            "Decision changed or expired. Propose an updated decision.",
            None,
        ));
    }
    if accept && !d["resultId"].is_null() && d["verdict"] != "accept" {
        return Err(DomainError::conflict(
            "Accept the source submission before confirming this decision.",
            None,
        ));
    }
    let mut tx = db.begin_write().await?;
    lock_source(&mut tx, actor, &issue).await?;
    if accept {
        if input.replaces_id.as_deref() != d["conflictId"].as_str() {
            return Err(DomainError::conflict(
                "Review the existing decision and explicitly confirm its replacement.",
                None,
            ));
        }
        if let Some(old) = &input.replaces_id {
            let changed = sqlx::query(
                r#"UPDATE "ProductDecision" SET status='superseded', revision=revision+1
                WHERE id=$1 AND "teamId"=$2 AND status='accepted'"#,
            )
            .bind(old)
            .bind(&actor.team_id)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
            if changed.rows_affected() != 1 {
                return Err(DomainError::conflict("The original decision changed", None));
            }
        }
    }
    let status = if accept { "accepted" } else { "rejected" };
    let changed = sqlx::query(
        r#"UPDATE "ProductDecision" SET status=$1,revision=revision+1,
       "reviewedAt"=$2,"reviewerId"=$3,"reviewNote"=$4,"replacesId"=$5, critical=$8
       WHERE id=$6 AND "teamId"=$7 AND status='proposed' AND
       ($1='rejected' OR "expiresAt" IS NULL OR "expiresAt">$2)"#,
    )
    .bind(status)
    .bind(now_ms())
    .bind(&actor.principal.user_id)
    .bind(note)
    .bind(input.replaces_id.filter(|_| accept))
    .bind(id)
    .bind(&actor.team_id)
    .bind(i64::from(accept && input.critical))
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "This proposal has already been reviewed or expired",
            None,
        ));
    }
    tx.commit().await?;
    Ok(json!({"id":id,"status":status}))
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Step {
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub depends_on: Vec<usize>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub issue: String,
    pub steps: Vec<Step>,
}

fn validate_steps(steps: &mut [Step]) -> DomainResult<()> {
    if !(1..=12).contains(&steps.len()) {
        return Err(DomainError::validation("Choose 1 to 12 steps"));
    }
    let mut titles = std::collections::HashSet::new();
    for (index, step) in steps.iter_mut().enumerate() {
        step.title = clean(&step.title, 160)?;
        step.description = clean(&step.description, 4000)?;
        if !titles.insert(step.title.to_lowercase()) {
            return Err(DomainError::validation("Give each task a distinct title"));
        }
        if step.depends_on.iter().any(|n| *n == 0 || *n > index) {
            return Err(DomainError::validation(
                "Each dependency must reference an earlier step, starting at 1",
            ));
        }
        step.depends_on.sort_unstable();
        step.depends_on.dedup();
    }
    Ok(())
}

pub async fn plan(db: &Database, actor: &TeamActor, mut p: Plan) -> DomainResult<Value> {
    member(actor, "issues:write")?;
    let issue = get_issue(db, actor, &p.issue).await?;
    validate_steps(&mut p.steps)?;
    let id = new_id();
    let mut tx = db.begin_write().await?;
    lock_source(&mut tx, actor, &issue).await?;
    sqlx::query(r#"INSERT INTO "TaskPlan" (id,"teamId","issueId","sourceRevision","authorId",steps,"createdAt")
      VALUES ($1,$2,$3,$4,$5,$6,$7)"#).bind(&id).bind(&actor.team_id).bind(&issue.id).bind(issue.revision)
      .bind(&actor.principal.user_id).bind(json!(p.steps)).bind(now_ms())
      .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    Ok(json!({"id":id,"status":"proposed"}))
}

pub async fn apply_plan(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    action: &str,
    allow_private: bool,
) -> DomainResult<Value> {
    reviewer(actor)?;
    let apply = match action {
        "apply" => true,
        "reject" => false,
        _ => return Err(DomainError::validation("Choose apply or reject")),
    };
    let issue_id: String =
        sqlx::query_scalar(r#"SELECT "issueId" FROM "TaskPlan" WHERE id=$1 AND "teamId"=$2"#)
            .bind(id)
            .bind(&actor.team_id)
            .fetch_optional(db.reader())
            .await
            .map_err(storage)?
            .ok_or_else(|| DomainError::not_found("Plan not found"))?;
    let source = get_issue(db, actor, &issue_id).await?;
    let mut tx = db.begin_write().await?;
    lock_source(&mut tx, actor, &source).await?;
    let (revision, steps): (i64, Value) = sqlx::query_as(
        r#"SELECT "sourceRevision",steps FROM "TaskPlan"
        WHERE id=$1 AND "teamId"=$2 AND status='proposed' FOR UPDATE"#,
    )
    .bind(id)
    .bind(&actor.team_id)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(|| DomainError::conflict("Plan already reviewed", None))?;
    let mut created: Vec<String> = Vec::new();
    let mut events = Vec::new();
    if apply {
        if revision != source.revision {
            return Err(DomainError::conflict(
                "The issue changed. Review it and prepare a new plan.",
                Some(source.revision),
            ));
        }
        let mut steps: Vec<Step> = serde_json::from_value(steps)
            .map_err(|_| DomainError::validation("Invalid task plan"))?;
        validate_steps(&mut steps)?;
        for step in steps {
            let (child, event) = create_issue_tx(
                &mut tx,
                actor,
                CreateIssueInput {
                    title: step.title,
                    description: Some(step.description),
                    parent_id: Some(source.id.clone()),
                    status: Some("TODO".into()),
                    visibility: Some(source.visibility.clone()),
                    priority: Some(source.priority.clone()),
                    project_id: source.project_id.clone(),
                    cycle_id: source.cycle_id.clone(),
                    ..Default::default()
                },
            )
            .await?;
            for prior in step.depends_on {
                sqlx::query(
                    r#"INSERT INTO "IssueRelation" (id,"fromIssueId","toIssueId",type,"createdAt")
                   VALUES($1,$2,$3,'BLOCKS',$4)"#,
                )
                .bind(new_id())
                .bind(&created[prior - 1])
                .bind(&child)
                .bind(now_ms())
                .execute(tx.conn())
                .await
                .map_err(storage)?;
            }
            created.push(child);
            events.push(event);
        }
    }
    let status = if apply { "applied" } else { "rejected" };
    sqlx::query(r#"UPDATE "TaskPlan" SET status=$1,"reviewerId"=$2,"reviewedAt"=$3,"createdIssues"=$4 WHERE id=$5"#)
        .bind(status).bind(&actor.principal.user_id).bind(now_ms()).bind(json!(created)).bind(id)
        .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    for event in events {
        crate::events::dispatch_domain_event(db, allow_private, &event).await;
    }
    Ok(json!({"id":id,"status":status,"createdIssues":created}))
}
