-- AlterTable
ALTER TABLE "Cycle" ADD COLUMN     "completedAt" TIMESTAMP(3),
ADD COLUMN     "number" INTEGER;

-- AlterTable
ALTER TABLE "Project" ADD COLUMN     "color" TEXT,
ADD COLUMN     "icon" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Cycle_teamId_number_key" ON "Cycle"("teamId", "number");
