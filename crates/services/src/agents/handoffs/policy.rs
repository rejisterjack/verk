use super::{require_reviewer, storage, text};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::PgConnection;
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Role, TeamActor, assert_role, now_ms};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptancePolicy {
    pub require_commit: bool,
    pub require_branch: bool,
    pub require_result_url: bool,
    pub require_tests: bool,
    pub require_typecheck: bool,
    #[serde(rename = "requireCI")]
    pub require_ci: bool,
    pub require_docs: bool,
    pub revision: i64,
    pub reason: String,
}

impl Default for AcceptancePolicy {
    fn default() -> Self {
        Self {
            require_commit: true,
            require_branch: true,
            require_result_url: false,
            require_tests: true,
            require_typecheck: true,
            require_ci: false,
            require_docs: false,
            revision: 0,
            reason: String::new(),
        }
    }
}

async fn lock_policy(
    conn: &mut PgConnection,
    actor: &TeamActor,
    editing: bool,
) -> DomainResult<()> {
    // Lock the team row even when its first policy has not been created yet.
    let sql = if editing {
        r#"SELECT id FROM "Team" WHERE id=$1 FOR UPDATE"#
    } else {
        r#"SELECT id FROM "Team" WHERE id=$1 FOR SHARE"#
    };
    sqlx::query(sql)
        .bind(&actor.team_id)
        .fetch_one(conn)
        .await
        .map_err(storage)?;
    Ok(())
}

pub(super) async fn read_policy(
    conn: &mut PgConnection,
    actor: &TeamActor,
    reviewing: bool,
) -> DomainResult<AcceptancePolicy> {
    actor.principal.require_scope("issues:read")?;
    assert_role(actor.role, Role::Member)?;
    if reviewing {
        lock_policy(conn, actor, false).await?
    }
    let row: Option<Value> =
        sqlx::query_scalar(r#"SELECT settings FROM "AgentAcceptancePolicy" WHERE "teamId"=$1"#)
            .bind(&actor.team_id)
            .fetch_optional(conn)
            .await
            .map_err(storage)?;
    row.map(serde_json::from_value)
        .transpose()
        .map(|p| p.unwrap_or_default())
        .map_err(|_| DomainError::Internal("Unable to load acceptance policy".into()))
}

pub async fn acceptance_policy(db: &Database, actor: &TeamActor) -> DomainResult<AcceptancePolicy> {
    let mut conn = db.reader().acquire().await.map_err(storage)?;
    read_policy(&mut conn, actor, false).await
}

pub async fn save_acceptance_policy(
    db: &Database,
    actor: &TeamActor,
    mut policy: AcceptancePolicy,
) -> DomainResult<AcceptancePolicy> {
    require_reviewer(actor)?;
    policy.reason = text(&policy.reason, 1000)?;
    if policy.reason.is_empty() {
        return Err(DomainError::validation(
            "Explain why this policy is changing",
        ));
    }
    let mut tx = db.begin_write().await?;
    lock_policy(tx.conn(), actor, true).await?;
    let old = read_policy(tx.conn(), actor, false).await?;
    if old.revision != policy.revision {
        return Err(DomainError::conflict(
            "Policy changed. Reload before saving.",
            Some(old.revision),
        ));
    }
    policy.revision += 1;
    sqlx::query(r#"INSERT INTO "AgentAcceptancePolicy"
        ("teamId",revision,settings,reason,"updatedBy","updatedAt") VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT ("teamId") DO UPDATE SET revision=$2,settings=$3,reason=$4,"updatedBy"=$5,"updatedAt"=$6"#)
        .bind(&actor.team_id).bind(policy.revision).bind(json!(policy)).bind(&policy.reason)
        .bind(&actor.principal.user_id).bind(now_ms()).execute(tx.conn()).await.map_err(storage)?;
    crate::reporting::actor_audit_tx(
        &mut tx,
        actor,
        "agent.policy.updated",
        "team",
        &actor.team_id,
        &json!({"from":old,"to":policy}).to_string(),
    )
    .await?;
    tx.commit().await?;
    Ok(policy)
}

#[derive(sqlx::FromRow)]
#[sqlx(rename_all = "camelCase")]
pub(super) struct Evidence {
    pub work_kind: String,
    pub test_status: String,
    pub typecheck_status: String,
    pub docs_status: String,
    pub branch: String,
    pub commit: String,
    pub result_url: String,
    pub ci_status: String,
    pub ci_provider: String,
    pub ci_checked_at: Option<i64>,
    pub blocked: bool,
}

impl Evidence {
    pub fn failures(&self, policy: &AcceptancePolicy) -> Vec<&'static str> {
        let mut failures = Vec::new();
        if self.blocked {
            failures.push("Resolve the blocking issues before acceptance.");
        }
        let code = self.work_kind == "code";
        if !code
            && (!self.branch.is_empty() || !self.commit.is_empty() || !self.ci_provider.is_empty())
        {
            failures.push(
                "This non-code submission includes code evidence. Verify its classification.",
            );
        }
        if code && policy.require_branch && self.branch.is_empty() {
            failures.push("Supply the working branch.");
        }
        if code
            && policy.require_commit
            && (!matches!(self.commit.len(), 40 | 64)
                || !self.commit.bytes().all(|b| b.is_ascii_hexdigit())
                || self.commit.bytes().all(|b| b == b'0'))
        {
            failures.push("Supply a full Git commit SHA.");
        }
        if code && policy.require_result_url && self.result_url.is_empty() {
            failures.push("Link the pull request or change request.");
        }
        if self.test_status == "failed"
            || (code && policy.require_tests && self.test_status != "passed")
        {
            failures.push("Report passing automated tests.");
        }
        if self.typecheck_status == "failed"
            || (code && policy.require_typecheck && self.typecheck_status != "passed")
        {
            failures.push("Report a passing type check.");
        }
        if self.docs_status == "failed" || (policy.require_docs && self.docs_status != "passed") {
            failures.push("Confirm the documentation is current.");
        }
        if self.ci_status == "failed"
            || self.ci_status == "pending"
            || (code
                && (policy.require_ci || !self.ci_provider.is_empty())
                && self.ci_status != "passed")
        {
            failures.push("Verify passing CI on the submitted branch and commit through a connected provider.");
        }
        failures
    }
}
