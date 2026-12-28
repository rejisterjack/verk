-- GitHub for Verk Desktop: read-only GitHub App integration, multi-device sync,
-- issue development linking, review/check summaries, opt-in workflow automation,
-- delivery signals, and one-way GitHub Issues import.

CREATE TABLE "GitHubConnection" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL UNIQUE REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "ownerUserId" text NOT NULL REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    "ownerGoogleSub" text,
    "githubUserId" bigint NOT NULL,
    "githubLogin" text NOT NULL,
    "githubName" text,
    "githubAvatarUrl" text,
    "appId" text NOT NULL,
    "appSlug" text NOT NULL,
    "credentialNamespace" text NOT NULL DEFAULT 'github_desktop_app' CHECK ("credentialNamespace" = 'github_desktop_app'),
    "encryptedGrant" text,
    "accessTokenExpiresAt" bigint,
    "refreshTokenExpiresAt" bigint,
    "generation" bigint NOT NULL DEFAULT 1,
    "refreshClaimId" text,
    "refreshClaimedBy" text,
    "refreshClaimExpiresAt" bigint,
    "state" text NOT NULL CHECK ("state" IN ('connected', 'paused', 'reconnect_required', 'disconnected', 'error')),
    "lastValidatedAt" bigint,
    "lastErrorCode" text,
    "lastErrorMessage" text,
    "featureFlagsJson" text NOT NULL DEFAULT '{}',
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL
);

CREATE TABLE "GitHubInstallation" (
    "id" text NOT NULL PRIMARY KEY,
    "connectionId" text NOT NULL REFERENCES "GitHubConnection" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "installationId" bigint NOT NULL,
    "accountId" bigint NOT NULL,
    "accountLogin" text NOT NULL,
    "accountType" text NOT NULL CHECK ("accountType" IN ('User', 'Organization')),
    "targetType" text NOT NULL DEFAULT 'User',
    "repositorySelection" text NOT NULL DEFAULT 'selected',
    "permissionsJson" text NOT NULL DEFAULT '{}',
    "suspendedAt" bigint,
    "approvalPending" bigint NOT NULL DEFAULT 0 CHECK ("approvalPending" IN (0, 1)),
    "lastVerifiedAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("connectionId", "installationId")
);

CREATE TABLE "GitHubRepository" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "connectionId" text NOT NULL REFERENCES "GitHubConnection" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "installationId" text NOT NULL REFERENCES "GitHubInstallation" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "githubRepoId" bigint NOT NULL,
    "ownerId" bigint NOT NULL,
    "ownerLogin" text NOT NULL,
    "name" text NOT NULL,
    "fullName" text NOT NULL,
    "privateRepo" bigint NOT NULL DEFAULT 1 CHECK ("privateRepo" IN (0, 1)),
    "defaultBranch" text NOT NULL DEFAULT 'main',
    "htmlUrl" text NOT NULL,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "projectId" text REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "enabled" bigint NOT NULL DEFAULT 1 CHECK ("enabled" IN (0, 1)),
    "pausedReason" text,
    "ownerTransferPending" bigint NOT NULL DEFAULT 0 CHECK ("ownerTransferPending" IN (0, 1)),
    "mappingGeneration" bigint NOT NULL DEFAULT 1,
    "baselineCompletedAt" bigint,
    "baselineCutoffAt" bigint,
    "backfillDays" bigint NOT NULL DEFAULT 30 CHECK ("backfillDays" >= 1 AND "backfillDays" <= 3650),
    "muted" bigint NOT NULL DEFAULT 0 CHECK ("muted" IN (0, 1)),
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("workspaceId", "githubRepoId")
);

CREATE TABLE "GitHubPullRequest" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "GitHubRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "githubPrId" bigint NOT NULL,
    "number" bigint NOT NULL CHECK ("number" > 0),
    "title" text NOT NULL,
    "htmlUrl" text NOT NULL,
    "state" text NOT NULL CHECK ("state" IN ('open', 'closed', 'merged')),
    "draft" bigint NOT NULL DEFAULT 0 CHECK ("draft" IN (0, 1)),
    "headRef" text NOT NULL,
    "headSha" text NOT NULL,
    "headRepoFullName" text,
    "isFork" bigint NOT NULL DEFAULT 0 CHECK ("isFork" IN (0, 1)),
    "baseRef" text NOT NULL,
    "baseSha" text NOT NULL,
    "authorLogin" text NOT NULL,
    "authorId" bigint,
    "authorType" text NOT NULL DEFAULT 'User',
    "merged" bigint NOT NULL DEFAULT 0 CHECK ("merged" IN (0, 1)),
    "mergedAt" bigint,
    "closedAt" bigint,
    "providerUpdatedAt" bigint NOT NULL,
    "reviewSummaryState" text NOT NULL DEFAULT 'none' CHECK ("reviewSummaryState" IN ('none', 'pending', 'changes_requested', 'approved', 'commented', 'dismissed', 'unknown')),
    "reviewApprovedCount" bigint NOT NULL DEFAULT 0,
    "reviewChangesRequestedCount" bigint NOT NULL DEFAULT 0,
    "reviewCommentCount" bigint NOT NULL DEFAULT 0,
    "reviewHeadSha" text,
    "checkSummaryState" text NOT NULL DEFAULT 'missing' CHECK ("checkSummaryState" IN ('missing', 'pending', 'failing', 'passing', 'unknown')),
    "checkTotalCount" bigint NOT NULL DEFAULT 0,
    "checkPassingCount" bigint NOT NULL DEFAULT 0,
    "checkFailingCount" bigint NOT NULL DEFAULT 0,
    "checkPendingCount" bigint NOT NULL DEFAULT 0,
    "checkHeadSha" text,
    "checksSummaryJson" text NOT NULL DEFAULT '[]',
    "reviewsSummaryJson" text NOT NULL DEFAULT '[]',
    "hiddenByRevocation" bigint NOT NULL DEFAULT 0 CHECK ("hiddenByRevocation" IN (0, 1)),
    "lastSyncedAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("repositoryId", "number")
);

CREATE TABLE "GitHubIssueReference" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "GitHubRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "pullRequestId" text NOT NULL REFERENCES "GitHubPullRequest" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "providerObjectKey" text NOT NULL,
    "provenance" text NOT NULL CHECK ("provenance" IN ('auto_branch', 'auto_title', 'auto_body', 'suggested_fork', 'suggested_body', 'manual')),
    "status" text NOT NULL CHECK ("status" IN ('confirmed', 'suggested', 'ignored', 'unlinked')),
    "isPrimary" bigint NOT NULL DEFAULT 0 CHECK ("isPrimary" IN (0, 1)),
    "isRequired" bigint NOT NULL DEFAULT 0 CHECK ("isRequired" IN (0, 1)),
    "firstSeenAt" bigint NOT NULL,
    "confirmedAt" bigint,
    "confirmedById" text REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "ignoredAt" bigint,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("issueId", "providerObjectKey")
);

CREATE TABLE "GitHubSyncState" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "connectionId" text NOT NULL REFERENCES "GitHubConnection" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text REFERENCES "GitHubRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "resource" text NOT NULL CHECK ("resource" IN ('installations', 'repositories', 'pull_requests', 'reviews_and_checks', 'backfill')),
    "cursor" text,
    "etag" text,
    "lastModified" text,
    "lastProviderUpdatedAt" bigint,
    "lastSuccessAt" bigint,
    "lastAttemptAt" bigint,
    "nextRunAt" bigint NOT NULL,
    "leaseOwner" text,
    "leaseExpiresAt" bigint,
    "leaseGeneration" bigint NOT NULL DEFAULT 1,
    "consecutiveFailures" bigint NOT NULL DEFAULT 0,
    "rateLimitRemaining" bigint,
    "rateLimitResetAt" bigint,
    "lastErrorCode" text,
    "lastErrorMessage" text,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL
);

CREATE UNIQUE INDEX "GitHubSyncState_conn_repo_resource_key"
    ON "GitHubSyncState" ("connectionId", "repositoryId", "resource")
    WHERE "repositoryId" IS NOT NULL;

CREATE UNIQUE INDEX "GitHubSyncState_conn_nullrepo_resource_key"
    ON "GitHubSyncState" ("connectionId", "resource")
    WHERE "repositoryId" IS NULL;

CREATE TABLE "GitHubTeamPolicy" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL UNIQUE REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "killSwitch" bigint NOT NULL DEFAULT 0 CHECK ("killSwitch" IN (0, 1)),
    "ruleVersion" bigint NOT NULL DEFAULT 1,
    "enableDevelopmentStarted" bigint NOT NULL DEFAULT 0 CHECK ("enableDevelopmentStarted" IN (0, 1)),
    "developmentStartedStatusId" text REFERENCES "WorkflowStatus" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "enableReviewReady" bigint NOT NULL DEFAULT 0 CHECK ("enableReviewReady" IN (0, 1)),
    "reviewReadyStatusId" text REFERENCES "WorkflowStatus" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "enableMergedCompletion" bigint NOT NULL DEFAULT 0 CHECK ("enableMergedCompletion" IN (0, 1)),
    "mergedCompletionStatusId" text REFERENCES "WorkflowStatus" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "completionMode" text NOT NULL DEFAULT 'primary_or_single' CHECK ("completionMode" IN ('primary_or_single', 'all_required')),
    "allowedTargetBranchesJson" text NOT NULL DEFAULT '[]',
    "excludeBots" bigint NOT NULL DEFAULT 1 CHECK ("excludeBots" IN (0, 1)),
    "excludeForks" bigint NOT NULL DEFAULT 1 CHECK ("excludeForks" IN (0, 1)),
    "updatedById" text REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL
);

CREATE TABLE "GitHubEffect" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "pullRequestId" text REFERENCES "GitHubPullRequest" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "transitionKey" text NOT NULL,
    "ruleKind" text NOT NULL CHECK ("ruleKind" IN ('development_started', 'review_ready', 'merged_completion')),
    "ruleVersion" bigint NOT NULL,
    "sourceSnapshotJson" text NOT NULL DEFAULT '{}',
    "outcome" text NOT NULL,
    "reason" text NOT NULL,
    "issueRevisionBefore" bigint,
    "issueRevisionAfter" bigint,
    "appliedAt" bigint NOT NULL,
    UNIQUE ("transitionKey", "issueId", "ruleKind", "ruleVersion")
);

CREATE TABLE "GitHubIssueOptOut" (
    "issueId" text NOT NULL PRIMARY KEY REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "optedOut" bigint NOT NULL DEFAULT 1 CHECK ("optedOut" IN (0, 1)),
    "updatedById" text REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "updatedAt" bigint NOT NULL
);

CREATE TABLE "GitHubImportedIssue" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "GitHubRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "githubRepoId" bigint NOT NULL,
    "githubIssueNumber" bigint NOT NULL CHECK ("githubIssueNumber" > 0),
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "importedAt" bigint NOT NULL,
    "sourceUpdatedAt" bigint,
    UNIQUE ("workspaceId", "githubRepoId", "githubIssueNumber")
);

CREATE TABLE "GitHubDeliverySignal" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "GitHubRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "kind" text NOT NULL CHECK ("kind" IN ('branch', 'commit', 'release', 'workflow_run', 'deployment')),
    "externalId" text NOT NULL,
    "name" text NOT NULL,
    "sha" text,
    "environment" text,
    "state" text NOT NULL,
    "htmlUrl" text NOT NULL,
    "linkedPrId" text REFERENCES "GitHubPullRequest" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "providerUpdatedAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("repositoryId", "kind", "externalId")
);

-- Indexes for due sync work, issue references, PR freshness, effects, and delivery signals
CREATE INDEX "GitHubInstallation_workspaceId_idx" ON "GitHubInstallation" ("workspaceId");
CREATE INDEX "GitHubRepository_workspaceId_teamId_idx" ON "GitHubRepository" ("workspaceId", "teamId", "enabled");
CREATE INDEX "GitHubRepository_fullName_idx" ON "GitHubRepository" ("workspaceId", lower("fullName"));
CREATE INDEX "GitHubPullRequest_repo_state_updated_idx" ON "GitHubPullRequest" ("repositoryId", "state", "providerUpdatedAt" DESC);
CREATE INDEX "GitHubPullRequest_team_state_idx" ON "GitHubPullRequest" ("teamId", "state", "hiddenByRevocation");
CREATE INDEX "GitHubIssueReference_issueId_status_idx" ON "GitHubIssueReference" ("issueId", "status");
CREATE INDEX "GitHubIssueReference_pullRequestId_idx" ON "GitHubIssueReference" ("pullRequestId");
CREATE INDEX "GitHubIssueReference_teamId_idx" ON "GitHubIssueReference" ("teamId", "status");
CREATE INDEX "GitHubSyncState_due_idx" ON "GitHubSyncState" ("nextRunAt", "leaseExpiresAt");
CREATE INDEX "GitHubSyncState_workspaceId_idx" ON "GitHubSyncState" ("workspaceId", "repositoryId");
CREATE INDEX "GitHubEffect_issueId_appliedAt_idx" ON "GitHubEffect" ("issueId", "appliedAt" DESC);
CREATE INDEX "GitHubEffect_teamId_appliedAt_idx" ON "GitHubEffect" ("teamId", "appliedAt" DESC);
CREATE INDEX "GitHubDeliverySignal_repo_sha_idx" ON "GitHubDeliverySignal" ("repositoryId", "sha");
CREATE INDEX "GitHubDeliverySignal_team_updated_idx" ON "GitHubDeliverySignal" ("teamId", "providerUpdatedAt" DESC);

-- Extend PostgreSQL change notifications so all connected devices invalidate queries promptly
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubConnection" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubInstallation" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubRepository" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubPullRequest" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubIssueReference" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubSyncState" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubTeamPolicy" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubEffect" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubIssueOptOut" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubImportedIssue" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "GitHubDeliverySignal" FOR EACH ROW EXECUTE FUNCTION invalidate();