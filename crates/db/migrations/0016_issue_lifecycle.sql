CREATE TABLE IssueLifecyclePolicy (
    teamId TEXT PRIMARY KEY NOT NULL REFERENCES Team(id) ON DELETE CASCADE,
    closeDays INTEGER CHECK(closeDays BETWEEN 1 AND 3650),
    archiveDays INTEGER CHECK(archiveDays BETWEEN 1 AND 3650),
    revision INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
);
CREATE INDEX Issue_lifecycle_due ON Issue(teamId,updatedAt) WHERE archivedAt IS NULL AND triageAt IS NULL;
