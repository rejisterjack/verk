-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "key" TEXT;

-- CreateTable
CREATE TABLE "TeamKeyAlias" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamKeyAlias_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TeamKeyAlias_teamId_idx" ON "TeamKeyAlias"("teamId");

-- CreateIndex
CREATE UNIQUE INDEX "TeamKeyAlias_workspaceId_key_key" ON "TeamKeyAlias"("workspaceId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Team_workspaceId_key_key" ON "Team"("workspaceId", "key");

-- AddForeignKey
ALTER TABLE "TeamKeyAlias" ADD CONSTRAINT "TeamKeyAlias_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;