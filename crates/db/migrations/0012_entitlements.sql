-- Optional organization entitlements and deduplicated usage accounting.
-- Enforcement defaults to disabled (0) so local solo/desktop workspaces remain unrestricted.

CREATE TABLE IF NOT EXISTS "WorkspaceEntitlement" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "enforcementEnabled" INTEGER NOT NULL DEFAULT 0 CHECK ("enforcementEnabled" IN (0, 1)),
  "planCode" TEXT NOT NULL DEFAULT 'local',
  "maxMembers" INTEGER CHECK ("maxMembers" IS NULL OR "maxMembers" >= 1),
  "maxTeams" INTEGER CHECK ("maxTeams" IS NULL OR "maxTeams" >= 1),
  "maxIssues" INTEGER CHECK ("maxIssues" IS NULL OR "maxIssues" >= 1),
  "maxAiCentsMonthly" INTEGER CHECK ("maxAiCentsMonthly" IS NULL OR "maxAiCentsMonthly" >= 0),
  "maxStorageBytes" INTEGER CHECK ("maxStorageBytes" IS NULL OR "maxStorageBytes" >= 0),
  "updatedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "WorkspaceUsageEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "metric" TEXT NOT NULL,
  "delta" INTEGER NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "periodKey" TEXT NOT NULL,
  "actorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "metric", "dedupeKey")
);
CREATE INDEX IF NOT EXISTS "WorkspaceUsageEvent_workspace_period_idx" ON "WorkspaceUsageEvent"("workspaceId", "periodKey", "metric");