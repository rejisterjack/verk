-- Scoped Ask requests & requester conversations, provider extension installations & connector deliveries,
-- code review inbox/threads/findings, and Slack member/channel identity mappings.

CREATE TABLE IF NOT EXISTS "AskRequest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "askFormId" TEXT REFERENCES "AskForm"("id") ON DELETE SET NULL,
  "requesterEmail" TEXT,
  "requesterName" TEXT,
  "statusTokenHash" TEXT NOT NULL UNIQUE,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "approvalStatus" TEXT NOT NULL DEFAULT 'pending' CHECK ("approvalStatus" IN ('pending', 'approved', 'rejected', 'auto_approved')),
  "approvedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "issueId" TEXT REFERENCES "Issue"("id") ON DELETE SET NULL,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "AskRequest_team_status_idx" ON "AskRequest"("teamId", "approvalStatus", "createdAt");

CREATE TABLE IF NOT EXISTS "AskRequestMessage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "requestId" TEXT NOT NULL REFERENCES "AskRequest"("id") ON DELETE CASCADE,
  "authorType" TEXT NOT NULL CHECK ("authorType" IN ('requester', 'member')),
  "authorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "authorEmail" TEXT,
  "body" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "AskRequestMessage_request_idx" ON "AskRequestMessage"("requestId", "createdAt");

CREATE TABLE IF NOT EXISTS "ExtensionInstallation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "provider" TEXT NOT NULL,
  "manifestVersion" TEXT NOT NULL DEFAULT '1.0',
  "manifestJson" TEXT NOT NULL DEFAULT '{}',
  "grantedScopesJson" TEXT NOT NULL DEFAULT '[]',
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'degraded', 'revoked')),
  "lastHealthCheckAt" INTEGER,
  "lastHealthError" TEXT,
  "installedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "revokedAt" INTEGER,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "provider")
);

CREATE TABLE IF NOT EXISTS "ConnectorDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "installationId" TEXT NOT NULL REFERENCES "ExtensionInstallation"("id") ON DELETE CASCADE,
  "provider" TEXT NOT NULL,
  "externalDeliveryId" TEXT NOT NULL,
  "direction" TEXT NOT NULL CHECK ("direction" IN ('inbound', 'outbound')),
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'processed', 'failed', 'replayed')),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "errorSummary" TEXT,
  "payloadJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "provider", "externalDeliveryId")
);
CREATE INDEX IF NOT EXISTS "ConnectorDelivery_install_status_idx" ON "ConnectorDelivery"("installationId", "status", "createdAt");

CREATE TABLE IF NOT EXISTS "CodeReview" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "provider" TEXT NOT NULL CHECK ("provider" IN ('github', 'gitlab', 'local')),
  "repository" TEXT NOT NULL,
  "externalNumber" INTEGER NOT NULL,
  "headSha" TEXT NOT NULL,
  "baseSha" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'approved', 'changes_requested', 'merged', 'closed')),
  "checksStatus" TEXT NOT NULL DEFAULT 'pending' CHECK ("checksStatus" IN ('pending', 'passing', 'failing')),
  "issueId" TEXT REFERENCES "Issue"("id") ON DELETE SET NULL,
  "diffSummaryJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "provider", "repository", "externalNumber")
);
CREATE INDEX IF NOT EXISTS "CodeReview_team_status_idx" ON "CodeReview"("teamId", "status", "updatedAt");

CREATE TABLE IF NOT EXISTS "CodeReviewThread" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "reviewId" TEXT NOT NULL REFERENCES "CodeReview"("id") ON DELETE CASCADE,
  "filePath" TEXT NOT NULL,
  "lineNumber" INTEGER NOT NULL CHECK ("lineNumber" >= 1),
  "headSha" TEXT NOT NULL,
  "authorId" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "body" TEXT NOT NULL,
  "resolvedAt" INTEGER,
  "resolvedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "CodeReviewFinding" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "reviewId" TEXT NOT NULL REFERENCES "CodeReview"("id") ON DELETE CASCADE,
  "criterion" TEXT NOT NULL,
  "severity" TEXT NOT NULL CHECK ("severity" IN ('info', 'warning', 'error')),
  "filePath" TEXT NOT NULL,
  "lineNumber" INTEGER NOT NULL CHECK ("lineNumber" >= 1),
  "headSha" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'dismissed', 'resolved', 'stale')),
  "dismissReason" TEXT,
  "decidedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "CodeReviewFinding_review_sha_idx" ON "CodeReviewFinding"("reviewId", "headSha", "status");

CREATE TABLE IF NOT EXISTS "SlackIdentityMapping" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "slackTeamId" TEXT NOT NULL,
  "slackUserId" TEXT NOT NULL,
  "slackChannelId" TEXT,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "slackTeamId", "slackUserId")
);