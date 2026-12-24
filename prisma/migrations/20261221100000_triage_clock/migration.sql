ALTER TABLE "Team" ADD COLUMN "triageRotation" JSONB;
ALTER TABLE "Issue" ADD COLUMN "triageElapsedHours" DOUBLE PRECISION NOT NULL DEFAULT 0,
 ADD COLUMN "triageEscalatedAt" TIMESTAMP(3),
 ADD COLUMN "triageSnoozedAt" TIMESTAMP(3);
CREATE INDEX "Issue_teamId_triageAt_triageEscalatedAt_idx" ON "Issue"("teamId","triageAt","triageEscalatedAt");

-- A queue visit has its own clock, independent of how the issue entered it.
CREATE FUNCTION "resetTriageClock"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."triageAt" IS NULL OR OLD."triageAt" IS NULL OR NEW."teamId" <> OLD."teamId"
     OR (OLD."archivedAt" IS NOT NULL AND NEW."archivedAt" IS NULL) THEN
    NEW."triageElapsedHours" := 0;
    NEW."triageEscalatedAt" := NULL;
    NEW."triageSnoozedAt" := NULL;
    IF OLD."archivedAt" IS NOT NULL AND NEW."archivedAt" IS NULL AND NEW."triageAt" IS NOT NULL THEN
      NEW."triageAt" := timezone('UTC',CURRENT_TIMESTAMP);
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "triageClockVisit" BEFORE UPDATE OF "triageAt","teamId","archivedAt" ON "Issue"
FOR EACH ROW EXECUTE FUNCTION "resetTriageClock"();
