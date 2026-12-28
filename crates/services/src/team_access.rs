use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgConnection;
use verk_db::Database;
use verk_domain::{AuthVia, DomainError, DomainResult, Role, TeamActor, assert_role, now_ms};

fn sql(e: sqlx::Error) -> DomainError {
    DomainError::Internal(e.to_string())
}
fn unavailable() -> DomainError {
    DomainError::forbidden("Team access policy does not permit this invitation")
}
fn domain(value: &str) -> DomainResult<String> {
    let value = value.trim().to_ascii_lowercase();
    if value.len() > 253
        || !value.contains('.')
        || value.split('.').any(|label| {
            label.is_empty()
                || label.len() > 63
                || label.starts_with('-')
                || label.ends_with('-')
                || !label
                    .bytes()
                    .all(|v| v.is_ascii_alphanumeric() || v == b'-')
        })
    {
        return Err(DomainError::validation(
            "Use exact email domains without @ or wildcards",
        ));
    }
    Ok(value)
}
// A child can narrow its parent's invitation rules. No membership is inherited.
pub(crate) async fn admission(
    conn: &mut PgConnection,
    team: &str,
    email: &str,
) -> DomainResult<()> {
    let policies:Vec<String>=sqlx::query_scalar(r#"WITH RECURSIVE chain(id) AS (SELECT $1 UNION SELECT t."parentId" FROM "Team" t JOIN chain c ON c.id=t.id WHERE t."parentId" IS NOT NULL)
        SELECT h."allowedDomainsJson" FROM "TeamHierarchy" h JOIN chain c ON c.id=h."teamId""#)
        .bind(team).fetch_all(&mut *conn).await.map_err(sql)?;
    let (local, host) = email.trim().rsplit_once('@').ok_or_else(unavailable)?;
    if local.is_empty() || local.contains('@') || email.chars().any(char::is_whitespace) {
        return Err(unavailable());
    }
    for raw in policies {
        let allowed: Vec<String> = serde_json::from_str(&raw).map_err(|_| unavailable())?;
        if !allowed.is_empty() && !allowed.iter().any(|s| host.eq_ignore_ascii_case(s)) {
            return Err(unavailable());
        }
    }
    Ok(())
}
pub(crate) async fn authorize_inviter(
    conn: &mut PgConnection,
    team: &str,
    user: &str,
    role: &str,
) -> DomainResult<()> {
    let valid:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Membership" m JOIN "User" u ON u.id=m."userId" AND u.disabled=0 LEFT JOIN "TeamInviteDelegate" d ON d."userId"=m."userId" AND d."teamId"=m."teamId"
       WHERE m."teamId"=$1 AND m."userId"=$2 AND (m.role='OWNER' OR (m.role='ADMIN' AND $3<>'OWNER') OR (m.role='MEMBER' AND d."userId" IS NOT NULL AND $4 IN ('MEMBER','GUEST'))))"#)
       .bind(team).bind(user).bind(role).bind(role).fetch_one(conn).await.map_err(sql)?;
    if !valid {
        return Err(unavailable());
    }
    Ok(())
}
pub(crate) async fn visibility(
    conn: &mut PgConnection,
    team: &str,
    private: bool,
) -> DomainResult<()> {
    let conflict:bool=sqlx::query_scalar(if private{
        r#"SELECT EXISTS(SELECT 1 FROM "Team" WHERE "parentId"=$1 AND "isPrivate"=0)"#
    }else{
        r#"SELECT EXISTS(SELECT 1 FROM "Team" t JOIN "Team" p ON p.id=t."parentId" WHERE t.id=$1 AND p."isPrivate"=1)"#
    }).bind(team).fetch_one(conn).await.map_err(sql)?;
    if conflict {
        return Err(DomainError::validation(
            "Every child of a private team must also be private",
        ));
    }
    Ok(())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    revision: i64,
    parent_id: Option<String>,
    allowed_domains: Vec<String>,
    delegates: Vec<String>,
}

pub async fn get(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let user = &actor.principal.user_id;
    let team = &actor.team_id;
    let delegated: bool = sqlx::query_scalar(
        r#"SELECT EXISTS(SELECT 1 FROM "TeamInviteDelegate" WHERE "teamId"=$1 AND "userId"=$2)"#,
    )
    .bind(team)
    .bind(user)
    .fetch_one(db.reader())
    .await
    .map_err(sql)?;
    if !actor.role.satisfies(Role::Admin) {
        return Ok(json!({"canInvite":delegated&&actor.role==Role::Member}));
    }
    let (parent,raw,revision):(Option<String>,String,i64)=sqlx::query_as(r#"SELECT p.id,COALESCE(h."allowedDomainsJson",'[]'),COALESCE(h."updatedAt",0) FROM "Team" t LEFT JOIN "TeamHierarchy" h ON h."teamId"=t.id LEFT JOIN "Team" p ON p.id=t."parentId" AND p."workspaceId"=t."workspaceId" AND EXISTS(SELECT 1 FROM "Membership" m WHERE m."userId"=$1 AND m."teamId"=p.id) WHERE t.id=$2"#)
        .bind(user).bind(team).fetch_one(db.reader()).await.map_err(sql)?;
    let delegates: Vec<String> = sqlx::query_scalar(
        r#"SELECT "userId" FROM "TeamInviteDelegate" WHERE "teamId"=$1 ORDER BY "userId""#,
    )
    .bind(team)
    .fetch_all(db.reader())
    .await
    .map_err(sql)?;
    let members:Vec<(String,String)>=sqlx::query_as(r#"SELECT m."userId",COALESCE(u.name,u.email) FROM "Membership" m JOIN "User" u ON u.id=m."userId" AND u.disabled=0 WHERE m.role='MEMBER' AND m."teamId"=$1 ORDER BY u.name,m."userId""#)
        .bind(team).fetch_all(db.reader()).await.map_err(sql)?;
    Ok(
        json!({"revision":revision,"canInvite":true,"parentId":parent,"allowedDomains":serde_json::from_str::<Vec<String>>(&raw).map_err(|_|unavailable())?,
        "delegates":delegates,"members":members.into_iter().map(|(id,name)|json!({"id":id,"name":name})).collect::<Vec<_>>()}),
    )
}
pub async fn save(db: &Database, actor: &TeamActor, edit: Edit) -> DomainResult<Value> {
    assert_role(actor.role, Role::Owner)?;
    if actor.principal.via != AuthVia::Session
        || edit.allowed_domains.len() > 100
        || edit.delegates.len() > 100
    {
        return Err(unavailable());
    }
    let mut domains = edit
        .allowed_domains
        .iter()
        .map(|d| domain(d))
        .collect::<DomainResult<Vec<_>>>()?;
    domains.sort();
    domains.dedup();
    let team = &actor.team_id;
    let ws = &actor.workspace_id;
    let user = &actor.principal.user_id;
    let mut tx = db.begin_write().await?;
    let (revision,private,old_parent):(i64,bool,Option<String>)=sqlx::query_as(r#"SELECT COALESCE(h."updatedAt",0),t."isPrivate"<>0,t."parentId" FROM "Team" t JOIN "Membership" m ON m."teamId"=t.id AND m.role='OWNER' LEFT JOIN "TeamHierarchy" h ON h."teamId"=t.id WHERE t.id=$1 AND t."workspaceId"=$2 AND m."userId"=$3"#)
        .bind(team).bind(ws).bind(user).fetch_optional(tx.conn()).await.map_err(sql)?.ok_or_else(unavailable)?;
    if revision != edit.revision {
        return Err(DomainError::conflict(
            "Refresh the team policy",
            Some(revision),
        ));
    }
    if old_parent != edit.parent_id {
        for id in old_parent.iter().chain(edit.parent_id.iter()) {
            let ok:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "Team" p JOIN "Membership" m ON m."teamId"=p.id WHERE p.id=$1 AND p."workspaceId"=$2 AND m."userId"=$3 AND m.role IN ('OWNER','ADMIN'))"#)
                .bind(id).bind(ws).bind(user).fetch_one(tx.conn()).await.map_err(sql)?;
            if !ok {
                return Err(unavailable());
            }
        }
    }
    if let Some(parent) = &edit.parent_id {
        let cycle:bool=sqlx::query_scalar(r#"WITH RECURSIVE chain(id) AS (SELECT $1 UNION SELECT t."parentId" FROM "Team" t JOIN chain c ON c.id=t.id WHERE t."parentId" IS NOT NULL) SELECT EXISTS(SELECT 1 FROM chain WHERE id=$2)"#)
            .bind(parent).bind(team).fetch_one(tx.conn()).await.map_err(sql)?;
        if cycle {
            return Err(DomainError::validation(
                "A team cannot be nested below itself",
            ));
        }
    }
    let now = now_ms().max(revision + 1);
    sqlx::query(
        r#"UPDATE "Team" SET "parentId"=$1,"updatedAt"=$2 WHERE id=$3 AND "workspaceId"=$4"#,
    )
    .bind(&edit.parent_id)
    .bind(now)
    .bind(team)
    .bind(ws)
    .execute(tx.conn())
    .await
    .map_err(sql)?;
    visibility(tx.conn(), team, private).await?;
    sqlx::query(r#"INSERT INTO "TeamHierarchy"("teamId","workspaceId","parentTeamId","isPrivate","allowedDomainsJson","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT("teamId") DO UPDATE SET "parentTeamId"=excluded."parentTeamId","isPrivate"=excluded."isPrivate","allowedDomainsJson"=excluded."allowedDomainsJson","updatedAt"=excluded."updatedAt""#)
       .bind(team).bind(ws).bind(&edit.parent_id).bind(i64::from(private)).bind(json!(domains).to_string()).bind(now).bind(now).execute(tx.conn()).await.map_err(sql)?;
    let delegates = json!(edit.delegates).to_string();
    sqlx::query(r#"DELETE FROM "TeamInviteDelegate" WHERE "teamId"=$1 AND "userId" NOT IN (SELECT value FROM jsonb_array_elements_text($2::jsonb) AS elements(value))"#).bind(team).bind(&delegates).execute(tx.conn()).await.map_err(sql)?;
    sqlx::query(r#"INSERT INTO "TeamInviteDelegate"("teamId","userId","grantedById","createdAt") SELECT m."teamId",m."userId",$1,$2 FROM "Membership" m JOIN "User" u ON u.id=m."userId" AND u.disabled=0 WHERE m."teamId"=$3 AND m.role='MEMBER' AND m."userId" IN (SELECT value FROM jsonb_array_elements_text($4::jsonb) AS elements(value)) ON CONFLICT DO NOTHING"#)
        .bind(user).bind(now).bind(team).bind(&delegates).execute(tx.conn()).await.map_err(sql)?;
    let count: i64 =
        sqlx::query_scalar(r#"SELECT count(*) FROM "TeamInviteDelegate" WHERE "teamId"=$1"#)
            .bind(team)
            .fetch_one(tx.conn())
            .await
            .map_err(sql)?;
    if count != edit.delegates.len() as i64 {
        return Err(unavailable());
    }
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "team.access-policy",
        "Team",
        team,
        "Updated parent, email domains and invitation delegates",
    )
    .await?;
    tx.commit().await?;
    get(db, actor).await
}
