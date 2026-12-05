-- Enforce: a team always belongs to a workspace. Before the column is made mandatory,
-- re-run the idempotent backfill so a team created by an older deployment between the
-- backfill and this step is linked instead of failing the migration (partial-backfill
-- recovery). See 20261207000100_workspace_backfill for the reasoning behind each step.

INSERT INTO "Workspace" ("id", "name", "slug", "createdAt", "updatedAt")
SELECT
  'ws_' || t."id",
  t."name",
  t."slug",
  NOW(),
  NOW()
FROM "Team" t
WHERE t."workspaceId" IS NULL
  AND NOT EXISTS (SELECT 1 FROM "Workspace" w WHERE w."slug" = t."slug");

UPDATE "Team" t
SET "workspaceId" = (SELECT w."id" FROM "Workspace" w WHERE w."slug" = t."slug")
WHERE t."workspaceId" IS NULL
  AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w."slug" = t."slug");

INSERT INTO "WorkspaceMember" ("id", "workspaceId", "userId", "role", "createdAt")
SELECT
  'wm_' || m."id",
  t."workspaceId",
  m."userId",
  m."role",
  NOW()
FROM "Membership" m
JOIN "Team" t ON t."id" = m."teamId"
WHERE t."workspaceId" IS NOT NULL
  AND m."role" IN ('OWNER', 'ADMIN', 'MEMBER')
  AND NOT EXISTS (
    SELECT 1 FROM "WorkspaceMember" wm
    WHERE wm."workspaceId" = t."workspaceId" AND wm."userId" = m."userId"
  );

-- DropForeignKey
ALTER TABLE "Team" DROP CONSTRAINT "Team_workspaceId_fkey";

-- AlterTable
ALTER TABLE "Team" ALTER COLUMN "workspaceId" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
