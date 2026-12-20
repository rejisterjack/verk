-- CreateEnum
CREATE TYPE "ProjectStateKind" AS ENUM ('backlog', 'planned', 'started', 'paused', 'completed', 'canceled');

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "statusId" TEXT;

-- CreateTable
CREATE TABLE "ProjectState" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "ProjectStateKind" NOT NULL,
    "position" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "description" TEXT,
    "color" TEXT NOT NULL,
    "indefinite" BOOLEAN NOT NULL DEFAULT false,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceId" TEXT,

    CONSTRAINT "ProjectState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectState_workspaceId_archivedAt_position_idx" ON "ProjectState"("workspaceId", "archivedAt", "position");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectState_workspaceId_sourceId_key" ON "ProjectState"("workspaceId", "sourceId");

-- CreateIndex
CREATE INDEX "Project_statusId_idx" ON "Project"("statusId");

-- AddForeignKey
ALTER TABLE "ProjectState" ADD CONSTRAINT "ProjectState_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "ProjectState"("id") ON DELETE SET NULL ON UPDATE CASCADE;
