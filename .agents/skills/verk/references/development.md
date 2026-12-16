# Developing Verk

Use this reference for source changes and reviews in the Verk repository.

## Start with local truth

1. Read the repository `AGENTS.md`; it contains fragile invariants and the current verification gates.
2. Before changing Next.js code, read the relevant guide under `node_modules/next/dist/docs/`. Do not rely on remembered Next.js conventions.
3. Before styling, read the `VERK DESIGN SYSTEM` header in `styles/globals.css`.
4. Inspect existing tests and the nearest analogous implementation before designing a new path.

The application uses Next.js App Router, React 19, HeroUI v3, Tailwind CSS v4, Prisma with Neon Postgres, Auth.js, Serwist, Dexie, and the MCP SDK.

## Architecture

- `app/`: pages, layouts, route handlers, and server-facing entry points.
- `components/`: client/server UI, including `board-view.tsx` and shared controls.
- `lib/services/`: authoritative domain operations and authorization-aware queries. Reuse these from routes and MCP.
- `lib/actions/`: UI-facing server actions.
- `lib/mcp/tools/*.ts`: MCP tool definitions by domain; `lib/mcp/server.ts` composes them into the `?tools=` toolsets.
- `lib/graphql/schema.ts`: GraphQL surface over shared services.
- `lib/offline/`: IndexedDB cache, outbox, reconciliation, conflict handling, and sync.
- `lib/validators/`: shared request validation.
- `prisma/schema.prisma`: the persisted model. The database is never seeded (ADR 0016).
- `tests/unit/`, `tests/e2e/`, and `scripts/mcp-smoke.ts`: verification.

Keep route handlers thin. Put reusable business behavior in a service and keep UI, REST, GraphQL, MCP, automation, and offline paths behaviorally aligned. Enforce team boundaries, effective API-key roles, and guest project scope in every read and write path.

## Design system

Use semantic component utilities only: background/surface/overlay/default, foreground/muted, separator, accent, and danger/warning/success. Do not introduce literal colors or Tailwind palette colors in components.

Use the established radius scale: `rounded-md` controls, `rounded-lg` cards, `rounded-xl` panels/dialogs, and `rounded-full` only for real pills/circles. HeroUI density and radius are normalized globally; do not patch individual instances. Palette changes need WCAG AA contrast in both themes and a Lighthouse check.

## Fragile invariants

- Issue drag/edit writes flow through the IndexedDB outbox with `baseRevision` and `If-Match`.
- New move/edit operations supersede older queued move/edit operations for the same issue; additive comments, labels, and drafts do not.
- A move conflict rebases once; a second conflict is parked for manual resolution. Parked operations never re-enter the queue.
- Retry scheduling uses `nextAttemptAt`; never sleep inside the queue loop.
- Reconciliation evicts stale cached IDs when a number now maps to a different server ID. Preserve the 404-drop behavior.
- Reorder PATCH bodies must remain exactly `{status, order}`. Extra business keys select the generic update path and can desynchronize `workflowStatusId`.
- Board column identity prefers `workflowStatusId`. Sync acknowledgements preserve the operation's top-level `columnKey`.
- Board drag-and-drop keeps self-drop no-op, bounded collision cancellation, Escape cancellation, and the keyboard sensor controls.
- `SelectField` must forward `name` to the hidden native select.
- The development-only React Aria `PressResponder` reconnect warning is intentionally filtered.

## MCP changes

Register tools in the matching domain module under `lib/mcp/tools/` (`issues`, `comments`, `bulk`, `discovery`, `team`, `planning`, `operations`, `admin`, `agent`, `runs`, `knowledge`, `resources`) with specific descriptions and Zod input schemas; `lib/mcp/server.ts` composes them into the `?tools=` toolsets. Reuse services instead of querying Prisma directly unless the established service cannot express the operation. Apply `requireWrite(ctx)` for member writes and `requireWrite(ctx, "ADMIN")` for admin-only tools. Guard guest-visible reads with the same scope used elsewhere.

Update `tests/unit/mcp-tools.test.ts` and role tests when the surface or authorization changes. Keep the README MCP inventory and this skill's routing reference accurate if tools are added, removed, or renamed. Exercise `bun run mcp:smoke` against an explicitly configured non-production or disposable instance when end-to-end protocol verification is warranted.

## Verification

Run focused tests while iterating, then the required gates:

```sh
bunx tsc --noEmit
bunx eslint <changed files>
bunx vitest run
```

For UI work, verify the actual browser state and computed styles with stale caches/service workers disabled. Run Lighthouse for accessibility-relevant changes. The database is never seeded: create any data a check needs through the UI, the API or MCP, and remove what should not stay.
