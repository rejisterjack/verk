CREATE TABLE TriagePolicy (
    teamId TEXT NOT NULL PRIMARY KEY REFERENCES Team(id) ON DELETE CASCADE,
    policy TEXT NOT NULL CHECK(json_valid(policy)),
    revision INTEGER NOT NULL DEFAULT 1,
    updatedAt INTEGER NOT NULL
);
CREATE INDEX Issue_triage_wake_idx ON Issue(teamId, triageAt) WHERE triageAt IS NOT NULL AND archivedAt IS NULL;
ALTER TABLE Cycle ADD COLUMN skipWeeks INTEGER NOT NULL DEFAULT 0 CHECK (skipWeeks BETWEEN 0 AND 52);
