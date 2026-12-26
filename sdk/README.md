# Verk TypeScript SDK (`verk.ts`)

A single-file, zero-dependency TypeScript client for the Verk REST API. Copy [`verk.ts`](./verk.ts) into your project — there is nothing to install and nothing to configure.

```ts
import { VerkClient } from "./verk";

const verk = new VerkClient("https://your-verk-host", "verk_your_team_key");

const page = await verk.listIssues("team_id", { limit: 25 });
const issue = await verk.createIssue("team_id", {
  title: "Ship the SDK guide",
  priority: "HIGH",
});
const fresh = await verk.getIssue("team_id", issue.id);
await verk.updateIssue("team_id", issue.id, { status: "IN_PROGRESS" }, fresh.revision);
```

## Authentication

Pass a team API key (`verk_…`, created under **Settings → API keys**). The key's role (`GUEST`/`MEMBER`/`ADMIN`) applies to every call, and a key can never do more than the person who created it.

## Optimistic concurrency

Issues and pages carry a `revision`. Pass it to `updateIssue` and the client sends `If-Match`; if someone changed the issue in between, Verk answers 409 and nothing is overwritten.

## Error handling

Every non-2xx response throws `VerkApiError` with `status`, `code` (the machine code, such as `STALE_REVISION`, `CONFLICT`, or `FORBIDDEN`), `details`, and the server's `currentRevision` when available:

```ts
import { VerkApiError } from "./verk";

try {
  await verk.saveKnowledgePage(workspaceId, pageId, { body, baseMarkdown });
} catch (error) {
  if (error instanceof VerkApiError && error.status === 412) {
    // STALE_REVISION: someone saved first — re-read the page and merge.
  }
}
```

## What it covers

Issues (list/get/create/update), team search, phases, agent context packs, the knowledge workspace (search, read, save, export; share links, space grants, reviews), phase templates, and protected change proposals.

For everything else — comments, cycles, projects, labels, members, releases, automations, the audit log — call the REST API directly: the machine-readable catalog is at `GET /api/openapi` on your Verk host, and the agent-facing surface is MCP (see [`docs/agent-quickstart.md`](../docs/agent-quickstart.md)).

## Conventions

- `fetch` is injectable — `new VerkClient(baseUrl, token, fetcher)` — for testing.
- 204 responses resolve to `undefined`.
- Downloads return the raw response (callers inspect the status; large knowledge exports answer 202 with a `jobId`).
