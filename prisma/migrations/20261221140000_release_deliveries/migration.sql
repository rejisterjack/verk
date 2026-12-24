ALTER TABLE "Release" ADD COLUMN "rolloverPending" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "Release_pipelineId_rolloverPending_idx" ON "Release"("pipelineId","rolloverPending");
CREATE TABLE "ReleaseDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "pipelineId" TEXT NOT NULL REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "releaseId" TEXT REFERENCES "Release"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "provider" TEXT NOT NULL,
  "repository" TEXT NOT NULL,
  "environment" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "commitSha" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "outcome" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ReleaseDelivery_pipelineId_provider_repository_eventId_key"
  ON "ReleaseDelivery"("pipelineId","provider","repository","eventId");
CREATE INDEX "ReleaseDelivery_pipelineId_commitSha_occurredAt_idx" ON "ReleaseDelivery"("pipelineId","commitSha","occurredAt");
CREATE INDEX "ReleaseDelivery_releaseId_occurredAt_idx" ON "ReleaseDelivery"("releaseId","occurredAt");
