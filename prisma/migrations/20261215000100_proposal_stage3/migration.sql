-- Stage 3: proposals carry idempotency keys, originating snapshots, and base revisions.

-- AlterTable
ALTER TABLE "ChangeProposal" ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "snapshotId" TEXT,
ADD COLUMN     "baseRevision" INTEGER;

-- CreateIndex
CREATE INDEX "ChangeProposal_workspaceId_idempotencyKey_idx" ON "ChangeProposal"("workspaceId", "idempotencyKey");
