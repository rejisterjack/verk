# Verk Desktop: full Rust rewrite plan

Status: **draft for review. No implementation has started.**

## 1. Goal

A local-first desktop app with a Rust backend, SQLite and the existing React
UI inside Tauri 2. The finished product needs no Node server, Next.js, Prisma,
Postgres, Docker, Vercel or cloud storage.

### Assumptions (change these before phase 0 if wrong)

| Assumption | Effect if changed |
|---|---|
| Every existing feature is kept, including SAML, SCIM, multi-user roles and public pages | Dropping them shrinks phases 4 and 6 |
| The app is distributed to other people | Personal use removes signing and the updater |
| React stays; no Rust UI toolkit | A Rust UI is a second rewrite |
| Windows first, then macOS and Linux | |
| New database; no Postgres data is carried over | An importer becomes a phase 3 task |
| One computer; no sync between devices | Sync needs its own design |

## 2. Size of the job (measured)

| Item | Count |
|---|---|
| Pages | 99 |
| API route files / handlers | 185 / 285 |
| Server action files / actions | 31 / 108 |
| Service files / lines | 134 / about 51,000 |
| Components | 167 |
| Test files | 195 |

Two things are easy to miss:

- **Pages read services directly** on the server. In the new app every page
  needs a query endpoint that does not exist today.
- **Server actions are not HTTP APIs.** Each needs a new endpoint, and only
  browser tests can check their current behaviour.

## 3. Architecture

```
┌────────────── Tauri 2 (desktop) ──────────────┐
│ WebView: React app       tray, notifications, │
│        │                 deep links, updater  │
│        ▼ http://localhost:23817               │
│ axum: REST · GraphQL · MCP · webhooks · files │◄── AI agents, CLI, browser
│        ▼                                      │
│ services (all business rules)                 │
│        ▼                                      │
│ db: SQLite (one writer, many readers) + files │
└───────────────────────────────────────────────┘
```

- The server runs inside the Tauri process. A headless binary runs it without a
  window.
- The WebView and a normal browser use the same HTTP API, so there is one
  contract to test. Tauri commands are only for native features.
- The server binds to `127.0.0.1` only.

```
crates/
  domain/    types, validation, permissions, pure rules (no I/O)
  db/        migrations, queries, transactions
  services/  use cases, events, jobs, integrations
  server/    HTTP, REST, GraphQL, MCP, auth, files
  desktop/   Tauri host
  cli/       headless server, doctor, backup, restore
ui/          Vite + React
```

Dependencies point one way: `desktop/cli → server → services → db → domain`.

### Libraries (confirm each in phase 2; pin versions then)

| Need | Choice |
|---|---|
| HTTP, async | axum, tower, Tokio |
| Database | sqlx (SQLite, checked queries, migrations) |
| Search | FTS5; sqlite-vec for vectors |
| MCP | rmcp |
| GraphQL, OpenAPI | async-graphql, utoipa |
| TypeScript types | generated from Rust (ts-rs or specta) |
| Passwords, passkeys, TOTP | bcrypt or argon2, webauthn-rs, totp-rs |
| Secrets | keyring (OS credential store) |
| Collaboration | yrs, speaking the protocol the editor expects |
| Logs, errors | tracing, thiserror |

## 4. Design rules

### Database
- `foreign_keys=ON`, WAL, a busy timeout. Decide `synchronous` with a
  power-loss test.
- One writer connection. Write transactions use `BEGIN IMMEDIATE`. Never call
  out to the network inside one.
- IDs stay text, in the current format. Timestamps are UTC integer
  milliseconds. Enums are text with `CHECK`. Lists are JSON, or child tables
  where they are filtered or joined.
- Migrations only add, after the first release. Back up before migrating.
- Carry over every check constraint, partial index and cascade from the old
  migration SQL, not only from `schema.prisma`.

### Behaviour that moves from Postgres into Rust
| Today | Becomes |
|---|---|
| Triggers for search, workflow history, cycle scope, triage clock, inbox threads, progress links | Explicit calls in services, inside the same transaction; every writer covered by a test |
| `FOR UPDATE`, advisory locks | Serialised writer plus revision checks |
| `SKIP LOCKED` job queue | One `UPDATE ... RETURNING` claim |
| Session settings used by cycle triggers | Arguments to the service call |

The old trigger SQL in `prisma/migrations/` is the specification.

### Behaviour that must not change
- Public contracts: REST paths, GraphQL schema, MCP tool names and schemas,
  webhook payloads and signatures, canonical URLs.
- Revision conflicts (`If-Match`), MCP idempotency, permission and guest scoping.
- The database is never seeded. The port is `23817`.

### Behaviour that deliberately changes
- The service worker and offline outbox are removed; the data is local.
  Keep revision checks, since people and agents still edit the same issue.
- Scheduled jobs run inside the app. They pause while it is closed and catch up
  on start without repeating side effects.
- Search ranking and typo tolerance will differ.
- Webhooks, Slack, SAML and SCIM need a tunnel. Email needs a configured
  provider. All are optional and off by default.

### Security
- Check `Host` and `Origin` on every request, to block other websites reaching
  the local server.
- Require authentication for API and MCP even on loopback.
- Give the WebView the smallest Tauri capability set; set a strict CSP.
- Keys go in the OS credential store, never in the database or logs.
- Reject file keys that escape the files folder. Guard outgoing webhooks and
  imports against private-network requests.
- Encryption of the database at rest is not planned; rely on disk encryption.

## 5. Phases

Each phase ends with a review by the owner.

### Phase 0: prepare
- Commit the existing uncommitted work; tag it as the reference version.
- Remove the PGlite trial: `lib/local-db/`, `scripts/local-db.mts`,
  `tests/unit/local-db.test.ts`, the `db:local` script and
  `@electric-sql/pglite-pgvector`.
- Freeze features on the old app.
- Write a decision record replacing ADR 0001, 0008, 0014, 0015 and 0026 where
  they conflict, and point `AGENTS.md` at this plan.

**Done when:** the reference version is tagged and reproducible.

### Phase 1: specify the current app
- Generate an inventory in `docs/parity.md`: every page, action, handler, MCP
  tool, job, event and webhook, each with an owner and status.
- Write black-box tests that take a base URL, so they run against both apps:
  HTTP, GraphQL, MCP and browser journeys.
- Capture screenshots of each page in both themes.

**Done when:** the tests pass on the reference version and every inventory row
has a test or a written reason.

### Phase 2: prove the risks
One thin slice: sign in, list, create and move an issue, through Tauri, axum and
SQLite, plus one MCP tool. Then trial:

1. Concurrent writes from UI and agents
2. FTS5 and vector search on Windows
3. Passkeys inside the WebView
4. Collaborative editing with `yrs`
5. SAML in Rust on Windows (native XML libraries are a known difficulty)
6. A Windows installer on a clean machine
7. Moving one server-rendered page to Vite

**Done when:** each has a written result. Stop and rethink on any failure.

### Phase 3: core
Workspace and crates, full schema, transaction helper, errors, logging,
configuration, data folder, sessions, API keys, OAuth, permissions, domain
events, jobs, file storage, type generation, CI.

**Done when:** permission, concurrency, migration and job tests pass.

### Phase 4: features, one area at a time
Each area includes its tables' queries, services, endpoints, MCP tools, UI
pages and tests. An area is done when its `docs/parity.md` rows pass.

| # | Area | Services in `lib/services/` |
|---|---|---|
| 1 | Teams and members | `teams`, `team-keys`, `members`, `workspaces`, `workspace-access`, `effective-access`, `guest-scope`, `preferences` |
| 2 | Issues | `issues`, `issue-*`, `sub-issues`, `relations`, `comments`, `attachments`, `pending-uploads`, `labels`, `drafts`, `presence`, `reactions` |
| 3 | Workflow and triage | `workflow`, `status-rules`, `triage-*`, `automations` |
| 4 | Views and search | `views`, `favorites`, `my-issues`, `search*`, `link-classification` |
| 5 | Planning | `cycle*`, `project*`, `planning*`, `phases`, `phase-templates`, `initiative-updates`, `portfolio*`, `roadmap`, `timeline`, `releases` |
| 6 | Knowledge | `knowledge-*`, `page-templates` |
| 7 | Customers and inbox | `customer-requests`, `asks`, `notifications` |
| 8 | Reporting | `analytics`, `insights`, `insight-reports`, `dashboards`, `flow-report`, `export`, `audit`, `metrics` |
| 9 | Agents and public API | `agent-*`, `api-keys`, `workspace-api-keys`, `service-accounts`, `approval-policies`, `change-proposals`, `oauth`, `surface`, MCP, REST, GraphQL |
| 10 | Import and export | `import*`, `linear-*` |
| 11 | Integrations and identity | `slack-*`, `webhooks`, `webhook-body`, `git-status`, `integration-credentials`, `saml-login`, `scim-groups`, `two-factor`, `passkeys`, `sessions`, `password-reset`, `email-verification` |
| 12 | Operations | `maintenance`, `retention`, `privacy`, `storage-lifecycle`, `diagnostics`, `backup-integrity`, `canonical-urls`, `workspace-controls` |

The table is a starting map; phase 1 assigns every file. `deployment-revision`
is hosting-specific and is expected to be dropped.

Order: 1 → 2 → 3 first. Areas 4–8 can then run in parallel. Areas 9–12 follow
the areas they depend on, though MCP tools are added with each area.

UI move, done per area: Next routing, server components and server actions
become client routes and typed API calls. Components and design tokens are
reused. Follow the design rules at the top of `styles/globals.css`.

### Phase 5: native desktop
Tray and run-in-background, start at login, native notifications, `verk://`
deep links, global quick-capture shortcut, multiple windows, drag-and-drop and
native file dialogs, single instance, window state, menus, one-click agent/MCP
setup for Cursor, Codex and others.

**Done when:** each works on a clean Windows machine.

### Phase 6: harden
Crash and power-loss recovery, backup and restore, upgrade from the previous
release, large-data performance, security review, accessibility audit, logs and
a diagnostics bundle without secrets.

Set performance budgets from phase 2 measurements (startup, memory, common
screens, search) and fail CI when they are exceeded.

### Phase 7: release and retire
Signed installers, signed auto-update with a tested rollback path, macOS and
Linux builds, user documentation. Then delete Next.js, Prisma, Docker, Vercel
files and the old TypeScript services. Keep the CLI and SDK in step with the API.

**Done when:** a fresh install and an upgrade both work, and the parity list is
complete.

## 6. Working with AI agents

- Phases 0–3 run one at a time. Parallel work starts at phase 4.
- One task = one parity row group = one branch or worktree.
- One owner for migrations, shared types and `domain/`.
- The old TypeScript code is the specification. Read the service and its tests
  before writing the Rust version.
- Never weaken a parity test to make it pass. Report the difference.
- A second agent or a person reviews each branch.

Task prompt template:

> Read `docs/desktop-plan.md`. Implement parity rows `<ids>` only. Reference:
> `<files>`. Do not edit migrations or `domain/` without asking. Run all gates
> and report anything that differs from the reference.

Gates:

```sh
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
# in ui/: type check, lint, unit tests
# parity suite against the new server
```

## 7. Main risks

| Risk | Response |
|---|---|
| The rewrite stalls half done | Each area ships working; the old app stays usable until phase 7 |
| Behaviour silently differs | Phase 1 tests before any Rust; parity list |
| Permission leaks | Port permission tests first; test every endpoint with a guest and an outsider |
| Missed trigger behaviour | One writer path per table, tested |
| SAML or collaboration is hard in Rust | Proven in phase 2; dropping either is an owner decision |
| Agents drift apart | Shared contracts, single owners, small branches |
| Upgrades damage user data | Backup before migrate; upgrade tests in CI |