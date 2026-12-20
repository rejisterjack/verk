-- AlterTable
ALTER TABLE "ImportException" ADD COLUMN     "detail" JSONB;

-- CreateTable
CREATE TABLE "DeferredEdge" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "fromIdentifier" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "toIdentifier" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeferredEdge_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DeferredEdge_edge_key" ON "DeferredEdge"("workspaceId", "source", "fromIdentifier", "type", "toIdentifier");
CREATE INDEX "DeferredEdge_workspaceId_resolvedAt_idx" ON "DeferredEdge"("workspaceId", "resolvedAt");

-- AddForeignKey
ALTER TABLE "DeferredEdge" ADD CONSTRAINT "DeferredEdge_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeferredEdge" ADD CONSTRAINT "DeferredEdge_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ImportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;
