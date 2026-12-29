-- Legacy leases and pending submissions lack a verified starting context.
-- Leave their version markers unknown so they require a fresh handoff.
ALTER TABLE "AgentClaim"
    ADD COLUMN "issueRevision" bigint NOT NULL DEFAULT -1,
    ADD COLUMN "contextHash" text NOT NULL DEFAULT '',
    ADD COLUMN "overrideReason" text NOT NULL DEFAULT '';

ALTER TABLE "AgentResult"
    ADD COLUMN "contextHash" text NOT NULL DEFAULT '',
    ADD COLUMN "workKind" text NOT NULL DEFAULT 'code' CHECK ("workKind" IN ('code','non_code')),
    ADD COLUMN "testStatus" text NOT NULL DEFAULT 'unverified' CHECK ("testStatus" IN ('passed','failed','skipped','unverified')),
    ADD COLUMN "typecheckStatus" text NOT NULL DEFAULT 'unverified' CHECK ("typecheckStatus" IN ('passed','failed','skipped','unverified')),
    ADD COLUMN "docsStatus" text NOT NULL DEFAULT 'unverified' CHECK ("docsStatus" IN ('passed','failed','skipped','unverified')),
    ADD COLUMN "inputTokens" bigint CHECK ("inputTokens" >= 0),
    ADD COLUMN "outputTokens" bigint CHECK ("outputTokens" >= 0),
    ADD COLUMN "costMicros" bigint CHECK ("costMicros" >= 0);

ALTER TABLE "AgentResultReview"
    ADD COLUMN "overrideReason" text NOT NULL DEFAULT '',
    ADD COLUMN "gateSnapshot" jsonb NOT NULL DEFAULT '{}';

CREATE TABLE "AgentAcceptancePolicy" (
    "teamId" text PRIMARY KEY REFERENCES "Team" ("id") ON DELETE CASCADE,
    "revision" bigint NOT NULL CHECK ("revision" > 0),
    "settings" jsonb NOT NULL,
    "reason" text NOT NULL CHECK (length(trim("reason")) > 0),
    "updatedAt" bigint NOT NULL,
    "updatedBy" text REFERENCES "User" ("id") ON DELETE SET NULL
);
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "AgentAcceptancePolicy"
    FOR EACH ROW EXECUTE FUNCTION invalidate();
