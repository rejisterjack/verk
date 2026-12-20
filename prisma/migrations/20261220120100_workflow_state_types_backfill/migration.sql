-- Backfill, resumable: every statement changes nothing on a second run.

-- A team's "Duplicate" state was a second canceled-type state; it is the duplicate type now.
UPDATE "WorkflowStatus" SET "type" = 'duplicate' WHERE "key" = 'duplicate' AND "type" = 'canceled';

-- Every team with Triage on gets its one reserved Triage state, ahead of the board.
INSERT INTO "WorkflowStatus" ("id", "teamId", "key", "name", "type", "position", "color")
SELECT md5(random()::text || clock_timestamp()::text), "Team"."id", 'triage', 'Triage', 'triage', -1, '#5b5bd6'
FROM "Team"
WHERE "Team"."triageEnabled"
  AND EXISTS (SELECT 1 FROM "WorkflowStatus" state WHERE state."teamId" = "Team"."id")
  AND NOT EXISTS (
    SELECT 1 FROM "WorkflowStatus" state WHERE state."teamId" = "Team"."id" AND state."key" = 'triage'
  );

-- An issue already in the triage queue sits in the Triage state, where it reads from now on.
UPDATE "Issue"
SET "workflowStatusId" = triage."id", "revision" = "Issue"."revision" + 1
FROM "Team", "WorkflowStatus" triage
WHERE "Team"."id" = "Issue"."teamId" AND "Team"."triageEnabled"
  AND triage."teamId" = "Issue"."teamId" AND triage."key" = 'triage'
  AND "Issue"."status" = 'BACKLOG' AND "Issue"."assigneeId" IS NULL
  AND "Issue"."triageAt" IS NOT NULL AND "Issue"."archivedAt" IS NULL;
