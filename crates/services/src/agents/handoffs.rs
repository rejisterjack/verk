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

mod policy;
pub use policy::{AcceptancePolicy, acceptance_policy, save_acceptance_policy};
use policy::{Evidence, read_policy};
const CONTEXT_JOIN: &str = include_str!("context_state.sql");
const CI_JOIN: &str = include_str!("checks.sql");

#[derive(sqlx::FromRow)]
struct ContextState {
    revision: i64,
    fingerprint: String,
    blocked: bool,
}

async fn state(conn: &mut sqlx::PgConnection, id: &str, team: &str) -> DomainResult<ContextState> {
    sqlx::query_as(&format!(
        r#"SELECT i.revision,ctx.fingerprint,ctx.blocked FROM "Issue" i {CONTEXT_JOIN}
        WHERE i.id=$1 AND i."teamId"=$2"#
    ))
    .bind(id)
    .bind(team)
    .fetch_one(conn)
    .await
    .map_err(storage)
}

pub async fn context_state(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
) -> DomainResult<Value> {
    assert_role(actor.role, Role::Member)?;
    let issue = get_issue(db, actor, issue_ref).await?;
    let mut conn = db.reader().acquire().await.map_err(storage)?;
    let guard = state(&mut conn, &issue.id, &actor.team_id).await?;
    Ok(json!({"revision":guard.revision,"contextHash":guard.fingerprint,"blocked":guard.blocked}))
}

fn storage(_: sqlx::Error) -> DomainError {
    DomainError::Internal("Unable to access coding-agent handoffs".into())
}

fn change_reason(revision_changed: bool, context_changed: bool, blocked: bool) -> &'static str {
    if context_changed && blocked {
        "The issue has unresolved dependencies and its requirements changed."
    } else if revision_changed && context_changed {
        "The issue details or a pinned requirement changed."
    } else if revision_changed {
        "The issue revision or status changed."
    } else if context_changed {
        "A dependency, linked requirement or applicable decision changed."
    } else {
        ""
    }
}

pub const CLAIM_PREVIEW_REQUIRED: &str = "Read request_context for this issue or GET /api/teams/{teamId}/agent/context-state/{issueId}. Pass revision as expectedRevision and contextHash as expectedContextHash.";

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
    issue_revision: i64,
    context_hash: String,
    override_reason: String,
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
            r#"SELECT "claimId","agentUserId","agentName",note,"issueRevision","contextHash","overrideReason" FROM "AgentClaim"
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

    async fn ensure_current(&mut self, lease: &ActiveLease) -> DomainResult<()> {
        let guard = state(self.tx.conn(), &self.issue.id, &self.issue.team_id).await?;
        if self.issue.status != "IN_PROGRESS"
            || guard.revision != lease.issue_revision
            || guard.fingerprint != lease.context_hash
            || (guard.blocked && lease.override_reason.is_empty())
        {
            return Err(DomainError::conflict(
                format!(
                    "{} Release the stale claim and read a fresh issue brief before claiming again.",
                    change_reason(
                        self.issue.status != "IN_PROGRESS"
                            || guard.revision != lease.issue_revision,
                        guard.fingerprint != lease.context_hash || guard.blocked,
                        guard.blocked
                    )
                ),
                Some(guard.revision),
            ));
        }
        Ok(())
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
    issue_revision: i64,
    current_revision: i64,
    fingerprint_changed: bool,
    blocked: bool,
    override_reason: String,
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
    let rows: Vec<Lease> = sqlx::query_as(&format!(r#"
        SELECT c."issueId",i.number,i.title,c."agentUserId",c."agentName",c."claimId",
               c."leaseExpiresAt",c."claimedAt",c.note,c."issueRevision",i.revision AS "currentRevision",
               c."overrideReason",ctx.blocked,ctx.fingerprint<>c."contextHash" AS "fingerprintChanged"
        FROM "AgentClaim" c JOIN "Issue" i ON i.id=c."issueId" AND i."teamId"=c."teamId"
        {CONTEXT_JOIN}
        WHERE c."teamId"=$1 AND c.state='active'
        AND c."leaseExpiresAt" > (extract(epoch FROM statement_timestamp()) * 1000)::bigint
        AND ($2 OR i.visibility <> 'RESTRICTED' OR i."creatorId"=$3 OR i."assigneeId"=$3)
        AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
        ORDER BY c."claimedAt" DESC, c."claimId" DESC"#))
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
                "contextChanged":lease.current_revision != lease.issue_revision || lease.fingerprint_changed,
                "contextChangeReason":change_reason(lease.current_revision != lease.issue_revision,lease.fingerprint_changed,lease.blocked),
                "issueRevision":lease.issue_revision,
                "currentRevision":lease.current_revision,
                "blocked":lease.blocked,
                "overrideReason":lease.override_reason,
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
    // Convenience for internal callers only. External clients must present
    // the exact preview they read, even on an idempotent retry.
    let preview = context_state(db, actor, issue_ref).await?;
    claim_checked(
        db,
        actor,
        issue_ref,
        ClaimOptions {
            expected_revision: preview["revision"].as_i64(),
            expected_context_hash: preview["contextHash"].as_str(),
            lease_minutes,
            note,
            agent_name,
            ..Default::default()
        },
        None,
    )
    .await
}

#[derive(Default)]
pub struct ClaimOptions<'a> {
    pub lease_minutes: Option<i64>,
    pub note: Option<&'a str>,
    pub agent_name: Option<&'a str>,
    pub expected_revision: Option<i64>,
    pub expected_context_hash: Option<&'a str>,
    pub override_reason: Option<&'a str>,
}

pub async fn claim_checked(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    options: ClaimOptions<'_>,
    retry: Option<ClaimRetry<'_>>,
) -> DomainResult<Value> {
    let ClaimOptions {
        lease_minutes,
        note,
        agent_name,
        expected_revision,
        expected_context_hash,
        override_reason,
    } = options;
    let (Some(expected_revision), Some(expected_context_hash)) =
        (expected_revision, expected_context_hash)
    else {
        return Err(DomainError::validation(CLAIM_PREVIEW_REQUIRED));
    };
    if expected_revision < 0
        || expected_context_hash.len() != 64
        || !expected_context_hash.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(DomainError::validation(CLAIM_PREVIEW_REQUIRED));
    }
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
                let lease = work.active(actor, ClaimProof::Token(&token)).await?;
                work.ensure_current(&lease).await?;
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
    let baseline = state(work.tx.conn(), &work.issue.id, &actor.team_id).await?;
    if expected_revision != baseline.revision || expected_context_hash != baseline.fingerprint {
        return Err(DomainError::conflict(
            format!(
                "{} Refresh your preview. {CLAIM_PREVIEW_REQUIRED}",
                change_reason(
                    expected_revision != baseline.revision,
                    expected_context_hash != baseline.fingerprint,
                    baseline.blocked
                )
            ),
            Some(baseline.revision),
        ));
    }
    let reason = text(override_reason.unwrap_or_default(), 1000)?;
    if baseline.blocked {
        if reason.is_empty() {
            return Err(DomainError::conflict(
                "Resolve the blocking issues or request a signed-in administrator override.",
                Some(baseline.revision),
            ));
        }
        require_reviewer(actor)?;
        crate::reporting::actor_audit_tx(
            &mut work.tx,
            actor,
            "agent.blocker.override",
            "issue",
            &work.issue.id,
            &reason,
        )
        .await?;
    } else if !reason.is_empty() {
        return Err(DomainError::validation(
            "Only blocked claims need an override reason",
        ));
    }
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
    // The claim itself can change status and revision. Persist this resulting
    // revision as the baseline, never the one a later heartbeat happens to see.
    let event = transition_claimed_issue_tx(
        work.tx.conn(),
        actor,
        &work.issue.id,
        "IN_PROGRESS",
        work.now,
    )
    .await?;
    let revision: i64 = sqlx::query_scalar(r#"SELECT revision FROM "Issue" WHERE id=$1"#)
        .bind(&work.issue.id)
        .fetch_one(work.tx.conn())
        .await
        .map_err(storage)?;
    sqlx::query(r#"UPDATE "AgentClaim" SET "issueRevision"=$1,"contextHash"=$2,"overrideReason"=$3 WHERE "claimId"=$4"#)
        .bind(revision).bind(&baseline.fingerprint).bind(&reason).bind(&id)
        .execute(work.tx.conn()).await.map_err(storage)?;
    let result = json!({
        "issueId": work.issue.id,
        "issueRevision": revision,
        "contextHash":baseline.fingerprint,
        "blocked":baseline.blocked,
        "overrideReason":reason,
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
    work.tx.commit().await?;
    if let Some(event) = event {
        dispatch_domain_event(db, false, &event).await;
    }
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
    work.ensure_current(&lease).await?;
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
    work.finish(db, actor, None).await?;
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
    pub work_kind: String,
    pub test_status: String,
    pub typecheck_status: String,
    pub docs_status: String,
    pub input_tokens: Option<i64>,
    pub output_tokens: Option<i64>,
    pub cost_micros: Option<i64>,
}

fn report_status(value: &str) -> DomainResult<&str> {
    match value {
        "" => Ok("unverified"),
        "passed" | "failed" | "skipped" | "unverified" => Ok(value),
        _ => Err(DomainError::validation(
            "Use passed, failed, skipped or unverified",
        )),
    }
}

pub async fn submit_claim_result(
    db: &Database,
    actor: &TeamActor,
    issue_ref: &str,
    input: Submission,
) -> DomainResult<Value> {
    let kind = match input.work_kind.as_str() {
        "" | "code" => "code",
        "non_code" => "non_code",
        _ => return Err(DomainError::validation("Choose code or non_code")),
    };
    let test_status = report_status(&input.test_status)?;
    let typecheck_status = report_status(&input.typecheck_status)?;
    let docs_status = report_status(&input.docs_status)?;
    if [input.input_tokens, input.output_tokens, input.cost_micros]
        .into_iter()
        .flatten()
        .any(|v| !(0..=9_007_199_254_740_991).contains(&v))
    {
        return Err(DomainError::validation(
            "Usage and cost must be non-negative safe integers",
        ));
    }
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
    work.ensure_current(&lease).await?;
    let id = lease.claim_id;
    sqlx::query(
        r#"INSERT INTO "AgentResult"
        (id,"teamId","issueId","agentUserId","agentName",summary,"resultUrl",branch,"commit",tests,risks,"submittedAt","issueRevision",
         "contextHash","workKind","testStatus","typecheckStatus","docsStatus","inputTokens","outputTokens","costMicros")
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)"#,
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
    .bind(lease.issue_revision)
    .bind(lease.context_hash)
    .bind(kind)
    .bind(test_status)
    .bind(typecheck_status)
    .bind(docs_status)
    .bind(input.input_tokens)
    .bind(input.output_tokens)
    .bind(input.cost_micros)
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
    crate::memory::capture_tx(work.tx.conn(), actor, &work.issue, &id).await?;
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
    #[sqlx(flatten)]
    evidence: Evidence,
    input_tokens: Option<i64>,
    output_tokens: Option<i64>,
    cost_micros: Option<i64>,
    override_reason: Option<String>,
    context_changed: bool,
    gate_snapshot: Option<Value>,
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
    let mut conn = db.reader().acquire().await.map_err(storage)?;
    let policy = read_policy(&mut conn, actor, false).await?;
    let rows = handoffs(&mut conn, actor, issue_id.as_deref(), limit, None).await?;
    Ok(rows
        .into_iter()
        .map(|r| {
            let e=&r.evidence;
            let stale=r.status=="pending" && (r.stale || r.context_changed);
            let failures=e.failures(&policy);
            json!({
                "id": r.id,
                "issueId": r.issue_id,
                "identifier": format_issue_key(&actor.team_key, r.number),
                "title": r.title,
                "agentUserId": r.agent_user_id,
                "agentName": r.agent_name,
                "summary": r.summary,
                "resultUrl": e.result_url,
                "branch": e.branch,
                "commit": e.commit,
                "commitVerified": e.commit_verified,
                "workKind":e.work_kind,
                "testStatus":e.test_status,
                "typecheckStatus":e.typecheck_status,
                "docsStatus":e.docs_status,
                "inputTokens":r.input_tokens,
                "outputTokens":r.output_tokens,
                "costMicros":r.cost_micros,
                "ciStatus":e.ci_status,
                "ciProvider":e.ci_provider,
                "ciCheckedAt":e.ci_checked_at.map(ms_to_iso),
                "blocked":e.blocked,
                "gateFailures":failures,
                "canOverride":!stale && r.status=="pending" && reviewer(actor) && !failures.is_empty(),
                "overrideReason":r.override_reason.unwrap_or_default(),
                "gateSnapshot":r.gate_snapshot,
                "contextChanged":stale,
                "contextChangeReason":if stale { change_reason(r.stale,r.context_changed,e.blocked) } else { "" },
                "tests": e.tests,
                "risks": r.risks,
                "submittedAt": ms_to_iso(r.submitted_at),
                "status": r.status,
                "reviewNote": r.review_note.unwrap_or_default(),
                "reviewedAt": r.reviewed_at.map(ms_to_iso),
                "reviewerName": r.reviewer_name,
                "canReview": r.status == "pending" && reviewer(actor),
                "stale": stale
            })
        })
        .collect())
}

// The inbox and the final approval use the same source of evidence. Re-read
// it under the issue lock so no client-supplied CI state can satisfy a gate.
async fn handoffs(
    conn: &mut sqlx::PgConnection,
    actor: &TeamActor,
    issue_id: Option<&str>,
    limit: Option<i64>,
    result_id: Option<&str>,
) -> DomainResult<Vec<Handoff>> {
    sqlx::query_as(&format!(
        r#"
        WITH history AS (
            SELECT r.*,i.number,i.title,v.note AS "reviewNote",v."reviewedAt",u.name AS "reviewerName",
                   v."overrideReason",v."gateSnapshot",ctx.blocked,ctx.fingerprint<>r."contextHash" AS "contextChanged",
                   COALESCE(ci.provider,'') AS "ciProvider",ci."lastSyncedAt" AS "ciCheckedAt",
                   COALESCE(ci.verification,'unverified') AS "ciStatus",COALESCE(ci.commit_verified,false) AS "commitVerified",
                   (r."issueRevision"<>i.revision OR i.status<>'IN_PROGRESS' OR i."archivedAt" IS NOT NULL) AS stale,
                   CASE WHEN r.completed=1 THEN 'completed'
                        WHEN v.decision='accept' THEN 'accepted'
                        WHEN v.decision='request_changes' THEN 'changes_requested'
                        ELSE 'pending' END AS status,
                   row_number() OVER (PARTITION BY (v.decision IS NULL AND r.completed=0)
                                     ORDER BY r."submittedAt" DESC,r.id DESC) AS seq
            FROM "AgentResult" r JOIN "Issue" i ON i.id=r."issueId" AND i."teamId"=r."teamId"
            {CONTEXT_JOIN}
            {CI_JOIN}
            LEFT JOIN "AgentResultReview" v ON v."resultId"=r.id
            LEFT JOIN "User" u ON u.id=v."reviewerId"
            WHERE r."teamId"=$1 AND ($7::text IS NULL OR r.id=$7) AND ($2::text IS NULL OR r."issueId"=$2)
            AND ($3 OR i.visibility <> 'RESTRICTED' OR i."creatorId"=$4 OR i."assigneeId"=$4)
            AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=i.id AND d."purgedAt" IS NULL)
        )
        SELECT * FROM history WHERE status='pending' OR $5::bigint IS NULL OR seq<=$5
        ORDER BY "submittedAt" DESC,id DESC"#))
    .bind(&actor.team_id)
    .bind(issue_id)
    .bind(actor.role.satisfies(Role::Admin))
    .bind(&actor.principal.user_id)
    .bind(limit)
    .bind(&actor.workspace_id)
    .bind(result_id)
    .fetch_all(conn)
    .await
    .map_err(storage)
}

pub async fn review_result(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    decision: &str,
    note: &str,
) -> DomainResult<Value> {
    review_checked(db, actor, id, decision, note, "").await
}

pub async fn review_checked(
    db: &Database,
    actor: &TeamActor,
    id: &str,
    decision: &str,
    note: &str,
    override_reason: &str,
) -> DomainResult<Value> {
    require_reviewer(actor)?;
    let override_reason = text(override_reason, 1000)?;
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
    let policy = read_policy(work.tx.conn(), actor, true).await?;
    let result = handoffs(work.tx.conn(), actor, Some(&issue_id), None, Some(id))
        .await?
        .pop()
        .ok_or_else(|| DomainError::not_found("No pending submission"))?;
    if result.status != "pending" {
        return Err(DomainError::conflict(
            "This result was already reviewed",
            Some(work.issue.revision),
        ));
    }
    if accept && (!in_progress || revision != work.issue.revision || result.context_changed) {
        return Err(DomainError::conflict(
            format!(
                "{} Request changes and review a fresh result.",
                change_reason(
                    result.stale,
                    result.context_changed,
                    result.evidence.blocked
                )
            ),
            Some(work.issue.revision),
        ));
    }
    let e = &result.evidence;
    let failures = e.failures(&policy);
    let snapshot = json!({"policy":policy,"gateFailures":failures,"blocked":e.blocked,
        "commitVerified":e.commit_verified,"ciProvider":e.ci_provider,"ciStatus":e.ci_status,"ciCheckedAt":e.ci_checked_at.map(ms_to_iso)});
    if accept && !failures.is_empty() {
        if override_reason.is_empty() {
            return Err(DomainError::conflict(
                format!(
                    "{} Request changes or record an override reason.",
                    failures.join(" ")
                ),
                Some(work.issue.revision),
            ));
        }
        crate::reporting::actor_audit_tx(
            &mut work.tx,
            actor,
            "agent.acceptance.override",
            "agentResult",
            id,
            &json!({"reason":override_reason,"failed":failures}).to_string(),
        )
        .await?;
    } else if !override_reason.is_empty() {
        return Err(DomainError::validation(
            "Override reasons apply only to unmet acceptance checks",
        ));
    }
    let inserted = sqlx::query(
        r#"INSERT INTO "AgentResultReview" ("resultId","reviewerId",decision,note,"reviewedAt","overrideReason","gateSnapshot")
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT ("resultId") DO NOTHING"#,
    )
    .bind(id)
    .bind(&actor.principal.user_id)
    .bind(decision)
    .bind(&note)
    .bind(work.now)
    .bind(&override_reason)
    .bind(snapshot)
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
