-- QA-003 synthetic previous-desktop fixture.
-- This is a deterministic test construction, not an artifact from any Verk release.

CREATE TABLE "_verk_migrations" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "appliedAt" INTEGER NOT NULL
);

INSERT INTO "_verk_migrations" ("id", "appliedAt")
VALUES ('0001_initial', 1700000000000);

INSERT INTO "User" ("id", "name", "email", "createdAt", "updatedAt")
VALUES ('fixture-user', 'Fixture Owner', 'fixture@example.invalid', 1700000000000, 1700000000000);

INSERT INTO "Workspace" ("id", "name", "slug", "createdAt", "updatedAt")
VALUES ('fixture-workspace', 'Fixture Workspace', 'fixture-workspace', 1700000000000, 1700000000000);

INSERT INTO "WorkspaceMember" ("id", "workspaceId", "userId", "role", "createdAt")
VALUES ('fixture-workspace-member', 'fixture-workspace', 'fixture-user', 'OWNER', 1700000000000);

INSERT INTO "Team" ("id", "name", "slug", "key", "workspaceId", "issueCounter", "createdAt", "updatedAt")
VALUES ('fixture-team', 'Fixture Team', 'fixture-team', 'FIX', 'fixture-workspace', 1, 1700000000000, 1700000000000);

INSERT INTO "Membership" ("id", "userId", "teamId", "role", "guestProjectIds", "createdAt", "updatedAt")
VALUES ('fixture-team-member', 'fixture-user', 'fixture-team', 'OWNER', '[]', 1700000000000, 1700000000000);

INSERT INTO "WorkflowStatus" ("id", "teamId", "key", "name", "type", "position", "isDefault")
VALUES ('fixture-status', 'fixture-team', 'todo', 'Todo', 'unstarted', 1, 1);

INSERT INTO "Issue" (
  "id", "teamId", "number", "title", "description", "status", "workflowStatusId",
  "priority", "estimate", "creatorId", "createdAt", "updatedAt"
)
VALUES (
  'fixture-issue', 'fixture-team', 1, 'Preserved fixture issue', 'Synthetic upgrade body',
  'TODO', 'fixture-status', 'HIGH', 'THREE', 'fixture-user', 1700000000000, 1700000000000
);

INSERT INTO "Document" (
  "id", "teamId", "workspaceId", "title", "body", "updatedById", "ownerId",
  "lifecycle", "revision", "createdAt", "updatedAt"
)
VALUES (
  'fixture-document', 'fixture-team', 'fixture-workspace', 'Preserved fixture document',
  'Synthetic document body', 'fixture-user', 'fixture-user', 'APPROVED', 4,
  1700000000000, 1700000000000
);

INSERT INTO "ApiKey" (
  "id", "teamId", "name", "keyHash", "prefix", "role", "createdById", "createdAt"
)
VALUES (
  'fixture-api-key', 'fixture-team', 'Fixture key', 'fixture-key-hash', 'vrk_fixture',
  'ADMIN', 'fixture-user', 1700000000000
);

INSERT INTO "SearchDocument" (
  "id", "teamId", "workspaceId", "kind", "resourceId", "issueId", "issueNumber",
  "creatorId", "title", "body", "createdAt", "updatedAt"
)
VALUES (
  'fixture-search', 'fixture-team', 'fixture-workspace', 'issue', 'fixture-issue',
  'fixture-issue', 1, 'fixture-user', 'Preserved searchable alpha',
  'Synthetic searchable body', 1700000000000, 1700000000000
);

INSERT INTO "SearchDocumentFts" (doc_id, team_id, kind, title, body)
VALUES (
  'fixture-search', 'fixture-team', 'issue', 'Preserved searchable alpha',
  'Synthetic searchable body'
);
