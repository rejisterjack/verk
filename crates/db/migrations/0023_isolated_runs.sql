-- Isolated coding job policies, repository allowlists, short-lived task credentials,
-- emergency disablement, redacted validation logs, and human-reviewed PR handoffs.

CREATE TABLE IF NOT EXISTS "IsolatedRunPolicy" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "emergencyDisabled" INTEGER NOT NULL DEFAULT 0 CHECK ("emergencyDisabled" IN (0, 1)),
  "allowlistedReposJson" TEXT NOT NULL DEFAULT '[]',
  "protectedBranchesJson" TEXT NOT NULL DEFAULT '["main","master","production","release/*"]',
  "maxDurationSeconds" INTEGER NOT NULL DEFAULT 900 CHECK ("maxDurationSeconds" BETWEEN 30 AND 7200),
  "maxBudgetCents" INTEGER NOT NULL DEFAULT 500 CHECK ("maxBudgetCents" >= 0),
  "networkEgress" TEXT NOT NULL DEFAULT 'none' CHECK ("networkEgress" IN ('none', 'loopback', 'allowlist')),
  "updatedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "IsolatedCodingRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "issueId" TEXT NOT NULL REFERENCES "Issue"("id") ON DELETE CASCADE,
  "actorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "repository" TEXT NOT NULL,
  "baseBranch" TEXT NOT NULL DEFAULT 'main',
  "workingBranch" TEXT NOT NULL,
  "taskTokenHash" TEXT,
  "taskTokenExpiresAt" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'queued' CHECK ("status" IN (
    'queued', 'running', 'validating', 'awaiting_review',
    'approved', 'rejected', 'canceled', 'failed', 'expired'
  )),
  "budgetCents" INTEGER NOT NULL DEFAULT 0 CHECK ("budgetCents" >= 0),
  "spentCents" INTEGER NOT NULL DEFAULT 0 CHECK ("spentCents" >= 0),
  "maxDurationSeconds" INTEGER NOT NULL DEFAULT 900 CHECK ("maxDurationSeconds" BETWEEN 30 AND 7200),
  "sandboxPath" TEXT NOT NULL,
  "baseSha" TEXT,
  "headSha" TEXT,
  "diffText" TEXT NOT NULL DEFAULT '',
  "validationPassed" INTEGER NOT NULL DEFAULT 0 CHECK ("validationPassed" IN (0, 1)),
  "validationLog" TEXT NOT NULL DEFAULT '',
  "reviewId" TEXT REFERENCES "CodeReview"("id") ON DELETE SET NULL,
  "decisionById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "decisionReason" TEXT,
  "decidedAt" INTEGER,
  "leaseExpiresAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS "IsolatedCodingRun_team_status_idx"
  ON "IsolatedCodingRun"("teamId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "IsolatedCodingRun_workspace_status_idx"
  ON "IsolatedCodingRun"("workspaceId", "status", "leaseExpiresAt");