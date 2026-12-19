-- CreateEnum
CREATE TYPE "DeliveryMode" AS ENUM ('continuous', 'scheduled');

-- CreateEnum
CREATE TYPE "DeliveryStage" AS ENUM ('planned', 'started', 'completed', 'canceled');

-- AlterTable
ALTER TABLE "Initiative" ADD COLUMN     "healthBeforeUpdates" "InitiativeHealth",
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "planningEventKey" TEXT,
ADD COLUMN     "planningPath" TEXT;

-- AlterTable
ALTER TABLE "Customer" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "domains" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "externalIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "logoUrl" TEXT,
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "size" INTEGER,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'active',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "CustomerRequest" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "contactId" TEXT,
ADD COLUMN     "creatorId" TEXT,
ADD COLUMN     "detachedIssueId" TEXT,
ADD COLUMN     "priority" "Priority" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "projectId" TEXT,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "shareDigest" TEXT,
ADD COLUMN     "shareExpiresAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Pipeline" ADD COLUMN     "autoNotes" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "defaultOwnerId" TEXT,
ADD COLUMN     "environment" TEXT,
ADD COLUMN     "intervalDays" INTEGER,
ADD COLUMN     "nextReleaseAt" TIMESTAMP(3),
ADD COLUMN     "production" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "rollover" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "type" "DeliveryMode" NOT NULL DEFAULT 'scheduled',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Release" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "canceledAt" TIMESTAMP(3),
ADD COLUMN     "commitSha" TEXT,
ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "creatorId" TEXT,
ADD COLUMN     "deliveryKey" TEXT,
ADD COLUMN     "description" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "startDate" TIMESTAMP(3),
ADD COLUMN     "startedAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" TEXT;

-- AlterTable
ALTER TABLE "PipelineStage" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "type" "DeliveryStage" NOT NULL DEFAULT 'planned',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "ProjectInitiative" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "id" TEXT NOT NULL DEFAULT (gen_random_uuid())::text,
ADD COLUMN     "sortOrder" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "InitiativeUpdate" (
    "projectSnapshot" JSONB,
    "isDiffHidden" BOOLEAN NOT NULL DEFAULT false,
    "id" TEXT NOT NULL,
    "initiativeId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "health" "InitiativeHealth" NOT NULL,
    "editedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InitiativeUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanningSubscription" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "projectId" TEXT,
    "initiativeId" TEXT,
    "following" BOOLEAN NOT NULL DEFAULT false,
    "intervalWeeks" INTEGER,
    "nextAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlanningSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerContact" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "title" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CustomerContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerRequestUpdate" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "authorId" TEXT,
    "status" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CustomerRequestUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseNote" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "pipelineId" TEXT NOT NULL,
    "authorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ReleaseNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseNoteEntry" (
    "releaseId" TEXT NOT NULL,
    "noteId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ReleaseNoteEntry_pkey" PRIMARY KEY ("releaseId","noteId")
);

-- CreateTable
CREATE TABLE "ReleaseHistory" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entries" JSONB NOT NULL,
    "deliveryId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReleaseHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InitiativeUpdate_authorId_idx" ON "InitiativeUpdate"("authorId");

-- CreateIndex
CREATE INDEX "InitiativeUpdate_initiativeId_archivedAt_createdAt_idx" ON "InitiativeUpdate"("initiativeId", "archivedAt", "createdAt");

-- CreateIndex
CREATE INDEX "PlanningSubscription_nextAt_id_idx" ON "PlanningSubscription"("nextAt", "id");

-- CreateIndex
CREATE INDEX "PlanningSubscription_projectId_following_idx" ON "PlanningSubscription"("projectId", "following");

-- CreateIndex
CREATE INDEX "PlanningSubscription_initiativeId_following_idx" ON "PlanningSubscription"("initiativeId", "following");

-- CreateIndex
CREATE INDEX "PlanningSubscription_userId_teamId_idx" ON "PlanningSubscription"("userId", "teamId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanningSubscription_userId_projectId_key" ON "PlanningSubscription"("userId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "PlanningSubscription_userId_initiativeId_key" ON "PlanningSubscription"("userId", "initiativeId");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerContact_customerId_email_key" ON "CustomerContact"("customerId", "email");

-- CreateIndex
CREATE INDEX "CustomerRequestUpdate_authorId_idx" ON "CustomerRequestUpdate"("authorId");

-- CreateIndex
CREATE INDEX "CustomerRequestUpdate_requestId_createdAt_idx" ON "CustomerRequestUpdate"("requestId", "createdAt");

-- CreateIndex
CREATE INDEX "ReleaseNote_pipelineId_createdAt_idx" ON "ReleaseNote"("pipelineId", "createdAt");

-- CreateIndex
CREATE INDEX "ReleaseNote_authorId_idx" ON "ReleaseNote"("authorId");

-- CreateIndex
CREATE INDEX "ReleaseNoteEntry_noteId_position_idx" ON "ReleaseNoteEntry"("noteId", "position");

-- CreateIndex
CREATE INDEX "ReleaseHistory_actorId_idx" ON "ReleaseHistory"("actorId");

-- CreateIndex
CREATE INDEX "ReleaseHistory_releaseId_createdAt_idx" ON "ReleaseHistory"("releaseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ReleaseHistory_releaseId_deliveryId_key" ON "ReleaseHistory"("releaseId", "deliveryId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_planningEventKey_key" ON "Notification"("planningEventKey");

-- CreateIndex
CREATE INDEX "Customer_ownerId_idx" ON "Customer"("ownerId");

-- CreateIndex
CREATE INDEX "Customer_teamId_archivedAt_idx" ON "Customer"("teamId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CustomerRequest_shareDigest_key" ON "CustomerRequest"("shareDigest");

-- CreateIndex
CREATE INDEX "CustomerRequest_creatorId_idx" ON "CustomerRequest"("creatorId");

-- CreateIndex
CREATE INDEX "CustomerRequest_detachedIssueId_idx" ON "CustomerRequest"("detachedIssueId");

-- CreateIndex
CREATE INDEX "CustomerRequest_projectId_idx" ON "CustomerRequest"("projectId");

-- CreateIndex
CREATE INDEX "CustomerRequest_issueId_idx" ON "CustomerRequest"("issueId");

-- CreateIndex
CREATE INDEX "CustomerRequest_contactId_idx" ON "CustomerRequest"("contactId");

-- CreateIndex
CREATE INDEX "Pipeline_nextReleaseAt_idx" ON "Pipeline"("nextReleaseAt");

-- CreateIndex
CREATE INDEX "Pipeline_defaultOwnerId_idx" ON "Pipeline"("defaultOwnerId");

-- CreateIndex
CREATE UNIQUE INDEX "Pipeline_teamId_environment_key" ON "Pipeline"("teamId", "environment");

-- CreateIndex
CREATE INDEX "Release_ownerId_idx" ON "Release"("ownerId");

-- CreateIndex
CREATE INDEX "Release_creatorId_idx" ON "Release"("creatorId");

-- CreateIndex
CREATE INDEX "Release_pipelineId_commitSha_idx" ON "Release"("pipelineId", "commitSha");

-- CreateIndex
CREATE UNIQUE INDEX "Release_pipelineId_deliveryKey_key" ON "Release"("pipelineId", "deliveryKey");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectInitiative_id_key" ON "ProjectInitiative"("id");

-- AddForeignKey
ALTER TABLE "InitiativeUpdate" ADD CONSTRAINT "InitiativeUpdate_initiativeId_fkey" FOREIGN KEY ("initiativeId") REFERENCES "Initiative"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InitiativeUpdate" ADD CONSTRAINT "InitiativeUpdate_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanningSubscription" ADD CONSTRAINT "PlanningSubscription_userId_teamId_fkey" FOREIGN KEY ("userId", "teamId") REFERENCES "Membership"("userId", "teamId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanningSubscription" ADD CONSTRAINT "PlanningSubscription_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanningSubscription" ADD CONSTRAINT "PlanningSubscription_initiativeId_fkey" FOREIGN KEY ("initiativeId") REFERENCES "Initiative"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Customer" ADD CONSTRAINT "Customer_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerContact" ADD CONSTRAINT "CustomerContact_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequestUpdate" ADD CONSTRAINT "CustomerRequestUpdate_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CustomerRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequestUpdate" ADD CONSTRAINT "CustomerRequestUpdate_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequest" ADD CONSTRAINT "CustomerRequest_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequest" ADD CONSTRAINT "CustomerRequest_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "CustomerContact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerRequest" ADD CONSTRAINT "CustomerRequest_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pipeline" ADD CONSTRAINT "Pipeline_defaultOwnerId_fkey" FOREIGN KEY ("defaultOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Release" ADD CONSTRAINT "Release_creatorId_fkey" FOREIGN KEY ("creatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseNote" ADD CONSTRAINT "ReleaseNote_pipelineId_fkey" FOREIGN KEY ("pipelineId") REFERENCES "Pipeline"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseNote" ADD CONSTRAINT "ReleaseNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseNoteEntry" ADD CONSTRAINT "ReleaseNoteEntry_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseNoteEntry" ADD CONSTRAINT "ReleaseNoteEntry_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "ReleaseNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseHistory" ADD CONSTRAINT "ReleaseHistory_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseHistory" ADD CONSTRAINT "ReleaseHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PlanningSubscription" ADD CONSTRAINT "PlanningSubscription_one_target" CHECK (num_nonnulls("projectId","initiativeId")=1);
INSERT INTO "ProjectInitiative" ("projectId","initiativeId") SELECT id,"initiativeId" FROM "Project" WHERE "initiativeId" IS NOT NULL ON CONFLICT DO NOTHING;
UPDATE "Customer" SET domains=ARRAY[domain] WHERE domain<>'';
UPDATE "PipelineStage" SET type=CASE WHEN lower(name) IN ('completed','released','shipped') THEN 'completed'::"DeliveryStage" WHEN lower(name) IN ('canceled','cancelled') THEN 'canceled'::"DeliveryStage" WHEN lower(name) IN ('started','in progress') THEN 'started'::"DeliveryStage" ELSE 'planned'::"DeliveryStage" END;

