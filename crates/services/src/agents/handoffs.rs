//! All writers lock the issue before its lease, including the first claim
//! (when there is no AgentClaim row to lock). This works across devices.
use super::transition_claimed_issue_tx;
use crate::events::dispatch_domain_event;
use crate::issues::{IssueDto, get_issue};
use serde::Deserialize;
use serde_json::{Value, json};
use verk_db::{Database, WriteTx};
use verk_domain::{
    AuthVia, DomainError, DomainResult, Role, TeamActor, assert_role, format_issue_key, ms_to_iso,
    new_id, random_token, sha256_hex,
};

fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Unable to access coding-agent handoffs".into())
}

fn reviewer(actor: &TeamActor) -> bool {
    actor.principal.via == AuthVia::Session && actor.role.satisfies(Role::Admin)
}

fn require_reviewer(actor: &TeamActor) -> DomainResult<()> {
    if !reviewer(actor) {
        return Err(DomainError::forbidden(
            "Use a signed-in team administrator session for this action",
        ));
    }
    actor.principal.require_scope("issues:write")
}

fn text(value: &str, limit: usize) -> DomainResult<String> {
    let value = value.trim();
    if value.len() > limit || value.contains('\0') {
        return Err(DomainError::validation(format!(
            "Use at most {limit} bytes of text without nulls"
        )));
    }
    if value.is_empty() {
        return Ok(String::new());
    }
    Ok(crate::isolated_runs::redact_credentials(value))
}

// The public claimId is only a version guard for administrator release.
// Even a valid private token must be used by the original credential.
fn token_hash(actor: &TeamActor, token: &str) -> String {
    let p = &actor.principal;
    sha256_hex(
        &json!([
            actor.team_id,
            p.user_id,
            p.via,
            p.api_key_id,
            p.service_account_id,
            token
        ])
        .to_string(),
    )
}

fn lease_ms(minutes: Option<i64>) -> i64 {
    minutes.unwrap_or(30).clamp(5, 240) * 60_000
}

#[derive(sqlx::FromRow)]
#[sqlx(rename_all = "camelCase")]
struct ActiveLease {
    claim_id: String,
    agent_user_id: String,
    agent_name: String,
    note: String,
}

struct LockedIssue {
    issue: IssueDto,
    tx: WriteTx,
    now: i64,
}

impl LockedIssue {
    async fn lock(db: &Database, actor: &TeamActor, issue_ref: &str) -> DomainResult<Self> {
        actor.principal.require_scope("issues:write")?;
        assert_role(actor.role, Role::Member)?;
        let issue = get_issue(db, actor, issue_ref).await?;
        let mut tx = db.begin_write().await?;
        let revision: i64 = sqlx::query_scalar(
            r#"SELECT revision FROM "Issue" i WHERE i.id=$1 AND i."teamId"=$2
            AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
            FOR UPDATE"#,
        )
        .bind(&issue.id)
        .bind(&actor.team_id)
        .fetch_optional(tx.conn())
        .await
        .map_err(storage)?
        .ok_or_else(|| DomainError::not_found("Issue not found"))?;
        if revision != issue.revision {
            return Err(DomainError::conflict(
                "The issue changed. Refresh and retry.",
                Some(revision),
            ));
        }
        // All trusted computers use the same clock for lease deadlines.
        let now =
            sqlx::query_scalar("SELECT (extract(epoch FROM clock_timestamp()) * 1000)::bigint")
                .fetch_one(tx.conn())
                .await
                .map_err(storage)?;
        Ok(Self { issue, tx, now })
    }

    fn actionable(&self) -> DomainResult<()> {
        if self.issue.archived_at.is_some()
            || matches!(self.issue.status.as_str(), "DONE" | "CANCELLED")
        {
            return Err(DomainError::conflict(
                "Reopen the issue before assigning work",
                Some(self.issue.revision),
            ));
        }
        Ok(())
    }

    async fn active(
        &mut self,
        actor: &TeamActor,
        proof: ClaimProof<'_>,
    ) -> DomainResult<ActiveLease> {
        let (public, private) = match proof {
            ClaimProof::Token(token) => (None, Some(token_hash(actor, token))),
            ClaimProof::ForceRelease(id) => {
                require_reviewer(actor)?;
                (Some(id), None)
            }
        };
        sqlx::query_as(
            r#"SELECT "claimId","agentUserId","agentName",note FROM "AgentClaim"
            WHERE "issueId"=$1 AND "teamId"=$2 AND state='active' AND "leaseExpiresAt">$3
            AND ("claimId"=$4 OR ("tokenHash"=$5 AND "agentUserId"=$6)) FOR UPDATE"#,
        )
        .bind(&self.issue.id)
        .bind(&actor.team_id)
        .bind(self.now)
        .bind(public)
        .bind(private)
        .bind(&actor.principal.user_id)
        .fetch_optional(self.tx.conn())
        .await
        .map_err(storage)?
        .ok_or_else(|| {
            DomainError::not_found(
                "No matching active claim. Check the claim token or refresh the lease list.",
            )
        })
    }

    async fn activity(&mut self, actor: &TeamActor, field: &str, value: &str) -> DomainResult<()> {
        sqlx::query(
            r#"INSERT INTO "IssueActivity" (id, "issueId", "actorId", field, "toValue", "createdAt")
            VALUES ($1,$2,$3,$4,$5,$6)"#,
        )
        .bind(new_id())
        .bind(&self.issue.id)
        .bind(&actor.principal.user_id)
        .bind(field)
        .bind(value)
        .bind(self.now)
        .execute(self.tx.conn())
        .await
        .map_err(storage)?;
        Ok(())
    }

    async fn finish(
        mut self,
        db: &Database,
        actor: &TeamActor,
        status: Option<&str>,
    ) -> DomainResult<()> {
        let event = if let Some(status) = status {
            transition_claimed_issue_tx(self.tx.conn(), actor, &self.issue.id, status, self.now)
                .await?
        } else {
            None
        };
        self.tx.commit().await?;
        if let Some(event) = event {
            dispatch_domain_event(db, false, &event).await;
        }
        Ok(())
    }
}

pub enum ClaimProof<'a> {
    Token(&'a str),
    ForceRelease(&'a str),
}

#[derive(sqlx::FromRow)]
#[sqlx(rename_all = "camelCase")]
struct Lease {
    issue_id: String,
    number: i64,
    title: String,
    agent_user_id: String,
    agent_name: String,
    claim_id: String,
    lease_expires_at: i64,
    claimed_at: i64,
    note: String,
}

pub async fn list_claims(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let rows: Vec<Lease> = sqlx::query_as(
        r#"
        SELECT c."issueId",i.number,i.title,c."agentUserId",c."agentName",c."claimId",
               c."leaseExpiresAt",c."claimedAt",c.note
        FROM "AgentClaim" c JOIN "Issue" i ON i.id=c."issueId" AND i."teamId"=c."teamId"
        WHERE c."teamId"=$1 AND c.state='active'
        AND c."leaseExpiresAt" > (extract(epoch FROM statement_timestamp()) * 1000)::bigint
        AND ($2 OR i.visibility <> 'RESTRICTED' OR i."creatorId"=$3 OR i."assigneeId"=$3)
        AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
        ORDER BY c."claimedAt" DESC, c."claimId" DESC"#,
    )
    .bind(&actor.team_id)
    .bind(actor.role.satisfies(Role::Admin))
    .bind(&actor.principal.user_id)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    Ok(rows
        .into_iter()
        .map(|lease| {
            json!({
                "issueId": lease.issue_id,
                "identifier": format_issue_key(&actor.team_key, lease.number),
                "title": lease.title,
                "claimId": lease.claim_id,
                "agentUserId": lease.agent_user_id,
                "agentName": lease.agent_name,
                "state": "active",
                "leaseExpiresAt": ms_to_iso(lease.lease_expires_at),
                "claimedAt": ms_to_iso(lease.claimed_at),
                "note": lease.note,
                "resultUrl": ""
            })
        })
        .collect())
}

/// A claim and its encrypted receipt must commit together. Retrying the
/// same operation never creates a new lease or revives an expired token.
pub struct ClaimRetry<'a> {
    pub key: &'a str,
    pub args_hash: &'a str,
    pub secrets: &'a crate::SecretStore,
}

pub async fn claim_issue(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    lease_minutes: Option<i64>,
    note: Option<&str>,
    agent_name: Option<&str>,
) -> DomainResult<Value> {
    claim_issue_with_receipt(db, actor, issue_ref, lease_minutes, note, agent_name, None).await
}

pub async fn claim_issue_with_receipt(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    lease_minutes: Option<i64>,
    note: Option<&str>,
    agent_name: Option<&str>,
    retry: Option<ClaimRetry<'_>>,
) -> DomainResult<Value> {
    let note = text(note.unwrap_or_default(), 4096)?;
    let name = text(
        agent_name
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .unwrap_or("Agent"),
        100,
    )?;
    let mut work = LockedIssue::lock(db, actor, issue_ref).await?;
    work.actionable()?;
    let receipt = if let Some(retry) = retry {
        match super::reserve_tool(
            &mut work.tx,
            &actor.team_id,
            "claim_issue",
            retry.key,
            retry.args_hash,
        )
        .await?
        {
            super::ToolReceipt::Reserved(id) => Some((id, retry.secrets)),
            super::ToolReceipt::Completed(mut cached) => {
                let sealed = cached["claimToken"].as_str().ok_or_else(|| {
                    DomainError::conflict("Old lease receipt. Refresh the active claims.", None)
                })?;
                let token = retry.secrets.decrypt(sealed)?;
                work.active(actor, ClaimProof::Token(&token)).await?;
                cached["claimToken"] = Value::String(token);
                work.tx.commit().await?;
                return Ok(cached);
            }
            super::ToolReceipt::IssueCommitted(_, _) => {
                return Err(DomainError::conflict("Invalid lease receipt", None));
            }
        }
    } else {
        None
    };
    let pending: bool = sqlx::query_scalar(
        r#"SELECT EXISTS (SELECT 1 FROM "AgentResult" r
        WHERE r."issueId"=$1 AND r.completed=0 AND NOT EXISTS
        (SELECT 1 FROM "AgentResultReview" v WHERE v."resultId"=r.id))"#,
    )
    .bind(&work.issue.id)
    .fetch_one(work.tx.conn())
    .await
    .map_err(storage)?;
    if pending {
        return Err(DomainError::conflict(
            "Review the existing submission before claiming this issue",
            Some(work.issue.revision),
        ));
    }
    let expires = work.now + lease_ms(lease_minutes);
    let token = format!("vkt_{}", random_token(32));
    let id = new_id();
    let changed = sqlx::query(
        r#"
        INSERT INTO "AgentClaim"
            ("issueId","teamId","agentUserId","state","leaseExpiresAt",note,"claimedAt","updatedAt","agentName","claimId","tokenHash")
        VALUES ($1,$2,$3,'active',$4,$5,$6,$6,$7,$8,$9)
        ON CONFLICT ("issueId") DO UPDATE SET
            "agentUserId"=EXCLUDED."agentUserId", state='active',"leaseExpiresAt"=EXCLUDED."leaseExpiresAt",
            note=EXCLUDED.note,"resultUrl"='',result=NULL,"contextSnapshotId"=NULL,
            "claimedAt"=$6,"updatedAt"=$6,"agentName"=$7,"claimId"=$8,"tokenHash"=$9
        WHERE "AgentClaim"."teamId"=$2 AND ("AgentClaim".state <> 'active' OR "AgentClaim"."leaseExpiresAt" <= $6)
        "#,
    )
    .bind(&work.issue.id)
    .bind(&actor.team_id)
    .bind(&actor.principal.user_id)
    .bind(expires)
    .bind(&note)
    .bind(work.now)
    .bind(&name)
    .bind(&id)
    .bind(token_hash(actor, &token))
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    if changed.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "Issue is already claimed. Wait for expiry or request an administrator release.",
            Some(work.issue.revision),
        ));
    }
    let result = json!({
        "issueId": work.issue.id,
        "identifier": work.issue.identifier,
        "agentUserId": actor.principal.user_id,
        "agentName": name,
        "claimId": id,
        "claimToken": token,
        "state": "active",
        "leaseExpiresAt": ms_to_iso(expires)
    });
    if let Some((receipt_id, secrets)) = receipt {
        let mut stored = result.clone();
        stored["claimToken"] = Value::String(secrets.encrypt(&token)?);
        super::complete_tool_tx(&mut work.tx, &receipt_id, &stored).await?;
    }
    let description = if note.is_empty() {
        name
    } else {
        format!("{name} · {note}")
    };
    work.activity(actor, "agentClaim", &description).await?;
    work.finish(db, actor, Some("IN_PROGRESS")).await?;
    Ok(result)
}

pub async fn heartbeat_claim(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    lease_minutes: Option<i64>,
    note: Option<&str>,
    token: &str,
) -> DomainResult<Value> {
    let note = note.map(|n| text(n, 4096)).transpose()?;
    let mut work = LockedIssue::lock(db, actor, issue_ref).await?;
    let lease = work.active(actor, ClaimProof::Token(token)).await?;
    work.actionable()?;
    let expires = work.now + lease_ms(lease_minutes);
    sqlx::query(
        r#"UPDATE "AgentClaim" SET "leaseExpiresAt"=$1, note=COALESCE($2,note), "updatedAt"=$3 WHERE "claimId"=$4"#,
    )
    .bind(expires)
    .bind(&note)
    .bind(work.now)
    .bind(&lease.claim_id)
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    if let Some(note) = note.filter(|n| !n.is_empty() && *n != lease.note) {
        work.activity(
            actor,
            "agentProgress",
            &format!("{} · {note}", lease.agent_name),
        )
        .await?;
    }
    let result = json!({"issueId":work.issue.id,"leaseExpiresAt":ms_to_iso(expires)});
    work.finish(db, actor, Some("IN_PROGRESS")).await?;
    Ok(result)
}

pub async fn release_claim(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    proof: ClaimProof<'_>,
) -> DomainResult<()> {
    let mut work = LockedIssue::lock(db, actor, issue_ref).await?;
    let lease = work.active(actor, proof).await?;
    sqlx::query(
        r#"UPDATE "AgentClaim" SET state='released', "tokenHash"=NULL,"updatedAt"=$1 WHERE "claimId"=$2"#,
    )
    .bind(work.now)
    .bind(&lease.claim_id)
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    work.activity(actor, "agentReleased", &lease.agent_name)
        .await?;
    let todo = work.issue.status == "IN_PROGRESS" && work.issue.archived_at.is_none();
    work.finish(db, actor, todo.then_some("TODO")).await
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Submission {
    pub claim_token: String,
    pub summary: String,
    pub result_url: Option<String>,
    pub branch: String,
    pub commit: String,
    pub tests: String,
    pub risks: String,
}

pub async fn submit_claim_result(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    input: Submission,
) -> DomainResult<Value> {
    let summary = text(&input.summary, 16000)?;
    if summary.is_empty() {
        return Err(DomainError::validation("Provide an implementation summary"));
    }
    let result_url = input.result_url.as_deref().unwrap_or_default().trim();
    if !result_url.is_empty() {
        let invalid =
            || DomainError::validation("Use an HTTPS link without credentials or query parameters");
        let parsed = url::Url::parse(result_url).map_err(|_| invalid())?;
        if parsed.scheme() != "https"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || result_url.len() > 2048
            || text(result_url, 2048)? != result_url
        {
            return Err(invalid());
        }
    }
    let branch = text(&input.branch, 256)?;
    let commit = text(&input.commit, 128)?;
    let tests = text(&input.tests, 8192)?;
    let risks = text(&input.risks, 4096)?;
    let mut work = LockedIssue::lock(db, actor, issue_ref).await?;
    let lease = work
        .active(actor, ClaimProof::Token(&input.claim_token))
        .await?;
    work.actionable()?;
    if work.issue.status != "IN_PROGRESS" {
        return Err(DomainError::conflict(
            "Issue status changed. Refresh and renew the active claim before submission.",
            Some(work.issue.revision),
        ));
    }
    let id = lease.claim_id;
    sqlx::query(
        r#"INSERT INTO "AgentResult"
        (id,"teamId","issueId","agentUserId","agentName",summary,"resultUrl",branch,"commit",tests,risks,"submittedAt","issueRevision")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)"#,
    )
    .bind(&id)
    .bind(&actor.team_id)
    .bind(&work.issue.id)
    .bind(lease.agent_user_id)
    .bind(lease.agent_name)
    .bind(&summary)
    .bind(result_url)
    .bind(branch)
    .bind(commit)
    .bind(tests)
    .bind(risks)
    .bind(work.now)
    .bind(work.issue.revision)
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    sqlx::query(
        r#"UPDATE "AgentClaim" SET state='submitted',"tokenHash"=NULL,"updatedAt"=$1 WHERE "claimId"=$2"#,
    )
    .bind(work.now)
    .bind(&id)
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    work.activity(actor, "agentResult", &summary).await?;
    let response = json!({"ok":true,"issueId":work.issue.id,"resultId":id,"completed":false,"status":"pending"});
    work.finish(db, actor, None).await?;
    Ok(response)
}

#[derive(sqlx::FromRow)]
#[sqlx(rename_all = "camelCase")]
struct Handoff {
    id: String,
    issue_id: String,
    number: i64,
    title: String,
    agent_user_id: String,
    agent_name: String,
    summary: String,
    result_url: String,
    branch: String,
    commit: String,
    tests: String,
    risks: String,
    submitted_at: i64,
    stale: bool,
    status: String,
    review_note: Option<String>,
    reviewed_at: Option<i64>,
    reviewer_name: Option<String>,
}

pub async fn list_results(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&str>,
) -> DomainResult<Vec<Value>> {
    results(db, actor, issue, None).await
}

pub async fn list_recent_results(db: &Database, actor: &TeamActor) -> DomainResult<Vec<Value>> {
    results(db, actor, None, Some(8)).await
}

async fn results(
    db: &Database,
    actor: &TeamActor,
    issue: Option<&str>,
    limit: Option<i64>,
) -> DomainResult<Vec<Value>> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    let issue_id = match issue {
        Some(reference) => Some(get_issue(db, actor, reference).await?.id),
        None => None,
    };
    let rows: Vec<Handoff> = sqlx::query_as(
        r#"
        WITH history AS (
            SELECT r.*,i.number,i.title,v.note AS "reviewNote",v."reviewedAt",u.name AS "reviewerName",
                   (r."issueRevision"<>i.revision OR i.status<>'IN_PROGRESS' OR i."archivedAt" IS NOT NULL) AS stale,
                   CASE WHEN r.completed=1 THEN 'completed'
                        WHEN v.decision='accept' THEN 'accepted'
                        WHEN v.decision='request_changes' THEN 'changes_requested'
                        ELSE 'pending' END AS status,
                   row_number() OVER (PARTITION BY (v.decision IS NULL AND r.completed=0)
                                     ORDER BY r."submittedAt" DESC,r.id DESC) AS seq
            FROM "AgentResult" r JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=r."teamId"
            LEFT JOIN "AgentResultReview" v ON v."resultId"=r.id
            LEFT JOIN "User" u ON u.id=v."reviewerId"
            WHERE r."teamId"=$1 AND ($2::text IS NULL OR r."issueId"=$2)
            AND ($3 OR i.visibility <> 'RESTRICTED' OR i."creatorId"=$4 OR i."assigneeId"=$4)
            AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
        )
        SELECT * FROM history WHERE status='pending' OR $5::bigint IS NULL OR seq<=$5
        ORDER BY "submittedAt" DESC,id DESC"#,
    )
    .bind(&actor.team_id)
    .bind(issue_id)
    .bind(actor.role.satisfies(Role::Admin))
    .bind(&actor.principal.user_id)
    .bind(limit)
    .fetch_all(db.reader())
    .await
    .map_err(storage)?;
    Ok(rows
        .into_iter()
        .map(|r| {
            json!({
                "id": r.id,
                "issueId": r.issue_id,
                "identifier": format_issue_key(&actor.team_key, r.number),
                "title": r.title,
                "agentUserId": r.agent_user_id,
                "agentName": r.agent_name,
                "summary": r.summary,
                "resultUrl": r.result_url,
                "branch": r.branch,
                "commit": r.commit,
                "tests": r.tests,
                "risks": r.risks,
                "submittedAt": ms_to_iso(r.submitted_at),
                "status": r.status,
                "reviewNote": r.review_note.unwrap_or_default(),
                "reviewedAt": r.reviewed_at.map(ms_to_iso),
                "reviewerName": r.reviewer_name,
                "canReview": r.status == "pending" && reviewer(actor),
                "stale": r.status == "pending" && r.stale
            })
        })
        .collect())
}

pub async fn review_result(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    decision: &str,
    note: &str,
) -> DomainResult<Value> {
    require_reviewer(actor)?;
    let note = text(note, 8192)?;
    let accept = match decision {
        "accept" => true,
        "request_changes" if !note.is_empty() => false,
        _ => {
            return Err(DomainError::validation(
                "Accept the submission or describe the changes needed",
            ));
        }
    };
    let (issue_id, revision): (String, i64) = sqlx::query_as(
        r#"SELECT "issueId","issueRevision" FROM "AgentResult" WHERE id=$1 AND "teamId"=$2 AND completed=0"#,
    )
    .bind(id)
    .bind(&actor.team_id)
    .fetch_optional(db.reader()).await.map_err(storage)?
        .ok_or_else(|| DomainError::not_found("No pending submission"))?;
    let mut work = LockedIssue::lock(db, actor, &issue_id).await?;
    let in_progress = work.issue.status == "IN_PROGRESS" && work.issue.archived_at.is_none();
    if accept && (!in_progress || revision != work.issue.revision) {
        return Err(DomainError::conflict(
            "The issue changed after submission. Request changes and review a fresh result.",
            Some(work.issue.revision),
        ));
    }
    let inserted = sqlx::query(
        r#"INSERT INTO "AgentResultReview" ("resultId","reviewerId",decision,note,"reviewedAt")
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT ("resultId") DO NOTHING"#,
    )
    .bind(id)
    .bind(&actor.principal.user_id)
    .bind(decision)
    .bind(&note)
    .bind(work.now)
    .execute(work.tx.conn())
    .await
    .map_err(storage)?;
    if inserted.rows_affected() != 1 {
        return Err(DomainError::conflict(
            "This result was already reviewed",
            Some(work.issue.revision),
        ));
    }
    let status = if accept {
        "accepted"
    } else {
        "changes_requested"
    };
    work.activity(actor, "agentReview", &format!("{status} {note}"))
        .await?;
    let target = if accept {
        Some("DONE")
    } else {
        in_progress.then_some("TODO")
    };
    work.finish(db, actor, target).await?;
    Ok(json!({"ok":true,"resultId":id,"status":status,"issueId":issue_id}))
}
