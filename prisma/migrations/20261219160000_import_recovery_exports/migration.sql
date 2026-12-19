-- AlterTable
ALTER TABLE "WorkflowStatus" ADD COLUMN     "isDefault" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Label" ADD COLUMN     "isGroup" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "retiredAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Milestone" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "Comment" ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "externalAuthorId" TEXT,
ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "resolvingCommentId" TEXT,
ADD COLUMN     "resolvingUserId" TEXT,
ADD COLUMN     "sourceAuthorName" TEXT,
ADD COLUMN     "sourceReactions" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "ProjectUpdate" ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "editedAt" TIMESTAMP(3),
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "IssueTemplate" ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "ImportException" ADD COLUMN     "resolvedAt" TIMESTAMP(3),
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "IssueTemplateLabel" (
    "templateId" TEXT NOT NULL,
    "labelId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "IssueTemplateLabel_pkey" PRIMARY KEY ("templateId","labelId")
);

-- CreateTable
CREATE TABLE "ImportExceptionReview" (
    "id" TEXT NOT NULL,
    "exceptionId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "resolved" BOOLEAN NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportExceptionReview_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinearExportRun" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "includeArchived" BOOLEAN NOT NULL DEFAULT false,
    "phase" TEXT NOT NULL DEFAULT 'issues',
    "afterNumber" INTEGER NOT NULL DEFAULT 0,
    "afterId" TEXT,
    "nextPart" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "error" TEXT,

    CONSTRAINT "LinearExportRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LinearExportPart" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "phase" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "issueIds" TEXT[],
    "documentIds" TEXT[],
    "projectIds" TEXT[],
    "summary" JSONB NOT NULL,

    CONSTRAINT "LinearExportPart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportCutoverDecision" (
    "id" TEXT NOT NULL,
    "checkpointId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "approved" BOOLEAN NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportCutoverDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "IssueTemplateLabel_labelId_idx" ON "IssueTemplateLabel"("labelId");

-- CreateIndex
CREATE UNIQUE INDEX "ImportExceptionReview_exceptionId_revision_key" ON "ImportExceptionReview"("exceptionId", "revision");

-- CreateIndex
CREATE INDEX "LinearExportRun_teamId_userId_createdAt_idx" ON "LinearExportRun"("teamId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "LinearExportRun_expiresAt_idx" ON "LinearExportRun"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "LinearExportPart_runId_number_key" ON "LinearExportPart"("runId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "ImportCutoverDecision_checkpointId_revision_key" ON "ImportCutoverDecision"("checkpointId", "revision");

-- CreateIndex
CREATE INDEX "Label_teamId_isGroup_retiredAt_idx" ON "Label"("teamId", "isGroup", "retiredAt");

-- CreateIndex
CREATE INDEX "Comment_resolvingUserId_idx" ON "Comment"("resolvingUserId");

-- CreateIndex
CREATE INDEX "Comment_resolvingCommentId_idx" ON "Comment"("resolvingCommentId");

-- CreateIndex
CREATE INDEX "Comment_externalAuthorId_idx" ON "Comment"("externalAuthorId");

-- CreateIndex
CREATE INDEX "ProjectUpdate_projectId_archivedAt_createdAt_idx" ON "ProjectUpdate"("projectId", "archivedAt", "createdAt");

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_resolvingUserId_fkey" FOREIGN KEY ("resolvingUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_resolvingCommentId_fkey" FOREIGN KEY ("resolvingCommentId") REFERENCES "Comment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Comment" ADD CONSTRAINT "Comment_externalAuthorId_fkey" FOREIGN KEY ("externalAuthorId") REFERENCES "ExternalIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTemplateLabel" ADD CONSTRAINT "IssueTemplateLabel_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "IssueTemplate"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IssueTemplateLabel" ADD CONSTRAINT "IssueTemplateLabel_labelId_fkey" FOREIGN KEY ("labelId") REFERENCES "Label"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportExceptionReview" ADD CONSTRAINT "ImportExceptionReview_exceptionId_fkey" FOREIGN KEY ("exceptionId") REFERENCES "ImportException"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinearExportPart" ADD CONSTRAINT "LinearExportPart_runId_fkey" FOREIGN KEY ("runId") REFERENCES "LinearExportRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportCutoverDecision" ADD CONSTRAINT "ImportCutoverDecision_checkpointId_fkey" FOREIGN KEY ("checkpointId") REFERENCES "ImportCheckpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

