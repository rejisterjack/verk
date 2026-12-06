-- Agent control plane (stage 5): immutable context snapshots with per-source
-- revision pins, plus claim integration (snapshot id + structured result on AgentClaim).

-- AlterTable
ALTER TABLE "AgentClaim" ADD COLUMN     "contextSnapshotId" TEXT,
ADD COLUMN     "result" JSONB;

-- CreateTable
CREATE TABLE "ContextSnapshot" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "kind" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "createdById" TEXT,
    "serviceAccountId" TEXT,
    "agentClaimIssueId" TEXT,
    "tokenBudget" INTEGER NOT NULL DEFAULT 32000,
    "tokenEstimate" INTEGER NOT NULL DEFAULT 0,
    "contentHash" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContextSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContextSnapshotItem" (
    "id" TEXT NOT NULL,
    "snapshotId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "revisionId" TEXT,
    "contentHash" TEXT,
    "reason" TEXT NOT NULL,
    "freshness" TIMESTAMP(3),
    "tokenEstimate" INTEGER NOT NULL,
    "elided" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "ContextSnapshotItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContextSnapshot_teamId_kind_targetId_createdAt_idx" ON "ContextSnapshot"("teamId", "kind", "targetId", "createdAt");

-- CreateIndex
CREATE INDEX "ContextSnapshot_createdAt_idx" ON "ContextSnapshot"("createdAt");

-- CreateIndex
CREATE INDEX "ContextSnapshotItem_snapshotId_rank_idx" ON "ContextSnapshotItem"("snapshotId", "rank");

-- AddForeignKey
ALTER TABLE "ContextSnapshot" ADD CONSTRAINT "ContextSnapshot_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContextSnapshotItem" ADD CONSTRAINT "ContextSnapshotItem_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "ContextSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;
