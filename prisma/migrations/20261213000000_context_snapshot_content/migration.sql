-- Stage 0 hardening: context snapshots become genuinely immutable. The exact rendered
-- Markdown pack and each item's fragment + source URL are persisted, so retrieval is
-- byte-for-byte reproducible against the recorded content hash.

-- AlterTable
ALTER TABLE "ContextSnapshot" ADD COLUMN     "markdown" TEXT;

-- AlterTable
ALTER TABLE "ContextSnapshotItem" ADD COLUMN     "content" TEXT,
ADD COLUMN     "sourceUrl" TEXT;
