-- Backfill: every team gets a workspace. One workspace per standalone team, named and
-- slugged after the team (team slugs are already unique, so workspace slugs cannot
-- collide). Idempotent: re-running finds nothing to do unless a team lost its link.

-- 1. A workspace for every team that has none. The id is derived from the team id so a
--    re-run converges on the same row instead of duplicating it.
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

-- 2. Link every standalone team to the workspace that carries its slug. This also
--    recovers a team whose workspace row exists but whose link write was interrupted.
UPDATE "Team" t
SET "workspaceId" = (SELECT w."id" FROM "Workspace" w WHERE w."slug" = t."slug")
WHERE t."workspaceId" IS NULL
  AND EXISTS (SELECT 1 FROM "Workspace" w WHERE w."slug" = t."slug");

-- 3. Mirror team membership into the workspace so admins can manage it. Roles carry
--    over as-is; team guests stay team-only (a guest is project-scoped and has no
--    reason to see the organisation's member list).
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
