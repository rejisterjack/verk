-- Current leases are replaceable. Their evidence and decisions are not.
ALTER TABLE "AgentClaim"
    ADD COLUMN "claimId" text NOT NULL DEFAULT gen_random_uuid()::text,
    ADD COLUMN "tokenHash" text,
    ADD COLUMN "agentName" text NOT NULL DEFAULT 'Agent';
CREATE UNIQUE INDEX "AgentClaim_claimId_key" ON "AgentClaim" ("claimId");
CREATE TABLE "AgentResult" (
    "id" text PRIMARY KEY,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON DELETE CASCADE,
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON DELETE CASCADE,
    "agentUserId" text NOT NULL REFERENCES "User" ("id") ON DELETE CASCADE,
    "agentName" text NOT NULL,
    "summary" text NOT NULL,
    "resultUrl" text NOT NULL DEFAULT '',
    "branch" text NOT NULL DEFAULT '',
    "commit" text NOT NULL DEFAULT '',
    "tests" text NOT NULL DEFAULT '',
    "risks" text NOT NULL DEFAULT '',
    "submittedAt" bigint NOT NULL,
    "issueRevision" bigint NOT NULL,
    "completed" bigint NOT NULL DEFAULT 0 CHECK ("completed" IN (0, 1))
);
CREATE INDEX "AgentResult_team_time" ON "AgentResult" ("teamId", "submittedAt" DESC);
CREATE INDEX "AgentResult_issue_time" ON "AgentResult" ("issueId", "submittedAt" DESC);

CREATE TABLE "AgentResultReview" (
    "resultId" text PRIMARY KEY REFERENCES "AgentResult" ("id") ON DELETE CASCADE,
    "reviewerId" text REFERENCES "User" ("id") ON DELETE SET NULL,
    "decision" text NOT NULL CHECK ("decision" IN ('accept', 'request_changes')),
    "note" text NOT NULL,
    "reviewedAt" bigint NOT NULL
);

-- Preserve the latest recorded pre-migration handoff, including pending work.
-- Its submitted revision is unknown, so never accept it against the current issue.
INSERT INTO "AgentResult" ("id","teamId","issueId","agentUserId","agentName",
                          "summary","resultUrl","submittedAt","issueRevision","completed")
SELECT c."claimId", c."teamId", c."issueId", c."agentUserId", c."agentName",
       c.note, c."resultUrl", c."updatedAt", -1,
       CASE WHEN c.state = 'completed' THEN 1 ELSE 0 END
FROM "AgentClaim" c
WHERE c."result" IS NOT NULL;

ALTER TABLE "Comment"
    ADD COLUMN "isDecision" bigint NOT NULL DEFAULT 0 CHECK ("isDecision" IN (0, 1));

CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "AgentResult"
    FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "AgentResultReview"
    FOR EACH ROW EXECUTE FUNCTION invalidate();
