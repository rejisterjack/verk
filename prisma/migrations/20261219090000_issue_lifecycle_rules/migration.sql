-- AlterTable
ALTER TABLE "Issue" ADD COLUMN     "autoArchivedAt" TIMESTAMP(3),
ADD COLUMN     "autoClosedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "autoArchivePeriod" DOUBLE PRECISION,
ADD COLUMN     "autoClosePeriod" DOUBLE PRECISION;
