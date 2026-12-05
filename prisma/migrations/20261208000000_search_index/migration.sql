-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

-- CreateTable
CREATE TABLE "SearchDocument" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT,
    "kind" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "issueId" TEXT,
    "issueNumber" INTEGER,
    "projectId" TEXT,
    "creatorId" TEXT,
    "assigneeId" TEXT,
    "isRestricted" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "searchVector" tsvector,

    CONSTRAINT "SearchDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SearchDocument_teamId_kind_updatedAt_idx" ON "SearchDocument"("teamId", "kind", "updatedAt");

-- CreateIndex
CREATE INDEX "SearchDocument_teamId_updatedAt_idx" ON "SearchDocument"("teamId", "updatedAt");

-- CreateIndex
CREATE INDEX "SearchDocument_searchVector_idx" ON "SearchDocument" USING GIN ("searchVector");

-- CreateIndex
CREATE INDEX "SearchDocument_title_idx" ON "SearchDocument" USING GIN ("title" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "SearchDocument_teamId_kind_resourceId_key" ON "SearchDocument"("teamId", "kind", "resourceId");

-- AddForeignKey
ALTER TABLE "SearchDocument" ADD CONSTRAINT "SearchDocument_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The search vector self-maintains: any write path (indexer upsert, reindex createMany)
-- gets a fresh vector without the application building one, so the column can never go
-- stale against the title/body it was derived from. 'simple' keeps lexemes verbatim —
-- the app lower-cases on write, and no stemming dictionary is wanted for identifiers
-- like ACM-123.
CREATE OR REPLACE FUNCTION "search_document_vector_update"() RETURNS trigger AS $$
BEGIN
  NEW."searchVector" :=
    to_tsvector('simple', coalesce(NEW."title", '') || ' ' || coalesce(NEW."body", ''));
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SearchDocument_vector_update"
BEFORE INSERT OR UPDATE OF "title", "body" ON "SearchDocument"
FOR EACH ROW EXECUTE FUNCTION "search_document_vector_update"();

