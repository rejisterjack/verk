//! External request tracking. Status credentials are independent of sign-in.
use crate::events::{DomainEventRecord, dispatch_domain_event};
use crate::issues::{CreateIssueInput, create_issue_tx};
use serde_json::{Value, json};
use verk_db::{Database, WriteTx};
use verk_domain::{
    DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    random_token, sha256_hex,
};

fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Request storage unavailable".into())
}
fn missing() -> DomainError {
    DomainError::not_found("Request unavailable")
}

async fn create(
    tx: &mut WriteTx,
    actor: &TeamActor,
    title: &str,
    description: &str,
    email: Option<&str>,
) -> DomainResult<(String, DomainEventRecord)> {
    let (id, event) = create_issue_tx(
        tx,
        actor,
        CreateIssueInput {
            title: title.into(),
            description: Some(description.into()),
            status: Some("BACKLOG".into()),
            to_triage: Some(true),
            ..Default::default()
        },
    )
    .await?;
    sqlx::query(r#"UPDATE "Issue" SET "externalCreator"=$1 WHERE id=$2"#)
        .bind(email)
        .bind(&id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    Ok((id, event))
}

pub(crate) async fn submit(
    db: &Database,
    token: &str,
    title: &str,
    description: &str,
    email: Option<&str>,
) -> DomainResult<Value> {
    let hash = sha256_hex(token);
    let mut tx = db.begin_write().await?;
    let (team, workspace, slug, key, form, uid, mail, name, role): (
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        String,
        String,
        Option<String>,
        String,
    ) = sqlx::query_as(
        r#"SELECT t.id,t."workspaceId",t.slug,t.key,l.formId,u.id,u.email,u.name,m.role FROM (
            SELECT "teamId",NULL AS formId FROM "AskLink" WHERE "tokenHash"=$1 AND enabled=1
            UNION ALL SELECT "teamId",id FROM "AskForm" WHERE "tokenHash"=$2 AND enabled=1
         ) l JOIN "Team" t ON t.id=l."teamId" JOIN "Membership" m ON m."teamId"=t.id
         JOIN "User" u ON u.id=m."userId" AND u.disabled=0 WHERE m.role IN ('OWNER','ADMIN')
         ORDER BY CASE m.role WHEN 'OWNER' THEN 0 ELSE 1 END,u.id LIMIT 1"#,
    )
    .bind(&hash)
    .bind(&hash)
    .fetch_optional(tx.conn())
    .await
    .map_err(storage)?
    .ok_or_else(missing)?;
    let actor = TeamActor {
        principal: verk_domain::Principal {
            user_id: uid,
            email: mail,
            name,
            via: verk_domain::AuthVia::ApiKey,
            api_key_id: None,
            service_account_id: None,
            scopes: vec!["issues:write".into()],
        },
        team_id: team,
        workspace_id: workspace,
        team_slug: slug,
        team_key: key.unwrap_or_default(),
        guest_project_ids: vec![],
        role: role.parse()?,
    };
    let created = if form.is_none() {
        Some(create(&mut tx, &actor, title, description, None).await?)
    } else {
        None
    };
    let id = new_id();
    let secret = random_token(32);
    let digest = sha256_hex(&format!("{hash}:{id}:{secret}"));
    let now = now_ms();
    let status = if created.is_some() {
        "auto_approved"
    } else {
        "pending"
    };
    let mut result = json!({"ok":true,"requestId":id,"statusToken":secret,"approvalStatus":status});
    sqlx::query(r#"INSERT INTO "AskRequest"(id,"workspaceId","teamId","askFormId","requesterEmail","statusTokenHash",title,description,"approvalStatus","issueId","createdAt","updatedAt")
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)"#)
        .bind(&id).bind(&actor.workspace_id).bind(&actor.team_id).bind(&form).bind(email).bind(digest).bind(title)
        .bind(description).bind(status).bind(created.as_ref().map(|pair|&pair.0)).bind(now).bind(now)
        .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    if let Some((issue, event)) = created {
        result["issueId"] = json!(issue);
        result["number"] = event.payload["number"].clone();
        dispatch_domain_event(db, false, &event).await;
    }
    Ok(result)
}

pub async fn forms(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let rows: Vec<(String, String, String, bool)> = sqlx::query_as(
        r#"SELECT id,heading,prefix,enabled<>0 FROM "AskForm" WHERE "teamId"=$1 ORDER BY "createdAt" DESC"#,
    )
    .bind(&actor.team_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    Ok(json!(rows.into_iter().map(|(id,heading,prefix,enabled)|json!({"id":id,"heading":heading,"prefix":prefix,"enabled":enabled})).collect::<Vec<_>>()))
}

pub async fn create_form(db: &Database, actor: &TeamActor, heading: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let heading = heading.trim();
    if heading.is_empty() || heading.len() > 150 {
        return Err(DomainError::validation("Enter a short form heading"));
    }
    let token = random_token(32);
    let id = new_id();
    let mut tx = db.begin_write().await?;
    sqlx::query(r#"INSERT INTO "AskForm"(id,"teamId",name,heading,"tokenHash",prefix,fields) VALUES($1,$2,$3,$4,$5,$6,'["title","description","email"]')"#)
        .bind(&id).bind(&actor.team_id).bind(heading).bind(heading).bind(sha256_hex(&token)).bind(&token[..8])
        .execute(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    Ok(json!({"id":id,"token":token}))
}

pub async fn revoke_form(db: &Database, actor: &TeamActor, id: &str) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let changed = sqlx::query(r#"UPDATE "AskForm" SET enabled=0 WHERE id=$1 AND "teamId"=$2"#)
        .bind(id)
        .bind(&actor.team_id)
        .execute(tx.conn())
        .await
        .map_err(storage)?;
    if changed.rows_affected() == 0 {
        return Err(missing());
    }
    tx.commit().await?;
    Ok(json!({"enabled":false}))
}

pub async fn inbox(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let rows:Vec<(String,String,String,String,i64,Option<String>)>=sqlx::query_as(
        r#"SELECT id,title,description,"approvalStatus","updatedAt",CASE WHEN "emailVerifiedAt" IS NOT NULL THEN "requesterEmail" END FROM "AskRequest" WHERE "teamId"=$1 AND "workspaceId"=$2
         ORDER BY ("approvalStatus"='pending') DESC,"updatedAt" DESC LIMIT 100"#)
        .bind(&actor.team_id).bind(&actor.workspace_id).fetch_all(db.reader()).await.map_err(storage)?;
    Ok(json!(rows.into_iter().map(|(id,title,description,status,updated,email)|json!({"id":id,"verifiedEmail":email,"title":title,"description":description,"approvalStatus":status,"updatedAt":ms_to_iso(updated)})).collect::<Vec<_>>()))
}

pub async fn decide(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    approve: bool,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Admin)?;
    let mut tx = db.begin_write().await?;
    let (title,desc,email):(String,String,Option<String>)=sqlx::query_as(r#"SELECT title,description,CASE WHEN "emailVerifiedAt" IS NOT NULL THEN "requesterEmail" END FROM "AskRequest" WHERE id=$1 AND "teamId"=$2 AND "workspaceId"=$3 AND "approvalStatus"='pending'"#)
        .bind(id).bind(&actor.team_id).bind(&actor.workspace_id).fetch_optional(tx.conn()).await.map_err(storage)?
        .ok_or_else(||DomainError::conflict("Request is no longer pending",None))?;
    let created = if approve {
        Some(create(&mut tx, actor, &title, &desc, email.as_deref()).await?)
    } else {
        None
    };
    let status = if approve { "approved" } else { "rejected" };
    sqlx::query(
        r#"UPDATE "AskRequest" SET "approvalStatus"=$1,"approvedById"=$2,"issueId"=$3,"updatedAt"=$4 WHERE id=$5"#,
    )
    .bind(status)
    .bind(&actor.principal.user_id)
    .bind(created.as_ref().map(|pair| &pair.0))
    .bind(now_ms())
    .bind(id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        if approve {
            "request.approved"
        } else {
            "request.rejected"
        },
        "AskRequest",
        id,
        "Reviewed public request",
    )
    .await?;
    tx.commit().await?;
    if let Some((_, event)) = created {
        dispatch_domain_event(db, false, &event).await;
    }
    Ok(json!({"approvalStatus":status}))
}

pub enum Reader<'a> {
    Team(&'a TeamActor),
    Requester(&'a str),
}

pub async fn conversation(
    db: &Database,
    id: &str,
    reader: Reader<'_>,
    message: Option<&str>,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let (team,title,status,digest,link,issue_status,has_email,verified):(String,String,String,String,Option<String>,Option<String>,bool,bool)=sqlx::query_as(
        r#"SELECT r."teamId",r.title,r."approvalStatus",r."statusTokenHash",
            CASE WHEN r."askFormId" IS NULL THEN a."tokenHash" ELSE f."tokenHash" END,i.status,r."requesterEmail" IS NOT NULL,r."emailVerifiedAt" IS NOT NULL
         FROM "AskRequest" r LEFT JOIN "AskLink" a ON a."teamId"=r."teamId" AND a.enabled=1
         LEFT JOIN "AskForm" f ON f.id=r."askFormId" AND f."teamId"=r."teamId" AND f.enabled=1
         LEFT JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=r."teamId" AND i.visibility='TEAM' AND i."archivedAt" IS NULL
         WHERE r.id=$1"#)
        .bind(id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(missing)?;
    let (kind, author) = match reader {
        Reader::Team(actor) => {
            assert_role(actor.role, Role::Admin)?;
            if actor.team_id != team {
                return Err(missing());
            }
            ("member", Some(actor.principal.user_id.as_str()))
        }
        Reader::Requester(secret) => {
            let link = link.ok_or_else(missing)?;
            let expected = sha256_hex(&format!("{link}:{id}:{secret}"));
            if !verk_domain::constant_time_eq(expected.as_bytes(), digest.as_bytes()) {
                return Err(missing());
            }
            ("requester", None)
        }
    };
    if let Some(text) = message {
        let text = text.trim();
        if text.is_empty() || text.len() > 4000 {
            return Err(DomainError::validation("Enter a message up to 4000 bytes"));
        }
        let now = now_ms();
        sqlx::query(r#"INSERT INTO "AskRequestMessage"(id,"requestId","authorType","authorId",body,"createdAt") VALUES($1,$2,$3,$4,$5,$6)"#)
            .bind(new_id()).bind(id).bind(kind).bind(author).bind(text).bind(now).execute(tx.conn()).await.map_err(storage)?;
        sqlx::query(r#"UPDATE "AskRequest" SET "updatedAt"=$1 WHERE id=$2"#)
            .bind(now)
            .bind(id)
            .execute(tx.conn())
            .await
            .map_err(storage)?;
    }
    let rows:Vec<(String,String,String,i64)>=sqlx::query_as(r#"SELECT id,"authorType",body,"createdAt" FROM "AskRequestMessage" WHERE "requestId"=$1 ORDER BY "createdAt" DESC,sequence_no DESC LIMIT 100"#)
        .bind(id).fetch_all(tx.conn()).await.map_err(storage)?;
    tx.commit().await?;
    Ok(
        json!({"title":title,"approvalStatus":status,"issueStatus":issue_status,"hasEmail":has_email,"emailVerified":verified,
        "messages":rows.into_iter().rev().map(|(id,author,body,time)|json!({"id":id,"author":author,"body":body,"time":ms_to_iso(time)})).collect::<Vec<_>>()}),
    )
}

pub async fn verify_email(
    db: &Database,
    id: &str,
    secret: &str,
    code: Option<&str>,
) -> DomainResult<Value> {
    let mut tx = db.begin_write().await?;
    let (email,digest,link,expected,expires,verified,team,issue):(String,String,Option<String>,Option<String>,Option<i64>,Option<i64>,String,Option<String>)=sqlx::query_as(
        r#"SELECT r."requesterEmail",r."statusTokenHash",CASE WHEN r."askFormId" IS NULL THEN a."tokenHash" ELSE f."tokenHash" END,
           r."emailCodeHash",r."emailCodeExpiresAt",r."emailVerifiedAt",r."teamId",r."issueId"
         FROM "AskRequest" r LEFT JOIN "AskLink" a ON a."teamId"=r."teamId" AND a.enabled=1
         LEFT JOIN "AskForm" f ON f.id=r."askFormId" AND f."teamId"=r."teamId" AND f.enabled=1
         WHERE r.id=$1 AND r."requesterEmail" IS NOT NULL"#)
        .bind(id).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(missing)?;
    let link = link.ok_or_else(missing)?;
    let valid = sha256_hex(&format!("{link}:{id}:{secret}"));
    if !verk_domain::constant_time_eq(valid.as_bytes(), digest.as_bytes()) {
        return Err(missing());
    }
    if verified.is_some() {
        tx.commit().await?;
        return Ok(json!({"verified":true}));
    }
    let now = now_ms();
    let hash = |value: &str| sha256_hex(&format!("{digest}:{email}:{value}"));
    if let Some(code) = code {
        let actual = hash(&code.trim().to_ascii_lowercase());
        if expires.is_none_or(|t| t <= now)
            || !expected
                .is_some_and(|v| verk_domain::constant_time_eq(v.as_bytes(), actual.as_bytes()))
        {
            return Err(DomainError::validation(
                "Invalid or expired verification code",
            ));
        }
        sqlx::query(r#"UPDATE "AskRequest" SET "emailVerifiedAt"=$1,"emailCodeHash"=NULL,"emailCodeExpiresAt"=NULL,"updatedAt"=$2 WHERE id=$3"#)
            .bind(now).bind(now).bind(id).execute(tx.conn()).await.map_err(storage)?;
        if let Some(issue) = issue {
            sqlx::query(r#"UPDATE "Issue" SET "externalCreator"=$1,revision=revision+1,"updatedAt"=$2 WHERE id=$3 AND "teamId"=$4 AND "archivedAt" IS NULL AND "externalCreator" IS NULL"#)
                .bind(&email).bind(now).bind(&issue).bind(&team).execute(tx.conn()).await.map_err(storage)?;
        }
        tx.commit().await?;
        return Ok(json!({"verified":true}));
    }
    let mail = crate::delivery::MailAdapter::configured()
        .ok_or_else(|| DomainError::Unavailable("Email verification is unavailable".into()))?;
    let code = random_token(6);
    sqlx::query(
        r#"UPDATE "AskRequest" SET "emailCodeHash"=$1,"emailCodeExpiresAt"=$2 WHERE id=$3"#,
    )
    .bind(hash(&code))
    .bind(now + 600000)
    .bind(id)
    .execute(tx.conn())
    .await
    .map_err(storage)?;
    tx.commit().await?;
    mail.send_request_code(&email, &code).await?;
    Ok(json!({"sent":true}))
}
