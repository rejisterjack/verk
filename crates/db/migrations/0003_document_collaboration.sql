-- A replacement write starts a new CRDT generation. Its revision is the new epoch.
ALTER TABLE "Document" ADD COLUMN "collabState" BLOB;
ALTER TABLE "Document" ADD COLUMN "collabEpoch" INTEGER;
