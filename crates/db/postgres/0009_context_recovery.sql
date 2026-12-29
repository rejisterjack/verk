-- Product constraints can be marked mandatory when an administrator accepts them.
ALTER TABLE "ProductDecision" ADD COLUMN critical bigint NOT NULL DEFAULT 0 CHECK (critical IN (0, 1));

-- AgentClaim holds just the current lease for an issue. Preserve the previous
-- unfinished run when a later claim replaces it. Never retain the lease token.
CREATE TABLE "AgentClaimHistory" (
    "claimId" text PRIMARY KEY,
    "teamId" text NOT NULL REFERENCES "Team"(id) ON DELETE CASCADE,
    "issueId" text NOT NULL REFERENCES "Issue"(id) ON DELETE CASCADE,
    "agentName" text NOT NULL,
    "claimedAt" bigint NOT NULL,
    "endedAt" bigint NOT NULL,
    state text NOT NULL CHECK (state IN ('expired', 'released')),
    note text NOT NULL
);
CREATE INDEX "AgentClaimHistory_team_time" ON "AgentClaimHistory"("teamId","endedAt" DESC);
CREATE INDEX "AgentClaimHistory_issue_time" ON "AgentClaimHistory"("issueId","endedAt" DESC);
CREATE FUNCTION preserve_unfinished_claim() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO "AgentClaimHistory" ("claimId","teamId","issueId","agentName","claimedAt","endedAt",state,note)
    VALUES (OLD."claimId",OLD."teamId",OLD."issueId",OLD."agentName",OLD."claimedAt",
        CASE WHEN OLD.state='released' THEN OLD."updatedAt" ELSE OLD."leaseExpiresAt" END,
        CASE WHEN OLD.state='released' THEN 'released' ELSE 'expired' END,OLD.note);
    RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_unfinished_claim AFTER UPDATE OF "claimId" ON "AgentClaim"
    FOR EACH ROW WHEN (NEW."claimId" IS DISTINCT FROM OLD."claimId"
      AND OLD.state IN ('active','released') AND OLD.result IS NULL)
    EXECUTE FUNCTION preserve_unfinished_claim();

-- Today reads only state transitions and agent milestones. Avoid scanning
-- unrelated activity (title edits, descriptions, etc.) on each dashboard load.
CREATE INDEX "IssueActivity_today_recent" ON "IssueActivity" ("createdAt" DESC, id DESC)
    WHERE field IN ('created','status','agentClaim','agentResult','agentReview','agentReleased');
CREATE INDEX "Issue_today_ready" ON "Issue" ("teamId",
    (CASE priority WHEN 'URGENT' THEN 1 WHEN 'HIGH' THEN 2 WHEN 'MEDIUM' THEN 3 WHEN 'LOW' THEN 4 ELSE 5 END),
    "dueDate" NULLS LAST, number)
    WHERE "archivedAt" IS NULL AND "triageAt" IS NULL AND status IN ('TODO','IN_PROGRESS');
CREATE INDEX "Issue_today_done" ON "Issue" ("teamId", (COALESCE("completedAt","updatedAt")) DESC, id)
    WHERE "archivedAt" IS NULL AND status='DONE';
