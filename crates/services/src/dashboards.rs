use crate::issues::{ListIssuesFilter, issue_query};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};

fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
fn missing() -> DomainError {
    DomainError::not_found("Dashboard or report unavailable")
}
fn column(dimension: &str) -> DomainResult<&'static str> {
    match dimension {
        "status" => Ok("status"),
        "priority" => Ok("priority"),
        "assignee" => Ok("assigneeId"),
        "project" => Ok("projectId"),
        "cycle" => Ok("cycleId"),
        "creator" => Ok("creatorId"),
        "month" => Ok("strftime('%Y-%m',createdAt/1000,'unixepoch')"),
        _ => Err(DomainError::validation("Unknown grouping")),
    }
}
pub fn validate(
    name: &str,
    measure: &str,
    dimension: &str,
    raw: &str,
) -> DomainResult<ListIssuesFilter> {
    if name.trim().is_empty()
        || name.len() > 160
        || !matches!(measure, "count" | "points" | "completed" | "open")
        || raw.len() > 4000
    {
        return Err(DomainError::validation("Invalid report definition"));
    }
    column(dimension)?;
    let raw = raw.trim();
    if raw.starts_with('{') {
        let input: Value =
            serde_json::from_str(raw).map_err(|_| DomainError::validation("Invalid filter"))?;
        if input.as_object().is_none_or(|obj| {
            obj.keys().any(|k| {
                !matches!(
                    k.as_str(),
                    "status"
                        | "priority"
                        | "projectId"
                        | "cycleId"
                        | "assigneeId"
                        | "search"
                        | "includeArchived"
                        | "rootsOnly"
                        | "workflowStatusId"
                        | "parentId"
                        | "titleContains"
                )
            })
        }) {
            return Err(DomainError::validation("Unsupported report filter"));
        }
        serde_json::from_value(input).map_err(|_| DomainError::validation("Invalid filter fields"))
    } else {
        Ok(ListIssuesFilter {
            search: (!raw.is_empty()).then(|| raw.to_owned()),
            ..Default::default()
        })
    }
}
pub async fn run(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    let (name,measure,dimension,raw):(String,String,String,String)=sqlx::query_as(r#"SELECT name,measure,dimension,filter FROM "InsightReport" WHERE "teamId"=$1 AND id=$2 AND (shared=1 OR "ownerId"=$3)"#)
        .bind(&actor.team_id).bind(id).bind(&actor.principal.user_id).fetch_optional(db.reader()).await.map_err(storage)?.ok_or_else(missing)?;
    let filter = validate(&name, &measure, &dimension, &raw)?;
    let sql = format!(
        r#"SELECT COALESCE({},'Unassigned') AS bucket,estimate,status,COUNT(*) FROM "Issue""#,
        column(&dimension)?
    );
    let mut q = issue_query(&sql, actor, &filter);
    q.push(" GROUP BY bucket,estimate,status ORDER BY bucket");
    let rows: Vec<(String, String, String, i64)> = q
        .build_query_as()
        .fetch_all(db.reader())
        .await
        .map_err(storage)?;
    let mut groups = std::collections::BTreeMap::<String, i64>::new();
    for (group, estimate, status, count) in rows {
        let n = match measure.as_str() {
            "points" => crate::reporting::estimate_points(&estimate) * count,
            "completed" if status != "DONE" => 0,
            "open" if matches!(status.as_str(), "DONE" | "CANCELLED") => 0,
            _ => count,
        };
        *groups.entry(group).or_default() += n;
    }
    let total: i64 = groups.values().sum();
    Ok(
        json!({"report":{"id":id,"name":name,"measure":measure,"metric":measure,"dimension":dimension,"filter":raw},"total":total,"groups":groups,"executedAt":ms_to_iso(now_ms())}),
    )
}

pub async fn detail(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    let (name,shared,own,cadence,next):(String,bool,bool,Option<String>,Option<i64>)=sqlx::query_as(r#"SELECT d.name,d.shared<>0,COALESCE(d."ownerId"=$1,false),s.cadence,s."nextAt" FROM "Dashboard" d LEFT JOIN "DashboardSubscription" s ON s."dashboardId"=d.id AND s."userId"=$1 WHERE d."teamId"=$2 AND d.id=$3 AND (d.shared=1 OR d."ownerId"=$1)"#)
        .bind(&actor.principal.user_id).bind(&actor.team_id).bind(id).fetch_optional(db.reader()).await.map_err(storage)?.ok_or_else(missing)?;
    let rows:Vec<(String,String,String,String,Option<String>)>=sqlx::query_as(r#"SELECT w.id,w.title,w.kind,w.body,w."insightReportId" FROM "DashboardWidget" w JOIN "Dashboard" d ON d.id=w."dashboardId" LEFT JOIN "InsightReport" r ON r.id=w."insightReportId" AND d."teamId"=r."teamId" WHERE d.id=$1 AND d."teamId"=$2 AND (d.shared=1 OR d."ownerId"=$3) AND (w."insightReportId" IS NULL OR r.shared=1 OR r."ownerId"=$4) ORDER BY position,w.id"#)
        .bind(id).bind(&actor.team_id).bind(&actor.principal.user_id).bind(&actor.principal.user_id).fetch_all(db.reader()).await.map_err(storage)?;
    let mut widgets = vec![];
    for (wid, title, kind, body, report) in rows {
        let results = if let Some(rid) = report {
            Some(run(db, actor, &rid).await?)
        } else {
            None
        };
        widgets.push(json!({"id":wid,"title":title,"kind":kind,"body":body,"result":results}));
    }
    Ok(
        json!({"id":id,"name":name,"shared":shared,"own":own,"cadence":cadence,"nextAt":next.map(ms_to_iso),"widgets":widgets}),
    )
}
pub async fn add(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    kind: &str,
    title: &str,
    body: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let shared:bool=sqlx::query_scalar(r#"SELECT shared<>0 FROM "Dashboard" WHERE "teamId"=$1 AND "ownerId"=$2 AND id=$3 AND (SELECT count(*) FROM "DashboardWidget" WHERE "dashboardId"=$4)<30"#)
        .bind(&actor.team_id).bind(&actor.principal.user_id).bind(id).bind(id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(missing)?;
    if title.trim().is_empty() || title.len() > 160 || body.len() > 4000 {
        return Err(DomainError::validation("Check widget title and body"));
    }
    let report = if kind == "report" {
        let allowed:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "InsightReport" WHERE "teamId"=$1 AND id=$2 AND (shared=1 OR ("ownerId"=$3 AND $4=0)))"#)
         .bind(&actor.team_id).bind(body).bind(&actor.principal.user_id).bind(i64::from(shared)).fetch_one(tx.conn()).await.map_err(storage)?;
        if !allowed {
            return Err(missing());
        }
        Some(body)
    } else if matches!(kind, "text" | "note" | "metric" | "markdown") {
        None
    } else {
        return Err(DomainError::validation("Unsupported widget"));
    };
    let wid = new_id();
    sqlx::query(r#"INSERT INTO "DashboardWidget"(id,"dashboardId",kind,title,body,"insightReportId",position) SELECT $1,$2,$3,$4,$5,$6,COALESCE(MAX(position),-1)+1 FROM "DashboardWidget" WHERE "dashboardId"=$7"#)
        .bind(&wid).bind(id).bind(kind).bind(title.trim()).bind(if report.is_some(){""}else{body}).bind(report).bind(id)
        .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    Ok(json!({"id":wid,"dashboardId":id,"kind":kind,"title":title}))
}
pub async fn edit(db: &Database, actor: &TeamActor, id: &str, body: Value) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let mut tx = db.begin_write().await?;
    let updated=sqlx::query(r#"UPDATE "Dashboard" SET name=coalesce($1,name),shared=coalesce($2,shared),"updatedAt"=$3 WHERE id=$4 AND "teamId"=$5 AND "ownerId"=$6"#)
        .bind(body["name"].as_str().map(str::trim).filter(|s|!s.is_empty()&&s.len()<=160)).bind(body["shared"].as_bool().map(i64::from)).bind(now_ms())
        .bind(id).bind(&actor.team_id).bind(&actor.principal.user_id).execute(tx.conn()).await.map_err(storage)?;
    if updated.rows_affected() != 1 {
        return Err(missing());
    }
    if let Some(order) = body["order"].as_array() {
        let count: i64 =
            sqlx::query_scalar(r#"SELECT count(*) FROM "DashboardWidget" WHERE "dashboardId"=$1"#)
                .bind(id)
                .fetch_one(tx.conn())
                .await
                .map_err(storage)?;
        let mut seen = std::collections::HashSet::new();
        if count != order.len() as i64 {
            return Err(DomainError::conflict("Refresh widget order", None));
        }
        for (i, item) in order.iter().enumerate() {
            let wid = item.as_str().ok_or_else(missing)?;
            if !seen.insert(wid)
                || sqlx::query(
                    r#"UPDATE "DashboardWidget" SET position=$1 WHERE id=$2 AND "dashboardId"=$3"#,
                )
                .bind(i as i64)
                .bind(wid)
                .bind(id)
                .execute(tx.conn())
                .await
                .map_err(storage)?
                .rows_affected()
                    != 1
            {
                return Err(missing());
            }
        }
    }
    if body["shared"] == false {
        sqlx::query(
            r#"DELETE FROM "DashboardSubscription" WHERE "dashboardId"=$1 AND "userId"<>$2"#,
        )
        .bind(id)
        .bind(&actor.principal.user_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    }
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "dashboard.edited",
        "Dashboard",
        id,
        "Updated dashboard",
    )
    .await?;
    tx.commit().await?;
    detail(db, actor, id).await
}
fn period(cadence: &str) -> DomainResult<i64> {
    match cadence {
        "daily" => Ok(86400000),
        "weekly" => Ok(604800000),
        _ => Err(DomainError::validation("Choose daily or weekly")),
    }
}
pub async fn subscribe(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    cadence: &str,
) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    let mut tx = db.begin_write().await?;
    if cadence == "off" {
        sqlx::query(r#"DELETE FROM "DashboardSubscription" WHERE "dashboardId"=$1 AND "userId"=$2 AND EXISTS(SELECT 1 FROM "Dashboard" WHERE id=$3 AND "teamId"=$4)"#)
            .bind(id).bind(&actor.principal.user_id).bind(id).bind(&actor.team_id).execute(tx.conn()).await.map_err(storage)?;
    } else {
        let interval = period(cadence)?;
        let result=sqlx::query(r#"INSERT INTO "DashboardSubscription"("dashboardId","userId",cadence,"nextAt")
          SELECT id,$1,$2,$3 FROM "Dashboard" WHERE id=$4 AND "teamId"=$5 AND (shared=1 OR "ownerId"=$6)
          ON CONFLICT("dashboardId","userId") DO UPDATE SET "nextAt"=CASE WHEN "DashboardSubscription".cadence=excluded.cadence THEN "DashboardSubscription"."nextAt" ELSE excluded."nextAt" END,cadence=excluded.cadence"#)
            .bind(&actor.principal.user_id).bind(cadence).bind(now_ms()+interval).bind(id).bind(&actor.team_id).bind(&actor.principal.user_id).execute(tx.conn()).await.map_err(storage)?;
        if result.rows_affected() != 1 {
            return Err(missing());
        }
    }
    tx.commit().await?;
    Ok(json!({"cadence":cadence}))
}
pub async fn deliver(db: &Database) -> DomainResult<()> {
    let now = now_ms();
    let mut tx = db.begin_write().await?;
    let rows:Vec<(String,String,String,String,i64)>=sqlx::query_as(r#"SELECT d."teamId",d.id,s."userId",s.cadence,s."nextAt" FROM "DashboardSubscription" s JOIN "Dashboard" d ON d.id=s."dashboardId" JOIN "Membership" m ON m."userId"=s."userId" AND m."teamId"=d."teamId" JOIN "User" u ON u.id=s."userId" AND u.disabled=0 WHERE s."nextAt"<=$1 AND (d.shared=1 OR d."ownerId"=s."userId") ORDER BY s."nextAt" LIMIT 100"#)
        .bind(now).fetch_all(tx.conn()).await.map_err(storage)?;
    for (team, id, user, cadence, due) in rows {
        let interval = period(&cadence)?;
        let cutoff = due + (now - due) / interval * interval;
        let claim = sqlx::query(
            r#"INSERT INTO "DashboardDigest"("dashboardId","userId","dueAt") VALUES($1,$2,$3) ON CONFLICT DO NOTHING"#,
        )
        .bind(&id)
        .bind(&user)
        .bind(cutoff)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
        if claim.rows_affected() == 1 {
            let notice = crate::customers_inbox::create_notification_tx(
                &mut tx,
                &user,
                &team,
                None,
                "REMINDER",
                "Scheduled dashboard report",
                "Open Analytics to view your current report.",
            )
            .await?;
            sqlx::query(r#"UPDATE "DashboardDigest" SET "notificationId"=$1 WHERE "dashboardId"=$2 AND "userId"=$3 AND "dueAt"=$4"#).bind(notice).bind(&id).bind(&user).bind(cutoff).execute(tx.conn()).await.map_err(storage)?;
        }
        sqlx::query(r#"UPDATE "DashboardSubscription" SET "nextAt"=$1 WHERE "dashboardId"=$2 AND "userId"=$3"#)
            .bind(cutoff + interval)
            .bind(&id)
            .bind(user)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    }
    tx.commit().await
}
