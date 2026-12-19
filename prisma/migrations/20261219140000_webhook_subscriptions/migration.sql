ALTER TABLE "Webhook" ADD COLUMN "label" TEXT,
    ADD COLUMN "resourceTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN "updatedAt" TIMESTAMP(3);
