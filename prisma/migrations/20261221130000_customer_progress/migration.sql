ALTER TABLE "CustomerRequestUpdate"
  ADD COLUMN "withdrawnAt" TIMESTAMP(3),
  ADD COLUMN "replacesId" TEXT;
CREATE UNIQUE INDEX "CustomerRequestUpdate_replacesId_key" ON "CustomerRequestUpdate"("replacesId");
ALTER TABLE "CustomerRequestUpdate" ADD CONSTRAINT "CustomerRequestUpdate_replacesId_fkey"
  FOREIGN KEY ("replacesId") REFERENCES "CustomerRequestUpdate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Revoke existing links even for archive, deletion and unlink operations issued by
-- older clients. Restoring the target must never restore a bearer link.
CREATE FUNCTION "revokeLinkedProgress"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."archivedAt" IS NULL OR OLD."archivedAt" IS NOT NULL) THEN
    RETURN NEW;
  END IF;
  UPDATE "CustomerRequest"
    SET "shareDigest"=NULL, "shareExpiresAt"=NULL, "revision"="revision"+1, "updatedAt"=timezone('UTC',CURRENT_TIMESTAMP)
    WHERE "shareDigest" IS NOT NULL AND
      CASE TG_TABLE_NAME WHEN 'Issue' THEN "issueId"=OLD.id
        WHEN 'Project' THEN "projectId"=OLD.id ELSE "customerId"=OLD.id END;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "issueProgressLifecycle" BEFORE DELETE OR UPDATE OF "archivedAt" ON "Issue"
  FOR EACH ROW EXECUTE FUNCTION "revokeLinkedProgress"();
CREATE TRIGGER "projectProgressLifecycle" BEFORE DELETE OR UPDATE OF "archivedAt" ON "Project"
  FOR EACH ROW EXECUTE FUNCTION "revokeLinkedProgress"();
CREATE TRIGGER "customerProgressLifecycle" BEFORE UPDATE OF "archivedAt" ON "Customer"
  FOR EACH ROW EXECUTE FUNCTION "revokeLinkedProgress"();

CREATE FUNCTION "clearProgressLink"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."archivedAt" IS NOT NULL OR NEW."detachedIssueId" IS NOT NULL
    OR OLD."issueId" IS DISTINCT FROM NEW."issueId"
    OR OLD."projectId" IS DISTINCT FROM NEW."projectId"
    OR OLD."customerId" IS DISTINCT FROM NEW."customerId" THEN
    NEW."shareDigest":=NULL;
    NEW."shareExpiresAt":=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "progressLinkLifecycle" BEFORE UPDATE ON "CustomerRequest"
  FOR EACH ROW EXECUTE FUNCTION "clearProgressLink"();

UPDATE "CustomerRequest" r SET "shareDigest"=NULL, "shareExpiresAt"=NULL
WHERE r."shareDigest" IS NOT NULL AND (
  r."archivedAt" IS NOT NULL OR r."detachedIssueId" IS NOT NULL OR
  EXISTS (SELECT 1 FROM "Issue" i WHERE i.id=r."issueId" AND i."archivedAt" IS NOT NULL) OR
  EXISTS (SELECT 1 FROM "Project" p WHERE p.id=r."projectId" AND p."archivedAt" IS NOT NULL) OR
  EXISTS (SELECT 1 FROM "Customer" c WHERE c.id=r."customerId" AND c."archivedAt" IS NOT NULL));
