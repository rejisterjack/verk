-- A revision refers to one base and diff for the lifetime of a review.
CREATE TABLE CodeReviewRevision (
    reviewId TEXT NOT NULL REFERENCES CodeReview(id) ON DELETE CASCADE,
    headSha TEXT NOT NULL,
    baseSha TEXT NOT NULL,
    diffSummaryJson TEXT NOT NULL,
    createdAt INTEGER NOT NULL,
    PRIMARY KEY(reviewId,headSha)
);
INSERT INTO CodeReviewRevision SELECT id,headSha,baseSha,diffSummaryJson,updatedAt FROM CodeReview;

CREATE TABLE CodeReviewScan (
    id TEXT PRIMARY KEY NOT NULL,
    reviewId TEXT NOT NULL,
    headSha TEXT NOT NULL,
    engine TEXT NOT NULL,
    actorId TEXT REFERENCES User(id) ON DELETE SET NULL,
    addedLines INTEGER NOT NULL CHECK(addedLines >= 0),
    findingCount INTEGER NOT NULL CHECK(findingCount >= 0),
    createdAt INTEGER NOT NULL,
    UNIQUE(reviewId,headSha,engine),
    FOREIGN KEY(reviewId,headSha) REFERENCES CodeReviewRevision(reviewId,headSha) ON DELETE CASCADE
);
ALTER TABLE CodeReviewFinding ADD COLUMN reportedById TEXT REFERENCES User(id) ON DELETE SET NULL;
ALTER TABLE CodeReviewFinding ADD COLUMN scanId TEXT REFERENCES CodeReviewScan(id) ON DELETE SET NULL;
CREATE INDEX DelegatedAgentRun_owner_idx ON DelegatedAgentRun(teamId,actorId,createdAt);
