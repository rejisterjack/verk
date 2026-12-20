-- CreateTable
CREATE TABLE "BackupRecord" (
    "id" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "takenAt" TIMESTAMP(3) NOT NULL,
    "kind" TEXT NOT NULL,
    "manifest" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BackupRecord_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BackupRecord_sha256_key" ON "BackupRecord"("sha256");
CREATE INDEX "BackupRecord_takenAt_idx" ON "BackupRecord"("takenAt");
