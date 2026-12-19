-- AlterTable
ALTER TABLE "ImportRun" ADD COLUMN     "lockedAt" TIMESTAMP(3),
ADD COLUMN     "lockedBy" TEXT;
