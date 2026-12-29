-- Session summaries keep their source result, even after another claim.
CREATE TABLE "AgentSession" (
  "resultId" text PRIMARY KEY REFERENCES "AgentResult"(id) ON DELETE CASCADE,
  "teamId" text NOT NULL REFERENCES "Team"(id) ON DELETE CASCADE,
  "issueId" text NOT NULL REFERENCES "Issue"(id) ON DELETE CASCADE,
  "progress" jsonb NOT NULL DEFAULT '[]',
  "createdAt" bigint NOT NULL
);
INSERT INTO "AgentSession" ("resultId","teamId","issueId","createdAt")
  SELECT id,"teamId","issueId","submittedAt" FROM "AgentResult";
CREATE INDEX "AgentSession_team_time" ON "AgentSession" ("teamId","createdAt" DESC);

CREATE TABLE "ProductDecision" (
  id text PRIMARY KEY,
  "teamId" text NOT NULL REFERENCES "Team"(id) ON DELETE CASCADE,
  "issueId" text NOT NULL REFERENCES "Issue"(id) ON DELETE CASCADE,
  "projectId" text,
  "resultId" text REFERENCES "AgentResult"(id) ON DELETE CASCADE,
  "authorId" text REFERENCES "User"(id) ON DELETE SET NULL,
  "sourceRevision" bigint NOT NULL,
  topic text NOT NULL, component text NOT NULL,
  statement text NOT NULL, rationale text NOT NULL,
  "expiresAt" bigint,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','accepted','rejected','superseded')),
  revision bigint NOT NULL DEFAULT 0,
  "createdAt" bigint NOT NULL,
  "reviewedAt" bigint,
  "reviewerId" text REFERENCES "User"(id) ON DELETE SET NULL,
  "reviewNote" text NOT NULL DEFAULT '',
  "replacesId" text REFERENCES "ProductDecision"(id) ON DELETE SET NULL
);
CREATE INDEX "ProductDecision_team_time" ON "ProductDecision" ("teamId",status,"createdAt" DESC);
CREATE UNIQUE INDEX "ProductDecision_active_topic" ON "ProductDecision"
  ("teamId",coalesce("projectId",''),lower(topic)) WHERE status='accepted';
CREATE UNIQUE INDEX "ProductDecision_capture" ON "ProductDecision" ("resultId",lower(topic)) WHERE "resultId" IS NOT NULL;

CREATE TABLE "TaskPlan" (
  id text PRIMARY KEY,
  "teamId" text NOT NULL REFERENCES "Team"(id) ON DELETE CASCADE,
  "issueId" text NOT NULL REFERENCES "Issue"(id) ON DELETE CASCADE,
  "sourceRevision" bigint NOT NULL,
  "authorId" text REFERENCES "User"(id) ON DELETE SET NULL,
  steps jsonb NOT NULL,
  "createdAt" bigint NOT NULL,
  status text NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','applied','rejected')),
  "reviewerId" text REFERENCES "User"(id) ON DELETE SET NULL,
  "reviewedAt" bigint,
  "createdIssues" jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX "TaskPlan_team_time" ON "TaskPlan" ("teamId","createdAt" DESC);
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "AgentSession" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "ProductDecision" FOR EACH ROW EXECUTE FUNCTION invalidate();
CREATE TRIGGER changed AFTER INSERT OR UPDATE OR DELETE ON "TaskPlan" FOR EACH ROW EXECUTE FUNCTION invalidate();
