//! Built-in, version-pinned issue assistance. No executable extensions or host file access.
use crate::{
    issues::{UpdateIssueInput, apply_proposal_tx, get_issue},
    reporting::actor_audit_tx,
};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::{Database, WriteTx};
use verk_domain::{
    AuthVia, DomainError, DomainResult, Role, TeamActor, assert_role, ms_to_iso, new_id, now_ms,
    sha256_hex,
};

const NAME: &str = "issue-checklist";
const VERSION: &str = "1.0.0";
const SCOPES: &str = r#"["issues:read","proposals:create"]"#;

fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Unable to save or read delegated work".into())
}
fn access(actor: &TeamActor) -> DomainResult<()> {
    if actor.principal.via != AuthVia::Session {
        return Err(DomainError::forbidden("Sign in to delegate work"));
    }
    assert_role(actor.role, Role::Member)?;
    actor.principal.require_scope("issues:read")
}
fn stale() -> DomainError {
    DomainError::conflict(
        "This run or its source has changed. Refresh the list.",
        None,
    )
}
async fn active(tx: &mut WriteTx, actor: &TeamActor, grant: &str, now: i64) -> DomainResult<()> {
    let allowed:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "AgentSkillInstall" s
        JOIN "WorkspaceAiPolicy" p ON p."workspaceId"=s."workspaceId"
        WHERE s.id=$1 AND s."workspaceId"=$2 AND s."skillName"=$3 AND s.version=$4 AND s."grantedScopesJson"=$5
        AND s."revokedAt" IS NULL AND s."expiresAt">$6 AND p.enabled=1 AND p.provider='local' AND p.model='deterministic'
        AND p."allowExternalProviders"=0)"#)
        .bind(grant).bind(&actor.workspace_id).bind(NAME).bind(VERSION).bind(SCOPES).bind(now)
        .fetch_one(tx.conn()).await.map_err(storage)?;
    if !allowed {
        return Err(DomainError::forbidden(
            "Enable the local deterministic provider and grant this skill version first",
        ));
    }
    Ok(())
}

pub async fn overview(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    access(actor)?;
    let policy =
        crate::model_gateway::get_ai_policy(db, &actor.principal, &actor.workspace_id).await?;
    let admin:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "WorkspaceMember" WHERE "workspaceId"=$1 AND "userId"=$2 AND role IN ('ADMIN','OWNER'))"#).bind(&actor.workspace_id).bind(&actor.principal.user_id).fetch_one(db.reader()).await.map_err(storage)?;
    let grant:Option<(String,i64)>=sqlx::query_as(r#"SELECT id,"expiresAt" FROM "AgentSkillInstall" WHERE "workspaceId"=$1 AND "skillName"=$2 AND version=$3 AND "grantedScopesJson"=$4 AND "revokedAt" IS NULL AND "expiresAt">$5"#)
        .bind(&actor.workspace_id).bind(NAME).bind(VERSION).bind(SCOPES).bind(now_ms()).fetch_optional(db.reader()).await.map_err(storage)?;
    let rows:Vec<(String,String,String,Option<String>,String,String,i64,i64,Option<String>,Option<String>,i64)>=sqlx::query_as(
        r#"SELECT r.id,i.id,r.status,r."actorId",r."evidenceJson",r."validationLog",r."budgetCents",r."spentCents",r."decisionReason",r."decisionById",r."createdAt"
        FROM "DelegatedAgentRun" r JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=r."teamId"
        WHERE r."workspaceId"=$1 AND r."teamId"=$2 AND (r."actorId"=$3 OR $4)
        AND (r."evidenceJson"::jsonb->>'skill')=$5 AND NOT EXISTS(SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
        ORDER BY r."createdAt" DESC,r.id DESC LIMIT 100"#)
        .bind(&actor.workspace_id).bind(&actor.team_id).bind(&actor.principal.user_id).bind(actor.role.satisfies(Role::Admin)).bind(NAME)
        .fetch_all(db.reader()).await.map_err(storage)?;
    let solo_owner = crate::governance::is_solo_owner_session_db(db, actor).await?;
    let mut runs = Vec::new();
    for (id, issue_id, status, author, raw, log, budget, spent, reason, reviewer, created) in rows {
        let Ok(issue) = get_issue(db, actor, &issue_id).await else {
            continue;
        };
        let evidence: Value = serde_json::from_str(&raw).map_err(|_| stale())?;
        let own = author.as_ref() == Some(&actor.principal.user_id);
        let can_approve = actor.role.satisfies(Role::Admin) && (!own || solo_owner);
        runs.push(json!({"id":id,"status":status,"own":own,"canApprove":can_approve,"actorId":author,"reviewerId":reviewer,"reason":reason,
            "identifier":issue.identifier,"revision":issue.revision,"issueId":issue_id,"evidence":evidence,"validation":log,"budgetCents":budget,"spentCents":spent,"createdAt":ms_to_iso(created)}));
    }
    Ok(
        json!({"skill":NAME,"version":VERSION,"scopes":["issues:read","proposals:create"],"canManage":admin,
        "enabled":policy["enabled"]==true&&policy["provider"]=="local"&&policy["model"]=="deterministic"&&policy["allowExternalProviders"]==false,
        "grant":grant.map(|(id,expires)|json!({"id":id,"expiresAt":ms_to_iso(expires)})),"runs":runs}),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    version: String,
    days: Option<i64>,
    revoke_id: Option<String>,
}

pub async fn grant(db: &Database, actor: &TeamActor, input: Grant) -> DomainResult<Value> {
    access(actor)?;
    if input.version != VERSION {
        return Err(stale());
    }
    let mut tx = db.begin_write().await?;
    let admin:bool=sqlx::query_scalar(r#"SELECT EXISTS(SELECT 1 FROM "WorkspaceMember" WHERE "workspaceId"=$1 AND "userId"=$2 AND role IN ('ADMIN','OWNER'))"#).bind(&actor.workspace_id).bind(&actor.principal.user_id).fetch_one(tx.conn()).await.map_err(storage)?;
    if !admin {
        return Err(DomainError::forbidden(
            "A workspace administrator must manage skill grants",
        ));
    }
    let now = now_ms();
    let (id, action) = if let Some(id) = input.revoke_id {
        if sqlx::query(r#"UPDATE "AgentSkillInstall" SET "revokedAt"=$1,"updatedAt"=$2 WHERE id=$3 AND "workspaceId"=$4 AND "skillName"=$5 AND version=$6 AND "revokedAt" IS NULL"#)
            .bind(now).bind(now).bind(&id).bind(&actor.workspace_id).bind(NAME).bind(VERSION).execute(tx.conn()).await.map_err(storage)?.rows_affected()!=1{return Err(stale())}
        (id, "skill.revoked")
    } else {
        let days = input
            .days
            .filter(|n| (1..=90).contains(n))
            .ok_or_else(|| DomainError::validation("Grant access for 1 to 90 days"))?;
        let id = new_id();
        // Never reuse a grant ID. Expired work must not revive upon reinstallation.
        let previous:Option<String>=sqlx::query_scalar(r#"SELECT id FROM "AgentSkillInstall" WHERE "workspaceId"=$1 AND "skillName"=$2 AND version=$3 AND ("revokedAt" IS NOT NULL OR "expiresAt"<=$4)"#)
          .bind(&actor.workspace_id).bind(NAME).bind(VERSION).bind(now).fetch_optional(tx.conn()).await.map_err(storage)?;
        if let Some(previous) = previous {
            sqlx::query(r#"UPDATE "AgentSkillInstall" SET version=version||'+'||id,"revokedAt"=COALESCE("revokedAt",$1),"updatedAt"=$2 WHERE id=$3"#)
                 .bind(now).bind(now).bind(previous).execute(tx.conn()).await.map_err(storage)?;
        }
        let manifest = json!({"name":NAME,"version":VERSION,"engine":"local","publisher":"Verk","costCents":0});
        if sqlx::query(r#"INSERT INTO "AgentSkillInstall"(id,"workspaceId","skillName",version,"manifestJson","grantedScopesJson","installedById","expiresAt","createdAt","updatedAt") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING"#)
            .bind(&id).bind(&actor.workspace_id).bind(NAME).bind(VERSION).bind(manifest.to_string()).bind(SCOPES).bind(&actor.principal.user_id).bind(now+days*86400000).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?.rows_affected()!=1{return Err(stale())}
        (id, "skill.installed")
    };
    sqlx::query(r#"UPDATE "DelegatedAgentRun" SET status='canceled',"decisionReason"='Grant expired or revoked',"decidedAt"=$1,"updatedAt"=$2
        WHERE "workspaceId"=$3 AND status IN ('queued','awaiting_approval') AND "skillInstallId" IN
        (SELECT id FROM "AgentSkillInstall" WHERE "workspaceId"=$4 AND "skillName"=$5 AND ("revokedAt" IS NOT NULL OR "expiresAt"<=$6))"#)
        .bind(now).bind(now).bind(&actor.workspace_id).bind(&actor.workspace_id).bind(NAME).bind(now).execute(tx.conn()).await.map_err(storage)?;
    actor_audit_tx(&mut tx, actor, action, "AgentSkillInstall", &id, NAME).await?;
    tx.commit().await?;
    Ok(json!({"id":id}))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Start {
    grant_id: String,
    issue: String,
    revision: i64,
    request_id: String,
}

pub async fn start(db: &Database, actor: &TeamActor, input: Start) -> DomainResult<Value> {
    access(actor)?;
    actor.principal.require_scope("issues:write")?;
    if input.request_id.trim().is_empty() || input.request_id.len() > 128 {
        return Err(DomainError::validation("Supply a unique request ID"));
    }
    let issue = get_issue(db, actor, &input.issue).await?;
    if issue.revision != input.revision || issue.archived_at.is_some() {
        return Err(stale());
    }
    let mut tx = db.begin_write().await?;
    let now = now_ms();
    active(&mut tx, actor, &input.grant_id, now).await?;
    let key =
        sha256_hex(&json!([actor.team_id, actor.principal.user_id, input.request_id]).to_string());
    let id = new_id();
    let evidence = json!({"skill":NAME,"version":VERSION,"revision":issue.revision,"requestKey":key,"provider":"local","model":"deterministic"});
    let result=sqlx::query(r#"INSERT INTO "DelegatedAgentRun"(id,"workspaceId","teamId","issueId","skillInstallId","actorId","evidenceJson","createdAt","updatedAt")
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9 WHERE NOT EXISTS (SELECT 1 FROM "DelegatedAgentRun" WHERE "teamId"=$10 AND "actorId"=$11 AND ("evidenceJson"::jsonb->>'requestKey')=$12)
        AND EXISTS (SELECT 1 FROM "Issue" WHERE id=$13 AND "teamId"=$14 AND revision=$15 AND "archivedAt" IS NULL)"#)
        .bind(&id).bind(&actor.workspace_id).bind(&actor.team_id).bind(&issue.id).bind(&input.grant_id).bind(&actor.principal.user_id).bind(evidence.to_string()).bind(now).bind(now)
        .bind(&actor.team_id).bind(&actor.principal.user_id).bind(&key).bind(&issue.id).bind(&actor.team_id).bind(issue.revision).execute(tx.conn()).await.map_err(storage)?;
    if result.rows_affected() != 1 {
        return Err(stale());
    }
    actor_audit_tx(
        &mut tx,
        actor,
        "agent.queued",
        "DelegatedAgentRun",
        &id,
        NAME,
    )
    .await?;
    tx.commit().await?;
    Ok(json!({"id":id,"status":"queued"}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Action {
    action: String,
    reason: Option<String>,
}

pub async fn transition(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    input: Action,
) -> DomainResult<Value> {
    access(actor)?;
    actor.principal.require_scope("issues:write")?;
    let mut tx = db.begin_write().await?;
    let (status,author,grant,issue,raw):(String,String,String,String,String)=sqlx::query_as(r#"SELECT status,"actorId","skillInstallId","issueId","evidenceJson" FROM "DelegatedAgentRun" WHERE "workspaceId"=$1 AND "teamId"=$2 AND id=$3 AND ("evidenceJson"::jsonb->>'skill')=$4 AND status IN ('queued','awaiting_approval') AND "issueId" IS NOT NULL AND "actorId" IS NOT NULL AND "skillInstallId" IS NOT NULL AND (status='queued' OR "validationPassed"=1)"#)
        .bind(&actor.workspace_id).bind(&actor.team_id).bind(id).bind(NAME).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(stale)?;
    let own = author == actor.principal.user_id;
    if !own {
        assert_role(actor.role, Role::Admin)?
    }
    let mut evidence: Value = serde_json::from_str(&raw).map_err(|_| stale())?;
    let revision = evidence["revision"].as_i64().ok_or_else(stale)?;
    let now = now_ms();
    let mut event = None;
    let reason = input
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty());
    if reason.is_some_and(|r| r.len() > 1000) {
        return Err(DomainError::validation("Use a shorter decision reason"));
    }
    let solo_owner = crate::governance::is_solo_owner_session_conn(tx.conn(), actor).await?;
    let next = match (status.as_str(), input.action.as_str()) {
        (_, "cancel") => "canceled",
        ("awaiting_approval", "reject") if (!own || solo_owner) && reason.is_some() => "rejected",
        ("queued", "resume") if own => {
            active(&mut tx, actor, &grant, now).await?;
            let source = get_issue(db, actor, &issue).await?;
            if source.revision != revision || source.archived_at.is_some() {
                return Err(stale());
            }
            if source.description.contains("## Delivery checklist") {
                return Err(DomainError::validation(
                    "This issue already has a delivery checklist",
                ));
            }
            let mut tasks = vec![format!(
                "Define the expected outcome for {}.",
                source.identifier
            )];
            if source.assignee_id.is_none() {
                tasks.push("Agree on an owner.".into())
            }
            if source.project_id.is_none() {
                tasks.push("Decide whether this work belongs in a project.".into())
            }
            if let Some(due) = source.due_date {
                tasks.push(format!("Confirm the delivery date of {due}."))
            }
            if source.description.trim().is_empty() {
                tasks.push("Add context, constraints and acceptance criteria.".into())
            }
            tasks.push("Record the result and link supporting evidence.".into());
            let addition = format!("## Delivery checklist\n\n- [ ] {}", tasks.join("\n- [ ] "));
            let description = if source.description.is_empty() {
                addition.to_string()
            } else {
                format!("{}\n\n{}", source.description, addition)
            };
            if description.len() > 100_000 {
                return Err(DomainError::validation(
                    "The resulting description is too long",
                ));
            }
            sqlx::query("SAVEPOINT draft_preview")
                .execute(tx.conn())
                .await
                .map_err(storage)?;
            apply_proposal_tx(
                &mut tx,
                actor,
                actor,
                &issue,
                UpdateIssueInput {
                    revision: Some(revision),
                    description: Some(description),
                    ..Default::default()
                },
            )
            .await?;
            sqlx::query("ROLLBACK TO draft_preview")
                .execute(tx.conn())
                .await
                .map_err(storage)?;
            sqlx::query("RELEASE draft_preview")
                .execute(tx.conn())
                .await
                .map_err(storage)?;
            sqlx::query(r#"UPDATE "DelegatedAgentRun" SET "validationPassed"=1,"validationLog"='Issue update preview succeeded and was rolled back' WHERE id=$1"#).bind(id).execute(tx.conn()).await.map_err(storage)?;
            let request = new_id();
            evidence["append"] = json!(addition);
            evidence["requestId"] = json!(request);
            sqlx::query(r#"INSERT INTO "ModelGatewayRequest"(id,"workspaceId","actorId",purpose,provider,model,status,"evidenceIdsJson","createdAt","updatedAt")
                VALUES($1,$2,$3,$4,'local','deterministic','completed',$5,$6,$7)"#)
                .bind(request).bind(&actor.workspace_id).bind(&author).bind(NAME).bind(json!([issue]).to_string()).bind(now).bind(now).execute(tx.conn()).await.map_err(storage)?;
            "awaiting_approval"
        }
        ("awaiting_approval", "approve") if !own || solo_owner => {
            active(&mut tx, actor, &grant, now).await?;
            let role:String=sqlx::query_scalar(r#"SELECT m.role FROM "Membership" m JOIN "User" u ON u.id=m."userId" WHERE m."teamId"=$1 AND m."userId"=$2 AND m.role!='GUEST' AND u.disabled=0"#)
              .bind(&actor.team_id).bind(&author).fetch_optional(tx.conn()).await.map_err(storage)?.ok_or_else(||DomainError::forbidden("The author is no longer a member"))?;
            let mut proposer = actor.clone();
            proposer.principal.user_id = author;
            proposer.role = role.parse()?;
            let source = get_issue(db, &proposer, &issue).await?;
            if source.revision != revision || source.archived_at.is_some() {
                return Err(stale());
            }
            let addition = evidence["append"].as_str().ok_or_else(stale)?;
            let description = if source.description.is_empty() {
                addition.to_string()
            } else {
                format!("{}\n\n{}", source.description, addition)
            };
            event = Some(
                apply_proposal_tx(
                    &mut tx,
                    &proposer,
                    actor,
                    &issue,
                    UpdateIssueInput {
                        revision: Some(revision),
                        description: Some(description),
                        ..Default::default()
                    },
                )
                .await?,
            );
            "published"
        }
        _ => {
            return Err(DomainError::validation(
                "Choose a valid action. A different administrator must review the draft and explain a rejection.",
            ));
        }
    };
    let decided = next != "awaiting_approval";
    sqlx::query(r#"UPDATE "DelegatedAgentRun" SET status=$1,"evidenceJson"=$2,"decisionById"=$3,"decisionReason"=$4,"decidedAt"=$5,"updatedAt"=$6 WHERE id=$7 AND "teamId"=$8"#)
        .bind(next).bind(evidence.to_string()).bind(decided.then_some(&actor.principal.user_id)).bind(reason.filter(|_|decided)).bind(decided.then_some(now)).bind(now).bind(id).bind(&actor.team_id)
        .execute(tx.conn()).await.map_err(storage)?;
    actor_audit_tx(
        &mut tx,
        actor,
        "agent.transition",
        "DelegatedAgentRun",
        id,
        next,
    )
    .await?;
    tx.commit().await?;
    if let Some(event) = event {
        crate::events::dispatch_domain_event(db, false, &event).await;
    }
    Ok(json!({"id":id,"status":next}))
}
