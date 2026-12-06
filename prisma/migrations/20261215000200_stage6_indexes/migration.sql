-- Stage 6 hardening: indexes for permission-filtered feeds and owned-page dashboards
-- under load. (DocumentReview already carries its documentId+status index.)

-- CreateIndex
CREATE INDEX "Document_workspaceId_updatedAt_idx" ON "Document"("workspaceId", "updatedAt");

-- CreateIndex
CREATE INDEX "Document_ownerId_workspaceId_idx" ON "Document"("ownerId", "workspaceId");

