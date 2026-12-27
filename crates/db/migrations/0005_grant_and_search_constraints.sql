-- Rebuild only the two leaf grant tables in the migration transaction. The
-- reference knowledge migration uses ON DELETE SET NULL for workspaceId.
-- No other table has a foreign key to either grant table.

CREATE TABLE "KnowledgeSpaceGrant_new" (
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
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "KnowledgeSpaceGrant_new" ("id", "spaceId", "subjectType", "subjectId", "capability", "grantedById", "expiresAt", "createdAt", "workspaceId")
  SELECT "id", "spaceId", "subjectType", "subjectId", "capability", "grantedById", "expiresAt", "createdAt", "workspaceId" FROM "KnowledgeSpaceGrant";
DROP TABLE "KnowledgeSpaceGrant";
ALTER TABLE "KnowledgeSpaceGrant_new" RENAME TO "KnowledgeSpaceGrant";
CREATE UNIQUE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_spaceId_subjectType_subjectId_key" ON "KnowledgeSpaceGrant" ("spaceId", "subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_subjectType_subjectId_idx" ON "KnowledgeSpaceGrant" ("subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "KnowledgeSpaceGrant_workspaceId_idx" ON "KnowledgeSpaceGrant" ("workspaceId");

CREATE TABLE "DocumentGrant_new" (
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
  FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "DocumentGrant_new" ("id", "documentId", "subjectType", "subjectId", "capability", "grantedById", "expiresAt", "createdAt", "workspaceId")
  SELECT "id", "documentId", "subjectType", "subjectId", "capability", "grantedById", "expiresAt", "createdAt", "workspaceId" FROM "DocumentGrant";
DROP TABLE "DocumentGrant";
ALTER TABLE "DocumentGrant_new" RENAME TO "DocumentGrant";
CREATE UNIQUE INDEX IF NOT EXISTS "DocumentGrant_documentId_subjectType_subjectId_key" ON "DocumentGrant" ("documentId", "subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "DocumentGrant_subjectType_subjectId_idx" ON "DocumentGrant" ("subjectType", "subjectId");
CREATE INDEX IF NOT EXISTS "DocumentGrant_workspaceId_idx" ON "DocumentGrant" ("workspaceId");

-- SQLite accepted the quoted misspelling as a constant expression.
DROP INDEX IF EXISTS "SearchDocument_title)_idx";
CREATE INDEX "SearchDocument_title_idx" ON "SearchDocument" ("title");
