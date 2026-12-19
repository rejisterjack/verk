
-- CreateTable
CREATE TABLE "ImportCheckpoint" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "runId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "sourceIssues" INTEGER NOT NULL,
    "imported" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportCheckpoint_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ImportCheckpoint_teamId_checkedAt_idx" ON "ImportCheckpoint"("teamId", "checkedAt");
