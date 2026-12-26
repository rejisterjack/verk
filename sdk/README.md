# Verk TypeScript SDK

Copy [verk.ts](verk.ts) and [generated-types.ts](generated-types.ts) into your project. The SDK uses the built-in Fetch API and has no runtime dependencies.

## Connect

Use a scoped team key from **Settings / API keys**. Pass the secret at runtime and keep it out of source control and logs. The local server listens on loopback.

```ts
import { VerkApiError, VerkClient } from "./verk";

async function plan(teamId: string, teamKey: string) {
  const verk = new VerkClient("http://127.0.0.1:23817", teamKey);
  const issue = await verk.createIssue(teamId, { title: "Ship the guide", priority: "HIGH" });
  try {
    return await verk.updateIssue(teamId, issue.id, { status: "IN_PROGRESS" }, issue.revision);
  } catch (error) {
    if (error instanceof VerkApiError && error.status === 409) {
      // Show the current issue for review before trying the edit again.
      return verk.getIssue(teamId, issue.id);
    }
    throw error;
  }
}
```

A key is limited by its scopes, team, role and the user's membership. Use a personal credential for reminders and recurring issues. Workspace template changes, Linear imports and team archives require an administrator session. In Verk's signed-in browser origin, pass `null` for the token to use the existing cookie. This mode uses same-origin credentials and omits the Authorization header.

```ts
const verk = new VerkClient("", null);
const template = await verk.createPhaseTemplate(workspaceId, {
  name: "Delivery",
  phases: [{ name: "Build" }, { name: "Review", goal: "Verify the release" }],
});
const { phases } = await verk.applyPhaseTemplate(teamId, projectId, { templateId: template.id });
```

## Operations

The [operation manifest](openapi-operations.json) maps public methods to REST routes. It covers issue edits and schedules, search, phases and templates, agent context and proposals, knowledge sharing, customers and requests, CSV and Linear imports, and team ZIP exports. See [desktop workflows](../docs/desktop-workflows.md) for the transfer limits. Other routes are listed at `GET /api/openapi`.

- `previewCsv` validates the same input as `importCsv`. Check `ready` and show any row errors before submitting.
- `startLinearImport` accepts a Linear source team ID and key. Use `listImportRuns` and `controlLinearImport` to follow or pause the run.
- `startTeamExport` returns a run ID and expiry time. Use `listTeamExports` to check progress. `downloadTeamExport` returns an `ArrayBuffer`.

## Agent briefs and review

Use `requestContext` with a team, issue, project or cycle ID. Keep the returned `id` to retrieve the saved content and source manifest with `getContextSnapshot`. A source with `elided: true` was shortened to fit the token budget.

```ts
const issue = await verk.getIssue(teamId, issueId);
const proposal = await verk.createProtectedProposal(teamId, {
  kind: "issue.update",
  baseRevision: issue.revision,
  payload: { issueId: issue.id, changes: { title: "Verify the installer" } },
  reason: "Clarify the release checklist",
});
```

Administrators can use `listProposals(teamId, "PENDING")` to inspect updates. Pass an explicit `"APPROVED"` or `"REJECTED"` decision to `reviewProposal`. Check the result status. A reviewed edit can return `FAILED` when the base revision is stale. Re-read the issue before proposing a new change.

## Errors and cancellation

Non-success responses throw `VerkApiError` with status, code, details and current revision when supplied by the server. Issue edits send the revision as `If-Match`. A 409 requires review before retrying. A 204 resolves to `undefined`.

Requests default to a 30-second timeout. Supply `{ signal, timeoutMs }` as the last argument to cancel a request or change its deadline. A timeout raises `VerkTimeoutError`. Set `timeoutMs` to zero to disable it. You can inject a Fetch implementation as the third constructor argument.
