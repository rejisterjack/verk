CREATE TABLE "IssueNumberAlias" (
  "teamId" TEXT NOT NULL,
  "number" INTEGER NOT NULL,
  "issueId" TEXT NOT NULL,
  "movedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IssueNumberAlias_pkey" PRIMARY KEY ("teamId", "number"),
  CONSTRAINT "IssueNumberAlias_issueId_fkey" FOREIGN KEY ("issueId")
    REFERENCES "Issue"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "IssueNumberAlias_teamId_movedAt_idx" ON "IssueNumberAlias" ("teamId", "movedAt");
CREATE INDEX "IssueNumberAlias_issueId_idx" ON "IssueNumberAlias" ("issueId");
