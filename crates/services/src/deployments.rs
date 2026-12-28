use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
};
fn sql(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Deployment {
    delivery_id: String,
    sequence: i64,
    commit_sha: String,
    stage_id: String,
    status: String,
    revision: i64,
}

pub async fn list(db: &Database, actor: &TeamActor, release: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let rows:Vec<(String,String,i64,String,String,String,Option<String>,bool,i64)>=sqlx::query_as(r#"SELECT d.id,d."deliveryId",d.sequence,d."commitSha",COALESCE(s.name,d."stageId"),d.status,d."actorId",d.applied<>0,d."createdAt" FROM "ReleaseDeployment" d JOIN "Release" r ON r.id=d."releaseId" AND r."teamId"=d."teamId" LEFT JOIN "PipelineStage" s ON s.id=d."stageId" AND s."teamId"=d."teamId" WHERE d."teamId"=$1 AND d."releaseId"=$2 ORDER BY d.sequence DESC LIMIT 100"#)
        .bind(&actor.team_id).bind(release).fetch_all(db.reader()).await.map_err(sql)?;
    Ok(
        json!({"deployments":rows.into_iter().map(|(id,delivery,sequence,commit,stage,status,author,applied,at)|json!({
        "id":id,"deliveryId":delivery,"sequence":sequence,"commitSha":commit,"stage":stage,"status":status,"actorId":author,"applied":applied,"createdAt":ms_to_iso(at)
    })).collect::<Vec<_>>()}),
    )
}
pub async fn record(
    db: &Database,
    actor: &TeamActor,
    release: &str,
    input: Deployment,
    allow_private: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let sha = input.commit_sha.trim().to_ascii_lowercase();
    let delivery = input.delivery_id.trim();
    if !(7..=64).contains(&sha.len())
        || !sha.bytes().all(|c| c.is_ascii_hexdigit())
        || delivery.is_empty()
        || delivery.len() > 160
        || input.sequence <= 0
        || !matches!(
            input.status.as_str(),
            "started" | "failed" | "succeeded" | "rollback"
        )
    {
        return Err(DomainError::validation(
            "Supply a commit, a positive deployment sequence, an event ID and a valid result",
        ));
    }
    let mut tx = db.begin_write().await?;
    let old:Option<(String,String,i64,String,String,String,bool)>=sqlx::query_as(r#"SELECT id,"deliveryId",sequence,"commitSha","stageId",status,applied<>0 FROM "ReleaseDeployment" WHERE "teamId"=$1 AND "releaseId"=$2 AND (sequence=$3 OR "deliveryId"=$4)"#)
        .bind(&actor.team_id).bind(release).bind(input.sequence).bind(delivery).fetch_optional(tx.conn()).await.map_err(sql)?;
    if let Some((id, key, n, commit, stage, status, applied)) = old {
        if key != delivery
            || n != input.sequence
            || commit != sha
            || stage != input.stage_id
            || status != input.status
        {
            return Err(DomainError::conflict(
                "Deployment sequence or event ID already used",
                None,
            ));
        }
        tx.commit().await?;
        return Ok(json!({"id":id,"replayed":true,"applied":applied}));
    }
    let (revision,kind,last):(i64,String,i64)=sqlx::query_as(r#"SELECT r.revision,s.type,COALESCE((SELECT MAX(sequence) FROM "ReleaseDeployment" d WHERE d."releaseId"=r.id AND d."teamId"=r."teamId" AND d.status IN ('succeeded','rollback')),0) FROM "Release" r JOIN "PipelineStage" s ON s."pipelineId"=r."pipelineId" AND s."teamId"=r."teamId" WHERE r.id=$1 AND r."teamId"=$2 AND s.id=$3"#)
        .bind(release).bind(&actor.team_id).bind(&input.stage_id).fetch_optional(tx.conn()).await.map_err(sql)?.ok_or_else(||DomainError::not_found("Stage unavailable in the release pipeline"))?;
    if revision != input.revision {
        return Err(DomainError::conflict("Release changed", Some(revision)));
    }
    let applied =
        input.sequence > last && matches!(input.status.as_str(), "succeeded" | "rollback");
    let now = now_ms();
    let id = new_id();
    if applied {
        let changed=sqlx::query(r#"UPDATE "Release" SET "stageId"=$1,"commitSha"=$2,revision=revision+1,"updatedAt"=$3,"startedAt"=coalesce("startedAt",$4),"completedAt"=$5,"canceledAt"=$6 WHERE "teamId"=$7 AND id=$8 AND revision=$9"#)
            .bind(&input.stage_id).bind(&sha).bind(now).bind(now).bind((kind=="completed").then_some(now)).bind((kind=="canceled").then_some(now)).bind(&actor.team_id).bind(release).bind(revision)
            .execute(tx.conn()).await.map_err(sql)?;
        if changed.rows_affected() != 1 {
            return Err(DomainError::conflict("Release changed", None));
        }
    }
    sqlx::query(r#"INSERT INTO "ReleaseDeployment"(id,"teamId","releaseId","deliveryId",sequence,"commitSha","stageId",status,"actorId",applied,"createdAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)"#)
        .bind(&id).bind(&actor.team_id).bind(release).bind(delivery).bind(input.sequence).bind(&sha).bind(&input.stage_id).bind(&input.status).bind(&actor.principal.user_id).bind(i64::from(applied)).bind(now)
        .execute(tx.conn()).await.map_err(sql)?;
    let payload = json!({"id":id,"releaseId":release,"commitSha":sha,"stageId":input.stage_id,"status":input.status,"sequence":input.sequence,"applied":applied});
    sqlx::query(r#"INSERT INTO "ReleaseHistory"(id,"releaseId","actorId",action,entries,"createdAt") VALUES($1,$2,$3,'deployment',$4,$5)"#)
        .bind(new_id()).bind(release).bind(&actor.principal.user_id).bind(payload.to_string()).bind(now).execute(tx.conn()).await.map_err(sql)?;
    let event = crate::events::record_domain_event_tx(
        tx.conn(),
        &actor.team_id,
        Some(&actor.workspace_id),
        "release.deployment",
        Some(&actor.principal.user_id),
        "release",
        Some(release),
        payload.clone(),
    )
    .await?;
    tx.commit().await?;
    crate::events::dispatch_domain_event(db, allow_private, &event).await;
    Ok(payload)
}
