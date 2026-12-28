use crate::issues::{UpdateIssueInput, apply_proposal_tx, get_issue};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use verk_db::{Database, WriteTx};
use verk_domain::{DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, now_ms};

const DAY: i64 = 86_400_000;
#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    revision: i64,
    rotation: Vec<String>,
    required: Vec<String>,
    holidays: Vec<String>,
    sla_hours: Option<i64>,
}
fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
fn decode(raw: &str) -> DomainResult<Policy> {
    serde_json::from_str(raw).map_err(|_| DomainError::validation("Invalid triage policy"))
}
fn elapsed(start: i64, end: i64, p: &Policy) -> f64 {
    let mut ms = end.saturating_sub(start).max(0);
    for date in &p.holidays {
        if let Ok(day) = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
            let from = day
                .and_hms_opt(0, 0, 0)
                .unwrap()
                .and_utc()
                .timestamp_millis();
            ms -= (end.min(from + DAY) - start.max(from)).max(0);
        }
    }
    ms.max(0) as f64 / 3_600_000.0
}
async fn read(tx: &mut WriteTx, team: &str) -> DomainResult<Policy> {
    let raw: Option<String> =
        sqlx::query_scalar(r#"SELECT policy FROM "TriagePolicy" WHERE "teamId"=$1"#)
            .bind(team)
            .fetch_optional(tx.conn())
            .await
            .map_err(storage)?;
    raw.as_deref()
        .map(decode)
        .transpose()
        .map(Option::unwrap_or_default)
}
async fn on_call(
    tx: &mut WriteTx,
    team: &str,
    p: &Policy,
    at: i64,
) -> DomainResult<Option<String>> {
    if p.rotation.is_empty() || p.holidays.contains(&ms_to_iso(at)[..10].to_string()) {
        return Ok(None);
    }
    let index = (at.div_euclid(DAY) as usize) % p.rotation.len();
    sqlx::query_scalar(r#"SELECT m."userId" FROM jsonb_array_elements_text($1::jsonb) WITH ORDINALITY AS j(value,key) JOIN "Membership" m ON m."userId"=j.value JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$2 AND u.disabled=0 AND m.role!='GUEST' ORDER BY (j.key-1+$3-$4)%$5 LIMIT 1"#)
        .bind(json!(p.rotation).to_string()).bind(team).bind(p.rotation.len() as i64).bind(index as i64).bind(p.rotation.len() as i64)
        .fetch_optional(tx.conn()).await.map_err(storage)
}
pub(crate) async fn assignee(
    tx: &mut WriteTx,
    team: &str,
    at: i64,
) -> DomainResult<Option<String>> {
    let p = read(tx, team).await?;
    on_call(tx, team, &p, at).await
}
pub async fn policy(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let p = read(&mut tx, &actor.team_id).await?;
    let current = on_call(&mut tx, &actor.team_id, &p, now_ms()).await?;
    tx.commit().await?;
    Ok(
        json!({"policy":p,"onCall":current,"members":crate::teams::list_team_members(db,actor).await?}),
    )
}
pub async fn configure(db: &Database, actor: &TeamActor, mut p: Policy) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let unique = |items: &[String]| {
        items.iter().collect::<std::collections::HashSet<_>>().len() == items.len()
    };
    if !unique(&p.rotation)
        || p.rotation.len() > 200
        || !unique(&p.required)
        || !unique(&p.holidays)
        || p.holidays.len() > 366
        || p.required.iter().any(|v| {
            !matches!(
                v.as_str(),
                "priority"
                    | "project"
                    | "assignee"
                    | "estimate"
                    | "description"
                    | "label"
                    | "dueDate"
            )
        })
        || p.holidays
            .iter()
            .any(|v| v.len() != 10 || chrono::NaiveDate::parse_from_str(v, "%Y-%m-%d").is_err())
        || p.sla_hours.is_some_and(|h| !(1..=8760).contains(&h))
    {
        return Err(DomainError::validation(
            "Check members, required fields, holiday dates and response hours",
        ));
    }
    let mut tx = db.begin_write().await?;
    let old = read(&mut tx, &actor.team_id).await?;
    if p.revision != old.revision {
        return Err(DomainError::conflict(
            "Refresh triage settings",
            Some(old.revision),
        ));
    }
    let count:i64=sqlx::query_scalar(r#"SELECT count(*) FROM "Membership" m JOIN "User" u ON m."userId"=u.id WHERE m."teamId"=$1 AND m.role!='GUEST' AND u.disabled=0 AND m."userId" IN (SELECT value FROM jsonb_array_elements_text($2::jsonb) AS elements(value))"#)
        .bind(&actor.team_id).bind(json!(p.rotation).to_string()).fetch_one(tx.conn()).await.map_err(storage)?;
    if count != p.rotation.len() as i64 {
        return Err(DomainError::validation("Choose active members of the team"));
    }
    p.revision += 1;
    sqlx::query(r#"INSERT INTO "TriagePolicy"("teamId",policy,revision,"updatedAt") VALUES($1,$2,$3,$4) ON CONFLICT("teamId") DO UPDATE SET policy=excluded.policy,revision=excluded.revision,"updatedAt"=excluded."updatedAt""#)
        .bind(&actor.team_id).bind(json!(p).to_string()).bind(p.revision).bind(now_ms()).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "triage.configured",
        "Team",
        &actor.team_id,
        "Updated triage policy",
    )
    .await?;
    tx.commit().await?;
    Ok(json!(p))
}
pub async fn decide(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    decision: &str,
    snooze: Option<i64>,
    revision: Option<i64>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:write")?;
    let mut tx = db.begin_write().await?;
    let now = now_ms();
    let issue = get_issue(db, actor, id).await?;
    if revision.is_some_and(|rev| rev != issue.revision) {
        return Err(DomainError::conflict(
            "Refresh this triage item",
            Some(issue.revision),
        ));
    }
    let (start,hours):(i64,f64)=sqlx::query_as(r#"SELECT "triageAt","triageElapsedHours" FROM "Issue" WHERE "teamId"=$1 AND id=$2 AND "archivedAt" IS NULL AND "triageAt" IS NOT NULL AND status NOT IN ('DONE','CANCELLED')"#)
        .bind(&actor.team_id).bind(&issue.id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(||DomainError::not_found("Issue is no longer queued"))?;
    let p = read(&mut tx, &actor.team_id).await?;
    let event = match decision {
        "accept" | "decline" | "duplicate" => {
            if decision == "accept" {
                let missing = p
                    .required
                    .iter()
                    .filter(|v| match v.as_str() {
                        "priority" => issue.priority == "NONE",
                        "assignee" => issue.assignee_id.is_none(),
                        "project" => issue.project_id.is_none(),
                        "dueDate" => issue.due_date.is_none(),
                        "description" => issue.description.trim().is_empty(),
                        "label" => issue.labels.is_empty(),
                        "estimate" => issue.estimate == "NONE",
                        _ => false,
                    })
                    .cloned()
                    .collect::<Vec<_>>();
                if !missing.is_empty() {
                    return Err(DomainError::validation(format!(
                        "Complete these fields first: {}",
                        missing.join(", ")
                    )));
                }
            }
            let event = apply_proposal_tx(
                &mut tx,
                actor,
                actor,
                &issue.id,
                UpdateIssueInput {
                    status: Some(
                        if decision == "accept" {
                            "TODO"
                        } else {
                            "CANCELLED"
                        }
                        .into(),
                    ),
                    revision: Some(issue.revision),
                    ..Default::default()
                },
            )
            .await?;
            sqlx::query(r#"UPDATE "Issue" SET "triageAt"=NULL,"triageSnoozedAt"=NULL,"triageEscalatedAt"=NULL,"triageElapsedHours"=0 WHERE id=$1 AND "teamId"=$2"#).bind(&issue.id).bind(&actor.team_id).execute(tx.conn()).await.map_err(storage)?;
            event
        }
        "snooze" | "wake" => {
            let until = if decision == "wake" {
                now
            } else {
                snooze.unwrap_or(now + DAY)
            };
            if (decision == "wake" && start <= now)
                || (decision == "snooze" && (until <= now || until > now + 365 * DAY))
            {
                return Err(DomainError::validation(
                    "Choose a future time within a year or wake a snoozed issue",
                ));
            }
            sqlx::query(r#"UPDATE "Issue" SET "triageAt"=$1,"triageSnoozedAt"=$2,"triageElapsedHours"=$3,revision=revision+1,"updatedAt"=$4 WHERE "teamId"=$5 AND id=$6 AND revision=$7"#)
              .bind(until).bind((until>now).then_some(now)).bind(hours+elapsed(start,now,&p)).bind(now).bind(&actor.team_id).bind(&issue.id).bind(issue.revision).execute(tx.conn()).await.map_err(storage)?;
            crate::events::record_domain_event_tx(tx.conn(),&actor.team_id,Some(&actor.workspace_id),"issue.updated",Some(&actor.principal.user_id),"Issue",Some(&issue.id),
                json!({"id":issue.id,"issueId":issue.id,"triageAt":ms_to_iso(until),"decision":decision,"revision":issue.revision+1})).await?
        }
        _ => return Err(DomainError::validation("Unknown triage decision")),
    };
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "triage.decided",
        "Issue",
        &issue.id,
        decision,
    )
    .await?;
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, false, &event).await;
    Ok(json!({"ok":true,"issueId":issue.id,"decision":decision,"revision":issue.revision+1}))
}

pub async fn tick(db: &Database) -> DomainResult<()> {
    let now = now_ms();
    let teams:Vec<String>=sqlx::query_scalar(r#"SELECT DISTINCT "teamId" FROM "Issue" WHERE "archivedAt" IS NULL AND "triageAt"<=$1 AND status NOT IN ('DONE','CANCELLED') AND ("triageSnoozedAt" IS NOT NULL OR "teamId" IN (SELECT "teamId" FROM "TriagePolicy"))"#)
       .bind(now).fetch_all(db.reader()).await.map_err(storage)?;
    for team in teams {
        let mut tx = db.begin_write().await?;
        let policy = read(&mut tx, &team).await?;
        let current = on_call(&mut tx, &team, &policy, now).await?;
        let rows:Vec<(String,i64,f64,Option<i64>,Option<i64>)>=sqlx::query_as(r#"SELECT id,"triageAt","triageElapsedHours","triageSnoozedAt","triageEscalatedAt" FROM "Issue" i WHERE "teamId"=$1 AND "triageAt"<=$2 AND "archivedAt" IS NULL AND status NOT IN ('DONE','CANCELLED') AND ("triageSnoozedAt" IS NOT NULL OR ("triageEscalatedAt" IS NULL AND $3::bigint IS NOT NULL)) AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)"#)
            .bind(&team).bind(now).bind(policy.sla_hours).fetch_all(tx.conn()).await.map_err(storage)?;
        for (id, start, prior, snoozed, escalated) in rows {
            let overdue = escalated.is_none()
                && policy
                    .sla_hours
                    .is_some_and(|target| prior + elapsed(start, now, &policy) >= target as f64)
                && !policy
                    .holidays
                    .iter()
                    .any(|v| ms_to_iso(now).starts_with(v));
            if !overdue && snoozed.is_none() {
                continue;
            }
            let recipient:Option<String>=sqlx::query_scalar(r#"SELECT m."userId" FROM "Issue" i JOIN "Membership" m ON m."teamId"=i."teamId" JOIN "User" u ON u.id=m."userId"
             WHERE i.id=$1 AND i."teamId"=$2 AND u.disabled=0 AND m.role!='GUEST' AND (m.role IN ('ADMIN','OWNER') OR m."userId" IN (i."assigneeId",$3))
             AND (i.visibility!='RESTRICTED' OR m.role IN ('ADMIN','OWNER') OR m."userId" IN (i."assigneeId",i."creatorId"))
             ORDER BY CASE WHEN m."userId"=$4 THEN 0 WHEN m."userId"=i."assigneeId" THEN 1 ELSE 2 END,m."userId" LIMIT 1"#)
             .bind(&id).bind(&team).bind(&current).bind(&current).fetch_optional(tx.conn()).await.map_err(storage)?;
            if let Some(user) = recipient {
                let title = if overdue {
                    "Triage response overdue"
                } else {
                    "Triage snooze ended"
                };
                crate::customers_inbox::create_notification_tx(
                    &mut tx,
                    &user,
                    &team,
                    Some(&id),
                    "REMINDER",
                    title,
                    "Review this issue in Triage",
                )
                .await?;
            } else {
                continue;
            }
            sqlx::query(r#"UPDATE "Issue" SET "triageSnoozedAt"=NULL,"triageEscalatedAt"=COALESCE("triageEscalatedAt",$1),revision=revision+1,"updatedAt"=$2 WHERE id=$3 AND "teamId"=$4"#)
              .bind(overdue.then_some(now)).bind(now).bind(&id).bind(&team).execute(tx.conn()).await.map_err(storage)?;
        }
        tx.commit().await?;
    }
    Ok(())
}
