CREATE INDEX IF NOT EXISTS Document_parent_lookup ON Document(parentId,teamId);
CREATE TABLE DocumentEmbed (
  documentId TEXT NOT NULL REFERENCES Document(id) ON DELETE CASCADE,
  targetId TEXT NOT NULL REFERENCES Document(id) ON DELETE CASCADE,
  addedBy TEXT REFERENCES User(id) ON DELETE SET NULL,
  createdAt INTEGER NOT NULL,
  CHECK (targetId <> documentId),
  PRIMARY KEY(documentId,targetId)
);
CREATE INDEX DocumentEmbed_target ON DocumentEmbed(targetId);
