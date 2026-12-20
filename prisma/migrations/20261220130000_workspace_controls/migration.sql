-- CreateTable
CREATE TABLE "WorkspaceControl" (
    "workspaceId" TEXT NOT NULL,
    "pausedWorkers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "outboundEffects" BOOLEAN NOT NULL DEFAULT true,
    "flags" JSONB NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "reason" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceControl_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "DeploymentRevision" (
    "id" TEXT NOT NULL,
    "environment" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "commit" TEXT,
    "migration" TEXT,
    "configuration" TEXT NOT NULL,
    "instance" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeploymentRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DeploymentRevision_recordedAt_idx" ON "DeploymentRevision"("recordedAt");

-- AddForeignKey
ALTER TABLE "WorkspaceControl" ADD CONSTRAINT "WorkspaceControl_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "WorkspaceControl" ADD COLUMN     "retention" JSONB,
ADD COLUMN     "recoveryHoldUntil" TIMESTAMP(3);
