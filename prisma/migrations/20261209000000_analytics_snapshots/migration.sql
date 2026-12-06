-- AlterTable
ALTER TABLE "Initiative" ADD COLUMN     "workspaceId" TEXT;

-- CreateTable
CREATE TABLE "AnalyticsSnapshot" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "day" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AnalyticsSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AnalyticsSnapshot_workspaceId_day_idx" ON "AnalyticsSnapshot"("workspaceId", "day");

-- CreateIndex
CREATE UNIQUE INDEX "AnalyticsSnapshot_teamId_day_key" ON "AnalyticsSnapshot"("teamId", "day");

-- CreateIndex
CREATE INDEX "Initiative_workspaceId_idx" ON "Initiative"("workspaceId");

-- AddForeignKey
ALTER TABLE "AnalyticsSnapshot" ADD CONSTRAINT "AnalyticsSnapshot_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

