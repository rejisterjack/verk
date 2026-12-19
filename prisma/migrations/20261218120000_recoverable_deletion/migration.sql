-- AlterTable
ALTER TABLE "IssueDeletion" ADD COLUMN     "deletedById" TEXT,
ADD COLUMN     "purgedAt" TIMESTAMP(3),
ADD COLUMN     "snapshot" JSONB,
ADD COLUMN     "wasArchived" BOOLEAN NOT NULL DEFAULT false;
