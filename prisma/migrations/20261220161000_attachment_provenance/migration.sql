-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "sourceId" TEXT,
ADD COLUMN     "sourceUrl" TEXT;

-- CreateIndex
CREATE INDEX "Attachment_sourceId_idx" ON "Attachment"("sourceId");
