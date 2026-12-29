use crate::issues::{CreateIssueInput, create_issue_tx, get_issue};
use crate::jobs::{EnqueueJobInput, enqueue_job_tx};
use chrono::{DateTime, Days, Months, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::{Value, json};
use verk_db::{Database, WriteTx};
use verk_domain::{
    AuthVia, DomainError, DomainResult, Principal, Role, TeamActor, assert_role, can_see_issue,
    ms_to_iso, new_id, now_ms, parse_iso_to_ms,
};

fn sql(error: sqlx::Error) -> DomainError {
    DomainError::Internal(error.to_string())
}
fn invalid() -> DomainError {
    DomainError::validation("Check the schedule time, interval and time zone")
}
fn stale() -> DomainError {
    DomainError::conflict("Schedule has changed. Reload before editing.", None)
}

#[derive(sqlx::FromRow)]
#[sqlx(rename_all = "camelCase")]
struct Rule {
    id: String,
    user_id: String,
    frequency: String,
    every: i64,
    anchor: i64,
    time_zone: String,
    next_at: i64,
    ends_at: Option<i64>,
    paused: bool,
    revision: i64,
}

impl Rule {
    // Always add calendar units to the original local anchor. This avoids month-end drift.
    fn next(&self, now: i64) -> DomainResult<Option<i64>> {
        let tz: Tz = self.time_zone.parse().map_err(|_| invalid())?;
        let anchor = DateTime::<Utc>::from_timestamp_millis(self.anchor)
            .ok_or_else(invalid)?
            .with_timezone(&tz)
            .naive_local();
        let every = u32::try_from(self.every)
            .ok()
            .filter(|n| (1..=365).contains(n))
            .ok_or_else(invalid)?;
        let local = DateTime::<Utc>::from_timestamp_millis(now)
            .ok_or_else(invalid)?
            .with_timezone(&tz)
            .naive_local();
        let days = (local.date() - anchor.date()).num_days().max(0) as u32;
        let rough = match self.frequency.as_str() {
            "DAILY" => days,
            "WEEKLY" => days / 7,
            "MONTHLY" => days / 31,
            "YEARLY" => days / 366,
            _ => return Err(invalid()),
        };
        let mut step = rough / every;
        loop {
            let offset = step.checked_mul(every).ok_or_else(invalid)?;
            let date = match self.frequency.as_str() {
                "DAILY" => anchor.checked_add_days(Days::new(offset.into())),
                "WEEKLY" => anchor.checked_add_days(Days::new(u64::from(offset) * 7)),
                "MONTHLY" => anchor.checked_add_months(Months::new(offset)),
                _ => anchor
                    .checked_add_months(Months::new(offset.checked_mul(12).ok_or_else(invalid)?)),
            }
            .ok_or_else(invalid)?;
            step += 1;
            // Pick the earlier instant on fall-back. Skip nonexistent wall times in spring.
            let Some(candidate) = tz.from_local_datetime(&date).earliest() else {
                continue;
            };
            let at = if offset == 0 {
                self.anchor
            } else {
                candidate.timestamp_millis()
            };
            if at > now {
                return Ok(self.ends_at.is_none_or(|end| at <= end).then_some(at));
            }
        }
    }
}

fn access(actor: &TeamActor, scope: &str) -> DomainResult<()> {
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope(scope)?;
    if actor.principal.service_account_id.is_some() {
        return Err(DomainError::forbidden("Use a personal credential"));
    }
    Ok(())
}

pub async fn list(db: &Database, actor: &TeamActor, issue_ref: &str) -> DomainResult<Value> {
    access(actor, "issues:read")?;
    let issue = get_issue(db, actor, issue_ref).await?;
    if issue.archived_at.is_some() {
        return Err(DomainError::not_found("Issue unavailable"));
    }
    let reminders:Vec<(String,String,i64,i64)>=sqlx::query_as(r#"SELECT "id","note","remindAt","revision" FROM "Reminder" WHERE "userId"=$1 AND "issueId"=$2 ORDER BY "remindAt""#)
        .bind(&actor.principal.user_id).bind(&issue.id).fetch_all(db.reader()).await.map_err(sql)?;
    let repeat = sqlx::query_as::<_, Rule>(r#"SELECT * FROM "RecurringIssue" WHERE "issueId"=$1"#)
        .bind(&issue.id)
        .fetch_optional(db.reader())
        .await
        .map_err(sql)?;
    Ok(
        json!({"issueId":issue.id,"canRepeat":issue.visibility=="TEAM",
            "reminders":reminders.into_iter().map(|(id,note,at,revision)|json!({"id":id,"note":note,"remindAt":ms_to_iso(at),"revision":revision})).collect::<Vec<_>>(),
            "repeat":repeat.map(|rule|json!({"id":rule.id,"userId":rule.user_id,"frequency":rule.frequency,"every":rule.every,"nextAt":ms_to_iso(rule.next_at),
                "endsAt":rule.ends_at.map(ms_to_iso),"paused":rule.paused,"revision":rule.revision,"timeZone":rule.time_zone,
                "canManage":actor.role>=Role::Admin||rule.user_id==actor.principal.user_id}))
        }),
    )
}

async fn queue(
    tx: &mut WriteTx,
    actor: &TeamActor,
    kind: &str,
    id: &str,
    revision: i64,
    at: i64,
) -> DomainResult<String> {
    enqueue_job_tx(
        tx,
        EnqueueJobInput {
            kind: kind.to_owned(),
            team_id: Some(actor.team_id.clone()),
            workspace_id: Some(actor.workspace_id.clone()),
            payload: json!({"id":id,"revision":revision}),
            run_at_ms: Some(at),
            max_attempts: Some(5),
            dedupe_key: Some(format!("{kind}:{id}:{revision}")),
        },
    )
    .await
}

pub async fn change(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    body: &Value,
) -> DomainResult<Value> {
    access(actor, "issues:write")?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let now = now_ms();
    let user = &actor.principal.user_id;
    let action = body["action"]
        .as_str()
        .unwrap_or(if body["remindAt"].is_string() {
            "remind"
        } else {
            ""
        });
    let id = body["id"].as_str().unwrap_or("");
    let revision = || {
        body["revision"]
            .as_i64()
            .filter(|n| *n >= 0)
            .ok_or_else(invalid)
    };
    let at = || {
        body["at"]
            .as_str()
            .or_else(|| body["remindAt"].as_str())
            .and_then(parse_iso_to_ms)
            .filter(|v| *v > now)
            .ok_or_else(invalid)
    };
    let mut tx = db.begin_write().await?;
    let current:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Issue" WHERE "id"=$1 AND "teamId"=$2 AND "archivedAt" IS NULL AND "revision"=$3)"#)
        .bind(&issue.id).bind(&actor.team_id).bind(issue.revision).fetch_one(tx.conn()).await.map_err(sql)?;
    if !current {
        return Err(stale());
    }
    let mut job = None;
    match action {
        "remind" => {
            let at = at()?;
            let note = body["note"].as_str().unwrap_or("").trim();
            if note.chars().count() > 500 {
                return Err(DomainError::validation(
                    "Reminder notes may contain up to 500 characters",
                ));
            }
            let rid = new_id();
            let added=sqlx::query(r#"INSERT INTO "Reminder" ("id","userId","issueId","note","remindAt") SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM "Reminder" WHERE "issueId"=$6 AND "userId"=$7)<20"#)
                .bind(&rid).bind(user).bind(&issue.id).bind(note).bind(at).bind(&issue.id).bind(user).execute(tx.conn()).await.map_err(sql)?;
            if added.rows_affected() != 1 {
                return Err(DomainError::validation("Remove an existing reminder first"));
            }
            job = Some(queue(&mut tx, actor, "issue.remind", &rid, 0, at).await?);
        }
        "cancel" => {
            sqlx::query(r#"DELETE FROM "Reminder" WHERE "id"=$1 AND "userId"=$2 AND "issueId"=$3"#)
                .bind(id)
                .bind(user)
                .bind(&issue.id)
                .execute(tx.conn())
                .await
                .map_err(sql)?;
        }
        "reschedule" => {
            let (at, rev) = (at()?, revision()?);
            let updated=sqlx::query(r#"UPDATE "Reminder" SET "revision"="revision"+1,"remindAt"=$1 WHERE "id"=$2 AND "userId"=$3 AND "issueId"=$4 AND "revision"=$5"#)
                .bind(at).bind(id).bind(user).bind(&issue.id).bind(rev).execute(tx.conn()).await.map_err(sql)?;
            if updated.rows_affected() != 1 {
                return Err(stale());
            }
            job = Some(queue(&mut tx, actor, "issue.remind", id, rev + 1, at).await?);
        }
        "repeat" => {
            if issue.visibility != "TEAM" {
                return Err(DomainError::validation(
                    "Only team-visible issues can repeat",
                ));
            }
            let at = at()?;
            let frequency = body["frequency"]
                .as_str()
                .filter(|v| matches!(*v, "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY"))
                .ok_or_else(invalid)?;
            let every = body["every"]
                .as_i64()
                .filter(|v| (1..=365).contains(v))
                .ok_or_else(invalid)?;
            let tz = body["timeZone"]
                .as_str()
                .filter(|zone| zone.parse::<Tz>().is_ok())
                .ok_or_else(invalid)?;
            let end = if body["endsAt"].is_null() {
                None
            } else {
                Some(
                    body["endsAt"]
                        .as_str()
                        .and_then(parse_iso_to_ms)
                        .filter(|v| *v >= at)
                        .ok_or_else(invalid)?,
                )
            };
            let rid = new_id();
            let result=sqlx::query(r#"INSERT INTO "RecurringIssue" ("id","issueId","userId","frequency","every","anchor","timeZone","nextAt","endsAt","updatedAt")
                VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT("issueId") DO NOTHING"#)
                .bind(&rid).bind(&issue.id).bind(user).bind(frequency).bind(every).bind(at).bind(tz).bind(at).bind(end).bind(now).execute(tx.conn()).await.map_err(sql)?;
            if result.rows_affected() != 1 {
                return Err(stale());
            }
            job = Some(queue(&mut tx, actor, "issue.repeat", &rid, 0, at).await?);
        }
        "stop" | "pause" | "resume" => {
            let rule = sqlx::query_as::<_, Rule>(
                r#"SELECT * FROM "RecurringIssue" WHERE "id"=$1 AND "issueId"=$2 AND "revision"=$3"#,
            )
            .bind(id)
            .bind(&issue.id)
            .bind(revision()?)
            .fetch_optional(tx.conn())
            .await
            .map_err(sql)?
            .ok_or_else(stale)?;
            if rule.user_id != *user && actor.role < Role::Admin {
                return Err(DomainError::forbidden(
                    "Only the series owner or an administrator can change this schedule",
                ));
            }
            if action == "stop" {
                sqlx::query(r#"DELETE FROM "RecurringIssue" WHERE "id"=$1"#)
                    .bind(id)
                    .execute(tx.conn())
                    .await
                    .map_err(sql)?;
            } else {
                let paused = action == "pause";
                let next = if paused {
                    rule.next_at
                } else {
                    if issue.visibility != "TEAM" {
                        return Err(invalid());
                    }
                    let at = rule
                        .next(now)?
                        .ok_or_else(|| DomainError::validation("The series has ended"))?;
                    job = Some(
                        queue(&mut tx, actor, "issue.repeat", id, rule.revision + 1, at).await?,
                    );
                    at
                };
                sqlx::query(r#"UPDATE "RecurringIssue" SET "paused"=$1,"revision"="revision"+1,"nextAt"=$2,"updatedAt"=$3 WHERE "id"=$4"#)
                    .bind(paused).bind(next).bind(now).bind(id).execute(tx.conn()).await.map_err(sql)?;
            }
        }
        _ => return Err(DomainError::validation("Unknown schedule action")),
    }
    tx.commit().await?;
    let mut result = list(db, actor, &issue.id).await?;
    if let Some(job) = job {
        result["jobId"] = json!(job)
    }
    if body["remindAt"].is_string() {
        result["remindAt"] = json!(ms_to_iso(at()?))
    }
    Ok(result)
}

pub(crate) async fn archive_tx(tx: &mut WriteTx, issue_id: &str) -> DomainResult<()> {
    sqlx::query(r#"DELETE FROM "Reminder" WHERE "issueId"=$1"#)
        .bind(issue_id)
        .execute(tx.conn())
        .await
        .map_err(sql)?;
    sqlx::query(r#"UPDATE "RecurringIssue" SET "revision"="revision"+1,"paused"=true,"updatedAt"=$1 WHERE "issueId"=$2"#)
        .bind(now_ms()).bind(issue_id).execute(tx.conn()).await.map_err(sql)?;
    Ok(())
}

async fn worker_actor(tx: &mut WriteTx, team: &str, user: &str) -> DomainResult<Option<TeamActor>> {
    let row: Option<(String, String, String, String)> = sqlx::query_as(
        r#"SELECT m."role",t."workspaceId",t."key",t."slug" FROM "Membership" m
        JOIN "User" u ON m."userId"=u."id" JOIN "Team" t ON t."id"=m."teamId"
        WHERE m."teamId"=$1 AND u."id"=$2 AND u."disabled"=0 AND m."role"!='GUEST'"#,
    )
    .bind(team)
    .bind(user)
    .fetch_optional(tx.conn())
    .await
    .map_err(sql)?;
    let Some((role, workspace_id, team_key, team_slug)) = row else {
        return Ok(None);
    };
    Ok(Some(TeamActor {
        team_id: team.into(),
        workspace_id,
        team_key,
        team_slug,
        role: role.parse()?,
        guest_project_ids: vec![],
        principal: Principal {
            user_id: user.into(),
            via: AuthVia::Session,
            email: String::new(),
            name: None,
            api_key_id: None,
            service_account_id: None,
            scopes: vec!["issues:write".into()],
        },
    }))
}

pub(crate) async fn execute(
    db: &Database,
    team: &str,
    kind: &str,
    payload: &Value,
    allow_private: bool,
) -> DomainResult<()> {
    let mut tx = db.begin_write().await?;
    let now = now_ms();
    let id = payload["id"].as_str();
    let rev = payload["revision"].as_i64().unwrap_or(-1);
    if kind == "issue.remind" {
        let (issue, user, note) = if let Some(id) = id {
            let row:Option<(String,String,String)>=sqlx::query_as(r#"DELETE FROM "Reminder" WHERE "id"=$1 AND "revision"=$2 AND "remindAt"<=$3
                AND "issueId" IN (SELECT "id" FROM "Issue" WHERE "teamId"=$4) RETURNING "issueId","userId","note""#)
                .bind(id).bind(rev).bind(now).bind(team).fetch_optional(tx.conn()).await.map_err(sql)?;
            let Some(row) = row else { return Ok(()) };
            row
        } else {
            // Pending reminders created by earlier desktop versions lack a Reminder row.
            (
                payload["issueId"].as_str().ok_or_else(invalid)?.to_string(),
                payload["userId"].as_str().ok_or_else(invalid)?.to_string(),
                String::new(),
            )
        };
        let source: Option<(String, String, String, Option<String>)> = sqlx::query_as(
            r#"SELECT "title","visibility","creatorId","assigneeId" FROM "Issue"
            WHERE "teamId"=$1 AND "id"=$2 AND "archivedAt" IS NULL"#,
        )
        .bind(team)
        .bind(&issue)
        .fetch_optional(tx.conn())
        .await
        .map_err(sql)?;
        if let Some((title, visibility, creator, assignee)) = source
            && let Some(actor) = worker_actor(&mut tx, team, &user).await?
            && can_see_issue(
                actor.role,
                &user,
                &[],
                &visibility,
                None,
                &creator,
                assignee.as_deref(),
            )
        {
            crate::customers_inbox::create_notification_tx(
                &mut tx,
                &user,
                team,
                Some(&issue),
                "REMINDER",
                &format!("Reminder: {title}"),
                &note,
            )
            .await?;
        }
        return tx.commit().await;
    }
    let id = id.ok_or_else(invalid)?;
    let rule = sqlx::query_as::<_, Rule>(
        r#"SELECT r.* FROM "RecurringIssue" r JOIN "Issue" i ON i."id"=r."issueId"
        WHERE r."id"=$1 AND r."revision"=$2 AND r."paused"=false AND r."nextAt"<=$3 AND i."teamId"=$4"#,
    )
    .bind(id)
    .bind(rev)
    .bind(now)
    .bind(team)
    .fetch_optional(tx.conn())
    .await
    .map_err(sql)?;
    let Some(rule) = rule else { return Ok(()) };
    let actor = worker_actor(&mut tx, team, &rule.user_id).await?;
    let source:Option<(String,String,String,String,Option<String>,Option<String>)>=sqlx::query_as(r#"
        SELECT i."id",i."title",i."description",i."priority",i."projectId",
        (SELECT m."userId" FROM "Membership" m JOIN "User" u ON u."id"=m."userId" WHERE m."userId"=i."assigneeId" AND m."teamId"=i."teamId" AND u."disabled"=0)
        FROM "Issue" i JOIN "RecurringIssue" r ON r."issueId"=i."id"
        WHERE r."id"=$1 AND i."teamId"=$2 AND i."archivedAt" IS NULL AND i."visibility"='TEAM'
        AND (i."projectId" IS NULL OR EXISTS (SELECT 1 FROM "Project" p WHERE p."id"=i."projectId" AND p."teamId"=i."teamId" AND p."archivedAt" IS NULL))"#)
        .bind(id).bind(team).fetch_optional(tx.conn()).await.map_err(sql)?;
    let (Some(actor), Some((source_id, title, description, priority, project_id, assignee_id))) =
        (actor, source)
    else {
        sqlx::query(r#"UPDATE "RecurringIssue" SET "paused"=true,"revision"="revision"+1,"updatedAt"=$1 WHERE "id"=$2"#)
            .bind(now).bind(id).execute(tx.conn()).await.map_err(sql)?;
        return tx.commit().await;
    };
    let labels: Vec<String> =
        sqlx::query_scalar(r#"SELECT "labelId" FROM "IssueLabel" WHERE "issueId"=$1"#)
            .bind(source_id)
            .fetch_all(tx.conn())
            .await
            .map_err(sql)?;
    let next = rule.next(now)?;
    let (created, event) = create_issue_tx(
        &mut tx,
        &actor,
        CreateIssueInput {
            title,
            description: Some(description),
            priority: Some(priority),
            status: Some("TODO".into()),
            project_id,
            assignee_id,
            label_ids: Some(labels),
            ..Default::default()
        },
    )
    .await?;
    sqlx::query(r#"UPDATE "RecurringIssue" SET "lastIssueId"=$1,"revision"="revision"+1,"paused"=$2,"nextAt"=$3,"updatedAt"=$4 WHERE "id"=$5"#)
        .bind(created).bind(next.is_none()).bind(next.unwrap_or(rule.next_at)).bind(now).bind(id).execute(tx.conn()).await.map_err(sql)?;
    if let Some(next) = next {
        queue(&mut tx, &actor, "issue.repeat", id, rev + 1, next).await?;
    }
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, allow_private, &event).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn calendar_preserves_month_end_and_local_wall_time() {
        let ms = |s: &str| parse_iso_to_ms(s).unwrap();
        let jan = ms("2024-01-31T14:30:00Z");
        let mut rule = Rule {
            id: "rule".into(),
            user_id: "user".into(),
            frequency: "MONTHLY".into(),
            every: 1,
            anchor: jan,
            time_zone: "America/New_York".into(),
            next_at: jan,
            ends_at: None,
            paused: false,
            revision: 0,
        };
        let feb = ms("2024-02-29T14:30:00Z");
        assert_eq!(rule.next(jan).unwrap(), Some(feb));
        assert_eq!(rule.next(feb).unwrap(), Some(ms("2024-03-31T13:30:00Z")));
        rule.ends_at = Some(feb);
        assert_eq!(rule.next(feb).unwrap(), None);
    }

    #[tokio::test]
    async fn worker_replays_are_safe_and_archiving_pauses_future_work() {
        use crate::{
            auth::{authenticate_session, register_user, resolve_team_actor},
            teams::{CreateTeamInput, create_team},
        };
        let app = crate::AppServices::initialize_test().await.unwrap();
        let db = &app.db;
        let user = register_user(db, "Test", "scheduler@test.dev", "test-password")
            .await
            .unwrap();
        let principal = authenticate_session(db, &user.session_token).await.unwrap();
        let team = create_team(
            db,
            &principal,
            CreateTeamInput {
                name: "Local".into(),
                key: Some("LOC".into()),
                slug: None,
                workspace_id: None,
            },
        )
        .await
        .unwrap();
        let actor = resolve_team_actor(db, principal, &team.id, Role::Member, None)
            .await
            .unwrap();
        let issue = crate::issues::create_issue(
            db,
            &actor,
            CreateIssueInput {
                title: "Weekly planning".into(),
                priority: Some("HIGH".into()),
                ..Default::default()
            },
            false,
        )
        .await
        .unwrap();
        let at = ms_to_iso(now_ms() + 86400000);
        let reminder = change(
            db,
            &actor,
            &issue.id,
            &json!({"action":"remind","at":at,"note":"Prep"}),
        )
        .await
        .unwrap();
        let rid = &reminder["reminders"][0]["id"];
        let schedule = change(
            db,
            &actor,
            &issue.id,
            &json!({"action":"repeat","at":at,"every":1,"frequency":"WEEKLY","timeZone":"UTC"}),
        )
        .await
        .unwrap();
        let id = &schedule["repeat"]["id"];
        let mut tx = db.begin_write().await.unwrap();
        sqlx::query(r#"UPDATE "RecurringIssue" SET "anchor"=$1,"nextAt"=$2"#)
            .bind(now_ms() - 15 * 86400000)
            .bind(now_ms() - 15 * 86400000)
            .execute(tx.conn())
            .await
            .unwrap();
        sqlx::query(r#"UPDATE "Reminder" SET "remindAt"=0"#)
            .execute(tx.conn())
            .await
            .unwrap();
        tx.commit().await.unwrap();
        for _ in 0..2 {
            execute(
                db,
                &team.id,
                "issue.repeat",
                &json!({"id":id,"revision":0}),
                false,
            )
            .await
            .unwrap();
            execute(
                db,
                &team.id,
                "issue.remind",
                &json!({"id":rid,"revision":0}),
                false,
            )
            .await
            .unwrap();
        }
        let counts:(i64,i64,i64,i64)=sqlx::query_as(r#"SELECT
            (SELECT count(*) FROM "Issue" WHERE "priority"='HIGH'),
            (SELECT count(*) FROM "Notification" WHERE "type"='REMINDER' AND "body"='Prep'),
            (SELECT count(*) FROM "BackgroundJob" WHERE "kind"='issue.repeat' AND ("payload"::jsonb->>'revision')::bigint=1),
            (SELECT count(*) FROM "IssueActivity" WHERE "field"='created')"#).fetch_one(db.reader()).await.unwrap();
        assert_eq!(counts, (2, 1, 1, 2));
        let current = list(db, &actor, &issue.id).await.unwrap();
        assert_eq!(current["repeat"]["revision"], 1);
        assert!(parse_iso_to_ms(current["repeat"]["nextAt"].as_str().unwrap()).unwrap() > now_ms());
        assert!(matches!(
            change(
                db,
                &actor,
                &issue.id,
                &json!({"action":"pause","id":id,"revision":0})
            )
            .await,
            Err(DomainError::Conflict { .. })
        ));
        crate::issues::archive_issue(db, &actor, &issue.id, true, false)
            .await
            .unwrap();
        let paused: bool = sqlx::query_scalar(r#"SELECT "paused" FROM "RecurringIssue""#)
            .fetch_one(db.reader())
            .await
            .unwrap();
        assert!(paused);
    }
}
