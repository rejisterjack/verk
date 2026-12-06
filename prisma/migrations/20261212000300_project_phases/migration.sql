-- Project phases (stage 4): ordered phases, typed requirements, approvals, immutable
-- baselines, issue kind (TASK | FEATURE), and phase links for issues/milestones/pages.
-- Existing projects stay valid with no phases; teams opt in.

-- CreateEnum
CREATE TYPE "PhaseStatus" AS ENUM ('PLANNED', 'ACTIVE', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "IssueKind" AS ENUM ('TASK', 'FEATURE');

-- CreateEnum
CREATE TYPE "PhaseRequirementType" AS ENUM ('ISSUE', 'FEATURE', 'MILESTONE', 'DOCUMENT', 'DEPENDENCY', 'EVIDENCE', 'APPROVAL');


-- AlterTable
ALTER TABLE "DocumentLink" ADD COLUMN     "phaseId" TEXT;

-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "kind" "IssueKind" NOT NULL DEFAULT 'TASK',
ADD COLUMN     "phaseId" TEXT;

-- AlterTable
ALTER TABLE "Milestone" ADD COLUMN     "phaseId" TEXT;

-- CreateTable
CREATE TABLE "ProjectPhase" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "goal" TEXT NOT NULL DEFAULT '',
    "ownerId" TEXT,
    "status" "PhaseStatus" NOT NULL DEFAULT 'PLANNED',
    "startDate" TIMESTAMP(3),
    "endDate" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "templateOrigin" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectPhase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhaseRequirement" (
    "id" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "type" "PhaseRequirementType" NOT NULL,
    "issueId" TEXT,
    "milestoneId" TEXT,
    "documentId" TEXT,
    "documentRevisionId" TEXT,
    "dependsOnPhaseId" TEXT,
    "approverId" TEXT,
    "label" TEXT NOT NULL DEFAULT '',
    "satisfiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhaseRequirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhaseApproval" (
    "id" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "approverId" TEXT NOT NULL,
    "approvedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhaseApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PhaseBaseline" (
    "id" TEXT NOT NULL,
    "phaseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PhaseBaseline_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectPhase_projectId_position_idx" ON "ProjectPhase"("projectId", "position");

-- CreateIndex
CREATE INDEX "ProjectPhase_teamId_idx" ON "ProjectPhase"("teamId");

-- CreateIndex
CREATE INDEX "ProjectPhase_status_idx" ON "ProjectPhase"("status");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectPhase_projectId_slug_key" ON "ProjectPhase"("projectId", "slug");

-- CreateIndex
CREATE INDEX "PhaseRequirement_phaseId_idx" ON "PhaseRequirement"("phaseId");

-- CreateIndex
CREATE INDEX "PhaseRequirement_issueId_idx" ON "PhaseRequirement"("issueId");

-- CreateIndex
CREATE INDEX "PhaseRequirement_milestoneId_idx" ON "PhaseRequirement"("milestoneId");

-- CreateIndex
CREATE INDEX "PhaseRequirement_documentId_idx" ON "PhaseRequirement"("documentId");

-- CreateIndex
CREATE INDEX "PhaseApproval_phaseId_idx" ON "PhaseApproval"("phaseId");

-- CreateIndex
CREATE UNIQUE INDEX "PhaseApproval_phaseId_kind_approverId_key" ON "PhaseApproval"("phaseId", "kind", "approverId");

-- CreateIndex
CREATE INDEX "PhaseBaseline_phaseId_createdAt_idx" ON "PhaseBaseline"("phaseId", "createdAt");

-- CreateIndex
CREATE INDEX "DocumentLink_phaseId_idx" ON "DocumentLink"("phaseId");

-- CreateIndex
CREATE UNIQUE INDEX "DocumentLink_documentId_phaseId_key" ON "DocumentLink"("documentId", "phaseId");

-- CreateIndex
CREATE INDEX "Issue_phaseId_idx" ON "Issue"("phaseId");

-- CreateIndex
CREATE INDEX "Milestone_phaseId_idx" ON "Milestone"("phaseId");

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectPhase" ADD CONSTRAINT "ProjectPhase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectPhase" ADD CONSTRAINT "ProjectPhase_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectPhase" ADD CONSTRAINT "ProjectPhase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_issueId_fkey" FOREIGN KEY ("issueId") REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_dependsOnPhaseId_fkey" FOREIGN KEY ("dependsOnPhaseId") REFERENCES "ProjectPhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseApproval" ADD CONSTRAINT "PhaseApproval_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PhaseBaseline" ADD CONSTRAINT "PhaseBaseline_phaseId_fkey" FOREIGN KEY ("phaseId") REFERENCES "ProjectPhase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A link row points at exactly one thing (now including phases).
ALTER TABLE "DocumentLink" DROP CONSTRAINT IF EXISTS "DocumentLink_target_check";
ALTER TABLE "DocumentLink" ADD CONSTRAINT "DocumentLink_target_check"
    CHECK (
      ("projectId" IS NOT NULL)::int
      + ("initiativeId" IS NOT NULL)::int
      + ("issueId" IS NOT NULL)::int
      + ("milestoneId" IS NOT NULL)::int
      + ("phaseId" IS NOT NULL)::int = 1
    );

-- Requirements carry exactly one target (EVIDENCE rows carry none).
ALTER TABLE "PhaseRequirement" ADD CONSTRAINT "PhaseRequirement_target_check"
    CHECK (
      ("issueId" IS NOT NULL)::int
      + ("milestoneId" IS NOT NULL)::int
      + ("documentId" IS NOT NULL)::int
      + ("dependsOnPhaseId" IS NOT NULL)::int
      + ("approverId" IS NOT NULL)::int
      + ("type" = 'EVIDENCE')::int = 1
    );
