//! Daily, opt-in issue cleanup. Preview and execution share a cutoff and exclusion logic.
use super::*;
use serde_json::json;

#[derive(Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    revision: i64,
    close_days: Option<i64>,
    archive_days: Option<i64>,
}
fn storage(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
fn validate(actor: &TeamActor, p: &Policy) -> DomainResult<()> {
    assert_role(actor.role, Role::Admin)?;
    if [p.close_days, p.archive_days]
        .into_iter()
        .flatten()
        .any(|days| !(1..=3650).contains(&days))
    {
        return Err(DomainError::validation(
            "Use 1 to 3650 days, or leave the field empty to disable it",
        ));
    }
    Ok(())
}
async fn load(tx: &mut verk_db::WriteTx, team: &str) -> DomainResult<Policy> {
    let row: Option<(i64, Option<i64>, Option<i64>)> = sqlx::query_as(
        r#"SELECT revision,"closeDays","archiveDays" FROM "IssueLifecyclePolicy" WHERE "teamId"=$1"#,
    )
    .bind(team)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?;
    Ok(row
        .map(|(revision, close_days, archive_days)| Policy {
            revision,
            close_days,
            archive_days,
        })
        .unwrap_or_default())
}
async fn eligible(
    tx: &mut verk_db::WriteTx,
    team: &str,
    p: &Policy,
    now: i64,
    limit: i64,
) -> DomainResult<Vec<IssueRow>> {
    if p.archive_days.is_none() && p.close_days.is_none() {
        return Ok(vec![]);
    }
    let cutoff = |days: Option<i64>| days.map(|d| now - d * 86_400_000);
    sqlx::query_as::<_,IssueRow>(&format!(r#"{ISSUE_SELECT}
        WHERE "teamId"=$1 AND visibility='TEAM' AND "archivedAt" IS NULL AND "triageAt" IS NULL
        AND ((status IN ('DONE','CANCELLED') AND "updatedAt"<=$2)
          OR (status IN ('TODO','BACKLOG') AND "updatedAt"<=$3))
        AND NOT EXISTS(SELECT 1 FROM "Comment" c WHERE c."issueId"="Issue".id AND c."updatedAt">CASE WHEN "Issue".status IN ('DONE','CANCELLED') THEN $2 ELSE $3 END)
        AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"="Issue".id AND d."purgedAt" IS NULL)
        AND NOT EXISTS(SELECT 1 FROM "RecurringIssue" r WHERE r."issueId"="Issue".id AND r.paused=false)
        AND NOT EXISTS(SELECT 1 FROM "Issue" child WHERE child."parentId"="Issue".id AND child."archivedAt" IS NULL AND child.status NOT IN ('DONE','CANCELLED'))
        AND NOT EXISTS(SELECT 1 FROM "Reminder" r WHERE r."issueId"="Issue".id AND r."remindAt">$4)
        ORDER BY "updatedAt",id LIMIT $5"#))
        .bind(team).bind(cutoff(p.archive_days)).bind(cutoff(p.close_days)).bind(now).bind(limit).fetch_all(tx.conn()).await.map_err(storage)
}
fn terminal(row: &IssueRow) -> bool {
    matches!(row.status.as_str(), "DONE" | "CANCELLED")
}

pub async fn preview(
    db: &Database,
    actor: &TeamActor,
    proposed: Option<Policy>,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let p = match proposed {
        Some(p) => p,
        None => load(&mut tx, &actor.team_id).await?,
    };
    validate(actor, &p)?;
    let rows = eligible(&mut tx, &actor.team_id, &p, now_ms(), 101).await?;
    tx.commit().await?;
    let items=rows.iter().take(100).map(|row|json!({"identifier":format!("{}-{}",actor.team_key,row.number),"title":row.title,"action":if terminal(row){"Archive"}else{"Cancel"}})).collect::<Vec<_>>();
    Ok(json!({"policy":p,"items":items,"more":rows.len()>100}))
}
pub async fn save(db: &Database, actor: &TeamActor, p: Policy) -> DomainResult<Value> {
    validate(actor, &p)?;
    let mut tx = db.begin_write().await?;
    let current = load(&mut tx, &actor.team_id).await?;
    if current.revision != p.revision {
        return Err(DomainError::conflict(
            "Refresh the issue cleanup policy",
            Some(current.revision),
        ));
    }
    sqlx::query(r#"INSERT INTO "IssueLifecyclePolicy"("teamId",revision,"closeDays","archiveDays","updatedAt") VALUES($1,$2,$3,$4,$5) ON CONFLICT("teamId") DO UPDATE SET revision=excluded.revision,"closeDays"=excluded."closeDays","archiveDays"=excluded."archiveDays","updatedAt"=excluded."updatedAt""#)
        .bind(&actor.team_id).bind(current.revision+1).bind(p.close_days).bind(p.archive_days).bind(now_ms()).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "issues.lifecycle",
        "Team",
        &actor.team_id,
        "Changed the daily issue cleanup policy",
    )
    .await?;
    tx.commit().await?;
    preview(db, actor, None).await
}
pub async fn run(db: &Database, now: i64) -> DomainResult<usize> {
    let teams:Vec<(String,String)>=sqlx::query_as(r#"SELECT p."teamId",t."workspaceId" FROM "IssueLifecyclePolicy" p JOIN "Team" t ON t.id=p."teamId" WHERE p."closeDays" IS NOT NULL OR p."archiveDays" IS NOT NULL"#).fetch_all(db.reader()).await.map_err(storage)?;
    let mut changed = 0;
    for (team, workspace) in teams {
        loop {
            let mut tx = db.begin_write().await?;
            let p = load(&mut tx, &team).await?;
            let mut events = vec![];
            let rows = eligible(&mut tx, &team, &p, now, 50).await?;
            let more = rows.len() == 50;
            for row in rows {
                let (action, event) = if terminal(&row) {
                    (
                        "issue.auto-archived",
                        change_archive_tx(&mut tx, &row, true, None).await?,
                    )
                } else {
                    (
                        "issue.auto-closed",
                        automated_update_tx(
                            &mut tx,
                            &team,
                            &row.id,
                            UpdateIssueInput {
                                status: Some("CANCELLED".into()),
                                revision: Some(row.revision),
                                ..Default::default()
                            },
                        )
                        .await?,
                    )
                };
                crate::reporting::audit_tx(
                    &mut tx,
                    &team,
                    Some(&workspace),
                    None,
                    "Verk",
                    action,
                    "Issue",
                    Some(&row.id),
                    "Daily issue cleanup",
                )
                .await?;
                events.push(event);
            }
            tx.commit().await?;
            changed += events.len();
            for event in events {
                dispatch_domain_event(db, false, &event).await;
            }
            if !more {
                break;
            }
        }
    }
    Ok(changed)
}
