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

Run `bun --cwd sdk typecheck` and `bun --cwd sdk test` at the repository root. When adding a public method, include its arguments in [the typed cases](operation-cases.ts) and its method, route and operation ID in [the manifest](openapi-operations.json). Run `bun run contracts:check` to compare recorded requests with the manifest, validate server OpenAPI operations and compare freshly generated Rust types with both clients.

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

## Connection profile and desktop workflows

Use `client.graphql<T>(query, variables, { workspaceId })` for the connection profile. The workspace selector is optional and can only narrow accessible teams. Read the response’s `errors` field before using partial data. Page forward with `first` and `after`, or backward with `last` and `before`. Pass the preceding response’s end cursor for forward paging or start cursor for backward paging. Use a page size from 1 through 100 and keep the filter, user and team scope unchanged.

```ts
type Page = { issues: {
  nodes: { id: string; identifier: string; revision: number; title: string }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
} };
const result = await client.graphql<Page>(
  `query TeamIssues($team: String!, $after: String) {
    issues(first: 50, after: $after, filter: { team: { id: { eq: $team } } }) {
      nodes { id identifier revision title }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  { team: teamId, after: null },
);
if (result.errors?.length) throw new Error(result.errors[0].message);
```

The client also exposes `listIssues`, `triage`, `decideTriage`, `cycleCapacity`, `simulateAutomation` and `orderAutomations`. For a preview of the daily issue cleanup policy use `previewCleanup`. Its optional policy argument previews unsaved settings. Only `saveCleanupPolicy` changes the schedule.

Workspace administration, review scans and delegation require a signed-in member using the same-origin browser session. Use a null client token in that setting. Skill grants require a workspace administrator and last 1–90 days. A different team administrator must approve a delegated draft. Changes to its base issue revision require a new draft.

For a portable team restore, call `restoreArchive(teamId, bytes)` as a signed-in team owner and inspect the counts, unresolved references and skipped external files. To apply an approved preview, send the same bytes with the returned digest as the third argument. The destination must be empty. Source identities and permissions are outside this portable format.
