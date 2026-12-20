-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "schedule" JSONB;

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "issueId" TEXT,
    "eventId" TEXT,
    "slot" TEXT,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "outcome" JSONB,
    "error" TEXT,
    "durationMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_event_key" ON "AutomationRun"("automationId", "eventId");
CREATE UNIQUE INDEX "AutomationRun_slot_key" ON "AutomationRun"("automationId", "slot");
CREATE INDEX "AutomationRun_teamId_createdAt_idx" ON "AutomationRun"("teamId", "createdAt");

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
