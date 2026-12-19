
-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "externalCreatorId" TEXT;

-- CreateTable
CREATE TABLE "ExternalIdentity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "name" TEXT,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExternalIdentity_workspaceId_email_idx" ON "ExternalIdentity"("workspaceId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalIdentity_workspaceId_source_sourceId_key" ON "ExternalIdentity"("workspaceId", "source", "sourceId");

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_externalCreatorId_fkey" FOREIGN KEY ("externalCreatorId") REFERENCES "ExternalIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
