-- Verk Desktop SQLite initial schema
-- Generated from prisma/schema.prisma by scripts/generate-sqlite-schema.mts
-- All timestamps are UTC integer milliseconds; enums enforce CHECK constraints;
-- lists and JSON columns are stored as JSON TEXT.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS "User" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT,
  "email" TEXT NOT NULL UNIQUE,
  "emailVerified" INTEGER,
  "image" TEXT,
  "passwordHash" TEXT,
  "passwordChangedAt" INTEGER,
  "disabled" INTEGER NOT NULL DEFAULT 0,
  "externalId" TEXT UNIQUE,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "Account" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "providerAccountId" TEXT NOT NULL,
  "refresh_token" TEXT,
  "access_token" TEXT,
  "expires_at" INTEGER,
  "token_type" TEXT,
  "scope" TEXT,
  "id_token" TEXT,
  "session_state" TEXT,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Session" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sessionToken" TEXT NOT NULL UNIQUE,
  "userId" TEXT NOT NULL,
  "expires" INTEGER NOT NULL,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "VerificationToken" (
  "identifier" TEXT NOT NULL,
  "token" TEXT NOT NULL UNIQUE,
  "expires" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "Workspace" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "knowledgeSharesEnabled" INTEGER NOT NULL DEFAULT 0,
  "knowledgeMaxShareDays" INTEGER
);

CREATE TABLE IF NOT EXISTS "WorkspaceControl" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY,
  "pausedWorkers" TEXT NOT NULL DEFAULT '[]',
  "outboundEffects" INTEGER NOT NULL DEFAULT 1,
  "flags" TEXT NOT NULL DEFAULT '{}',
  "retention" TEXT,
  "recoveryHoldUntil" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "reason" TEXT,
  "updatedById" TEXT,
  "updatedAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "WorkspacePreference" (
  "workspaceId" TEXT NOT NULL PRIMARY KEY,
  "defaults" TEXT NOT NULL DEFAULT '{}',
  "updatedById" TEXT,
  "updatedAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "WorkspaceMemberPreference" (
  "workspaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "values" TEXT NOT NULL DEFAULT '{}',
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("workspaceId", "userId")
);

CREATE TABLE IF NOT EXISTS "DeploymentRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "environment" TEXT NOT NULL,
  "version" TEXT NOT NULL,
  "commit" TEXT,
  "migration" TEXT,
  "configuration" TEXT NOT NULL,
  "instance" TEXT NOT NULL,
  "recordedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS "BackupRecord" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sha256" TEXT NOT NULL UNIQUE,
  "bytes" INTEGER NOT NULL,
  "takenAt" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "manifest" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS "WorkspaceMember" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "WorkspaceInvite" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "tokenHash" TEXT NOT NULL UNIQUE,
  "expiresAt" INTEGER NOT NULL,
  "invitedById" TEXT NOT NULL,
  "acceptedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("invitedById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IntegrationCredential" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT,
  "provider" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "ciphertext" TEXT NOT NULL,
  "iv" TEXT NOT NULL,
  "authTag" TEXT NOT NULL,
  "keyVersion" INTEGER NOT NULL DEFAULT 1,
  "createdById" TEXT NOT NULL,
  "lastUsedAt" INTEGER,
  "rotatedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ServiceAccount" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "scopes" TEXT NOT NULL DEFAULT '[]',
  "allowedTeamIds" TEXT NOT NULL DEFAULT '[]',
  "allowedSpaceIds" TEXT NOT NULL DEFAULT '[]',
  "tokenHash" TEXT NOT NULL UNIQUE,
  "tokenPrefix" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "expiresAt" INTEGER,
  "lastUsedAt" INTEGER,
  "revokedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ApprovalPolicy" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "actionPattern" TEXT NOT NULL,
  "minimumRole" TEXT NOT NULL DEFAULT 'ADMIN' CHECK ("minimumRole" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "requiresApproval" INTEGER NOT NULL DEFAULT 1,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ChangeProposal" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT,
  "serviceAccountId" TEXT,
  "proposedById" TEXT,
  "kind" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'APPLIED', 'FAILED')),
  "reason" TEXT,
  "idempotencyKey" TEXT,
  "snapshotId" TEXT,
  "baseRevision" INTEGER,
  "reviewedById" TEXT,
  "reviewedAt" INTEGER,
  "appliedAt" INTEGER,
  "lastError" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("serviceAccountId") REFERENCES "ServiceAccount" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("proposedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Team" (
  "triageEnabled" INTEGER NOT NULL DEFAULT 1,
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL UNIQUE,
  "key" TEXT,
  "issueCounter" INTEGER NOT NULL DEFAULT 0,
  "workspaceId" TEXT NOT NULL,
  "cycleDurationWeeks" INTEGER NOT NULL DEFAULT 2,
  "cyclesEnabled" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "githubRepo" TEXT,
  "githubMergeCompletes" INTEGER NOT NULL DEFAULT 0,
  "gitlabProject" TEXT,
  "slackWebhookUrl" TEXT,
  "slackTeamId" TEXT,
  "slackChannelId" TEXT,
  "auditRetentionDays" INTEGER NOT NULL DEFAULT 365,
  "slaHours" TEXT,
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "slaStartHour" INTEGER NOT NULL DEFAULT 0,
  "slaEndHour" INTEGER NOT NULL DEFAULT 24,
  "slaWeekdays" TEXT NOT NULL DEFAULT '1,2,3,4,5',
  "cycleCooldownDays" INTEGER NOT NULL DEFAULT 0,
  "cycleStartWeekday" INTEGER,
  "cycleStartHour" INTEGER,
  "cycleRolloverPolicy" TEXT NOT NULL DEFAULT 'carry',
  "cycleCarryCompletedCycles" INTEGER NOT NULL DEFAULT 0,
  "cycleAutoAssignDueDate" INTEGER NOT NULL DEFAULT 0,
  "cycleDefaultAssigneeId" TEXT,
  "upcomingCycles" INTEGER NOT NULL DEFAULT 1,
  "triageRotation" TEXT,
  "triageOwnerId" TEXT,
  "isPrivate" INTEGER NOT NULL DEFAULT 0,
  "parentId" TEXT,
  "autoCloseParent" INTEGER NOT NULL DEFAULT 0,
  "subIssueInherit" INTEGER NOT NULL DEFAULT 1,
  "estimateScale" TEXT NOT NULL DEFAULT 'fibonacci',
  "triageAutoApply" INTEGER NOT NULL DEFAULT 0,
  "autoArchivePeriod" REAL,
  "autoClosePeriod" REAL,
  "scimGroupRoles" TEXT,
  FOREIGN KEY ("parentId") REFERENCES "Team" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("triageOwnerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "TeamKeyAlias" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Membership" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "guestProjectIds" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Invite" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "tokenHash" TEXT NOT NULL UNIQUE,
  "expiresAt" INTEGER NOT NULL,
  "invitedById" TEXT NOT NULL,
  "acceptedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("invitedById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Cycle" (
  "archivedAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "startDate" INTEGER NOT NULL,
  "endDate" INTEGER NOT NULL,
  "isActive" INTEGER NOT NULL DEFAULT 0,
  "number" INTEGER,
  "completedAt" INTEGER,
  "capacityPoints" INTEGER,
  "pausedAt" INTEGER,
  "pausedMs" INTEGER NOT NULL DEFAULT 0,
  "exceptionDates" TEXT NOT NULL,
  "scopeBackfilledAt" INTEGER,
  "generated" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "WorkflowStatus" (
  "isDefault" INTEGER NOT NULL DEFAULT 0,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('backlog', 'unstarted', 'started', 'completed', 'canceled', 'triage', 'duplicate')),
  "position" INTEGER NOT NULL DEFAULT 0,
  "color" TEXT NOT NULL DEFAULT '#94a3b8',
  "statusRuleId" TEXT,
  "requiredFields" TEXT NOT NULL DEFAULT '[]',
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("statusRuleId") REFERENCES "StatusRule" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "InitiativeUpdate" (
  "projectSnapshot" TEXT,
  "isDiffHidden" INTEGER NOT NULL DEFAULT 0,
  "id" TEXT NOT NULL PRIMARY KEY,
  "initiativeId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "health" TEXT NOT NULL CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK')),
  "editedAt" INTEGER,
  "archivedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Initiative" (
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "healthBeforeUpdates" TEXT CHECK ("healthBeforeUpdates" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK')),
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "name" TEXT NOT NULL,
  "targetDate" INTEGER,
  "health" TEXT NOT NULL DEFAULT 'ON_TRACK' CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK')),
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "parentId" TEXT,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("parentId") REFERENCES "Initiative" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Label" (
  "retiredAt" INTEGER,
  "isGroup" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#0f766e',
  "group" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueLabel" (
  "issueId" TEXT NOT NULL,
  "labelId" TEXT NOT NULL,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("issueId", "labelId")
);

CREATE TABLE IF NOT EXISTS "ProjectState" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('backlog', 'planned', 'started', 'paused', 'completed', 'canceled')),
  "position" REAL NOT NULL DEFAULT 0,
  "description" TEXT,
  "color" TEXT NOT NULL,
  "indefinite" INTEGER NOT NULL DEFAULT 0,
  "archivedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "sourceId" TEXT,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Project" (
  "statusId" TEXT,
  "archivedAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "name" TEXT NOT NULL,
  "summary" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'BACKLOG' CHECK ("status" IN ('BACKLOG', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
  "leadId" TEXT,
  "startDate" INTEGER,
  "targetDate" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "initiativeId" TEXT,
  "icon" TEXT,
  "color" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("statusId") REFERENCES "ProjectState" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("leadId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ProjectDependency" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "dependsOnId" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("dependsOnId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectDependency_not_self" CHECK ("projectId" <> "dependsOnId")
);

CREATE TABLE IF NOT EXISTS "Milestone" (
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "targetDate" INTEGER,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "phaseId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Issue" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'BACKLOG' CHECK ("status" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
  "priority" TEXT NOT NULL DEFAULT 'NONE' CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
  "estimate" TEXT NOT NULL DEFAULT 'NONE' CHECK ("estimate" IN ('NONE', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'EIGHT', 'SIXTEEN', 'THIRTEEN')),
  "dueDate" INTEGER,
  "startDate" INTEGER,
  "visibility" TEXT NOT NULL DEFAULT 'TEAM' CHECK ("visibility" IN ('TEAM', 'RESTRICTED')),
  "kind" TEXT NOT NULL DEFAULT 'TASK' CHECK ("kind" IN ('TASK', 'FEATURE')),
  "phaseId" TEXT,
  "summaryText" TEXT,
  "summaryHash" TEXT,
  "triageElapsedHours" REAL NOT NULL DEFAULT 0,
  "triageEscalatedAt" INTEGER,
  "triageSnoozedAt" INTEGER,
  "triageAt" INTEGER,
  "order" REAL NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "assigneeId" TEXT,
  "cycleId" TEXT,
  "projectId" TEXT,
  "milestoneId" TEXT,
  "workflowStatusId" TEXT,
  "creatorId" TEXT NOT NULL,
  "archivedAt" INTEGER,
  "archivedById" TEXT,
  "externalCreator" TEXT,
  "externalCreatorId" TEXT,
  "parentId" TEXT,
  "startedAt" INTEGER,
  "completedAt" INTEGER,
  "canceledAt" INTEGER,
  "autoArchivedAt" INTEGER,
  "autoClosedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("externalCreatorId") REFERENCES "ExternalIdentity" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("assigneeId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("workflowStatusId") REFERENCES "WorkflowStatus" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("parentId") REFERENCES "Issue" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueNumberAlias" (
  "teamId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "issueId" TEXT NOT NULL,
  "movedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("teamId", "number")
);

CREATE TABLE IF NOT EXISTS "IssueRelation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "fromIssueId" TEXT NOT NULL,
  "toIssueId" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('BLOCKS', 'BLOCKED_BY', 'RELATED', 'PARENT', 'CHILD', 'DUPLICATE', 'DUPLICATED_BY')),
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("fromIssueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("toIssueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Comment" (
  "editedAt" INTEGER,
  "resolvedAt" INTEGER,
  "resolvingUserId" TEXT,
  "resolvingCommentId" TEXT,
  "externalAuthorId" TEXT,
  "sourceAuthorName" TEXT,
  "sourceReactions" TEXT NOT NULL DEFAULT '[]',
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "parentId" TEXT,
  FOREIGN KEY ("resolvingUserId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("resolvingCommentId") REFERENCES "Comment" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("externalAuthorId") REFERENCES "ExternalIdentity" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("parentId") REFERENCES "Comment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CommentReaction" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "commentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "emoji" TEXT NOT NULL,
  FOREIGN KEY ("commentId") REFERENCES "Comment" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Attachment" (
  "contentHash" TEXT,
  "sourceId" TEXT,
  "sourceUrl" TEXT,
  "inline" INTEGER NOT NULL DEFAULT 0,
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "contentType" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueSubscription" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PlanningSubscription" (
  "followedAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "projectId" TEXT,
  "initiativeId" TEXT,
  "following" INTEGER NOT NULL DEFAULT 0,
  "intervalWeeks" INTEGER,
  "nextAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("userId", "teamId") REFERENCES "Membership" ("userId", "teamId") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PlanningSubscription_one_target" CHECK ((("projectId" IS NOT NULL) + ("initiativeId" IS NOT NULL)) = 1)
);

CREATE TABLE IF NOT EXISTS "Notification" (
  "threadKey" TEXT NOT NULL DEFAULT '',
  "deliveryKey" TEXT UNIQUE,
  "surfacedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "planningSubscriptionId" TEXT,
  "projectUpdateId" TEXT,
  "initiativeUpdateId" TEXT,
  "planningPath" TEXT,
  "planningEventKey" TEXT UNIQUE,
  "archivedAt" INTEGER,
  "unsnoozedAt" INTEGER,
  "updatedAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "issueId" TEXT,
  "type" TEXT NOT NULL CHECK ("type" IN ('REMINDER', 'ASSIGNED', 'COMMENTED', 'STATUS_CHANGED', 'MENTIONED', 'SUBSCRIBED')),
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "readAt" INTEGER,
  "snoozedUntil" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("planningSubscriptionId") REFERENCES "PlanningSubscription" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectUpdateId") REFERENCES "ProjectUpdate" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeUpdateId") REFERENCES "InitiativeUpdate" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "SavedView" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "filterJson" TEXT NOT NULL,
  "layout" TEXT NOT NULL DEFAULT 'LIST' CHECK ("layout" IN ('LIST', 'BOARD')),
  "pinned" INTEGER NOT NULL DEFAULT 1,
  "shared" INTEGER NOT NULL DEFAULT 1,
  "ownerId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AnalyticsSnapshot" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "day" INTEGER NOT NULL,
  "data" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CycleSnapshot" (
  "cycleId" TEXT NOT NULL,
  "day" INTEGER NOT NULL,
  "scopePoints" INTEGER NOT NULL DEFAULT 0,
  "scopeIssues" INTEGER NOT NULL DEFAULT 0,
  "donePoints" INTEGER NOT NULL DEFAULT 0,
  "doneIssues" INTEGER NOT NULL DEFAULT 0,
  "startedIssues" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("cycleId", "day")
);

CREATE TABLE IF NOT EXISTS "MutationReceipt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "clientMutationId" TEXT NOT NULL,
  "issueId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ToolIdempotencyKey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "tool" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "argsHash" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "result" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "expiresAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AgentRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'open',
  "ops" TEXT NOT NULL,
  "report" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "closedAt" INTEGER,
  "undoneAt" INTEGER,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueDeletion" (
  "issueId" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "deletedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "deletedById" TEXT,
  "wasArchived" INTEGER NOT NULL DEFAULT 0,
  "snapshot" TEXT,
  "purgedAt" INTEGER,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ApiKey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "role" TEXT NOT NULL DEFAULT 'MEMBER' CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
  "createdById" TEXT NOT NULL,
  "lastUsedAt" INTEGER,
  "revokedAt" INTEGER,
  "oauthAppId" TEXT,
  "expiresAt" INTEGER,
  "refreshTokenHash" TEXT UNIQUE,
  "refreshExpiresAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("oauthAppId") REFERENCES "OAuthApp" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Webhook" (
  "label" TEXT,
  "resourceTypes" TEXT NOT NULL DEFAULT '[]',
  "updatedAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "secret" TEXT NOT NULL,
  "events" TEXT NOT NULL,
  "format" TEXT NOT NULL DEFAULT 'verk',
  "createdById" TEXT NOT NULL,
  "disabledAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ProjectUpdate" (
  "archivedAt" INTEGER,
  "editedAt" INTEGER,
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "health" TEXT NOT NULL DEFAULT 'ON_TRACK' CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK')),
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueTemplateLabel" (
  "templateId" TEXT NOT NULL,
  "labelId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  FOREIGN KEY ("templateId") REFERENCES "IssueTemplate" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("templateId", "labelId")
);

CREATE TABLE IF NOT EXISTS "IssueTemplate" (
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "priority" TEXT NOT NULL DEFAULT 'NONE' CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
  "estimate" TEXT NOT NULL DEFAULT 'NONE' CHECK ("estimate" IN ('NONE', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'EIGHT', 'SIXTEEN', 'THIRTEEN')),
  "labelId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueActivity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "field" TEXT NOT NULL,
  "fromValue" TEXT NOT NULL DEFAULT '',
  "toValue" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Document" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "updatedById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "projectId" TEXT,
  "initiativeId" TEXT,
  "workspaceId" TEXT,
  "spaceId" TEXT,
  "parentId" TEXT,
  "slug" TEXT,
  "position" REAL NOT NULL DEFAULT 0,
  "ownerId" TEXT,
  "lifecycle" TEXT NOT NULL DEFAULT 'DRAFT' CHECK ("lifecycle" IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'DEPRECATED', 'ARCHIVED')),
  "reviewIntervalDays" INTEGER,
  "reviewDueAt" INTEGER,
  "currentRevisionId" TEXT,
  "approvedRevisionId" TEXT,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "archivedAt" INTEGER,
  "inheritAccess" INTEGER NOT NULL DEFAULT 1,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("parentId") REFERENCES "Document" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("currentRevisionId") REFERENCES "DocumentRevision" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("approvedRevisionId") REFERENCES "DocumentRevision" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentRevision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "revisionNumber" INTEGER NOT NULL DEFAULT 0,
  "contentHash" TEXT,
  "kind" TEXT NOT NULL DEFAULT 'AUTOSAVE' CHECK ("kind" IN ('AUTOSAVE', 'CHECKPOINT', 'REVIEW', 'PUBLISH', 'RESTORE', 'AGENT_PROPOSAL')),
  "changeSource" TEXT NOT NULL DEFAULT 'WEB' CHECK ("changeSource" IN ('WEB', 'API', 'MCP', 'IMPORT', 'RESTORE', 'AGENT', 'COLLABORATION')),
  "changeSummary" TEXT,
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentReview" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "revisionId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING' CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  "requestedById" TEXT NOT NULL,
  "reviewerIds" TEXT NOT NULL DEFAULT '[]',
  "note" TEXT,
  "decidedById" TEXT,
  "decidedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("revisionId") REFERENCES "DocumentRevision" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentShareLink" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "tokenPrefix" TEXT NOT NULL,
  "scope" TEXT NOT NULL DEFAULT 'VIEW',
  "passcodeHash" TEXT,
  "expiresAt" INTEGER,
  "revokedAt" INTEGER,
  "createdById" TEXT NOT NULL,
  "accessCount" INTEGER NOT NULL DEFAULT 0,
  "lastAccessAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Customer" (
  "archivedAt" INTEGER,
  "domains" TEXT NOT NULL DEFAULT '[]',
  "externalIds" TEXT NOT NULL DEFAULT '[]',
  "size" INTEGER,
  "logoUrl" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active',
  "ownerId" TEXT,
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "domain" TEXT NOT NULL DEFAULT '',
  "tier" TEXT NOT NULL DEFAULT '',
  "arr" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CustomerContact" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "customerId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "title" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CustomerRequestUpdate" (
  "withdrawnAt" INTEGER,
  "replacesId" TEXT UNIQUE,
  "id" TEXT NOT NULL PRIMARY KEY,
  "requestId" TEXT NOT NULL,
  "authorId" TEXT,
  "status" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "published" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("replacesId") REFERENCES "CustomerRequestUpdate" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("requestId") REFERENCES "CustomerRequest" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CustomerRequest" (
  "archivedAt" INTEGER,
  "creatorId" TEXT,
  "detachedIssueId" TEXT,
  "contactId" TEXT,
  "projectId" TEXT,
  "priority" TEXT NOT NULL DEFAULT 'NONE' CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "shareDigest" TEXT UNIQUE,
  "shareExpiresAt" INTEGER,
  "id" TEXT NOT NULL PRIMARY KEY,
  "customerId" TEXT NOT NULL,
  "issueId" TEXT,
  "body" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("contactId") REFERENCES "CustomerContact" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueLink" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT '',
  "description" TEXT NOT NULL DEFAULT '',
  "checkName" TEXT NOT NULL DEFAULT '',
  "checkStatus" TEXT NOT NULL DEFAULT '',
  "checkUrl" TEXT NOT NULL DEFAULT '',
  "deployEnvironment" TEXT NOT NULL DEFAULT '',
  "deployStatus" TEXT NOT NULL DEFAULT '',
  "deployUrl" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Pipeline" (
  "type" TEXT NOT NULL DEFAULT 'scheduled' CHECK ("type" IN ('continuous', 'scheduled')),
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "defaultOwnerId" TEXT,
  "intervalDays" INTEGER,
  "nextReleaseAt" INTEGER,
  "environment" TEXT,
  "production" INTEGER NOT NULL DEFAULT 0,
  "autoNotes" INTEGER NOT NULL DEFAULT 0,
  "rollover" INTEGER NOT NULL DEFAULT 0,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("defaultOwnerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Release" (
  "rolloverPending" INTEGER NOT NULL DEFAULT 0,
  "ownerId" TEXT,
  "creatorId" TEXT,
  "description" TEXT NOT NULL DEFAULT '',
  "version" TEXT,
  "commitSha" TEXT,
  "startDate" INTEGER,
  "startedAt" INTEGER,
  "completedAt" INTEGER,
  "canceledAt" INTEGER,
  "archivedAt" INTEGER,
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "revision" INTEGER NOT NULL DEFAULT 0,
  "deliveryKey" TEXT,
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "pipelineId" TEXT,
  "stageId" TEXT,
  "name" TEXT NOT NULL,
  "targetDate" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("stageId") REFERENCES "PipelineStage" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ReleaseDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "pipelineId" TEXT NOT NULL,
  "releaseId" TEXT,
  "provider" TEXT NOT NULL,
  "repository" TEXT NOT NULL,
  "environment" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "commitSha" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "occurredAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ReleaseNote" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "title" TEXT NOT NULL,
  "content" TEXT NOT NULL,
  "pipelineId" TEXT NOT NULL,
  "authorId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "archivedAt" INTEGER,
  "revision" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ReleaseNoteEntry" (
  "releaseId" TEXT NOT NULL,
  "noteId" TEXT NOT NULL,
  "position" INTEGER NOT NULL,
  FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("noteId") REFERENCES "ReleaseNote" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("releaseId", "noteId")
);

CREATE TABLE IF NOT EXISTS "ReleaseHistory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "releaseId" TEXT NOT NULL,
  "actorId" TEXT,
  "action" TEXT NOT NULL,
  "entries" TEXT NOT NULL,
  "deliveryId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PipelineStage" (
  "type" TEXT NOT NULL DEFAULT 'planned' CHECK ("type" IN ('planned', 'started', 'completed', 'canceled')),
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "pipelineId" TEXT,
  "name" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueRelease" (
  "issueId" TEXT NOT NULL,
  "releaseId" TEXT NOT NULL,
  "stageId" TEXT,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("stageId") REFERENCES "PipelineStage" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  PRIMARY KEY ("issueId", "releaseId")
);

CREATE TABLE IF NOT EXISTS "SavedInsight" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "filterJson" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "StatusRule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "fromStatus" TEXT NOT NULL CHECK ("fromStatus" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
  "setAssigneeId" TEXT,
  "addLabelId" TEXT,
  "setPriority" TEXT CHECK ("setPriority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
  "setCycleId" TEXT,
  "commentBody" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("setAssigneeId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("addLabelId") REFERENCES "Label" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("setCycleId") REFERENCES "Cycle" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssuePresence" (
  "issueId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "seenAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("issueId", "userId")
);

CREATE TABLE IF NOT EXISTS "TriageRule" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "titleContains" TEXT NOT NULL DEFAULT '',
  "priority" TEXT CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
  "labelId" TEXT,
  "setAssigneeId" TEXT,
  "setStatus" TEXT CHECK ("setStatus" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
  "addLabelId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("addLabelId") REFERENCES "Label" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("setAssigneeId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentComment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "authorId" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "parentId" TEXT,
  "resolvedAt" INTEGER,
  "resolvedById" TEXT,
  "anchor" TEXT,
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("parentId") REFERENCES "DocumentComment" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("resolvedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "KnowledgeSpace" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "visibility" TEXT NOT NULL DEFAULT 'WORKSPACE' CHECK ("visibility" IN ('WORKSPACE', 'RESTRICTED')),
  "defaultCapability" TEXT NOT NULL DEFAULT 'VIEW' CHECK ("defaultCapability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE')),
  "reviewIntervalDays" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "KnowledgeSpaceGrant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "spaceId" TEXT NOT NULL,
  "subjectType" TEXT NOT NULL CHECK ("subjectType" IN ('USER', 'TEAM', 'SERVICE_ACCOUNT')),
  "subjectId" TEXT NOT NULL,
  "capability" TEXT NOT NULL DEFAULT 'VIEW' CHECK ("capability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE')),
  "grantedById" TEXT NOT NULL,
  "expiresAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "workspaceId" TEXT,
  FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentGrant" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "subjectType" TEXT NOT NULL CHECK ("subjectType" IN ('USER', 'TEAM', 'SERVICE_ACCOUNT')),
  "subjectId" TEXT NOT NULL,
  "capability" TEXT NOT NULL DEFAULT 'VIEW' CHECK ("capability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE')),
  "grantedById" TEXT NOT NULL,
  "expiresAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "workspaceId" TEXT,
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentView" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "viewedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentAsset" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "name" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "url" TEXT NOT NULL,
  "contentHash" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DocumentLink" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "documentId" TEXT NOT NULL,
  "kind" TEXT NOT NULL CHECK ("kind" IN ('PROJECT', 'INITIATIVE', 'PHASE', 'ISSUE', 'MILESTONE')),
  "projectId" TEXT,
  "initiativeId" TEXT,
  "issueId" TEXT,
  "milestoneId" TEXT,
  "phaseId" TEXT,
  "canonicalPin" INTEGER NOT NULL DEFAULT 0,
  "pinnedById" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("pinnedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DocumentLink_target_check" CHECK ((("projectId" IS NOT NULL) + ("initiativeId" IS NOT NULL) + ("issueId" IS NOT NULL) + ("milestoneId" IS NOT NULL) + ("phaseId" IS NOT NULL)) = 1)
);

CREATE TABLE IF NOT EXISTS "ProjectPhase" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "goal" TEXT NOT NULL DEFAULT '',
  "ownerId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'PLANNED' CHECK ("status" IN ('PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED')),
  "startDate" INTEGER,
  "endDate" INTEGER,
  "position" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "templateOrigin" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PhaseRequirement" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "phaseId" TEXT NOT NULL,
  "type" TEXT NOT NULL CHECK ("type" IN ('ISSUE', 'FEATURE', 'MILESTONE', 'DOCUMENT', 'DEPENDENCY', 'EVIDENCE', 'APPROVAL')),
  "issueId" TEXT,
  "milestoneId" TEXT,
  "documentId" TEXT,
  "documentRevisionId" TEXT,
  "dependsOnPhaseId" TEXT,
  "approverId" TEXT,
  "label" TEXT NOT NULL DEFAULT '',
  "satisfiedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("dependsOnPhaseId") REFERENCES "ProjectPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "PhaseRequirement_target_check" CHECK ((("issueId" IS NOT NULL) + ("milestoneId" IS NOT NULL) + ("documentId" IS NOT NULL) + ("dependsOnPhaseId" IS NOT NULL) + ("approverId" IS NOT NULL) + ("type" = 'EVIDENCE')) = 1)
);

CREATE TABLE IF NOT EXISTS "PhaseApproval" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "phaseId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "approverId" TEXT NOT NULL,
  "approvedAt" INTEGER,
  "note" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ContextSnapshot" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "kind" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "createdById" TEXT,
  "serviceAccountId" TEXT,
  "agentClaimIssueId" TEXT,
  "tokenBudget" INTEGER NOT NULL DEFAULT 32000,
  "tokenEstimate" INTEGER NOT NULL DEFAULT 0,
  "contentHash" TEXT NOT NULL,
  "manifest" TEXT NOT NULL,
  "markdown" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ContextSnapshotItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "snapshotId" TEXT NOT NULL,
  "rank" INTEGER NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "revisionId" TEXT,
  "contentHash" TEXT,
  "reason" TEXT NOT NULL,
  "freshness" INTEGER,
  "tokenEstimate" INTEGER NOT NULL,
  "elided" INTEGER NOT NULL DEFAULT 0,
  "content" TEXT,
  "sourceUrl" TEXT,
  FOREIGN KEY ("snapshotId") REFERENCES "ContextSnapshot" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PhaseBaseline" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "phaseId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "snapshot" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PhaseTemplate" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "phases" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PageTemplate" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "markdown" TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Favorite" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "folder" TEXT,
  "position" REAL NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "RateLimitBucket" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "count" INTEGER NOT NULL DEFAULT 0,
  "resetAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "SamlSeen" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "value" TEXT NOT NULL DEFAULT '',
  "expiresAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "AuditLog" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "actorId" TEXT,
  "actorLabel" TEXT NOT NULL DEFAULT '',
  "action" TEXT NOT NULL,
  "targetType" TEXT NOT NULL DEFAULT '',
  "targetId" TEXT,
  "summary" TEXT NOT NULL DEFAULT '',
  "metadata" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "NotificationPreference" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "mutedTypes" TEXT NOT NULL,
  "emailMuted" TEXT NOT NULL DEFAULT '[]',
  "browserMuted" TEXT NOT NULL DEFAULT '[]',
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueDraft" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT '',
  "fields" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "contextKey" TEXT,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "PendingUpload" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "url" TEXT NOT NULL UNIQUE,
  "name" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "contentType" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Automation" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "trigger" TEXT NOT NULL,
  "conditions" TEXT,
  "actions" TEXT NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 0,
  "runCount" INTEGER NOT NULL DEFAULT 0,
  "lastRunAt" INTEGER,
  "version" INTEGER NOT NULL DEFAULT 1,
  "schedule" TEXT,
  "createdById" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AutomationRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "automationId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "issueId" TEXT,
  "eventId" TEXT,
  "slot" TEXT,
  "trigger" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "depth" INTEGER NOT NULL DEFAULT 0,
  "outcome" TEXT,
  "error" TEXT,
  "durationMs" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("automationId") REFERENCES "Automation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "TwoFactor" (
  "userId" TEXT NOT NULL PRIMARY KEY,
  "secret" TEXT NOT NULL,
  "recoveryHashes" TEXT NOT NULL,
  "lastStep" INTEGER NOT NULL DEFAULT 0,
  "enabledAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "OAuthApp" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT,
  "isDynamic" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL,
  "clientId" TEXT NOT NULL UNIQUE,
  "clientSecretHash" TEXT,
  "redirectUris" TEXT NOT NULL,
  "grantTypes" TEXT NOT NULL DEFAULT '["authorization_code", "refresh_token"]',
  "responseTypes" TEXT NOT NULL DEFAULT '["code"]',
  "tokenEndpointAuthMethod" TEXT NOT NULL DEFAULT 'none',
  "lastUsedAt" INTEGER,
  "createdById" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "OAuthCode" (
  "codeHash" TEXT NOT NULL PRIMARY KEY,
  "appId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "redirectUri" TEXT NOT NULL,
  "codeChallenge" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "teamId" TEXT,
  "expiresAt" INTEGER NOT NULL,
  FOREIGN KEY ("appId") REFERENCES "OAuthApp" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "WebhookDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "webhookId" TEXT NOT NULL,
  "event" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastCode" INTEGER,
  "lastError" TEXT,
  "nextAttemptAt" INTEGER,
  "deliveredAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("webhookId") REFERENCES "Webhook" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AskLink" (
  "teamId" TEXT NOT NULL PRIMARY KEY,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "prefix" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "heading" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "rotatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "InsightReport" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "ownerId" TEXT,
  "name" TEXT NOT NULL,
  "measure" TEXT NOT NULL,
  "dimension" TEXT NOT NULL,
  "filter" TEXT NOT NULL DEFAULT '',
  "shared" INTEGER NOT NULL DEFAULT 1,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Passkey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "credentialId" TEXT NOT NULL UNIQUE,
  "publicKey" TEXT NOT NULL,
  "counter" INTEGER NOT NULL DEFAULT 0,
  "transports" TEXT NOT NULL,
  "deviceType" TEXT NOT NULL DEFAULT '',
  "backedUp" INTEGER NOT NULL DEFAULT 0,
  "name" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "lastUsedAt" INTEGER,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AgentClaim" (
  "issueId" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "agentUserId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'active',
  "leaseExpiresAt" INTEGER NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "resultUrl" TEXT NOT NULL DEFAULT '',
  "contextSnapshotId" TEXT,
  "result" TEXT,
  "claimedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("agentUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueReader" (
  "issueId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("issueId", "userId")
);

CREATE TABLE IF NOT EXISTS "CycleCapacity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "cycleId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "points" INTEGER NOT NULL DEFAULT 0,
  "daysOff" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CycleScopeEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "cycleId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "issueId" TEXT NOT NULL,
  "issueNumber" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "estimate" TEXT,
  "previousEstimate" TEXT,
  "status" TEXT,
  "assigneeId" TEXT,
  "reason" TEXT,
  "advanceId" TEXT,
  FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "CycleRollover" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sourceCycleId" TEXT NOT NULL UNIQUE,
  "targetCycleId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "policy" TEXT NOT NULL,
  "at" INTEGER NOT NULL,
  "carriedIssueIds" TEXT NOT NULL,
  "droppedIssueIds" TEXT NOT NULL,
  "closedIssueIds" TEXT NOT NULL,
  FOREIGN KEY ("sourceCycleId") REFERENCES "Cycle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("targetCycleId") REFERENCES "Cycle" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ProjectTeam" (
  "projectId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("projectId", "teamId")
);

CREATE TABLE IF NOT EXISTS "KeyResult" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "initiativeId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "target" INTEGER NOT NULL,
  "current" INTEGER NOT NULL DEFAULT 0,
  "unit" TEXT NOT NULL DEFAULT '',
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Dashboard" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "ownerId" TEXT,
  "name" TEXT NOT NULL,
  "shared" INTEGER NOT NULL DEFAULT 1,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DashboardWidget" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "dashboardId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL DEFAULT '',
  "insightReportId" TEXT,
  "body" TEXT NOT NULL DEFAULT '',
  "position" INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY ("dashboardId") REFERENCES "Dashboard" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "AskForm" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL UNIQUE,
  "prefix" TEXT NOT NULL,
  "enabled" INTEGER NOT NULL DEFAULT 1,
  "heading" TEXT NOT NULL DEFAULT '',
  "fields" TEXT NOT NULL,
  "showIf" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DomainEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "type" TEXT NOT NULL,
  "schemaVersion" INTEGER NOT NULL DEFAULT 1,
  "actorId" TEXT,
  "resourceType" TEXT NOT NULL,
  "resourceId" TEXT,
  "payload" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "EventHandlerRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "handler" TEXT NOT NULL,
  "ok" INTEGER NOT NULL,
  "durationMs" INTEGER NOT NULL,
  "error" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("eventId") REFERENCES "DomainEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "TrackedSession" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "userAgent" TEXT NOT NULL DEFAULT '',
  "browser" TEXT NOT NULL DEFAULT '',
  "os" TEXT NOT NULL DEFAULT '',
  "deviceType" TEXT NOT NULL DEFAULT '',
  "ip" TEXT NOT NULL DEFAULT '',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "lastSeenAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "expiresAt" INTEGER NOT NULL,
  "revokedAt" INTEGER,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "SearchDocument" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "kind" TEXT NOT NULL,
  "resourceId" TEXT NOT NULL,
  "issueId" TEXT,
  "issueNumber" INTEGER,
  "projectId" TEXT,
  "creatorId" TEXT,
  "assigneeId" TEXT,
  "isRestricted" INTEGER NOT NULL DEFAULT 0,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL DEFAULT '',
  "archivedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  "searchVector" TEXT,
  "embedding" TEXT,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "BackgroundJob" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT,
  "workspaceId" TEXT,
  "kind" TEXT NOT NULL,
  "payload" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "runAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "maxAttempts" INTEGER NOT NULL DEFAULT 8,
  "lockedAt" INTEGER,
  "lockedBy" TEXT,
  "lastError" TEXT,
  "dedupeKey" TEXT UNIQUE,
  "completedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "source" TEXT NOT NULL DEFAULT 'csv',
  "status" TEXT NOT NULL DEFAULT 'queued',
  "stage" TEXT NOT NULL DEFAULT 'plan',
  "cursor" TEXT,
  "counts" TEXT,
  "report" TEXT,
  "error" TEXT,
  "requestedById" TEXT NOT NULL,
  "startedAt" INTEGER,
  "finishedAt" INTEGER,
  "lockedAt" INTEGER,
  "lockedBy" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("requestedById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportMapping" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "targetType" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "SourceMapping" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "resourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "sourceUpdatedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS "ExternalIdentity" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "name" TEXT,
  "email" TEXT,
  "userId" TEXT,
  "matchedAt" INTEGER,
  "matchedById" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "SourceMappingAlias" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "resourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "formerTargetId" TEXT NOT NULL,
  "supersededAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS "ImportManifest" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceWorkspaceId" TEXT NOT NULL,
  "sourceTeamId" TEXT NOT NULL,
  "resourceType" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "runId" TEXT NOT NULL,
  "manifest" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "DeferredEdge" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "fromIdentifier" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "toIdentifier" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "resolvedAt" INTEGER,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportCheckpoint" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "runId" TEXT NOT NULL,
  "streams" TEXT,
  "checkedAt" INTEGER NOT NULL,
  "sourceIssues" INTEGER NOT NULL,
  "imported" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER))
);

CREATE TABLE IF NOT EXISTS "ProjectInitiative" (
  "id" TEXT NOT NULL UNIQUE,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "sortOrder" REAL NOT NULL DEFAULT 0,
  "projectId" TEXT NOT NULL,
  "initiativeId" TEXT NOT NULL,
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("projectId", "initiativeId")
);

CREATE TABLE IF NOT EXISTS "WorkspaceApiKey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "membershipId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "keyHash" TEXT NOT NULL UNIQUE,
  "readOnly" INTEGER NOT NULL DEFAULT 1,
  "allowedTeamIds" TEXT NOT NULL DEFAULT '[]',
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "lastUsedAt" INTEGER,
  "revokedAt" INTEGER,
  FOREIGN KEY ("membershipId") REFERENCES "WorkspaceMember" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "IssueStateHistory" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL,
  "stateId" TEXT,
  "name" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "startedAt" INTEGER NOT NULL,
  "endedAt" INTEGER,
  "sourceId" TEXT NOT NULL,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ProjectFile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "projectId" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "contentHash" TEXT,
  "size" INTEGER,
  "contentType" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportException" (
  "revision" INTEGER NOT NULL DEFAULT 0,
  "resolvedAt" INTEGER,
  "replayRequestedAt" INTEGER,
  "detail" TEXT,
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "stage" TEXT NOT NULL,
  "fingerprint" TEXT NOT NULL,
  "message" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportExceptionReview" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "exceptionId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "resolved" INTEGER NOT NULL,
  "note" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("exceptionId") REFERENCES "ImportException" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "Reminder" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "issueId" TEXT NOT NULL,
  "note" TEXT NOT NULL DEFAULT '',
  "remindAt" INTEGER NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "RecurringIssue" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "issueId" TEXT NOT NULL UNIQUE,
  "userId" TEXT NOT NULL,
  "frequency" TEXT NOT NULL CHECK ("frequency" IN ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY')),
  "every" INTEGER NOT NULL DEFAULT 1,
  "anchor" INTEGER NOT NULL,
  "timeZone" TEXT NOT NULL,
  "nextAt" INTEGER NOT NULL,
  "endsAt" INTEGER,
  "paused" INTEGER NOT NULL DEFAULT 0,
  "revision" INTEGER NOT NULL DEFAULT 0,
  "lastIssueId" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "updatedAt" INTEGER NOT NULL,
  FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
  FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "LinearExportRun" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "teamId" TEXT NOT NULL,
  "workspaceId" TEXT,
  "userId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'queued',
  "includeArchived" INTEGER NOT NULL DEFAULT 0,
  "phase" TEXT NOT NULL DEFAULT 'issues',
  "afterNumber" INTEGER NOT NULL DEFAULT 0,
  "afterId" TEXT,
  "nextPart" INTEGER NOT NULL DEFAULT 1,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  "expiresAt" INTEGER NOT NULL,
  "finishedAt" INTEGER,
  "error" TEXT
);

CREATE TABLE IF NOT EXISTS "LinearExportPart" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "phase" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "issueIds" TEXT NOT NULL,
  "documentIds" TEXT NOT NULL,
  "projectIds" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  FOREIGN KEY ("runId") REFERENCES "LinearExportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ReconciliationItem" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "runId" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "disposition" TEXT NOT NULL,
  "detail" TEXT,
  "decision" TEXT,
  "decidedById" TEXT,
  "decidedAt" INTEGER,
  "localSnapshot" TEXT,
  "note" TEXT,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "ImportCutoverDecision" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "checkpointId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "approved" INTEGER NOT NULL,
  "reviewerId" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL DEFAULT (CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)),
  FOREIGN KEY ("checkpointId") REFERENCES "ImportCheckpoint" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS "Account_provider_providerAccountId_key" ON "Account" ("provider", "providerAccountId");
CREATE UNIQUE INDEX IF NOT EXISTS "VerificationToken_identifier_token_key" ON "VerificationToken" ("identifier", "token");
CREATE INDEX IF NOT EXISTS "WorkspaceMemberPreference_userId_idx" ON "WorkspaceMemberPreference" ("userId");
CREATE INDEX IF NOT EXISTS "DeploymentRevision_recordedAt_idx" ON "DeploymentRevision" ("recordedAt");
CREATE INDEX IF NOT EXISTS "BackupRecord_takenAt_idx" ON "BackupRecord" ("takenAt");
CREATE UNIQUE INDEX IF NOT EXISTS "WorkspaceMember_workspaceId_userId_key" ON "WorkspaceMember" ("workspaceId", "userId");
CREATE INDEX IF NOT EXISTS "WorkspaceMember_userId_idx" ON "WorkspaceMember" ("userId");
CREATE INDEX IF NOT EXISTS "WorkspaceInvite_workspaceId_idx" ON "WorkspaceInvite" ("workspaceId");
CREATE INDEX IF NOT EXISTS "WorkspaceInvite_email_idx" ON "WorkspaceInvite" ("email");
CREATE UNIQUE INDEX IF NOT EXISTS "IntegrationCredential_workspaceId_provider_name_key" ON "IntegrationCredential" ("workspaceId", "provider", "name");
CREATE INDEX IF NOT EXISTS "IntegrationCredential_workspaceId_provider_idx" ON "IntegrationCredential" ("workspaceId", "provider");
CREATE INDEX IF NOT EXISTS "IntegrationCredential_teamId_idx" ON "IntegrationCredential" ("teamId");
CREATE INDEX IF NOT EXISTS "ServiceAccount_workspaceId_revokedAt_idx" ON "ServiceAccount" ("workspaceId", "revokedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ApprovalPolicy_workspaceId_name_key" ON "ApprovalPolicy" ("workspaceId", "name");
CREATE INDEX IF NOT EXISTS "ApprovalPolicy_workspaceId_enabled_idx" ON "ApprovalPolicy" ("workspaceId", "enabled");
CREATE INDEX IF NOT EXISTS "ChangeProposal_workspaceId_status_createdAt_idx" ON "ChangeProposal" ("workspaceId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "ChangeProposal_teamId_createdAt_idx" ON "ChangeProposal" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "ChangeProposal_serviceAccountId_idx" ON "ChangeProposal" ("serviceAccountId");
CREATE INDEX IF NOT EXISTS "ChangeProposal_workspaceId_idempotencyKey_idx" ON "ChangeProposal" ("workspaceId", "idempotencyKey");
CREATE UNIQUE INDEX IF NOT EXISTS "Team_workspaceId_key_key" ON "Team" ("workspaceId", "key");
CREATE UNIQUE INDEX IF NOT EXISTS "Team_slackTeamId_slackChannelId_key" ON "Team" ("slackTeamId", "slackChannelId");
CREATE INDEX IF NOT EXISTS "Team_slackTeamId_idx" ON "Team" ("slackTeamId");
CREATE INDEX IF NOT EXISTS "Team_parentId_idx" ON "Team" ("parentId");
CREATE INDEX IF NOT EXISTS "Team_workspaceId_idx" ON "Team" ("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "TeamKeyAlias_workspaceId_key_key" ON "TeamKeyAlias" ("workspaceId", "key");
CREATE INDEX IF NOT EXISTS "TeamKeyAlias_teamId_idx" ON "TeamKeyAlias" ("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "Membership_userId_teamId_key" ON "Membership" ("userId", "teamId");
CREATE INDEX IF NOT EXISTS "Membership_userId_idx" ON "Membership" ("userId");
CREATE INDEX IF NOT EXISTS "Membership_teamId_idx" ON "Membership" ("teamId");
CREATE INDEX IF NOT EXISTS "Invite_teamId_idx" ON "Invite" ("teamId");
CREATE INDEX IF NOT EXISTS "Invite_email_idx" ON "Invite" ("email");
CREATE UNIQUE INDEX IF NOT EXISTS "Cycle_teamId_number_key" ON "Cycle" ("teamId", "number");
CREATE INDEX IF NOT EXISTS "Cycle_teamId_idx" ON "Cycle" ("teamId");
CREATE INDEX IF NOT EXISTS "Cycle_teamId_startDate_idx" ON "Cycle" ("teamId", "startDate");
CREATE UNIQUE INDEX IF NOT EXISTS "WorkflowStatus_teamId_key_key" ON "WorkflowStatus" ("teamId", "key");
CREATE INDEX IF NOT EXISTS "WorkflowStatus_teamId_idx" ON "WorkflowStatus" ("teamId");
CREATE INDEX IF NOT EXISTS "WorkflowStatus_statusRuleId_idx" ON "WorkflowStatus" ("statusRuleId");
CREATE INDEX IF NOT EXISTS "InitiativeUpdate_authorId_idx" ON "InitiativeUpdate" ("authorId");
CREATE INDEX IF NOT EXISTS "InitiativeUpdate_initiativeId_archivedAt_createdAt_idx" ON "InitiativeUpdate" ("initiativeId", "archivedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "Initiative_teamId_idx" ON "Initiative" ("teamId");
CREATE INDEX IF NOT EXISTS "Initiative_parentId_idx" ON "Initiative" ("parentId");
CREATE INDEX IF NOT EXISTS "Initiative_workspaceId_idx" ON "Initiative" ("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "Label_workspaceId_teamId_name_key" ON "Label" ("workspaceId", "teamId", "name");
CREATE INDEX IF NOT EXISTS "Label_teamId_isGroup_retiredAt_idx" ON "Label" ("teamId", "isGroup", "retiredAt");
CREATE INDEX IF NOT EXISTS "Label_teamId_idx" ON "Label" ("teamId");
CREATE INDEX IF NOT EXISTS "Label_workspaceId_isGroup_retiredAt_idx" ON "Label" ("workspaceId", "isGroup", "retiredAt");
CREATE INDEX IF NOT EXISTS "IssueLabel_labelId_idx" ON "IssueLabel" ("labelId");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectState_workspaceId_sourceId_key" ON "ProjectState" ("workspaceId", "sourceId");
CREATE INDEX IF NOT EXISTS "ProjectState_workspaceId_archivedAt_position_idx" ON "ProjectState" ("workspaceId", "archivedAt", "position");
CREATE INDEX IF NOT EXISTS "Project_statusId_idx" ON "Project" ("statusId");
CREATE INDEX IF NOT EXISTS "Project_teamId_idx" ON "Project" ("teamId");
CREATE INDEX IF NOT EXISTS "Project_workspaceId_idx" ON "Project" ("workspaceId");
CREATE INDEX IF NOT EXISTS "Project_initiativeId_idx" ON "Project" ("initiativeId");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDependency_projectId_dependsOnId_key" ON "ProjectDependency" ("projectId", "dependsOnId");
CREATE INDEX IF NOT EXISTS "ProjectDependency_teamId_idx" ON "ProjectDependency" ("teamId");
CREATE INDEX IF NOT EXISTS "ProjectDependency_dependsOnId_idx" ON "ProjectDependency" ("dependsOnId");
CREATE INDEX IF NOT EXISTS "Milestone_projectId_idx" ON "Milestone" ("projectId");
CREATE INDEX IF NOT EXISTS "Milestone_phaseId_idx" ON "Milestone" ("phaseId");
CREATE UNIQUE INDEX IF NOT EXISTS "Issue_teamId_number_key" ON "Issue" ("teamId", "number");
CREATE INDEX IF NOT EXISTS "Issue_teamId_triageAt_triageEscalatedAt_idx" ON "Issue" ("teamId", "triageAt", "triageEscalatedAt");
CREATE INDEX IF NOT EXISTS "Issue_cycleId_completedAt_idx" ON "Issue" ("cycleId", "completedAt");
CREATE INDEX IF NOT EXISTS "Issue_parentId_idx" ON "Issue" ("parentId");
CREATE INDEX IF NOT EXISTS "Issue_teamId_archivedAt_idx" ON "Issue" ("teamId", "archivedAt");
CREATE INDEX IF NOT EXISTS "Issue_teamId_status_idx" ON "Issue" ("teamId", "status");
CREATE INDEX IF NOT EXISTS "Issue_teamId_cycleId_idx" ON "Issue" ("teamId", "cycleId");
CREATE INDEX IF NOT EXISTS "Issue_teamId_order_idx" ON "Issue" ("teamId", "order");
CREATE INDEX IF NOT EXISTS "Issue_teamId_updatedAt_idx" ON "Issue" ("teamId", "updatedAt");
CREATE INDEX IF NOT EXISTS "Issue_teamId_assigneeId_status_idx" ON "Issue" ("teamId", "assigneeId", "status");
CREATE INDEX IF NOT EXISTS "Issue_teamId_projectId_status_idx" ON "Issue" ("teamId", "projectId", "status");
CREATE INDEX IF NOT EXISTS "Issue_assigneeId_idx" ON "Issue" ("assigneeId");
CREATE INDEX IF NOT EXISTS "Issue_projectId_idx" ON "Issue" ("projectId");
CREATE INDEX IF NOT EXISTS "Issue_workflowStatusId_idx" ON "Issue" ("workflowStatusId");
CREATE INDEX IF NOT EXISTS "Issue_phaseId_idx" ON "Issue" ("phaseId");
CREATE INDEX IF NOT EXISTS "IssueNumberAlias_teamId_movedAt_idx" ON "IssueNumberAlias" ("teamId", "movedAt");
CREATE INDEX IF NOT EXISTS "IssueNumberAlias_issueId_idx" ON "IssueNumberAlias" ("issueId");
CREATE UNIQUE INDEX IF NOT EXISTS "IssueRelation_fromIssueId_toIssueId_type_key" ON "IssueRelation" ("fromIssueId", "toIssueId", "type");
CREATE INDEX IF NOT EXISTS "IssueRelation_toIssueId_idx" ON "IssueRelation" ("toIssueId");
CREATE INDEX IF NOT EXISTS "Comment_resolvingUserId_idx" ON "Comment" ("resolvingUserId");
CREATE INDEX IF NOT EXISTS "Comment_resolvingCommentId_idx" ON "Comment" ("resolvingCommentId");
CREATE INDEX IF NOT EXISTS "Comment_externalAuthorId_idx" ON "Comment" ("externalAuthorId");
CREATE INDEX IF NOT EXISTS "Comment_issueId_createdAt_idx" ON "Comment" ("issueId", "createdAt");
CREATE INDEX IF NOT EXISTS "Comment_parentId_idx" ON "Comment" ("parentId");
CREATE UNIQUE INDEX IF NOT EXISTS "CommentReaction_commentId_userId_emoji_key" ON "CommentReaction" ("commentId", "userId", "emoji");
CREATE INDEX IF NOT EXISTS "Attachment_issueId_idx" ON "Attachment" ("issueId");
CREATE INDEX IF NOT EXISTS "Attachment_sourceId_idx" ON "Attachment" ("sourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "IssueSubscription_issueId_userId_key" ON "IssueSubscription" ("issueId", "userId");
CREATE INDEX IF NOT EXISTS "IssueSubscription_userId_idx" ON "IssueSubscription" ("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "PlanningSubscription_userId_projectId_key" ON "PlanningSubscription" ("userId", "projectId");
CREATE UNIQUE INDEX IF NOT EXISTS "PlanningSubscription_userId_initiativeId_key" ON "PlanningSubscription" ("userId", "initiativeId");
CREATE INDEX IF NOT EXISTS "PlanningSubscription_nextAt_id_idx" ON "PlanningSubscription" ("nextAt", "id");
CREATE INDEX IF NOT EXISTS "PlanningSubscription_projectId_following_idx" ON "PlanningSubscription" ("projectId", "following");
CREATE INDEX IF NOT EXISTS "PlanningSubscription_initiativeId_following_idx" ON "PlanningSubscription" ("initiativeId", "following");
CREATE INDEX IF NOT EXISTS "PlanningSubscription_userId_teamId_idx" ON "PlanningSubscription" ("userId", "teamId");
CREATE INDEX IF NOT EXISTS "Notification_userId_archivedAt_threadKey_surfacedAt_idx" ON "Notification" ("userId", "archivedAt", "threadKey", "surfacedAt");
CREATE INDEX IF NOT EXISTS "Notification_snoozedUntil_idx" ON "Notification" ("snoozedUntil");
CREATE INDEX IF NOT EXISTS "Notification_planningSubscriptionId_createdAt_idx" ON "Notification" ("planningSubscriptionId", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_projectUpdateId_idx" ON "Notification" ("projectUpdateId");
CREATE INDEX IF NOT EXISTS "Notification_initiativeUpdateId_idx" ON "Notification" ("initiativeUpdateId");
CREATE INDEX IF NOT EXISTS "Notification_userId_archivedAt_issueId_idx" ON "Notification" ("userId", "archivedAt", "issueId");
CREATE INDEX IF NOT EXISTS "Notification_userId_readAt_idx" ON "Notification" ("userId", "readAt");
CREATE INDEX IF NOT EXISTS "Notification_userId_createdAt_idx" ON "Notification" ("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "SavedView_teamId_idx" ON "SavedView" ("teamId");
CREATE INDEX IF NOT EXISTS "SavedView_ownerId_idx" ON "SavedView" ("ownerId");
CREATE UNIQUE INDEX IF NOT EXISTS "AnalyticsSnapshot_teamId_day_key" ON "AnalyticsSnapshot" ("teamId", "day");
CREATE INDEX IF NOT EXISTS "AnalyticsSnapshot_workspaceId_day_idx" ON "AnalyticsSnapshot" ("workspaceId", "day");
CREATE UNIQUE INDEX IF NOT EXISTS "MutationReceipt_teamId_clientMutationId_key" ON "MutationReceipt" ("teamId", "clientMutationId");
CREATE INDEX IF NOT EXISTS "MutationReceipt_teamId_idx" ON "MutationReceipt" ("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "ToolIdempotencyKey_teamId_tool_key_key" ON "ToolIdempotencyKey" ("teamId", "tool", "key");
CREATE INDEX IF NOT EXISTS "ToolIdempotencyKey_expiresAt_idx" ON "ToolIdempotencyKey" ("expiresAt");
CREATE INDEX IF NOT EXISTS "AgentRun_teamId_userId_status_idx" ON "AgentRun" ("teamId", "userId", "status");
CREATE INDEX IF NOT EXISTS "IssueDeletion_teamId_deletedAt_idx" ON "IssueDeletion" ("teamId", "deletedAt");
CREATE INDEX IF NOT EXISTS "ApiKey_prefix_idx" ON "ApiKey" ("prefix");
CREATE INDEX IF NOT EXISTS "ApiKey_teamId_idx" ON "ApiKey" ("teamId");
CREATE INDEX IF NOT EXISTS "ApiKey_oauthAppId_idx" ON "ApiKey" ("oauthAppId");
CREATE INDEX IF NOT EXISTS "Webhook_teamId_idx" ON "Webhook" ("teamId");
CREATE INDEX IF NOT EXISTS "ProjectUpdate_projectId_archivedAt_createdAt_idx" ON "ProjectUpdate" ("projectId", "archivedAt", "createdAt");
CREATE INDEX IF NOT EXISTS "ProjectUpdate_projectId_idx" ON "ProjectUpdate" ("projectId");
CREATE INDEX IF NOT EXISTS "IssueTemplateLabel_labelId_idx" ON "IssueTemplateLabel" ("labelId");
CREATE INDEX IF NOT EXISTS "IssueTemplate_teamId_idx" ON "IssueTemplate" ("teamId");
CREATE INDEX IF NOT EXISTS "IssueTemplate_labelId_idx" ON "IssueTemplate" ("labelId");
CREATE INDEX IF NOT EXISTS "IssueActivity_issueId_createdAt_idx" ON "IssueActivity" ("issueId", "createdAt");
CREATE INDEX IF NOT EXISTS "Document_teamId_idx" ON "Document" ("teamId");
CREATE INDEX IF NOT EXISTS "Document_projectId_idx" ON "Document" ("projectId");
CREATE INDEX IF NOT EXISTS "Document_initiativeId_idx" ON "Document" ("initiativeId");
CREATE INDEX IF NOT EXISTS "Document_workspaceId_idx" ON "Document" ("workspaceId");
CREATE INDEX IF NOT EXISTS "Document_workspaceId_updatedAt_idx" ON "Document" ("workspaceId", "updatedAt");
CREATE INDEX IF NOT EXISTS "Document_spaceId_parentId_idx" ON "Document" ("spaceId", "parentId");
CREATE INDEX IF NOT EXISTS "Document_spaceId_position_idx" ON "Document" ("spaceId", "position");
CREATE INDEX IF NOT EXISTS "Document_ownerId_idx" ON "Document" ("ownerId");
CREATE INDEX IF NOT EXISTS "Document_ownerId_workspaceId_idx" ON "Document" ("ownerId", "workspaceId");
CREATE INDEX IF NOT EXISTS "Document_lifecycle_idx" ON "Document" ("lifecycle");
CREATE INDEX IF NOT EXISTS "Document_reviewDueAt_idx" ON "Document" ("reviewDueAt");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentRevision_documentId_revisionNumber_key" ON "DocumentRevision" ("documentId", "revisionNumber");
CREATE INDEX IF NOT EXISTS "DocumentRevision_documentId_createdAt_idx" ON "DocumentRevision" ("documentId", "createdAt");
CREATE INDEX IF NOT EXISTS "DocumentRevision_documentId_revisionNumber_idx" ON "DocumentRevision" ("documentId", "revisionNumber");
CREATE INDEX IF NOT EXISTS "DocumentReview_documentId_status_idx" ON "DocumentReview" ("documentId", "status");
CREATE INDEX IF NOT EXISTS "DocumentReview_documentId_createdAt_idx" ON "DocumentReview" ("documentId", "createdAt");
CREATE INDEX IF NOT EXISTS "DocumentShareLink_documentId_idx" ON "DocumentShareLink" ("documentId");
CREATE INDEX IF NOT EXISTS "Customer_ownerId_idx" ON "Customer" ("ownerId");
CREATE INDEX IF NOT EXISTS "Customer_teamId_archivedAt_idx" ON "Customer" ("teamId", "archivedAt");
CREATE INDEX IF NOT EXISTS "Customer_teamId_idx" ON "Customer" ("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "CustomerContact_customerId_email_key" ON "CustomerContact" ("customerId", "email");
CREATE INDEX IF NOT EXISTS "CustomerRequestUpdate_authorId_idx" ON "CustomerRequestUpdate" ("authorId");
CREATE INDEX IF NOT EXISTS "CustomerRequestUpdate_requestId_createdAt_idx" ON "CustomerRequestUpdate" ("requestId", "createdAt");
CREATE INDEX IF NOT EXISTS "CustomerRequest_creatorId_idx" ON "CustomerRequest" ("creatorId");
CREATE INDEX IF NOT EXISTS "CustomerRequest_detachedIssueId_idx" ON "CustomerRequest" ("detachedIssueId");
CREATE INDEX IF NOT EXISTS "CustomerRequest_projectId_idx" ON "CustomerRequest" ("projectId");
CREATE INDEX IF NOT EXISTS "CustomerRequest_issueId_idx" ON "CustomerRequest" ("issueId");
CREATE INDEX IF NOT EXISTS "CustomerRequest_contactId_idx" ON "CustomerRequest" ("contactId");
CREATE INDEX IF NOT EXISTS "CustomerRequest_customerId_idx" ON "CustomerRequest" ("customerId");
CREATE INDEX IF NOT EXISTS "IssueLink_issueId_idx" ON "IssueLink" ("issueId");
CREATE UNIQUE INDEX IF NOT EXISTS "Pipeline_teamId_environment_key" ON "Pipeline" ("teamId", "environment");
CREATE INDEX IF NOT EXISTS "Pipeline_nextReleaseAt_idx" ON "Pipeline" ("nextReleaseAt");
CREATE INDEX IF NOT EXISTS "Pipeline_defaultOwnerId_idx" ON "Pipeline" ("defaultOwnerId");
CREATE INDEX IF NOT EXISTS "Pipeline_teamId_idx" ON "Pipeline" ("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "Release_pipelineId_deliveryKey_key" ON "Release" ("pipelineId", "deliveryKey");
CREATE INDEX IF NOT EXISTS "Release_pipelineId_rolloverPending_idx" ON "Release" ("pipelineId", "rolloverPending");
CREATE INDEX IF NOT EXISTS "Release_ownerId_idx" ON "Release" ("ownerId");
CREATE INDEX IF NOT EXISTS "Release_creatorId_idx" ON "Release" ("creatorId");
CREATE INDEX IF NOT EXISTS "Release_pipelineId_commitSha_idx" ON "Release" ("pipelineId", "commitSha");
CREATE INDEX IF NOT EXISTS "Release_teamId_idx" ON "Release" ("teamId");
CREATE INDEX IF NOT EXISTS "Release_pipelineId_idx" ON "Release" ("pipelineId");
CREATE INDEX IF NOT EXISTS "Release_stageId_idx" ON "Release" ("stageId");
CREATE UNIQUE INDEX IF NOT EXISTS "ReleaseDelivery_pipelineId_provider_repository_eventId_key" ON "ReleaseDelivery" ("pipelineId", "provider", "repository", "eventId");
CREATE INDEX IF NOT EXISTS "ReleaseDelivery_pipelineId_commitSha_occurredAt_idx" ON "ReleaseDelivery" ("pipelineId", "commitSha", "occurredAt");
CREATE INDEX IF NOT EXISTS "ReleaseDelivery_releaseId_occurredAt_idx" ON "ReleaseDelivery" ("releaseId", "occurredAt");
CREATE INDEX IF NOT EXISTS "ReleaseNote_pipelineId_createdAt_idx" ON "ReleaseNote" ("pipelineId", "createdAt");
CREATE INDEX IF NOT EXISTS "ReleaseNote_authorId_idx" ON "ReleaseNote" ("authorId");
CREATE INDEX IF NOT EXISTS "ReleaseNoteEntry_noteId_position_idx" ON "ReleaseNoteEntry" ("noteId", "position");
CREATE UNIQUE INDEX IF NOT EXISTS "ReleaseHistory_releaseId_deliveryId_key" ON "ReleaseHistory" ("releaseId", "deliveryId");
CREATE INDEX IF NOT EXISTS "ReleaseHistory_actorId_idx" ON "ReleaseHistory" ("actorId");
CREATE INDEX IF NOT EXISTS "ReleaseHistory_releaseId_createdAt_idx" ON "ReleaseHistory" ("releaseId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "PipelineStage_pipelineId_name_key" ON "PipelineStage" ("pipelineId", "name");
CREATE INDEX IF NOT EXISTS "PipelineStage_teamId_idx" ON "PipelineStage" ("teamId");
CREATE INDEX IF NOT EXISTS "PipelineStage_pipelineId_idx" ON "PipelineStage" ("pipelineId");
CREATE INDEX IF NOT EXISTS "IssueRelease_releaseId_idx" ON "IssueRelease" ("releaseId");
CREATE INDEX IF NOT EXISTS "IssueRelease_stageId_idx" ON "IssueRelease" ("stageId");
CREATE INDEX IF NOT EXISTS "SavedInsight_teamId_idx" ON "SavedInsight" ("teamId");
CREATE INDEX IF NOT EXISTS "StatusRule_teamId_idx" ON "StatusRule" ("teamId");
CREATE INDEX IF NOT EXISTS "StatusRule_setCycleId_idx" ON "StatusRule" ("setCycleId");
CREATE INDEX IF NOT EXISTS "IssuePresence_seenAt_idx" ON "IssuePresence" ("seenAt");
CREATE INDEX IF NOT EXISTS "TriageRule_teamId_idx" ON "TriageRule" ("teamId");
CREATE INDEX IF NOT EXISTS "DocumentComment_documentId_idx" ON "DocumentComment" ("documentId");
CREATE INDEX IF NOT EXISTS "DocumentComment_parentId_idx" ON "DocumentComment" ("parentId");
CREATE INDEX IF NOT EXISTS "DocumentComment_documentId_resolvedAt_idx" ON "DocumentComment" ("documentId", "resolvedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeSpace_workspaceId_slug_key" ON "KnowledgeSpace" ("workspaceId", "slug");
CREATE INDEX IF NOT EXISTS "KnowledgeSpace_workspaceId_visibility_idx" ON "KnowledgeSpace" ("workspaceId", "visibility");
CREATE INDEX IF NOT EXISTS "KnowledgeSpace_teamId_idx" ON "KnowledgeSpace" ("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_spaceId_subjectType_subjectId_key" ON "KnowledgeSpaceGrant" ("spaceId", "subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_subjectType_subjectId_idx" ON "KnowledgeSpaceGrant" ("subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_workspaceId_idx" ON "KnowledgeSpaceGrant" ("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentGrant_documentId_subjectType_subjectId_key" ON "DocumentGrant" ("documentId", "subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "DocumentGrant_subjectType_subjectId_idx" ON "DocumentGrant" ("subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "DocumentGrant_workspaceId_idx" ON "DocumentGrant" ("workspaceId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentView_documentId_userId_key" ON "DocumentView" ("documentId", "userId");
CREATE INDEX IF NOT EXISTS "DocumentView_userId_viewedAt_idx" ON "DocumentView" ("userId", "viewedAt");
CREATE INDEX IF NOT EXISTS "DocumentAsset_documentId_idx" ON "DocumentAsset" ("documentId");
CREATE INDEX IF NOT EXISTS "DocumentAsset_workspaceId_idx" ON "DocumentAsset" ("workspaceId");
CREATE INDEX IF NOT EXISTS "DocumentAsset_createdAt_idx" ON "DocumentAsset" ("createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentLink_documentId_projectId_key" ON "DocumentLink" ("documentId", "projectId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentLink_documentId_initiativeId_key" ON "DocumentLink" ("documentId", "initiativeId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentLink_documentId_issueId_key" ON "DocumentLink" ("documentId", "issueId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentLink_documentId_milestoneId_key" ON "DocumentLink" ("documentId", "milestoneId");
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentLink_documentId_phaseId_key" ON "DocumentLink" ("documentId", "phaseId");
CREATE INDEX IF NOT EXISTS "DocumentLink_documentId_kind_idx" ON "DocumentLink" ("documentId", "kind");
CREATE INDEX IF NOT EXISTS "DocumentLink_projectId_idx" ON "DocumentLink" ("projectId");
CREATE INDEX IF NOT EXISTS "DocumentLink_initiativeId_idx" ON "DocumentLink" ("initiativeId");
CREATE INDEX IF NOT EXISTS "DocumentLink_issueId_idx" ON "DocumentLink" ("issueId");
CREATE INDEX IF NOT EXISTS "DocumentLink_milestoneId_idx" ON "DocumentLink" ("milestoneId");
CREATE INDEX IF NOT EXISTS "DocumentLink_phaseId_idx" ON "DocumentLink" ("phaseId");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectPhase_projectId_slug_key" ON "ProjectPhase" ("projectId", "slug");
CREATE INDEX IF NOT EXISTS "ProjectPhase_projectId_position_idx" ON "ProjectPhase" ("projectId", "position");
CREATE INDEX IF NOT EXISTS "ProjectPhase_teamId_idx" ON "ProjectPhase" ("teamId");
CREATE INDEX IF NOT EXISTS "ProjectPhase_status_idx" ON "ProjectPhase" ("status");
CREATE INDEX IF NOT EXISTS "PhaseRequirement_phaseId_idx" ON "PhaseRequirement" ("phaseId");
CREATE INDEX IF NOT EXISTS "PhaseRequirement_issueId_idx" ON "PhaseRequirement" ("issueId");
CREATE INDEX IF NOT EXISTS "PhaseRequirement_milestoneId_idx" ON "PhaseRequirement" ("milestoneId");
CREATE INDEX IF NOT EXISTS "PhaseRequirement_documentId_idx" ON "PhaseRequirement" ("documentId");
CREATE UNIQUE INDEX IF NOT EXISTS "PhaseApproval_phaseId_kind_approverId_key" ON "PhaseApproval" ("phaseId", "kind", "approverId");
CREATE INDEX IF NOT EXISTS "PhaseApproval_phaseId_idx" ON "PhaseApproval" ("phaseId");
CREATE INDEX IF NOT EXISTS "ContextSnapshot_teamId_kind_targetId_createdAt_idx" ON "ContextSnapshot" ("teamId", "kind", "targetId", "createdAt");
CREATE INDEX IF NOT EXISTS "ContextSnapshot_createdAt_idx" ON "ContextSnapshot" ("createdAt");
CREATE INDEX IF NOT EXISTS "ContextSnapshotItem_snapshotId_rank_idx" ON "ContextSnapshotItem" ("snapshotId", "rank");
CREATE INDEX IF NOT EXISTS "PhaseBaseline_phaseId_createdAt_idx" ON "PhaseBaseline" ("phaseId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "PhaseTemplate_workspaceId_name_key" ON "PhaseTemplate" ("workspaceId", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "PageTemplate_workspaceId_name_key" ON "PageTemplate" ("workspaceId", "name");
CREATE UNIQUE INDEX IF NOT EXISTS "Favorite_userId_teamId_kind_targetId_key" ON "Favorite" ("userId", "teamId", "kind", "targetId");
CREATE INDEX IF NOT EXISTS "Favorite_userId_teamId_position_idx" ON "Favorite" ("userId", "teamId", "position");
CREATE INDEX IF NOT EXISTS "RateLimitBucket_resetAt_idx" ON "RateLimitBucket" ("resetAt");
CREATE INDEX IF NOT EXISTS "SamlSeen_expiresAt_idx" ON "SamlSeen" ("expiresAt");
CREATE INDEX IF NOT EXISTS "AuditLog_teamId_createdAt_idx" ON "AuditLog" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "AuditLog_teamId_action_idx" ON "AuditLog" ("teamId", "action");
CREATE INDEX IF NOT EXISTS "AuditLog_workspaceId_createdAt_idx" ON "AuditLog" ("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "IssueDraft_teamId_userId_updatedAt_idx" ON "IssueDraft" ("teamId", "userId", "updatedAt");
CREATE INDEX IF NOT EXISTS "IssueDraft_teamId_userId_contextKey_idx" ON "IssueDraft" ("teamId", "userId", "contextKey");
CREATE INDEX IF NOT EXISTS "PendingUpload_teamId_userId_createdAt_idx" ON "PendingUpload" ("teamId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Automation_teamId_enabled_trigger_idx" ON "Automation" ("teamId", "enabled", "trigger");
CREATE UNIQUE INDEX IF NOT EXISTS "AutomationRun_automationId_eventId_key" ON "AutomationRun" ("automationId", "eventId");
CREATE UNIQUE INDEX IF NOT EXISTS "AutomationRun_automationId_slot_key" ON "AutomationRun" ("automationId", "slot");
CREATE INDEX IF NOT EXISTS "AutomationRun_teamId_createdAt_idx" ON "AutomationRun" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "OAuthApp_teamId_idx" ON "OAuthApp" ("teamId");
CREATE INDEX IF NOT EXISTS "OAuthCode_expiresAt_idx" ON "OAuthCode" ("expiresAt");
CREATE INDEX IF NOT EXISTS "WebhookDelivery_teamId_createdAt_idx" ON "WebhookDelivery" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery" ("status", "nextAttemptAt");
CREATE INDEX IF NOT EXISTS "WebhookDelivery_webhookId_createdAt_idx" ON "WebhookDelivery" ("webhookId", "createdAt");
CREATE INDEX IF NOT EXISTS "InsightReport_teamId_shared_idx" ON "InsightReport" ("teamId", "shared");
CREATE INDEX IF NOT EXISTS "InsightReport_ownerId_idx" ON "InsightReport" ("ownerId");
CREATE INDEX IF NOT EXISTS "Passkey_userId_idx" ON "Passkey" ("userId");
CREATE INDEX IF NOT EXISTS "AgentClaim_agentUserId_state_idx" ON "AgentClaim" ("agentUserId", "state");
CREATE INDEX IF NOT EXISTS "AgentClaim_teamId_state_idx" ON "AgentClaim" ("teamId", "state");
CREATE INDEX IF NOT EXISTS "IssueReader_userId_idx" ON "IssueReader" ("userId");
CREATE UNIQUE INDEX IF NOT EXISTS "CycleCapacity_cycleId_userId_key" ON "CycleCapacity" ("cycleId", "userId");
CREATE INDEX IF NOT EXISTS "CycleCapacity_userId_idx" ON "CycleCapacity" ("userId");
CREATE INDEX IF NOT EXISTS "CycleScopeEvent_cycleId_at_idx" ON "CycleScopeEvent" ("cycleId", "at");
CREATE INDEX IF NOT EXISTS "CycleScopeEvent_issueId_at_idx" ON "CycleScopeEvent" ("issueId", "at");
CREATE INDEX IF NOT EXISTS "CycleScopeEvent_teamId_idx" ON "CycleScopeEvent" ("teamId");
CREATE INDEX IF NOT EXISTS "CycleScopeEvent_advanceId_idx" ON "CycleScopeEvent" ("advanceId");
CREATE INDEX IF NOT EXISTS "CycleRollover_teamId_at_idx" ON "CycleRollover" ("teamId", "at");
CREATE INDEX IF NOT EXISTS "CycleRollover_targetCycleId_idx" ON "CycleRollover" ("targetCycleId");
CREATE INDEX IF NOT EXISTS "ProjectTeam_teamId_idx" ON "ProjectTeam" ("teamId");
CREATE INDEX IF NOT EXISTS "KeyResult_initiativeId_idx" ON "KeyResult" ("initiativeId");
CREATE INDEX IF NOT EXISTS "Dashboard_teamId_idx" ON "Dashboard" ("teamId");
CREATE INDEX IF NOT EXISTS "Dashboard_ownerId_idx" ON "Dashboard" ("ownerId");
CREATE INDEX IF NOT EXISTS "DashboardWidget_dashboardId_idx" ON "DashboardWidget" ("dashboardId");
CREATE INDEX IF NOT EXISTS "AskForm_teamId_idx" ON "AskForm" ("teamId");
CREATE INDEX IF NOT EXISTS "DomainEvent_teamId_createdAt_idx" ON "DomainEvent" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "DomainEvent_teamId_type_createdAt_idx" ON "DomainEvent" ("teamId", "type", "createdAt");
CREATE INDEX IF NOT EXISTS "DomainEvent_resourceType_resourceId_idx" ON "DomainEvent" ("resourceType", "resourceId");
CREATE INDEX IF NOT EXISTS "DomainEvent_workspaceId_createdAt_idx" ON "DomainEvent" ("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "EventHandlerRun_eventId_idx" ON "EventHandlerRun" ("eventId");
CREATE INDEX IF NOT EXISTS "EventHandlerRun_teamId_createdAt_idx" ON "EventHandlerRun" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "EventHandlerRun_ok_createdAt_idx" ON "EventHandlerRun" ("ok", "createdAt");
CREATE INDEX IF NOT EXISTS "TrackedSession_userId_revokedAt_idx" ON "TrackedSession" ("userId", "revokedAt");
CREATE INDEX IF NOT EXISTS "TrackedSession_expiresAt_idx" ON "TrackedSession" ("expiresAt");
CREATE UNIQUE INDEX IF NOT EXISTS "SearchDocument_teamId_kind_resourceId_key" ON "SearchDocument" ("teamId", "kind", "resourceId");
CREATE INDEX IF NOT EXISTS "SearchDocument_teamId_kind_updatedAt_idx" ON "SearchDocument" ("teamId", "kind", "updatedAt");
CREATE INDEX IF NOT EXISTS "SearchDocument_teamId_updatedAt_idx" ON "SearchDocument" ("teamId", "updatedAt");
CREATE INDEX IF NOT EXISTS "SearchDocument_searchVector_idx" ON "SearchDocument" ("searchVector");
CREATE INDEX IF NOT EXISTS "SearchDocument_title)_idx" ON "SearchDocument" ("title)");
CREATE INDEX IF NOT EXISTS "BackgroundJob_status_runAt_idx" ON "BackgroundJob" ("status", "runAt");
CREATE INDEX IF NOT EXISTS "BackgroundJob_lockedAt_idx" ON "BackgroundJob" ("lockedAt");
CREATE INDEX IF NOT EXISTS "BackgroundJob_teamId_createdAt_idx" ON "BackgroundJob" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "BackgroundJob_workspaceId_createdAt_idx" ON "BackgroundJob" ("workspaceId", "createdAt");
CREATE INDEX IF NOT EXISTS "ImportRun_teamId_createdAt_idx" ON "ImportRun" ("teamId", "createdAt");
CREATE INDEX IF NOT EXISTS "ImportRun_status_idx" ON "ImportRun" ("status");
CREATE UNIQUE INDEX IF NOT EXISTS "ImportMapping_runId_sourceId_key" ON "ImportMapping" ("runId", "sourceId");
CREATE INDEX IF NOT EXISTS "ImportMapping_targetType_targetId_idx" ON "ImportMapping" ("targetType", "targetId");
CREATE UNIQUE INDEX IF NOT EXISTS "SourceMapping_workspaceId_source_resourceType_sourceId_key" ON "SourceMapping" ("workspaceId", "source", "resourceType", "sourceId");
CREATE INDEX IF NOT EXISTS "SourceMapping_resourceType_targetId_idx" ON "SourceMapping" ("resourceType", "targetId");
CREATE UNIQUE INDEX IF NOT EXISTS "ExternalIdentity_workspaceId_source_sourceId_key" ON "ExternalIdentity" ("workspaceId", "source", "sourceId");
CREATE INDEX IF NOT EXISTS "ExternalIdentity_workspaceId_email_idx" ON "ExternalIdentity" ("workspaceId", "email");
CREATE INDEX IF NOT EXISTS "ExternalIdentity_userId_idx" ON "ExternalIdentity" ("userId");
CREATE INDEX IF NOT EXISTS "SourceMappingAlias_workspaceId_source_resourceType_sourceId_idx" ON "SourceMappingAlias" ("workspaceId", "source", "resourceType", "sourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "ImportManifest_workspaceId_source_sourceWorkspaceId_sourceTeamId_resourceType_version_key" ON "ImportManifest" ("workspaceId", "source", "sourceWorkspaceId", "sourceTeamId", "resourceType", "version");
CREATE INDEX IF NOT EXISTS "ImportManifest_teamId_createdAt_idx" ON "ImportManifest" ("teamId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "DeferredEdge_workspaceId_source_fromIdentifier_type_toIdentifier_key" ON "DeferredEdge" ("workspaceId", "source", "fromIdentifier", "type", "toIdentifier");
CREATE INDEX IF NOT EXISTS "DeferredEdge_workspaceId_resolvedAt_idx" ON "DeferredEdge" ("workspaceId", "resolvedAt");
CREATE INDEX IF NOT EXISTS "ImportCheckpoint_teamId_checkedAt_idx" ON "ImportCheckpoint" ("teamId", "checkedAt");
CREATE INDEX IF NOT EXISTS "ProjectInitiative_initiativeId_idx" ON "ProjectInitiative" ("initiativeId");
CREATE INDEX IF NOT EXISTS "WorkspaceApiKey_membershipId_idx" ON "WorkspaceApiKey" ("membershipId");
CREATE UNIQUE INDEX IF NOT EXISTS "IssueStateHistory_issueId_sourceId_key" ON "IssueStateHistory" ("issueId", "sourceId");
CREATE INDEX IF NOT EXISTS "IssueStateHistory_issueId_startedAt_idx" ON "IssueStateHistory" ("issueId", "startedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectFile_projectId_sourceId_key" ON "ProjectFile" ("projectId", "sourceId");
CREATE UNIQUE INDEX IF NOT EXISTS "ImportException_runId_fingerprint_key" ON "ImportException" ("runId", "fingerprint");
CREATE INDEX IF NOT EXISTS "ImportException_runId_createdAt_idx" ON "ImportException" ("runId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "ImportExceptionReview_exceptionId_revision_key" ON "ImportExceptionReview" ("exceptionId", "revision");
CREATE INDEX IF NOT EXISTS "Reminder_userId_remindAt_idx" ON "Reminder" ("userId", "remindAt");
CREATE INDEX IF NOT EXISTS "Reminder_issueId_idx" ON "Reminder" ("issueId");
CREATE INDEX IF NOT EXISTS "RecurringIssue_userId_nextAt_idx" ON "RecurringIssue" ("userId", "nextAt");
CREATE INDEX IF NOT EXISTS "LinearExportRun_teamId_userId_createdAt_idx" ON "LinearExportRun" ("teamId", "userId", "createdAt");
CREATE INDEX IF NOT EXISTS "LinearExportRun_expiresAt_idx" ON "LinearExportRun" ("expiresAt");
CREATE UNIQUE INDEX IF NOT EXISTS "LinearExportPart_runId_number_key" ON "LinearExportPart" ("runId", "number");
CREATE UNIQUE INDEX IF NOT EXISTS "ReconciliationItem_runId_sourceId_key" ON "ReconciliationItem" ("runId", "sourceId");
CREATE INDEX IF NOT EXISTS "ReconciliationItem_workspaceId_sourceId_decision_idx" ON "ReconciliationItem" ("workspaceId", "sourceId", "decision");
CREATE UNIQUE INDEX IF NOT EXISTS "ImportCutoverDecision_checkpointId_revision_key" ON "ImportCutoverDecision" ("checkpointId", "revision");

-- Full-text search index (SQLite FTS5, unicode61 tokenizer, case-insensitive, preserves identifiers)
CREATE VIRTUAL TABLE IF NOT EXISTS "SearchDocumentFts" USING fts5(
  doc_id UNINDEXED,
  team_id UNINDEXED,
  kind UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 tokenchars ''-_#'''
);
