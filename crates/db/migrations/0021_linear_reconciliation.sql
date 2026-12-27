CREATE TABLE LinearIssueSource (
 teamId TEXT NOT NULL REFERENCES Team(id) ON DELETE CASCADE,
 sourceId TEXT NOT NULL,
 sourceTeamId TEXT NOT NULL,
 issueId TEXT NOT NULL UNIQUE REFERENCES Issue(id) ON DELETE CASCADE,
 sourceUpdatedAt INTEGER NOT NULL,
 localRevision INTEGER NOT NULL,
 identifier TEXT,
 creatorJson TEXT,
 assigneeJson TEXT,
 parentSourceId TEXT,
 parentPending INTEGER NOT NULL CHECK(parentPending IN (0,1)),
 trashed INTEGER NOT NULL CHECK(trashed IN (0,1)),
 PRIMARY KEY(teamId,sourceId)
);
CREATE INDEX LinearIssueSource_pending ON LinearIssueSource(teamId,parentPending,parentSourceId);
CREATE TABLE ImportNotice (
 runId TEXT NOT NULL REFERENCES ImportRun(id) ON DELETE CASCADE,
 sourceId TEXT NOT NULL,
 reason TEXT NOT NULL,
 PRIMARY KEY(runId,sourceId,reason)
);
