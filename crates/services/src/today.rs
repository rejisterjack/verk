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
        SELECT id, number, title, status, priority, "completedAt", "updatedAt", "dueDate",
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
        SELECT jsonb_build_object(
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
    let (claims, results, decisions) = if actor.role.satisfies(Role::Member) {
        tokio::try_join!(
            crate::agents::list_claims(db, actor),
            crate::agents::list_recent_results(db, actor),
            crate::issues_extra::recent_decisions(db, actor)
        )?
    } else {
        (Vec::new(), Vec::new(), Vec::new())
    };
    Ok(json!({ "issues": issues, "claims": claims, "results": results, "decisions": decisions }))
}
