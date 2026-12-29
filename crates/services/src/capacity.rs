use crate::reporting::estimate_points;
use chrono::{DateTime, Datelike, Days, NaiveDate, TimeZone};
use chrono_tz::Tz;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, now_ms, parse_iso_to_ms,
};

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
fn invalid() -> DomainError {
    DomainError::validation("Check the team time zone, cycle dates and exceptions")
}
fn date(ms: i64, tz: Tz) -> DomainResult<NaiveDate> {
    Ok(DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .ok_or_else(invalid)?
        .with_timezone(&tz)
        .date_naive())
}
fn dates(start: i64, end: i64, tz: Tz) -> DomainResult<Vec<NaiveDate>> {
    let mut day = date(start, tz)?;
    let last = date(end.checked_sub(1).ok_or_else(invalid)?, tz)?;
    let mut out = vec![];
    while day <= last {
        if out.len() >= 730 {
            return Err(invalid());
        }
        out.push(day);
        day = day.succ_opt().ok_or_else(invalid)?;
    }
    Ok(out)
}
fn business(day: NaiveDate, off: &[String]) -> bool {
    day.weekday().number_from_monday() <= 5 && !off.contains(&day.to_string())
}
pub(crate) fn next_window(
    start: i64,
    end: i64,
    zone: &str,
    cooldown: i64,
    skips: i64,
) -> DomainResult<(i64, i64)> {
    let tz = zone.parse::<Tz>().map_err(|_| invalid())?;
    let at = |ms| {
        DateTime::<chrono::Utc>::from_timestamp_millis(ms)
            .map(|d| d.with_timezone(&tz).naive_local())
            .ok_or_else(invalid)
    };
    let previous = at(end)?;
    let duration = previous - at(start)?;
    if duration <= chrono::Duration::zero()
        || !(0..=365).contains(&cooldown)
        || !(0..=52).contains(&skips)
    {
        return Err(invalid());
    }
    let next = previous
        .checked_add_days(Days::new((cooldown + skips * 7) as u64))
        .ok_or_else(invalid)?;
    let local = |value: chrono::NaiveDateTime| {
        // On a gap move to the first valid local minute. During a fold take the earlier instant.
        (0..=180)
            .find_map(|minutes| {
                value
                    .checked_add_signed(chrono::Duration::minutes(minutes))
                    .and_then(|d| tz.from_local_datetime(&d).earliest())
            })
            .map(|d| d.timestamp_millis())
            .ok_or_else(invalid)
    };
    Ok((
        local(next)?,
        local(next.checked_add_signed(duration).ok_or_else(invalid)?)?,
    ))
}

pub async fn details(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let (start,end,raw,fallback,updated,zone,skip,closed):(i64,i64,String,Option<i64>,i64,String,i64,Option<i64>)=sqlx::query_as(r#"SELECT c."startDate",c."endDate",c."exceptionDates",c."capacityPoints",c."updatedAt",t.timezone,c."skipWeeks",c."completedAt" FROM "Cycle" c JOIN "Team" t ON t.id=c."teamId" WHERE c.id=$1 AND c."teamId"=$2 AND c."archivedAt" IS NULL"#)
    .bind(id).bind(&actor.team_id).fetch_optional(db.reader()).await.map_err(storage)?.ok_or_else(||DomainError::not_found("Cycle unavailable"))?;
    let tz = zone.parse::<Tz>().map_err(|_| invalid())?;
    let off: Vec<String> = serde_json::from_str(&raw).map_err(|_| invalid())?;
    let calendar = dates(start, end, tz)?;
    let working = calendar.iter().filter(|d| business(**d, &off)).count();
    let members:Vec<(String,String,Option<i64>,Option<i64>)>=sqlx::query_as(r#"SELECT u.id,COALESCE(u.name,u.email),cc.points,cc."daysOff" FROM "Membership" m JOIN "User" u ON u.id=m."userId" LEFT JOIN "CycleCapacity" cc ON cc."userId"=m."userId" AND cc."cycleId"=$1 WHERE m."teamId"=$2 AND m.role!='GUEST' AND u.disabled=0 ORDER BY u.name,u.id"#)
    .bind(id).bind(&actor.team_id).fetch_all(db.reader()).await.map_err(storage)?;
    let has_plan = members.iter().any(|m| m.2.is_some());
    let capacity = if has_plan {
        members.iter().filter_map(|m| m.2).sum::<i64>()
    } else {
        fallback.unwrap_or(0)
    };
    let events = crate::planning::get_cycle_history(db, actor, id).await?;
    let mut events = events.iter().peekable();
    let mut state = HashMap::new();
    let today = date(closed.unwrap_or_else(now_ms), tz)?;
    let mut series = Vec::new();
    let mut work = 0;
    let mut baseline = None;
    for day in calendar {
        let active = business(day, &off);
        let mut total = 0;
        let mut left = 0;
        let mut unresolved = 0;
        if day <= today {
            while let Some(row) = events.peek() {
                let at =
                    parse_iso_to_ms(row["at"].as_str().unwrap_or_default()).ok_or_else(invalid)?;
                if date(at, tz)? > day {
                    break;
                }
                let issue = row["issueId"].as_str().ok_or_else(invalid)?.to_owned();
                if row["kind"] == "removed" {
                    state.remove(&issue);
                } else {
                    let entry = state.entry(issue).or_insert((0i64, false));
                    if let Some(e) = row["estimate"].as_str() {
                        entry.0 = estimate_points(e)
                    }
                    if let Some(s) = row["status"].as_str() {
                        entry.1 = matches!(s, "DONE" | "CANCELLED")
                    }
                }
                events.next();
            }
            for (points, done) in state.values() {
                total += *points;
                if !*done {
                    left += *points;
                    if *points == 0 {
                        unresolved += 1
                    }
                }
            }
            baseline.get_or_insert(total);
        }
        if active {
            work += 1
        }
        let ideal = baseline
            .filter(|_| working > 0)
            .map(|points| points as f64 * (working - work) as f64 / working as f64);
        series.push(json!({"date":day.to_string(),"working":active,"remaining":(day<=today).then_some(left),"scope":(day<=today).then_some(total),"unestimated":(day<=today).then_some(unresolved),"ideal":ideal}));
    }
    Ok(
        json!({"id":id,"version":updated,"closed":closed.is_some(),"timezone":zone,"workingDays":working,"skipWeeks":skip,"exceptionDates":off,
    "capacity":capacity,"members":members.into_iter().map(|(id,name,points,days)|json!({"userId":id,"name":name,"points":points,"daysOff":days.unwrap_or(0)})).collect::<Vec<_>>(),"series":series}),
    )
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    version: i64,
    exception_dates: Vec<String>,
    skip_weeks: i64,
    members: Vec<Allocation>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Allocation {
    user_id: String,
    points: i64,
    days_off: i64,
}

pub async fn update(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    input: Edit,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let (start,end,version,zone):(i64,i64,i64,String)=sqlx::query_as(r#"SELECT c."startDate",c."endDate",c."updatedAt",t.timezone FROM "Cycle" c JOIN "Team" t ON t.id=c."teamId" WHERE c.id=$1 AND c."teamId"=$2 AND c."archivedAt" IS NULL AND c."completedAt" IS NULL"#)
    .bind(id).bind(&actor.team_id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(||DomainError::not_found("Editable cycle unavailable"))?;
    if version != input.version {
        return Err(DomainError::conflict(
            "Refresh this capacity plan",
            Some(version),
        ));
    }
    let calendar = dates(start, end, zone.parse().map_err(|_| invalid())?)?;
    let off = &input.exception_dates;
    if off.len() > calendar.len()
        || off.iter().collect::<HashSet<_>>().len() != off.len()
        || off
            .iter()
            .any(|d| !calendar.iter().any(|c| c.to_string() == *d))
        || !(0..=52).contains(&input.skip_weeks)
    {
        return Err(invalid());
    }
    let available = calendar.iter().filter(|d| business(**d, off)).count() as i64;
    if input
        .members
        .iter()
        .map(|m| &m.user_id)
        .collect::<HashSet<_>>()
        .len()
        != input.members.len()
    {
        return Err(DomainError::validation("Duplicate capacity allocation"));
    }
    sqlx::query(r#"DELETE FROM "CycleCapacity" WHERE "cycleId"=$1"#)
        .bind(id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    for member in input.members {
        if !(0..=10000).contains(&member.points)
            || !(0..=available).contains(&member.days_off)
            || (member.days_off == available && member.points != 0)
        {
            return Err(DomainError::validation(
                "Use net points and keep leave within the working days available",
            ));
        }
        let result=sqlx::query(r#"INSERT INTO "CycleCapacity"(id,"cycleId","userId",points,"daysOff") SELECT $1,$2,m."userId",$3,$4 FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$5 AND m."userId"=$6 AND m.role!='GUEST' AND u.disabled=0"#)
        .bind(verk_domain::new_id()).bind(id).bind(member.points).bind(member.days_off).bind(&actor.team_id).bind(&member.user_id).execute(tx.conn()).await.map_err(storage)?;
        if result.rows_affected() != 1 {
            return Err(DomainError::validation("Choose active team members"));
        }
    }
    sqlx::query(
        r#"UPDATE "Cycle" SET "exceptionDates"=$1,"skipWeeks"=$2,"updatedAt"=$3 WHERE id=$4 AND "teamId"=$5"#,
    )
    .bind(json!(off).to_string())
    .bind(input.skip_weeks)
    .bind(now_ms().max(version + 1))
    .bind(id)
    .bind(&actor.team_id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "cycle.capacity",
        "Cycle",
        id,
        "Updated capacity and calendar exceptions",
    )
    .await?;
    tx.commit().await?;
    details(db, actor, id).await
}
