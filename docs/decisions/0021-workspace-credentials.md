# ADR 0021 — Workspace credentials and the raw Authorization header

- **Status**: accepted
- **Date**: 2026-12

## Context

Linear's SDK and scripts send a personal API key as the `Authorization` header's whole value
(`Authorization: <key>`); OAuth access tokens go out as `Bearer <token>`. Verk accepts only
`Bearer verk_…` ([`lib/api-auth.ts`](../../lib/api-auth.ts)), so every Linear client is refused
before it reaches the schema. Verk's keys are also bound to one team (`ApiKey.teamId` is required),
while Linear's are workspace-wide and query `teams`, `organization` and `users` across all of them.

## Decision

- **`authenticateWorkspaceRequest`** parses the header either way: a raw key, or a `Bearer` token.
  `authenticateRequest` (team routes) is unchanged.
- **A new `WorkspaceApiKey` model** holds workspace-scoped keys, created under Account → API. It
  is a sibling of `ApiKey`, not a nullable `teamId`: making a required column optional risks the
  additive-migration promise ([ADR 0003](0003-additive-migrations.md)), and a new table costs
  nothing to existing installs. Team keys (`verk_`) keep working exactly as before.
- **Roles are resolved per team** from the caller's membership: an operation that names a team
  (explicitly, or through a filter) runs with the caller's role in that team; a guest sees only the
  teams and projects they were invited to. `viewer` is the key's creator; `organization` is the
  workspace.
- Revocation and rotation live beside the team keys; every use is audited as the team keys' are.

## Consequences

- One key can work across a workspace's teams, which is what Linear's clients expect from
  `teams { … }`.
- A workspace key is only as powerful as its creator's memberships; removing the person from a team
  weakens the key there at once, as it does for team keys.
- The Linear-shaped schema ([ADR 0020](0020-linear-shaped-graphql-schema.md)) is the first consumer;
  the MCP server keeps its own OAuth flow ([ADR 0019](0019-mcp-oauth-dynamic-registration.md)).
