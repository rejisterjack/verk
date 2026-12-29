-- Correlated with one already-authorized issue i. Never expose private source
-- rows in the guard. Hash canonical, sorted source versions inside PostgreSQL.
-- Only authoritative inputs interrupt a run. Unpinned discussion, ordinary
-- project documents and unrelated product memory still appear in the brief.
CROSS JOIN LATERAL (
  WITH blockers AS (
    SELECT DISTINCT peer.id FROM "IssueRelation" rel JOIN "Issue" peer ON
      (rel.type='BLOCKS' AND rel."toIssueId"=i.id AND peer.id=rel."fromIssueId")
      OR (rel.type='BLOCKED_BY' AND rel."fromIssueId"=i.id AND peer.id=rel."toIssueId")
    WHERE peer."teamId"=i."teamId" AND peer.status NOT IN ('DONE','CANCELLED')
      AND peer."archivedAt" IS NULL AND NOT EXISTS
        (SELECT 1 FROM "IssueDeletion" del WHERE del."issueId"=peer.id AND del."purgedAt" IS NULL)
  )
  SELECT EXISTS (SELECT 1 FROM blockers) AS blocked,
    encode(sha256(convert_to(jsonb_build_array(
      i.id,i."teamId",i."projectId",i.title,i.description,
      (SELECT jsonb_agg(id ORDER BY id) FROM blockers),
      (SELECT jsonb_agg(jsonb_build_array(c.id,c."updatedAt",c."isDecision") ORDER BY c.id)
        FROM "Comment" c WHERE c."issueId"=i.id AND c."isDecision"=1),
      (SELECT jsonb_agg(jsonb_build_array(d.id,d."currentRevisionId",d."updatedAt") ORDER BY d.id)
        FROM "Document" d WHERE d."teamId"=i."teamId" AND d."archivedAt" IS NULL
          AND d.lifecycle NOT IN ('ARCHIVED','DEPRECATED')
          AND EXISTS (SELECT 1 FROM "DocumentLink" l WHERE l."documentId"=d.id
            AND (l."issueId"=i.id OR (l."canonicalPin"=1 AND l."projectId"=i."projectId")))),
      (SELECT jsonb_agg(jsonb_build_array(d.id,d.revision,d."expiresAt",
                d."expiresAt"<=(extract(epoch FROM statement_timestamp())*1000)::bigint) ORDER BY d.id)
        FROM "ProductDecision" d JOIN "Issue" source ON source.id=d."issueId" AND source."teamId"=d."teamId"
        WHERE d."teamId"=i."teamId" AND d.status='accepted'
          AND (d."issueId"=i.id OR (d.critical=1 AND (d."projectId" IS NULL OR d."projectId"=i."projectId")))
          AND d."projectId" IS NOT DISTINCT FROM source."projectId" AND source."archivedAt" IS NULL)
    )::text,'UTF8')), 'hex') AS fingerprint
) ctx
