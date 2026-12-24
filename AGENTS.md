<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Verk — agent working guide

## Read this first: the desktop rewrite

Verk is being rewritten as a local-first desktop app with a Rust backend, SQLite
and the existing React UI inside Tauri 2. The decision is
[ADR 0028](docs/decisions/0028-rust-desktop-rewrite.md); the plan is
[`docs/desktop-plan.md`](docs/desktop-plan.md).

- **Read `docs/desktop-plan.md` before starting any task.** It holds the
  architecture, the design rules, the phases and the rules for agents.
- **The old application is frozen.** The Next.js, Prisma and Postgres code in
  this repository is the reference version (tag `v0.1.0-reference`): change it
  only to fix a bug, and add no features to it.
- **The TypeScript code is the specification.** Before writing a Rust service,
  read the TypeScript service and its tests.
- **Public contracts do not change**: REST paths, the GraphQL schema, MCP tool
  names and schemas, webhook payloads and signatures, canonical URLs, revision
  conflicts and permission and guest scoping.
- **Never weaken a parity test to make it pass.** Report the difference instead.
- **Phases 0–3 run one task at a time.** Parallel work starts at phase 4, where
  one task is one group of rows in `docs/parity.md`.

The sections below describe the old application. They apply to work on it, and
their design rules carry over to the new UI.

## Design system (non-negotiable)

The canonical reference is the **"VERK DESIGN SYSTEM" header at the top of `styles/globals.css`**. Read it before styling anything. Rules that keep the app consistent:

- **Colors**: use semantic utilities only (`bg-background/surface/overlay/default`, `text-foreground/muted`, `border-separator`, `bg-accent/text-accent` + opacity steps, `text-danger/warning/success`). Never hex, `oklch()` literals, or Tailwind palette classes (`gray-*` et al) in components. The audit is currently at zero violations — keep it there.
- **Radius**: `rounded-md` 6px controls (incl. dropdowns + items) · `rounded-lg` 8px cards · `rounded-xl` 12px panels/dialogs · `rounded-full` true pills only. Custom CSS uses tokens `--radius-control/card/panel`.
- **HeroUI defaults are pre-normalized globally** (buttons/inputs/selects/dropdowns/modals + the `--radius` token rebased to 2px). **Do not add per-instance radius/density overrides** to HeroUI components — fix the global rule instead.
- **Elevation**: three warm-ink shadow tokens; Tailwind's `shadow-*` utilities are already remapped to the palette tint.
- **Changing palette tokens?** Every text/background pair must stay ≥ 4.5:1 (WCAG AA) in **both** themes — verify with a quick oklch→luminance computation (see git history for the audit script pattern) and a Lighthouse a11y snapshot. Dark needs its own semantic overrides; don't let `--danger/--warning/--success` inherit light values.

## Local port (non-negotiable)

Verk's dev server, `next start`, Docker image, Playwright and every script/doc default use **port `23817`** (not 3000, which collides with other local apps). Local origin: `http://localhost:23817`.

- `AUTH_URL` in `.env` must be `http://localhost:23817`; OAuth callbacks (GitHub: `{AUTH_URL}/api/auth/callback/github`) and the GitHub webhook URL (`{AUTH_URL}/api/github/webhook`, via a tunnel when local) derive from it.
- Don't reintroduce `3000` in code, docs, tests or compose files. Override only through env (`VERK_BASE_URL`, `PLAYWRIGHT_BASE_URL`, `PERF_BASE_URL`) — except `compose.yaml`, which holds its port directly.
- Chrome DevTools MCP: open `http://localhost:23817`.

## Dev environment trap: stale chunks / zombie service worker

If a code change seems to "not apply" (old styling, old logic running), suspect stale assets before suspecting the code:

1. Check `navigator.serviceWorker.controller` in the console — if a SW controls the page **in dev**, it's serving precached chunks. `PwaProvider` self-heals this on mount (unregister + clear caches); a hard reload (⌘⇧R) also clears it.
2. Turbopack occasionally serves stale chunks on soft reloads. Verify with an `ignoreCache` reload (or DevTools "Disable cache") before concluding a fix is broken.
3. When verifying CSS live, always **measure computed styles** (`getComputedStyle`) — never trust "it looks right" across reloads.
4. A page that reloads itself about once a second (`GET /… 200` repeating in the terminal, `[HMR] connected` and then a fresh document) is a **wedged Turbopack dev session**, not your code — it can follow a burst of edits to `proxy.ts`. Stop the dev server, delete `.next`, start again. Bisecting the page code first wastes an hour.

## HeroUI v3 gotchas

- `SelectField` (`components/ui/select-field.tsx`) forwards `name` to the native hidden select — that's what makes forms submit and satisfies the form-field id/name audit. Keep it.
- The dev-only `PressResponder ... without a pressable child` warning is a known HeroUI/react-aria reconnect race; it's filtered by `components/dev-warning-filters.tsx`. Don't chase it.
- **PATCH wire shapes matter**: `/api/teams/{id}/issues/{id}` routes `{status, order}` (≤2 business keys) to `reorderIssue` (re-pairs workflow status); any extra key sends it down the generic `updateIssue` path, which does **not** re-pair `workflowStatusId` and causes column drift. Never add keys to reorder payloads.
- Column identity is workflow-keyed: `resolveIssueColumnKey` prefers `workflowStatusId` over `status`.

## Offline sync rules (`lib/offline/`)

- All issue writes flow through the IndexedDB outbox (`reorderIssueLocal` / `updateIssueLocal` + `sync-engine.ts`). Ops carry `baseRevision` → sent as `If-Match` for optimistic concurrency.
- Move/edit ops are **last-write-wins**: a new drag/quick-edit supersedes the issue's queued update/reorder ops. Comments/labels/drafts are additive — never superseded.
- On 409 for a move op the engine **rebases once** onto the server revision and retries; only a second conflict parks the issue for the manual keep-mine/keep-server dialog. Conflict-parked ops never re-enter the queue.
- Retries use `nextAttemptAt` scheduling — never `await sleep()` inline in the queue loop (one failing op must not block others).
- The cache self-heals stale cached rows on hydrate (`lib/offline/reconcile.ts`): rows whose number the server serves under a different id get evicted. Don't "fix" 404s by deleting the 404-drop logic.

## Domain events, handlers & logs (`lib/services/event-handlers.ts`)

- Services **record** a `DomainEvent` (inside the mutation's transaction when there is one) and dispatch it. They never call `dispatchWebhooks`, `notifyIssueSubscribers`, `notifyTeamSlack` or `runAutomations` directly — consumers live in `lib/services/issue-event-handlers.ts`, in the order the services used to call them.
- **Automations run last and stay synchronous**: `createIssue`/`updateIssue` return the row as automations left it (they re-read when `automationsRan > 0`). Don't move automations into a job without changing those callers.
- Handlers are isolated: one failing handler logs `event.handler.failed` with its `eventId` and the rest still run. `snapshot` carries the resource as the caller saw it; `cache` is shared per dispatch (use `teamFor(ctx)` for the team row).
- Paths that were never transactional emit with `bestEffort: true`: a failed event write is logged and handlers still run on an `unrecorded-*` event, so side effects are never lost.
- New logs go through `lib/logger.ts` as JSON lines — don't add `console.log` to services (a few older modules still do; migrate them when you touch them). Ids (`requestId`, `workerId`, `jobId`, `eventId`) come from the AsyncLocalStorage in `lib/request-context.ts`. `LOG_LEVEL=debug` traces every handler; the logger is quiet under vitest unless `LOG_LEVEL` is set.
- Admin diagnostics: `/t/{team}/settings/system` and `GET /api/teams/{id}/diagnostics` (ADMIN) show queue, handler, webhook-delivery, database and configuration health — never a credential value.
- Migrations are additive from the platform kernel on; see `docs/migrations.md`. CI runs `prisma validate` and a `prisma migrate diff` drift check.

## Board drag & drop (`components/board-view.tsx`)

Guards that must survive refactors: self-drop no-op (`over.id === active.id`), bounded collision detection (off-board drops cancel), Escape-to-cancel with `dragCancelledRef`, `columnKey` persisted through sync acks (via the op's top-level `columnKey`, never the payload), and the KeyboardSensor (M picks up, arrows move, Enter/Space drop).

## Browser verification

- Use the `chrome-devtools` MCP server as the primary tool for live UI inspection. Use it to navigate flows, inspect the console and network, capture screenshots, measure computed styles, test responsive states, and run Lighthouse where relevant.
- For stale UI, use DevTools to inspect `navigator.serviceWorker.controller`, unregister development service workers, clear caches, and reload with cache disabled before changing code.
- Playwright is the automated regression gate, not a substitute for interactive DevTools inspection. Run the existing targeted spec while iterating and the broader suite only when the change warrants it or the user requests it.
- Do not install Playwright browsers, launch a broad Playwright suite, or create new browser-test infrastructure merely to inspect a page when Chrome DevTools MCP is available. If the MCP is missing from the current tool catalog after configuration, say that a Codex restart/new thread is required instead of silently switching tools.

## Gates — run before declaring anything done

```sh
bunx tsc --noEmit && bunx eslint <changed files> && bunx vitest run
```

Live-verify UI changes with Chrome DevTools MCP (computed styles + a Lighthouse snapshot for a11y-relevant work). Sign in with your own local account — the database is never seeded.

## Containers (`docker/`, `compose.yaml`) and object storage (`lib/object-storage/`)

- One Dockerfile, two images: `runtime` (Next.js standalone — nothing that `server.js` does not trace) and `tools` (production install + sources, for migrate, doctor, storage-init and the collaboration server). Both come from CI's commands; there is no second build path.
- `compose.yaml`, `docker/Dockerfile` and `docker/Dockerfile.dockerignore` carry no comments and no variables — no `${…}` interpolation, no build args: every value is written directly, because the stack is for local use. Don't add either; `docs/docker.md` is where they are explained.
- `VERK_OUTPUT=standalone` turns on `output: "standalone"` for the container build alone (`next.config.mjs`). Don't set it elsewhere, and don't add to the runtime image what the server does not need.
- The database is **never seeded** (ADR 0016): `docker/init.mjs` migrates and creates the bucket, nothing more, and a new database stays empty until someone registers. Don't add a seed step, a demo account or sample data back — not in `init`, a script, a migration or a start-up hook.
- `docker/cron-runner.mjs` replaces Vercel Cron for the stack, with the schedules `vercel.json` and docs/deployment.md describe.
- Every stored byte goes through `lib/object-storage`. Never import `@vercel/blob` in a service and never assemble a storage URL by hand: S3 objects are private, the database keeps `/api/files/<key>`, and only `app/api/files/[...key]` and the routes that already authorize knowledge assets and exports may stream one.
- `lib/prisma-adapter.ts` gives the `pg` adapter to every host that is not `neon.tech`. A compose network is not `localhost`; `tests/unit/prisma-adapter.test.ts` pins it.
- Guide: `docs/docker.md`; decisions: ADR 0014, 0015 and 0016.