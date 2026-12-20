-- AlterTable
ALTER TABLE "Label" ADD COLUMN     "workspaceId" TEXT;

-- Backfill: a label belongs to its team's workspace. Re-running changes nothing.
UPDATE "Label" label SET "workspaceId" = team."workspaceId" FROM "Team" team
WHERE label."teamId" = team."id" AND label."workspaceId" IS NULL;

-- AlterTable
ALTER TABLE "Label" ALTER COLUMN "workspaceId" SET NOT NULL;
ALTER TABLE "Label" ALTER COLUMN "teamId" DROP NOT NULL;

-- AddForeignKey
ALTER TABLE "Label" ADD CONSTRAINT "Label_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- DropIndex
DROP INDEX "Label_teamId_name_key";

-- CreateIndex
CREATE UNIQUE INDEX "Label_workspaceId_teamId_name_key" ON "Label"("workspaceId", "teamId", "name");
CREATE INDEX "Label_workspaceId_isGroup_retiredAt_idx" ON "Label"("workspaceId", "isGroup", "retiredAt");
