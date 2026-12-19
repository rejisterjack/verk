-- CreateTable
CREATE TABLE "SourceMapping" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SourceMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SourceMapping_resourceType_targetId_idx" ON "SourceMapping"("resourceType", "targetId");

-- CreateIndex
CREATE UNIQUE INDEX "SourceMapping_workspaceId_source_resourceType_sourceId_key" ON "SourceMapping"("workspaceId", "source", "resourceType", "sourceId");
