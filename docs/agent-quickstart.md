# Agent quickstart

How to connect an AI agent to one team in Verk over MCP, and what it can do on
the first day. For the wire-level facts, read `/llms.txt` on your Verk host.

An agent gets 78 tools and a short guide that arrives when it connects. Reads
are safe to batch; writes are marked with annotations so a host can ask first.

Before you have a key, `GET /.well-known/mcp/server-card.json` describes the server
without one: the endpoints, protocol versions, how many tools each `?tools=` part
offers, and one line per tool with its safety hints. Its tool list is the full surface;
`tools/list` on a connection is exact for that caller.

## 1. Connect

| Setting   | Value                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------ |
| URL       | `https://<host>/api/mcp`                                                                         |
| Transport | Streamable HTTP                                                                                  |
| Sign-in   | OAuth 2.1: the host registers itself and you sign in, choosing the team and the access level     |

In Cline, Claude Code, Cursor, VS Code, Codex and Windsurf the server URL is the
whole setup: no key to create, nothing to register. Each host's exact steps are
in [mcp.md](mcp.md). In an `mcpServers` block it looks like this:

```json
{
  "mcpServers": {
    "verk": {
      "url": "https://verk.example.com/api/mcp"
    }
  }
}
```

`tools/list` is about 95,000 characters (some 24,000 tokens) for all 78 tools, a little
over a quarter of it output schemas. Some hosts have a small tool budget. `?tools=` on the URL offers one part of
the surface instead of all of it: `issues` (33 tools, everything needed to work
issues), `agent`, `planning`, `knowledge` or `admin`. Each part includes the
issue tools. Without it, all 73 are offered. `/api/mcp/readonly` is the same
server with only the tools that change nothing.

## 2. A key for scripts and CI

A scheduled job or a server with no browser cannot sign in. Team settings →
**API keys** → create a key. It is shown once and starts with `verk_`. Pick the
smallest role that fits the work:

| Role   | Can                                                                                                  |
| ------ | ---------------------------------------------------------------------------------------------------- |
| GUEST  | Read the issues a guest may see. Every write is refused.                                             |
| MEMBER | Read and write issues, comments, labels, projects, cycles, releases and documents.                   |
| ADMIN  | Member, plus workflow statuses, automations, webhooks, the job queue, diagnostics and the audit log. |
| OWNER  | Admin. Nothing in the tool list needs it.                                                            |

A key can never do more than the person who created it. For a machine that
should hold less, create a service account instead: its credential (`vksa_...`)
is limited to named scopes, teams and an expiry.

Hosts that cannot sign in over OAuth take the key as a header:

```json
{
  "mcpServers": {
    "verk": {
      "type": "http",
      "url": "https://verk.example.com/api/mcp",
      "headers": { "Authorization": "Bearer verk_..." }
    }
  }
}
```

From code, with the official SDK:

```ts
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const transport = new StreamableHTTPClientTransport(
  new URL("https://verk.example.com/api/mcp"),
  { requestInit: { headers: { Authorization: "Bearer verk_..." } } },
);
const client = new Client({ name: "my-agent", version: "0.1.0" });

await client.connect(transport);

const { tools } = await client.listTools();
const page = await client.callTool({
  name: "list_issues",
  arguments: { take: 10 },
});
```

## 3. The first five minutes

1. `get_team` returns the team's workflow status ids, labels, members, projects
   and cycles in one call. Every team has its own ids.
2. `list_issues` with `take: 10` returns `{ issues, nextCursor, hasMore }`. Pass
   `nextCursor` back as `cursor` for the next page; `updatedSince` returns only
   what changed after a time.
3. `get_issue` takes an issue number or an id and returns the whole issue. Pass
   `include: ["comments"]` to get its discussion in the same call.
4. `find_similar_issues` before `create_issue` keeps duplicates out. Send a
   `clientMutationId` with the create so a retried call returns the same issue.
5. `update_issue` takes the issue **id**, not the number. A `workflowStatusId`
   from step 1 overrides `status`.
6. `bulk_update_issues` applies one change to up to 200 issues and reports, per
   id, what succeeded.

## 4. Rules of the road

- **Results** are JSON in `content[0].text`, minified, and the same object in
  `structuredContent`. Every tool declares its result shape (`outputSchema`), and
  the result is always an object: a bare list comes as `{ items }`.
- **Failures** are `isError: true` with `{ error: { code, message, retryable } }`.
  Call again only when `retryable` is true. `NOT_FOUND` means listing again for
  a current id; `FORBIDDEN` means the key's role or scopes are not enough. A
  failure may also carry `hint` (what to do next) and `suggestedTool`. They are
  advice: branch on `code` and `retryable`, not on the wording.
- **Keep reads cheap**: `list_issues` and `get_issue` take `fields`, a list of
  the top-level fields you want (`id` and `number` always come back).
  `request_context` returns a `resource_link` to its pack, which you can read
  again by URI instead of carrying the text.
- **Completion**: a host can offer project, cycle and issue ids for a prompt's
  arguments, and issue and page ids for the `verk://issue/{issueId}` and
  `verk://knowledge/{pageId}` resources, as the user types (`completion/complete`).
  Only what the key may see is offered.
- **Annotations** come with every tool. `readOnlyHint` marks a safe batch, and
  `destructiveHint` marks a tool that removes or hides a person's work.
- **`_meta.requestId`** is on every response. Quote it when reporting a problem.
- **Retry safety**: every write takes `idempotencyKey`. A call repeated with the
  same key returns the first result instead of running again.
- **Don't overwrite people**: pass `expectedRevision` to `update_issue`. If the
  issue moved on, nothing is written and the conflict comes back with the
  current issue.
- **Look before a risky change**: `dryRun: true` on `update_issue` or
  `bulk_update_issues` shows what would change and returns a `previewToken`.
  Send it back to apply the change only if nothing moved since.

## 5. Working an issue as an agent

1. `claim_issue` takes a lease: the agent becomes the assignee and the issue
   moves to In progress. Nobody else can claim it.
2. `agent_heartbeat` extends the lease (1 to 240 minutes). Left alone it runs
   out after 30.
3. `report_result` finishes the claim, either way: `completed` posts the note
   and can mark the issue Done, `failed` posts the reason and returns the issue
   to Todo.
4. `release_issue` gives the issue back when there is no result to report.

For work that needs more than the issue, `request_context` builds a
permission-filtered pack of everything relevant, and `context_delta` says
whether any of it changed since.

## 6. Limits

| Limit                  | Value                                               |
| ---------------------- | --------------------------------------------------- |
| Requests               | 240 a minute per key and 600 per address by default |
| Issues per page        | 100 (`take`)                                        |
| Issues per bulk update | 200                                                 |
| Claim lease            | 1 to 240 minutes, 30 by default                     |
| Context pack           | 32k tokens by default, 200k at most                 |

Going over the request limit is answered with HTTP 429. A context pack over its
budget fails with the code `CONTEXT_BUDGET_EXCEEDED`, naming what did not fit,
instead of being quietly trimmed.

## 7. Checking a deployment

From the repository, against a running server and the database it uses:

```sh
VERK_BASE_URL=http://localhost:23817 bun run mcp:acceptance
```

It runs as a team that already exists — the first team and its first owner, or
the ones `VERK_TEAM_SLUG` and `VERK_USER_EMAIL` name — makes a temporary admin
key, runs a first agent session end to end (connect, orient, file, change
safely, read back, remove), deletes everything it created, and exits non-zero if
any of its checks fails.
