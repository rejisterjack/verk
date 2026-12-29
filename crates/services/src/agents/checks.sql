-- Only provider-owned, confirmed, visible records tied to this issue, team,
-- workspace, enabled repository and exact head can supply verification.
LEFT JOIN LATERAL (
  SELECT checks.provider, checks."lastSyncedAt",
    (checks."headSha"=lower(r."commit") AND checks."headRef"=r.branch AND
     checks."lastSyncedAt" BETWEEN (extract(epoch FROM statement_timestamp())*1000)::bigint-3600000
                              AND (extract(epoch FROM statement_timestamp())*1000)::bigint+60000
    ) AS commit_verified,
    CASE
    WHEN checks."lastSyncedAt" NOT BETWEEN (extract(epoch FROM statement_timestamp())*1000)::bigint-3600000
                                        AND (extract(epoch FROM statement_timestamp())*1000)::bigint+60000 THEN 'unverified'
    WHEN checks."headSha" <> lower(r."commit") OR checks."headRef" <> r.branch THEN 'unverified'
    WHEN checks."checkHeadSha" IS DISTINCT FROM checks."headSha" THEN 'unverified'
    WHEN checks."checkSummaryState"='failing' OR checks."checkFailingCount">0 THEN 'failed'
    WHEN checks."checkSummaryState"='pending' OR checks."checkPendingCount">0 THEN 'pending'
    WHEN checks."checkSummaryState"='passing' AND checks."checkTotalCount">0
      AND checks."checkPassingCount"=checks."checkTotalCount" THEN 'passed'
    ELSE 'unverified' END AS verification
  FROM (
    SELECT 'github'::text AS provider, p."lastSyncedAt",p."headRef",p."headSha",p."checkHeadSha",
           p."checkSummaryState",p."checkFailingCount",p."checkPendingCount",p."checkPassingCount",p."checkTotalCount"
    FROM "GitHubIssueReference" x
    JOIN "GitHubPullRequest" p ON p.id=x."pullRequestId" AND p."teamId"=x."teamId" AND p."workspaceId"=x."workspaceId"
    JOIN "GitHubRepository" repo ON repo.id=x."repositoryId" AND repo.id=p."repositoryId"
        AND repo."teamId"=p."teamId" AND repo."workspaceId"=p."workspaceId"
    JOIN "GitHubConnection" c ON c.id=repo."connectionId" AND c."workspaceId"=repo."workspaceId" AND c.state='connected'
    JOIN "GitHubInstallation" inst ON inst.id=repo."installationId" AND inst."connectionId"=c.id
        AND inst."suspendedAt" IS NULL AND inst."approvalPending"=0
    WHERE x."issueId"=i.id AND x."teamId"=i."teamId" AND x."workspaceId"=$6 AND x.status='confirmed'
      AND repo.enabled=1 AND repo."pausedReason" IS NULL AND repo."ownerTransferPending"=0
      AND (repo."projectId" IS NULL OR repo."projectId"=i."projectId")
      AND p."hiddenByRevocation"=0 AND p."isFork"=0 AND p.state<>'closed'
      AND ((r."resultUrl"<>'' AND r."resultUrl"=p."htmlUrl")
        OR (r."resultUrl"='' AND lower(r."commit")=p."headSha" AND r.branch=p."headRef"))
    UNION ALL
    SELECT p.provider,p."lastSyncedAt",p."headRef",p."headSha",p."checkHeadSha",
           p."checkSummaryState",p."checkFailingCount",p."checkPendingCount",p."checkPassingCount",p."checkTotalCount"
    FROM "ScmIssueReference" x
    JOIN "ScmChangeRequest" p ON p.id=x."changeRequestId" AND p."teamId"=x."teamId"
        AND p."workspaceId"=x."workspaceId" AND x.provider=p.provider
    JOIN "ScmRepository" repo ON repo.id=x."repositoryId" AND repo.id=p."repositoryId"
        AND repo."teamId"=p."teamId" AND repo."workspaceId"=p."workspaceId" AND repo.provider=p.provider
    JOIN "ScmConnection" c ON c.id=repo."connectionId" AND c."workspaceId"=repo."workspaceId"
        AND c.state='connected' AND c.provider=repo.provider
    WHERE x."issueId"=i.id AND x."teamId"=i."teamId" AND x."workspaceId"=$6 AND x.status='confirmed'
      AND repo.enabled=1 AND repo."pausedReason" IS NULL
      AND (repo."projectId" IS NULL OR repo."projectId"=i."projectId")
      AND p."hiddenByRevocation"=0 AND p."isFork"=0 AND p.state<>'closed'
      AND ((r."resultUrl"<>'' AND r."resultUrl"=p."htmlUrl")
        OR (r."resultUrl"='' AND lower(r."commit")=p."headSha" AND r.branch=p."headRef"))
  ) checks WHERE r."commit"~'^[0-9a-fA-F]{40}([0-9a-fA-F]{24})?$' AND r.branch<>''
  ORDER BY checks."lastSyncedAt" DESC,checks.provider LIMIT 1
) ci ON true
