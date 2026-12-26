# Architecture

How Verk is put together, for people changing it. The agent-facing companion with
fragile invariants is [AGENTS.md](../AGENTS.md); the reasons behind the big
decisions are in [`docs/decisions/`](decisions/README.md).

## System shape

One Next.js App Router application, deployed on Vercel, with Postgres on Neon
— or packaged as a container
([ADR 0014](decisions/0014-optional-container-packaging.md)). There is no
separate backend and no Redis. The installed PWA is the client; Tauri and
Capacitor hosts are being added around the same application
([ADR 0026](decisions/0026-installed-clients-beside-the-pwa.md)). Optional integrations (Slack,
SCIM, SAML, GitHub/GitLab, Sentry, email intake, AI) stay off until their
environment variables are set.

Bytes that are not rows — issue attachments, document images, knowledge
exports — go through `lib/object-storage` to Vercel Blob or to any
S3-compatible store ([ADR 0015](decisions/0015-object-storage-is-a-driver.md)).
On S3 they are private: the database keeps `/api/files/<key>`, and the app
streams a file only after authorizing the request.

```mermaid
flowchart LR
    Browser[PWA / browser] --> Proxy[proxy.ts session gate]
    Proxy --> Pages[App Router pages\n+ server actions]
    Proxy --> REST[REST API routes]
    Proxy --> GraphQL[GraphQL route]
    Key[API key / service account] --> REST
    Key --> MCP[MCP server\n/api/mcp]
    Key --> GraphQL
    Pages --> Services
    REST --> Services
    GraphQL --> Services
    MCP --> Services
    subgraph Services [lib/services — the only writers]
    end
    Services --> Prisma[(Prisma → Neon Postgres)]
    Services --> Events[Domain events + handlers]
    Events --> Webhooks[Webhook deliveries]
    Events --> Jobs[Durable job queue]
    Events --> Slack[Slack / notifications]
    Jobs --> Cron[/api/cron/* drains]
    Services --> Search[Search index\npg_trgm + pgvector]
```

## Tenancy: workspace → team → membership

- A **workspace** (`/w/{slug}`) groups teams. It owns workspace membership and
  invites, cross-team initiatives, portfolio rollups, service accounts, approval
  policies, the integration credential vault, and the knowledge workspace
  (spaces, grants, share links).
- A **team** (`/t/{slug}`) is the authorization and data boundary for work
  items: issues, cycles, projects, labels, workflow statuses, webhooks,
  automations, API keys. Since the workspace-tenancy enforce step every team
  belongs to exactly one workspace (`Team.workspaceId`, delete-restricted).
- A **membership** carries a role — `OWNER`, `ADMIN`, `MEMBER`, or `GUEST` —
  and, for guests, `guestProjectIds`: a guest sees only issues in those
  projects, on every read path (lists, search, live updates, export, demand).
- **Machine principals**: a team API key (`verk_…`) has a role and acts as its
  creator, capped by that person's _current_ role. A workspace service account
  (`vksa_…`) is limited to named scopes, a team allowlist, an expiry, and — for
  knowledge — changes things through proposals rather than direct writes.
- **An app signing a person in through OAuth** (`lib/services/oauth.ts`)
  registers itself (RFC 7591) or is registered by a team admin, and the person
  approves a team and an access level. Its access token is an API key that
  expires (seven days) and carries a rotating refresh credential (thirty days);
  see ADR 0019.

One authorization model serves every surface: UI, REST, GraphQL, MCP, and the
offline outbox all go through the same services, and the services enforce role,
membership, and guest scope. Never infer that a second surface grants broader
access.

## Request lifecycle

- `proxy.ts` (Next 16's middleware) gates app pages — `/t`, `/w`, `/onboarding`,
  `/account`, `/login`, `/register` — through Auth.js's `authorized` callback:
  a session is required, and on a private host (`AUTH_ALLOWED_GITHUB` set) the
  GitHub identity must be allowlisted. Every page response echoes a well-formed
  incoming `x-request-id` or mints one, so a browser report matches server logs.
- The same proxy runs for every document and does three more things. It mints a
  per-request nonce and builds the Content-Security-Policy from it
  (`lib/security-headers.mjs`): Next.js reads the nonce back and puts it on
  every script it emits, so `script-src` carries no `'unsafe-inline'`. It answers
  404 for the REST routes of a switched-off surface. And after a write that may
  have queued work it drains the job queue briefly with `after()`.
- **Pages and server actions** (`app/`, `lib/actions/`) render React Server
  Components and call services directly.
- **REST** (`app/api/teams/{teamId}/…`, `app/api/workspaces/{workspaceId}/…`)
  authenticates a session or bearer key (`lib/api-auth.ts`), then calls the
  same services. Routes stay thin; the OpenAPI document lives in `lib/openapi`.
- **GraphQL** (`POST /api/teams/{id}/graphql`, schema in `lib/graphql/schema.ts`)
  resolves through the same services and authorization.
- **MCP** (`POST /api/mcp`, `POST /api/mcp/readonly`, `POST /api/mcp/teams/{teamId}`)
  exposes 78 tools
  registered by domain in `lib/mcp/tools/` and composed into `?tools=` toolsets
  by `lib/mcp/server.ts`. Writes take `idempotencyKey`; `begin_run` / `end_run`
  / `undo_run` journal a batch and reverse it; request budgets are 240/min per
  key and 600/min per IP (`lib/rate-limit.ts`).
- **Rate limiting** (`lib/rate-limit.ts`) uses a Postgres `RateLimitBucket` so
  the counter is shared by every serverless instance, falling back to a
  per-instance counter when the database is briefly unreachable (fail-open).

## The services layer rule

`lib/services/*` holds the authoritative domain operations and
authorization-aware queries. Route handlers, server actions, GraphQL resolvers,
MCP tools, automations, and the offline sync engine all reuse them. If a rule
exists in only one surface, it is a bug. Valid input shapes live in
`lib/validators/`; reusable pure logic (filters, search parsing, three-way
merge, workflow mapping) lives beside them in `lib/`.

## Domain events and handlers

Services **record** a `DomainEvent` — inside the mutation's transaction when
there is one — and dispatch it. They never call webhook dispatch, subscriber
notifications, Slack, or automations directly; consumers live in
`lib/services/event-handlers.ts` and the per-domain handler modules
(`issue-event-handlers.ts`, `knowledge-event-handlers.ts`,
`search-event-handlers.ts`), in the order the services used to call them.

- Handlers are isolated: one failing handler logs `event.handler.failed` with
  its `eventId` and the rest still run. Every dispatch carries a shared
  per-dispatch `cache` (e.g. the team row).
- Paths that were never transactional emit with `bestEffort: true`: a failed
  event write is logged and handlers still run on an `unrecorded-*` event, so
  side effects are never lost.
- **Automations run last and stay synchronous**: `createIssue`/`updateIssue`
  return the row as automations left it.
- Events are kept 90 days (`DOMAIN_EVENT_RETENTION_DAYS`) and carry
  `workspaceId` so workspace-scoped consumers never need the join.
- The admin diagnostics surface (`/t/{team}/settings/system`,
  `GET /api/teams/{id}/diagnostics`) shows recent events with per-handler
  outcomes.

## Durable jobs and cron

`BackgroundJob` rows run through a registry (`registerJobHandler` in
`lib/services/job-handlers.ts`): daily maintenance, webhook retries, search
reindexing/embedding, analytics snapshots, and the knowledge maintenance sweep
(review reminders, stale detection, revision compaction, async space exports).
Producers enqueue with optional `dedupeKey`s; the runner takes a lease (5
minutes, 8-second run budget) so a crashed worker's job comes back.

Cron routes (bearer `CRON_SECRET`, 404 without it):

- `/api/cron/cycles` — daily; cycle rollover, snapshots, and it also drains due
  background jobs.

- `/api/cron/jobs` — drains due jobs and webhook retries. **Not scheduled by
  `vercel.json`** (the Hobby plan's two-cron budget is used); schedule it on
  Pro or from an external scheduler for a timed drain as well.
- After a write — the fast path. `proxy.ts` ends every mutating request under
  `/api/teams`, `/api/workspaces` and `/api/mcp` with a few seconds of
  `runDueJobs()` (`after()`), so a queued reindex or webhook retry usually runs
  within seconds of the write that queued it; the daily cron is the backstop.
  Webhook dispatch also retries that team's overdue deliveries opportunistically.

## Search

`lib/search.ts` is the pure query parser and ranker (words, `"phrases"`,
`-exclusions`, `ENG-123` jumps, operators like `assignee:me status:todo`) shared
by the API, the palette, and tests. The index (`SearchDocument`,
`lib/services/search-index.ts`) combines lexical `pg_trgm` with pgvector
embeddings and falls back to lexical when embeddings are off; the permission
ACL is applied **in SQL before ranking**, so unauthorized rows never displace
accessible results. Index maintenance runs as background jobs; the search-event
handlers keep the index fresh on writes.

## Offline and sync

The client is a Serwist service worker plus a Dexie IndexedDB database
(`lib/offline/db.ts`): cached issues/documents for reads, and an outbox whose
ops (`create`, `update`, `reorder`, `delete`, `comment`, `setLabels`, `draft`,
`reaction`, `relation`, `subscription`, `subIssue`, `documentSave`) are flushed
by `lib/offline/sync-engine.ts`.

- Ops carry `baseRevision`, sent as `If-Match` for optimistic concurrency.
- Move/edit ops are **last-write-wins**: a new drag or quick-edit supersedes the
  issue's queued update/reorder ops. Comments, labels, and drafts are additive
  and never superseded.
- On 409 for a move op the engine **rebases once** onto the server revision and
  retries; only a second conflict parks the issue for the manual
  keep-mine/keep-server dialog, and parked ops never re-enter the queue.
- Retries use `nextAttemptAt` scheduling — never an inline sleep in the queue
  loop.
- The cache self-heals stale cached rows on hydrate (`lib/offline/reconcile.ts`).
- Document saves queue with `workspaceId` and flush to the workspace PATCH with
  `baseMarkdown`, preserving the three-way merge end to end.

## Authentication

Auth.js v5 with JWT sessions. Password (bcrypt), GitHub, Google, and OIDC
providers come from Auth.js; **SAML** is implemented in-app (`lib/saml.ts`,
node-saml): the ACS route validates signature, audience, window, `InResponseTo`
and replay (assertion ids in `SamlSeen`), then mints a 60-second signed ticket
that a `saml` credentials provider redeems — keeping the IdP's cross-site POST
away from session cookies. **TOTP two-factor** (RFC 6238, secrets AES-GCM
encrypted under `AUTH_SECRET`, hashed recovery codes) and **passkeys**
(WebAuthn via `@simplewebauthn`, RP id = host of `AUTH_URL`) sit on top. A
private host (`AUTH_ALLOWED_GITHUB`) closes password/SAML/OIDC sign-in; SCIM
deactivation blocks every sign-in path for that user. Tracked sessions power
the account page's device list and "sign out everywhere".

## Knowledge, phases, and the agent control plane

Staged surfaces behind kill-switch flags (`lib/feature-flags.ts`; on unless
`VERK_<FLAG>=0`, per [ADR 0011](decisions/0011-staged-surfaces-ga-opt-out-flags.md) —
see [knowledge-phases-agents.md](knowledge-phases-agents.md) for the flag table and
permission matrices). A switched-off surface is hidden whole: pages, REST routes, MCP
tools and GraphQL fields:

- **Knowledge workspace** — spaces with capabilities
  (`VIEW < COMMENT < EDIT < MANAGE`), grants (users, teams, guests, service
  accounts, with expiry), page trees, reviews pinned to revisions, share links
  (bcrypt-hashed passcodes), and the document ACL applied on every surface,
  including the legacy `/api/teams/{id}/documents` routes.
- **Phases** — per-project phases with requirements (seven types), gates,
  baselines, approvals, and templates; transitions evaluate gates up front and
  admins can override blockers with a mandatory reason.
- **Agent context plane** — `request_context` builds immutable
  `ContextSnapshot` packs (permission-filtered, token-budgeted; an over-budget
  pack fails with `CONTEXT_BUDGET_EXCEEDED` rather than trimming), `context_delta`
  classifies drift, and service accounts change things through
  `ChangeProposal`s governed by approval policies.

Realtime: server-sent events at `/api/teams/{id}/events` (15-second pings,
`Last-Event-ID` resume, 4-minute lifetime, guest-scoped). Optional
Hocuspocus/Yjs collaboration runs as a separate process
(`bun scripts/collaboration-server.mts`); Yjs state is transient — the
canonical revision always comes from the editor's Markdown through the autosave
path, so the collab server persists nothing.

## Observability

Structured JSON logs via `lib/logger.ts`, with `requestId`, `workerId`,
`jobId`, and `eventId` from the AsyncLocalStorage in
`lib/request-context.ts`; `LOG_LEVEL=debug` traces every event handler. Sentry
instrumentation covers server and browser. Health is `GET /api/health`
(liveness plus a database round trip); admin diagnostics show queue, handler,
webhook, database, and configuration health — never a credential value. Quote
the `x-request-id` header in bug reports.

## Deployment

`scripts/vercel-build.mjs` runs `prisma migrate deploy` then
`next build --webpack`; Vercel builds only the `main` ref. Migrations are
additive-only from the platform kernel on
([migrations.md](migrations.md)). The operations guide — upgrade, rollback,
cron topology, observability — is [deployment.md](deployment.md).



