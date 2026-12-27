-- Workspace AI gateway policies, budget reservations, versioned skill installations,
-- and delegated isolated agent runs with attributable evidence and human decisions.

CREATE TABLE IF NOT EXISTS "WorkspaceAiPolicy" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "enabled" INTEGER NOT NULL DEFAULT 0 CHECK ("enabled" IN (0, 1)),
  "provider" TEXT NOT NULL DEFAULT 'local',
  "model" TEXT NOT NULL DEFAULT 'deterministic',
  "monthlyBudgetCents" INTEGER NOT NULL DEFAULT 0 CHECK ("monthlyBudgetCents" >= 0),
  "spentCents" INTEGER NOT NULL DEFAULT 0 CHECK ("spentCents" >= 0),
  "reservedCents" INTEGER NOT NULL DEFAULT 0 CHECK ("reservedCents" >= 0),
  "allowExternalProviders" INTEGER NOT NULL DEFAULT 0 CHECK ("allowExternalProviders" IN (0, 1)),
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "ModelGatewayRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "actorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "purpose" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "estimatedCents" INTEGER NOT NULL DEFAULT 0 CHECK ("estimatedCents" >= 0),
  "actualCents" INTEGER NOT NULL DEFAULT 0 CHECK ("actualCents" >= 0),
  "status" TEXT NOT NULL DEFAULT 'reserved' CHECK ("status" IN ('reserved', 'completed', 'failed', 'canceled')),
  "evidenceIdsJson" TEXT NOT NULL DEFAULT '[]',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "ModelGatewayRequest_workspace_idx" ON "ModelGatewayRequest"("workspaceId", "createdAt");

CREATE TABLE IF NOT EXISTS "AgentSkillInstall" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "skillName" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "manifestJson" TEXT NOT NULL DEFAULT '{}',
  "grantedScopesJson" TEXT NOT NULL DEFAULT '[]',
  "installedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "expiresAt" INTEGER,
  "revokedAt" INTEGER,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "skillName", "version")
);

CREATE TABLE IF NOT EXISTS "DelegatedAgentRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "issueId" TEXT REFERENCES "Issue"("id") ON DELETE SET NULL,
  "skillInstallId" TEXT REFERENCES "AgentSkillInstall"("id") ON DELETE SET NULL,
  "actorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "status" TEXT NOT NULL DEFAULT 'queued' CHECK ("status" IN ('queued', 'running', 'awaiting_approval', 'approved', 'rejected', 'published', 'failed', 'canceled')),
  "sandboxDir" TEXT,
  "budgetCents" INTEGER NOT NULL DEFAULT 0 CHECK ("budgetCents" >= 0),
  "spentCents" INTEGER NOT NULL DEFAULT 0 CHECK ("spentCents" >= 0),
  "validationPassed" INTEGER NOT NULL DEFAULT 0 CHECK ("validationPassed" IN (0, 1)),
  "validationLog" TEXT NOT NULL DEFAULT '',
  "evidenceJson" TEXT NOT NULL DEFAULT '[]',
  "decisionById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "decisionReason" TEXT,
  "decidedAt" INTEGER,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "DelegatedAgentRun_team_status_idx" ON "DelegatedAgentRun"("teamId", "status", "createdAt");