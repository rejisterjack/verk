//! Bounded dashboard reads. One authenticated team per request, never a client-supplied
//! workspace or project allowlist. Both endpoints of every dependency must be visible.
use crate::issues::{ListIssuesFilter, issue_query};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Role, TeamActor};

async fn issue_overview(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    let filter = ListIssuesFilter::default();
    let mut q = issue_query(
        r#"WITH visible AS (
        SELECT id, "teamId", "projectId", number, title, status, priority, "completedAt", "updatedAt", "dueDate",
            "assigneeId", "triageAt" FROM "Issue""#,
        actor,
        &filter,
    );
    // Count the full set, independently of the paginated issue list. Reverse BLOCKED_BY
    // so either way of recording the relationship yields exactly one blocked task.
    q.push(
        r#"), open AS (
            SELECT * FROM visible WHERE status IN ('BACKLOG','TODO','IN_PROGRESS')
        ), edges AS (
            SELECT "toIssueId" AS task, "fromIssueId" AS blocker FROM "IssueRelation" WHERE type='BLOCKS'
            UNION ALL
            SELECT "fromIssueId", "toIssueId" FROM "IssueRelation" WHERE type='BLOCKED_BY'
        ), blocked AS (
            SELECT DISTINCT ON (t.id) t.id, t.number, t.title, t.priority,
                b.number AS "blockedBy", b.title AS "blockerTitle"
            FROM edges e JOIN open t ON t.id=e.task JOIN open b ON b.id=e.blocker
            ORDER BY t.id, b.number
        ), ready AS (
            SELECT i.id, i.number, i.title, i.priority, i."dueDate",
                   i.status='IN_PROGRESS' AS "claimExpired"
            FROM open i LEFT JOIN "AgentClaim" c ON c."issueId"=i.id AND c.state='active'
            WHERE (i.status='TODO' OR (i.status='IN_PROGRESS' AND c."issueId" IS NOT NULL))
              AND (c."issueId" IS NULL OR c."leaseExpiresAt" <= (extract(epoch FROM statement_timestamp()) * 1000)::bigint)
              AND i."triageAt" IS NULL
              AND (i."assigneeId" IS NULL OR i."assigneeId"="#,
    )
    .push_bind(&actor.principal.user_id)
    .push(
        r#") AND NOT EXISTS (SELECT 1 FROM blocked b WHERE b.id=i.id)
              AND NOT EXISTS (SELECT 1 FROM "AgentResult" r WHERE r."issueId"=i.id AND r.completed=0
                    AND NOT EXISTS (SELECT 1 FROM "AgentResultReview" v WHERE v."resultId"=r.id))
            ORDER BY CASE i.priority WHEN 'URGENT' THEN 1 WHEN 'HIGH' THEN 2
                WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END, i."dueDate" NULLS LAST, i.number
            LIMIT 8
        ), done AS (
            SELECT id, number, title, COALESCE("completedAt", "updatedAt") AS "finishedAt"
            FROM visible WHERE status='DONE' ORDER BY "finishedAt" DESC, id LIMIT 8
        )
        , access AS (SELECT "#,
    )
    .push_bind(&actor.workspace_id)
    .push("::text AS workspace, ")
    .push_bind(actor.role.satisfies(Role::Member))
    .push(r#"::boolean AS member), recent AS (
            SELECT a.id, i.id AS "issueId", i.number, i.title, a.field, a."createdAt" AS at,
                   CASE WHEN a.field='status' THEN a."toValue"
                        WHEN a.field='agentReview' THEN split_part(a."toValue", ' ', 1) END AS outcome
            FROM "IssueActivity" a JOIN visible i ON i.id=a."issueId"
            WHERE a.field IN ('created','status','agentClaim','agentResult','agentReview','agentReleased')
              AND (a.field IN ('created','status') OR (SELECT member FROM access))
            ORDER BY a."createdAt" DESC, a.id DESC LIMIT 50
        ), usage AS (
            SELECT count(*) AS submissions, count(r."costMicros") AS "pricedCount",
                   count(r."inputTokens") AS "inputCount", count(r."outputTokens") AS "outputCount",
                   sum(r."inputTokens") AS "inputTokens",sum(r."outputTokens") AS "outputTokens",
                   sum(r."costMicros") AS "costMicros"
            FROM "AgentResult" r JOIN visible i ON i.id=r."issueId" AND i."teamId"=r."teamId"
            WHERE (SELECT member FROM access)
              AND r."submittedAt" >= (extract(epoch FROM statement_timestamp())*1000)::bigint - 2592000000
        ), upcoming AS (
            SELECT r.id, r.name, r."targetDate" FROM "Release" r WHERE r."teamId"="#)
    .push_bind(&actor.team_id)
    .push(r#" AND (SELECT member FROM access) AND r."archivedAt" IS NULL
              AND r."completedAt" IS NULL AND r."canceledAt" IS NULL
            ORDER BY r."targetDate" ASC NULLS LAST, r."createdAt" DESC, r.id LIMIT 6
        ), release_tasks AS (
            SELECT t."releaseId", i.id, i.status, r."workKind", v.decision,
                   NULLIF(v."overrideReason",'') IS NOT NULL AS exception,
                   ci.verification, r."contextHash"=ctx.fingerprint AND NOT ctx.blocked AS current_context,
                   'failed' IN (r."testStatus",r."typecheckStatus",r."docsStatus",ci.verification) AS failed
            FROM upcoming rel JOIN "IssueRelease" t ON t."releaseId"=rel.id
            JOIN visible authorized ON authorized.id=t."issueId"
            JOIN "Issue" i ON i.id=authorized.id CROSS JOIN access scope
            LEFT JOIN LATERAL (
                SELECT a.* FROM "AgentResult" a WHERE a."issueId"=i.id AND a."teamId"=i."teamId"
                ORDER BY a."submittedAt" DESC,a.id DESC LIMIT 1
            ) r ON true
            LEFT JOIN "AgentResultReview" v ON v."resultId"=r.id
        "#)
    // Share the same exact-commit and provider freshness rules used by the review.
    .push(include_str!("agents/context_state.sql"))
    .push(include_str!("agents/checks.sql").replace("$6", "scope.workspace"))
    .push(r#"
        ), releases AS (
            SELECT rel.id, rel.name, rel."targetDate",
                   count(t.id) AS total,
                   count(*) FILTER (WHERE t.status <> 'DONE') AS unfinished,
                   count(*) FILTER (WHERE t.failed) AS failed,
                   count(*) FILTER (WHERE t.exception) AS exceptions,
                   -- Do not report a complete review for a partial, visibility-filtered release.
                   CASE WHEN count(t.id)=(SELECT count(*) FROM "IssueRelease" ir WHERE ir."releaseId"=rel.id)
                     THEN count(*) FILTER (WHERE t.decision='accept' AND t.current_context AND
                       (t."workKind"='non_code' OR t.verification='passed')) ELSE 0 END AS verified
            FROM upcoming rel LEFT JOIN release_tasks t ON t."releaseId"=rel.id
            GROUP BY rel.id,rel.name,rel."targetDate"
            ORDER BY rel."targetDate" ASC NULLS LAST, rel.id
        )
        SELECT jsonb_build_object(
            'capturedAt', (extract(epoch FROM statement_timestamp())*1000)::bigint,
            'recent', COALESCE((SELECT jsonb_agg(a) FROM recent a), '[]'),
            'usage', (SELECT to_jsonb(u) FROM usage u),
            'releases', COALESCE((SELECT jsonb_agg(r) FROM releases r), '[]'),
            'blockedIds', COALESCE((SELECT jsonb_agg(b.id) FROM blocked b), '[]'),
            'open', (SELECT count(*) FROM open),
            'blockedCount', (SELECT count(*) FROM blocked),
            'blocked', COALESCE((SELECT jsonb_agg(b) FROM (SELECT * FROM blocked ORDER BY number LIMIT 8) b), '[]'),
            'ready', COALESCE((SELECT jsonb_agg(r) FROM ready r), '[]'),
            'done', COALESCE((SELECT jsonb_agg(d) FROM done d), '[]')
        )"#,
    );
    q.build_query_scalar::<Value>()
        .fetch_one(db.reader())
        .await
        .map_err(|_| DomainError::Internal("Unable to load the team overview".into()))
}

pub async fn overview(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    let issues = issue_overview(db, actor).await?;
    let (claims, results, decisions, memory) = if actor.role.satisfies(Role::Member) {
        tokio::try_join!(
            crate::agents::list_claims(db, actor),
            crate::agents::list_recent_results(db, actor),
            crate::issues_extra::recent_decisions(db, actor),
            crate::memory::overview(db, actor)
        )?
    } else {
        (Vec::new(), Vec::new(), Vec::new(), Value::Null)
    };
    Ok(
        json!({ "issues": issues, "claims": claims, "results": results, "decisions": decisions, "memory": memory }),
    )
}
