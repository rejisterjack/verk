-- Multi-provider SCM desktop integrations: GitLab, Bitbucket, and Azure DevOps.
-- Uses isolated credential namespaces, workspace-scoped 1-repo-to-1-team routing,
-- PostgreSQL SKIP LOCKED sync state with fencing generations, normalized MR/PR
-- snapshots, fork/body suggestion trust boundaries, and opt-in workflow automation.

CREATE TABLE "ScmConnection" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
    "ownerUserId" text NOT NULL REFERENCES "User" ("id") ON UPDATE CASCADE ON DELETE RESTRICT,
    "ownerGoogleSub" text,
    "instanceUrl" text NOT NULL,
    "organizationName" text,
    "externalUserId" text NOT NULL,
    "externalLogin" text NOT NULL,
    "externalDisplayName" text,
    "credentialNamespace" text NOT NULL CHECK ("credentialNamespace" IN ('gitlab_desktop_app', 'bitbucket_desktop_app', 'azure_devops_desktop_app')),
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
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("workspaceId", "provider")
);

CREATE TABLE "ScmRepository" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "connectionId" text NOT NULL REFERENCES "ScmConnection" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
    "externalRepoId" text NOT NULL,
    "ownerNamespace" text NOT NULL,
    "name" text NOT NULL,
    "fullName" text NOT NULL,
    "privateRepo" bigint NOT NULL DEFAULT 1 CHECK ("privateRepo" IN (0, 1)),
    "defaultBranch" text NOT NULL DEFAULT 'main',
    "htmlUrl" text NOT NULL,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "projectId" text REFERENCES "Project" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
    "enabled" bigint NOT NULL DEFAULT 1 CHECK ("enabled" IN (0, 1)),
    "pausedReason" text,
    "mappingGeneration" bigint NOT NULL DEFAULT 1,
    "baselineCompletedAt" bigint,
    "baselineCutoffAt" bigint,
    "backfillDays" bigint NOT NULL DEFAULT 30 CHECK ("backfillDays" >= 1 AND "backfillDays" <= 3650),
    "muted" bigint NOT NULL DEFAULT 0 CHECK ("muted" IN (0, 1)),
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("workspaceId", "provider", "externalRepoId")
);

CREATE TABLE "ScmChangeRequest" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "ScmRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
    "externalCrId" text NOT NULL,
    "number" bigint NOT NULL CHECK ("number" > 0),
    "title" text NOT NULL,
    "htmlUrl" text NOT NULL,
    "state" text NOT NULL CHECK ("state" IN ('open', 'closed', 'merged')),
    "draft" bigint NOT NULL DEFAULT 0 CHECK ("draft" IN (0, 1)),
    "headRef" text NOT NULL,
    "headSha" text NOT NULL,
    "isFork" bigint NOT NULL DEFAULT 0 CHECK ("isFork" IN (0, 1)),
    "baseRef" text NOT NULL,
    "baseSha" text NOT NULL,
    "authorLogin" text NOT NULL,
    "authorType" text NOT NULL DEFAULT 'User',
    "merged" bigint NOT NULL DEFAULT 0 CHECK ("merged" IN (0, 1)),
    "mergedAt" bigint,
    "closedAt" bigint,
    "providerUpdatedAt" bigint NOT NULL,
    "reviewSummaryState" text NOT NULL DEFAULT 'none' CHECK ("reviewSummaryState" IN ('none', 'pending', 'changes_requested', 'approved', 'commented', 'dismissed', 'unknown')),
    "reviewApprovedCount" bigint NOT NULL DEFAULT 0,
    "reviewChangesRequestedCount" bigint NOT NULL DEFAULT 0,
    "reviewHeadSha" text,
    "reviewsSummaryJson" text NOT NULL DEFAULT '[]',
    "checkSummaryState" text NOT NULL DEFAULT 'missing' CHECK ("checkSummaryState" IN ('missing', 'pending', 'failing', 'passing', 'unknown')),
    "checkTotalCount" bigint NOT NULL DEFAULT 0,
    "checkPassingCount" bigint NOT NULL DEFAULT 0,
    "checkFailingCount" bigint NOT NULL DEFAULT 0,
    "checkPendingCount" bigint NOT NULL DEFAULT 0,
    "checkHeadSha" text,
    "checksSummaryJson" text NOT NULL DEFAULT '[]',
    "hiddenByRevocation" bigint NOT NULL DEFAULT 0 CHECK ("hiddenByRevocation" IN (0, 1)),
    "lastSyncedAt" bigint NOT NULL,
    "createdAt" bigint NOT NULL,
    "updatedAt" bigint NOT NULL,
    UNIQUE ("repositoryId", "number")
);

CREATE TABLE "ScmIssueReference" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "ScmRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "changeRequestId" text NOT NULL REFERENCES "ScmChangeRequest" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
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

CREATE TABLE "ScmSyncState" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "connectionId" text NOT NULL REFERENCES "ScmConnection" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "repositoryId" text NOT NULL REFERENCES "ScmRepository" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
    "resource" text NOT NULL CHECK ("resource" IN ('repositories', 'change_requests', 'reviews_and_checks', 'backfill')),
    "cursor" text,
    "etag" text,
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
    "updatedAt" bigint NOT NULL,
    UNIQUE ("connectionId", "repositoryId", "resource")
);

CREATE TABLE "ScmTeamPolicy" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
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
    "updatedAt" bigint NOT NULL,
    UNIQUE ("teamId", "provider")
);

CREATE TABLE "ScmEffect" (
    "id" text NOT NULL PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "teamId" text NOT NULL REFERENCES "Team" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "provider" text NOT NULL CHECK ("provider" IN ('gitlab', 'bitbucket', 'azure_devops')),
    "issueId" text NOT NULL REFERENCES "Issue" ("id") ON UPDATE CASCADE ON DELETE CASCADE,
    "changeRequestId" text REFERENCES "ScmChangeRequest" ("id") ON UPDATE CASCADE ON DELETE SET NULL,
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

-- Indexes for due sync work, issue references, CR freshness, and effects
CREATE INDEX "ScmRepository_ws_prov_team_idx" ON "ScmRepository" ("workspaceId", "provider", "teamId", "enabled");
CREATE INDEX "ScmRepository_ws_prov_name_idx" ON "ScmRepository" ("workspaceId", "provider", lower("fullName"));
CREATE INDEX "ScmChangeRequest_repo_state_updated_idx" ON "ScmChangeRequest" ("repositoryId", "state", "providerUpdatedAt" DESC);
CREATE INDEX "ScmChangeRequest_team_prov_state_idx" ON "ScmChangeRequest" ("teamId", "provider", "state", "hiddenByRevocation");
CREATE INDEX "ScmIssueReference_issueId_status_idx" ON "ScmIssueReference" ("issueId", "status");
CREATE INDEX "ScmIssueReference_crId_idx" ON "ScmIssueReference" ("changeRequestId");
CREATE INDEX "ScmSyncState_due_idx" ON "ScmSyncState" ("nextRunAt", "leaseExpiresAt");
CREATE INDEX "ScmSyncState_ws_prov_idx" ON "ScmSyncState" ("workspaceId", "provider", "repositoryId");
CREATE INDEX "ScmEffect_issueId_appliedAt_idx" ON "ScmEffect" ("issueId", "appliedAt" DESC);
CREATE INDEX "ScmEffect_team_prov_appliedAt_idx" ON "ScmEffect" ("teamId", "provider", "appliedAt" DESC);

-- Extend PostgreSQL change notifications so all connected devices invalidate queries promptly
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmConnection" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmRepository" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmChangeRequest" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmIssueReference" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmSyncState" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmTeamPolicy" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ScmEffect" FOR EACH ROW EXECUTE FUNCTION invalidate();