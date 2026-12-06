-- Knowledge security tightening (stage-1 follow-up):
--  1. Migrated default spaces must not broaden access — team documents were team-scoped
--     before the migration, so those spaces become RESTRICTED with an EDIT grant for
--     their home team instead of WORKSPACE+EDIT for the whole workspace.
--  2. DocumentLink now enforces exactly one target (was: at least one).
--  3. Service accounts gain an allowed-space boundary for knowledge scopes.

-- 1. Restrict migrated team spaces and grant their home team EDIT.
UPDATE "KnowledgeSpace"
SET "visibility" = 'RESTRICTED', "defaultCapability" = 'VIEW'
WHERE "teamId" IS NOT NULL;

INSERT INTO "KnowledgeSpaceGrant" ("id", "spaceId", "subjectType", "subjectId", "capability", "grantedById", "createdAt", "workspaceId")
SELECT gen_random_uuid()::text,
       ks."id",
       'TEAM',
       ks."teamId",
       'EDIT',
       COALESCE(
         (SELECT wm."userId" FROM "WorkspaceMember" wm
          WHERE wm."workspaceId" = ks."workspaceId" AND wm."role" IN ('OWNER', 'ADMIN')
          ORDER BY wm."createdAt" ASC LIMIT 1),
         'migration'
       ),
       now(),
       ks."workspaceId"
FROM "KnowledgeSpace" ks
WHERE ks."teamId" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "KnowledgeSpaceGrant" g
    WHERE g."spaceId" = ks."id" AND g."subjectType" = 'TEAM' AND g."subjectId" = ks."teamId"
  );

-- 2. Exactly one target per link row.
ALTER TABLE "DocumentLink" DROP CONSTRAINT IF EXISTS "DocumentLink_target_check";
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_target_check"
    CHECK (
      ("projectId" IS NOT NULL)::int
      + ("initiativeId" IS NOT NULL)::int
      + ("issueId" IS NOT NULL)::int
      + ("milestoneId" IS NOT NULL)::int = 1
    );

-- 3. Allowed-space boundary for service accounts.
ALTER TABLE "ServiceAccount" ADD COLUMN     "allowedSpaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
