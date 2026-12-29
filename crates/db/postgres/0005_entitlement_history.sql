-- Policy changes apply to a workspace and may predate its first team.
CREATE TABLE "WorkspaceEntitlementChange" (
    "sequence" bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    "workspaceId" text NOT NULL REFERENCES "Workspace"(id) ON DELETE CASCADE,
    "actorId" text REFERENCES "User"(id) ON DELETE SET NULL,
    "limits" jsonb NOT NULL,
    "createdAt" bigint NOT NULL
);
CREATE INDEX "WorkspaceEntitlementChange_workspace_idx"
    ON "WorkspaceEntitlementChange" ("workspaceId", "sequence" DESC);
CREATE INDEX "WorkspaceUsageEvent_period_idx"
    ON "WorkspaceUsageEvent" ("workspaceId", "periodKey", metric);
