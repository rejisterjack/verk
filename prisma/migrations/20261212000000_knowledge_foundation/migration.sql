-- Knowledge foundation (stage 1): additive columns, enums and tables for workspace
-- knowledge spaces, page trees, lifecycle, immutable revisions, grants and document links.
-- Nothing is deleted; every existing document, revision and comment keeps working.

-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- CreateEnum
CREATE TYPE "DocumentLifecycle" AS ENUM ('DRAFT', 'IN_REVIEW', 'APPROVED', 'DEPRECATED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DocumentRevisionKind" AS ENUM ('AUTOSAVE', 'CHECKPOINT', 'REVIEW', 'PUBLISH', 'RESTORE', 'AGENT_PROPOSAL');

-- CreateEnum
CREATE TYPE "DocumentChangeSource" AS ENUM ('WEB', 'API', 'MCP', 'IMPORT', 'RESTORE', 'AGENT', 'COLLABORATION');

-- CreateEnum
CREATE TYPE "KnowledgeVisibility" AS ENUM ('WORKSPACE', 'RESTRICTED');

-- CreateEnum
CREATE TYPE "KnowledgeCapability" AS ENUM ('VIEW', 'COMMENT', 'EDIT', 'MANAGE');

-- CreateEnum
CREATE TYPE "KnowledgeGrantSubject" AS ENUM ('USER', 'TEAM', 'SERVICE_ACCOUNT');

-- CreateEnum
CREATE TYPE "DocumentLinkKind" AS ENUM ('PROJECT', 'INITIATIVE', 'PHASE', 'ISSUE', 'MILESTONE');

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "approvedRevisionId" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "currentRevisionId" TEXT,
ADD COLUMN     "inheritAccess" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "lifecycle" "DocumentLifecycle" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "reviewDueAt" TIMESTAMP(3),
ADD COLUMN     "reviewIntervalDays" INTEGER,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "slug" TEXT,
ADD COLUMN     "spaceId" TEXT,
ADD COLUMN     "workspaceId" TEXT;

-- AlterTable
ALTER TABLE "DocumentComment" ADD COLUMN     "anchor" JSONB,
ADD COLUMN     "parentId" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvedById" TEXT;

-- AlterTable
ALTER TABLE "DocumentRevision" ADD COLUMN     "changeSource" "DocumentChangeSource" NOT NULL DEFAULT 'WEB',
ADD COLUMN     "changeSummary" TEXT,
ADD COLUMN     "contentHash" TEXT,
ADD COLUMN     "kind" "DocumentRevisionKind" NOT NULL DEFAULT 'AUTOSAVE',
ADD COLUMN     "revisionNumber" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "KnowledgeSpace" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "teamId" TEXT,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "visibility" "KnowledgeVisibility" NOT NULL DEFAULT 'WORKSPACE',
    "defaultCapability" "KnowledgeCapability" NOT NULL DEFAULT 'VIEW',
    "reviewIntervalDays" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "KnowledgeSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeSpaceGrant" (
    "id" TEXT NOT NULL,
    "spaceId" TEXT NOT NULL,
    "subjectType" "KnowledgeGrantSubject" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "capability" "KnowledgeCapability" NOT NULL DEFAULT 'VIEW',
    "grantedById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "workspaceId" TEXT,

    CONSTRAINT "KnowledgeSpaceGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentGrant" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "subjectType" "KnowledgeGrantSubject" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "capability" "KnowledgeCapability" NOT NULL DEFAULT 'VIEW',
    "grantedById" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "workspaceId" TEXT,

    CONSTRAINT "DocumentGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentLink" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "kind" "DocumentLinkKind" NOT NULL,
    "projectId" TEXT,
    "initiativeId" TEXT,
    "issueId" TEXT,
    "milestoneId" TEXT,
    "canonicalPin" BOOLEAN NOT NULL DEFAULT false,
    "pinnedById" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentLink_pkey" PRIMARY KEY ("id")
);


-- A link row points at exactly one thing. PHASE rows arrive with the phases migration,
-- which must extend this constraint with its phase column.
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_target_check"
    CHECK (("projectId" IS NOT NULL) OR ("initiativeId" IS NOT NULL) OR ("issueId" IS NOT NULL) OR ("milestoneId" IS NOT NULL));

-- Backfill: one default knowledge space per team. The team slug is globally unique, so the
-- per-workspace slug constraint holds even when several teams share a workspace. EDIT keeps
-- today's behaviour: every member of the team could already edit its documents.
INSERT INTO "KnowledgeSpace" ("id", "workspaceId", "teamId", "name", "slug", "description", "visibility", "defaultCapability", "reviewIntervalDays", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, t."workspaceId", t."id", t."name", t."slug",
       'Default knowledge space for ' || t."name", 'WORKSPACE', 'EDIT', NULL, now(), now()
FROM "Team" t;

-- Backfill: number the existing per-document snapshots 1..k (oldest first) so the new
-- (documentId, revisionNumber) unique index can be created, and hash their bodies.
UPDATE "DocumentRevision" r
SET "revisionNumber" = seq.n
FROM (
    SELECT "id", ROW_NUMBER() OVER (PARTITION BY "documentId" ORDER BY "createdAt" ASC, "id" ASC) AS n
    FROM "DocumentRevision"
) seq
WHERE seq."id" = r."id";

UPDATE "DocumentRevision"
SET "contentHash" = encode(digest("body", 'sha256'), 'hex')
WHERE "contentHash" IS NULL;

-- Backfill: one PUBLISH revision per document capturing its current content, so
-- currentRevisionId / approvedRevisionId point at real immutable revisions from day one.
INSERT INTO "DocumentRevision" ("id", "documentId", "title", "body", "authorId", "createdAt", "revisionNumber", "contentHash", "kind", "changeSource", "changeSummary")
SELECT gen_random_uuid()::text, d."id", d."title", d."body", d."updatedById", now(),
       COALESCE(m."maxn", 0) + 1,
       encode(digest(d."body", 'sha256'), 'hex'),
       'PUBLISH', 'IMPORT', 'Backfilled publish revision (content at migration time)'
FROM "Document" d
LEFT JOIN (
    SELECT "documentId", MAX("revisionNumber") AS "maxn"
    FROM "DocumentRevision"
    GROUP BY "documentId"
) m ON m."documentId" = d."id";

-- Backfill: point every document at its publish revision. Existing content is published and
-- readable today, so it enters the new lifecycle as APPROVED.
WITH latest_revision AS (
    SELECT DISTINCT ON ("documentId") "documentId", "id"
    FROM "DocumentRevision"
    ORDER BY "documentId", "revisionNumber" DESC
)
UPDATE "Document" d
SET "currentRevisionId" = latest_revision."id",
    "approvedRevisionId" = latest_revision."id",
    "revision" = 1,
    "workspaceId" = t."workspaceId",
    "spaceId" = ks."id",
    "lifecycle" = 'APPROVED'
FROM "Team" t,
     "KnowledgeSpace" ks,
     latest_revision
WHERE d."teamId" = t."id"
  AND ks."teamId" = t."id"
  AND latest_revision."documentId" = d."id";

-- Backfill: scalar project/initiative associations become canonical-pinned link records.
INSERT INTO "DocumentLink" ("id", "documentId", "kind", "projectId", "canonicalPin", "createdById", "createdAt")
SELECT gen_random_uuid()::text, d."id", 'PROJECT', d."projectId", true, d."updatedById", now()
FROM "Document" d
WHERE d."projectId" IS NOT NULL;

INSERT INTO "DocumentLink" ("id", "documentId", "kind", "initiativeId", "canonicalPin", "createdById", "createdAt")
SELECT gen_random_uuid()::text, d."id", 'INITIATIVE', d."initiativeId", true, d."updatedById", now()
FROM "Document" d
WHERE d."initiativeId" IS NOT NULL;

-- CreateIndex
CREATE INDEX "KnowledgeSpace_workspaceId_visibility_idx" ON "KnowledgeSpace"("workspaceId", "visibility");

-- CreateIndex
CREATE INDEX "KnowledgeSpace_teamId_idx" ON "KnowledgeSpace"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeSpace_workspaceId_slug_key" ON "KnowledgeSpace"("workspaceId", "slug");

-- CreateIndex
CREATE INDEX "KnowledgeSpaceGrant_subjectType_subjectId_idx" ON "KnowledgeSpaceGrant"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "KnowledgeSpaceGrant_workspaceId_idx" ON "KnowledgeSpaceGrant"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeSpaceGrant_spaceId_subjectType_subjectId_key" ON "KnowledgeSpaceGrant"("spaceId", "subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "DocumentGrant_subjectType_subjectId_idx" ON "DocumentGrant"("subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "DocumentGrant_workspaceId_idx" ON "DocumentGrant"("workspaceId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentGrant_documentId_subjectType_subjectId_key" ON "DocumentGrant"("documentId", "subjectType", "subjectId");

-- CreateIndex
CREATE INDEX "DocumentLink_documentId_kind_idx" ON "DocumentLink"("documentId", "kind");

-- CreateIndex
CREATE INDEX "DocumentLink_projectId_idx" ON "DocumentLink"("projectId");

-- CreateIndex
CREATE INDEX "DocumentLink_initiativeId_idx" ON "DocumentLink"("initiativeId");

-- CreateIndex
CREATE INDEX "DocumentLink_issueId_idx" ON "DocumentLink"("issueId");

-- CreateIndex
CREATE INDEX "DocumentLink_milestoneId_idx" ON "DocumentLink"("milestoneId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLink_documentId_projectId_key" ON "DocumentLink"("documentId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLink_documentId_initiativeId_key" ON "DocumentLink"("documentId", "initiativeId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLink_documentId_issueId_key" ON "DocumentLink"("documentId", "issueId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLink_documentId_milestoneId_key" ON "DocumentLink"("documentId", "milestoneId");

-- CreateIndex
CREATE INDEX "Document_workspaceId_idx" ON "Document"("workspaceId");

-- CreateIndex
CREATE INDEX "Document_spaceId_parentId_idx" ON "Document"("spaceId", "parentId");

-- CreateIndex
CREATE INDEX "Document_spaceId_position_idx" ON "Document"("spaceId", "position");

-- CreateIndex
CREATE INDEX "Document_ownerId_idx" ON "Document"("ownerId");

-- CreateIndex
CREATE INDEX "Document_lifecycle_idx" ON "Document"("lifecycle");

-- CreateIndex
CREATE INDEX "Document_reviewDueAt_idx" ON "Document"("reviewDueAt");

-- CreateIndex
CREATE INDEX "DocumentComment_parentId_idx" ON "DocumentComment"("parentId");

-- CreateIndex
CREATE INDEX "DocumentComment_documentId_resolvedAt_idx" ON "DocumentComment"("documentId", "resolvedAt");

-- CreateIndex
CREATE INDEX "DocumentRevision_documentId_revisionNumber_idx" ON "DocumentRevision"("documentId", "revisionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentRevision_documentId_revisionNumber_key" ON "DocumentRevision"("documentId", "revisionNumber");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_currentRevisionId_fkey" FOREIGN KEY ("currentRevisionId") REFERENCES "DocumentRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_approvedRevisionId_fkey" FOREIGN KEY ("approvedRevisionId") REFERENCES "DocumentRevision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentComment" ADD CONSTRAINT "DocumentComment_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "DocumentComment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentComment" ADD CONSTRAINT "DocumentComment_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeSpace" ADD CONSTRAINT "KnowledgeSpace_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeSpace" ADD CONSTRAINT "KnowledgeSpace_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeSpaceGrant" ADD CONSTRAINT "KnowledgeSpaceGrant_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "KnowledgeSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeSpaceGrant" ADD CONSTRAINT "KnowledgeSpaceGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentGrant" ADD CONSTRAINT "DocumentGrant_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentGrant" ADD CONSTRAINT "DocumentGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_initiativeId_fkey" FOREIGN KEY ("initiativeId") REFERENCES "Initiative"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_pinnedById_fkey" FOREIGN KEY ("pinnedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

