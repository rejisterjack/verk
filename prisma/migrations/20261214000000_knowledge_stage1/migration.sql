-- Stage 1 knowledge management: workspace share-lifetime cap, page view tracking for
-- "recently viewed", and private document assets.

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "knowledgeMaxShareDays" INTEGER;

-- CreateTable
CREATE TABLE "DocumentView" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "viewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentView_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentAsset" (
    "id" TEXT NOT NULL,
    "documentId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "name" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "url" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DocumentAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "DocumentView_documentId_userId_key" ON "DocumentView"("documentId", "userId");

-- CreateIndex
CREATE INDEX "DocumentView_userId_viewedAt_idx" ON "DocumentView"("userId", "viewedAt");

-- CreateIndex
CREATE INDEX "DocumentAsset_documentId_idx" ON "DocumentAsset"("documentId");

-- CreateIndex
CREATE INDEX "DocumentAsset_workspaceId_idx" ON "DocumentAsset"("workspaceId");

-- CreateIndex
CREATE INDEX "DocumentAsset_createdAt_idx" ON "DocumentAsset"("createdAt");

-- AddForeignKey
ALTER TABLE "DocumentView" ADD CONSTRAINT "DocumentView_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentAsset" ADD CONSTRAINT "DocumentAsset_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;
