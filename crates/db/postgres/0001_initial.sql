-- PostgreSQL 16+ baseline. Text IDs and UTC millisecond timestamps retain the wire contract.

CREATE TABLE "User" (
    "id" text NOT NULL,
    "name" text,
    "email" text NOT NULL,
    "emailVerified" bigint,
    "image" text,
    "passwordHash" text,
    "passwordChangedAt" bigint,
    "disabled" bigint NOT NULL DEFAULT 0,
    "externalId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("externalId"),
    UNIQUE ("email")
);

CREATE TABLE "Account" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "type" text NOT NULL,
    "provider" text NOT NULL,
    "providerAccountId" text NOT NULL,
    "refresh_token" text,
    "access_token" text,
    "expires_at" bigint,
    "token_type" text,
    "scope" text,
    "id_token" text,
    "session_state" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "Session" (
    "id" text NOT NULL,
    "sessionToken" text NOT NULL,
    "userId" text NOT NULL,
    "expires" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("sessionToken")
);

CREATE TABLE "VerificationToken" (
    "identifier" text NOT NULL,
    "token" text NOT NULL,
    "expires" bigint NOT NULL,
    "resetUserId" text,
    UNIQUE ("token")
);

CREATE TABLE "Workspace" (
    "id" text NOT NULL,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "knowledgeSharesEnabled" bigint NOT NULL DEFAULT 0,
    "knowledgeMaxShareDays" bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("slug")
);

CREATE TABLE "WorkspaceControl" (
    "workspaceId" text NOT NULL,
    "pausedWorkers" text NOT NULL DEFAULT '[]',
    "outboundEffects" bigint NOT NULL DEFAULT 1,
    "flags" text NOT NULL DEFAULT '{}',
    "retention" text,
    "recoveryHoldUntil" bigint,
    "revision" bigint NOT NULL DEFAULT 0,
    "reason" text,
    "updatedById" text,
    "updatedAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("workspaceId")
);

CREATE TABLE "WorkspacePreference" (
    "workspaceId" text NOT NULL,
    "defaults" text NOT NULL DEFAULT '{}',
    "updatedById" text,
    "updatedAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("workspaceId")
);

CREATE TABLE "WorkspaceMemberPreference" (
    "workspaceId" text NOT NULL,
    "userId" text NOT NULL,
    "values" text NOT NULL DEFAULT '{}',
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("workspaceId", "userId")
);

CREATE TABLE "DeploymentRevision" (
    "id" text NOT NULL,
    "environment" text NOT NULL,
    "version" text NOT NULL,
    "commit" text,
    "migration" text,
    "configuration" text NOT NULL,
    "instance" text NOT NULL,
    "recordedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "BackupRecord" (
    "id" text NOT NULL,
    "sha256" text NOT NULL,
    "bytes" bigint NOT NULL,
    "takenAt" bigint NOT NULL,
    "kind" text NOT NULL,
    "manifest" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("sha256")
);

CREATE TABLE "WorkspaceMember" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "userId" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "revision" bigint NOT NULL DEFAULT 1,
    PRIMARY KEY ("id"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST')),
    CHECK (revision >= 1)
);

CREATE TABLE "WorkspaceInvite" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "email" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "tokenHash" text NOT NULL,
    "expiresAt" bigint NOT NULL,
    "invitedById" text NOT NULL,
    "acceptedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "IntegrationCredential" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text,
    "provider" text NOT NULL,
    "name" text NOT NULL,
    "ciphertext" text NOT NULL,
    "iv" text NOT NULL,
    "authTag" text NOT NULL,
    "keyVersion" bigint NOT NULL DEFAULT 1,
    "createdById" text NOT NULL,
    "lastUsedAt" bigint,
    "rotatedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "ServiceAccount" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "scopes" text NOT NULL DEFAULT '[]',
    "allowedTeamIds" text NOT NULL DEFAULT '[]',
    "allowedSpaceIds" text NOT NULL DEFAULT '[]',
    "tokenHash" text NOT NULL,
    "tokenPrefix" text NOT NULL,
    "createdById" text NOT NULL,
    "expiresAt" bigint,
    "lastUsedAt" bigint,
    "revokedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "ApprovalPolicy" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "actionPattern" text NOT NULL,
    "minimumRole" text NOT NULL DEFAULT 'ADMIN',
    "requiresApproval" bigint NOT NULL DEFAULT 1,
    "enabled" bigint NOT NULL DEFAULT 1,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("minimumRole" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "ChangeProposal" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text,
    "serviceAccountId" text,
    "proposedById" text,
    "kind" text NOT NULL,
    "payload" text NOT NULL,
    "status" text NOT NULL DEFAULT 'PENDING',
    "reason" text,
    "idempotencyKey" text,
    "snapshotId" text,
    "baseRevision" bigint,
    "reviewedById" text,
    "reviewedAt" bigint,
    "appliedAt" bigint,
    "lastError" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'APPLIED', 'FAILED'))
);

CREATE TABLE "Team" (
    "triageEnabled" bigint NOT NULL DEFAULT 1,
    "id" text NOT NULL,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "key" text,
    "issueCounter" bigint NOT NULL DEFAULT 0,
    "workspaceId" text NOT NULL,
    "cycleDurationWeeks" bigint NOT NULL DEFAULT 2,
    "cyclesEnabled" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "githubRepo" text,
    "githubMergeCompletes" bigint NOT NULL DEFAULT 0,
    "gitlabProject" text,
    "slackWebhookUrl" text,
    "slackTeamId" text,
    "slackChannelId" text,
    "auditRetentionDays" bigint NOT NULL DEFAULT 365,
    "slaHours" text,
    "timezone" text NOT NULL DEFAULT 'UTC',
    "slaStartHour" bigint NOT NULL DEFAULT 0,
    "slaEndHour" bigint NOT NULL DEFAULT 24,
    "slaWeekdays" text NOT NULL DEFAULT '1,2,3,4,5',
    "cycleCooldownDays" bigint NOT NULL DEFAULT 0,
    "cycleStartWeekday" bigint,
    "cycleStartHour" bigint,
    "cycleRolloverPolicy" text NOT NULL DEFAULT 'carry',
    "cycleCarryCompletedCycles" bigint NOT NULL DEFAULT 0,
    "cycleAutoAssignDueDate" bigint NOT NULL DEFAULT 0,
    "cycleDefaultAssigneeId" text,
    "upcomingCycles" bigint NOT NULL DEFAULT 1,
    "triageRotation" text,
    "triageOwnerId" text,
    "isPrivate" bigint NOT NULL DEFAULT 0,
    "parentId" text,
    "autoCloseParent" bigint NOT NULL DEFAULT 0,
    "subIssueInherit" bigint NOT NULL DEFAULT 1,
    "estimateScale" text NOT NULL DEFAULT 'fibonacci',
    "triageAutoApply" bigint NOT NULL DEFAULT 0,
    "autoArchivePeriod" double precision,
    "autoClosePeriod" double precision,
    "scimGroupRoles" text,
    PRIMARY KEY ("id"),
    UNIQUE ("slug")
);

CREATE TABLE "TeamKeyAlias" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "key" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "Membership" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "teamId" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "guestProjectIds" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "Invite" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "email" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "tokenHash" text NOT NULL,
    "expiresAt" bigint NOT NULL,
    "invitedById" text NOT NULL,
    "acceptedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "Cycle" (
    "archivedAt" bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "startDate" bigint NOT NULL,
    "endDate" bigint NOT NULL,
    "isActive" bigint NOT NULL DEFAULT 0,
    "number" bigint,
    "completedAt" bigint,
    "capacityPoints" bigint,
    "pausedAt" bigint,
    "pausedMs" bigint NOT NULL DEFAULT 0,
    "exceptionDates" text NOT NULL,
    "scopeBackfilledAt" bigint,
    "generated" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "skipWeeks" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id"),
    CHECK ("skipWeeks" BETWEEN 0 AND 52)
);

CREATE TABLE "WorkflowStatus" (
    "isDefault" bigint NOT NULL DEFAULT 0,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "key" text NOT NULL,
    "name" text NOT NULL,
    "type" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    "color" text NOT NULL DEFAULT '#94a3b8',
    "statusRuleId" text,
    "requiredFields" text NOT NULL DEFAULT '[]',
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('backlog', 'unstarted', 'started', 'completed', 'canceled', 'triage', 'duplicate'))
);

CREATE TABLE "InitiativeUpdate" (
    "projectSnapshot" text,
    "isDiffHidden" bigint NOT NULL DEFAULT 0,
    "id" text NOT NULL,
    "initiativeId" text NOT NULL,
    "authorId" text NOT NULL,
    "body" text NOT NULL,
    "health" text NOT NULL,
    "editedAt" bigint,
    "archivedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK'))
);

CREATE TABLE "Initiative" (
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "healthBeforeUpdates" text,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "name" text NOT NULL,
    "targetDate" bigint,
    "health" text NOT NULL DEFAULT 'ON_TRACK',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "parentId" text,
    PRIMARY KEY ("id"),
    CHECK ("healthBeforeUpdates" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK')),
    CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK'))
);

CREATE TABLE "Label" (
    "retiredAt" bigint,
    "isGroup" bigint NOT NULL DEFAULT 0,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text,
    "name" text NOT NULL,
    "color" text NOT NULL DEFAULT '#0f766e',
    "group" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "IssueLabel" (
    "issueId" text NOT NULL,
    "labelId" text NOT NULL,
    PRIMARY KEY ("issueId", "labelId")
);

CREATE TABLE "ProjectState" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "type" text NOT NULL,
    "position" double precision NOT NULL DEFAULT 0,
    "description" text,
    "color" text NOT NULL,
    "indefinite" bigint NOT NULL DEFAULT 0,
    "archivedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "sourceId" text,
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('backlog', 'planned', 'started', 'paused', 'completed', 'canceled'))
);

CREATE TABLE "Project" (
    "statusId" text,
    "archivedAt" bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "name" text NOT NULL,
    "summary" text NOT NULL DEFAULT '',
    "status" text NOT NULL DEFAULT 'BACKLOG',
    "leadId" text,
    "startDate" bigint,
    "targetDate" bigint,
    "revision" bigint NOT NULL DEFAULT 0,
    "initiativeId" text,
    "icon" text,
    "color" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('BACKLOG', 'PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'))
);

CREATE TABLE "ProjectDependency" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "projectId" text NOT NULL,
    "dependsOnId" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("projectId" <> "dependsOnId")
);

CREATE TABLE "Milestone" (
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "projectId" text NOT NULL,
    "name" text NOT NULL,
    "targetDate" bigint,
    "sortOrder" bigint NOT NULL DEFAULT 0,
    "phaseId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "Issue" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "number" bigint NOT NULL,
    "title" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "status" text NOT NULL DEFAULT 'BACKLOG',
    "priority" text NOT NULL DEFAULT 'NONE',
    "estimate" text NOT NULL DEFAULT 'NONE',
    "dueDate" bigint,
    "startDate" bigint,
    "visibility" text NOT NULL DEFAULT 'TEAM',
    "kind" text NOT NULL DEFAULT 'TASK',
    "phaseId" text,
    "summaryText" text,
    "summaryHash" text,
    "triageElapsedHours" double precision NOT NULL DEFAULT 0,
    "triageEscalatedAt" bigint,
    "triageSnoozedAt" bigint,
    "triageAt" bigint,
    "order" double precision NOT NULL DEFAULT 0,
    "revision" bigint NOT NULL DEFAULT 0,
    "assigneeId" text,
    "cycleId" text,
    "projectId" text,
    "milestoneId" text,
    "workflowStatusId" text,
    "creatorId" text NOT NULL,
    "archivedAt" bigint,
    "archivedById" text,
    "externalCreator" text,
    "externalCreatorId" text,
    "parentId" text,
    "startedAt" bigint,
    "completedAt" bigint,
    "canceledAt" bigint,
    "autoArchivedAt" bigint,
    "autoClosedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
    CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
    CHECK ("estimate" IN ('NONE', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'EIGHT', 'SIXTEEN', 'THIRTEEN')),
    CHECK ("visibility" IN ('TEAM', 'RESTRICTED')),
    CHECK ("kind" IN ('TASK', 'FEATURE'))
);

CREATE TABLE "IssueNumberAlias" (
    "teamId" text NOT NULL,
    "number" bigint NOT NULL,
    "issueId" text NOT NULL,
    "movedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("teamId", "number")
);

CREATE TABLE "IssueRelation" (
    "id" text NOT NULL,
    "fromIssueId" text NOT NULL,
    "toIssueId" text NOT NULL,
    "type" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('BLOCKS', 'BLOCKED_BY', 'RELATED', 'PARENT', 'CHILD', 'DUPLICATE', 'DUPLICATED_BY'))
);

CREATE TABLE "Comment" (
    "editedAt" bigint,
    "resolvedAt" bigint,
    "resolvingUserId" text,
    "resolvingCommentId" text,
    "externalAuthorId" text,
    "sourceAuthorName" text,
    "sourceReactions" text NOT NULL DEFAULT '[]',
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "authorId" text NOT NULL,
    "body" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "parentId" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "CommentReaction" (
    "id" text NOT NULL,
    "commentId" text NOT NULL,
    "userId" text NOT NULL,
    "emoji" text NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "Attachment" (
    "contentHash" text,
    "sourceId" text,
    "sourceUrl" text,
    "inline" bigint NOT NULL DEFAULT 0,
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "url" text NOT NULL,
    "name" text NOT NULL,
    "size" bigint NOT NULL,
    "contentType" text NOT NULL,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "IssueSubscription" (
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "userId" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "PlanningSubscription" (
    "followedAt" bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "userId" text NOT NULL,
    "projectId" text,
    "initiativeId" text,
    "following" bigint NOT NULL DEFAULT 0,
    "intervalWeeks" bigint,
    "nextAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ((("projectId" IS NOT NULL)::int + ("initiativeId" IS NOT NULL)::int) = 1)
);

CREATE TABLE "Notification" (
    "threadKey" text NOT NULL DEFAULT '',
    "deliveryKey" text,
    "surfacedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "planningSubscriptionId" text,
    "projectUpdateId" text,
    "initiativeUpdateId" text,
    "planningPath" text,
    "planningEventKey" text,
    "archivedAt" bigint,
    "unsnoozedAt" bigint,
    "updatedAt" bigint,
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "teamId" text NOT NULL,
    "issueId" text,
    "type" text NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL DEFAULT '',
    "readAt" bigint,
    "snoozedUntil" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("planningEventKey"),
    UNIQUE ("deliveryKey"),
    CHECK ("type" IN ('REMINDER', 'ASSIGNED', 'COMMENTED', 'STATUS_CHANGED', 'MENTIONED', 'SUBSCRIBED'))
);

CREATE TABLE "SavedView" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "filterJson" text NOT NULL,
    "layout" text NOT NULL DEFAULT 'LIST',
    "pinned" bigint NOT NULL DEFAULT 1,
    "shared" bigint NOT NULL DEFAULT 1,
    "ownerId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("layout" IN ('LIST', 'BOARD'))
);

CREATE TABLE "AnalyticsSnapshot" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "day" bigint NOT NULL,
    "data" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "CycleSnapshot" (
    "cycleId" text NOT NULL,
    "day" bigint NOT NULL,
    "scopePoints" bigint NOT NULL DEFAULT 0,
    "scopeIssues" bigint NOT NULL DEFAULT 0,
    "donePoints" bigint NOT NULL DEFAULT 0,
    "doneIssues" bigint NOT NULL DEFAULT 0,
    "startedIssues" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("cycleId", "day")
);

CREATE TABLE "MutationReceipt" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "clientMutationId" text NOT NULL,
    "issueId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ToolIdempotencyKey" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "tool" text NOT NULL,
    "key" text NOT NULL,
    "argsHash" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending',
    "result" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "expiresAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "AgentRun" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "userId" text NOT NULL,
    "status" text NOT NULL DEFAULT 'open',
    "ops" text NOT NULL,
    "report" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "closedAt" bigint,
    "undoneAt" bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "IssueDeletion" (
    "issueId" text NOT NULL,
    "teamId" text NOT NULL,
    "deletedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "deletedById" text,
    "wasArchived" bigint NOT NULL DEFAULT 0,
    "snapshot" text,
    "purgedAt" bigint,
    PRIMARY KEY ("issueId")
);

CREATE TABLE "ApiKey" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "keyHash" text NOT NULL,
    "prefix" text NOT NULL,
    "role" text NOT NULL DEFAULT 'MEMBER',
    "createdById" text NOT NULL,
    "lastUsedAt" bigint,
    "revokedAt" bigint,
    "oauthAppId" text,
    "expiresAt" bigint,
    "refreshTokenHash" text,
    "refreshExpiresAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "scopes" text NOT NULL DEFAULT '["*"]',
    PRIMARY KEY ("id"),
    UNIQUE ("refreshTokenHash"),
    CHECK ("role" IN ('OWNER', 'ADMIN', 'MEMBER', 'GUEST'))
);

CREATE TABLE "Webhook" (
    "label" text,
    "resourceTypes" text NOT NULL DEFAULT '[]',
    "updatedAt" bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "url" text NOT NULL,
    "secret" text NOT NULL,
    "events" text NOT NULL,
    "format" text NOT NULL DEFAULT 'verk',
    "createdById" text NOT NULL,
    "disabledAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ProjectUpdate" (
    "archivedAt" bigint,
    "editedAt" bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "projectId" text NOT NULL,
    "authorId" text NOT NULL,
    "body" text NOT NULL,
    "health" text NOT NULL DEFAULT 'ON_TRACK',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("health" IN ('ON_TRACK', 'AT_RISK', 'OFF_TRACK'))
);

CREATE TABLE "IssueTemplateLabel" (
    "templateId" text NOT NULL,
    "labelId" text NOT NULL,
    "position" bigint NOT NULL,
    PRIMARY KEY ("templateId", "labelId")
);

CREATE TABLE "IssueTemplate" (
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "title" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "priority" text NOT NULL DEFAULT 'NONE',
    "estimate" text NOT NULL DEFAULT 'NONE',
    "labelId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
    CHECK ("estimate" IN ('NONE', 'XS', 'S', 'M', 'L', 'XL', 'XXL', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'EIGHT', 'SIXTEEN', 'THIRTEEN'))
);

CREATE TABLE "IssueActivity" (
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "actorId" text NOT NULL,
    "field" text NOT NULL,
    "fromValue" text NOT NULL DEFAULT '',
    "toValue" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "Document" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL DEFAULT '',
    "updatedById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "projectId" text,
    "initiativeId" text,
    "workspaceId" text,
    "spaceId" text,
    "parentId" text,
    "slug" text,
    "position" double precision NOT NULL DEFAULT 0,
    "ownerId" text,
    "lifecycle" text NOT NULL DEFAULT 'DRAFT',
    "reviewIntervalDays" bigint,
    "reviewDueAt" bigint,
    "currentRevisionId" text,
    "approvedRevisionId" text,
    "revision" bigint NOT NULL DEFAULT 0,
    "archivedAt" bigint,
    "inheritAccess" bigint NOT NULL DEFAULT 1,
    "collabState" bytea,
    "collabEpoch" bigint,
    PRIMARY KEY ("id"),
    CHECK ("lifecycle" IN ('DRAFT', 'IN_REVIEW', 'APPROVED', 'DEPRECATED', 'ARCHIVED'))
);

CREATE TABLE "DocumentRevision" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "title" text NOT NULL,
    "body" text NOT NULL,
    "authorId" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "revisionNumber" bigint NOT NULL DEFAULT 0,
    "contentHash" text,
    "kind" text NOT NULL DEFAULT 'AUTOSAVE',
    "changeSource" text NOT NULL DEFAULT 'WEB',
    "changeSummary" text,
    PRIMARY KEY ("id"),
    CHECK ("kind" IN ('AUTOSAVE', 'CHECKPOINT', 'REVIEW', 'PUBLISH', 'RESTORE', 'AGENT_PROPOSAL')),
    CHECK ("changeSource" IN ('WEB', 'API', 'MCP', 'IMPORT', 'RESTORE', 'AGENT', 'COLLABORATION'))
);

CREATE TABLE "DocumentReview" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "revisionId" text NOT NULL,
    "status" text NOT NULL DEFAULT 'PENDING',
    "requestedById" text NOT NULL,
    "reviewerIds" text NOT NULL DEFAULT '[]',
    "note" text,
    "decidedById" text,
    "decidedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'))
);

CREATE TABLE "DocumentShareLink" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "tokenHash" text NOT NULL,
    "tokenPrefix" text NOT NULL,
    "scope" text NOT NULL DEFAULT 'VIEW',
    "passcodeHash" text,
    "expiresAt" bigint,
    "revokedAt" bigint,
    "createdById" text NOT NULL,
    "accessCount" bigint NOT NULL DEFAULT 0,
    "lastAccessAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash")
);

CREATE TABLE "Customer" (
    "archivedAt" bigint,
    "domains" text NOT NULL DEFAULT '[]',
    "externalIds" text NOT NULL DEFAULT '[]',
    "size" bigint,
    "logoUrl" text,
    "status" text NOT NULL DEFAULT 'active',
    "ownerId" text,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "domain" text NOT NULL DEFAULT '',
    "tier" text NOT NULL DEFAULT '',
    "arr" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "CustomerContact" (
    "id" text NOT NULL,
    "customerId" text NOT NULL,
    "name" text NOT NULL,
    "email" text NOT NULL,
    "title" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "CustomerRequestUpdate" (
    "withdrawnAt" bigint,
    "replacesId" text,
    "id" text NOT NULL,
    "requestId" text NOT NULL,
    "authorId" text,
    "status" text NOT NULL,
    "body" text NOT NULL,
    "published" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("replacesId")
);

CREATE TABLE "CustomerRequest" (
    "archivedAt" bigint,
    "creatorId" text,
    "detachedIssueId" text,
    "contactId" text,
    "projectId" text,
    "priority" text NOT NULL DEFAULT 'NONE',
    "status" text NOT NULL DEFAULT 'OPEN',
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "revision" bigint NOT NULL DEFAULT 0,
    "shareDigest" text,
    "shareExpiresAt" bigint,
    "id" text NOT NULL,
    "customerId" text NOT NULL,
    "issueId" text,
    "body" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatesEnabled" bigint NOT NULL DEFAULT 1,
    PRIMARY KEY ("id"),
    UNIQUE ("shareDigest"),
    CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
    CHECK("updatesEnabled" IN (0,1))
);

CREATE TABLE "IssueLink" (
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "kind" text NOT NULL,
    "url" text NOT NULL,
    "title" text NOT NULL DEFAULT '',
    "description" text NOT NULL DEFAULT '',
    "checkName" text NOT NULL DEFAULT '',
    "checkStatus" text NOT NULL DEFAULT '',
    "checkUrl" text NOT NULL DEFAULT '',
    "deployEnvironment" text NOT NULL DEFAULT '',
    "deployStatus" text NOT NULL DEFAULT '',
    "deployUrl" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "Pipeline" (
    "type" text NOT NULL DEFAULT 'scheduled',
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "defaultOwnerId" text,
    "intervalDays" bigint,
    "nextReleaseAt" bigint,
    "environment" text,
    "production" bigint NOT NULL DEFAULT 0,
    "autoNotes" bigint NOT NULL DEFAULT 0,
    "rollover" bigint NOT NULL DEFAULT 0,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('continuous', 'scheduled'))
);

CREATE TABLE "Release" (
    "rolloverPending" bigint NOT NULL DEFAULT 0,
    "ownerId" text,
    "creatorId" text,
    "description" text NOT NULL DEFAULT '',
    "version" text,
    "commitSha" text,
    "startDate" bigint,
    "startedAt" bigint,
    "completedAt" bigint,
    "canceledAt" bigint,
    "archivedAt" bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "revision" bigint NOT NULL DEFAULT 0,
    "deliveryKey" text,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "pipelineId" text,
    "stageId" text,
    "name" text NOT NULL,
    "targetDate" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ReleaseDelivery" (
    "id" text NOT NULL,
    "pipelineId" text NOT NULL,
    "releaseId" text,
    "provider" text NOT NULL,
    "repository" text NOT NULL,
    "environment" text NOT NULL,
    "eventId" text NOT NULL,
    "commitSha" text NOT NULL,
    "status" text NOT NULL,
    "outcome" text NOT NULL,
    "occurredAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ReleaseNote" (
    "id" text NOT NULL,
    "title" text NOT NULL,
    "content" text NOT NULL,
    "pipelineId" text NOT NULL,
    "authorId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "archivedAt" bigint,
    "revision" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id")
);

CREATE TABLE "ReleaseNoteEntry" (
    "releaseId" text NOT NULL,
    "noteId" text NOT NULL,
    "position" bigint NOT NULL,
    PRIMARY KEY ("releaseId", "noteId")
);

CREATE TABLE "ReleaseHistory" (
    "id" text NOT NULL,
    "releaseId" text NOT NULL,
    "actorId" text,
    "action" text NOT NULL,
    "entries" text NOT NULL,
    "deliveryId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "PipelineStage" (
    "type" text NOT NULL DEFAULT 'planned',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "pipelineId" text,
    "name" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('planned', 'started', 'completed', 'canceled'))
);

CREATE TABLE "IssueRelease" (
    "issueId" text NOT NULL,
    "releaseId" text NOT NULL,
    "stageId" text,
    PRIMARY KEY ("issueId", "releaseId")
);

CREATE TABLE "SavedInsight" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "filterJson" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "StatusRule" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    "fromStatus" text NOT NULL,
    "setAssigneeId" text,
    "addLabelId" text,
    "setPriority" text,
    "setCycleId" text,
    "commentBody" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("fromStatus" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED')),
    CHECK ("setPriority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW'))
);

CREATE TABLE "IssuePresence" (
    "issueId" text NOT NULL,
    "userId" text NOT NULL,
    "seenAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("issueId", "userId")
);

CREATE TABLE "TriageRule" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    "titleContains" text NOT NULL DEFAULT '',
    "priority" text,
    "labelId" text,
    "setAssigneeId" text,
    "setStatus" text,
    "addLabelId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("priority" IN ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW')),
    CHECK ("setStatus" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'))
);

CREATE TABLE "DocumentComment" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "authorId" text NOT NULL,
    "body" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "parentId" text,
    "resolvedAt" bigint,
    "resolvedById" text,
    "anchor" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "KnowledgeSpace" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "visibility" text NOT NULL DEFAULT 'WORKSPACE',
    "defaultCapability" text NOT NULL DEFAULT 'VIEW',
    "reviewIntervalDays" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("visibility" IN ('WORKSPACE', 'RESTRICTED')),
    CHECK ("defaultCapability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE'))
);

CREATE TABLE "DocumentView" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "userId" text NOT NULL,
    "viewedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "DocumentAsset" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "workspaceId" text,
    "name" text NOT NULL,
    "contentType" text NOT NULL,
    "size" bigint NOT NULL,
    "url" text NOT NULL,
    "contentHash" text NOT NULL,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "DocumentLink" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "kind" text NOT NULL,
    "projectId" text,
    "initiativeId" text,
    "issueId" text,
    "milestoneId" text,
    "phaseId" text,
    "canonicalPin" bigint NOT NULL DEFAULT 0,
    "pinnedById" text,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("kind" IN ('PROJECT', 'INITIATIVE', 'PHASE', 'ISSUE', 'MILESTONE')),
    CHECK ((("projectId" IS NOT NULL)::int + ("initiativeId" IS NOT NULL)::int + ("issueId" IS NOT NULL)::int + ("milestoneId" IS NOT NULL)::int + ("phaseId" IS NOT NULL)::int) = 1)
);

CREATE TABLE "ProjectPhase" (
    "id" text NOT NULL,
    "projectId" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "slug" text NOT NULL,
    "goal" text NOT NULL DEFAULT '',
    "ownerId" text,
    "status" text NOT NULL DEFAULT 'PLANNED',
    "startDate" bigint,
    "endDate" bigint,
    "position" bigint NOT NULL DEFAULT 0,
    "revision" bigint NOT NULL DEFAULT 0,
    "templateOrigin" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED'))
);

CREATE TABLE "PhaseRequirement" (
    "id" text NOT NULL,
    "phaseId" text NOT NULL,
    "type" text NOT NULL,
    "issueId" text,
    "milestoneId" text,
    "documentId" text,
    "documentRevisionId" text,
    "dependsOnPhaseId" text,
    "approverId" text,
    "label" text NOT NULL DEFAULT '',
    "satisfiedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    CHECK ("type" IN ('ISSUE', 'FEATURE', 'MILESTONE', 'DOCUMENT', 'DEPENDENCY', 'EVIDENCE', 'APPROVAL')),
    CHECK ((("issueId" IS NOT NULL)::int + ("milestoneId" IS NOT NULL)::int + ("documentId" IS NOT NULL)::int + ("dependsOnPhaseId" IS NOT NULL)::int + ("approverId" IS NOT NULL)::int + ("type" = 'EVIDENCE')::int) = 1)
);

CREATE TABLE "PhaseApproval" (
    "id" text NOT NULL,
    "phaseId" text NOT NULL,
    "kind" text NOT NULL,
    "approverId" text NOT NULL,
    "approvedAt" bigint,
    "note" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ContextSnapshot" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "kind" text NOT NULL,
    "targetId" text NOT NULL,
    "createdById" text,
    "serviceAccountId" text,
    "agentClaimIssueId" text,
    "tokenBudget" bigint NOT NULL DEFAULT 32000,
    "tokenEstimate" bigint NOT NULL DEFAULT 0,
    "contentHash" text NOT NULL,
    "manifest" text NOT NULL,
    "markdown" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ContextSnapshotItem" (
    "id" text NOT NULL,
    "snapshotId" text NOT NULL,
    "rank" bigint NOT NULL,
    "sourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    "revisionId" text,
    "contentHash" text,
    "reason" text NOT NULL,
    "freshness" bigint,
    "tokenEstimate" bigint NOT NULL,
    "elided" bigint NOT NULL DEFAULT 0,
    "content" text,
    "sourceUrl" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "PhaseBaseline" (
    "id" text NOT NULL,
    "phaseId" text NOT NULL,
    "kind" text NOT NULL,
    "snapshot" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "PhaseTemplate" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "phases" text NOT NULL,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "PageTemplate" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "markdown" text NOT NULL,
    "createdById" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "Favorite" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "teamId" text NOT NULL,
    "kind" text NOT NULL,
    "targetId" text NOT NULL,
    "folder" text,
    "position" double precision NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "RateLimitBucket" (
    "key" text NOT NULL,
    "count" bigint NOT NULL DEFAULT 0,
    "resetAt" bigint NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE "SamlSeen" (
    "key" text NOT NULL,
    "value" text NOT NULL DEFAULT '',
    "expiresAt" bigint NOT NULL,
    PRIMARY KEY ("key")
);

CREATE TABLE "AuditLog" (
    sequence_no bigint GENERATED ALWAYS AS IDENTITY,
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "actorId" text,
    "actorLabel" text NOT NULL DEFAULT '',
    "action" text NOT NULL,
    "targetType" text NOT NULL DEFAULT '',
    "targetId" text,
    "summary" text NOT NULL DEFAULT '',
    "metadata" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "NotificationPreference" (
    "userId" text NOT NULL,
    "mutedTypes" text NOT NULL,
    "emailMuted" text NOT NULL DEFAULT '[]',
    "browserMuted" text NOT NULL DEFAULT '[]',
    "updatedAt" bigint NOT NULL,
    "emailMode" text NOT NULL DEFAULT 'off',
    PRIMARY KEY ("userId"),
    CHECK ("emailMode" IN ('off','immediate','daily'))
);

CREATE TABLE "IssueDraft" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "userId" text NOT NULL,
    "title" text NOT NULL DEFAULT '',
    "fields" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "contextKey" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "PendingUpload" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "userId" text NOT NULL,
    "url" text NOT NULL,
    "name" text NOT NULL,
    "size" bigint NOT NULL,
    "contentType" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("url")
);

CREATE TABLE "Automation" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "enabled" bigint NOT NULL DEFAULT 1,
    "trigger" text NOT NULL,
    "conditions" text,
    "actions" text NOT NULL,
    "position" bigint NOT NULL DEFAULT 0,
    "runCount" bigint NOT NULL DEFAULT 0,
    "lastRunAt" bigint,
    "version" bigint NOT NULL DEFAULT 1,
    "schedule" text,
    "createdById" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "AutomationRun" (
    "id" text NOT NULL,
    "automationId" text NOT NULL,
    "teamId" text NOT NULL,
    "issueId" text,
    "eventId" text,
    "slot" text,
    "trigger" text NOT NULL,
    "status" text NOT NULL,
    "depth" bigint NOT NULL DEFAULT 0,
    "outcome" text,
    "error" text,
    "durationMs" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "TwoFactor" (
    "userId" text NOT NULL,
    "secret" text NOT NULL,
    "recoveryHashes" text NOT NULL,
    "lastStep" bigint NOT NULL DEFAULT 0,
    "enabledAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("userId")
);

CREATE TABLE "OAuthApp" (
    "id" text NOT NULL,
    "teamId" text,
    "isDynamic" bigint NOT NULL DEFAULT 0,
    "name" text NOT NULL,
    "clientId" text NOT NULL,
    "clientSecretHash" text,
    "redirectUris" text NOT NULL,
    "grantTypes" text NOT NULL DEFAULT '["authorization_code", "refresh_token"]',
    "responseTypes" text NOT NULL DEFAULT '["code"]',
    "tokenEndpointAuthMethod" text NOT NULL DEFAULT 'none',
    "lastUsedAt" bigint,
    "createdById" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("clientId")
);

CREATE TABLE "OAuthCode" (
    "codeHash" text NOT NULL,
    "appId" text NOT NULL,
    "userId" text NOT NULL,
    "redirectUri" text NOT NULL,
    "codeChallenge" text NOT NULL,
    "scope" text NOT NULL,
    "teamId" text,
    "expiresAt" bigint NOT NULL,
    PRIMARY KEY ("codeHash")
);

CREATE TABLE "WebhookDelivery" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "webhookId" text NOT NULL,
    "event" text NOT NULL,
    "body" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending',
    "attempts" bigint NOT NULL DEFAULT 0,
    "lastCode" bigint,
    "lastError" text,
    "nextAttemptAt" bigint,
    "deliveredAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "eventId" text,
    "linearEvent" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "AskLink" (
    "teamId" text NOT NULL,
    "tokenHash" text NOT NULL,
    "prefix" text NOT NULL,
    "enabled" bigint NOT NULL DEFAULT 1,
    "heading" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "rotatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("teamId"),
    UNIQUE ("tokenHash")
);

CREATE TABLE "InsightReport" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "ownerId" text,
    "name" text NOT NULL,
    "measure" text NOT NULL,
    "dimension" text NOT NULL,
    "filter" text NOT NULL DEFAULT '',
    "shared" bigint NOT NULL DEFAULT 1,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "Passkey" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "credentialId" text NOT NULL,
    "publicKey" text NOT NULL,
    "counter" bigint NOT NULL DEFAULT 0,
    "transports" text NOT NULL,
    "deviceType" text NOT NULL DEFAULT '',
    "backedUp" bigint NOT NULL DEFAULT 0,
    "name" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "lastUsedAt" bigint,
    "webauthnVersion" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id"),
    UNIQUE ("credentialId")
);

CREATE TABLE "AgentClaim" (
    "issueId" text NOT NULL,
    "teamId" text NOT NULL,
    "agentUserId" text NOT NULL,
    "state" text NOT NULL DEFAULT 'active',
    "leaseExpiresAt" bigint NOT NULL,
    "note" text NOT NULL DEFAULT '',
    "resultUrl" text NOT NULL DEFAULT '',
    "contextSnapshotId" text,
    "result" text,
    "claimedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("issueId")
);

CREATE TABLE "IssueReader" (
    "issueId" text NOT NULL,
    "userId" text NOT NULL,
    PRIMARY KEY ("issueId", "userId")
);

CREATE TABLE "CycleCapacity" (
    "id" text NOT NULL,
    "cycleId" text NOT NULL,
    "userId" text NOT NULL,
    "points" bigint NOT NULL DEFAULT 0,
    "daysOff" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id")
);

CREATE TABLE "CycleScopeEvent" (
    sequence_no bigint GENERATED ALWAYS AS IDENTITY,
    "id" text NOT NULL,
    "cycleId" text NOT NULL,
    "teamId" text NOT NULL,
    "issueId" text NOT NULL,
    "issueNumber" bigint NOT NULL,
    "kind" text NOT NULL,
    "at" bigint NOT NULL,
    "estimate" text,
    "previousEstimate" text,
    "status" text,
    "assigneeId" text,
    "reason" text,
    "advanceId" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "CycleRollover" (
    "id" text NOT NULL,
    "sourceCycleId" text NOT NULL,
    "targetCycleId" text NOT NULL,
    "teamId" text NOT NULL,
    "kind" text NOT NULL,
    "policy" text NOT NULL,
    "at" bigint NOT NULL,
    "carriedIssueIds" text NOT NULL,
    "droppedIssueIds" text NOT NULL,
    "closedIssueIds" text NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("sourceCycleId")
);

CREATE TABLE "ProjectTeam" (
    "projectId" text NOT NULL,
    "teamId" text NOT NULL,
    PRIMARY KEY ("projectId", "teamId")
);

CREATE TABLE "KeyResult" (
    "id" text NOT NULL,
    "initiativeId" text NOT NULL,
    "name" text NOT NULL,
    "target" bigint NOT NULL,
    "current" bigint NOT NULL DEFAULT 0,
    "unit" text NOT NULL DEFAULT '',
    PRIMARY KEY ("id")
);

CREATE TABLE "Dashboard" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "ownerId" text,
    "name" text NOT NULL,
    "shared" bigint NOT NULL DEFAULT 1,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "DashboardWidget" (
    "id" text NOT NULL,
    "dashboardId" text NOT NULL,
    "kind" text NOT NULL,
    "title" text NOT NULL DEFAULT '',
    "insightReportId" text,
    "body" text NOT NULL DEFAULT '',
    "position" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id")
);

CREATE TABLE "AskForm" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "tokenHash" text NOT NULL,
    "prefix" text NOT NULL,
    "enabled" bigint NOT NULL DEFAULT 1,
    "heading" text NOT NULL DEFAULT '',
    "fields" text NOT NULL,
    "showIf" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash")
);

CREATE TABLE "DomainEvent" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "type" text NOT NULL,
    "schemaVersion" bigint NOT NULL DEFAULT 1,
    "actorId" text,
    "resourceType" text NOT NULL,
    "resourceId" text,
    "payload" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "EventHandlerRun" (
    "id" text NOT NULL,
    "eventId" text NOT NULL,
    "teamId" text NOT NULL,
    "type" text NOT NULL,
    "handler" text NOT NULL,
    "ok" bigint NOT NULL,
    "durationMs" bigint NOT NULL,
    "error" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "TrackedSession" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "userAgent" text NOT NULL DEFAULT '',
    "browser" text NOT NULL DEFAULT '',
    "os" text NOT NULL DEFAULT '',
    "deviceType" text NOT NULL DEFAULT '',
    "ip" text NOT NULL DEFAULT '',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "lastSeenAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "expiresAt" bigint NOT NULL,
    "revokedAt" bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "SearchDocument" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "kind" text NOT NULL,
    "resourceId" text NOT NULL,
    "issueId" text,
    "issueNumber" bigint,
    "projectId" text,
    "creatorId" text,
    "assigneeId" text,
    "isRestricted" bigint NOT NULL DEFAULT 0,
    "title" text NOT NULL,
    "body" text NOT NULL DEFAULT '',
    "archivedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    "searchVector" text,
    "embedding" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "BackgroundJob" (
    "id" text NOT NULL,
    "teamId" text,
    "workspaceId" text,
    "kind" text NOT NULL,
    "payload" text NOT NULL,
    "status" text NOT NULL DEFAULT 'queued',
    "runAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "attempts" bigint NOT NULL DEFAULT 0,
    "maxAttempts" bigint NOT NULL DEFAULT 8,
    "lockedAt" bigint,
    "lockedBy" text,
    "lastError" text,
    "dedupeKey" text,
    "completedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("dedupeKey")
);

CREATE TABLE "ImportRun" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "source" text NOT NULL DEFAULT 'csv',
    "status" text NOT NULL DEFAULT 'queued',
    "stage" text NOT NULL DEFAULT 'plan',
    "cursor" text,
    "counts" text,
    "report" text,
    "error" text,
    "requestedById" text NOT NULL,
    "startedAt" bigint,
    "finishedAt" bigint,
    "lockedAt" bigint,
    "lockedBy" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportMapping" (
    "id" text NOT NULL,
    "runId" text NOT NULL,
    "sourceId" text NOT NULL,
    "targetType" text NOT NULL,
    "targetId" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "SourceMapping" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "source" text NOT NULL,
    "resourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    "targetId" text NOT NULL,
    "sourceUpdatedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "ExternalIdentity" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "source" text NOT NULL,
    "sourceId" text NOT NULL,
    "name" text,
    "email" text,
    "userId" text,
    "matchedAt" bigint,
    "matchedById" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "SourceMappingAlias" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "source" text NOT NULL,
    "resourceType" text NOT NULL,
    "sourceId" text NOT NULL,
    "formerTargetId" text NOT NULL,
    "supersededAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportManifest" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "source" text NOT NULL,
    "sourceWorkspaceId" text NOT NULL,
    "sourceTeamId" text NOT NULL,
    "resourceType" text NOT NULL,
    "version" bigint NOT NULL,
    "runId" text NOT NULL,
    "manifest" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "DeferredEdge" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "source" text NOT NULL,
    "fromIdentifier" text NOT NULL,
    "type" text NOT NULL,
    "toIdentifier" text NOT NULL,
    "teamId" text NOT NULL,
    "runId" text NOT NULL,
    "attempts" bigint NOT NULL DEFAULT 0,
    "resolvedAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportCheckpoint" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "runId" text NOT NULL,
    "streams" text,
    "checkedAt" bigint NOT NULL,
    "sourceIssues" bigint NOT NULL,
    "imported" bigint NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ProjectInitiative" (
    "id" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "sortOrder" double precision NOT NULL DEFAULT 0,
    "projectId" text NOT NULL,
    "initiativeId" text NOT NULL,
    PRIMARY KEY ("projectId", "initiativeId"),
    UNIQUE ("id")
);

CREATE TABLE "WorkspaceApiKey" (
    "id" text NOT NULL,
    "membershipId" text NOT NULL,
    "name" text NOT NULL,
    "prefix" text NOT NULL,
    "keyHash" text NOT NULL,
    "readOnly" bigint NOT NULL DEFAULT 1,
    "allowedTeamIds" text NOT NULL DEFAULT '[]',
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "lastUsedAt" bigint,
    "revokedAt" bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("keyHash")
);

CREATE TABLE "IssueStateHistory" (
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "stateId" text,
    "name" text NOT NULL,
    "type" text NOT NULL,
    "startedAt" bigint NOT NULL,
    "endedAt" bigint,
    "sourceId" text NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "ProjectFile" (
    "id" text NOT NULL,
    "projectId" text NOT NULL,
    "sourceId" text NOT NULL,
    "name" text NOT NULL,
    "url" text NOT NULL,
    "contentHash" text,
    "size" bigint,
    "contentType" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportException" (
    "revision" bigint NOT NULL DEFAULT 0,
    "resolvedAt" bigint,
    "replayRequestedAt" bigint,
    "detail" text,
    "id" text NOT NULL,
    "runId" text NOT NULL,
    "stage" text NOT NULL,
    "fingerprint" text NOT NULL,
    "message" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportExceptionReview" (
    "id" text NOT NULL,
    "exceptionId" text NOT NULL,
    "revision" bigint NOT NULL,
    "reviewerId" text NOT NULL,
    "resolved" bigint NOT NULL,
    "note" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "Reminder" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "issueId" text NOT NULL,
    "note" text NOT NULL DEFAULT '',
    "remindAt" bigint NOT NULL,
    "revision" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "RecurringIssue" (
    "id" text NOT NULL,
    "issueId" text NOT NULL,
    "userId" text NOT NULL,
    "frequency" text NOT NULL,
    "every" bigint NOT NULL DEFAULT 1,
    "anchor" bigint NOT NULL,
    "timeZone" text NOT NULL,
    "nextAt" bigint NOT NULL,
    "endsAt" bigint,
    "paused" boolean NOT NULL DEFAULT false,
    "revision" bigint NOT NULL DEFAULT 0,
    "lastIssueId" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("issueId"),
    CHECK ("frequency" IN ('DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'))
);

CREATE TABLE "LinearExportRun" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "workspaceId" text,
    "userId" text NOT NULL,
    "status" text NOT NULL DEFAULT 'queued',
    "includeArchived" bigint NOT NULL DEFAULT 0,
    "phase" text NOT NULL DEFAULT 'issues',
    "afterNumber" bigint NOT NULL DEFAULT 0,
    "afterId" text,
    "nextPart" bigint NOT NULL DEFAULT 1,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "expiresAt" bigint NOT NULL,
    "finishedAt" bigint,
    "error" text,
    PRIMARY KEY ("id")
);

CREATE TABLE "LinearExportPart" (
    "id" text NOT NULL,
    "runId" text NOT NULL,
    "number" bigint NOT NULL,
    "phase" text NOT NULL,
    "url" text NOT NULL,
    "sha256" text NOT NULL,
    "size" bigint NOT NULL,
    "issueIds" text NOT NULL,
    "documentIds" text NOT NULL,
    "projectIds" text NOT NULL,
    "summary" text NOT NULL,
    PRIMARY KEY ("id")
);

CREATE TABLE "ReconciliationItem" (
    "id" text NOT NULL,
    "runId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "source" text NOT NULL,
    "sourceId" text NOT NULL,
    "disposition" text NOT NULL,
    "detail" text,
    "decision" text,
    "decidedById" text,
    "decidedAt" bigint,
    "localSnapshot" text,
    "note" text,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ImportCutoverDecision" (
    "id" text NOT NULL,
    "checkpointId" text NOT NULL,
    "revision" bigint NOT NULL,
    "approved" bigint NOT NULL,
    "reviewerId" text NOT NULL,
    "note" text NOT NULL,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    PRIMARY KEY ("id")
);

CREATE TABLE "ResetDelivery" (
    "id" text NOT NULL,
    "tokenHash" text NOT NULL,
    "payload" text NOT NULL,
    "nextAttempt" bigint NOT NULL,
    "attempts" bigint NOT NULL DEFAULT 0,
    PRIMARY KEY ("id"),
    UNIQUE ("tokenHash")
);

CREATE TABLE "KnowledgeSpaceGrant" (
    "id" text NOT NULL,
    "spaceId" text NOT NULL,
    "subjectType" text NOT NULL,
    "subjectId" text NOT NULL,
    "capability" text NOT NULL DEFAULT 'VIEW',
    "grantedById" text NOT NULL,
    "expiresAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "workspaceId" text,
    PRIMARY KEY ("id"),
    CHECK ("subjectType" IN ('USER', 'TEAM', 'SERVICE_ACCOUNT')),
    CHECK ("capability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE'))
);

CREATE TABLE "DocumentGrant" (
    "id" text NOT NULL,
    "documentId" text NOT NULL,
    "subjectType" text NOT NULL,
    "subjectId" text NOT NULL,
    "capability" text NOT NULL DEFAULT 'VIEW',
    "grantedById" text NOT NULL,
    "expiresAt" bigint,
    "createdAt" bigint NOT NULL DEFAULT (extract(epoch FROM clock_timestamp()) * 1000)::bigint,
    "workspaceId" text,
    PRIMARY KEY ("id"),
    CHECK ("subjectType" IN ('USER', 'TEAM', 'SERVICE_ACCOUNT')),
    CHECK ("capability" IN ('VIEW', 'COMMENT', 'EDIT', 'MANAGE'))
);

CREATE TABLE "WebauthnUser" (
    "userId" text NOT NULL,
    "handle" text NOT NULL,
    PRIMARY KEY ("userId"),
    UNIQUE ("handle")
);

CREATE TABLE "AuthCeremony" (
    "digest" text NOT NULL,
    "kind" text NOT NULL,
    "userId" text,
    "state" text NOT NULL,
    "expiresAt" bigint NOT NULL,
    PRIMARY KEY ("digest"),
    CHECK (kind IN ('register','login','oidc','github','google','saml'))
);

CREATE TABLE "EffectReceipt" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "effectKind" text NOT NULL,
    "dedupeKey" text NOT NULL,
    "status" text NOT NULL DEFAULT 'completed',
    "payloadJson" text NOT NULL DEFAULT '{}',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "effectKind", "dedupeKey"),
    CHECK ("status" IN ('pending', 'completed', 'failed'))
);

CREATE TABLE "OutboundDelivery" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "channel" text NOT NULL,
    "recipient" text NOT NULL,
    "dedupeKey" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending',
    "attempts" bigint NOT NULL DEFAULT 0,
    "nextAttemptAt" bigint,
    "lastError" text,
    "payloadJson" text NOT NULL DEFAULT '{}',
    "deliveredAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "channel", "dedupeKey"),
    CHECK ("channel" IN ('mail', 'digest', 'webhook', 'notification', 'connector')),
    CHECK ("status" IN ('pending', 'sending', 'sent', 'failed', 'suppressed')),
    CHECK ("attempts" >= 0)
);

CREATE TABLE "ExternalEntityMap" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "provider" text NOT NULL,
    "entityKind" text NOT NULL,
    "externalId" text NOT NULL,
    "localId" text NOT NULL,
    "metadataJson" text NOT NULL DEFAULT '{}',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "provider", "entityKind", "externalId")
);

CREATE TABLE "PasskeyHandoff" (
    "tokenHash" text NOT NULL,
    "ceremonyKind" text NOT NULL,
    "userId" text,
    "email" text,
    "returnTo" text NOT NULL DEFAULT '/',
    "consumedAt" bigint,
    "expiresAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("tokenHash"),
    CHECK ("ceremonyKind" IN ('register', 'login'))
);

CREATE TABLE "TeamHierarchy" (
    "teamId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "parentTeamId" text,
    "isPrivate" bigint NOT NULL DEFAULT 0,
    "allowedDomainsJson" text NOT NULL DEFAULT '[]',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("teamId"),
    CHECK ("isPrivate" IN (0, 1)),
    CHECK ("parentTeamId" IS NULL OR "parentTeamId" <> "teamId")
);

CREATE TABLE "WorkspaceLabel" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "name" text NOT NULL,
    "color" text NOT NULL DEFAULT '#6b7280',
    "description" text,
    "retiredAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "name")
);

CREATE TABLE "WorkspaceEntityAlias" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "entityKind" text NOT NULL,
    "oldSlugOrKey" text NOT NULL,
    "targetId" text NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "entityKind", "oldSlugOrKey"),
    CHECK ("entityKind" IN ('workspace', 'team', 'issue', 'project', 'document', 'view'))
);

CREATE TABLE "FavoriteFolder" (
    "id" text NOT NULL,
    "userId" text NOT NULL,
    "teamId" text NOT NULL,
    "name" text NOT NULL,
    "sortOrder" bigint NOT NULL DEFAULT 0,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("userId", "teamId", "name")
);

CREATE TABLE "PersonalTabPreference" (
    "userId" text NOT NULL,
    "teamId" text NOT NULL,
    "tabKey" text NOT NULL,
    "layoutJson" text NOT NULL DEFAULT '{}',
    "filtersJson" text NOT NULL DEFAULT '{}',
    "sortJson" text NOT NULL DEFAULT '{}',
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("userId", "teamId", "tabKey"),
    CHECK ("tabKey" IN ('assigned', 'created', 'subscribed', 'activity'))
);

CREATE TABLE "AskRequest" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "askFormId" text,
    "requesterEmail" text,
    "requesterName" text,
    "statusTokenHash" text NOT NULL,
    "title" text NOT NULL,
    "description" text NOT NULL DEFAULT '',
    "approvalStatus" text NOT NULL DEFAULT 'pending',
    "approvedById" text,
    "issueId" text,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    "emailVerifiedAt" bigint,
    "emailCodeHash" text,
    "emailCodeExpiresAt" bigint,
    PRIMARY KEY ("id"),
    UNIQUE ("statusTokenHash"),
    CHECK ("approvalStatus" IN ('pending', 'approved', 'rejected', 'auto_approved'))
);

CREATE TABLE "AskRequestMessage" (
    sequence_no bigint GENERATED ALWAYS AS IDENTITY,
    "id" text NOT NULL,
    "requestId" text NOT NULL,
    "authorType" text NOT NULL,
    "authorId" text,
    "authorEmail" text,
    "body" text NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("authorType" IN ('requester', 'member'))
);

CREATE TABLE "ExtensionInstallation" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "provider" text NOT NULL,
    "manifestVersion" text NOT NULL DEFAULT '1.0',
    "manifestJson" text NOT NULL DEFAULT '{}',
    "grantedScopesJson" text NOT NULL DEFAULT '[]',
    "status" text NOT NULL DEFAULT 'active',
    "lastHealthCheckAt" bigint,
    "lastHealthError" text,
    "installedById" text,
    "revokedAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "provider"),
    CHECK ("status" IN ('active', 'degraded', 'revoked'))
);

CREATE TABLE "ConnectorDelivery" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "installationId" text NOT NULL,
    "provider" text NOT NULL,
    "externalDeliveryId" text NOT NULL,
    "direction" text NOT NULL,
    "status" text NOT NULL DEFAULT 'pending',
    "attempts" bigint NOT NULL DEFAULT 0,
    "errorSummary" text,
    "payloadJson" text NOT NULL DEFAULT '{}',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "provider", "externalDeliveryId"),
    CHECK ("direction" IN ('inbound', 'outbound')),
    CHECK ("status" IN ('pending', 'processed', 'failed', 'replayed')),
    CHECK ("attempts" >= 0)
);

CREATE TABLE "CodeReview" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "provider" text NOT NULL,
    "repository" text NOT NULL,
    "externalNumber" bigint NOT NULL,
    "headSha" text NOT NULL,
    "baseSha" text NOT NULL,
    "title" text NOT NULL,
    "status" text NOT NULL DEFAULT 'open',
    "checksStatus" text NOT NULL DEFAULT 'pending',
    "issueId" text,
    "diffSummaryJson" text NOT NULL DEFAULT '{}',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "provider", "repository", "externalNumber"),
    CHECK ("provider" IN ('github', 'gitlab', 'local')),
    CHECK ("status" IN ('open', 'approved', 'changes_requested', 'merged', 'closed')),
    CHECK ("checksStatus" IN ('pending', 'passing', 'failing'))
);

CREATE TABLE "CodeReviewThread" (
    "id" text NOT NULL,
    "reviewId" text NOT NULL,
    "filePath" text NOT NULL,
    "lineNumber" bigint NOT NULL,
    "headSha" text NOT NULL,
    "authorId" text,
    "body" text NOT NULL,
    "resolvedAt" bigint,
    "resolvedById" text,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("lineNumber" >= 1)
);

CREATE TABLE "CodeReviewFinding" (
    "id" text NOT NULL,
    "reviewId" text NOT NULL,
    "criterion" text NOT NULL,
    "severity" text NOT NULL,
    "filePath" text NOT NULL,
    "lineNumber" bigint NOT NULL,
    "headSha" text NOT NULL,
    "message" text NOT NULL,
    "status" text NOT NULL DEFAULT 'open',
    "dismissReason" text,
    "decidedById" text,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    "reportedById" text,
    "scanId" text,
    PRIMARY KEY ("id"),
    CHECK ("severity" IN ('info', 'warning', 'error')),
    CHECK ("lineNumber" >= 1),
    CHECK ("status" IN ('open', 'dismissed', 'resolved', 'stale'))
);

CREATE TABLE "SlackIdentityMapping" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "slackTeamId" text NOT NULL,
    "slackUserId" text NOT NULL,
    "slackChannelId" text,
    "userId" text NOT NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "slackTeamId", "slackUserId")
);

CREATE TABLE "WorkspaceAiPolicy" (
    "workspaceId" text NOT NULL,
    "enabled" bigint NOT NULL DEFAULT 0,
    "provider" text NOT NULL DEFAULT 'local',
    "model" text NOT NULL DEFAULT 'deterministic',
    "monthlyBudgetCents" bigint NOT NULL DEFAULT 0,
    "spentCents" bigint NOT NULL DEFAULT 0,
    "reservedCents" bigint NOT NULL DEFAULT 0,
    "allowExternalProviders" bigint NOT NULL DEFAULT 0,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("workspaceId"),
    CHECK ("enabled" IN (0, 1)),
    CHECK ("monthlyBudgetCents" >= 0),
    CHECK ("spentCents" >= 0),
    CHECK ("reservedCents" >= 0),
    CHECK ("allowExternalProviders" IN (0, 1))
);

CREATE TABLE "ModelGatewayRequest" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "actorId" text,
    "purpose" text NOT NULL,
    "provider" text NOT NULL,
    "model" text NOT NULL,
    "estimatedCents" bigint NOT NULL DEFAULT 0,
    "actualCents" bigint NOT NULL DEFAULT 0,
    "status" text NOT NULL DEFAULT 'reserved',
    "evidenceIdsJson" text NOT NULL DEFAULT '[]',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("estimatedCents" >= 0),
    CHECK ("actualCents" >= 0),
    CHECK ("status" IN ('reserved', 'completed', 'failed', 'canceled'))
);

CREATE TABLE "AgentSkillInstall" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "skillName" text NOT NULL,
    "version" text NOT NULL,
    "manifestJson" text NOT NULL DEFAULT '{}',
    "grantedScopesJson" text NOT NULL DEFAULT '[]',
    "installedById" text,
    "expiresAt" bigint,
    "revokedAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "skillName", "version")
);

CREATE TABLE "DelegatedAgentRun" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "issueId" text,
    "skillInstallId" text,
    "actorId" text,
    "status" text NOT NULL DEFAULT 'queued',
    "sandboxDir" text,
    "budgetCents" bigint NOT NULL DEFAULT 0,
    "spentCents" bigint NOT NULL DEFAULT 0,
    "validationPassed" bigint NOT NULL DEFAULT 0,
    "validationLog" text NOT NULL DEFAULT '',
    "evidenceJson" text NOT NULL DEFAULT '[]',
    "decisionById" text,
    "decisionReason" text,
    "decidedAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN ('queued', 'running', 'awaiting_approval', 'approved', 'rejected', 'published', 'failed', 'canceled')),
    CHECK ("budgetCents" >= 0),
    CHECK ("spentCents" >= 0),
    CHECK ("validationPassed" IN (0, 1))
);

CREATE TABLE "WorkspaceEntitlement" (
    "workspaceId" text NOT NULL,
    "enforcementEnabled" bigint NOT NULL DEFAULT 0,
    "planCode" text NOT NULL DEFAULT 'local',
    "maxMembers" bigint,
    "maxTeams" bigint,
    "maxIssues" bigint,
    "maxAiCentsMonthly" bigint,
    "maxStorageBytes" bigint,
    "updatedById" text,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("workspaceId"),
    CHECK ("enforcementEnabled" IN (0, 1)),
    CHECK ("maxMembers" IS NULL OR "maxMembers" >= 1),
    CHECK ("maxTeams" IS NULL OR "maxTeams" >= 1),
    CHECK ("maxIssues" IS NULL OR "maxIssues" >= 1),
    CHECK ("maxAiCentsMonthly" IS NULL OR "maxAiCentsMonthly" >= 0),
    CHECK ("maxStorageBytes" IS NULL OR "maxStorageBytes" >= 0)
);

CREATE TABLE "WorkspaceUsageEvent" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "metric" text NOT NULL,
    "delta" bigint NOT NULL,
    "dedupeKey" text NOT NULL,
    "periodKey" text NOT NULL,
    "actorId" text,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("workspaceId", "metric", "dedupeKey")
);

CREATE TABLE "CodeReviewRevision" (
    "reviewId" text NOT NULL,
    "headSha" text NOT NULL,
    "baseSha" text NOT NULL,
    "diffSummaryJson" text NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("reviewId", "headSha")
);

CREATE TABLE "CodeReviewScan" (
    "id" text NOT NULL,
    "reviewId" text NOT NULL,
    "headSha" text NOT NULL,
    "engine" text NOT NULL,
    "actorId" text,
    "addedLines" bigint NOT NULL,
    "findingCount" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("reviewId", "headSha", "engine"),
    CHECK("addedLines" >= 0),
    CHECK("findingCount" >= 0)
);

CREATE TABLE "TriagePolicy" (
    "teamId" text NOT NULL,
    "policy" text NOT NULL,
    "revision" bigint NOT NULL DEFAULT 1,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("teamId"),
    CHECK(policy IS JSON)
);

CREATE TABLE "IssueLifecyclePolicy" (
    "teamId" text NOT NULL,
    "closeDays" bigint,
    "archiveDays" bigint,
    "revision" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("teamId"),
    CHECK("closeDays" BETWEEN 1 AND 3650),
    CHECK("archiveDays" BETWEEN 1 AND 3650)
);

CREATE TABLE "DashboardSubscription" (
    "dashboardId" text NOT NULL,
    "userId" text NOT NULL,
    "cadence" text NOT NULL,
    "nextAt" bigint NOT NULL,
    PRIMARY KEY ("dashboardId", "userId"),
    CHECK(cadence IN ('daily','weekly'))
);

CREATE TABLE "DashboardDigest" (
    "dashboardId" text NOT NULL,
    "userId" text NOT NULL,
    "dueAt" bigint NOT NULL,
    "notificationId" text,
    PRIMARY KEY ("dashboardId", "userId", "dueAt")
);

CREATE TABLE "ReleaseDeployment" (
    "id" text NOT NULL,
    "teamId" text NOT NULL,
    "releaseId" text NOT NULL,
    "deliveryId" text NOT NULL,
    "sequence" bigint NOT NULL,
    "commitSha" text NOT NULL,
    "stageId" text NOT NULL,
    "status" text NOT NULL,
    "actorId" text,
    "applied" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    UNIQUE ("teamId", "releaseId", "sequence"),
    UNIQUE ("teamId", "releaseId", "deliveryId"),
    CHECK(sequence>0),
    CHECK(status IN ('started','failed','succeeded','rollback')),
    CHECK(applied IN (0,1))
);

CREATE TABLE "TeamInviteDelegate" (
    "teamId" text NOT NULL,
    "userId" text NOT NULL,
    "grantedById" text,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("teamId", "userId")
);

CREATE TABLE "LinearIssueSource" (
    "teamId" text NOT NULL,
    "sourceId" text NOT NULL,
    "sourceTeamId" text NOT NULL,
    "issueId" text NOT NULL,
    "sourceUpdatedAt" bigint NOT NULL,
    "localRevision" bigint NOT NULL,
    "identifier" text,
    "creatorJson" text,
    "assigneeJson" text,
    "parentSourceId" text,
    "parentPending" bigint NOT NULL,
    "trashed" bigint NOT NULL,
    PRIMARY KEY ("teamId", "sourceId"),
    UNIQUE ("issueId"),
    CHECK("parentPending" IN (0,1)),
    CHECK(trashed IN (0,1))
);

CREATE TABLE "ImportNotice" (
    "runId" text NOT NULL,
    "sourceId" text NOT NULL,
    "reason" text NOT NULL,
    PRIMARY KEY ("runId", "sourceId", "reason")
);

CREATE TABLE "DocumentEmbed" (
    "documentId" text NOT NULL,
    "targetId" text NOT NULL,
    "addedBy" text,
    "createdAt" bigint NOT NULL,
    PRIMARY KEY ("documentId", "targetId"),
    CHECK ("targetId" <> "documentId")
);

CREATE TABLE "IsolatedRunPolicy" (
    "workspaceId" text NOT NULL,
    "emergencyDisabled" bigint NOT NULL DEFAULT 0,
    "allowlistedReposJson" text NOT NULL DEFAULT '[]',
    "protectedBranchesJson" text NOT NULL DEFAULT '["main","master","production","release/*"]',
    "maxDurationSeconds" bigint NOT NULL DEFAULT 900,
    "maxBudgetCents" bigint NOT NULL DEFAULT 500,
    "networkEgress" text NOT NULL DEFAULT 'none',
    "updatedById" text,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("workspaceId"),
    CHECK ("emergencyDisabled" IN (0, 1)),
    CHECK ("maxDurationSeconds" BETWEEN 30 AND 7200),
    CHECK ("maxBudgetCents" >= 0),
    CHECK ("networkEgress" IN ('none', 'loopback', 'allowlist'))
);

CREATE TABLE "IsolatedCodingRun" (
    "id" text NOT NULL,
    "workspaceId" text NOT NULL,
    "teamId" text NOT NULL,
    "issueId" text NOT NULL,
    "actorId" text,
    "repository" text NOT NULL,
    "baseBranch" text NOT NULL DEFAULT 'main',
    "workingBranch" text NOT NULL,
    "taskTokenHash" text,
    "taskTokenExpiresAt" bigint,
    "status" text NOT NULL DEFAULT 'queued',
    "budgetCents" bigint NOT NULL DEFAULT 0,
    "spentCents" bigint NOT NULL DEFAULT 0,
    "maxDurationSeconds" bigint NOT NULL DEFAULT 900,
    "sandboxPath" text NOT NULL,
    "baseSha" text,
    "headSha" text,
    "diffText" text NOT NULL DEFAULT '',
    "validationPassed" bigint NOT NULL DEFAULT 0,
    "validationLog" text NOT NULL DEFAULT '',
    "reviewId" text,
    "decisionById" text,
    "decisionReason" text,
    "decidedAt" bigint,
    "leaseExpiresAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    PRIMARY KEY ("id"),
    CHECK ("status" IN (
    'queued', 'running', 'validating', 'awaiting_review',
    'approved', 'rejected', 'canceled', 'failed', 'expired'
  )),
    CHECK ("budgetCents" >= 0),
    CHECK ("spentCents" >= 0),
    CHECK ("maxDurationSeconds" BETWEEN 30 AND 7200),
    CHECK ("validationPassed" IN (0, 1))
);

CREATE UNIQUE INDEX "Account_provider_providerAccountId_key" ON "Account" ("provider", "providerAccountId");

CREATE UNIQUE INDEX "VerificationToken_identifier_token_key" ON "VerificationToken" ("identifier", "token");

CREATE INDEX "WorkspaceMemberPreference_userId_idx" ON "WorkspaceMemberPreference" ("userId");

CREATE INDEX "DeploymentRevision_recordedAt_idx" ON "DeploymentRevision" ("recordedAt");

CREATE INDEX "BackupRecord_takenAt_idx" ON "BackupRecord" ("takenAt");

CREATE UNIQUE INDEX "WorkspaceMember_workspaceId_userId_key" ON "WorkspaceMember" ("workspaceId", "userId");

CREATE INDEX "WorkspaceMember_userId_idx" ON "WorkspaceMember" ("userId");

CREATE INDEX "WorkspaceInvite_workspaceId_idx" ON "WorkspaceInvite" ("workspaceId");

CREATE INDEX "WorkspaceInvite_email_idx" ON "WorkspaceInvite" ("email");

CREATE UNIQUE INDEX "IntegrationCredential_workspaceId_provider_name_key" ON "IntegrationCredential" ("workspaceId", "provider", "name");

CREATE INDEX "IntegrationCredential_workspaceId_provider_idx" ON "IntegrationCredential" ("workspaceId", "provider");

CREATE INDEX "IntegrationCredential_teamId_idx" ON "IntegrationCredential" ("teamId");

CREATE INDEX "ServiceAccount_workspaceId_revokedAt_idx" ON "ServiceAccount" ("workspaceId", "revokedAt");

CREATE UNIQUE INDEX "ApprovalPolicy_workspaceId_name_key" ON "ApprovalPolicy" ("workspaceId", "name");

CREATE INDEX "ApprovalPolicy_workspaceId_enabled_idx" ON "ApprovalPolicy" ("workspaceId", "enabled");

CREATE INDEX "ChangeProposal_workspaceId_status_createdAt_idx" ON "ChangeProposal" ("workspaceId", "status", "createdAt");

CREATE INDEX "ChangeProposal_teamId_createdAt_idx" ON "ChangeProposal" ("teamId", "createdAt");

CREATE INDEX "ChangeProposal_serviceAccountId_idx" ON "ChangeProposal" ("serviceAccountId");

CREATE INDEX "ChangeProposal_workspaceId_idempotencyKey_idx" ON "ChangeProposal" ("workspaceId", "idempotencyKey");

CREATE UNIQUE INDEX "Team_workspaceId_key_key" ON "Team" ("workspaceId", "key");

CREATE UNIQUE INDEX "Team_slackTeamId_slackChannelId_key" ON "Team" ("slackTeamId", "slackChannelId");

CREATE INDEX "Team_slackTeamId_idx" ON "Team" ("slackTeamId");

CREATE INDEX "Team_parentId_idx" ON "Team" ("parentId");

CREATE INDEX "Team_workspaceId_idx" ON "Team" ("workspaceId");

CREATE UNIQUE INDEX "TeamKeyAlias_workspaceId_key_key" ON "TeamKeyAlias" ("workspaceId", "key");

CREATE INDEX "TeamKeyAlias_teamId_idx" ON "TeamKeyAlias" ("teamId");

CREATE UNIQUE INDEX "Membership_userId_teamId_key" ON "Membership" ("userId", "teamId");

CREATE INDEX "Membership_userId_idx" ON "Membership" ("userId");

CREATE INDEX "Membership_teamId_idx" ON "Membership" ("teamId");

CREATE INDEX "Invite_teamId_idx" ON "Invite" ("teamId");

CREATE INDEX "Invite_email_idx" ON "Invite" ("email");

CREATE UNIQUE INDEX "Cycle_teamId_number_key" ON "Cycle" ("teamId", "number");

CREATE INDEX "Cycle_teamId_idx" ON "Cycle" ("teamId");

CREATE INDEX "Cycle_teamId_startDate_idx" ON "Cycle" ("teamId", "startDate");

CREATE UNIQUE INDEX "WorkflowStatus_teamId_key_key" ON "WorkflowStatus" ("teamId", "key");

CREATE INDEX "WorkflowStatus_teamId_idx" ON "WorkflowStatus" ("teamId");

CREATE INDEX "WorkflowStatus_statusRuleId_idx" ON "WorkflowStatus" ("statusRuleId");

CREATE INDEX "InitiativeUpdate_authorId_idx" ON "InitiativeUpdate" ("authorId");

CREATE INDEX "InitiativeUpdate_initiativeId_archivedAt_createdAt_idx" ON "InitiativeUpdate" ("initiativeId", "archivedAt", "createdAt");

CREATE INDEX "Initiative_teamId_idx" ON "Initiative" ("teamId");

CREATE INDEX "Initiative_parentId_idx" ON "Initiative" ("parentId");

CREATE INDEX "Initiative_workspaceId_idx" ON "Initiative" ("workspaceId");

CREATE UNIQUE INDEX "Label_workspaceId_teamId_name_key" ON "Label" ("workspaceId", "teamId", "name");

CREATE INDEX "Label_teamId_isGroup_retiredAt_idx" ON "Label" ("teamId", "isGroup", "retiredAt");

CREATE INDEX "Label_teamId_idx" ON "Label" ("teamId");

CREATE INDEX "Label_workspaceId_isGroup_retiredAt_idx" ON "Label" ("workspaceId", "isGroup", "retiredAt");

CREATE INDEX "IssueLabel_labelId_idx" ON "IssueLabel" ("labelId");

CREATE UNIQUE INDEX "ProjectState_workspaceId_sourceId_key" ON "ProjectState" ("workspaceId", "sourceId");

CREATE INDEX "ProjectState_workspaceId_archivedAt_position_idx" ON "ProjectState" ("workspaceId", "archivedAt", "position");

CREATE INDEX "Project_statusId_idx" ON "Project" ("statusId");

CREATE INDEX "Project_teamId_idx" ON "Project" ("teamId");

CREATE INDEX "Project_workspaceId_idx" ON "Project" ("workspaceId");

CREATE INDEX "Project_initiativeId_idx" ON "Project" ("initiativeId");

CREATE UNIQUE INDEX "ProjectDependency_projectId_dependsOnId_key" ON "ProjectDependency" ("projectId", "dependsOnId");

CREATE INDEX "ProjectDependency_teamId_idx" ON "ProjectDependency" ("teamId");

CREATE INDEX "ProjectDependency_dependsOnId_idx" ON "ProjectDependency" ("dependsOnId");

CREATE INDEX "Milestone_projectId_idx" ON "Milestone" ("projectId");

CREATE INDEX "Milestone_phaseId_idx" ON "Milestone" ("phaseId");

CREATE UNIQUE INDEX "Issue_teamId_number_key" ON "Issue" ("teamId", "number");

CREATE INDEX "Issue_teamId_triageAt_triageEscalatedAt_idx" ON "Issue" ("teamId", "triageAt", "triageEscalatedAt");

CREATE INDEX "Issue_cycleId_completedAt_idx" ON "Issue" ("cycleId", "completedAt");

CREATE INDEX "Issue_parentId_idx" ON "Issue" ("parentId");

CREATE INDEX "Issue_teamId_archivedAt_idx" ON "Issue" ("teamId", "archivedAt");

CREATE INDEX "Issue_teamId_status_idx" ON "Issue" ("teamId", "status");

CREATE INDEX "Issue_teamId_cycleId_idx" ON "Issue" ("teamId", "cycleId");

CREATE INDEX "Issue_teamId_order_idx" ON "Issue" ("teamId", "order");

CREATE INDEX "Issue_teamId_updatedAt_idx" ON "Issue" ("teamId", "updatedAt");

CREATE INDEX "Issue_teamId_assigneeId_status_idx" ON "Issue" ("teamId", "assigneeId", "status");

CREATE INDEX "Issue_teamId_projectId_status_idx" ON "Issue" ("teamId", "projectId", "status");

CREATE INDEX "Issue_assigneeId_idx" ON "Issue" ("assigneeId");

CREATE INDEX "Issue_projectId_idx" ON "Issue" ("projectId");

CREATE INDEX "Issue_workflowStatusId_idx" ON "Issue" ("workflowStatusId");

CREATE INDEX "Issue_phaseId_idx" ON "Issue" ("phaseId");

CREATE INDEX "IssueNumberAlias_teamId_movedAt_idx" ON "IssueNumberAlias" ("teamId", "movedAt");

CREATE INDEX "IssueNumberAlias_issueId_idx" ON "IssueNumberAlias" ("issueId");

CREATE UNIQUE INDEX "IssueRelation_fromIssueId_toIssueId_type_key" ON "IssueRelation" ("fromIssueId", "toIssueId", "type");

CREATE INDEX "IssueRelation_toIssueId_idx" ON "IssueRelation" ("toIssueId");

CREATE INDEX "Comment_resolvingUserId_idx" ON "Comment" ("resolvingUserId");

CREATE INDEX "Comment_resolvingCommentId_idx" ON "Comment" ("resolvingCommentId");

CREATE INDEX "Comment_externalAuthorId_idx" ON "Comment" ("externalAuthorId");

CREATE INDEX "Comment_issueId_createdAt_idx" ON "Comment" ("issueId", "createdAt");

CREATE INDEX "Comment_parentId_idx" ON "Comment" ("parentId");

CREATE UNIQUE INDEX "CommentReaction_commentId_userId_emoji_key" ON "CommentReaction" ("commentId", "userId", "emoji");

CREATE INDEX "Attachment_issueId_idx" ON "Attachment" ("issueId");

CREATE INDEX "Attachment_sourceId_idx" ON "Attachment" ("sourceId");

CREATE UNIQUE INDEX "IssueSubscription_issueId_userId_key" ON "IssueSubscription" ("issueId", "userId");

CREATE INDEX "IssueSubscription_userId_idx" ON "IssueSubscription" ("userId");

CREATE UNIQUE INDEX "PlanningSubscription_userId_projectId_key" ON "PlanningSubscription" ("userId", "projectId");

CREATE UNIQUE INDEX "PlanningSubscription_userId_initiativeId_key" ON "PlanningSubscription" ("userId", "initiativeId");

CREATE INDEX "PlanningSubscription_nextAt_id_idx" ON "PlanningSubscription" ("nextAt", "id");

CREATE INDEX "PlanningSubscription_projectId_following_idx" ON "PlanningSubscription" ("projectId", "following");

CREATE INDEX "PlanningSubscription_initiativeId_following_idx" ON "PlanningSubscription" ("initiativeId", "following");

CREATE INDEX "PlanningSubscription_userId_teamId_idx" ON "PlanningSubscription" ("userId", "teamId");

CREATE INDEX "Notification_userId_archivedAt_threadKey_surfacedAt_idx" ON "Notification" ("userId", "archivedAt", "threadKey", "surfacedAt");

CREATE INDEX "Notification_snoozedUntil_idx" ON "Notification" ("snoozedUntil");

CREATE INDEX "Notification_planningSubscriptionId_createdAt_idx" ON "Notification" ("planningSubscriptionId", "createdAt");

CREATE INDEX "Notification_projectUpdateId_idx" ON "Notification" ("projectUpdateId");

CREATE INDEX "Notification_initiativeUpdateId_idx" ON "Notification" ("initiativeUpdateId");

CREATE INDEX "Notification_userId_archivedAt_issueId_idx" ON "Notification" ("userId", "archivedAt", "issueId");

CREATE INDEX "Notification_userId_readAt_idx" ON "Notification" ("userId", "readAt");

CREATE INDEX "Notification_userId_createdAt_idx" ON "Notification" ("userId", "createdAt");

CREATE INDEX "SavedView_teamId_idx" ON "SavedView" ("teamId");

CREATE INDEX "SavedView_ownerId_idx" ON "SavedView" ("ownerId");

CREATE UNIQUE INDEX "AnalyticsSnapshot_teamId_day_key" ON "AnalyticsSnapshot" ("teamId", "day");

CREATE INDEX "AnalyticsSnapshot_workspaceId_day_idx" ON "AnalyticsSnapshot" ("workspaceId", "day");

CREATE UNIQUE INDEX "MutationReceipt_teamId_clientMutationId_key" ON "MutationReceipt" ("teamId", "clientMutationId");

CREATE INDEX "MutationReceipt_teamId_idx" ON "MutationReceipt" ("teamId");

CREATE UNIQUE INDEX "ToolIdempotencyKey_teamId_tool_key_key" ON "ToolIdempotencyKey" ("teamId", "tool", "key");

CREATE INDEX "ToolIdempotencyKey_expiresAt_idx" ON "ToolIdempotencyKey" ("expiresAt");

CREATE INDEX "AgentRun_teamId_userId_status_idx" ON "AgentRun" ("teamId", "userId", "status");

CREATE INDEX "IssueDeletion_teamId_deletedAt_idx" ON "IssueDeletion" ("teamId", "deletedAt");

CREATE INDEX "ApiKey_prefix_idx" ON "ApiKey" ("prefix");

CREATE INDEX "ApiKey_teamId_idx" ON "ApiKey" ("teamId");

CREATE INDEX "ApiKey_oauthAppId_idx" ON "ApiKey" ("oauthAppId");

CREATE INDEX "Webhook_teamId_idx" ON "Webhook" ("teamId");

CREATE INDEX "ProjectUpdate_projectId_archivedAt_createdAt_idx" ON "ProjectUpdate" ("projectId", "archivedAt", "createdAt");

CREATE INDEX "ProjectUpdate_projectId_idx" ON "ProjectUpdate" ("projectId");

CREATE INDEX "IssueTemplateLabel_labelId_idx" ON "IssueTemplateLabel" ("labelId");

CREATE INDEX "IssueTemplate_teamId_idx" ON "IssueTemplate" ("teamId");

CREATE INDEX "IssueTemplate_labelId_idx" ON "IssueTemplate" ("labelId");

CREATE INDEX "IssueActivity_issueId_createdAt_idx" ON "IssueActivity" ("issueId", "createdAt");

CREATE INDEX "Document_teamId_idx" ON "Document" ("teamId");

CREATE INDEX "Document_projectId_idx" ON "Document" ("projectId");

CREATE INDEX "Document_initiativeId_idx" ON "Document" ("initiativeId");

CREATE INDEX "Document_workspaceId_idx" ON "Document" ("workspaceId");

CREATE INDEX "Document_workspaceId_updatedAt_idx" ON "Document" ("workspaceId", "updatedAt");

CREATE INDEX "Document_spaceId_parentId_idx" ON "Document" ("spaceId", "parentId");

CREATE INDEX "Document_spaceId_position_idx" ON "Document" ("spaceId", "position");

CREATE INDEX "Document_ownerId_idx" ON "Document" ("ownerId");

CREATE INDEX "Document_ownerId_workspaceId_idx" ON "Document" ("ownerId", "workspaceId");

CREATE INDEX "Document_lifecycle_idx" ON "Document" ("lifecycle");

CREATE INDEX "Document_reviewDueAt_idx" ON "Document" ("reviewDueAt");

CREATE UNIQUE INDEX "DocumentRevision_documentId_revisionNumber_key" ON "DocumentRevision" ("documentId", "revisionNumber");

CREATE INDEX "DocumentRevision_documentId_createdAt_idx" ON "DocumentRevision" ("documentId", "createdAt");

CREATE INDEX "DocumentRevision_documentId_revisionNumber_idx" ON "DocumentRevision" ("documentId", "revisionNumber");

CREATE INDEX "DocumentReview_documentId_status_idx" ON "DocumentReview" ("documentId", "status");

CREATE INDEX "DocumentReview_documentId_createdAt_idx" ON "DocumentReview" ("documentId", "createdAt");

CREATE INDEX "DocumentShareLink_documentId_idx" ON "DocumentShareLink" ("documentId");

CREATE INDEX "Customer_ownerId_idx" ON "Customer" ("ownerId");

CREATE INDEX "Customer_teamId_archivedAt_idx" ON "Customer" ("teamId", "archivedAt");

CREATE INDEX "Customer_teamId_idx" ON "Customer" ("teamId");

CREATE UNIQUE INDEX "CustomerContact_customerId_email_key" ON "CustomerContact" ("customerId", "email");

CREATE INDEX "CustomerRequestUpdate_authorId_idx" ON "CustomerRequestUpdate" ("authorId");

CREATE INDEX "CustomerRequestUpdate_requestId_createdAt_idx" ON "CustomerRequestUpdate" ("requestId", "createdAt");

CREATE INDEX "CustomerRequest_creatorId_idx" ON "CustomerRequest" ("creatorId");

CREATE INDEX "CustomerRequest_detachedIssueId_idx" ON "CustomerRequest" ("detachedIssueId");

CREATE INDEX "CustomerRequest_projectId_idx" ON "CustomerRequest" ("projectId");

CREATE INDEX "CustomerRequest_issueId_idx" ON "CustomerRequest" ("issueId");

CREATE INDEX "CustomerRequest_contactId_idx" ON "CustomerRequest" ("contactId");

CREATE INDEX "CustomerRequest_customerId_idx" ON "CustomerRequest" ("customerId");

CREATE INDEX "IssueLink_issueId_idx" ON "IssueLink" ("issueId");

CREATE UNIQUE INDEX "Pipeline_teamId_environment_key" ON "Pipeline" ("teamId", "environment");

CREATE INDEX "Pipeline_nextReleaseAt_idx" ON "Pipeline" ("nextReleaseAt");

CREATE INDEX "Pipeline_defaultOwnerId_idx" ON "Pipeline" ("defaultOwnerId");

CREATE INDEX "Pipeline_teamId_idx" ON "Pipeline" ("teamId");

CREATE UNIQUE INDEX "Release_pipelineId_deliveryKey_key" ON "Release" ("pipelineId", "deliveryKey");

CREATE INDEX "Release_pipelineId_rolloverPending_idx" ON "Release" ("pipelineId", "rolloverPending");

CREATE INDEX "Release_ownerId_idx" ON "Release" ("ownerId");

CREATE INDEX "Release_creatorId_idx" ON "Release" ("creatorId");

CREATE INDEX "Release_pipelineId_commitSha_idx" ON "Release" ("pipelineId", "commitSha");

CREATE INDEX "Release_teamId_idx" ON "Release" ("teamId");

CREATE INDEX "Release_pipelineId_idx" ON "Release" ("pipelineId");

CREATE INDEX "Release_stageId_idx" ON "Release" ("stageId");

CREATE UNIQUE INDEX "ReleaseDelivery_pipelineId_provider_repository_eventId_key" ON "ReleaseDelivery" ("pipelineId", "provider", "repository", "eventId");

CREATE INDEX "ReleaseDelivery_pipelineId_commitSha_occurredAt_idx" ON "ReleaseDelivery" ("pipelineId", "commitSha", "occurredAt");

CREATE INDEX "ReleaseDelivery_releaseId_occurredAt_idx" ON "ReleaseDelivery" ("releaseId", "occurredAt");

CREATE INDEX "ReleaseNote_pipelineId_createdAt_idx" ON "ReleaseNote" ("pipelineId", "createdAt");

CREATE INDEX "ReleaseNote_authorId_idx" ON "ReleaseNote" ("authorId");

CREATE INDEX "ReleaseNoteEntry_noteId_position_idx" ON "ReleaseNoteEntry" ("noteId", "position");

CREATE UNIQUE INDEX "ReleaseHistory_releaseId_deliveryId_key" ON "ReleaseHistory" ("releaseId", "deliveryId");

CREATE INDEX "ReleaseHistory_actorId_idx" ON "ReleaseHistory" ("actorId");

CREATE INDEX "ReleaseHistory_releaseId_createdAt_idx" ON "ReleaseHistory" ("releaseId", "createdAt");

CREATE UNIQUE INDEX "PipelineStage_pipelineId_name_key" ON "PipelineStage" ("pipelineId", "name");

CREATE INDEX "PipelineStage_teamId_idx" ON "PipelineStage" ("teamId");

CREATE INDEX "PipelineStage_pipelineId_idx" ON "PipelineStage" ("pipelineId");

CREATE INDEX "IssueRelease_releaseId_idx" ON "IssueRelease" ("releaseId");

CREATE INDEX "IssueRelease_stageId_idx" ON "IssueRelease" ("stageId");

CREATE INDEX "SavedInsight_teamId_idx" ON "SavedInsight" ("teamId");

CREATE INDEX "StatusRule_teamId_idx" ON "StatusRule" ("teamId");

CREATE INDEX "StatusRule_setCycleId_idx" ON "StatusRule" ("setCycleId");

CREATE INDEX "IssuePresence_seenAt_idx" ON "IssuePresence" ("seenAt");

CREATE INDEX "TriageRule_teamId_idx" ON "TriageRule" ("teamId");

CREATE INDEX "DocumentComment_documentId_idx" ON "DocumentComment" ("documentId");

CREATE INDEX "DocumentComment_parentId_idx" ON "DocumentComment" ("parentId");

CREATE INDEX "DocumentComment_documentId_resolvedAt_idx" ON "DocumentComment" ("documentId", "resolvedAt");

CREATE UNIQUE INDEX "KnowledgeSpace_workspaceId_slug_key" ON "KnowledgeSpace" ("workspaceId", "slug");

CREATE INDEX "KnowledgeSpace_workspaceId_visibility_idx" ON "KnowledgeSpace" ("workspaceId", "visibility");

CREATE INDEX "KnowledgeSpace_teamId_idx" ON "KnowledgeSpace" ("teamId");

CREATE UNIQUE INDEX "DocumentView_documentId_userId_key" ON "DocumentView" ("documentId", "userId");

CREATE INDEX "DocumentView_userId_viewedAt_idx" ON "DocumentView" ("userId", "viewedAt");

CREATE INDEX "DocumentAsset_documentId_idx" ON "DocumentAsset" ("documentId");

CREATE INDEX "DocumentAsset_workspaceId_idx" ON "DocumentAsset" ("workspaceId");

CREATE INDEX "DocumentAsset_createdAt_idx" ON "DocumentAsset" ("createdAt");

CREATE UNIQUE INDEX "DocumentLink_documentId_projectId_key" ON "DocumentLink" ("documentId", "projectId");

CREATE UNIQUE INDEX "DocumentLink_documentId_initiativeId_key" ON "DocumentLink" ("documentId", "initiativeId");

CREATE UNIQUE INDEX "DocumentLink_documentId_issueId_key" ON "DocumentLink" ("documentId", "issueId");

CREATE UNIQUE INDEX "DocumentLink_documentId_milestoneId_key" ON "DocumentLink" ("documentId", "milestoneId");

CREATE UNIQUE INDEX "DocumentLink_documentId_phaseId_key" ON "DocumentLink" ("documentId", "phaseId");

CREATE INDEX "DocumentLink_documentId_kind_idx" ON "DocumentLink" ("documentId", "kind");

CREATE INDEX "DocumentLink_projectId_idx" ON "DocumentLink" ("projectId");

CREATE INDEX "DocumentLink_initiativeId_idx" ON "DocumentLink" ("initiativeId");

CREATE INDEX "DocumentLink_issueId_idx" ON "DocumentLink" ("issueId");

CREATE INDEX "DocumentLink_milestoneId_idx" ON "DocumentLink" ("milestoneId");

CREATE INDEX "DocumentLink_phaseId_idx" ON "DocumentLink" ("phaseId");

CREATE UNIQUE INDEX "ProjectPhase_projectId_slug_key" ON "ProjectPhase" ("projectId", "slug");

CREATE INDEX "ProjectPhase_projectId_position_idx" ON "ProjectPhase" ("projectId", "position");

CREATE INDEX "ProjectPhase_teamId_idx" ON "ProjectPhase" ("teamId");

CREATE INDEX "ProjectPhase_status_idx" ON "ProjectPhase" ("status");

CREATE INDEX "PhaseRequirement_phaseId_idx" ON "PhaseRequirement" ("phaseId");

CREATE INDEX "PhaseRequirement_issueId_idx" ON "PhaseRequirement" ("issueId");

CREATE INDEX "PhaseRequirement_milestoneId_idx" ON "PhaseRequirement" ("milestoneId");

CREATE INDEX "PhaseRequirement_documentId_idx" ON "PhaseRequirement" ("documentId");

CREATE UNIQUE INDEX "PhaseApproval_phaseId_kind_approverId_key" ON "PhaseApproval" ("phaseId", "kind", "approverId");

CREATE INDEX "PhaseApproval_phaseId_idx" ON "PhaseApproval" ("phaseId");

CREATE INDEX "ContextSnapshot_teamId_kind_targetId_createdAt_idx" ON "ContextSnapshot" ("teamId", "kind", "targetId", "createdAt");

CREATE INDEX "ContextSnapshot_createdAt_idx" ON "ContextSnapshot" ("createdAt");

CREATE INDEX "ContextSnapshotItem_snapshotId_rank_idx" ON "ContextSnapshotItem" ("snapshotId", "rank");

CREATE INDEX "PhaseBaseline_phaseId_createdAt_idx" ON "PhaseBaseline" ("phaseId", "createdAt");

CREATE UNIQUE INDEX "PhaseTemplate_workspaceId_name_key" ON "PhaseTemplate" ("workspaceId", "name");

CREATE UNIQUE INDEX "PageTemplate_workspaceId_name_key" ON "PageTemplate" ("workspaceId", "name");

CREATE UNIQUE INDEX "Favorite_userId_teamId_kind_targetId_key" ON "Favorite" ("userId", "teamId", "kind", "targetId");

CREATE INDEX "Favorite_userId_teamId_position_idx" ON "Favorite" ("userId", "teamId", "position");

CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket" ("resetAt");

CREATE INDEX "SamlSeen_expiresAt_idx" ON "SamlSeen" ("expiresAt");

CREATE INDEX "AuditLog_teamId_createdAt_idx" ON "AuditLog" ("teamId", "createdAt");

CREATE INDEX "AuditLog_teamId_action_idx" ON "AuditLog" ("teamId", "action");

CREATE INDEX "AuditLog_workspaceId_createdAt_idx" ON "AuditLog" ("workspaceId", "createdAt");

CREATE INDEX "IssueDraft_teamId_userId_updatedAt_idx" ON "IssueDraft" ("teamId", "userId", "updatedAt");

CREATE INDEX "IssueDraft_teamId_userId_contextKey_idx" ON "IssueDraft" ("teamId", "userId", "contextKey");

CREATE INDEX "PendingUpload_teamId_userId_createdAt_idx" ON "PendingUpload" ("teamId", "userId", "createdAt");

CREATE INDEX "Automation_teamId_enabled_trigger_idx" ON "Automation" ("teamId", "enabled", "trigger");

CREATE UNIQUE INDEX "AutomationRun_automationId_eventId_key" ON "AutomationRun" ("automationId", "eventId");

CREATE UNIQUE INDEX "AutomationRun_automationId_slot_key" ON "AutomationRun" ("automationId", "slot");

CREATE INDEX "AutomationRun_teamId_createdAt_idx" ON "AutomationRun" ("teamId", "createdAt");

CREATE INDEX "OAuthApp_teamId_idx" ON "OAuthApp" ("teamId");

CREATE INDEX "OAuthCode_expiresAt_idx" ON "OAuthCode" ("expiresAt");

CREATE INDEX "WebhookDelivery_teamId_createdAt_idx" ON "WebhookDelivery" ("teamId", "createdAt");

CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery" ("status", "nextAttemptAt");

CREATE INDEX "WebhookDelivery_webhookId_createdAt_idx" ON "WebhookDelivery" ("webhookId", "createdAt");

CREATE INDEX "InsightReport_teamId_shared_idx" ON "InsightReport" ("teamId", "shared");

CREATE INDEX "InsightReport_ownerId_idx" ON "InsightReport" ("ownerId");

CREATE INDEX "Passkey_userId_idx" ON "Passkey" ("userId");

CREATE INDEX "AgentClaim_agentUserId_state_idx" ON "AgentClaim" ("agentUserId", "state");

CREATE INDEX "AgentClaim_teamId_state_idx" ON "AgentClaim" ("teamId", "state");

CREATE INDEX "IssueReader_userId_idx" ON "IssueReader" ("userId");

CREATE UNIQUE INDEX "CycleCapacity_cycleId_userId_key" ON "CycleCapacity" ("cycleId", "userId");

CREATE INDEX "CycleCapacity_userId_idx" ON "CycleCapacity" ("userId");

CREATE INDEX "CycleScopeEvent_cycleId_at_idx" ON "CycleScopeEvent" ("cycleId", "at");

CREATE INDEX "CycleScopeEvent_issueId_at_idx" ON "CycleScopeEvent" ("issueId", "at");

CREATE INDEX "CycleScopeEvent_teamId_idx" ON "CycleScopeEvent" ("teamId");

CREATE INDEX "CycleScopeEvent_advanceId_idx" ON "CycleScopeEvent" ("advanceId");

CREATE INDEX "CycleRollover_teamId_at_idx" ON "CycleRollover" ("teamId", "at");

CREATE INDEX "CycleRollover_targetCycleId_idx" ON "CycleRollover" ("targetCycleId");

CREATE INDEX "ProjectTeam_teamId_idx" ON "ProjectTeam" ("teamId");

CREATE INDEX "KeyResult_initiativeId_idx" ON "KeyResult" ("initiativeId");

CREATE INDEX "Dashboard_teamId_idx" ON "Dashboard" ("teamId");

CREATE INDEX "Dashboard_ownerId_idx" ON "Dashboard" ("ownerId");

CREATE INDEX "DashboardWidget_dashboardId_idx" ON "DashboardWidget" ("dashboardId");

CREATE INDEX "AskForm_teamId_idx" ON "AskForm" ("teamId");

CREATE INDEX "DomainEvent_teamId_createdAt_idx" ON "DomainEvent" ("teamId", "createdAt");

CREATE INDEX "DomainEvent_teamId_type_createdAt_idx" ON "DomainEvent" ("teamId", "type", "createdAt");

CREATE INDEX "DomainEvent_resourceType_resourceId_idx" ON "DomainEvent" ("resourceType", "resourceId");

CREATE INDEX "DomainEvent_workspaceId_createdAt_idx" ON "DomainEvent" ("workspaceId", "createdAt");

CREATE INDEX "EventHandlerRun_eventId_idx" ON "EventHandlerRun" ("eventId");

CREATE INDEX "EventHandlerRun_teamId_createdAt_idx" ON "EventHandlerRun" ("teamId", "createdAt");

CREATE INDEX "EventHandlerRun_ok_createdAt_idx" ON "EventHandlerRun" ("ok", "createdAt");

CREATE INDEX "TrackedSession_userId_revokedAt_idx" ON "TrackedSession" ("userId", "revokedAt");

CREATE INDEX "TrackedSession_expiresAt_idx" ON "TrackedSession" ("expiresAt");

CREATE UNIQUE INDEX "SearchDocument_teamId_kind_resourceId_key" ON "SearchDocument" ("teamId", "kind", "resourceId");

CREATE INDEX "SearchDocument_teamId_kind_updatedAt_idx" ON "SearchDocument" ("teamId", "kind", "updatedAt");

CREATE INDEX "SearchDocument_teamId_updatedAt_idx" ON "SearchDocument" ("teamId", "updatedAt");

CREATE INDEX "SearchDocument_searchVector_idx" ON "SearchDocument" ("searchVector");

CREATE INDEX "BackgroundJob_status_runAt_idx" ON "BackgroundJob" ("status", "runAt");

CREATE INDEX "BackgroundJob_lockedAt_idx" ON "BackgroundJob" ("lockedAt");

CREATE INDEX "BackgroundJob_teamId_createdAt_idx" ON "BackgroundJob" ("teamId", "createdAt");

CREATE INDEX "BackgroundJob_workspaceId_createdAt_idx" ON "BackgroundJob" ("workspaceId", "createdAt");

CREATE INDEX "ImportRun_teamId_createdAt_idx" ON "ImportRun" ("teamId", "createdAt");

CREATE INDEX "ImportRun_status_idx" ON "ImportRun" ("status");

CREATE UNIQUE INDEX "ImportMapping_runId_sourceId_key" ON "ImportMapping" ("runId", "sourceId");

CREATE INDEX "ImportMapping_targetType_targetId_idx" ON "ImportMapping" ("targetType", "targetId");

CREATE UNIQUE INDEX "SourceMapping_workspaceId_source_resourceType_sourceId_key" ON "SourceMapping" ("workspaceId", "source", "resourceType", "sourceId");

CREATE INDEX "SourceMapping_resourceType_targetId_idx" ON "SourceMapping" ("resourceType", "targetId");

CREATE UNIQUE INDEX "ExternalIdentity_workspaceId_source_sourceId_key" ON "ExternalIdentity" ("workspaceId", "source", "sourceId");

CREATE INDEX "ExternalIdentity_workspaceId_email_idx" ON "ExternalIdentity" ("workspaceId", "email");

CREATE INDEX "ExternalIdentity_userId_idx" ON "ExternalIdentity" ("userId");

CREATE INDEX "SourceMappingAlias_workspaceId_source_resourceType_sourceId_id" ON "SourceMappingAlias" ("workspaceId", "source", "resourceType", "sourceId");

CREATE UNIQUE INDEX "ImportManifest_workspaceId_source_sourceWorkspaceId_sourceTeam" ON "ImportManifest" ("workspaceId", "source", "sourceWorkspaceId", "sourceTeamId", "resourceType", "version");

CREATE INDEX "ImportManifest_teamId_createdAt_idx" ON "ImportManifest" ("teamId", "createdAt");

CREATE UNIQUE INDEX "DeferredEdge_workspaceId_source_fromIdentifier_type_toIdentifi" ON "DeferredEdge" ("workspaceId", "source", "fromIdentifier", "type", "toIdentifier");

CREATE INDEX "DeferredEdge_workspaceId_resolvedAt_idx" ON "DeferredEdge" ("workspaceId", "resolvedAt");

CREATE INDEX "ImportCheckpoint_teamId_checkedAt_idx" ON "ImportCheckpoint" ("teamId", "checkedAt");

CREATE INDEX "ProjectInitiative_initiativeId_idx" ON "ProjectInitiative" ("initiativeId");

CREATE INDEX "WorkspaceApiKey_membershipId_idx" ON "WorkspaceApiKey" ("membershipId");

CREATE UNIQUE INDEX "IssueStateHistory_issueId_sourceId_key" ON "IssueStateHistory" ("issueId", "sourceId");

CREATE INDEX "IssueStateHistory_issueId_startedAt_idx" ON "IssueStateHistory" ("issueId", "startedAt");

CREATE UNIQUE INDEX "ProjectFile_projectId_sourceId_key" ON "ProjectFile" ("projectId", "sourceId");

CREATE UNIQUE INDEX "ImportException_runId_fingerprint_key" ON "ImportException" ("runId", "fingerprint");

CREATE INDEX "ImportException_runId_createdAt_idx" ON "ImportException" ("runId", "createdAt");

CREATE UNIQUE INDEX "ImportExceptionReview_exceptionId_revision_key" ON "ImportExceptionReview" ("exceptionId", "revision");

CREATE INDEX "Reminder_userId_remindAt_idx" ON "Reminder" ("userId", "remindAt");

CREATE INDEX "Reminder_issueId_idx" ON "Reminder" ("issueId");

CREATE INDEX "RecurringIssue_userId_nextAt_idx" ON "RecurringIssue" ("userId", "nextAt");

CREATE INDEX "LinearExportRun_teamId_userId_createdAt_idx" ON "LinearExportRun" ("teamId", "userId", "createdAt");

CREATE INDEX "LinearExportRun_expiresAt_idx" ON "LinearExportRun" ("expiresAt");

CREATE UNIQUE INDEX "LinearExportPart_runId_number_key" ON "LinearExportPart" ("runId", "number");

CREATE UNIQUE INDEX "ReconciliationItem_runId_sourceId_key" ON "ReconciliationItem" ("runId", "sourceId");

CREATE INDEX "ReconciliationItem_workspaceId_sourceId_decision_idx" ON "ReconciliationItem" ("workspaceId", "sourceId", "decision");

CREATE UNIQUE INDEX "ImportCutoverDecision_checkpointId_revision_key" ON "ImportCutoverDecision" ("checkpointId", "revision");

CREATE INDEX "ResetDelivery_due" ON "ResetDelivery" ("nextAttempt");

CREATE UNIQUE INDEX "KnowledgeSpaceGrant_spaceId_subjectType_subjectId_key" ON "KnowledgeSpaceGrant" ("spaceId", "subjectType", "subjectId");

CREATE INDEX "KnowledgeSpaceGrant_subjectType_subjectId_idx" ON "KnowledgeSpaceGrant" ("subjectType", "subjectId");

CREATE INDEX "KnowledgeSpaceGrant_workspaceId_idx" ON "KnowledgeSpaceGrant" ("workspaceId");

CREATE UNIQUE INDEX "DocumentGrant_documentId_subjectType_subjectId_key" ON "DocumentGrant" ("documentId", "subjectType", "subjectId");

CREATE INDEX "DocumentGrant_subjectType_subjectId_idx" ON "DocumentGrant" ("subjectType", "subjectId");

CREATE INDEX "DocumentGrant_workspaceId_idx" ON "DocumentGrant" ("workspaceId");

CREATE INDEX "SearchDocument_title_idx" ON "SearchDocument" ("title");

CREATE INDEX AuthCeremony_expiry ON "AuthCeremony"("expiresAt");

CREATE INDEX "EffectReceipt_workspace_kind_idx" ON "EffectReceipt"("workspaceId", "effectKind", "createdAt");

CREATE INDEX "OutboundDelivery_due_idx" ON "OutboundDelivery"("status", "nextAttemptAt");

CREATE INDEX "ExternalEntityMap_local_idx" ON "ExternalEntityMap"("workspaceId", "provider", "entityKind", "localId");

CREATE INDEX "PasskeyHandoff_expires_idx" ON "PasskeyHandoff"("expiresAt");

CREATE INDEX "TeamHierarchy_workspace_parent_idx" ON "TeamHierarchy"("workspaceId", "parentTeamId");

CREATE INDEX "WorkspaceEntityAlias_target_idx" ON "WorkspaceEntityAlias"("workspaceId", "entityKind", "targetId");

CREATE INDEX "AskRequest_team_status_idx" ON "AskRequest"("teamId", "approvalStatus", "createdAt");

CREATE INDEX "AskRequestMessage_request_idx" ON "AskRequestMessage"("requestId", "createdAt");

CREATE INDEX "ConnectorDelivery_install_status_idx" ON "ConnectorDelivery"("installationId", "status", "createdAt");

CREATE INDEX "CodeReview_team_status_idx" ON "CodeReview"("teamId", "status", "updatedAt");

CREATE INDEX "CodeReviewFinding_review_sha_idx" ON "CodeReviewFinding"("reviewId", "headSha", "status");

CREATE INDEX "ModelGatewayRequest_workspace_idx" ON "ModelGatewayRequest"("workspaceId", "createdAt");

CREATE INDEX "DelegatedAgentRun_team_status_idx" ON "DelegatedAgentRun"("teamId", "status", "createdAt");

CREATE INDEX "WorkspaceUsageEvent_workspace_period_idx" ON "WorkspaceUsageEvent"("workspaceId", "periodKey", "metric");

CREATE INDEX "Notification_mail_window_idx" ON "Notification"("userId","teamId","createdAt");

CREATE INDEX "Issue_children_idx" ON "Issue"("teamId","parentId","order","number" DESC);

CREATE INDEX DelegatedAgentRun_owner_idx ON "DelegatedAgentRun"("teamId","actorId","createdAt");

CREATE INDEX Issue_triage_wake_idx ON "Issue"("teamId", "triageAt") WHERE "triageAt" IS NOT NULL AND "archivedAt" IS NULL;

CREATE INDEX Issue_lifecycle_due ON "Issue"("teamId","updatedAt") WHERE "archivedAt" IS NULL AND "triageAt" IS NULL;

CREATE UNIQUE INDEX WebhookDelivery_event_key ON "WebhookDelivery"("webhookId","eventId");

CREATE INDEX WebhookDelivery_due ON "WebhookDelivery"(status,"nextAttemptAt");

CREATE INDEX DashboardSubscription_due ON "DashboardSubscription"("nextAt");

CREATE INDEX CustomerRequest_demand ON "CustomerRequest"("customerId","archivedAt",status,priority);

CREATE INDEX LinearIssueSource_pending ON "LinearIssueSource"("teamId","parentPending","parentSourceId");

CREATE INDEX Document_parent_lookup ON "Document"("parentId","teamId");

CREATE INDEX DocumentEmbed_target ON "DocumentEmbed"("targetId");

CREATE INDEX "IsolatedCodingRun_team_status_idx"
  ON "IsolatedCodingRun"("teamId", "status", "createdAt");

CREATE INDEX "IsolatedCodingRun_workspace_status_idx"
  ON "IsolatedCodingRun"("workspaceId", "status", "leaseExpiresAt");

ALTER TABLE "Account" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Session" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "VerificationToken" ADD FOREIGN KEY ("resetUserId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceControl" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspacePreference" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceMemberPreference" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceMemberPreference" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceMember" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceMember" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceInvite" ADD FOREIGN KEY ("invitedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceInvite" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IntegrationCredential" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "IntegrationCredential" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IntegrationCredential" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ServiceAccount" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "ServiceAccount" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ApprovalPolicy" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "ApprovalPolicy" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ChangeProposal" ADD FOREIGN KEY ("reviewedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ChangeProposal" ADD FOREIGN KEY ("proposedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ChangeProposal" ADD FOREIGN KEY ("serviceAccountId") REFERENCES "ServiceAccount" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ChangeProposal" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ChangeProposal" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Team" ADD FOREIGN KEY ("triageOwnerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Team" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "Team" ADD FOREIGN KEY ("parentId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "TeamKeyAlias" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Membership" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Membership" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Invite" ADD FOREIGN KEY ("invitedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Invite" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Cycle" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkflowStatus" ADD FOREIGN KEY ("statusRuleId") REFERENCES "StatusRule" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "WorkflowStatus" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "InitiativeUpdate" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "InitiativeUpdate" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Initiative" ADD FOREIGN KEY ("parentId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Initiative" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Initiative" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Label" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Label" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueLabel" ADD FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueLabel" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectState" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Project" ADD FOREIGN KEY ("leadId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Project" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Project" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Project" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Project" ADD FOREIGN KEY ("statusId") REFERENCES "ProjectState" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ProjectDependency" ADD FOREIGN KEY ("dependsOnId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectDependency" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectDependency" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Milestone" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Milestone" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Issue" ADD FOREIGN KEY ("parentId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Issue" ADD FOREIGN KEY ("workflowStatusId") REFERENCES "WorkflowStatus" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("assigneeId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Issue" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Issue" ADD FOREIGN KEY ("externalCreatorId") REFERENCES "ExternalIdentity" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "IssueNumberAlias" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueRelation" ADD FOREIGN KEY ("toIssueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueRelation" ADD FOREIGN KEY ("fromIssueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Comment" ADD FOREIGN KEY ("parentId") REFERENCES "Comment" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Comment" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Comment" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Comment" ADD FOREIGN KEY ("externalAuthorId") REFERENCES "ExternalIdentity" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Comment" ADD FOREIGN KEY ("resolvingCommentId") REFERENCES "Comment" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Comment" ADD FOREIGN KEY ("resolvingUserId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CommentReaction" ADD FOREIGN KEY ("commentId") REFERENCES "Comment" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Attachment" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Attachment" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueSubscription" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueSubscription" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PlanningSubscription" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PlanningSubscription" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PlanningSubscription" ADD FOREIGN KEY ("userId", "teamId") REFERENCES "Membership" ("userId", "teamId") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Notification" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Notification" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Notification" ADD FOREIGN KEY ("initiativeUpdateId") REFERENCES "InitiativeUpdate" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Notification" ADD FOREIGN KEY ("projectUpdateId") REFERENCES "ProjectUpdate" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Notification" ADD FOREIGN KEY ("planningSubscriptionId") REFERENCES "PlanningSubscription" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "SavedView" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "SavedView" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AnalyticsSnapshot" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "AnalyticsSnapshot" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleSnapshot" ADD FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "MutationReceipt" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ToolIdempotencyKey" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AgentRun" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueDeletion" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ApiKey" ADD FOREIGN KEY ("oauthAppId") REFERENCES "OAuthApp" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ApiKey" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ApiKey" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Webhook" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Webhook" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectUpdate" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectUpdate" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueTemplateLabel" ADD FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueTemplateLabel" ADD FOREIGN KEY ("templateId") REFERENCES "IssueTemplate" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueTemplate" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueTemplate" ADD FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "IssueActivity" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueActivity" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Document" ADD FOREIGN KEY ("approvedRevisionId") REFERENCES "DocumentRevision" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("currentRevisionId") REFERENCES "DocumentRevision" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("parentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Document" ADD FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Document" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentRevision" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentReview" ADD FOREIGN KEY ("revisionId") REFERENCES "DocumentRevision" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentReview" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentShareLink" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Customer" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Customer" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerContact" ADD FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CustomerRequestUpdate" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerRequestUpdate" ADD FOREIGN KEY ("requestId") REFERENCES "CustomerRequest" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CustomerRequestUpdate" ADD FOREIGN KEY ("replacesId") REFERENCES "CustomerRequestUpdate" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerRequest" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerRequest" ADD FOREIGN KEY ("customerId") REFERENCES "Customer" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CustomerRequest" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerRequest" ADD FOREIGN KEY ("contactId") REFERENCES "CustomerContact" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "CustomerRequest" ADD FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "IssueLink" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Pipeline" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Pipeline" ADD FOREIGN KEY ("defaultOwnerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Release" ADD FOREIGN KEY ("stageId") REFERENCES "PipelineStage" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Release" ADD FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Release" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Release" ADD FOREIGN KEY ("creatorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Release" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ReleaseDelivery" ADD FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ReleaseDelivery" ADD FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ReleaseNote" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ReleaseNote" ADD FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ReleaseNoteEntry" ADD FOREIGN KEY ("noteId") REFERENCES "ReleaseNote" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ReleaseNoteEntry" ADD FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ReleaseHistory" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ReleaseHistory" ADD FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PipelineStage" ADD FOREIGN KEY ("pipelineId") REFERENCES "Pipeline" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PipelineStage" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueRelease" ADD FOREIGN KEY ("stageId") REFERENCES "PipelineStage" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "IssueRelease" ADD FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueRelease" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "SavedInsight" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "StatusRule" ADD FOREIGN KEY ("setCycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "StatusRule" ADD FOREIGN KEY ("addLabelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "StatusRule" ADD FOREIGN KEY ("setAssigneeId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "StatusRule" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssuePresence" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssuePresence" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "TriageRule" ADD FOREIGN KEY ("setAssigneeId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "TriageRule" ADD FOREIGN KEY ("addLabelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "TriageRule" ADD FOREIGN KEY ("labelId") REFERENCES "Label" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "TriageRule" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentComment" ADD FOREIGN KEY ("resolvedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "DocumentComment" ADD FOREIGN KEY ("parentId") REFERENCES "DocumentComment" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentComment" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentComment" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "KnowledgeSpace" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "KnowledgeSpace" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentView" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentAsset" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("pinnedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentLink" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectPhase" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ProjectPhase" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectPhase" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseRequirement" ADD FOREIGN KEY ("dependsOnPhaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseRequirement" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseRequirement" ADD FOREIGN KEY ("milestoneId") REFERENCES "Milestone" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseRequirement" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseRequirement" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseApproval" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ContextSnapshot" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ContextSnapshotItem" ADD FOREIGN KEY ("snapshotId") REFERENCES "ContextSnapshot" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseBaseline" ADD FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PhaseTemplate" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PageTemplate" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Favorite" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Favorite" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AuditLog" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "NotificationPreference" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueDraft" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueDraft" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PendingUpload" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "PendingUpload" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Automation" ADD FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Automation" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AutomationRun" ADD FOREIGN KEY ("automationId") REFERENCES "Automation" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "TwoFactor" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "OAuthApp" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "OAuthCode" ADD FOREIGN KEY ("appId") REFERENCES "OAuthApp" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WebhookDelivery" ADD FOREIGN KEY ("webhookId") REFERENCES "Webhook" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WebhookDelivery" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AskLink" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "InsightReport" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "InsightReport" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Passkey" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AgentClaim" ADD FOREIGN KEY ("agentUserId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AgentClaim" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueReader" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueReader" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleCapacity" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleCapacity" ADD FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleScopeEvent" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleScopeEvent" ADD FOREIGN KEY ("cycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleRollover" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleRollover" ADD FOREIGN KEY ("targetCycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "CycleRollover" ADD FOREIGN KEY ("sourceCycleId") REFERENCES "Cycle" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectTeam" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectTeam" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "KeyResult" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Dashboard" ADD FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "Dashboard" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DashboardWidget" ADD FOREIGN KEY ("dashboardId") REFERENCES "Dashboard" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "AskForm" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DomainEvent" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "EventHandlerRun" ADD FOREIGN KEY ("eventId") REFERENCES "DomainEvent" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "TrackedSession" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "SearchDocument" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "BackgroundJob" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportRun" ADD FOREIGN KEY ("requestedById") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT;

ALTER TABLE "ImportRun" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportMapping" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ExternalIdentity" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "ImportManifest" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportManifest" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DeferredEdge" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DeferredEdge" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectInitiative" ADD FOREIGN KEY ("initiativeId") REFERENCES "Initiative" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectInitiative" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WorkspaceApiKey" ADD FOREIGN KEY ("membershipId") REFERENCES "WorkspaceMember" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "IssueStateHistory" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ProjectFile" ADD FOREIGN KEY ("projectId") REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportException" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportExceptionReview" ADD FOREIGN KEY ("exceptionId") REFERENCES "ImportException" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Reminder" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "Reminder" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "RecurringIssue" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "RecurringIssue" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "LinearExportPart" ADD FOREIGN KEY ("runId") REFERENCES "LinearExportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ReconciliationItem" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ImportCutoverDecision" ADD FOREIGN KEY ("checkpointId") REFERENCES "ImportCheckpoint" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "ResetDelivery" ADD FOREIGN KEY ("tokenHash") REFERENCES "VerificationToken" ("token") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "KnowledgeSpaceGrant" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "KnowledgeSpaceGrant" ADD FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "DocumentGrant" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE SET NULL;

ALTER TABLE "DocumentGrant" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE "WebauthnUser" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "AuthCeremony" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "EffectReceipt" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "OutboundDelivery" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ExternalEntityMap" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "PasskeyHandoff" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "TeamHierarchy" ADD FOREIGN KEY ("parentTeamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "TeamHierarchy" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "TeamHierarchy" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceLabel" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceEntityAlias" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "FavoriteFolder" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "FavoriteFolder" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "PersonalTabPreference" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "PersonalTabPreference" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "AskRequest" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "AskRequest" ADD FOREIGN KEY ("approvedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "AskRequest" ADD FOREIGN KEY ("askFormId") REFERENCES "AskForm" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "AskRequest" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "AskRequest" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "AskRequestMessage" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "AskRequestMessage" ADD FOREIGN KEY ("requestId") REFERENCES "AskRequest" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ExtensionInstallation" ADD FOREIGN KEY ("installedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "ExtensionInstallation" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ConnectorDelivery" ADD FOREIGN KEY ("installationId") REFERENCES "ExtensionInstallation" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ConnectorDelivery" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReview" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReview" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReview" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReviewThread" ADD FOREIGN KEY ("resolvedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReviewThread" ADD FOREIGN KEY ("authorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReviewThread" ADD FOREIGN KEY ("reviewId") REFERENCES "CodeReview" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReviewFinding" ADD FOREIGN KEY ("scanId") REFERENCES "CodeReviewScan" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReviewFinding" ADD FOREIGN KEY ("reportedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReviewFinding" ADD FOREIGN KEY ("decidedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "CodeReviewFinding" ADD FOREIGN KEY ("reviewId") REFERENCES "CodeReview" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "SlackIdentityMapping" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "SlackIdentityMapping" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "SlackIdentityMapping" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceAiPolicy" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ModelGatewayRequest" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "ModelGatewayRequest" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "AgentSkillInstall" ADD FOREIGN KEY ("installedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "AgentSkillInstall" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("decisionById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("skillInstallId") REFERENCES "AgentSkillInstall" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DelegatedAgentRun" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceEntitlement" ADD FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "WorkspaceEntitlement" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "WorkspaceUsageEvent" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "WorkspaceUsageEvent" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReviewRevision" ADD FOREIGN KEY ("reviewId") REFERENCES "CodeReview" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReviewScan" ADD FOREIGN KEY ("reviewId", "headSha") REFERENCES "CodeReviewRevision" ("reviewId", "headSha") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "CodeReviewScan" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "TriagePolicy" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "IssueLifecyclePolicy" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DashboardSubscription" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DashboardSubscription" ADD FOREIGN KEY ("dashboardId") REFERENCES "Dashboard" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DashboardDigest" ADD FOREIGN KEY ("notificationId") REFERENCES "Notification" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DashboardDigest" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DashboardDigest" ADD FOREIGN KEY ("dashboardId") REFERENCES "Dashboard" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ReleaseDeployment" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "ReleaseDeployment" ADD FOREIGN KEY ("releaseId") REFERENCES "Release" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ReleaseDeployment" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "TeamInviteDelegate" ADD FOREIGN KEY ("grantedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "TeamInviteDelegate" ADD FOREIGN KEY ("userId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "TeamInviteDelegate" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "LinearIssueSource" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "LinearIssueSource" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "ImportNotice" ADD FOREIGN KEY ("runId") REFERENCES "ImportRun" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DocumentEmbed" ADD FOREIGN KEY ("addedBy") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "DocumentEmbed" ADD FOREIGN KEY ("targetId") REFERENCES "Document" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "DocumentEmbed" ADD FOREIGN KEY ("documentId") REFERENCES "Document" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "IsolatedRunPolicy" ADD FOREIGN KEY ("updatedById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "IsolatedRunPolicy" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("decisionById") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("reviewId") REFERENCES "CodeReview" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON UPDATE NO ACTION ON DELETE SET NULL;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("issueId") REFERENCES "Issue" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("teamId") REFERENCES "Team" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

ALTER TABLE "IsolatedCodingRun" ADD FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON UPDATE NO ACTION ON DELETE CASCADE;

CREATE FUNCTION WorkspaceMember_role_revision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "WorkspaceMember" SET revision = OLD.revision + 1 WHERE id = NEW.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER WorkspaceMember_role_revision AFTER UPDATE OF role ON "WorkspaceMember" FOR EACH ROW WHEN (NEW.role <> OLD.role) EXECUTE FUNCTION WorkspaceMember_role_revision();

CREATE FUNCTION Webhook_revoke_pending() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "WebhookDelivery" SET status='canceled',"nextAttemptAt"=NULL,"lastError"='Subscription changed'
  WHERE "teamId"=NEW."teamId" AND "webhookId"=NEW.id AND status IN ('pending','processing','failed');
  RETURN NULL;
END;
$$;
CREATE TRIGGER Webhook_revoke_pending AFTER UPDATE OF "disabledAt",url,format,events,"resourceTypes" ON "Webhook" FOR EACH ROW WHEN (NEW."disabledAt" IS NOT NULL OR OLD.url<>NEW.url OR OLD.format<>NEW.format OR OLD.events<>NEW.events OR OLD."resourceTypes"<>NEW."resourceTypes") EXECUTE FUNCTION Webhook_revoke_pending();

CREATE FUNCTION Dashboard_member_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM "DashboardSubscription" WHERE "userId"=OLD."userId" AND "dashboardId" IN (SELECT id FROM "Dashboard" WHERE "teamId"=OLD."teamId");
  RETURN NULL;
END;
$$;
CREATE TRIGGER Dashboard_member_removed AFTER DELETE ON "Membership" FOR EACH ROW EXECUTE FUNCTION Dashboard_member_removed();

CREATE FUNCTION InsightReport_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM "DashboardWidget" WHERE "insightReportId"=OLD.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER InsightReport_removed AFTER DELETE ON "InsightReport" FOR EACH ROW EXECUTE FUNCTION InsightReport_removed();

CREATE FUNCTION TeamInviteDelegate_ended() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM "Invite" WHERE "teamId"=OLD."teamId" AND "invitedById"=OLD."userId" AND "acceptedAt" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER TeamInviteDelegate_ended AFTER DELETE ON "TeamInviteDelegate" FOR EACH ROW EXECUTE FUNCTION TeamInviteDelegate_ended();

CREATE FUNCTION TeamAccess_removed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM "TeamInviteDelegate" WHERE "teamId"=OLD."teamId" AND "userId"=OLD."userId";
 DELETE FROM "Invite" WHERE "teamId"=OLD."teamId" AND "invitedById"=OLD."userId" AND "acceptedAt" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER TeamAccess_removed AFTER DELETE ON "Membership" FOR EACH ROW EXECUTE FUNCTION TeamAccess_removed();

CREATE FUNCTION TeamAccess_role_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM "TeamInviteDelegate" WHERE "teamId"=OLD."teamId" AND "userId"=OLD."userId";
 DELETE FROM "Invite" WHERE "teamId"=OLD."teamId" AND "invitedById"=OLD."userId" AND "acceptedAt" IS NULL;
  RETURN NULL;
END;
$$;
CREATE TRIGGER TeamAccess_role_changed AFTER UPDATE OF role ON "Membership" FOR EACH ROW WHEN (OLD.role<>NEW.role) EXECUTE FUNCTION TeamAccess_role_changed();

CREATE FUNCTION TeamAccess_visibility() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE "TeamHierarchy" SET "isPrivate"=NEW."isPrivate","updatedAt"=greatest("updatedAt"+1,NEW."updatedAt") WHERE "teamId"=NEW.id;
  RETURN NULL;
END;
$$;
CREATE TRIGGER TeamAccess_visibility AFTER UPDATE OF "isPrivate" ON "Team" FOR EACH ROW WHEN (OLD."isPrivate"<>NEW."isPrivate") EXECUTE FUNCTION TeamAccess_visibility();


CREATE TABLE "SearchDocumentFts" (
    doc_id text PRIMARY KEY, team_id text NOT NULL, kind text NOT NULL,
    title text NOT NULL, body text NOT NULL,
    document tsvector GENERATED ALWAYS AS (
      setweight(to_tsvector('simple',title),'A') || setweight(to_tsvector('simple',body),'B')
    ) STORED
);
CREATE INDEX search_document_gin ON "SearchDocumentFts" USING gin(document);

CREATE TABLE installation (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    id text UNIQUE NOT NULL, owner_sub text NOT NULL, bucket text NOT NULL,
    storage text, key_version integer NOT NULL DEFAULT 1,
    ready boolean NOT NULL DEFAULT false
);
CREATE TABLE objects (
    key text PRIMARY KEY, size bigint NOT NULL, digest text NOT NULL,
    state text NOT NULL CHECK(state IN ('uploading','ready','deleting')),
    changed timestamptz NOT NULL DEFAULT now()
);

