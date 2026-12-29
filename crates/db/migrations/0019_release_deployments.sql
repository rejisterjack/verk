CREATE TABLE ReleaseDeployment (
 id TEXT PRIMARY KEY NOT NULL,
 teamId TEXT NOT NULL REFERENCES Team(id) ON DELETE CASCADE,
 releaseId TEXT NOT NULL REFERENCES Release(id) ON DELETE CASCADE,
 deliveryId TEXT NOT NULL,
 sequence INTEGER NOT NULL CHECK(sequence>0),
 commitSha TEXT NOT NULL,
 stageId TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('started','failed','succeeded','rollback')),
 actorId TEXT REFERENCES User(id) ON DELETE SET NULL,
 applied INTEGER NOT NULL CHECK(applied IN (0,1)),
 createdAt INTEGER NOT NULL,
 UNIQUE(teamId,releaseId,deliveryId),
 UNIQUE(teamId,releaseId,sequence)
);
