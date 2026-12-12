---
name: verk
description: Operate a Verk project-management workspace through its MCP server, or develop the Verk application in its repository. Use for Verk issues, boards, cycles, workflow statuses, projects, initiatives, releases, documents, customers, saved views, coding-agent claims, MCP integration, and Verk source changes. Do not use for unrelated project trackers.
---

# Verk

Verk is a team-scoped, Linear-style project tracker whose first-class automation surface is a Streamable HTTP MCP server. Choose the operating path that matches the request; do not load development guidance for a workspace-only task.

## Choose a mode

- **Operate a Verk workspace:** use the connected Verk MCP server. Read [references/mcp-operations.md](references/mcp-operations.md), then only the relevant part of [references/domain-model.md](references/domain-model.md).
- **Develop or review Verk:** work in the repository. Read [references/development.md](references/development.md), the repository `AGENTS.md`, and the relevant product/source files. Use MCP only when the task also needs live workspace data.
- **Configure an agent connection:** read the connection section of [references/mcp-operations.md](references/mcp-operations.md). Never place an API key in a committed skill or config.

## Workspace operating rules

1. Confirm that the selected MCP server is the intended Verk deployment. A Verk API key is scoped to one team, so MCP calls do not accept a `teamId`.
2. Treat `tools/list` and the tool input schemas returned by the connected server as authoritative. The bundled reference explains intent and safe sequencing, but a deployed server may be newer.
3. Resolve names, issue numbers, and human phrases to exact IDs with read tools before mutations. Never invent an ID. Use `get_issue` to turn an issue number into an issue ID.
4. Perform mutations only when the user's request authorizes them. Re-read the target before destructive, bulk, relationship, release, parent, or status-changing operations.
5. After a mutation, inspect the returned object or make one focused read to verify the requested state. Report partial bulk failures explicitly.
6. Avoid unnecessary polling and broad repeated reads; the MCP endpoint is rate-limited.

For issue creation, check `find_similar_issues` first when the title is known. For custom board columns, call `list_statuses` and use `workflowStatusId`; do not guess a coarse status. For document updates, preserve the body originally read and pass it as `baseBody`. For delegated coding work, use the claim/heartbeat/result lifecycle rather than ordinary status edits.

## Development rules

Verk deliberately centralizes business logic in services shared by the UI, REST, GraphQL, and MCP. Keep those surfaces consistent instead of implementing a rule in only one route. Preserve authorization and guest scoping, validate at the service boundary, and extend MCP tests when the tool surface changes.

Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/`; this repository uses a version with breaking changes. Before styling, read the `VERK DESIGN SYSTEM` header in `styles/globals.css`. Preserve the offline outbox, optimistic-concurrency, workflow-column, and board drag-and-drop invariants described in the repository guide.

Run the repository gates before declaring a source change complete:

```sh
bunx tsc --noEmit
bunx eslint <changed files>
bunx vitest run
```

For UI or accessibility changes, also live-verify computed styles and run an appropriate Lighthouse snapshot. If development changes alter MCP behavior, run the focused MCP tests and, when a configured local server and key are available, `bun run mcp:smoke`.

## Completion

State which Verk instance/team was affected when it is known, summarize the exact records changed, and identify anything not verified. Never echo bearer keys, OAuth tokens, webhook secrets, private customer data, or audit-log details unrelated to the request.
