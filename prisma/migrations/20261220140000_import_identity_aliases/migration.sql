-- AlterTable
ALTER TABLE "ExternalIdentity" ADD COLUMN     "userId" TEXT,
ADD COLUMN     "matchedAt" TIMESTAMP(3),
ADD COLUMN     "matchedById" TEXT;

-- AlterTable
ALTER TABLE "ImportException" ADD COLUMN     "replayRequestedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "SourceMappingAlias" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "formerTargetId" TEXT NOT NULL,
    "supersededAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SourceMappingAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalIdentity_userId_idx" ON "ExternalIdentity"("userId");
CREATE INDEX "SourceMappingAlias_workspaceId_source_resourceType_sourceId_idx" ON "SourceMappingAlias"("workspaceId", "source", "resourceType", "sourceId");

-- AddForeignKey
ALTER TABLE "ExternalIdentity" ADD CONSTRAINT "ExternalIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "ImportManifest" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceWorkspaceId" TEXT NOT NULL,
    "sourceTeamId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "runId" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportManifest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ImportManifest_version_key" ON "ImportManifest"("workspaceId", "source", "sourceWorkspaceId", "sourceTeamId", "resourceType", "version");
CREATE INDEX "ImportManifest_teamId_createdAt_idx" ON "ImportManifest"("teamId", "createdAt");

-- AddForeignKey
ALTER TABLE "ImportManifest" ADD CONSTRAINT "ImportManifest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImportManifest" ADD CONSTRAINT "ImportManifest_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
