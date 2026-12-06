-- Neon supports pgvector as an extension; environments without an embedding key keep
-- the column null and continue using full-text/trigram search.
CREATE EXTENSION IF NOT EXISTS vector;

ALTER TABLE "SearchDocument" ADD COLUMN "embedding" vector(1536);

CREATE INDEX "SearchDocument_embedding_hnsw_idx"
ON "SearchDocument" USING hnsw ("embedding" vector_cosine_ops);
