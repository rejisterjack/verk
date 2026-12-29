//! Bounded dashboard reads. One authenticated team per request, never a client-supplied
//! workspace or project allowlist. Both endpoints of every dependency must be visible.
use crate::issues::{ListIssuesFilter, issue_query};
use serde_json::{Value, json};
use verk_db::Database;
use verk_domain::{DomainError, DomainResult, Role, TeamActor};

async fn issue_overview(db: &Database, actor: &TeamActor) -> DomainResult<Value> {
    actor.principal.require_scope("issues:read")?;
    let filter = ListIssuesFilter::default();
    // Inline the authorization predicate so the count and top-N branches can
    // use their own indexes instead of rescanning a full team-sized spool.
    let mut q = issue_query(
        r#"WITH visible AS NOT MATERIALIZED (
        SELECT id, "teamId", "projectId", number, title, status, priority, "completedAt", "updatedAt", "dueDate",
            "assigneeId", "triageAt" FROM "Issue""#,
        actor,
        &filter,
    );
    // Count the full set, independently of the paginated issue list. Reverse BLOCKED_BY
    // so either way of recording the relationship yields exactly one blocked task.
    q.push(
        r#"), open AS NOT MATERIALIZED (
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
            WHERE i.status IN ('TODO','IN_PROGRESS')
              AND (i.status='TODO' OR c."issueId" IS NOT NULL)
              AND (c."issueId" IS NULL OR c."leaseExpiresAt" <= (extract(epoch FROM statement_timestamp()) * 1000)::bigint)
              AND i."triageAt" IS NULL
              AND (i."assigneeId" IS NULL OR i."assigneeId"="#,
    )
    .push_bind(&actor.principal.user_id)
    .push(
        r#") AND NOT EXISTS (
                -- The launch guard checks all dependencies. Never recommend a blocked
                -- task, even when its blocker cannot appear in the visible issue list.
                SELECT 1 FROM edges e JOIN "Issue" b ON b.id=e.blocker AND b."teamId"=i."teamId"
                WHERE e.task=i.id AND b.status NOT IN ('DONE','CANCELLED') AND b."archivedAt" IS NULL
                  AND NOT EXISTS (SELECT 1 FROM "IssueDeletion" d WHERE d."issueId"=b.id AND d."purgedAt" IS NULL)
              )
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
        ), period AS (
            SELECT (extract(epoch FROM statement_timestamp())*1000)::bigint AS cutoff
        ), submissions AS (
            SELECT r."agentName", r."costMicros", r."inputTokens", r."outputTokens", r.completed,
                   v.decision, v."overrideReason", v."reviewedAt"-r."submittedAt" AS latency
            FROM "AgentResult" r JOIN visible i ON i.id=r."issueId" AND i."teamId"=r."teamId"
            LEFT JOIN "AgentResultReview" v ON v."resultId"=r.id
            WHERE (SELECT member FROM access)
              AND r."submittedAt" BETWEEN (SELECT cutoff FROM period) - 2592000000 AND (SELECT cutoff FROM period)
        ), usage AS (
            SELECT count(*) AS submissions, count("costMicros") AS "pricedCount",
                   count("inputTokens") AS "inputCount", count("outputTokens") AS "outputCount",
                   sum("inputTokens") AS "inputTokens",sum("outputTokens") AS "outputTokens",
                   sum("costMicros") AS "costMicros"
            FROM submissions
        ), unfinished_runs AS (
            SELECT h."agentName",h.state
            FROM "AgentClaimHistory" h JOIN visible i ON i.id=h."issueId" AND i."teamId"=h."teamId"
            WHERE (SELECT member FROM access)
              AND h."endedAt" BETWEEN (SELECT cutoff FROM period) - 2592000000 AND (SELECT cutoff FROM period)
            UNION ALL
            SELECT c."agentName",CASE WHEN c.state='released' THEN 'released' ELSE 'expired' END
            FROM "AgentClaim" c JOIN visible i ON i.id=c."issueId" AND i."teamId"=c."teamId"
            WHERE (SELECT member FROM access) AND c.result IS NULL AND c.state IN ('active','released')
              AND (CASE WHEN c.state='released' THEN c."updatedAt" ELSE c."leaseExpiresAt" END)
                BETWEEN (SELECT cutoff FROM period) - 2592000000 AND (SELECT cutoff FROM period)
        ), stats AS (
            SELECT "agentName",count(*) AS submissions,
                   count(*) FILTER (WHERE decision='accept') AS accepted,
                   count(*) FILTER (WHERE decision='request_changes') AS "changesRequested",
                   count(*) FILTER (WHERE completed=0 AND decision IS NULL) AS pending,
                   count(*) FILTER (WHERE "overrideReason"<>'') AS exceptions,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY greatest(0,latency))
                     FILTER (WHERE decision='accept') AS "medianApprovalMs",
                   count("costMicros") AS "pricedCount",sum("costMicros") AS "costMicros"
            FROM submissions GROUP BY "agentName"
        ), agents AS (
            SELECT "agentName",coalesce(submissions,0) AS submissions, coalesce(accepted,0) AS accepted,
                   coalesce("changesRequested",0) AS "changesRequested",coalesce(pending,0) AS pending,
                   coalesce(exceptions,0) AS exceptions,"medianApprovalMs",
                   coalesce("pricedCount",0) AS "pricedCount","costMicros",
                   coalesce(expired,0) AS expired,coalesce(released,0) AS released
            FROM stats FULL JOIN (
                SELECT "agentName",count(*) FILTER (WHERE state='expired') AS expired,
                       count(*) FILTER (WHERE state='released') AS released
                FROM unfinished_runs GROUP BY "agentName"
            ) u USING ("agentName")
        ), upcoming AS (
            SELECT r.id, r.name, r."targetDate" FROM "Release" r WHERE r."teamId"="#)
    .push_bind(&actor.team_id)
    .push(r#" AND (SELECT member FROM access) AND r."archivedAt" IS NULL
              AND r."completedAt" IS NULL AND r."canceledAt" IS NULL
            ORDER BY r."targetDate" ASC NULLS LAST, r."createdAt" DESC, r.id LIMIT 6
        ), release_tasks AS (
            SELECT t."releaseId", i.id, i.number, i.title, i.status, r."workKind", v.decision,
                   r.id AS submission, ctx.blocked,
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
        ), assessment AS (
            SELECT *,CASE
                WHEN failed THEN 'Fix failing checks'
                WHEN blocked THEN 'Resolve dependencies'
                WHEN decision='request_changes' THEN 'Address review feedback'
                WHEN submission IS NOT NULL AND NOT current_context THEN 'Refresh stale evidence'
                WHEN submission IS NOT NULL AND decision IS NULL THEN 'Review submission'
                WHEN status<>'DONE' THEN 'Finish issue'
                WHEN submission IS NULL THEN 'Missing reviewed result'
                WHEN exception THEN 'Review exception'
                WHEN "workKind"='code' AND verification='pending' THEN 'Wait for CI'
                WHEN "workKind"='code' AND verification IS DISTINCT FROM 'passed' THEN 'Verify CI on the submitted commit'
            END AS reason FROM release_tasks
        ), holds AS (
            SELECT "releaseId",number,title,reason,row_number() OVER (
                PARTITION BY "releaseId" ORDER BY failed DESC NULLS LAST,blocked DESC,number
            ) AS position FROM assessment WHERE reason IS NOT NULL
        ), releases AS (
            SELECT rel.id, rel.name, rel."targetDate",
                   count(t.id) AS total,
                   count(*) FILTER (WHERE t.reason IS NOT NULL) AS "holdCount",
                   COALESCE((SELECT jsonb_agg(jsonb_build_object('number',h.number,'title',h.title,'reason',h.reason)
                      ORDER BY h.position) FROM holds h WHERE h."releaseId"=rel.id AND h.position<=5), '[]') AS holds,
                   count(t.id)<>(SELECT count(*) FROM "IssueRelease" ir WHERE ir."releaseId"=rel.id) AS partial,
                   count(*) FILTER (WHERE t.status <> 'DONE') AS unfinished,
                   count(*) FILTER (WHERE t.failed) AS failed,
                   count(*) FILTER (WHERE t.exception) AS exceptions,
                   -- Do not report a complete review for a partial, visibility-filtered release.
                   CASE WHEN count(t.id)=(SELECT count(*) FROM "IssueRelease" ir WHERE ir."releaseId"=rel.id)
                     THEN count(*) FILTER (WHERE t.reason IS NULL AND t.decision='accept') ELSE 0 END AS verified
            FROM upcoming rel LEFT JOIN assessment t ON t."releaseId"=rel.id
            GROUP BY rel.id,rel.name,rel."targetDate"
            ORDER BY rel."targetDate" ASC NULLS LAST, rel.id
        )
        SELECT jsonb_build_object(
            'capturedAt', (extract(epoch FROM statement_timestamp())*1000)::bigint,
            'recent', COALESCE((SELECT jsonb_agg(a) FROM recent a), '[]'),
            'usage', (SELECT to_jsonb(u) FROM usage u) || jsonb_build_object(
                'agentCount', (SELECT count(*) FROM agents),
                'agents', COALESCE((SELECT jsonb_agg(a) FROM (
                    SELECT * FROM agents ORDER BY submissions+expired+released DESC,"agentName" LIMIT 20
                ) a), '[]')
            ),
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
