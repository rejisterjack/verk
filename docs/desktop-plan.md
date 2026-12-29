> **Historical SQLite edition.** For the PostgreSQL desktop release use [the current cloud setup and recovery guide](cloud.md). Its storage, sign-in, backup and recovery procedures supersede the ones below.

# Verk desktop rewrite: the final plan

**Development is in progress.** The current [implementation plan](status/IMPLEMENTATION_PLAN.md)
tracks open work, and [release readiness](status/RELEASE_READINESS.md) records the release decision.
The original rewrite checklist below describes the historical migration milestones.
Its checkboxes do not certify current feature parity, installers or performance.

## Historical rewrite checklist

- [x] **Phase 0**: Reference version committed & tagged (`v0.1.0-reference`), ADR 0028 accepted
- [x] **Phase 1 (Inventory)**: `docs/parity.md` generated from reference codebase (952 rows, none yet mapped to a test)
- [x] **Phase 3 (Core — all 11 items)**: Rust workspace (`domain`, `db`, `services`, `server`, `cli`, `desktop`), 139-table + 315-index + FTS5 + CHECK SQLite schema & self-contained schema test, `BEGIN IMMEDIATE` serialized write transactions, all 6 Rust trigger groups tested, auth/sessions/API keys/OAuth PKCE/RBAC/guest scope/service accounts, ordered isolated domain events + `run_without_effects`, single-statement background jobs + pause/release/catch-up, path-guarded local file storage, `Host`/`Origin`/rate-limit/AES-256-GCM security, OpenAPI 3.1.0 & `verk export-types`
- [x] **Phase 4 — Areas 1–4 partial**: Teams/members/invites/leave/delete/workspace-members, Issues sub-issues/drafts-publish/schedules/relations-delete/attachments-delete, Workflow update/reorder/default/triage-rules, My-Issues & Views-update & Search-reindex
- [x] **Phase 4 — Areas 5–8 partial**: Project update/phase-requirements-satisfy/release-notes, Document comments/archive/revisions/reviews/Yjs-collab-WS, Customer contacts/requests/progress-links, Dashboard widgets & Audit CSV export
- [x] **Phase 4 — Areas 9–12 partial**: Streamable HTTP MCP (with `?tools=core|linear|readonly` & `idempotencyKey`), Team & Linear GraphQL, CSV/Linear Import & Export, Outbound & Inbound (GitHub/GitLab/Slack/Ask) webhooks + delivery logs, SCIM 2.0 & SAML metadata (passkeys and SAML/GitHub/Google/OIDC sign-in not ported), Workspace controls
- [x] **Phase 4 — Vite + React 19 UI (`ui/`)**: Core & dedicated screens (Issues/Board/Bulk/Attachments, Triage, Inbox, Search, Cycles, Projects, Roadmap, Initiatives, Releases, Views, Docs/Knowledge, Customers, Analytics, Agents, Deleted, Account, Tabbed Settings Hub, Command Palette, Quick Capture)
- [x] **Phase 5 (Tauri 2 Native Desktop)**: Embedded server, tray & background mode, single-instance, window state, autostart, notifications, `verk://` deep links, `CmdOrCtrl+Shift+V` quick-capture, multi-window, menus, one-click MCP setup, pre-upgrade backup & rollback
- [x] **Phase 6 (Hardening)**: WAL crash-recovery durability test (`crash_recovery`), concurrent writer conflict & backup/restore round-trip (`hardening`), FTS5 latency budget (`perf_budget`), loopback auth & zero-secret diagnostics JSON/ZIP audit (`security_audit`)
- [x] **Phase 7 (Release & Finalization)**: Cross-platform signed Tauri 2 release workflow (`.github/workflows/release-desktop.yml`), CI workflow (`.github/workflows/desktop.yml`), user/operator guide (`docs/desktop-user-guide.md`), legacy Next.js/Prisma/Docker/Vercel retirement, and updated `README.md`, `CHANGELOG.md`, `AGENTS.md`, `package.json`

Phase 0 is finished: the reference version is committed and tagged. This plan covers phases 1 to 7. It fills in what the first draft left open: what each phase delivers, the order of the work, how each risk is judged, and what happens when one fails.

## Size of the job, counted in the code today

| What | Count |
|---|---|
| Pages | 99 |
| API handlers | 285 |
| Server actions | 108 |
| Service files | 134, about 51,000 lines |
| Database tables | 139 |
| MCP tools | 81 |
| Database triggers | 9, from 8 functions in 7 migrations |

## Rules for the whole build

- The TypeScript code is the specification. Read a service and its tests before writing its Rust version.
- Public contracts stay the same: REST paths, the GraphQL schemas, MCP tool names and schemas, webhook payloads and signatures, canonical URLs, revision conflicts, and permission and guest scoping.
- A parity test checks that the new app behaves like the old one. A parity test is never weakened to make it pass. Any difference is reported to the owner.
- One task at a time until phase 3 is done. Parallel work starts at phase 4, where one task is one group of rows in `docs/parity.md`.
- One owner for migrations, shared types and `domain/`.
- At the end of each phase, post a short report and wait for go-ahead unless told to continue without waiting.

## Phase 1: write down what the app does today

1. **The inventory, `docs/parity.md`.** One row for each page, API handler, server action, MCP tool, background job, domain event and webhook event. Each row has an id, a short description, who may use it, and the name of its test or a written reason for having none. A script generates the file from the code, and a unit test fails when the file is out of date.
2. **Black-box tests, in `tests/parity/`.** These use only what a user or an API client can see. They take a base address, so the same tests run against the old app and the new one. They sign in through the login page, so they do not depend on how sessions are stored. There are four kinds:
   - HTTP: every API handler, including its error codes and its revision conflict response.
   - GraphQL: every query and mutation in both schemas.
   - MCP: every tool, including its schema, role boundary and idempotency.
   - Browser journeys: every page and every server action.
3. **Recorded answers.** For every API handler, the old app's answer to a fixed request is saved under `tests/parity/recorded/`. The new server must give the same shapes.
4. **Screenshots** of every page in both themes, saved under `docs/screenshots/reference/`.

Done when the tests pass on the reference version and every inventory row has a test or a written reason.

## Phase 2: prove the risks

First a small working version, built in the real workspace layout so phase 3 keeps it: sign in, list, create and move an issue through Tauri, axum and SQLite, plus one MCP tool. Then each risk is tried and written up.

| Risk | It passes when | If it fails |
|---|---|---|
| Concurrent writes from the app and from agents | Two writers each make 100 changes to the same issues. No change is lost and every clash returns a conflict. | Fix it before going on. |
| Search on Windows | The search parser's existing tests pass on SQLite, and search stays fast on 100,000 issues. | Results are ranked in Rust and typo tolerance is reduced. |
| Passkeys inside the app window | A passkey can be created and used to sign in. | Passkeys work in the browser only. The app keeps passwords and one-time codes. |
| Live collaborative editing | Two windows edit the same document and both show the same text. | No live collaboration. Documents keep autosave and the conflict dialog. |
| SAML sign-in | A sign-in from a test identity provider is accepted, and a tampered response is rejected. | Owner decides: keep a small helper process for SAML, or drop SAML. |
| Windows installer | It installs, opens and uninstalls on a clean Windows machine. | Fix it before going on. |
| One page moved to Vite | Its screenshot matches the reference in both themes. | Fix it before moving more pages. |
| Large data | With 100,000 issues and 1 million activity rows, the issue list, the board and search open quickly. | Add indexes or simplify queries before building on them. |

The times measured for search and large data become the limits that phase 6 enforces.

Done when each trial has a written result. Any failure stops the work until the owner decides.

## Phase 3: core

1. **Workspace and crates**: `domain`, `db`, `services`, `server`, `desktop`, `cli`. CI runs the Rust checks on Windows and Linux.
2. **Schema**: one initial migration built from the old migration SQL, with every check constraint, partial index and cascade. A test compares its tables, columns and indexes with the old database.
3. **Transactions**: all writes go through one connection, one after another. A write transaction takes the write lock at the start. Revision checks stay.
4. **What the database did by itself becomes code.** Each trigger becomes a Rust function that runs on every write to its table, with a test for each case the trigger handled:
   - When an issue's status changes, a history row is opened and the previous one is closed.
   - When an issue joins or leaves a cycle, or its estimate, status or assignee changes, the cycle's history records it.
   - When an issue enters or leaves the triage queue, its triage clock resets.
   - Each notification gets a key that groups it with other notifications about the same issue.
   - When an issue, project or customer is archived or deleted, the shared progress links to it are revoked.
   - The search text is rebuilt whenever a document's title or body changes.
5. **Errors, logging, configuration and the data folder.**
6. **Sign-in and access**: sessions, API keys, OAuth, roles, guest scope and service accounts.
7. **Domain events and their handlers**, run in the same order as today.
8. **Background jobs**: one statement claims the next due job. Jobs pause while the app is closed and catch up when it starts, without repeating side effects.
9. **File storage** in a local folder. Keys that escape the folder are rejected.
10. **Security**: the host and origin of every request are checked, the API and MCP require sign-in even on this machine, the app window has the smallest rights and a strict content security policy, and desktop credentials live in process memory after Google sign-in.
11. **Type generation for the UI** and the OpenAPI document.

Done when the permission, concurrency, migration and job tests pass.

## Phase 4: features, one area at a time

Each area covers its tables' queries, services, endpoints, MCP tools, pages and tests. An area is finished when its inventory rows pass.

| Order | Area |
|---|---|
| 1 | Teams and members |
| 2 | Issues |
| 3 | Workflow and triage |
| 4 to 8, any order | Views and search; Planning; Knowledge; Customers and inbox; Reporting |
| 9 to 12, after the areas they depend on | Agents and public API; Import and export; Integrations and identity; Operations |

The UI moves with each area: Next.js routing, server components and server actions become client routes and typed API calls. Components and design tokens are reused.

## Phase 5: native desktop

Tray and running in the background, start at login, native notifications, `verk://` links, a global quick-capture shortcut, several windows, drag-and-drop and native file dialogs, one running instance, saved window state, menus, and one-click setup of agents and MCP for Cursor, Codex and others.

Done when each works on a clean Windows machine.

## Phase 6: harden

Recovery after a crash or power loss, backup and restore, upgrade from the previous release, performance on large data, a security review, an accessibility audit, and logs and a diagnostics bundle that hold no secrets. CI fails when a measured time exceeds its limit.

## Phase 7: release and retire

Signed installers, signed auto-update with a tested rollback, macOS and Linux builds, and user documentation. Then the Next.js, Prisma, Docker, Vercel and old TypeScript service files are deleted. The CLI and SDK stay in step with the API.

Done when a fresh install and an upgrade both work and every inventory row passes.

## How each task runs

One task covers one group of inventory rows. For each task read the TypeScript service and its tests, write the Rust, run the checks below, run the parity tests for those rows, and report any difference from the reference.

- Rust: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`.
- UI: type check, lint and unit tests.
- The parity tests against the new server.

## Decisions this plan makes

- The three behaviour differences found in phase 0 stay as the code is.
- Dates are stored as integer milliseconds and sent in the same text format as today.
- Search ranking and typo tolerance may differ. Everything else about search must match.
- Live collaboration and SAML are kept only if their trials pass. Otherwise the owner decides.

## Architecture and design rules (reference)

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

- Crate layout: `crates/{domain,db,services,server,desktop,cli}` and `ui/` (Vite + React).
- Dependencies point one way: `desktop/cli → server → services → db → domain`.
- Server binds to `127.0.0.1:23817` only; WebView and browser share the same HTTP API; Tauri commands are only for native features.
- SQLite runs with `foreign_keys=ON`, WAL, busy timeout, one writer connection, and `BEGIN IMMEDIATE` for write transactions. Never call out to the network inside a write transaction.
- IDs stay text in the current format. Timestamps are UTC integer milliseconds. Enums are text with `CHECK`.
- The database is never seeded (ADR 0016).
- The service worker and offline outbox are removed in the desktop rewrite; optimistic-concurrency revision checks (`If-Match`) stay.
- UI follows the `VERK DESIGN SYSTEM` header at the top of `styles/globals.css`.

## Mobile scope decision

Mobile is excluded from desktop delivery. The decision is recorded as
`accepted_gap` with `included` set to false in [audit scope](status/audit-scope.json).
Reopening it requires an approved transport for off-device access, touch
interaction design, share integration, push notification consent, camera
permissions and background sync behavior. No desktop release receives
completion credit for mobile.
