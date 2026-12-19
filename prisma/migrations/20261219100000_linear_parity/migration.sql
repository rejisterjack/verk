-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "triageEnabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Cycle" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "contentHash" TEXT,
ADD COLUMN     "inline" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ProjectInitiative" (
    "projectId" TEXT NOT NULL,
    "initiativeId" TEXT NOT NULL,

    CONSTRAINT "ProjectInitiative_pkey" PRIMARY KEY ("projectId","initiativeId")
);

-- CreateTable
CREATE TABLE "WorkspaceApiKey" (
    "id" TEXT NOT NULL,
    "membershipId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "readOnly" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "WorkspaceApiKey_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IssueStateHistory" (
    "id" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "stateId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "sourceId" TEXT NOT NULL,

    CONSTRAINT "IssueStateHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectFile" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "contentHash" TEXT,
    "size" INTEGER,
    "contentType" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportException" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportException_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectInitiative_initiativeId_idx" ON "ProjectInitiative"("initiativeId");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceApiKey_keyHash_key" ON "WorkspaceApiKey"("keyHash");

-- CreateIndex
CREATE INDEX "WorkspaceApiKey_membershipId_idx" ON "WorkspaceApiKey"("membershipId");

-- CreateIndex
CREATE INDEX "IssueStateHistory_issueId_startedAt_idx" ON "IssueStateHistory"("issueId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "IssueStateHistory_issueId_sourceId_key" ON "IssueStateHistory"("issueId", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectFile_projectId_sourceId_key" ON "ProjectFile"("projectId", "sourceId");

-- CreateIndex
CREATE INDEX "ImportException_runId_createdAt_idx" ON "ImportException"("runId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ImportException_runId_fingerprint_key" ON "ImportException"("runId", "fingerprint");

-- AddForeignKey
ALTER TABLE "ProjectInitiative" ADD CONSTRAINT "ProjectInitiative_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectInitiative" ADD CONSTRAINT "ProjectInitiative_initiativeId_fkey" FOREIGN KEY ("initiativeId") REFERENCES "Initiative"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceApiKey" ADD CONSTRAINT "WorkspaceApiKey_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "WorkspaceMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueStateHistory" ADD CONSTRAINT "IssueStateHistory_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectFile" ADD CONSTRAINT "ProjectFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportException" ADD CONSTRAINT "ImportException_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

