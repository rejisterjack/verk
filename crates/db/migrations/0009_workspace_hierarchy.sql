-- Nested team hierarchy, workspace-level labels, canonical entity aliases,
-- favorite folders, and personal per-tab display/filter defaults.

CREATE TABLE IF NOT EXISTS "TeamHierarchy" (
  "teamId" TEXT NOT NULL PRIMARY KEY REFERENCES "Team"("id") ON DELETE CASCADE,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "parentTeamId" TEXT REFERENCES "Team"("id") ON DELETE SET NULL,
  "isPrivate" INTEGER NOT NULL DEFAULT 0 CHECK ("isPrivate" IN (0, 1)),
  "allowedDomainsJson" TEXT NOT NULL DEFAULT '[]',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  CHECK ("parentTeamId" IS NULL OR "parentTeamId" <> "teamId")
);
CREATE INDEX IF NOT EXISTS "TeamHierarchy_workspace_parent_idx" ON "TeamHierarchy"("workspaceId", "parentTeamId");

CREATE TABLE IF NOT EXISTS "WorkspaceLabel" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "color" TEXT NOT NULL DEFAULT '#6b7280',
  "description" TEXT,
  "retiredAt" INTEGER,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "name")
);

CREATE TABLE IF NOT EXISTS "WorkspaceEntityAlias" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "entityKind" TEXT NOT NULL CHECK ("entityKind" IN ('workspace', 'team', 'issue', 'project', 'document', 'view')),
  "oldSlugOrKey" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "createdAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "entityKind", "oldSlugOrKey")
);
CREATE INDEX IF NOT EXISTS "WorkspaceEntityAlias_target_idx" ON "WorkspaceEntityAlias"("workspaceId", "entityKind", "targetId");

CREATE TABLE IF NOT EXISTS "FavoriteFolder" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "name" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("userId", "teamId", "name")
);

CREATE TABLE IF NOT EXISTS "PersonalTabPreference" (
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "teamId" TEXT NOT NULL REFERENCES "Team"("id") ON DELETE CASCADE,
  "tabKey" TEXT NOT NULL CHECK ("tabKey" IN ('assigned', 'created', 'subscribed', 'activity')),
  "layoutJson" TEXT NOT NULL DEFAULT '{}',
  "filtersJson" TEXT NOT NULL DEFAULT '{}',
  "sortJson" TEXT NOT NULL DEFAULT '{}',
  "updatedAt" INTEGER NOT NULL,
  PRIMARY KEY ("userId", "teamId", "tabKey")
);