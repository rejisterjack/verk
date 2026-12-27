# Verk project status report

**27 December 2026 · Windows · `16773e3c5c45c09d5502da2d5bd852403e9d8bda` · 0.2.0**

**Release recommendation — NO-GO.** 118 of 185 desktop checks are complete (63.8%). The broader comparison tracks 44 additional historical requirements. All 229 rows together yield 51.5%. Neither result measures effort or predicts a ship date. The clean checkout failed the published release gate before this report changed any tracked file.

[Overview](#1-project-overview) · [Map](#2-folder-structure-map) · [Phases](#3-product-phases-summary) · [Checks](#4-verification-results) · [Features](#5-master-feature-status-table) · [Summary](#6-completion-summary) · [Critical path](#7-critical-path-to-final-phase) · [Assumptions](#8-assumptions-contradictions-and-unknowns) · [Importable JSON](project-status.json)

## 1. Project Overview

| App or package | Language and runtime | Framework | Project type | Entry point | Key dependencies |
| --- | --- | --- | --- | --- | --- |
| Workspace | Rust 2024, Bun 1.4.5 | Cargo resolver 2 | Six crates and package scripts | `Cargo.toml:1-15`, `package.json:1-23` | Local path dependencies and locked tools |
| verk-domain | Rust | Serde | Library for types, authorization, errors, search grammar and signing | `crates/domain/src/lib.rs:1` | thiserror, UUID, HMAC |
| verk-db | Rust | SQLx | Embedded SQLite library | `crates/db/src/lib.rs:1`, `crates/db/src/pool.rs:119-176` | Tokio, SHA-2 |
| verk-services | Rust | Tokio | Application services, scheduled and asynchronous workers | `crates/services/src/lib.rs:3-80` | SQLx, reqwest, yrs, keyring |
| verk-server | Rust | Axum, Tower | Loopback REST, GraphQL, Streamable HTTP MCP, WebSocket, files and SPA hosting | `crates/server/src/lib.rs:31-103` | async-graphql, tower-http, Tokio |
| verk-cli | Rust | Clap | Headless server, diagnostics, migration, backup, restore, type and agent setup CLI | `crates/cli/src/main.rs:22-70,81-225` | syn, directories, Tokio |
| verk-desktop | Rust, system WebView | Tauri 2 | Native host, windows, menus, startup, update and recovery | `crates/desktop/src/main.rs:3`, `crates/desktop/src/lib.rs:1082-1133,1167-1212,1318-1332` | Tauri plugins, reqwest |
| verk-desktop-ui | TypeScript and CSS, browser or WebView | React 19, Vite 6, Tailwind 4 | Client-rendered SPA | `ui/src/main.tsx:23`, `ui/src/App.tsx:103-180` | React Router, Query, Tauri JS |
| @verk/sdk | TypeScript, Fetch API | Bun tests | Private HTTP SDK | `sdk/verk.ts:19-52`, `sdk/package.json:1-13` | No runtime package imports required |
| Verk for VS Code 0.1.0 | JavaScript, extension host | VS Code ≥1.90 | Editor extension | `extensions/vscode/package.json:1-14`, `extensions/vscode/extension.js:106-117` | Host API, SecretStorage, Fetch |
| Site | HTML, JavaScript, CSS | Static GitHub Pages | Product and installer downloads | `site/index.html:382`, `site/app.js:3-4,79-94,128-164` | Browser storage, GitHub Releases |
| Engineering scripts | TypeScript, Bun | Bun scripts | Contract, release, reference and packaging utilities | `package.json:7-23`, `scripts/check-contract-drift.mts:1-20` | Git, Cargo and Bun. Reference replay also requires Docker and tar |

The same loopback server serves browsers, the WebView and agents. REST routes, MCP and GraphQL enter the service layer. The CLI and desktop share it directly. Database writes serialize through an immediate transaction, with readers separate. The service starts overdue jobs and the server runs periodic and import workers. See `crates/server/src/lib.rs:31-103`, `crates/services/src/lib.rs:46-80`, `crates/db/src/pool.rs:119-176,219-258` and `docs/decisions/0028-rust-desktop-rewrite.md:26-50`. No active SSR, gRPC or mobile application entry point appears in the manifests or tracked source tree.

### Direct dependency inventory

The following list covers declared third-party dependencies, including build and test dependencies. Manifest paths identify the consuming packages. Rust versions come from the workspace or crate requirements. Transitive resolution is in `Cargo.lock`, `ui/bun.lock` and `sdk/bun.lock`. The root package has scripts and a Bun pin, with the Tauri CLI invoked through bunx. Internal dependencies follow the direction in Section 2.

| Dependency | Requirement | Manifest lines by package | Purpose |
| --- | --- | --- | --- |
| `@axe-core/playwright` | ^4.14.1 | ui:28 (dev) | Automated accessibility and Lighthouse checks |
| `@eslint/js` | ^10 | ui:29 (dev) | JavaScript and TypeScript linting |
| `@fontsource-variable/inter` | ^6.0.0 | ui:18 | Local interface and monospace fonts |
| `@fontsource-variable/jetbrains-mono` | ^6.0.0 | ui:19 | Local interface and monospace fonts |
| `@lhci/cli` | ^0.18.0 | ui:30 (dev) | Automated accessibility and Lighthouse checks |
| `@playwright/test` | ^1.66.1 | ui:31 (dev) | Browser acceptance tests |
| `@tailwindcss/vite` | ^4.1.0 | ui:32 (dev) | Utility styles and Vite integration |
| `@tanstack/react-query` | ^5.90.0 | ui:20 | Server-state queries, caching and invalidation |
| `@tauri-apps/api` | ^2.9.0 | ui:21 | Native IPC and events |
| `@tauri-apps/plugin-updater` | ^2.9.0 | ui:22 | Frontend updater calls |
| `@testing-library/jest-dom` | ^8.0.0 | ui:33 (dev) | DOM assertions, component rendering and input simulation |
| `@testing-library/react` | ^16.3.3 | ui:34 (dev) | DOM assertions, component rendering and input simulation |
| `@testing-library/user-event` | ^14.6.15 | ui:35 (dev) | DOM assertions, component rendering and input simulation |
| `@types/react` | ^19.1.0 | ui:36 (dev) | React and browser renderer type declarations |
| `@types/react-dom` | ^19.1.0 | ui:37 (dev) | React and browser renderer type declarations |
| `@vitejs/plugin-react` | ^4.5.0 | ui:38 (dev) | JSX transforms, development and production bundling |
| `aes-gcm` | 0.10 | services:8 | Credential encryption and storage backend selection |
| `anyhow` | 1.0 | cli:12, desktop:22, server:8 | Error context and typed failures |
| `argon2` | 0.5 | services:9 | Password hashing and legacy password checks |
| `async-graphql` | 7.0 | server:9 | Schema and Axum transport, query fixture parsing in tests |
| `async-graphql-axum` | 7.0 | server:10 | Schema and Axum transport, query fixture parsing in tests |
| `async-graphql-parser` | 7.0 | services:39 (dev) | Schema and Axum transport, query fixture parsing in tests |
| `axum` | 0.8 | server:11 | HTTP routing, request types, middleware, static files and tracing |
| `base64` | 0.22 | server:30 (dev), services:10 | Binary and text encoding |
| `bcrypt` | 0.17 | services:11 | Password hashing and legacy password checks |
| `chrono` | 0.4 | db:8, domain:8, server:12, services:12 | UTC and local calendar calculations including DST |
| `chrono-tz` | 0.10 | services:36 | UTC and local calendar calculations including DST |
| `clap` | 4.5 | cli:13 | Command parsing and environment options |
| `csv` | 1.3 | services:13 | Issue import and export |
| `directories` | 6.0 | cli:14, desktop:23, services:14 | Platform data and configuration paths |
| `eslint` | ^10 | ui:39 (dev) | JavaScript and TypeScript linting |
| `futures` | 0.3 | server:13 | Asynchronous execution, sockets, streams and timers |
| `graphql` | ^16 | sdk:11 (dev) | SDK query document validation |
| `hex` | 0.4 | domain:9, services:15 | Binary and text encoding |
| `hmac` | 0.12 | domain:10, services:16 | Message authentication, one-time codes, digests and checksums |
| `http` | 1.2 | server:14 | HTTP routing, request types, middleware, static files and tracing |
| `jsdom` | ^31.3.0 | ui:40 (dev) | Simulated browser and unit test runner |
| `keyring` | 3.6 | services:17 | Credential encryption and storage backend selection |
| `rand` | 0.9 | domain:11, services:18 | Random material and generated IDs |
| `react` | ^19.1.0 | ui:23 | Component model, DOM renderer and client routes |
| `react-dom` | ^19.1.0 | ui:24 | Component model, DOM renderer and client routes |
| `react-router-dom` | ^7.6.0 | ui:25 | Component model, DOM renderer and client routes |
| `regex` | 1.11 | services:19 | Pattern and identifier matching |
| `reqwest` | 0.12 | desktop:24, services:20 | Outbound HTTP, URL parsing and validation |
| `serde` | 1.0 | db:9, desktop:25, domain:12, server:15, services:21 | Wire formats and JSON values |
| `serde_json` | 1.0 | cli:15, db:10, desktop:26, domain:13, server:16, services:22 | Wire formats and JSON values |
| `sha1` | 0.10 | services:23 | Message authentication, one-time codes, digests and checksums |
| `sha2` | 0.10 | db:11, domain:14, server:31 (dev), services:24 | Message authentication, one-time codes, digests and checksums |
| `sqlx` | 0.8 | db:12, server:29 (dev), services:25 | SQLite queries, pools and migrations |
| `syn` | 2.0 | cli:16 | Rust syntax parsing for TypeScript export |
| `tailwindcss` | ^4.1.0 | ui:41 (dev) | Utility styles and Vite integration |
| `tauri` | 2 | desktop:27 | WebView runtime, tray, packaging and build hooks |
| `tauri-build` | 2 | desktop:19 (build) | WebView runtime, tray, packaging and build hooks |
| `tauri-plugin-autostart` | 2 | desktop:28 | Launch at login |
| `tauri-plugin-deep-link` | 2 | desktop:29 | Native URL handling |
| `tauri-plugin-dialog` | 2 | desktop:30 | Native open and save dialog support |
| `tauri-plugin-global-shortcut` | 2 | desktop:31 | Global capture shortcut |
| `tauri-plugin-notification` | 2 | desktop:32 | System notification adapter |
| `tauri-plugin-single-instance` | 2 | desktop:33 | Forward secondary launches |
| `tauri-plugin-updater` | =2.14.1 | desktop:34 | Signed updater API |
| `tauri-plugin-window-state` | 2 | desktop:35 | Window geometry persistence |
| `thiserror` | 2.0 | db:13, domain:15, services:26 | Error context and typed failures |
| `tokio` | 1.44 | cli:17, db:14, desktop:36, server:17, services:27 | Asynchronous execution, sockets, streams and timers |
| `tower` | 0.5 | server:18 | HTTP routing, request types, middleware, static files and tracing |
| `tower-http` | 0.6 | server:19 | HTTP routing, request types, middleware, static files and tracing |
| `tracing` | 0.1 | cli:18, db:15, desktop:37, server:20, services:28 | Structured instrumentation, filters and logging |
| `tracing-subscriber` | 0.3 | cli:19, desktop:38 | Structured instrumentation, filters and logging |
| `typescript` | ^5.8.0 | ui:42 (dev) | Static type checking |
| `typescript` | ^5.9.3 | sdk:12 (dev) | Static type checking |
| `typescript-eslint` | ^8 | ui:43 (dev) | JavaScript and TypeScript linting |
| `url` | 2.5 | domain:16, services:29 | Outbound HTTP, URL parsing and validation |
| `uuid` | 1.16 | domain:17, server:21, services:30 | Random material and generated IDs |
| `vite` | ^6.3.0 | ui:44 (dev) | JSX transforms, development and production bundling |
| `vitest` | ^5.1.2 | ui:45 (dev) | Simulated browser and unit test runner |
| `yrs` | 0.21 | server:22, services:31 | Yjs-compatible document state |
| `zip` | 2.2 | server:32 (dev), services:32 | Archives, diagnostics and portable skill bundles |

Rust package names refer to `crates/<package>/Cargo.toml`. UI and SDK references use `<package>/package.json`. Shared versions are in `Cargo.toml:18-57`. The extension depends on its host contract only.

## 2. Folder Structure Map

The map combines `Get-ChildItem -Force`, `git ls-files` and module exports. Directory counts refer to tracked paths. Generated and local directories are identified separately.

| Directory | Responsibility |
| --- | --- |
| `.agents/skills/verk/` | Agent instructions, development, domain and MCP references bundled by `crates/services/src/skill_bundle.rs:16-35`. |
| `.audit/` | Local screenshots, historical gap checklist, notes and logs. No tracked paths in this checkout. |
| `.data/db/` | 1,908 tracked legacy database paths including `.data/db/PG_VERSION`. Inspected names only. The active SQLite location comes from `crates/services/src/config.rs:121-144`. |
| `.git/` | Repository metadata, legacy tag, history and index. |
| `.github/ISSUE_TEMPLATE/`, `.github/workflows/` | Issue and PR templates, desktop CI, installer publication and static site deployment. |
| `.kilo/plans/` | Supplementary phases 4–7 implementation and release criteria. |
| `.postqode/`, `.vscode/` | Local review and commit artifacts, editor settings. |
| `crates/` | Six workspace members. Direct arrows point downward. Hosts also import lower-layer crates directly as declared in their manifests. |
| `crates/domain/src/` | IDs, model DTOs, enums, errors, permissions, search and webhooks. `tests/` checks scopes. |
| `crates/db/{src,migrations,tests}/` | Pool, migrations, WAL, backups, constraints, triggers, crash and schema tests. Migration 0002 adds API key scopes. |
| `crates/services/src/` | Auth and federation, teams, issue/workflow/schedules, views, planning, portfolio, phase templates, knowledge, customers, reporting, agents and governance. Cross-cutting modules own events, jobs, secrets, storage, import/export, integrations and operations. See `lib.rs:3-36`. |
| `crates/services/src/import_export/`, `crates/services/tests/` | Linear query, pagination, team ZIPs, service contracts, offline recovery and licensed schema fixture. |
| `crates/server/src/` | Axum route catalog, REST handlers split across rest, extra, inbound, wave2, phase4 and completion modules, middleware, extractors, rate limiter, GraphQL, MCP, OpenAPI and collaboration sockets. |
| `crates/server/tests/` | Authorization, behavior, latency, cross-surface tests and snapshots for the current GraphQL and MCP contracts. |
| `crates/cli/{src,tests}/` | Clap commands and generated contract checks. |
| `crates/desktop/{src,tests}/` | Tauri boot, native commands and package contract tests. `capabilities/`, `icons/` and `linux/` carry permissions, artwork and metadata. |
| `docs/` | Architecture, product plans, API, data, tests, historical parity and operator guidance. |
| `docs/decisions/`, `docs/process/plans/`, `docs/process/` | ADRs 0001–0028, founding vision, previous milestones, audits, launch and QA history. |
| `docs/integrations/`, `docs/reference/`, `docs/runbooks/` | Provider setup, error/rate contracts, signing, recovery, cutover, rotation and incident response. |
| `docs/status/` | Audit scope, implementation plan, coverage, parity mapping, ledger and current report pair. `evidence/` stores claims and catalog, `reference/` holds one recorded journey. |
| `docs/screenshots/` | 14 tracked images, alongside a demo GIF in the parent. |
| `extensions/vscode/` | Command registration, key storage, issue creation and origin checks with Node tests. |
| `scripts/` | Eight Bun scripts for fixtures, icon generation, coverage, drift, release, ledger, smoke and artifacts. |
| `sdk/` | API client, generated types, operation manifest, tests and package lock. |
| `site/`, `site/assets/` | Standalone download page and icons and screenshots referenced by HTML and CSS. |
| `styles/` | Root design-system stylesheet. The UI imports its own stylesheet. |
| `target/` | Local Cargo build, test and diagnostic output. Not product source. |
| `ui/src/` | SPA composition and routes. `pages/` contains product workflows, `components/` dialogs, navigation, transfer, schedule, updater and agent controls, `lib/` the API client, types, appearance and Markdown, `styles/` design tokens and `test/` test setup. |
| `ui/{public,e2e}/` | Manifest and icons, browser setup, helpers and journeys. `dist/`, dependency caches and test reports are generated. |

### Storage and dispatch anchors

The initial migration creates 139 domain tables. Comparing model names from `git show v0.1.0-reference:prisma/schema.prisma` with an in-memory SQLite database after both migrations found **139/139** names. The other six table entries are FTS5 and its shadow tables. This check says nothing about equivalent constraints or trigger effects.

`crates/db/src/triggers.rs:10,186,457,483,517,569` covers workflow history, cycle scope, triage clocks, notification threads, link revocation and search. The search, webhook, notification and automation handlers run through `crates/services/src/events.rs:154-279`. The document socket uses its own write path (F017).

<details>
<summary>Schema index by responsibility</summary>


| Group | Tables and line numbers in `crates/db/migrations/0001_initial.sql` |
| --- | --- |
| Users, teams and identity | Account (22), ApiKey (722), IntegrationCredential (141), Invite (291), KeyResult (1665), Membership (279), OAuthApp (1502), OAuthCode (1519), Passkey (1574), ProjectTeam (1657), SamlSeen (1399), ServiceAccount (161), Session (38), Team (222), TeamKeyAlias (270), ToolIdempotencyKey (685), TrackedSession (1739), User (8), VerificationToken (46), Workspace (52), WorkspaceApiKey (1921), WorkspaceControl (62), WorkspaceInvite (127), WorkspaceMember (117), WorkspaceMemberPreference (86), WorkspacePreference (77) |
| Work and flow | AskLink (1548), Attachment (564), Automation (1455), AutomationRun (1475), Comment (533), CommentReaction (556), DocumentComment (1153), DocumentLink (1235), DocumentShareLink (875), Issue (462), IssueActivity (797), IssueDeletion (711), IssueDraft (1429), IssueLabel (388), IssueLink (961), IssueNumberAlias (514), IssuePresence (1127), IssueReader (1605), IssueRelation (523), IssueRelease (1091), IssueStateHistory (1935), IssueSubscription (581), IssueTemplate (782), IssueTemplateLabel (773), Label (373), RecurringIssue (1997), TriageRule (1136), WorkflowStatus (326) |
| Planning | Cycle (305), CycleCapacity (1613), CycleRollover (1641), CycleScopeEvent (1623), CycleSnapshot (664), Initiative (357), InitiativeUpdate (341), Milestone (449), PhaseApproval (1301), PhaseBaseline (1347), PhaseRequirement (1280), PhaseTemplate (1356), Pipeline (978), PipelineStage (1078), Project (412), ProjectDependency (437), ProjectFile (1947), ProjectInitiative (1909), ProjectPhase (1259), ProjectState (396), ProjectUpdate (759), Release (997), ReleaseDelivery (1026), ReleaseHistory (1066), ReleaseNote (1043), ReleaseNoteEntry (1057) |
| Knowledge | DeploymentRevision (96), Document (809), DocumentAsset (1221), DocumentGrant (1199), DocumentReview (860), DocumentRevision (845), DocumentView (1213), KnowledgeSpace (1169), KnowledgeSpaceGrant (1185), PageTemplate (1368), SearchDocument (1754) |
| Customers and delivery | AskForm (1698), Customer (891), CustomerContact (911), CustomerRequest (937), CustomerRequestUpdate (922), Notification (608), NotificationPreference (1420), PlanningSubscription (590), Reminder (1985), Webhook (742), WebhookDelivery (1531) |
| Agents and governance | AgentClaim (1589), AgentRun (698), ApprovalPolicy (181), AuditLog (1405), ChangeProposal (196), ContextSnapshot (1312), ContextSnapshotItem (1330) |
| Search, reports and navigation | AnalyticsSnapshot (652), Dashboard (1675), DashboardWidget (1687), Favorite (1380), ImportExceptionReview (1974), InsightReport (1559), SavedInsight (1101), SavedView (637) |
| Operations and remaining support records | BackgroundJob (1776), BackupRecord (107), DeferredEdge (1881), DomainEvent (1712), EventHandlerRun (1726), ExternalIdentity (1840), ImportCheckpoint (1897), ImportCutoverDecision (2066), ImportException (1960), ImportManifest (1865), ImportMapping (1818), ImportRun (1796), LinearExportPart (2033), LinearExportRun (2016), MutationReceipt (676), PendingUpload (1442), RateLimitBucket (1393), ReconciliationItem (2048), SourceMapping (1828), SourceMappingAlias (1855), StatusRule (1110), TwoFactor (1492) |

</details>

## 3. Product Phases Summary

The goal is a local issue tracker with planning, knowledge, customer workflows and agent access that remains usable after leaving Linear. Phase 7 is the solo release. Phase 8 adds organization use. The broader historical program also calls for autonomous development, additional platforms and enterprise certification. ADR 0028 changes its deployment model. See `PLAN.md:9-20`, `docs/desktop-plan.md:34-50,119-123`, `docs/linear-master-plan.md:50-71,1256-1279`.

**How to read the phases.** D0–D7 are the stable desktop audit phases used in JSON. P1–P8 refer to the root roadmap. P8 is a cross-cutting assignment of 21 existing checks, identified in the source field by `PLAN.md:19`. L0–L11 preserve the earlier, broader roadmap. F001–F229 are one-based JSON positions. The source line and status of every item appear in Section 5. All bullets below refer to scope, regardless of current delivery.

#### D0 — Reference and decisions

Accept the local runtime, keep a runnable web baseline and preserve the contracts against which users can compare the rewrite. `docs/desktop-plan.md:7,17`

- F001 · Accept the desktop architecture and preserve reference history
- F002 · Freeze a runnable tagged comparison baseline

#### P1 / D1 — Inventory, CI and comparisons

Repair the build and governance tests. Establish an inventory, stable fixtures, reproducible comparisons, sanitized responses and light and dark baselines before claiming parity. `PLAN.md:11,26-35` · `docs/desktop-plan.md:41-52`

- F003 · Record scope, input files, baseline digest and mobile decision
- F004 · Inventory pages, handlers, actions, tools, jobs, events and both schemas
- F005 · Build and test a deterministic current Axum catalog
- F006 · Pin and validate the licensed external GraphQL fixture
- F007 · Run component tests under Vitest and jsdom
- F008 · Start an isolated browser database and exercise onboarding
- F009 · Dual-target HTTP, GraphQL, MCP and browser conformance harness
- F010 · Record fixed legacy HTTP requests and responses
- F011 · Capture every reference page in both themes
- F012 · Validate status coverage and generated contracts in CI

#### P2 / D2 — Risk trials

Prove an actual shell journey, simultaneous writes, authentication and two-window editing, then record installer, visual and large-data results. The search and board trials set the later budgets. `PLAN.md:12` · `docs/desktop-plan.md:54-71`

- F013 · Prove sign-in, list, create, move and MCP through the actual shell
- F014 · Concurrent application and agent edits
- F015 · Windows parser and ranked 100k-issue search
- F019 · Clean Windows install, launch and uninstall trial
- F020 · First Vite page visual equivalence
- F021 · Large list, board and activity stress trial

#### P3 / D3 — Core and agent infrastructure

Provide empty-database startup, predictable migrations and serialized writes. Centralize identity, authorization, dispatch, background work, files and shared contracts for every caller. `PLAN.md:13` · `docs/desktop-plan.md:73-93`

- F022 · Six-crate Rust workspace and Windows/Linux check definitions
- F023 · SQLite bootstrap, checksummed migrations, constraints and FTS5
- F024 · Full equivalence with the old schema
- F025 · Empty first launch and registration bootstrap
- F026 · Foreign keys, WAL, ten-second wait, readers, serialized immediate writes and rollback
- F027 · Issue and document revision conflict detection
- F028 · Open and close workflow history on issue transitions
- F029 · Record cycle membership, scope and estimate changes
- F030 · Reset issue triage clock at queue boundaries
- F031 · Group notifications by thread
- F032 · Revoke progress links on target archival or deletion
- F033 · Maintain and repair the FTS projection
- F034 · Domain errors, HTTP translation, structured logging and data folders
- F035 · Password registration, login, logout, sessions and password changes
- F036 · TOTP enrollment, verification and disabling
- F037 · Self-service password reset
- F038 · Issue, authenticate and revoke scoped API keys
- F039 · OAuth registration, authorization, PKCE exchange and revocation API
- F042 · Ordered search, webhook, notification and automation dispatch with effect suppression
- F043 · Validate jobs, claim due work, hold, release, retry and report outcomes
- F044 · Restart catch-up, recurring scheduling and exactly-once effects
- F045 · Repair or remove individual search documents on queued work
- F046 · Execute configured document embeddings and skip disabled providers
- F047 · Fan out queued team embeddings and deduplicate by model and content
- F048 · Process queued review reminders once per recipient and day
- F049 · Record queued knowledge staleness by due period
- F050 · Compact autosaves while protecting current and referenced revisions
- F051 · Store and retrieve local attachments with size limits
- F052 · Confine new file writes to the storage root
- F053 · Loopback host, fixed port and strict origin validation
- F054 · CSP, native permissions and request throttling
- F055 · Encrypt integration secrets and persist the key in OS credentials
- F056 · Generate OpenAPI paths, operation IDs, parameters and response entries from the router
- F057 · Generate identical UI and SDK declarations for selected Rust contracts

#### P4 / D4 — Twelve product areas

Deliver usable workflows backed by shared records and permission checks. The area number in each feature ties the SPA and API to the ordered area list. Views through reporting can follow teams, issues and workflow. Agents, migration, integrations and operations depend on the underlying records. `PLAN.md:14` · `docs/desktop-plan.md:95-107`

- F063 · 2 · List, inspect, create and edit issues with priority, status and filters
- F064 · 2 · Drag board cards and re-pair workflow state with revision
- F065 · 2 · Bulk updates and cross-team transfer API
- F066 · 2 · Archive, restore, soft-delete and recover issues through the API
- F067 · 2 · Issue comments, edits, reactions, resolution and deletion API
- F068 · 2 · Issue activity and team label list, create and edit
- F069 · 2 · Sub-issue listing and relation create, list and remove API
- F070 · 2 · Upload, list and remove attachment records
- F071 · 2 · Reusable issue templates and drafts
- F072 · 2 · Schedule a reminder job and deliver an inbox notification
- F073 · 2 · Repeat an issue on schedule
- F074 · 2 · Watchers, link management and live presence
- F075 · 2 · Large collections, keyboard commands and composer depth
- F076 · 3 · Create, edit, order and retire workflow states with issue reassignment
- F077 · 3 · Display triage queue and decide an issue
- F078 · 3 · Manage and apply triage rules
- F079 · 3 · Validate, list, add, edit and delete automations
- F080 · 3 · Event-driven and scheduled rule execution
- F081 · 4 · Stored filters, layout validation, view CRUD and owner enforcement
- F082 · 4 · Toggle, file and reorder favorites via API
- F083 · 4 · Paginate personal issues including comment activity
- F084 · 4 · Personal navigation and view editing
- F085 · 4 · Team-scoped search, filter before limit, index health and rebuild
- F086 · 5 · Create and list cycles, read history, activate, pause, resume and advance
- F087 · 5 · Project creation, update, listing and archive
- F088 · 5 · Add and read project milestones and status updates
- F089 · 5 · Create phases, evaluate requirements, transition and require override reasons
- F090 · 5 · Workspace phase-template CRUD and transactional deep-copy instantiation
- F091 · 5 · Roadmap aggregation and dependency cycle checks
- F092 · 5 · Create and list initiatives and record initiative updates via API
- F093 · 5 · Release and pipeline creation, listing and release note posting
- F094 · 5 · Full portfolio detail and release workflows
- F096 · 6 · Document comments, revisions and restore API
- F098 · 6 · Issue, list, revoke and resolve public document links
- F100 · 7 · Create customers and requests, archive customers and add contacts
- F101 · 7 · Customer detail, contact changes, request revision and update history
- F102 · 7 · Issue customer progress links and resolve public progress API
- F103 · 7 · Ask links and requester intake
- F104 · 7 · Browse and mark individual inbox items
- F105 · 7 · Snooze, bulk inbox actions, channel preferences and delivery
- F106 · 8 · Guest-scoped team analytics and flow metrics
- F107 · 8 · Historical snapshots, selectable windows and risk analysis
- F108 · 8 · Persist reports, dashboards and widgets
- F109 · 8 · Issue CSV, audit listing and audit export API
- F110 · 8 · Filterable audit evidence for every mutation
- F111 · 9 · Claim, heartbeat, release and submit issue results under ownership checks
- F112 · 9 · Persist and retrieve token-budgeted context manifests for supported targets
- F113 · 9 · Propose and review protected issue edits against a base revision
- F115 · 9 · Serve and snapshot the shared authenticated GraphQL schema
- F116 · 9 · Preserve Team and Linear GraphQL contracts
- F117 · 9 · MCP JSON-RPC discovery, validated tool registry, core and read-only profiles
- F118 · 9 · Agent card, machine-readable text, resources, templates and prompts
- F119 · 9 · Cross-surface issue reads, writes, conflicts and MCP replay checks
- F120 · 9 · Preserve full legacy tool schemas, authorization and idempotency
- F121 · 9 · Preserve every domain fact, subscription and payload contract
- F122 · 10 · Automatic CSV mapping, validation, preview, atomic deduplicated issue import and checkpoint
- F123 · 10 · Persist, inspect, resume and reconcile import runs
- F124 · 10 · Live Linear migration of identities, identifiers, graph, history and files
- F125 · 10 · Portable Linear export, retrieval and cleanup
- F126 · 11 · Store encrypted integration credentials and list metadata
- F127 · 11 · Outbound signed delivery, retry and delivery history
- F128 · 11 · Edit, pause, rotate webhook secrets and retry individual deliveries
- F129 · 11 · Authenticate GitHub and GitLab callbacks and associate issue keys
- F130 · 11 · GitHub merge completion and history consistency
- F132 · 11 · Authenticated email-to-issue intake
- F133 · 11 · Sentry event intake
- F137 · 12 · Profile editing
- F138 · 12 · Personal data export completeness and privacy
- F139 · 12 · Erasure and successor ownership contract
- F142 · 12 · Health, job and event listing and explicit queue drain
- F143 · 12 · Administration across reporting, imports, automation and governance

#### P5 / D5 — Native experience and clients

Make everyday work accessible from desktop windows, tray, links and shortcuts. Connect editors, local agents and SDK clients using the same authenticated service. `PLAN.md:15` · `docs/desktop-plan.md:109-113`

- F144 · Serve the React SPA with route splitting, query caching and a shared HTTP client
- F145 · Team shell, persisted appearance, search palette, shortcuts and responsive navigation
- F146 · Legacy canonical links and replacement routes
- F147 · Resolve bundled SPA, start embedded server and create main WebView
- F148 · Tray, hide-on-close and switchable background execution
- F149 · Start-at-login setting and plugin wiring
- F150 · Native notifications
- F151 · Global quick capture shortcut, window and issue creation
- F152 · Single instance, restored window state, menus, navigation and additional windows
- F153 · Open a specific issue from a verk URI
- F154 · Native file dialogs and OS file drops
- F155 · Configure Cursor, Claude, Codex, VS Code and Windsurf MCP
- F156 · Clean Windows acceptance of all native behaviors
- F157 · VS Code SecretStorage migration, sign-in, create and open issue command wiring
- F158 · SDK request pipeline, cancellation, timeouts, conflicts and 16 declared method/path pairs
- F159 · Fully typed SDK operation contracts and live integration suite

#### P6 / D6 — Hardening

Require repeatable tests for authorization, durability, performance, migration and recovery. Verify accessibility and redaction and retain evidence tied to the candidate. `PLAN.md:16` · `docs/desktop-plan.md:115-117`

- F160 · Mandatory Rust formatting, lint and workspace test gates
- F161 · Crash and power-loss durability
- F162 · Create and hash SQLite backups, verify integrity and stage at an unused destination
- F163 · CLI restore over an existing offline installation
- F164 · Manual backup from Settings
- F165 · Upgrade a synthetic prior SQLite schema and reject corrupt, modified and future migrations
- F166 · Enforce measured release performance budgets
- F168 · Repeatable webhook and secret-redaction test gates
- F169 · Team diagnostics JSON, ZIP, logs and final security review
- F170 · Both themes, keyboard, zoom, motion, contrast and assistive technology
- F171 · CI matrices and retained evidence
- F172 · Reject incomplete tasks, parity and release evidence

#### P7 / D7 — Final solo desktop release

Ship trusted Windows, macOS and Linux packages with verified updates and rollback. A user must be able to migrate, operate and recover independently, with every legacy difference tested or explicitly resolved. `PLAN.md:17-18` · `docs/desktop-plan.md:119-123`

- F173 · Signed updater discovery, platform manifest and authenticity checks
- F174 · Back up, download and install an available update
- F175 · Capture the old database before upgrading
- F176 · Offline rollback, sidecar preservation and binary recovery
- F177 · macOS signing, notarization and DMG qualification
- F178 · Windows NSIS and MSI Authenticode signing
- F179 · DEB and AppImage metadata, checksums and provenance
- F180 · Signed clean-install, upgrade, rollback, link and uninstall matrix
- F181 · Desktop orientation, data locations and agent quickstart
- F182 · Keep CLI, SDK and operator procedures synchronized
- F183 · Remove active Next.js, Prisma, Docker, Vercel and web service entry points
- F184 · Freeze, approve, distribute and monitor a releasable candidate
- F185 · Close every legacy contract by test, reviewed replacement or accepted gap

#### P8 — Organizations and enterprise controls

Support multiple members and administrators with scoped access, shared documents, identity providers, provisioning, retention and governance. These features cross the earlier architecture phases. PLAN gives 18 tasks but does not enumerate them. The linked checks are an analyst crosswalk. `PLAN.md:19`

- F016 · WebView and browser passkey registration and login
- F017 · Live editing and convergence between two windows
- F018 · SAML test IdP login and tamper rejection
- F040 · Role and project-scoped guest checks at the team boundary
- F041 · Service account creation, listing, modification, revocation and scope checks
- F058 · 1 · Workspace detail, team directory, invites, acceptance and member administration API
- F059 · 1 · Create, inspect, change, leave and delete teams
- F060 · 1 · Team invite, resend, revoke, join, member role and removal APIs
- F061 · 1 · Read and save member preferences
- F062 · 1 · Workspace and team admin screens
- F095 · 6 · Space and document access, creation, editing and archive
- F097 · 6 · Request and decide document reviews under ACL and revision checks
- F099 · 6 · Knowledge library, templates, grants and export
- F114 · 9 · Broader proposal targets, approvals and operator UX
- F131 · 11 · Slack integration
- F134 · 11 · SCIM discovery, user lifecycle and groups
- F135 · 11 · SCIM cross-workspace duplicate error contract
- F136 · 11 · Workspace-configured GitHub, Google and generic OIDC sign-in
- F140 · 12 · Workspace controls and stale-write rejection
- F141 · 12 · Retention, recovery holds and daily maintenance
- F167 · Authorization matrix across all credential, role, resource and transport combinations

### Historical full-product roadmap

These phases describe the original replacement target. They are retained separately to avoid assigning mobile and retired web work to the solo release.

#### L0 — Reference and engineering foundation

Capture the source workspace, environment, consumers, pinned contracts, screenshots and importer canaries before changing a customer's data. `docs/linear-master-plan.md:161-194`

- F186 · Reference capture, consumer inventory and environment separation
- F187 · Importer corrections and read-only canaries

#### L1 — Domain integrity

Preserve workspace and team relationships, status identity, data lifecycle and durable migration identifiers. `docs/linear-master-plan.md:195-268`

- F188 · Workspace identity, nested teams, common labels and cross-team portfolio
- F189 · Exact workflow identity, duplicate and intake semantics
- F190 · Distinct archive, deletion, automated closing and recovery semantics
- F191 · Compatibility schema and operational source mapping

#### L2 — Migration and export

Reconstruct the historical graph and media through restartable stages, then prove recovery without continued source access. `docs/linear-master-plan.md:269-355`

- F192 · Source discovery, manifest, graph import and cutover
- F193 · Source attribution, idempotency, checkpoints and deltas
- F194 · Migrate embedded media and rewrite references with checksums
- F195 · Interoperable export and complete workspace recovery

#### L3 — Compatibility

Run the same workspace queries, SDK operations, agent tools and signed webhooks with equivalent success and denial behavior. `docs/linear-master-plan.md:356-459`

- F196 · Workspace GraphQL, Relay filters and compatible mutations
- F197 · Pinned upstream SDK drop-in acceptance
- F198 · Tool, resource, identifier and sharing compatibility
- F199 · Dual-format webhook contracts and replay reliability

#### L4 — Daily issue work

Match fast creation, rich navigation and editing, scalable board and table controls, and both keyboard conventions. `docs/linear-master-plan.md:460-557`

- F200 · Rich multi-property composer, templates and automatic drafts
- F201 · Full issue detail navigation, rich editing, hierarchy and lifecycle
- F202 · Virtualized tables, swimlanes, nested filtering and display defaults
- F203 · Two keyboard maps and complete shortcut registry

#### L5 — Productivity and planning

Connect personal queues, service levels, cycles, portfolio reporting and shared knowledge to daily work. `docs/linear-master-plan.md:558-653`

- F204 · Priority inbox, reminders, grouping and multi-channel notifications
- F205 · Four personal work tabs and independent display preferences
- F206 · Assignment, wake-up, required properties and SLA triage
- F207 · Automatic cycles, exceptions, capacity and burndown
- F208 · Nested portfolio, timelines, status updates and Pulse
- F209 · Nested knowledge, real-time editing, embeds and export

#### L6 — Business and integrations

Turn requests into delivery decisions with customer demand, releases, reports, rule design and supported connectors. `docs/linear-master-plan.md:654-726`

- F210 · Customer demand aggregation and communication
- F211 · Release stages, commit attribution and deployment history
- F212 · Interactive metrics, shared dashboards and scheduled reports
- F213 · Nested automation designer, dry runs, priority and recovery
- F214 · Connector ecosystem, diagnostics and replay

#### L7 — Navigation and web qualification

Preserve links, settings, accessibility, layout and operating procedures. The former hosting target is historical. `docs/linear-master-plan.md:727-807`

- F215 · Canonical workspace URLs, alias preservation and migration redirects
- F216 · Administrative policies, identity, credentials and operator console
- F217 · Visual consistency and inclusive states
- F218 · Production web certification under the former hosting model

#### L8 — Asks, Reviews and extensions

Allow requesters to follow decisions, reviewers to act with provider permission and operators to manage extension lifecycles. `docs/linear-master-plan.md:808-864`

- F219 · Asks portals, request discussions and approvals
- F220 · Provider-authorized code reviews
- F221 · Integration manifests, extension catalog, health and revocation

#### L9 — AI and development agents

Provide bounded inference, isolated coding work, review criteria, human approvals and auditable skill and task lifecycles. `docs/linear-master-plan.md:865-948`

- F222 · AI gateway, retrieval, drafting, suggestions, summaries and spending controls
- F223 · Isolated coding jobs, validation and human-reviewed PR delivery
- F224 · Review agent, criteria, findings and human resolution
- F225 · Installable agent skills, delegation, approvals and results

#### L10 — Installed clients

Qualify native desktop and browser use alongside mobile touch, share, camera, push and background workflows. Mobile is outside current desktop scope. `docs/linear-master-plan.md:949-999`

- F226 · Desktop and browser platform qualification
- F227 · Android and iOS, touch, share, push, camera and background sync

#### L11 — Final enterprise certification

Demonstrate isolation, scale, upgrades, complete recovery, localization, operational support and optional usage controls. Rehearse cutover and rollback, verify access after migration and record acceptance. `docs/linear-master-plan.md:1000-1029`

- F228 · Enterprise performance, isolation, resilience and final certification
- F229 · Optional entitlements and organizational usage administration

### Earlier sequences and traceability

| Plan | Goal and ordering | Relationship to this audit |
| --- | --- | --- |
| Founding vision and original ship plan | Minimal self-hosted tracker, teams, roles, issues, board, cycles, MCP and one-click hosted deployment. Then feature specs, test matrix and release gates. | `docs/process/vision.md:5-20`, `docs/process/ship-plan.md:23-142,734-837`. Deployment changes in ADR 0028. |
| November feature plan | 1 planning depth → 2 presence and GitHub → 3 Slack and Asks → 4 small agent → 5 directory. | `docs/process/plans/2026-11-13-verk-remaining-linear-features.md:43-166`. Compare L5–L6 and L8–L9. |
| Drop-in milestones | M0 capture, M1 model, M2 workspace/cycles, M3 navigation, M4 daily UX, M5 APIs, M6 migration, M7 planning and M8 visual quality. | `docs/linear-dropin-plan.md:192-204`. Compare L0–L7. |
| Replacement plan | 0 decisions, 1 lossless migration, 2 API compatibility, 3 daily UX, 4 planning and settings, 5 links and visuals, 6 hardening and cutover. | `docs/linear-replacement-plan.md:140-220`. Compare L0–L7 and L11. |
| Remaining work | 01 foundation, 02 migration, 03 APIs and daily use, 04 business, 05 integrations, 06 Asks, Reviews and AI, 07 clients, 08 rehearsal and 09 transition. | `docs/linear-remaining-development.md:88-957`, `docs/linear-remaining-tasks.md:13-23,81-1051`. The CSV carries 495 open-at-baseline items, 407 development, 85 verification and 3 transition. |
| Supplemental implementation sequence | Scope and evidence, shared contracts, backend breadth, SDK, client journeys, hardening and distribution. | `.kilo/plans/1798207940609-complete-phases-4-7.md:24-182`. Compare D1, D3–D7. |
| Root roadmap | 001 validator, 002 SQLx, 003 Rust checks, 004 SCIM, 005 erasure, 006 local webhook tests, 007 baseline, 008 classify contracts, 009 cross-surface harness, 010 reference fixtures. | `PLAN.md:26-35`. See F012, F160, F135, F139, F168, F002–F004 and F009–F010. |

<details>
<summary>All 55 implementation tasks and their corresponding feature checks</summary>

The remediation plan has its own seven phases. Each line identifies its primary audit checks. Grouped tasks can span several features. The final column refers to evidence in Section 5.

| Phase | ID | Task | IMPLEMENTATION_PLAN.md line | Checks |
| --- | --- | --- | --- | --- |
| 1 | FND-001 | Record authoritative audit inputs and accepted scope | 29 | F003 |
| 1 | FND-002 | Generate the current Axum route inventory | 51 | F005 |
| 1 | FND-003 | Generate the row-level parity ledger | 73 | F004 |
| 1 | FND-004 | Make OpenAPI exhaustive and route-backed | 96 | F056 |
| 1 | FND-005 | Generate shared TypeScript contracts from canonical schemas | 117 | F057 |
| 1 | FND-006 | Add contract drift and generated-file checks | 140 | F012 |
| 1 | FND-007 | Restore pinned Linear contract fixtures | 162 | F006 |
| 1 | FND-008 | Establish UI unit and component test infrastructure | 185 | F007 |
| 1 | FND-009 | Establish deterministic browser journey infrastructure | 208 | F008 |
| 1 | FND-010 | Pin status-to-plan coverage validation | 232 | F012 |
| 2 | SUR-001 | Snapshot and test the full GraphQL schema | 254 | F115, F116 |
| 2 | SUR-002 | Snapshot MCP tools, schemas, annotations, and toolsets | 275 | F117, F120 |
| 2 | SUR-003 | Complete MCP resources, prompts, and discovery | 296 | F118 |
| 2 | SUR-004 | Add cross-surface service parity tests | 317 | F119 |
| 2 | SUR-005 | Verify webhook and domain-event inventories | 336 | F121 |
| 3 | JOB-001 | Define job payloads, outcomes, and disabled-provider semantics | 359 | F043, F044 |
| 3 | JOB-002 | Implement search document repair | 380 | F045 |
| 3 | JOB-003 | Implement document embedding with explicit provider configuration | 400 | F046 |
| 3 | JOB-004 | Implement team embedding fan-out and deduplication | 421 | F047 |
| 3 | JOB-005 | Implement knowledge review reminders | 440 | F048 |
| 3 | JOB-006 | Implement stale knowledge detection | 460 | F049 |
| 3 | JOB-007 | Implement safe revision compaction | 480 | F050 |
| 4 | BE-001 | Close team, workspace, invite, membership, and control contracts | 502 | F058–F062, F140 |
| 4 | BE-002 | Complete workflow, triage-rule, and automation behavior | 525 | F076–F080 |
| 4 | BE-003 | Complete saved-view filters, favorites, and personal issue views | 547 | F081–F084 |
| 4 | BE-004 | Complete planning detail and portfolio operations | 569 | F086–F094 |
| 4 | BE-005 | Implement phase-template CRUD and instantiation | 592 | F090 |
| 4 | BE-006 | Complete knowledge ACLs, search, page, review, and export contracts | 614 | F095–F099 |
| 4 | BE-007 | Fix knowledge share-link creation and revocation | 636 | F098 |
| 4 | BE-008 | Complete customer, contact, request, intake, progress, and inbox contracts | 658 | F100–F105 |
| 4 | BE-009 | Complete analytics, flow, dashboard, report, export, and audit contracts | 681 | F106–F110 |
| 4 | BE-010 | Complete agent context snapshots, proposals, and public API contracts | 704 | F111–F114 |
| 4 | BE-011 | Complete CSV and Linear import/export workflows | 727 | F122–F125 |
| 4 | BE-012 | Complete SCIM and integration administration contracts | 749 | F126–F135 |
| 4 | BE-013 | Implement SAML login, passkeys, and social/OIDC sign-in | 771 | F016, F018, F136 |
| 4 | BE-014 | Complete privacy, governance, controls, and diagnostics contracts | 794 | F137–F143 |
| 5 | CLI-001 | Synchronize the TypeScript SDK with canonical OpenAPI | 819 | F158, F159 |
| 5 | CLI-002 | Secure and test the VS Code extension | 841 | F157 |
| 5 | CLI-003 | Build team, workflow, view, and settings SPA journeys | 863 | F062, F077, F084 |
| 5 | CLI-004 | Build planning, phase-template, and release SPA journeys | 885 | F086–F094 |
| 5 | CLI-005 | Build knowledge and public-sharing SPA journeys | 907 | F095–F099 |
| 5 | CLI-006 | Build customer, reporting, agent, import, and governance SPA journeys | 929 | F100–F114, F143 |
| 5 | CLI-007 | Add SPA accessibility and Lighthouse evidence | 952 | F170 |
| 5 | CLI-008 | Add desktop native unit seams and packaged smoke tests | 973 | F147–F156 |
| 6 | QA-001 | Enforce the complete CI verification matrix | 997 | F171 |
| 6 | QA-002 | Add cross-surface authorization matrices | 1017 | F167 |
| 6 | QA-003 | Add representative migration-upgrade fixtures | 1036 | F165 |
| 6 | QA-004 | Retain security, redaction, backup, recovery, and performance evidence | 1056 | F161–F169 |
| 6 | QA-005 | Gate release readiness on a zero-unexplained-gap ledger | 1078 | F172, F185 |
| 7 | REL-001 | Configure the Tauri updater and signed manifests | 1100 | F173, F174 |
| 7 | REL-002 | Configure macOS signing and notarization | 1122 | F177 |
| 7 | REL-003 | Configure Windows Authenticode signing | 1142 | F178 |
| 7 | REL-004 | Verify Linux packages, metadata, and checksums | 1162 | F179 |
| 7 | REL-005 | Run fresh-install, upgrade, rollback, deep-link, and uninstall smoke tests | 1182 | F180 |
| 7 | REL-006 | Document release cutover and rollback decision | 1202 | F184 |

</details>

<details>
<summary>Full historical requirement index — 436 product items, 65 QA tasks, 31 rollout tasks and 9 governance tasks</summary>

Each bullet below preserves an individual requirement from `docs/linear-task-list.md`. The ID identifies its phase and the adjacent number is the source line. The F number links each requirement to its broader acceptance group. The 541 lines are criteria for those groups. An incomplete group can include working parts. Previous web-era status labels do not transfer to the Rust build.


**0 — Reference capture and engineering foundation**

- 0.01 · L63 · F186 · D02 — Restore live MCP connectivity and verify the target workspace (D00)
- 0.02 · L64 · F186 · D02 — Capture workspace configuration, settings, workflows, shortcuts, permission boundaries
- 0.03 · L65 · F186 · D02 — Capture light and dark screenshots, desktop and mobile
- 0.04 · L66 · F186 · D02 — Pin the Linear SDK at a recorded version
- 0.05 · L67 · F186 — Pin the Linear GraphQL schema by digest
- 0.06 · L68 · F186 · D02 — Pin the Linear MCP tool definitions
- 0.07 · L69 · F186 · D02 — Inventory integrations and client operations (D00)
- 0.08 · L70 · F186 · D02 — Versioned feature and contract comparison framework
- 0.09 · L71 · F186 · D03 — Separate development, integration-test and rehearsal environments
- 0.10 · L72 · F186 · D03 — Record schema, deployment configuration and performance baseline
- 0.11 · L73 · F186 · D02 — RUP as the first acceptance case, with sanitized fixtures
- 0.12 · L74 · F187 — Correct the four invalid Linear import queries (Q00)
- 0.13 · L75 · F187 — Resolve ZIP export response typing (G08)
- 0.14 · L76 · F187 — Handle nullable project references in document export (G08)
- 0.15 · L77 · F187 — Register the Linear export endpoint in OpenAPI (G08)
- 0.16 · L78 · F187 — Eliminate failing regression tests (G08)
- 0.17 · L79 · F187 — Validate importer documents against the pinned schema (Q00)
- 0.18 · L80 · F187 · V01 — Run a read-only canary for every importer document
- 0.19 · L81 · F187 · V01 — Exit gate: gates clean, seven selections, canaries, inventory

**1 — Domain model and data integrity**

- 1.01 · L93 · F188 · D04 — Workspace-wide identity and membership
- 1.02 · L94 · F188 · D04 — Public, private and nested teams
- 1.03 · L95 · F188 — Historical team identifiers and aliases
- 1.04 · L96 · F188 · D04 — Guest and project-specific permissions
- 1.05 · L97 · F188 · D04 — Workspace and team labels
- 1.06 · L98 · F188 · D04 — Cross-team projects
- 1.07 · L99 · F188 · D21 — `ProjectInitiative`: several initiatives per project
- 1.08 · L100 · F188 · D05 — Team-specific workflow and estimation settings
- 1.09 · L101 · F188 · D12 — Workspace-level views and preferences
- 1.10 · L107 · F189 · D05 — Triage as an enabled, team-specific intake state
- 1.11 · L108 · F189 · D05 — Backlog stays out of Triage when Triage is off
- 1.12 · L109 · F189 · D05 — Todo: unstarted, with the team's default state read separately
- 1.13 · L110 · F189 · D05 — In Progress: custom started columns keep order, color and start time
- 1.14 · L111 · F189 · D05 — Done: completion history, reporting and reopen transitions
- 1.15 · L112 · F189 · D05 — Canceled: UI spelling and the Linear type at the boundary (ADR 0018)
- 1.16 · L113 · F189 · D05 — Duplicate: reserved system state linked to its canonical issue
- 1.17 · L114 · F189 · D05 — The importer preserves state IDs, names, colors, order, defaults, transitions
- 1.18 · L115 · F189 — Two-key reorder wire format and workflow-keyed columns preserved
- 1.19 · L121 · F190 — Archived and deleted are separate statuses
- 1.20 · L122 · F190 — Archived issues are kept until an authorized removal
- 1.21 · L123 · F190 · D05 — Recently deleted: restore inside the recovery window (AT-05)
- 1.22 · L124 · F190 — The 30-day window applies to deleted records only
- 1.23 · L125 · F190 — Configurable automatic closing and archiving
- 1.24 · L126 · F190 — State transitions survive archive, delete and restore
- 1.25 · L127 · F190 — Maintenance never purges archived work (AT-04)
- 1.26 · L128 · F190 — Offline deletion tombstones retained
- 1.27 · L136 · F191 — `WorkspaceApiKey`
- 1.28 · L137 · F191 · D07 — `ExternalIdentity`
- 1.29 · L138 · F191 · D07 — `SourceMapping`
- 1.30 · L139 · F191 · D07 — `ImportCheckpoint`
- 1.31 · L140 · F191 · D07 — `ImportException`
- 1.32 · L141 · F191 — `IssueStateHistory`
- 1.33 · L142 · F191 — `IssueDeletion` extensions
- 1.34 · L143 · F191 — `Reminder`
- 1.35 · L144 · F191 — `RecurringIssue`
- 1.36 · L145 · F191 · D16 — `SavedView` extensions
- 1.37 · L146 · F191 — `Webhook` extensions
- 1.38 · L147 · F191 · V01 — Exit gate: the invariants on every surface

**2 — Complete migration and export engine**

- 2.01 · L159 · F192 — Connect and authenticate
- 2.02 · L160 · F192 · D07 — Discover the workspace and its capabilities
- 2.03 · L161 · F192 · D07 — Validate source queries and permissions; the plan fails on any miss
- 2.04 · L162 · F192 · D07 — Generate the migration manifest
- 2.05 · L163 · F192 · D07 — Map identities and access before any content
- 2.06 · L164 · F192 · D07 — Import teams, settings and workflow states
- 2.07 · L165 · F192 · D08 — Import labels, cycles and planning objects
- 2.08 · L166 · F192 · D08 — Import issues and their historical properties
- 2.09 · L167 · F192 · D08 — Import comments, reactions and subscribers
- 2.10 · L168 · F192 · D08 — Resolve relationships and dependencies
- 2.11 · L169 · F192 · D09 — Transfer attachments and embedded media
- 2.12 · L170 · F192 · D09 — Rewrite verified internal references
- 2.13 · L171 · F192 · D10 — Reconcile all records and permissions
- 2.14 · L172 · F192 · D10 — Apply the final delta
- 2.15 · L173 · F192 · V02 — Verify and approve the cutover
- 2.16 · L179 · F193 · D07 — Identifiers, source UUID mappings and timestamps preserved
- 2.17 · L180 · F193 · D07 — Source attribution kept; no invented author, invite or grant (G04)
- 2.18 · L181 · F193 — Number collisions rejected in a strict migration (G06)
- 2.19 · L182 · F193 · D08 — Archived work imported safely
- 2.20 · L183 · F193 · D08 — Nested comments and reactions preserved
- 2.21 · L184 · F193 · D08 — Cross-team issue relationships preserved
- 2.22 · L185 · F193 · D08 — Project documents, attachments and embedded assets imported
- 2.23 · L186 · F193 · D08 — Custom views, templates, settings and automations imported where exposed
- 2.24 · L187 · F193 · D08 — Every collection paged independently, children included (G02)
- 2.25 · L188 · F193 · D08 — Rate and complexity limits: `Retry-After`, scheduled retries
- 2.26 · L189 · F193 · D08 — Cancel, pause, retry and restart
- 2.27 · L190 · F193 · D08 — Child imports resume without skipping partial records (AT-03)
- 2.28 · L191 · F193 · D08 — No notification, webhook or automation fires during replay
- 2.29 · L192 · F193 · D10 — Changed, moved and deleted source records reconciled before cutover
- 2.30 · L193 · F193 · D07 — Crosswalk key: source system, workspace, resource type, source ID
- 2.31 · L194 · F193 · D07 — Outcomes planned, running, paused, partial, failed, cancelled, imported, verified
- 2.32 · L200 · F194 · D09 — Inline media processed apart from attachment rows (AT-01)
- 2.33 · L201 · F194 · D09 — Authorized assets downloaded through `lib/object-storage`
- 2.34 · L202 · F194 · D09 — Size, MIME type and content digest recorded
- 2.35 · L203 · F194 · D09 — Embedded references rewritten to authorized Verk routes
- 2.36 · L204 · F194 · D09 — External links to third parties retained
- 2.37 · L205 · F194 · D09 — Inaccessible, missing and oversized files reported one by one
- 2.38 · L211 · F195 · D11 — Interoperable export: Linear-shaped CSV, Markdown, attachments, manifest
- 2.39 · L212 · F195 · D11 — Complete Verk backup: database, object storage, configuration, mappings
- 2.40 · L213 · F195 · D11 — Large exports run as jobs, with manifests and integrity checks
- 2.41 · L214 · F195 · V02 — A repeat import is a no-op (AT-02)
- 2.42 · L215 · F195 · V02 — Exit gate: restoration demonstrated (AT-19)

**3 — GraphQL, SDK, MCP and webhook compatibility**

- 3.01 · L227 · F196 · D13 — `/api/graphql`: the Linear-compatible schema (ADR 0020)
- 3.02 · L228 · F196 — `/api/teams/{teamId}/graphql`: the Verk schema, unchanged
- 3.03 · L229 · F196 — `x-verk-schema: verk`: the native fallback
- 3.04 · L230 · F196 · D13 — Workspace credentials, raw keys, OAuth bearers, revocation, rotation, team scope
- 3.05 · L231 · F196 · D13 — `viewer`, `organization`, `teams`, `users`
- 3.06 · L232 · F196 · D28 — `issues`, `workflowStates`, `issueLabels`, searchable connections
- 3.07 · L233 · F196 · D28 — Comments, attachments, reactions
- 3.08 · L234 · F196 · D28 — Projects, `projectMilestones`, updates, dependencies
- 3.09 · L235 · F196 · D28 — Initiatives, cycles, documents
- 3.10 · L236 · F196 · D28 — Customers, releases, custom views
- 3.11 · L237 · F196 · D28 — Notifications, subscriptions, webhooks
- 3.12 · L238 · F196 · D28 — Mutations: create, update, delete, batch, with Linear's payloads
- 3.13 · L239 · F196 · D13 — Connections, filters, ordering, nullability, dates, scalars, errors all match
- 3.14 · L240 · F196 · D13 — Unsupported operations identifiable; empty means genuinely empty
- 3.15 · L246 · F197 · V01 — Contract tests on a pinned `@linear/sdk`
- 3.16 · L247 · F197 · V01 — Supported consumers move by changing endpoint and credential only
- 3.17 · L248 · F197 · V01 — Compared: validation, response shape, pagination, mutation effects, errors, access, rate limits, nesting
- 3.18 · L254 · F198 — `/api/mcp`: the native Verk tools, kept
- 3.19 · L255 · F198 · D29 — `/api/mcp?tools=linear`: the Linear-compatible profile
- 3.20 · L256 · F198 — `/api/mcp?tools=readonly`: read-only discovery
- 3.21 · L257 · F198 · D29 — The suite tracks the pinned 81-tool catalog
- 3.22 · L258 · F198 · D29 — Issue discovery, creation and modification
- 3.23 · L259 · F198 · D29 — Human-readable identifiers everywhere
- 3.24 · L260 · F198 · D29 — Additive and replacement label operations
- 3.25 · L261 · F198 · D29 — Comment editing and threaded discussions
- 3.26 · L262 · F198 · D29 — Team and workspace discovery
- 3.27 · L263 · F198 · D29 — Statuses, cycles and milestones
- 3.28 · L264 · F198 · D29 — Documents and content patches
- 3.29 · L265 · F198 · D29 — Attachments and uploads
- 3.30 · L266 · F198 · D29 — Templates and saved views
- 3.31 · L267 · F198 · D29 — Notifications
- 3.32 · L268 · F198 · D29 — Status updates
- 3.33 · L269 · F198 · D29 — Releases
- 3.34 · L270 · F198 · D29 — Reviews and review criteria
- 3.35 · L271 · F198 · D29 — Agent skills and documentation
- 3.36 · L272 · F198 · D29 — Permission-sensitive sharing
- 3.37 · L273 · F198 · D29 — Every tool goes through the shared services
- 3.38 · L279 · F199 · D30 — Two payload formats, `verk` and `linear`
- 3.39 · L280 · F199 — `Linear-Delivery`, `Linear-Event`, `Linear-Signature`, `Linear-Timestamp`
- 3.40 · L281 · F199 · D30 — Actor identity
- 3.41 · L282 · F199 · D30 — Resource-specific payloads with previous values
- 3.42 · L283 · F199 · D30 — Organization and webhook identifiers
- 3.43 · L284 · F199 — Resource subscriptions
- 3.44 · L285 · F199 · D30 — Signed delivery and replay protection
- 3.45 · L286 · F199 · D30 — Retry schedule and delivery diagnostics (AT-12)
- 3.46 · L287 · F199 · V01 — Exit gate: captured workflows, denials and replays pass

**4 — Complete issue management and daily experience**

- 4.01 · L299 · F200 · D14 — Team and template selection
- 4.02 · L300 · F200 · D14 — Rich descriptions
- 4.03 · L301 · F200 · D14 — Property popovers
- 4.04 · L302 · F200 · D14 — Labels and label groups
- 4.05 · L303 · F200 · D14 — Parent issues and sub-issues
- 4.06 · L304 · F200 · D14 — Cycles, projects and milestones
- 4.07 · L305 · F200 · D14 — Attachments and image paste
- 4.08 · L306 · F200 · D14 — Automatic drafts
- 4.09 · L307 · F200 · D14 — Create more
- 4.10 · L308 · F200 · D14 — Keyboard submission
- 4.11 · L309 · F200 — Recurring issues
- 4.12 · L310 · F200 · D14 — Offline creation and recovery
- 4.13 · L316 · F201 · D15 — Breadcrumb navigation
- 4.14 · L317 · F201 · D15 — Previous and next issue
- 4.15 · L318 · F201 · D15 — Editable issue properties
- 4.16 · L319 · F201 · D15 — Rich description editing
- 4.17 · L320 · F201 · D15 — One activity and discussion feed
- 4.18 · L321 · F201 · D15 — Threaded comments and reactions
- 4.19 · L322 · F201 · D15 — File previews
- 4.20 · L323 · F201 · D15 — Subscriber management
- 4.21 · L324 · F201 · D15 — Related and blocking issues
- 4.22 · L325 · F201 · D15 — Parent and sub-issue hierarchy
- 4.23 · L326 · F201 · D15 — Linked pull requests and commits
- 4.24 · L327 · F201 · D15 — Move between teams
- 4.25 · L328 · F201 · D15 — Duplicate, convert, archive, delete, restore
- 4.26 · L329 · F201 · D15 — Copy identifier, URL, branch, Markdown reference
- 4.27 · L330 · F201 · D14 — TipTap capabilities extracted from the knowledge editor; Markdown and offline kept
- 4.28 · L336 · F202 · D17 — Virtualized rendering (ADR 0025)
- 4.29 · L337 · F202 · D17 — Multi-selection and range selection
- 4.30 · L338 · F202 · D17 — Bulk actions and contextual menus
- 4.31 · L339 · F202 · D16 — Nested filter groups
- 4.32 · L340 · F202 · D16 — Several filter values and operators
- 4.33 · L341 · F202 · D16 — Saved filters and shared views (AT-15)
- 4.34 · L342 · F202 · D16 — Grouping and subgrouping
- 4.35 · L343 · F202 · D16 — Board swimlanes
- 4.36 · L344 · F202 · D16 — Column and property visibility
- 4.37 · L345 · F202 · D16 — Completed-issue windows
- 4.38 · L346 · F202 · D16 — Empty-group preferences
- 4.39 · L347 · F202 · D16 — Personal and team defaults
- 4.40 · L348 · F202 · D16 — Table and timeline layouts
- 4.41 · L349 · F202 · D17 — Keyboard navigation and movement (AT-16)
- 4.42 · L350 · F202 · D17 — Board cancellation, off-board drops, conflict recovery, queued updates kept
- 4.43 · L356 · F203 · D17 — One shortcut registry, two keymaps (ADR 0023)
- 4.44 · L357 · F203 · D17 — `Ctrl/Cmd+K`, `C`, `F`, `J`/`K`, `X`, `Space`, `S`/`P`/`A`
- 4.45 · L358 · F203 · D17 — `G I`, `G M`, `G B`, `G R` (Reviews), `G X` (Archives)
- 4.46 · L359 · F203 · D17 — `Shift+S`, `Alt+C`, `Alt+V`
- 4.47 · L360 · F203 · D17 — Classic `M` board pickup kept; an accessible equivalent in the Linear map
- 4.48 · L361 · F203 · V03 — Every shortcut checked against the capture, Windows and macOS
- 4.49 · L362 · F203 · V03 — Exit gate: the daily journeys, unaided

**5 — Personal productivity, collaboration and planning**

- 5.01 · L374 · F204 · D18 — Priority and standard inbox
- 5.02 · L375 · F204 · D18 — Read and unread management
- 5.03 · L376 · F204 · D18 — Snooze and automatic resurfacing
- 5.04 · L377 · F204 — Reminders
- 5.05 · L378 · F204 · D18 — Notification grouping
- 5.06 · L379 · F204 · D18 — Assignment and subscription triggers
- 5.07 · L380 · F204 · D18 — Mention notifications
- 5.08 · L381 · F204 · D18 — Inbox keyboard actions
- 5.09 · L382 · F204 · D18 — Contextual issue editing from the inbox
- 5.10 · L383 · F204 · D18 — Email, browser and device preferences
- 5.11 · L389 · F205 — Assigned, Created, Subscribed and Activity, workspace-wide and permission-aware
- 5.12 · L390 · F205 · D16 — Each tab keeps its own filters, layout and display settings
- 5.13 · L396 · F206 · D19 — Team-level enablement
- 5.14 · L397 · F206 · D19 — Triage ownership and responsibility schedules
- 5.15 · L398 · F206 · D19 — Assignment and routing rules
- 5.16 · L399 · F206 · D19 — Accept, decline, duplicate, snooze
- 5.17 · L400 · F206 · D19 — Wake-up after relevant new activity
- 5.18 · L401 · F206 · D19 — Required-property rules
- 5.19 · L402 · F206 · D19 — SLA-based prioritization
- 5.20 · L403 · F206 · D37 — Optional AI suggestions
- 5.21 · L409 · F207 · D20 — Configurable schedules: start weekday, timezone
- 5.22 · L410 · F207 · D20 — Upcoming cycle generation
- 5.23 · L411 · F207 · D20 — Cooldown periods
- 5.24 · L412 · F207 · D20 — Automatic assignment rules
- 5.25 · L413 · F207 · D20 — Carryover and rollover (AT-14)
- 5.26 · L414 · F207 · D20 — Capacity planning
- 5.27 · L415 · F207 · D20 — Historical scope changes
- 5.28 · L416 · F207 · D20 — Burndown and completion analysis
- 5.29 · L417 · F207 · D20 — Paused cycles and exceptional dates
- 5.30 · L423 · F208 · D21 — Multi-team projects under several initiatives
- 5.31 · L424 · F208 · D06 — Project lifecycle and custom statuses
- 5.32 · L425 · F208 · D21 — Milestones and target dates
- 5.33 · L426 · F208 · D21 — Project dependencies
- 5.34 · L427 · F208 · D21 — Project health
- 5.35 · L428 · F208 · D21 — Progress calculations
- 5.36 · L429 · F208 · D21 — Project and initiative updates
- 5.37 · L430 · F208 · D21 — Nested initiatives
- 5.38 · L431 · F208 · D21 — Portfolio views
- 5.39 · L432 · F208 · D21 — Roadmap and timeline editing
- 5.40 · L433 · F208 · D22 — Update reminders
- 5.41 · L434 · F208 · D22 — Subscription and Pulse distribution
- 5.42 · L440 · F209 · D23 — Personal, team, workspace, project and initiative documents
- 5.43 · L441 · F209 · D23 — Nested pages
- 5.44 · L442 · F209 · D23 — Collaborative editing
- 5.45 · L443 · F209 · D23 — Comments and inline discussions
- 5.46 · L444 · F209 · D23 — Revisions and restoration
- 5.47 · L445 · F209 · D23 — Sharing and access control
- 5.48 · L446 · F209 · D23 — Document templates
- 5.49 · L447 · F209 · D23 — Embeds, attachments and cross-references
- 5.50 · L448 · F209 · D23 — Export and printing
- 5.51 · L449 · F209 · D23 — Verk-specific knowledge complexity kept out of standard documents
- 5.52 · L450 · F209 · V03 — Exit gate: results match the reference

**6 — Business features, analytics and the integration ecosystem**

- 6.01 · L462 · F210 · D24 — Customer organizations and contacts
- 6.02 · L463 · F210 · D24 — Tier and revenue attributes
- 6.03 · L464 · F210 · D24 — Customer links to issues and projects
- 6.04 · L465 · F210 · D24 — Request history and priority
- 6.05 · L466 · F210 · D24 — Demand aggregation
- 6.06 · L467 · F210 · D24 — Customer-impact filtering
- 6.07 · L468 · F210 · D24 — Customer-facing progress updates
- 6.08 · L474 · F211 · D25 — Continuous and scheduled pipelines
- 6.09 · L475 · F211 · D25 — Pipeline stages
- 6.10 · L476 · F211 · D25 — Release ownership
- 6.11 · L477 · F211 · D25 — Commit and issue attribution
- 6.12 · L478 · F211 · D25 — Issue-based release tracking
- 6.13 · L479 · F211 · D25 — Release notes
- 6.14 · L480 · F211 · D25 — Release history
- 6.15 · L481 · F211 · D25 — Deployment integration
- 6.16 · L487 · F212 · D26 — Interactive charts
- 6.17 · L488 · F212 · D26 — Custom metrics
- 6.18 · L489 · F212 · D26 — Saved reports
- 6.19 · L490 · F212 · D26 — Shared dashboards
- 6.20 · L491 · F212 · D26 — Historical snapshots
- 6.21 · L492 · F212 · D26 — Cycle time and lead time
- 6.22 · L493 · F212 · D26 — Throughput
- 6.23 · L494 · F212 · D26 — Workload and estimate distribution
- 6.24 · L495 · F212 · D26 — SLA compliance
- 6.25 · L496 · F212 · D26 — Project and initiative progress
- 6.26 · L497 · F212 · D26 — Customer demand
- 6.27 · L498 · F212 · D26 — Scheduled report delivery
- 6.28 · L499 · F212 · D26 — Every metric defined by time boundaries, exclusions, transitions and aggregation, and verified independently
- 6.29 · L505 · F213 · D27 — Trigger, condition and action configuration
- 6.30 · L506 · F213 · D27 — Nested conditions
- 6.31 · L507 · F213 · D27 — Scheduled execution
- 6.32 · L508 · F213 · D27 — Issue, project and cycle transitions
- 6.33 · L509 · F213 · D27 — Notification and integration actions
- 6.34 · L510 · F213 · D27 — Rule priorities
- 6.35 · L511 · F213 · D27 — Execution history
- 6.36 · L512 · F213 · D27 — Dry runs
- 6.37 · L513 · F213 · D27 — Loop prevention
- 6.38 · L514 · F213 · D27 — Idempotency and failure recovery
- 6.39 · L515 · F213 — Synchronous automations and handler ordering preserved
- 6.40 · L521 · F214 · D33 — P0 where used: GitHub, GitLab, Slack, email, webhooks (AT-17)
- 6.41 · L522 · F214 · D33 — P1: Sentry, Jira, Microsoft Teams, support systems
- 6.42 · L523 · F214 · D33 — P2: calendar, design tools, document services, marketplace
- 6.43 · L524 · F214 · D33 — Every connector: configuration, auth lifecycle, permission changes, diagnostics, retries, disconnect, recovery
- 6.44 · L525 · F214 · V03 — Exit gate: active integrations run without Linear

**7 — Navigation, administration and the production web release**

- 7.01 · L537 · F215 · D12 — `/{workspace}/issue/{identifier}/{slug}`
- 7.02 · L538 · F215 · D12 — `/{workspace}/team/{key}/all`, `/active`, `/backlog`, `/triage`
- 7.03 · L539 · F215 · D12 — `/{workspace}/inbox`, `/{workspace}/my-issues/{tab}`
- 7.04 · L540 · F215 · D12 — `/{workspace}/project/{slug-id}`, `/cycle/{id}`, `/view/{slug-id}`, `/document/{slug-id}`
- 7.05 · L541 · F215 · D12 — `/{workspace}/settings`
- 7.06 · L542 · F215 · D12 — Identifiers, aliases, fragments and query parameters preserved (AT-06)
- 7.07 · L543 · F215 · D12 — Verk routes keep working through the transition, then redirect
- 7.08 · L544 · F215 · D12 — Links on Linear's own domain: rewriting, managed handling or temporary access
- 7.09 · L550 · F216 · D31 — Workspace and team administration
- 7.10 · L551 · F216 · D31 — Invitations and membership approval
- 7.11 · L552 · F216 · D04 — Private-team management
- 7.12 · L553 · F216 · D04 — Guest permissions (AT-13)
- 7.13 · L554 · F216 · D31 — Domain restrictions
- 7.14 · L555 · F216 · D31 — Sessions and device management
- 7.15 · L556 · F216 · D13 — OAuth applications
- 7.16 · L557 · F216 · D13 — Personal, workspace and service-account credentials
- 7.17 · L558 · F216 · D31 — SAML and SCIM
- 7.18 · L559 · F216 · D31 — Audit logs
- 7.19 · L560 · F216 · D31 — Security settings
- 7.20 · L561 · F216 · D11 — Data retention
- 7.21 · L562 · F216 · D11 — Backup and restore
- 7.22 · L563 · F216 · D11 — Migration history
- 7.23 · L564 · F216 · D31 — Integration diagnostics
- 7.24 · L565 · F216 · D31 — System health and background jobs
- 7.25 · L571 · F217 · D12 — Navigation and sidebar behavior
- 7.26 · L572 · F217 · D17 — Compact issue rows
- 7.27 · L573 · F217 · D17 — Predictable popovers
- 7.28 · L574 · F217 · D17 — Consistent typography
- 7.29 · L575 · F217 · D17 — Accessible focus indicators
- 7.30 · L576 · F217 · D17 — Responsive properties and dialogs
- 7.31 · L577 · F217 · D17 — Light and dark themes
- 7.32 · L578 · F217 · D17 — Loading, empty, offline, permission and error states
- 7.33 · L579 · F217 — Semantic colors, radius and elevation only
- 7.34 · L585 · F218 · V03 — Qualified: P0 blockers closed, required workflows pass, integrations verified, no permission discrepancy, budgets met, backup and rollback shown, out-of-scope work documented
- 7.35 · L586 · F218 · V03 — Exit gate: a web-first production replacement

**8 — Asks, Reviews and the integration platform**

- 8.01 · L598 · F219 · D34 — Request forms and templates
- 8.02 · L599 · F219 · D34 — Public and authenticated submission portals
- 8.03 · L600 · F219 · D34 — Slack and email submission
- 8.04 · L601 · F219 · D34 — Customer and internal requester identities
- 8.05 · L602 · F219 · D34 — Configurable routing
- 8.06 · L603 · F219 · D34 — Triage and SLA rules
- 8.07 · L604 · F219 · D34 — Request discussions
- 8.08 · L605 · F219 · D34 — Progress notifications
- 8.09 · L606 · F219 · D34 — Approval flows
- 8.10 · L607 · F219 · D34 — Requester-accessible status pages
- 8.11 · L608 · F219 · D34 — Administrative controls and audit history
- 8.12 · L614 · F220 · D35 — Pull request discovery
- 8.13 · L615 · F220 · D35 — Repository authorization
- 8.14 · L616 · F220 · D35 — Review inbox
- 8.15 · L617 · F220 · D35 — Diff visualization
- 8.16 · L618 · F220 · D35 — File navigation
- 8.17 · L619 · F220 · D35 — Threaded review comments
- 8.18 · L620 · F220 · D35 — CI status
- 8.19 · L621 · F220 · D35 — Reviewer assignment
- 8.20 · L622 · F220 · D35 — Review criteria
- 8.21 · L623 · F220 · D35 — Approval and change-request workflows
- 8.22 · L624 · F220 · D35 — Issue linking
- 8.23 · L625 · F220 · D35 — Merge eligibility
- 8.24 · L626 · F220 · D35 — Review history
- 8.25 · L627 · F220 · D35 — The Git provider stays authoritative for access and merges
- 8.26 · L633 · F221 · D32 — OAuth application registration (ADR 0019)
- 8.27 · L634 · F221 · D32 — Scoped permissions
- 8.28 · L635 · F221 · D32 — Integration manifests
- 8.29 · L636 · F221 · D32 — Outbound events
- 8.30 · L637 · F221 · D32 — Supported extension points
- 8.31 · L638 · F221 · D32 — Developer documentation
- 8.32 · L639 · F221 · D32 — Locally managed integration catalog
- 8.33 · L640 · F221 · D32 — Health monitoring and revocation
- 8.34 · L641 · F221 · V03 — Exit gate

**9 — AI and the autonomous development platform**

- 9.01 · L653 · F222 · D36 — Provider-independent gateway for cloud and local models
- 9.02 · L654 · F222 · D36 — Natural-language issue search
- 9.03 · L655 · F222 · D36 — Natural-language filters
- 9.04 · L656 · F222 · D36 — Summaries
- 9.05 · L657 · F222 · D37 — Duplicate suggestions
- 9.06 · L658 · F222 · D37 — Triage recommendations
- 9.07 · L659 · F222 · D36 — Issue drafting
- 9.08 · L660 · F222 · D36 — Project updates
- 9.09 · L661 · F222 · D36 — Document assistance
- 9.10 · L662 · F222 · D36 — Workspace question answering
- 9.11 · L663 · F222 · D36 — Permission-aware retrieval
- 9.12 · L664 · F222 · D36 — Suggested automations
- 9.13 · L665 · F222 · D36 — Spending and usage limits
- 9.14 · L666 · F222 · D36 — Each capability configurable; tracking and planning work with no AI credentials
- 9.15 · L672 · F223 · D38 — Delegation to result on the claim, heartbeat and result lifecycle
- 9.16 · L673 · F223 · D38 — Disposable execution environments
- 9.17 · L674 · F223 · D38 — Repository allowlists
- 9.18 · L675 · F223 · D38 — Per-task credentials with least privilege
- 9.19 · L676 · F223 · D38 — Restricted network access
- 9.20 · L677 · F223 · D38 — Time, resource and spending limits
- 9.21 · L678 · F223 · D38 — Execution cancellation
- 9.22 · L679 · F223 · D38 — Redacted logs
- 9.23 · L680 · F223 · D38 — Human review required; an agent never merges or deploys (AT-18)
- 9.24 · L681 · F223 · D38 — Complete audit history
- 9.25 · L682 · F223 · D38 — Administrator emergency disablement
- 9.26 · L688 · F224 · D39 — Eligible pull requests analyzed against administrator-defined criteria
- 9.27 · L689 · F224 · D39 — Actionable findings that reference the issue's requirements
- 9.28 · L690 · F224 · D39 — Suggested tests and improvements
- 9.29 · L691 · F224 · D39 — Human dismissal and resolution
- 9.30 · L692 · F224 · D39 — Review history and attribution kept
- 9.31 · L693 · F225 · D39 — Installation, skills, delegation, progress, results, approvals and lifecycle over API and MCP
- 9.32 · L694 · F225 · V03 — Exit gate

**10 — Desktop and mobile applications**

- 10.01 · L706 · F226 · D41 — Tauri desktop for Windows, macOS and Linux; supersedes ADR 0002
- 10.02 · L707 · F227 · D42 — Capacitor for Android and iOS
- 10.03 · L708 · F226 — The browser app and the installable PWA, kept
- 10.04 · L714 · F226 · D41 — Workspace server selection
- 10.05 · L715 · F226 · D41 — Secure authentication
- 10.06 · L716 · F226 · D41 — Native notifications
- 10.07 · L717 · F226 · D41 — Deep links
- 10.08 · L718 · F226 · D41 — Keyboard integration
- 10.09 · L719 · F226 · D41 — Application menus
- 10.10 · L720 · F226 · D41 — Multiple windows
- 10.11 · L721 · F226 · D41 — File handling
- 10.12 · L722 · F226 · D41 — Offline caching and synchronization
- 10.13 · L723 · F226 · D41 — Signed updates
- 10.14 · L724 · F226 · D41 — Crash diagnostics
- 10.15 · L730 · F227 · D42 — Responsive navigation
- 10.16 · L731 · F227 · D42 — Touch-optimized issue editing
- 10.17 · L732 · F227 · D42 — Quick issue creation
- 10.18 · L733 · F227 · D42 — Camera and file attachments
- 10.19 · L734 · F227 · D42 — Share to Verk
- 10.20 · L735 · F227 · D42 — Push notifications
- 10.21 · L736 · F227 · D42 — Deep links
- 10.22 · L737 · F227 · D42 — Offline drafts and queued edits
- 10.23 · L738 · F227 · D42 — Secure session storage
- 10.24 · L739 · F227 · D42 — Background synchronization within platform limits
- 10.25 · L745 · F226 · D40 — Native adapters kept apart from the shared web app; one domain implementation
- 10.26 · L746 · F226 · V04 — Signing and distribution: accounts, certificates, approvals
- 10.27 · L747 · F226 · V04 — Exit gate

**11 — Enterprise hardening and final certification**

- 11.01 · L757 · F228 · D43 — Multi-workspace isolation
- 11.02 · L758 · F228 · D43 — Large-workspace performance
- 11.03 · L759 · F228 · D43 — High-volume job processing
- 11.04 · L760 · F228 · D43 — Indexing and query optimization
- 11.05 · L761 · F228 · D43 — Horizontal application scaling
- 11.06 · L762 · F228 · D11 — Storage lifecycle management
- 11.07 · L763 · F228 · D11 — Backup automation
- 11.08 · L764 · F228 · D11 — Disaster recovery
- 11.09 · L765 · F228 · D43 — Monitoring and alerting
- 11.10 · L766 · F228 · V04 — Security review
- 11.11 · L767 · F228 · V04 — Accessibility validation
- 11.12 · L768 · F228 · D43 — Internationalization readiness
- 11.13 · L769 · F228 · D43 — Version upgrades
- 11.14 · L770 · F228 · D45 — Compatibility migration documentation
- 11.15 · L771 · F228 · D45 — Operator and developer manuals
- 11.16 · L772 · F229 · D43 — Optional entitlement, usage accounting and administration interfaces
- 11.17 · L773 · F229 — Self-hosted Verk needs no vendor billing infrastructure
- 11.18 · L774 · F228 · V05 — Exit gate

**Q — Engineering execution and quality assurance**

- Q.01 · L786 · F171 · D01 — Contracts approved before backend and frontend run in parallel
- Q.02 · L787 · F171 · D01 — Two-week iterations, each a testable increment and an updated parity inventory
- Q.03 · L788 · F171 — The twelve engineering rules hold on every change
- Q.04 · L794 · F171 — Unit: domain rules, conversions, transitions, calculations
- Q.05 · L795 · F171 · V01 — Integration: services, persistence, permissions, events, storage
- Q.06 · L796 · F171 · V01 — Contract: GraphQL SDK, MCP, REST, OAuth, webhooks
- Q.07 · L797 · F171 · V02 — Migration: object graph, historical fidelity, reconciliation
- Q.08 · L798 · F171 · V03 — Browser: journeys, keyboard, responsive
- Q.09 · L799 · F171 · V03 — Visual: reference screenshots, themes, dialogs, layout
- Q.10 · L800 · F171 · V03 — Offline: queued operations, retries, conflicts, recovery
- Q.11 · L801 · F171 · V04 — Performance: large datasets, latency, background processing
- Q.12 · L802 · F171 · V04 — Security: permission boundaries, revocation, tenant isolation, files
- Q.13 · L803 · F171 · V04 — Native: device integration, authentication, signed updates
- Q.14 · L804 · F171 · V05 — Disaster recovery: restoration, rollback, upgrade recovery
- Q.15 · L812 · F009 · V02 — Import RUP-1: identifier, body, timestamps, state and inline image retained
- Q.16 · L813 · F009 · V02 — Import the same workspace twice: zero duplicate records
- Q.17 · L814 · F009 · V02 — Interrupt a migration during child processing: complete recovery
- Q.18 · L815 · F009 · V02 — Import an archived issue older than 30 days: it stays archived
- Q.19 · L816 · F009 · V02 — Delete and restore an issue: content and relationships recovered
- Q.20 · L817 · F009 · V03 — Rename a team identifier: historical links still open
- Q.21 · L818 · F009 · V03 — Move an issue between custom columns: the state survives sync
- Q.22 · L819 · F009 · V03 — Edit an issue offline: it syncs after reconnecting
- Q.23 · L820 · F009 · V03 — Concurrent conflicting edits: controlled resolution
- Q.24 · L821 · F009 · V01 — The Linear SDK against Verk: captured operations succeed
- Q.25 · L822 · F009 · V01 — A Linear MCP-compatible client: equivalent behavior
- Q.26 · L823 · F009 · V01 — Retry a webhook delivery: one business effect downstream
- Q.27 · L824 · F009 · V04 — A guest reaches for private content: denied everywhere
- Q.28 · L825 · F009 · V03 — A complete cycle rollover: eligible issues move once
- Q.29 · L826 · F009 · V03 — Save and reopen an advanced view: identical
- Q.30 · L827 · F009 · V03 — A complete keyboard journey: right actions, focus restored
- Q.31 · L828 · F009 · V03 — An issue through Slack or email: one, correctly attributed
- Q.32 · L829 · F009 · V03 — Delegate coding work: a reviewed pull request, a recorded result
- Q.33 · L830 · F009 · V02 — Restore an infrastructure backup: reconciled database and storage
- Q.34 · L831 · F009 · V05 — Roll back after production edits: every accepted change accounted for
- Q.35 · L837 · F166 · V04 — Budgets ratified against measured hardware
- Q.36 · L838 · F166 · D43 — Cached interaction response ≤ 100 ms
- Q.37 · L839 · F166 · D43 — Issue-list API p95 ≤ 500 ms
- Q.38 · L840 · F166 · D43 — Search API p95 ≤ 750 ms
- Q.39 · L841 · F166 · D43 — Standard write API p95 ≤ 750 ms
- Q.40 · L842 · F166 · D43 — Real-time update propagation p95 ≤ 2 s
- Q.41 · L843 · F166 · D43 — A 10,000-issue virtualized list
- Q.42 · L844 · F166 · D43 — A 100,000-issue rehearsal workspace
- Q.43 · L845 · F166 · V04 — Lighthouse accessibility ≥ 95
- Q.44 · L846 · F166 · V04 — Text contrast ≥ 4.5:1 in both themes
- Q.45 · L847 · F166 · V04 — Zero unresolved migration discrepancies
- Q.46 · L848 · F166 · V04 — Zero unauthorized data exposure
- Q.47 · L849 · F166 · V04 — Zero duplicate migration records
- Q.48 · L850 · F166 · V04 — Zero critical workflow regressions
- Q.49 · L856 · F171 · V01 — CI runs every gate and the contract, migration and Playwright suites
- Q.50 · L857 · F171 · V03 — Chrome DevTools verifies everything visible; no milestone on mocked tests alone
- Q.51 · L858 · F171 — Generated fixtures only; the application database is never seeded (ADR 0016)
- Q.52 · L859 · F171 — Master implementation roadmap
- Q.53 · L860 · F171 · V05 — Feature parity matrix
- Q.54 · L861 · F171 · D45 — Architecture decision records
- Q.55 · L862 · F171 · D45 — Migration and reconciliation specification
- Q.56 · L863 · F171 · D45 — API compatibility inventory
- Q.57 · L864 · F171 · D45 — MCP tool compatibility matrix
- Q.58 · L865 · F171 · V05 — Acceptance-test catalog
- Q.59 · L866 · F171 · D45 — Integration configuration guides
- Q.60 · L867 · F171 · D45 — Security and permission matrix
- Q.61 · L868 · F171 · V04 — Performance benchmark report
- Q.62 · L869 · F171 · D45 — Backup and disaster recovery runbook
- Q.63 · L870 · F171 · D45 — Operator deployment guide
- Q.64 · L871 · F171 · D45 — End-user migration guide
- Q.65 · L872 · F171 · D45 — Release notes and known limitations

**R — Migration, rollout and final acceptance**

- R.01 · L884 · F184 · D03 — Four environments: development, integration, staging, production
- R.02 · L885 · F184 · D03 — Reversible controls, additive changes, rollback to the previous release
- R.03 · L886 · F184 · V02 — Rehearsal one, data integrity: capture, manifest, import, reconcile, repeat, recover from interruption
- R.04 · L887 · F184 · V05 — Rehearsal two, operational transition: ongoing changes, freeze, delta, switch destinations, workflows, rollback, recovery time
- R.05 · L893 · F184 · D44 — Before the freeze: a cutover lead, snapshot time and high-water mark, counts by type, mappings, hashes; target backup with a proven restore; a shadow copy with outbound effects off
- R.06 · L894 · F184 · D44 — Final synchronization: Linear the only writer, offline work drained, an overlapping delta, an independent second read
- R.07 · L895 · F184 · D44 — The switch: read-only validation, each client and integration repointed once, every accepted write journaled
- R.08 · L896 · F184 · D44 — A write freeze of 30 minutes or less, or the switch is aborted
- R.09 · L897 · F184 · D44 — Rollback before Verk accepts writes: destinations restored, work continues in Linear
- R.10 · L898 · F184 · D44 — Rollback after Verk accepts writes: freeze, outbound effects off, snapshots, the cutover journal replayed, both sides verified (AT-20)
- R.11 · L899 · F184 · D44 — Documented recovery for a change that cannot be replayed
- R.12 · L900 · F184 · R01 — The source workspace kept through stabilization, 30 days
- R.13 · L906 · F184 · V05 — All approved parity requirements implemented
- R.14 · L907 · F184 · V05 — All 22 audit gaps resolved or explicitly accounted for
- R.15 · L908 · F184 · V05 — All supported Linear GraphQL operations verified
- R.16 · L909 · F184 · V05 — All supported MCP tool contracts verified
- R.17 · L910 · F184 · V05 — All required webhooks and integrations verified
- R.18 · L911 · F184 · V05 — The complete historical migration reconciled
- R.19 · L912 · F184 · V05 — Files accessible without Linear
- R.20 · L913 · F184 · V05 — No unresolved identity or permission discrepancy
- R.21 · L914 · F184 · V05 — Keyboard shortcuts and daily workflows verified
- R.22 · L915 · F184 · V05 — Desktop and mobile applications certified
- R.23 · L916 · F184 · V05 — AI and coding-agent controls verified
- R.24 · L917 · F184 · V05 — Accessibility and performance gates passed
- R.25 · L918 · F184 · V05 — Security review completed
- R.26 · L919 · F184 · V05 — Database and object-storage restoration demonstrated
- R.27 · L920 · F184 · V05 — Two successful migration rehearsals
- R.28 · L921 · F184 · V05 — Rollback after new writes demonstrated
- R.29 · L922 · F184 · V05 — Administrator and user documentation complete
- R.30 · L923 · F184 · R01 — No required production dependency on Linear remains
- R.31 · L924 · F184 · R01 — Final operational acceptance recorded

**G — Repository governance**

- G.01 · L934 · F003 — The plans consolidated into one authoritative roadmap
- G.02 · L935 · F003 — The audit findings and the 27-item checklist retained, outside version control
- G.03 · L936 · F003 · V01 — The parity matrix updated with independently verified evidence
- G.04 · L937 · F003 · D01 — An ADR superseding PWA-only ([0002](../decisions/0002-pwa-only-no-native-shells.md))
- G.05 · L938 · F003 · D01 — An ADR superseding the exclusions of Asks, Reviews, native apps and coding agents
- G.06 · L939 · F003 — Accepted decisions kept: additive migrations, shared services, offline sync, workflow identity, storage
- G.07 · L940 · F003 · D01 — Uncommitted work preserved and brought in through reviewed changes
- G.08 · L941 · F003 — Captures and migration evidence stay outside version control
- G.09 · L942 · F003 — The local origin stays `http://localhost:23817`

</details>

## 4. Verification Results

**Environment.** Windows, Rust and Cargo 1.97.1, Bun 1.4.5, Node v26.13.1, Python 3.14 with SQLite 3.50.4. Dependencies were present. No install, migration of user data, dependency change, deployment or service credential was needed. The clean pre-report check is important because `scripts/check-release-readiness.mts:13-32` independently rejects a dirty tree.

| Check run from repository root unless stated | Observed outcome |
| --- | --- |
| `git status --short`, `git log -10 --oneline`, `git rev-parse 'v0.1.0-reference^{}'` | Initially clean. HEAD 16773e3. Annotated reference resolves to aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e. |
| `cargo fmt --all -- --check` | Pass, exit 0. |
| `cargo clippy --locked --workspace --exclude verk-desktop --all-targets -- -D warnings` | Pass, exit 0 with Cargo offline. |
| `cargo test --locked --workspace --exclude verk-desktop --no-fail-fast` | Pass. Recounted with `cargo test --locked --offline --workspace --exclude verk-desktop --quiet`. **104 passed, 0 failed**. |
| `cargo build --locked --offline -p verk-cli` | Pass, debug binary built. |
| `cargo check --locked -p verk-desktop` and `cargo test --locked -p verk-desktop` | Pass with Cargo offline, 2 library and 6 native contract tests. Includes path resolution, MCP config merge, links, staged restore and updater URL selection. |
| `cargo run --locked --offline --quiet -p verk-cli -- export-types --check` | Pass, both generated copies match. See `crates/cli/src/main.rs:157-179`. |
| `bun run --cwd ui lint` and `bun run --cwd ui typecheck` | Both exit 0. ESLint covers src, e2e and named configs. TypeScript runs without emitting. |
| `bun run --cwd ui test --no-cache` | Pass, 4 Vitest tests in 2 files. |
| From ui, `node --input-type=module -e "import {build} from 'vite'; let b=await build({build:{write:false}}); console.log('in-memory outputs',b.output.length)"` | Pass. Vite 6.4.6 transformed 130 modules and rendered 29 outputs in memory. Type check above and this invocation cover the two build steps. No disk bundle or installer was produced. |
| `bun run --cwd sdk typecheck` and `bun run --cwd sdk test` | Both pass. 51 tests across 3 files, 317 assertions. |
| `bun run --cwd extensions/vscode test` | Pass, 3 tests covering origin restrictions, secret migration and issue creation/opening. |
| `node --check site/app.js` | Pass, syntax only. No live CDN or release retrieval. |
| `bun run check:status-plan` | Passed before and after reclassification. Final output includes **229 audit rows, 111 non-Done, 55 tasks, 18 gaps, 952 parity rows**. It checks links and counts, not delivery. |
| `bun scripts/generate-parity-ledger.mts --self-test` | Pass, 8 rejection paths and valid decision fixtures. |
| `bun run contracts:check` | **Fail, exit 1.** All 39 SDK methods had manifest entries. The nested `bun scripts/generate-parity-ledger.mts --check` stopped at EVIDENCE-SPA-ROUTES, `scripts/generate-parity-ledger.mts:178`. The Rust contract suites and generated types were also checked separately. |
| `bun run release:check` | **Fail, exit 1, 963 findings on the clean checkout.** One generator rejection, ten outdated catalog references and 952 row references to earlier evidence account for the total. |
| `bun scripts/desktop-smoke.mts --matrix` and `bun scripts/verify-desktop-artifacts.mts --help` | Both commands printed their definitions. Three operating systems, five package formats and five journeys. Neither command runs an installer. |
| `cargo tree --locked --offline -e features -i keyring` | Shows keyring v3.6.3 default only. On Windows the cached source selects mock at `keyring-3.6.3/src/lib.rs:293-298`. The backend declares EntryOnly in `src/mock.rs:228-229`. F055 follows this path through application initialization. |
| Python in-memory migration, name comparison and SQL preparation | Both SQL migrations apply. The 139 tagged model names match. For 826 raw SQL candidates, SQLite EXPLAIN reported eight errors. Four depend on runtime-created _verk_migrations and three are fragments assembled by query builders. One standalone UPDATE fails, detailed below. |
| `rg`, `git ls-files`, `git diff -U0 774e04d HEAD` and path-specific `git log` | Used to trace current symbols and tests, relocate line references and separate old claims from recent code. See the comparison below and Section 8. |

**170 tests passed** across Rust core, native, UI units, SDK and extension, counted once. A passing suite establishes its specific assertions. It cannot certify every row assigned to a catalog entry.

### Confirmed failures that green tests miss

- **Data integrity.** The router at `crates/server/src/route_catalog.rs:356` selects `rest_completion.rs:450-458`. The service references two absent columns at `crates/services/src/phase4_completion.rs:613,643`. After loading `crates/db/migrations/0001_initial.sql` and `0002_api_key_scopes.sql` into SQLite memory, preparing the six-parameter UPDATE at line 643 returned `no such column: description`. Table inspection at `0001_initial.sql:357-374` also rules out status. This concerns editing an initiative, separate from publishing an initiative update.
- **Knowledge permissions and revision control.** The team document path enforces capabilities at `crates/services/src/knowledge.rs:194-281,305`. Workspace search, listing and export call the membership check and query documents directly at `phase4_completion.rs:950-1027`. The collaboration writer increments revision without a base comparison at `knowledge.rs:1006-1019`. Its caller ignores persistence errors at `crates/server/src/collab.rs:154-156`. These are code findings. No user data was accessed.
- **Identity.** Local HMAC fixtures at `crates/server/tests/phase4_completion_contract.rs:145-170,275-299,321-346` test the implemented custom exchanges. The passkey UI submits the browser signature and a constant counter, whereas `federated_auth.rs:712-734` checks a custom message. SSO expects an identity payload even though initiation requests an authorization code. The reset service discards its delivery token and the SPA sends password instead of newPassword. The Ask form also loses requesterEmail at the HTTP boundary (F103). See F016, F018, F037 and F136.
- **Trust and release.** All ten catalog entries name `774e04df99b6b817d245ebc73e80f53eea5a86cc`. Release validation compares against the checkout at `scripts/check-release-readiness.mts:108-140`. Publishing in `.github/workflows/release-desktop.yml:236-304` can skip a signed manifest. The updater falls through from a failed signed check to a second installer path at `ui/src/components/AppUpdater.tsx:113-149,197-234`. No signature check appears before that path launches the local installer at `crates/desktop/src/lib.rs:880-914`.

### Checks excluded by the output constraint

The ordinary `bun --cwd ui build` empties and writes `ui/dist` (`ui/vite.config.ts:17-21`). The production build above used the Vite API with output disabled. Playwright, Lighthouse, native packaging and reference replay create test databases, output directories, installers or dependency trees. I did not run those generators, sign packages or contact live identity or migration providers. See `ui/playwright.config.ts:8-30`, `ui/lighthouse.config.cjs:1-28`, `scripts/capture-reference-issue.mts:12-26` and `crates/desktop/tauri.conf.json:29-40`. Existing smoke notes are documentary evidence. The previous CI results, manual accessibility, external provider behavior and signed installation outcomes remain unconfirmed.

## 5. Master Feature Status Table

F numbers follow the [JSON array](project-status.json). The phase column uses the JSON phase. Organization checks also cite P8. Evidence lists implementation and test anchors first, followed by the originating requirement. All paths are relative to the repository, except the explicitly named cached keyring source. A range applies to that file only. An em dash means no missing part identified within that row's stated contract.

- ✅ **Done** — The layers required by this particular feature are connected. For a service/API feature this means the live route, handler and implementation, including persistence where required. Tests and trial features have their own acceptance standard.
- 🔄 **Partial** — Implementation exists but a layer, behavior or required portion of the test is missing.
- ⏳ **Pending** — No implementation located for the specified requirement. Adjacent code shows where the search was made.
- 🛑 **Broken** — A command failed or implementation contradicts the contract. The last column names the observed failure.
- ❓ **Unknown** — A decision requires an observation outside available evidence. The last column identifies the missing observation.

### Desktop phase 0


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F001** Accept the desktop architecture and preserve reference history | 0 | ✅ Done | `Cargo.toml:1-14`<br>`docs/decisions/0028-rust-desktop-rewrite.md:26-50`<br>`README.md:12`<br>**Source** `docs/desktop-plan.md:7` | — |
| **F002** Freeze a runnable tagged comparison baseline | 0 | 🔄 Partial | `scripts/capture-reference-issue.mts:1-40`<br>`docs/status/reference/issue.json:1-39`<br>`docs/status/DEVELOPMENT.md:19-23`<br>`git rev-parse v0.1.0-reference^{} = aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e`<br>`docs/status/audit-scope.json:9-14`<br>**Source** `docs/desktop-plan.md:7` | Tag resolves and an issue fixture exists. A fresh run of the tagged app and its comparison suite was not established here. |

### Desktop phase 1


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F003** Record scope, input files, baseline digest and mobile decision | 1 | ✅ Done | `docs/status/audit-scope.json:1-21`<br>`docs/status/implementation-plan.json:6-18`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:29 (FND-001)` | — |
| **F004** Inventory pages, handlers, actions, tools, jobs, events and both schemas | 1 | 🔄 Partial | `scripts/generate-parity-ledger.mts:1-35`<br>`docs/parity.md:3-21`<br>`docs/status/parity-ledger.json:1-36`<br>`scripts/generate-parity-ledger.mts:335`<br>`docs/status/evidence/catalog.json:1-15`<br>**Source** `docs/desktop-plan.md:43` · `docs/status/IMPLEMENTATION_PLAN.md:73 (FND-003)` · `PLAN.md:32-33` | Inventory and scope classifications exist. No tag-driven extractor and no full verified test mapping accompany the handwritten baseline. |
| **F005** Build and test a deterministic current Axum catalog | 1 | ✅ Done | `crates/server/src/lib.rs:31-39`<br>`crates/server/src/route_catalog.rs:124-317`<br>`crates/server/tests/route_catalog.rs:6-32`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:51 (FND-002)` | — |
| **F006** Pin and validate the licensed external GraphQL fixture | 1 | ✅ Done | `crates/services/tests/linear_contract.rs:11-20`<br>`crates/services/tests/fixtures/linear/README.md:1-20`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:162 (FND-007)` | — |
| **F007** Run component tests under Vitest and jsdom | 1 | ✅ Done | `ui/package.json:9-15`<br>`ui/vitest.config.ts:1-11`<br>`ui/src/App.test.tsx:1`<br>`bun run --cwd ui test --no-cache = 4 passed`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:185 (FND-008)` | — |
| **F008** Start an isolated browser database and exercise onboarding | 1 | ✅ Done | `ui/playwright.config.ts:8-41`<br>`ui/e2e/global.setup.ts:4-17`<br>`ui/e2e/smoke.spec.ts:3`<br>`ui/e2e/helpers.ts:1-30`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:208 (FND-009)` | — |
| **F009** Dual-target HTTP, GraphQL, MCP and browser conformance harness | 1 | 🔄 Partial | `crates/server/tests/surface_parity.rs:181`<br>`crates/server/tests/graphql_contract.rs:56`<br>`crates/server/tests/mcp_contract.rs:119`<br>`ui/e2e/conformance.spec.ts:5-64`<br>`docs/status/DEVELOPMENT.md:17-23`<br>`ui/playwright.config.ts:9-16`<br>**Source** `docs/desktop-plan.md:44-48` · `PLAN.md:34` | One issue journey compares desktop surfaces. A shared sign-in harness running the same corpus against both applications is missing. |
| **F010** Record fixed legacy HTTP requests and responses | 1 | 🔄 Partial | `docs/status/reference/issue.json:1-39`<br>`scripts/capture-reference-issue.mts:125-194`<br>`ui/e2e/conformance.spec.ts:37-64`<br>**Source** `docs/desktop-plan.md:49` · `PLAN.md:35` | Only one retained HTTP journey covers creation, read, edit, invalid credentials and stale revision. Other handlers lack recordings. |
| **F011** Capture every reference page in both themes | 1 | ⏳ Pending | `ui/playwright.config.ts:18-23`<br>`docs/desktop-plan.md:50`<br>`ui/e2e/accessibility.spec.ts:58-70`<br>`git ls-files docs/screenshots = 14 images, 0 under reference/`<br>**Source** `docs/desktop-plan.md:50` | No paired reference corpus for all 99 pages. The 14 loose images lack equivalent coverage. |
| **F012** Validate status coverage and generated contracts in CI | 1 | 🛑 Broken | `scripts/check-status-plan-coverage.mts:23-70`<br>`scripts/check-contract-drift.mts:81-89`<br>`.github/workflows/desktop.yml:17-18`<br>`scripts/check-status-plan-coverage.mts:140-149`<br>`scripts/generate-parity-ledger.mts:178`<br>`docs/status/evidence/catalog.json:1-12`<br>`bun run contracts:check = exit 1, catalog commit mismatch`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:232 (FND-010)` · `docs/status/IMPLEMENTATION_PLAN.md:140 (FND-006)` | The 229-row validator passes independently. Contract drift stops at the stale evidence commit before completing CI. |

### Desktop phase 2


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F013** Prove sign-in, list, create, move and MCP through the actual shell | 2 | ❓ Unknown | `crates/desktop/src/lib.rs:1193-1208`<br>`ui/e2e/smoke.spec.ts:3`<br>`ui/e2e/workspace.spec.ts:31`<br>`crates/server/tests/surface_parity.rs:181`<br>`scripts/desktop-smoke.mts:22-64`<br>**Source** `docs/desktop-plan.md:56` | The shell, browser test and MCP test are separate. No retained combined session through the packaged WebView. |
| **F014** Concurrent application and agent edits | 2 | ✅ Done | `crates/server/tests/hardening.rs:29`<br>`crates/server/tests/hardening.rs:75,100,122-143`<br>`crates/server/tests/surface_parity.rs:181`<br>`crates/server/tests/hardening.rs:29-49`<br>**Source** `docs/desktop-plan.md:60` | — |
| **F015** Windows parser and ranked 100k-issue search | 2 | 🔄 Partial | `crates/domain/src/search.rs:19,75`<br>`crates/server/tests/views_search_contract.rs:201`<br>`crates/server/tests/perf_budget.rs:43`<br>`crates/server/tests/perf_budget.rs:134-156`<br>**Source** `docs/desktop-plan.md:61` | The parser and FTS tests exercise smaller inputs. No 100,000-issue Windows ranking trace or full parser comparison. |
| **F016** WebView and browser passkey registration and login | 2 · P8 | 🛑 Broken | `crates/server/src/route_catalog.rs:337-342`<br>`crates/services/src/federated_auth.rs:473-501,712-734`<br>`ui/src/pages/AuthPages.tsx:225-250`<br>`crates/server/tests/phase4_completion_contract.rs:275-299`<br>**Source** `docs/desktop-plan.md:62` · `docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013)` · `PLAN.md:19 (Phase 8)` | Browser sends an authenticator signature with counter fixed to 1. The service checks a custom HMAC and enforces increasing counters. No browser registration caller found. |
| **F017** Live editing and convergence between two windows | 2 · P8 | 🛑 Broken | `crates/server/src/route_catalog.rs:317`<br>`crates/server/src/collab.rs:134-183`<br>`crates/services/src/knowledge.rs:801`<br>`ui/src/pages/DocsAndCyclesPages.tsx:151`<br>`crates/server/src/collab.rs:89-105,154-156,212-225`<br>`crates/services/src/knowledge.rs:1006-1019`<br>`ui/src/pages/DocsAndCyclesPages.tsx:104-121,378-382`<br>`crates/services/src/knowledge.rs:422-472`<br>**Source** `docs/desktop-plan.md:63` · `PLAN.md:19 (Phase 8)` | The editor ignores binary updates and replaces the whole body on text sync. Socket persistence increments revision without checking the base or updating the search projection. A stale edit can overwrite a concurrent edit. |
| **F018** SAML test IdP login and tamper rejection | 2 · P8 | 🔄 Partial | `crates/server/src/route_catalog.rs:334-336`<br>`crates/services/src/federated_auth.rs:119-205`<br>`crates/server/tests/phase4_completion_contract.rs:145-170`<br>`crates/server/src/rest_completion.rs:161-170`<br>**Source** `docs/desktop-plan.md:64` · `docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013)` · `.kilo/plans/1798207940609-complete-phases-4-7.md:87-95` · `PLAN.md:19 (Phase 8)` | Local signed fixtures exercise tamper rejection. Custom HMAC and string parsing do not demonstrate a real identity provider exchange or standard signed assertion validation. |
| **F019** Clean Windows install, launch and uninstall trial | 2 | ❓ Unknown | `docs/status/evidence/installer-smoke.md:5-13`<br>`scripts/desktop-smoke.mts:22-64`<br>**Source** `docs/desktop-plan.md:65` | The smoke document lists host tests and script options. No clean Windows install, launch and uninstall transcript or artifact identity. |
| **F020** First Vite page visual equivalence | 2 | ⏳ Pending | `ui/playwright.config.ts:18-23`<br>`ui/e2e/accessibility.spec.ts:58-70`<br>`docs/desktop-plan.md:66`<br>`git ls-files docs/screenshots = 14 images, 0 under reference/`<br>**Source** `docs/desktop-plan.md:66` | No paired Vite reference assertion or recorded image diff for even one page in both themes. |
| **F021** Large list, board and activity stress trial | 2 | 🔄 Partial | `crates/server/tests/perf_budget.rs:16,43,79,90`<br>`crates/server/tests/perf_budget.rs:134-156,196-209`<br>**Source** `docs/desktop-plan.md:67` | Small SQLite and HTTP timings exist. No 100k issue / 1M activity fixture, rendered board timing or corresponding memory baseline. |

### Desktop phase 3


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F022** Six-crate Rust workspace and Windows/Linux check definitions | 3 | ✅ Done | `Cargo.toml:1-14`<br>`.github/workflows/desktop.yml:88-104`<br>`crates/server/src/lib.rs:31`<br>`crates/desktop/src/lib.rs:1082`<br>`crates/cli/src/main.rs:81`<br>`.github/workflows/desktop.yml:119-146`<br>**Source** `docs/desktop-plan.md:75` | — |
| **F023** SQLite bootstrap, checksummed migrations, constraints and FTS5 | 3 | ✅ Done | `crates/db/migrations/0001_initial.sql:1`<br>`crates/db/src/pool.rs:119-176`<br>`crates/db/tests/phase3_db.rs:14-58`<br>`crates/db/tests/migration_upgrade.rs:54`<br>**Source** `docs/desktop-plan.md:76` | — |
| **F024** Full equivalence with the old schema | 3 | 🔄 Partial | `crates/db/tests/phase3_db.rs:35-55`<br>`crates/db/tests/migration_upgrade.rs:69`<br>`Tagged Prisma to SQLite model name comparison = 139/139 names`<br>**Source** `docs/desktop-plan.md:76` | All 139 legacy model names match. Migration checks cover selected SQLite fields. No full legacy column, constraint, index and cascade comparison. |
| **F025** Empty first launch and registration bootstrap | 3 | ✅ Done | `crates/db/src/pool.rs:264`<br>`crates/services/src/lib.rs:56-70`<br>`crates/services/src/auth.rs:64`<br>`ui/e2e/global.setup.ts:9-14`<br>**Source** `docs/desktop-user-guide.md:10` | — |
| **F026** Foreign keys, WAL, ten-second wait, readers, serialized immediate writes and rollback | 3 | ✅ Done | `crates/db/src/pool.rs:119-176,219-258`<br>`crates/db/tests/phase3_db.rs:168`<br>`crates/server/tests/hardening.rs:29`<br>**Source** `docs/desktop-plan.md:77` | — |
| **F027** Issue and document revision conflict detection | 3 | ✅ Done | `crates/server/src/rest.rs:471-515`<br>`crates/services/src/issues.rs:724`<br>`crates/services/src/knowledge.rs:422`<br>`crates/server/tests/surface_parity.rs:181`<br>`crates/server/tests/knowledge_contract.rs:20`<br>`crates/services/src/issues.rs:799-814`<br>`crates/server/src/rest.rs:1202`<br>`crates/services/src/knowledge.rs:432-472`<br>`crates/server/src/route_catalog.rs:176,203`<br>`crates/services/src/issues.rs:774-785`<br>**Source** `docs/desktop-plan.md:77` | REST conflicts are handled. The socket path is assessed in F017. |
| **F028** Open and close workflow history on issue transitions | 3 | ✅ Done | `crates/db/src/triggers.rs:10`<br>`crates/services/src/issues.rs:991`<br>`crates/db/tests/phase3_db.rs:194`<br>**Source** `docs/desktop-plan.md:79` | — |
| **F029** Record cycle membership, scope and estimate changes | 3 | ✅ Done | `crates/db/src/triggers.rs:186`<br>`crates/services/src/issues.rs:670,1019`<br>`crates/services/src/planning_extra.rs:229`<br>`crates/db/tests/phase3_db.rs:194`<br>**Source** `docs/desktop-plan.md:80` | — |
| **F030** Reset issue triage clock at queue boundaries | 3 | ✅ Done | `crates/db/src/triggers.rs:457`<br>`crates/services/src/issues.rs:867`<br>`crates/db/tests/phase3_db.rs:194`<br>**Source** `docs/desktop-plan.md:81` | — |
| **F031** Group notifications by thread | 3 | ✅ Done | `crates/db/src/triggers.rs:483`<br>`crates/services/src/customers_inbox.rs:1099,1284`<br>`crates/db/tests/phase3_db.rs:194`<br>**Source** `docs/desktop-plan.md:82` | — |
| **F032** Revoke progress links on target archival or deletion | 3 | ✅ Done | `crates/db/src/triggers.rs:517`<br>`crates/services/src/issues.rs:1084,1136`<br>`crates/services/src/planning.rs:444`<br>`crates/services/src/customers_inbox.rs:321`<br>**Source** `docs/desktop-plan.md:83` | — |
| **F033** Maintain and repair the FTS projection | 3 | ✅ Done | `crates/db/src/triggers.rs:569`<br>`crates/services/src/views_search.rs:1136,1221`<br>`crates/services/src/events.rs:217`<br>`crates/services/tests/jobs_contract.rs:139`<br>**Source** `docs/desktop-plan.md:84` | — |
| **F034** Domain errors, HTTP translation, structured logging and data folders | 3 | ✅ Done | `crates/domain/src/error.rs:72-98`<br>`crates/server/src/extractors.rs:19-33`<br>`crates/services/src/config.rs:121-144`<br>`crates/desktop/src/lib.rs:1083-1088`<br>`crates/services/src/lib.rs:56`<br>**Source** `docs/desktop-plan.md:85` | — |
| **F035** Password registration, login, logout, sessions and password changes | 3 | ✅ Done | `crates/server/src/route_catalog.rs:129-135`<br>`crates/services/src/auth.rs:64,150,316,794`<br>`ui/src/pages/AuthPages.tsx:117,300`<br>`ui/src/pages/AccountPage.tsx:26`<br>**Source** `docs/desktop-plan.md:86` | — |
| **F036** TOTP enrollment, verification and disabling | 3 | ✅ Done | `crates/server/src/route_catalog.rs:292-294`<br>`crates/services/src/identity_extra.rs:25,52,95`<br>`crates/services/src/auth.rs:741`<br>`ui/src/pages/SettingsHubPage.tsx:1075,1132`<br>**Source** `docs/desktop-plan.md:86` | — |
| **F037** Self-service password reset | 3 | 🛑 Broken | `crates/server/src/route_catalog.rs:305-306`<br>`crates/services/src/oauth_and_privacy.rs:530-540,572`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:8-24,86-103`<br>`crates/server/src/rest_wave2.rs:201-217`<br>`crates/services/src/auth.rs:35-40`<br>`crates/services/src/oauth_and_privacy.rs:572-581`<br>**Source** `docs/desktop-plan.md:86` | The public service discards the only reset token and no delivery adapter calls the issuer. Even with a token, the form sends password while the handler reads newPassword, so validation receives an empty value. |
| **F038** Issue, authenticate and revoke scoped API keys | 3 | ✅ Done | `crates/server/src/route_catalog.rs:228-229`<br>`crates/services/src/auth.rs:365,633,723`<br>`ui/src/pages/SettingsHubPage.tsx:483`<br>`crates/domain/tests/auth_scopes.rs:16`<br>**Source** `docs/desktop-plan.md:86` | — |
| **F039** OAuth registration, authorization, PKCE exchange and revocation API | 3 | ✅ Done | `crates/server/src/route_catalog.rs:295,301-304`<br>`crates/services/src/oauth_and_privacy.rs:112,196,512`<br>`crates/server/tests/oauth_and_roadmap.rs:48`<br>`crates/server/src/route_catalog.rs:325-330`<br>`crates/services/src/oauth_and_privacy.rs:314,437`<br>`ui/src/pages/OAuthAuthorizePage.tsx:75-99`<br>**Source** `docs/desktop-plan.md:86` · `docs/mcp.md:249-254` | — |
| **F040** Role and project-scoped guest checks at the team boundary | 3 · P8 | ✅ Done | `crates/services/src/auth.rs:518,602`<br>`crates/services/src/teams.rs:980`<br>`crates/services/tests/phase3_core.rs:18`<br>`crates/server/tests/teams_contract.rs:179`<br>**Source** `docs/desktop-plan.md:86` · `PLAN.md:19 (Phase 8)` | — |
| **F041** Service account creation, listing, modification, revocation and scope checks | 3 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:236-237`<br>`crates/services/src/agents.rs:586,677,753,825`<br>`crates/services/tests/agents_contract.rs:464`<br>`crates/server/tests/authorization_matrix.rs:71`<br>**Source** `docs/desktop-plan.md:86` · `PLAN.md:19 (Phase 8)` | — |
| **F042** Ordered search, webhook, notification and automation dispatch with effect suppression | 3 | ✅ Done | `crates/services/src/events.rs:106,154,217-279`<br>`crates/services/tests/event_inventory.rs:255`<br>**Source** `docs/desktop-plan.md:87` · `docs/status/IMPLEMENTATION_PLAN.md:336 (SUR-005)` | — |
| **F043** Validate jobs, claim due work, hold, release, retry and report outcomes | 3 | ✅ Done | `crates/services/src/jobs.rs:90,289,344,366,393`<br>`crates/services/tests/jobs_contract.rs:86,639`<br>**Source** `docs/desktop-plan.md:88` · `docs/status/IMPLEMENTATION_PLAN.md:359 (JOB-001)` | — |
| **F044** Restart catch-up, recurring scheduling and exactly-once effects | 3 | 🔄 Partial | `crates/server/src/lib.rs:63-95`<br>`crates/services/src/jobs.rs:531-690`<br>`crates/services/src/lib.rs:71-78`<br>`crates/services/src/jobs.rs:393-430,967-1056`<br>**Source** `docs/desktop-plan.md:88` | Startup drain and periodic deduplication exist. Work and job acknowledgement are separate steps. Crash-after-effect replay still needs proof across all handlers. |
| **F045** Repair or remove individual search documents on queued work | 3 | ✅ Done | `crates/services/src/jobs.rs:597`<br>`crates/services/src/views_search.rs:1746`<br>`crates/services/tests/jobs_contract.rs:139`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:380 (JOB-002)` | — |
| **F046** Execute configured document embeddings and skip disabled providers | 3 | ✅ Done | `crates/services/src/jobs.rs:611`<br>`crates/services/src/embeddings.rs:87,145,165`<br>`crates/services/tests/jobs_contract.rs:211`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:400 (JOB-003)` | — |
| **F047** Fan out queued team embeddings and deduplicate by model and content | 3 | ✅ Done | `crates/services/src/jobs.rs:638,740,795`<br>`crates/services/tests/jobs_contract.rs:301`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:421 (JOB-004)` | — |
| **F048** Process queued review reminders once per recipient and day | 3 | ✅ Done | `crates/services/src/jobs.rs:652`<br>`crates/services/src/knowledge_extra.rs:326`<br>`crates/services/tests/jobs_contract.rs:416`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:440 (JOB-005)` | — |
| **F049** Record queued knowledge staleness by due period | 3 | ✅ Done | `crates/services/src/jobs.rs:662`<br>`crates/services/src/knowledge.rs:933`<br>`crates/services/tests/jobs_contract.rs:482`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:460 (JOB-006)` | — |
| **F050** Compact autosaves while protecting current and referenced revisions | 3 | ✅ Done | `crates/services/src/jobs.rs:676`<br>`crates/services/src/knowledge_extra.rs:439`<br>`crates/services/tests/jobs_contract.rs:514,602`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:480 (JOB-007)` | — |
| **F051** Store and retrieve local attachments with size limits | 3 | ✅ Done | `crates/server/src/route_catalog.rs:263-264`<br>`crates/server/src/rest.rs:2040,2128`<br>`crates/services/src/storage.rs:53,78`<br>`ui/src/pages/IssuesPage.tsx:457`<br>**Source** `docs/desktop-plan.md:89` | — |
| **F052** Confine new file writes to the storage root | 3 | ✅ Done | `crates/services/src/storage.rs:26-50,60-72`<br>`crates/services/tests/phase3_core.rs:268`<br>**Source** `docs/desktop-plan.md:89` | — |
| **F053** Loopback host, fixed port and strict origin validation | 3 | 🔄 Partial | `crates/services/src/config.rs:130-137`<br>`crates/cli/src/main.rs:81-83`<br>`crates/server/src/lib.rs:57-60`<br>`crates/server/src/middleware.rs:8-99`<br>`crates/server/src/middleware.rs:141-165`<br>**Source** `docs/desktop-plan.md:90` | Host is loopback and malformed origins are tested. Environment and CLI overrides permit other ports despite the fixed-port requirement. |
| **F054** CSP, native permissions and request throttling | 3 | 🔄 Partial | `crates/desktop/capabilities/default.json:5-39`<br>`crates/desktop/tauri.conf.json:23-26`<br>`crates/server/src/rate_limit.rs:18`<br>`crates/server/src/route_catalog.rs:255`<br>`crates/server/src/middleware.rs:78`<br>`crates/server/src/rest.rs:150`<br>`crates/server/src/rest_completion.rs:707-735`<br>`crates/server/src/rest_inbound.rs:239-259`<br>**Source** `docs/desktop-plan.md:90` | CSP, permissions and selected throttles exist. No equivalent limiter was found on public Ask submissions or packaged least-privilege review. |
| **F055** Encrypt integration secrets and persist the key in OS credentials | 3 | 🛑 Broken | `crates/services/src/secrets.rs:25-114,143,162`<br>`crates/services/tests/phase3_core.rs:268`<br>`Cargo.toml:35`<br>`crates/services/Cargo.toml:17`<br>`crates/services/src/lib.rs:62`<br>`crates/services/src/secrets.rs:189-201`<br>`cargo tree --locked --offline -e features -i keyring = keyring 3.6.3 default only`<br>`keyring-3.6.3/src/lib.rs:293-298`<br>`keyring-3.6.3/src/mock.rs:228-229`<br>**Source** `docs/desktop-plan.md:90` | Without an environment key the Windows dependency selects its entry-only mock. A successful mock write bypasses the persistent file fallback. Restart can leave prior ciphertext unreadable. The fallback test disables keyring. |
| **F056** Generate OpenAPI paths, operation IDs, parameters and response entries from the router | 3 | ✅ Done | `crates/server/src/route_catalog.rs:125`<br>`crates/server/src/openapi.rs:4,199,240`<br>`crates/server/tests/openapi_contract.rs:30,47,110`<br>**Source** `docs/desktop-plan.md:91` · `docs/status/IMPLEMENTATION_PLAN.md:96 (FND-004)` | — |
| **F057** Generate identical UI and SDK declarations for selected Rust contracts | 3 | ✅ Done | `crates/cli/src/main.rs:157-179,272-312`<br>`crates/cli/tests/export_types.rs:34,61`<br>`scripts/check-contract-drift.mts:89-109`<br>**Source** `docs/desktop-plan.md:91` · `docs/status/IMPLEMENTATION_PLAN.md:117 (FND-005)` | — |

### Desktop phase 4


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F058** 1 · Workspace detail, team directory, invites, acceptance and member administration API | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:137-143,150-151`<br>`crates/services/src/phase4_areas1_4.rs:286,406,595,678`<br>`crates/server/tests/teams_contract.rs:475`<br>**Source** `docs/desktop-plan.md:101` · `docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001)` · `PLAN.md:19 (Phase 8)` | — |
| **F059** 1 · Create, inspect, change, leave and delete teams | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:144-146`<br>`crates/services/src/teams.rs:146,363`<br>`crates/services/src/phase4_areas1_4.rs:188,224`<br>`ui/src/pages/AuthPages.tsx:401`<br>`crates/server/tests/teams_contract.rs:138`<br>**Source** `docs/desktop-plan.md:101` · `docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001)` · `PLAN.md:19 (Phase 8)` | — |
| **F060** 1 · Team invite, resend, revoke, join, member role and removal APIs | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:147-149,171-173`<br>`crates/services/src/teams.rs:616,763,832,905`<br>`crates/services/src/phase4_areas1_4.rs:18`<br>`crates/server/tests/teams_contract.rs:298`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:146-162`<br>**Source** `docs/desktop-plan.md:101` · `docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001)` · `PLAN.md:19 (Phase 8)` | — |
| **F061** 1 · Read and save member preferences | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:174`<br>`crates/services/src/teams.rs:1053,1082`<br>**Source** `docs/desktop-plan.md:101` · `PLAN.md:19 (Phase 8)` | — |
| **F062** 1 · Workspace and team admin screens | 4 · P8 | 🔄 Partial | `ui/src/App.tsx:135-180`<br>`ui/src/pages/SettingsHubPage.tsx:136,865`<br>`ui/e2e/team-settings.spec.ts:4`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:146-162`<br>`ui/src/pages/SettingsHubPage.tsx:854-927`<br>**Source** `docs/desktop-plan.md:101` · `docs/status/IMPLEMENTATION_PLAN.md:863 (CLI-003)` · `PLAN.md:19 (Phase 8)` | Team invites and acceptance exist. Workspace directory, role changes, removal and ownership transfer lack complete admin screens. |
| **F063** 2 · List, inspect, create and edit issues with priority, status and filters | 4 | ✅ Done | `crates/server/src/route_catalog.rs:175-176`<br>`crates/services/src/issues.rs:247,330,489,724`<br>`ui/src/pages/IssuesPage.tsx:159,324,380`<br>`ui/e2e/workspace.spec.ts:31`<br>`crates/db/migrations/0001_initial.sql:462`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F064** 2 · Drag board cards and re-pair workflow state with revision | 4 | ✅ Done | `ui/src/pages/IssuesPage.tsx:353-360,1018`<br>`crates/server/src/rest.rs:471-515`<br>`crates/services/src/issues.rs:697`<br>`ui/e2e/workspace.spec.ts:31`<br>`crates/services/src/issues.rs:799-814`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F065** 2 · Bulk updates and cross-team transfer API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:267-268`<br>`crates/services/src/issues_extra.rs:11,67`<br>`ui/src/pages/IssuesPage.tsx:422`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F066** 2 · Archive, restore, soft-delete and recover issues through the API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:176-177,272-273`<br>`crates/services/src/issues.rs:1051,1120`<br>`crates/services/src/issues_extra.rs:221,252`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:249-254`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F067** 2 · Issue comments, edits, reactions, resolution and deletion API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:178-179,274-275`<br>`crates/services/src/issues.rs:1241,1310`<br>`crates/services/src/issues_extra.rs:274,309,329`<br>`ui/src/pages/IssuesPage.tsx:441,1367`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F068** 2 · Issue activity and team label list, create and edit | 4 | ✅ Done | `crates/server/src/route_catalog.rs:182-183,276`<br>`crates/services/src/issues.rs:1626,1383`<br>`crates/services/src/issues_extra.rs:353`<br>`ui/src/pages/SettingsHubPage.tsx:198`<br>`crates/db/migrations/0001_initial.sql:373`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F069** 2 · Sub-issue listing and relation create, list and remove API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:153,155,180`<br>`crates/services/src/issues.rs:1423,1464`<br>`crates/services/src/phase4_areas1_4.rs:825,861`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F070** 2 · Upload, list and remove attachment records | 4 | ✅ Done | `crates/server/src/route_catalog.rs:156,181`<br>`crates/server/src/rest.rs:2040`<br>`crates/services/src/issues.rs:1500,1592`<br>`crates/services/src/phase4_areas1_4.rs:891`<br>`ui/src/pages/IssuesPage.tsx:457`<br>**Source** `docs/desktop-plan.md:102` | — |
| **F071** 2 · Reusable issue templates and drafts | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:157-158,184,277`<br>`crates/services/src/issues.rs:1693`<br>`crates/services/src/phase4_areas1_4.rs:943`<br>`crates/services/src/issues_extra.rs:435`<br>`ui/src/pages/IssuesPage.tsx:324`<br>`ui/src/pages/IssuesPage.tsx:125,173-184`<br>**Source** `docs/desktop-plan.md:102` | APIs save and publish drafts and create templates. The composer keeps local edits in memory and lacks a saved draft and template picker. |
| **F072** 2 · Schedule a reminder job and deliver an inbox notification | 4 | ✅ Done | `crates/services/src/jobs.rs:563`<br>`crates/server/src/route_catalog.rs:154`<br>`crates/services/src/schedules.rs:144,198,367-408,503`<br>`ui/src/pages/IssuesPage.tsx:1250`<br>**Source** `docs/desktop-plan.md:102` · `docs/parity.md:692` | — |
| **F073** 2 · Repeat an issue on schedule | 4 | ✅ Done | `crates/services/src/jobs.rs:563-576`<br>`crates/server/src/route_catalog.rs:154`<br>`crates/services/src/schedules.rs:255,451-469,503-595`<br>`ui/src/pages/IssuesPage.tsx:1250`<br>**Source** `docs/parity.md:693` | — |
| **F074** 2 · Watchers, link management and live presence | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:269-271`<br>`crates/services/src/issues_extra.rs:472,502,547,575`<br>`ui/src/pages/IssuesPage.tsx:288-324`<br>**Source** `docs/desktop-plan.md:102` | Subscription, link and presence endpoints exist. The issue drawer lacks connected participant and watcher management. |
| **F075** 2 · Large collections, keyboard commands and composer depth | 4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:159,970,1018`<br>`ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31`<br>`ui/src/pages/IssuesPage.tsx:232-271,1017-1060`<br>**Source** `docs/desktop-plan.md:102` · `docs/linear-master-plan.md:460-557` | Basic keyboard navigation and drag work in code. No windowed rendering, complete composer controls or full-size board trial. |
| **F076** 3 · Create, edit, order and retire workflow states with issue reassignment | 4 | ✅ Done | `crates/server/src/route_catalog.rs:159,185-186`<br>`crates/services/src/workflow.rs:42,97`<br>`crates/services/src/phase4_areas1_4.rs:995,1067`<br>`crates/server/tests/workflow_contract.rs:55,211`<br>**Source** `docs/desktop-plan.md:103` · `docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002)` | — |
| **F077** 3 · Display triage queue and decide an issue | 4 | ✅ Done | `crates/server/src/route_catalog.rs:187-188`<br>`crates/services/src/workflow.rs:254,294`<br>`ui/src/pages/TriageAndInboxPages.tsx:44-49`<br>**Source** `docs/desktop-plan.md:103` | — |
| **F078** 3 · Manage and apply triage rules | 4 | ✅ Done | `crates/server/src/route_catalog.rs:160`<br>`crates/services/src/phase4_areas1_4.rs:1112,1142`<br>`crates/services/src/workflow.rs:294`<br>`crates/server/src/route_catalog.rs:349-351`<br>`crates/services/src/phase4_completion.rs:16,137,157,199,283`<br>**Source** `docs/desktop-plan.md:103` · `.kilo/plans/1798207940609-complete-phases-4-7.md:38-49` | — |
| **F079** 3 · Validate, list, add, edit and delete automations | 4 | ✅ Done | `crates/server/src/route_catalog.rs:189-190`<br>`crates/services/src/workflow.rs:381,540,591,692`<br>`crates/server/tests/workflow_contract.rs:264`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002)` | — |
| **F080** 3 · Event-driven and scheduled rule execution | 4 | 🔄 Partial | `crates/services/src/events.rs:279`<br>`crates/services/src/workflow.rs:470,713,955`<br>`crates/services/src/jobs.rs:594`<br>`crates/services/src/jobs.rs:1017-1021`<br>`crates/services/src/workflow.rs:955-1004`<br>`crates/services/src/jobs.rs:967-972`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002)` | Scheduled jobs are enqueued hourly per team but each worker scans all teams. Shorter rule intervals and retry isolation lack corresponding execution guarantees. |
| **F081** 4 · Stored filters, layout validation, view CRUD and owner enforcement | 4 | ✅ Done | `crates/server/src/route_catalog.rs:191-192`<br>`crates/services/src/views_search.rs:30,231,285,386`<br>`crates/server/tests/views_search_contract.rs:116`<br>**Source** `docs/desktop-plan.md:104` · `docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003)` | — |
| **F082** 4 · Toggle, file and reorder favorites via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:193`<br>`crates/server/src/rest.rs:926-964`<br>`crates/services/src/views_search.rs:541,617,646`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003)` | — |
| **F083** 4 · Paginate personal issues including comment activity | 4 | ✅ Done | `crates/server/src/route_catalog.rs:161`<br>`crates/services/src/views_search.rs:696`<br>`crates/server/tests/views_search_contract.rs:324`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003)` | — |
| **F084** 4 · Personal navigation and view editing | 4 | 🔄 Partial | `ui/src/pages/ViewsAndDeletedPage.tsx:57-80`<br>`ui/src/App.tsx:135-180`<br>`crates/server/src/rest.rs:926`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:377-410`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:863 (CLI-003)` | Four personal tabs, create and delete exist. The saved-view page lacks PATCH editing and favorite folder management. |
| **F085** 4 · Team-scoped search, filter before limit, index health and rebuild | 4 | ✅ Done | `crates/server/src/route_catalog.rs:162,194`<br>`crates/services/src/views_search.rs:841,1170,1395`<br>`ui/src/pages/PlanningAndOpsPages.tsx:44`<br>`crates/server/tests/views_search_contract.rs:201`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F086** 5 · Create and list cycles, read history, activate, pause, resume and advance | 4 | ✅ Done | `crates/server/src/route_catalog.rs:195-196,278-281`<br>`crates/services/src/planning.rs:44,110`<br>`crates/services/src/planning_extra.rs:12,54,121`<br>`ui/src/pages/DocsAndCyclesPages.tsx:485,525`<br>**Source** `docs/desktop-plan.md:104` · `docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004)` | — |
| **F087** 5 · Project creation, update, listing and archive | 4 | ✅ Done | `crates/server/src/route_catalog.rs:197`<br>`crates/services/src/planning.rs:205,298,423`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:81`<br>`ui/e2e/planning.spec.ts:4`<br>`crates/server/src/route_catalog.rs:163,198`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004)` | — |
| **F088** 5 · Add and read project milestones and status updates | 4 | ✅ Done | `crates/server/src/route_catalog.rs:282-283`<br>`crates/services/src/planning_extra.rs:304,356`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:94,107`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F089** 5 · Create phases, evaluate requirements, transition and require override reasons | 4 | ✅ Done | `crates/server/src/route_catalog.rs:164-165,199,284-285`<br>`crates/services/src/planning_extra.rs:466,509,612,742`<br>`crates/server/tests/planning_contract.rs:324,468`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004)` | — |
| **F090** 5 · Workspace phase-template CRUD and transactional deep-copy instantiation | 4 | ✅ Done | `crates/server/src/route_catalog.rs:206-208`<br>`crates/services/src/phase_templates.rs:109,148,202,284,312`<br>`crates/server/tests/planning_contract.rs:150`<br>`ui/src/components/ProjectPhases.tsx:1-55`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:592 (BE-005)` | — |
| **F091** 5 · Roadmap aggregation and dependency cycle checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:309-310`<br>`crates/services/src/portfolio_and_templates.rs:70,115`<br>`ui/src/pages/RoadmapPage.tsx:46`<br>`crates/server/tests/oauth_and_roadmap.rs:48`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F092** 5 · Create and list initiatives and record initiative updates via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:200,311`<br>`crates/services/src/planning.rs:577,606`<br>`crates/services/src/portfolio_and_templates.rs:159`<br>`ui/src/App.tsx:143-164`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F093** 5 · Release and pipeline creation, listing and release note posting | 4 | ✅ Done | `crates/server/src/route_catalog.rs:166,201,312`<br>`crates/services/src/planning.rs:654,694`<br>`crates/services/src/portfolio_and_templates.rs:251`<br>`crates/services/src/phase4_areas5_12.rs:109`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F094** 5 · Full portfolio detail and release workflows | 4 | 🛑 Broken | `ui/src/App.tsx:141-164`<br>`crates/server/src/route_catalog.rs:352-357`<br>`crates/server/src/rest_completion.rs:450-458`<br>`crates/services/src/phase4_completion.rs:605-643`<br>`crates/db/migrations/0001_initial.sql:357-374`<br>`SQLite 3.50.4 EXPLAIN = no such column: description`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004)` · `docs/status/IMPLEMENTATION_PLAN.md:885 (CLI-004)` | Initiative PATCH reads and updates nonexistent description and status columns. The table stores health and targetDate. Release and portfolio detail screens are also incomplete. |
| **F095** 6 · Space and document access, creation, editing and archive | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:202-204`<br>`crates/services/src/knowledge.rs:136,194,268,320,422`<br>`ui/src/pages/DocsAndCyclesPages.tsx:136,151`<br>`ui/e2e/knowledge.spec.ts:4`<br>`crates/services/src/phase4_areas5_12.rs:208`<br>`crates/server/src/rest_phase4_b.rs:161-168`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006)` · `PLAN.md:19 (Phase 8)` | Team document operations are wired. See F099 for the workspace routes and F017 for sockets. |
| **F096** 6 · Document comments, revisions and restore API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:167,286-287`<br>`crates/services/src/phase4_areas5_12.rs:153,179`<br>`crates/services/src/knowledge_extra.rs:9,44`<br>`ui/src/pages/DocsAndCyclesPages.tsx:79`<br>`crates/server/src/rest_phase4_b.rs:130-155`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F097** 6 · Request and decide document reviews under ACL and revision checks | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:288-289`<br>`crates/services/src/knowledge_extra.rs:78,168`<br>`crates/server/tests/knowledge_contract.rs:20`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006)` · `PLAN.md:19 (Phase 8)` | — |
| **F098** 6 · Issue, list, revoke and resolve public document links | 4 | ✅ Done | `crates/server/src/route_catalog.rs:205,290`<br>`crates/services/src/knowledge.rs:665,740,776`<br>`crates/services/src/knowledge_extra.rs:270`<br>`ui/src/pages/PublicSharePage.tsx:15`<br>`crates/server/tests/knowledge_contract.rs:20`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:636 (BE-007)` | — |
| **F099** 6 · Knowledge library, templates, grants and export | 4 · P8 | 🛑 Broken | `crates/server/src/route_catalog.rs:204-205,313`<br>`crates/services/src/knowledge.rs:878`<br>`crates/services/src/jobs.rs:577`<br>`ui/src/pages/DocsAndCyclesPages.tsx:178,192`<br>`crates/services/src/portfolio_and_templates.rs:306`<br>`crates/server/src/route_catalog.rs:358-361`<br>`crates/server/src/rest_completion.rs:551-597`<br>`crates/services/src/phase4_completion.rs:950-1027`<br>`crates/services/src/knowledge.rs:194-281`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006)` · `docs/status/IMPLEMENTATION_PLAN.md:907 (CLI-005)` · `PLAN.md:19 (Phase 8)` | Workspace listing, search and Markdown export check membership without the document capability filter used by the team library. Restricted content lacks equivalent filtering. |
| **F100** 7 · Create customers and requests, archive customers and add contacts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:168,209-210`<br>`crates/services/src/customers_inbox.rs:244,298,326`<br>`crates/services/src/phase4_areas5_12.rs:234,264`<br>`ui/src/pages/CustomersPage.tsx:47`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008)` | — |
| **F101** 7 · Customer detail, contact changes, request revision and update history | 4 | ✅ Done | `crates/server/src/rest_phase4_b.rs:202-317`<br>`crates/services/src/customers_inbox.rs:120,626,823`<br>`crates/server/src/route_catalog.rs:168,209-217`<br>`crates/services/src/customers_inbox.rs:520-554`<br>`crates/services/src/phase4_areas5_12.rs:324,420`<br>`ui/src/pages/CustomersPage.tsx:50-145`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008)` | — |
| **F102** 7 · Issue customer progress links and resolve public progress API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:216,291`<br>`crates/services/src/customers_inbox.rs:957`<br>`crates/services/src/identity_extra.rs:228`<br>`crates/services/tests/customer_reporting_security.rs:68`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:308-336`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008)` | — |
| **F103** 7 · Ask links and requester intake | 4 | 🛑 Broken | `crates/server/src/route_catalog.rs:217,255`<br>`crates/services/src/webhooks_inbound.rs:234,263`<br>`ui/src/App.tsx:103-180`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>`crates/server/src/rest_inbound.rs:239-259`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:204-236`<br>`crates/services/src/webhooks_inbound.rs:300-334`<br>`crates/server/tests/inbound_and_mcp.rs:314-347`<br>`crates/services/src/webhooks_inbound.rs:293-295,324-332`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008)` | Issue submission succeeds but loses the requester. The form sends requesterEmail and the handler reads email. The response returns issueId and number while the client expects a nested issue. |
| **F104** 7 · Browse and mark individual inbox items | 4 | ✅ Done | `crates/server/src/route_catalog.rs:222-223`<br>`crates/services/src/customers_inbox.rs:1127,1206`<br>`ui/src/pages/TriageAndInboxPages.tsx:273-296`<br>`crates/server/src/route_catalog.rs:219`<br>`crates/server/src/rest_phase4_b.rs:349-365`<br>**Source** `docs/desktop-plan.md:104` | — |
| **F105** 7 · Snooze, bulk inbox actions, channel preferences and delivery | 4 | 🔄 Partial | `crates/services/src/customers_inbox.rs:1217,1327`<br>`crates/server/src/rest_phase4_b.rs:334-406`<br>`crates/server/src/route_catalog.rs:222-223`<br>`crates/server/src/rest.rs:1447`<br>`crates/server/src/route_catalog.rs:218-221`<br>`crates/services/src/customers_inbox.rs:1389-1475`<br>`ui/src/pages/TriageAndInboxPages.tsx:277-300`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008)` | Snooze, bulk changes and channel preferences persist. No corresponding outbound email, digest and browser delivery loop was found. |
| **F106** 8 · Guest-scoped team analytics and flow metrics | 4 | ✅ Done | `crates/server/src/route_catalog.rs:224-225`<br>`crates/services/src/reporting.rs:223,591`<br>`ui/src/pages/PlanningAndOpsPages.tsx:278,285`<br>`crates/services/tests/reporting_contract.rs:85`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009)` | — |
| **F107** 8 · Historical snapshots, selectable windows and risk analysis | 4 | 🔄 Partial | `crates/services/src/reporting.rs:666`<br>`crates/services/src/jobs.rs:560`<br>`crates/server/src/rest.rs:1467-1484`<br>`ui/src/pages/PlanningAndOpsPages.tsx:267`<br>`crates/services/src/jobs.rs:982-984`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009)` | Snapshot worker and flow summaries exist. Missing historical range selection and drill-down through capacity and dependency risks. |
| **F108** 8 · Persist reports, dashboards and widgets | 4 | ✅ Done | `crates/server/src/route_catalog.rs:169,299-300`<br>`crates/services/src/governance.rs:387,413,448,471`<br>`crates/services/src/phase4_areas5_12.rs:453`<br>`crates/server/src/route_catalog.rs:362-365`<br>`crates/services/src/phase4_completion.rs:1054-1079`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009)` | Persistence is wired. See L6 for incomplete report execution. |
| **F109** 8 · Issue CSV, audit listing and audit export API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:226-227,314`<br>`crates/services/src/reporting.rs:827,938`<br>`crates/services/src/portfolio_and_templates.rs:340`<br>`crates/services/tests/reporting_contract.rs:366`<br>`crates/server/src/rest.rs:1505-1529`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009)` | — |
| **F110** 8 · Filterable audit evidence for every mutation | 4 | 🔄 Partial | `crates/services/src/teams.rs:12`<br>`crates/services/src/reporting.rs:715,827`<br>`crates/server/src/rest.rs:1505`<br>`crates/server/src/rest.rs:1505-1529`<br>`crates/services/src/phase4_completion.rs:1685-1705`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009)` | HTTP filters and a recorder exist. Coverage of every write is missing, including an audit record for the SCIM group rename transaction. |
| **F111** 9 · Claim, heartbeat, release and submit issue results under ownership checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:230-233`<br>`crates/services/src/agents.rs:248,334,389,441`<br>`crates/services/tests/agents_contract.rs:83,307`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:386`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010)` | — |
| **F112** 9 · Persist and retrieve token-budgeted context manifests for supported targets | 4 | ✅ Done | `crates/server/src/route_catalog.rs:234-235`<br>`crates/services/src/agents.rs:863,1010,1103`<br>`crates/services/tests/agents_contract.rs:365`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010)` | — |
| **F113** 9 · Propose and review protected issue edits against a base revision | 4 | ✅ Done | `crates/server/src/route_catalog.rs:297-298`<br>`crates/services/src/governance.rs:124,190`<br>`crates/services/tests/agents_contract.rs:503`<br>`ui/src/components/ProposalReview.tsx:1-90`<br>`ui/e2e/proposals.spec.ts:1-63`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010)` | — |
| **F114** 9 · Broader proposal targets, approvals and operator UX | 4 · P8 | 🔄 Partial | `crates/services/src/governance.rs:12,190`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:381-429`<br>`sdk/verk.ts:368`<br>`crates/services/src/governance.rs:124-142`<br>`crates/services/src/phase4_completion.rs:1168-1264`<br>`ui/src/components/ProposalReview.tsx:1-90`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010)` · `docs/status/IMPLEMENTATION_PLAN.md:929 (CLI-006)` · `PLAN.md:19 (Phase 8)` | Issue review UI and policy records exist. The executor explicitly limits proposals to issue.update and lacks cross-target enforcement. |
| **F115** 9 · Serve and snapshot the shared authenticated GraphQL schema | 4 | ✅ Done | `crates/server/src/route_catalog.rs:265-266`<br>`crates/server/src/graphql.rs:524,531,544`<br>`crates/server/tests/graphql_contract.rs:51-56`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:254 (SUR-001)` | — |
| **F116** 9 · Preserve Team and Linear GraphQL contracts | 4 | 🔄 Partial | `crates/server/src/graphql.rs:544-562`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>`docs/parity.md:19-21`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:254 (SUR-001)` | Shared SDL has 26 root fields. Only 22/51 Team and 14/116 Linear names match. Missing connection shapes, operations and independent contract results. |
| **F117** 9 · MCP JSON-RPC discovery, validated tool registry, core and read-only profiles | 4 | ✅ Done | `crates/server/src/mcp.rs:185,553,600,1231`<br>`crates/server/tests/mcp_contract.rs:95,119`<br>`crates/server/src/route_catalog.rs:318-320`<br>`crates/server/src/mcp.rs:1243-1289`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:275 (SUR-002)` | — |
| **F118** 9 · Agent card, machine-readable text, resources, templates and prompts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:126-128`<br>`crates/server/src/rest.rs:90`<br>`crates/server/src/mcp.rs:1309-1394`<br>`crates/server/tests/mcp_contract.rs:119`<br>`crates/server/src/route_catalog.rs:321-329`<br>`crates/services/src/skill_bundle.rs:16-36`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:296 (SUR-003)` | — |
| **F119** 9 · Cross-surface issue reads, writes, conflicts and MCP replay checks | 4 | ✅ Done | `crates/server/tests/surface_parity.rs:181`<br>`crates/server/src/rest.rs:471`<br>`crates/server/src/graphql.rs:308`<br>`crates/server/src/mcp.rs:646`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>`ui/e2e/conformance.spec.ts:5-64`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:317 (SUR-004)` | — |
| **F120** 9 · Preserve full legacy tool schemas, authorization and idempotency | 4 | 🔄 Partial | `crates/server/src/mcp.rs:91-121,560,664`<br>`crates/server/tests/snapshots/mcp_contract.json:1-12`<br>`docs/parity.md:9-21`<br>`crates/server/src/mcp.rs:528-565`<br>**Source** `docs/desktop-plan.md:47` · `docs/status/IMPLEMENTATION_PLAN.md:275 (SUR-002)` | Name matches cover 31/81 Verk and 7/45 Linear tools. Remaining tools, per-role denials and replay semantics need comparisons. |
| **F121** 9 · Preserve every domain fact, subscription and payload contract | 4 | 🔄 Partial | `crates/services/src/events.rs:16-68`<br>`crates/services/tests/event_inventory.rs:22,114`<br>`docs/parity.md:9-21`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:336 (SUR-005)` | Only 22/83 legacy facts and 11/45 outbound event names match the service inventories. Missing payload, ordering and subscription comparisons. |
| **F122** 10 · Automatic CSV mapping, validation, preview, atomic deduplicated issue import and checkpoint | 4 | ✅ Done | `crates/server/src/route_catalog.rs:238-239`<br>`crates/services/src/import_export.rs:210,399`<br>`crates/services/tests/import_export_contract.rs:46,93,124`<br>`crates/services/src/import_export.rs:826-865`<br>`crates/server/src/rest.rs:1787-1817`<br>`ui/src/components/DataTransfer.tsx:52-135`<br>`docs/desktop-workflows.md:7-16`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011)` | — |
| **F123** 10 · Persist, inspect, resume and reconcile import runs | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:241`<br>`crates/server/src/rest.rs:1831`<br>`crates/services/src/import_export.rs:874-927,1096`<br>`crates/server/src/rest.rs:1787-1817`<br>`crates/server/src/route_catalog.rs:240-241`<br>`crates/services/src/import_export/linear.rs:194-229,353-409,478`<br>`ui/src/components/DataTransfer.tsx:45-52`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011)` | Issue pages support pause, retry and checkpoints. Generic source-less runs stop at source_required. No complete entity-level reconciliation report. |
| **F124** 10 · Live Linear migration of identities, identifiers, graph, history and files | 4 | 🔄 Partial | `crates/services/src/import_export.rs:895-906`<br>`crates/services/tests/linear_contract.rs:11`<br>`crates/services/src/identity_extra.rs:151`<br>`crates/services/src/import_export/issues.graphql:1-9`<br>`crates/services/src/import_export/linear.rs:140,235-282,353`<br>`crates/server/src/lib.rs:85-95`<br>`docs/desktop-workflows.md:19-25`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011)` | The query pages issue IDs, titles, descriptions, state categories and priorities. Identity, assignments, historical graph, files and deltas are missing. See F055 for restart risk. |
| **F125** 10 · Portable Linear export, retrieval and cleanup | 4 | 🔄 Partial | `crates/server/src/rest_wave2.rs:557-564`<br>`crates/services/src/jobs.rs:586-593`<br>`crates/services/src/import_export.rs:971-1011`<br>`crates/services/tests/import_export_contract.rs:181`<br>`crates/server/src/route_catalog.rs:315-316`<br>`crates/services/src/import_export/archive.rs:88-134,150-245`<br>`ui/e2e/data-transfer.spec.ts:1-47`<br>`docs/desktop-workflows.md:27-31`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011)` | Private ZIP download and expiration exist. External files and history are omitted. No demonstrated import of the archive back into an independent workspace. |
| **F126** 11 · Store encrypted integration credentials and list metadata | 4 | ✅ Done | `crates/server/src/route_catalog.rs:296`<br>`crates/services/src/identity_extra.rs:151,194`<br>`crates/services/src/secrets.rs:143`<br>`crates/services/src/secrets.rs:143-175`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` | Write and metadata list are connected. See F055 for key persistence. |
| **F127** 11 · Outbound signed delivery, retry and delivery history | 4 | ✅ Done | `crates/server/src/route_catalog.rs:242,170`<br>`crates/services/src/integrations.rs:193,415,525`<br>`ui/src/pages/SettingsHubPage.tsx:1009`<br>`crates/services/tests/event_inventory.rs:227`<br>`crates/services/src/jobs.rs:542-548,987`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` | — |
| **F128** 11 · Edit, pause, rotate webhook secrets and retry individual deliveries | 4 | ✅ Done | `crates/server/src/rest_inbound.rs:160,211,222`<br>`crates/services/src/integrations.rs:257,366,621`<br>`crates/server/src/route_catalog.rs:170,242`<br>`crates/server/src/route_catalog.rs:243-245`<br>`crates/services/src/integrations.rs:336`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` | — |
| **F129** 11 · Authenticate GitHub and GitLab callbacks and associate issue keys | 4 | ✅ Done | `crates/server/src/route_catalog.rs:252-253`<br>`crates/server/src/rest_inbound.rs:91,116`<br>`crates/services/src/webhooks_inbound.rs:32,88`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>`crates/services/src/webhooks_inbound.rs:133-190`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` | — |
| **F130** 11 · GitHub merge completion and history consistency | 4 | ✅ Done | `crates/services/src/issues.rs:991,1019`<br>`crates/services/src/webhooks_inbound.rs:133-190`<br>`crates/services/src/issues.rs:745-761`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>`crates/services/src/issues.rs:799-814`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` · `docs/desktop-plan.md:78-81` | — |
| **F131** 11 · Slack integration | 4 · P8 | 🛑 Broken | `crates/server/src/route_catalog.rs:254`<br>`crates/services/src/webhooks_inbound.rs:195-230`<br>`crates/server/src/route_catalog.rs:370-371`<br>`crates/server/src/rest_completion.rs:739-813`<br>`crates/services/src/phase4_completion.rs:1518-1569`<br>`docs/integrations/slack.md:13-30`<br>`crates/services/src/phase4_completion.rs:1289-1331`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` · `PLAN.md:19 (Phase 8)` | The documented Slack member and channel mapping is absent. Commands take JSON and use a team actor, ordinary events only acknowledge receipt and the documented shortcut is missing. |
| **F132** 11 · Authenticated email-to-issue intake | 4 | 🛑 Broken | `crates/server/src/route_catalog.rs:368`<br>`crates/server/src/rest_completion.rs:707-719`<br>`crates/services/src/phase4_completion.rs:1374-1438`<br>`crates/server/tests/phase4_completion_contract.rs:541-554`<br>`docs/integrations/email-intake.md:7-13`<br>**Source** `docs/integrations/email-intake.md:1-14` · `.kilo/plans/1798207940609-complete-phases-4-7.md:55-60` | The documented bearer setup does not satisfy the implemented signature check. The signed JSON path creates issues but lacks documented loop filtering and customer attribution. |
| **F133** 11 · Sentry event intake | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:369`<br>`crates/server/src/rest_completion.rs:722-735`<br>`crates/services/src/phase4_completion.rs:1445-1514`<br>`crates/server/tests/phase4_completion_contract.rs:562-589`<br>`docs/integrations/sentry.md:16-20`<br>**Source** `docs/integrations/sentry.md:1-14` | Signed intake creates issues with HIGH priority. Documented event filtering and severity mapping are missing. Deduplication relies on a description marker. |
| **F134** 11 · SCIM discovery, user lifecycle and groups | 4 · P8 | 🔄 Partial | `crates/server/src/route_catalog.rs:246-247`<br>`crates/server/src/rest_inbound.rs:278,325,352`<br>`crates/services/src/webhooks_inbound.rs:385,476,501`<br>`crates/server/src/route_catalog.rs:248-251`<br>`crates/services/src/phase4_completion.rs:1604,1679-1715`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` · `PLAN.md:19 (Phase 8)` | User endpoints and team-backed groups exist. Group updates change displayName only. Membership patch operations and group role mapping remain. |
| **F135** 11 · SCIM cross-workspace duplicate error contract | 4 · P8 | ✅ Done | `crates/server/tests/identity_integrations_contract.rs:326-339`<br>`crates/services/src/webhooks_inbound.rs:607-624`<br>`crates/server/src/rest_inbound.rs:314`<br>`crates/server/src/rest_inbound.rs:32-53`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012)` · `PLAN.md:19 (Phase 8)` | — |
| **F136** 11 · Workspace-configured GitHub, Google and generic OIDC sign-in | 4 · P8 | 🛑 Broken | `crates/server/src/route_catalog.rs:345-346`<br>`crates/services/src/federated_auth.rs:872-878,924-1000`<br>`crates/server/tests/phase4_completion_contract.rs:321-346`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013)` · `PLAN.md:19 (Phase 8)` | Start requests a code, but the callback expects a custom signed identity POST. No provider code exchange or provider-backed browser login path was found. |
| **F137** 12 · Profile editing | 4 | ✅ Done | `crates/server/src/route_catalog.rs:307`<br>`crates/services/src/oauth_and_privacy.rs:1611`<br>`ui/src/pages/AccountPage.tsx:33`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014)` | — |
| **F138** 12 · Personal data export completeness and privacy | 4 | ✅ Done | `crates/server/src/route_catalog.rs:136`<br>`crates/services/src/oauth_and_privacy.rs:636,1605`<br>`ui/src/pages/AccountPage.tsx:155`<br>`crates/server/tests/governance_contract.rs:236`<br>`crates/server/tests/governance_contract.rs:407-473`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014)` | — |
| **F139** 12 · Erasure and successor ownership contract | 4 | ✅ Done | `crates/server/src/route_catalog.rs:308`<br>`crates/services/src/oauth_and_privacy.rs:1674-1717`<br>`ui/src/pages/AccountPage.tsx:193`<br>`crates/server/tests/oauth_and_roadmap.rs:288`<br>`crates/server/tests/governance_contract.rs:478`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014)` | — |
| **F140** 12 · Workspace controls and stale-write rejection | 4 · P8 | ✅ Done | `crates/server/src/route_catalog.rs:152`<br>`crates/services/src/phase4_areas5_12.rs:522,568`<br>`crates/server/src/rest_phase4_b.rs:447,458`<br>`crates/server/tests/governance_contract.rs:172`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014)` · `PLAN.md:19 (Phase 8)` | — |
| **F141** 12 · Retention, recovery holds and daily maintenance | 4 · P8 | ✅ Done | `crates/services/src/operations.rs:20-56`<br>`crates/services/src/governance.rs:300,354`<br>`crates/services/src/jobs.rs:539`<br>`crates/server/tests/governance_contract.rs:748`<br>`crates/services/src/jobs.rs:974-979`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014)` · `PLAN.md:19 (Phase 8)` | — |
| **F142** 12 · Health, job and event listing and explicit queue drain | 4 | ✅ Done | `crates/server/src/route_catalog.rs:124,260-262`<br>`crates/server/src/rest.rs:72,1998,2009,2020`<br>`crates/services/src/jobs.rs:847`<br>`crates/services/src/events.rs:360`<br>`crates/services/src/jobs.rs:904-962`<br>**Source** `docs/desktop-plan.md:105` | — |
| **F143** 12 · Administration across reporting, imports, automation and governance | 4 | 🔄 Partial | `ui/src/App.tsx:164-176`<br>`ui/src/pages/SettingsHubPage.tsx:150,158`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:381`<br>`ui/src/pages/PlanningAndOpsPages.tsx:267`<br>`ui/src/components/DataTransfer.tsx:45-93`<br>`crates/server/src/route_catalog.rs:362-367`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:929 (CLI-006)` | Basic integration, automation and import controls are wired. Missing unified audit filters, dashboard editing, policy and queue recovery controls. |

### Desktop phase 5


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F144** Serve the React SPA with route splitting, query caching and a shared HTTP client | 5 | ✅ Done | `ui/src/main.tsx:1-20`<br>`ui/src/App.tsx:93-180`<br>`crates/server/src/lib.rs:41-47`<br>`ui/src/lib/api.ts:114-129`<br>`ui/src/App.tsx:1-35`<br>**Source** `docs/desktop-plan.md:107` | — |
| **F145** Team shell, persisted appearance, search palette, shortcuts and responsive navigation | 5 | ✅ Done | `ui/src/main.tsx:7-12`<br>`ui/src/components/Layout.tsx:131,180`<br>`ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31,71`<br>**Source** `docs/desktop-plan.md:107` | — |
| **F146** Legacy canonical links and replacement routes | 5 | 🛑 Broken | `ui/src/App.tsx:103-180`<br>`crates/server/src/lib.rs:41-47`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:461-486`<br>`ui/src/App.tsx:119-132`<br>**Source** `docs/desktop-plan.md:107` · `docs/linear-master-plan.md:727-757` | Canonical redirects discard workspace and nested resource IDs in several paths and can choose the first team. Project, document and view links lose their destination. |
| **F147** Resolve bundled SPA, start embedded server and create main WebView | 5 | ✅ Done | `crates/desktop/src/lib.rs:1082-1129,1193-1208`<br>`crates/server/src/lib.rs:53-61`<br>`crates/desktop/tests/native_contract.rs:22-42`<br>**Source** `docs/desktop-plan.md:111` | — |
| **F148** Tray, hide-on-close and switchable background execution | 5 | ✅ Done | `crates/desktop/src/lib.rs:506,1255-1270,1309-1315`<br>`ui/src/pages/SettingsHubPage.tsx:581`<br>**Source** `docs/desktop-plan.md:111` | — |
| **F149** Start-at-login setting and plugin wiring | 5 | ✅ Done | `crates/desktop/src/lib.rs:515,1175-1178`<br>`ui/src/pages/SettingsHubPage.tsx:594`<br>**Source** `docs/desktop-plan.md:111` | — |
| **F150** Native notifications | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:526,1179,1322`<br>`crates/desktop/capabilities/default.json:13-37`<br>`ui/src/components/NativeMenuBridge.tsx:16-44`<br>`ui/src/pages/TriageAndInboxPages.tsx:268-311`<br>`rg -n verk:notify ui/src = NativeMenuBridge listener and removal only`<br>**Source** `docs/desktop-plan.md:111` | A native command listens through the bridge. No producer of the verk:notify event was found in the inbox or other UI code. |
| **F151** Global quick capture shortcut, window and issue creation | 5 | ✅ Done | `crates/desktop/src/lib.rs:471,1184-1212`<br>`ui/src/App.tsx:112`<br>`ui/src/pages/QuickCapturePage.tsx:27-39`<br>**Source** `docs/desktop-plan.md:111` | — |
| **F152** Single instance, restored window state, menus, navigation and additional windows | 5 | ✅ Done | `crates/desktop/src/lib.rs:227,284,1167-1175,1277`<br>`ui/src/components/NativeMenuBridge.tsx:50-65`<br>**Source** `docs/desktop-plan.md:111` | — |
| **F153** Open a specific issue from a verk URI | 5 | ✅ Done | `crates/desktop/src/lib.rs:177-224`<br>`ui/src/components/NativeMenuBridge.tsx:47`<br>`ui/src/App.tsx:103-180`<br>`crates/desktop/tests/native_contract.rs:77`<br>`ui/src/components/Layout.tsx:277-290`<br>`ui/src/pages/IssuesPage.tsx:165-170`<br>`crates/services/src/issues.rs:329-398`<br>`ui/e2e/conformance.spec.ts:30`<br>**Source** `docs/desktop-plan.md:111` · `docs/desktop-user-guide.md:25` | — |
| **F154** Native file dialogs and OS file drops | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:1180`<br>`crates/desktop/capabilities/default.json:26-35`<br>`ui/src/pages/IssuesPage.tsx:457,1018`<br>`ui/src/components/NativeMenuBridge.tsx:68-73`<br>`rg -n verk:file-drop ui/src = NativeMenuBridge emitter only`<br>**Source** `docs/desktop-plan.md:111` | Plugin permissions and a drop listener exist. The bridge emits verk:file-drop without a consuming attachment workflow. No native dialog caller found. |
| **F155** Configure Cursor, Claude, Codex, VS Code and Windsurf MCP | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:107-173,989-1011`<br>`ui/src/pages/SettingsHubPage.tsx:520`<br>`crates/desktop/tests/native_contract.rs:44,158`<br>`ui/src/pages/McpHubPage.tsx:50-103,200-243`<br>`crates/desktop/src/lib.rs:1064-1075`<br>`crates/cli/src/main.rs:183-210`<br>**Source** `docs/desktop-plan.md:111` · `docs/status/IMPLEMENTATION_PLAN.md:973 (CLI-008)` · `docs/mcp.md:18-31,203-215` | The hub writes host-specific paths through a common JSON merge. Successful discovery, authorization and tool calls for each named host remain unverified. |
| **F156** Clean Windows acceptance of all native behaviors | 5 | ❓ Unknown | `.github/workflows/desktop.yml:116-117`<br>`scripts/desktop-smoke.mts:22-34`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>`bun scripts/desktop-smoke.mts --matrix = 3 platforms, 5 journey names each`<br>**Source** `docs/desktop-plan.md:113` · `docs/status/IMPLEMENTATION_PLAN.md:973 (CLI-008)` | The Windows checklist and helper tests do not provide a packaged machine run covering the tray, multiple windows, shortcuts and OS integration. |
| **F157** VS Code SecretStorage migration, sign-in, create and open issue command wiring | 5 | ✅ Done | `extensions/vscode/extension.js:35,50-61,82`<br>`extensions/vscode/extension.test.js:1`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:841 (CLI-002)` | — |
| **F158** SDK request pipeline, cancellation, timeouts, conflicts and 16 declared method/path pairs | 5 | ✅ Done | `sdk/verk.ts:24,44,131,165,221,279,314,368`<br>`crates/server/tests/openapi_contract.rs:72`<br>`sdk/verk.test.ts:1`<br>`sdk/operations.test.ts:1-45`<br>`sdk/openapi-operations.json:1-15`<br>`bun run --cwd sdk test = 51 passed`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:819 (CLI-001)` · `docs/status/DEVELOPMENT.md:35` | The 16-operation baseline is covered. The current manifest names 39 methods. |
| **F159** Fully typed SDK operation contracts and live integration suite | 5 | 🔄 Partial | `crates/server/src/openapi.rs:199,240`<br>`sdk/verk.ts:620-660`<br>`scripts/check-contract-drift.mts:42-76`<br>`sdk/operations.test.ts:83-126`<br>`ui/e2e/conformance.spec.ts:27`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:819 (CLI-001)` · `.kilo/plans/1798207940609-complete-phases-4-7.md:107-115` | All 39 methods have manifest entries. Mock responses and sampled live flows leave operation-specific schemas and a complete live client matrix open. |

### Desktop phase 6


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F160** Mandatory Rust formatting, lint and workspace test gates | 6 | ✅ Done | `.github/workflows/desktop.yml:90-104`<br>`crates/server/Cargo.toml:25-31`<br>`crates/server/Cargo.toml:28-32`<br>**Source** `docs/desktop-plan.md:75` · `docs/status/IMPLEMENTATION_PLAN.md:997 (QA-001)` | — |
| **F161** Crash and power-loss durability | 6 | 🔄 Partial | `crates/db/tests/crash_recovery.rs:8`<br>`crates/db/src/pool.rs:422`<br>**Source** `docs/desktop-plan.md:117` · `docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004)` | WAL recovery is tested. No host power interruption, process-kill matrix or durability record for an interrupted filesystem write. |
| **F162** Create and hash SQLite backups, verify integrity and stage at an unused destination | 6 | ✅ Done | `crates/services/src/operations.rs:113,179,229`<br>`crates/db/src/pool.rs:400`<br>`crates/server/tests/hardening.rs:324`<br>**Source** `docs/desktop-plan.md:117` | — |
| **F163** CLI restore over an existing offline installation | 6 | ✅ Done | `crates/cli/src/main.rs:123-124`<br>`crates/services/src/operations.rs:229-260`<br>`crates/cli/src/main.rs:125-135`<br>`crates/services/src/operations.rs:312-362`<br>`crates/services/tests/offline_recovery.rs:1-60`<br>**Source** `docs/desktop-plan.md:117` · `docs/desktop-user-guide.md:44` | — |
| **F164** Manual backup from Settings | 6 | ✅ Done | `ui/src/pages/SettingsHubPage.tsx:716`<br>`crates/desktop/src/lib.rs:939-951,1325`<br>**Source** `docs/desktop-plan.md:117` | — |
| **F165** Upgrade a synthetic prior SQLite schema and reject corrupt, modified and future migrations | 6 | ✅ Done | `crates/db/tests/migration_upgrade.rs:54,69,238,279,299,325`<br>`crates/db/src/pool.rs:264`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1036 (QA-003)` | — |
| **F166** Enforce measured release performance budgets | 6 | 🔄 Partial | `crates/server/tests/perf_budget.rs:43,79,90`<br>`.github/workflows/desktop.yml:104`<br>`crates/server/tests/perf_budget.rs:134-156,196-209`<br>**Source** `docs/desktop-plan.md:117` · `docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004)` | HTTP assertions enforce p95 on small data. Missing sustained p50 and p99 limits, reference hardware, large collections and UI timing gates. |
| **F167** Authorization matrix across all credential, role, resource and transport combinations | 6 · P8 | 🔄 Partial | `crates/server/tests/authorization_matrix.rs:71`<br>`crates/services/tests/phase3_core.rs:18`<br>`crates/server/tests/teams_contract.rs:179`<br>`crates/server/tests/authorization_matrix.rs:190-351`<br>`crates/services/src/phase4_completion.rs:950-1026`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1017 (QA-002)` · `PLAN.md:19 (Phase 8)` | Tests cover selected sessions, keys, outsider and service account denials. Missing exhaustive OAuth, guest, role, transport and restricted knowledge combinations. |
| **F168** Repeatable webhook and secret-redaction test gates | 6 | ✅ Done | `crates/services/tests/event_inventory.rs:215-227`<br>`crates/server/tests/security_audit.rs:129-150`<br>`crates/services/src/integrations.rs:53,193`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004)` | — |
| **F169** Team diagnostics JSON, ZIP, logs and final security review | 6 | 🔄 Partial | `crates/services/src/operations.rs:61,364-385`<br>`crates/server/src/rest.rs:1944-1984`<br>`crates/server/tests/security_audit.rs:139`<br>`crates/server/tests/governance_contract.rs:100-170`<br>`docs/status/evidence/hardening.md:5-17`<br>**Source** `docs/desktop-plan.md:117` · `docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004)` | JSON and ZIP checks pass. Full log collection, all credential types and independent final review have no retained signoff. |
| **F170** Both themes, keyboard, zoom, motion, contrast and assistive technology | 6 | 🔄 Partial | `ui/e2e/accessibility.spec.ts:58,70`<br>`ui/lighthouse.config.cjs:1-24`<br>`docs/status/evidence/accessibility.md:3-8`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:952 (CLI-007)` | Automated theme, focus and axe checks exist. Lighthouse is limited to authentication pages. Manual assistive technology and full packaged coverage remain unverified. |
| **F171** CI matrices and retained evidence | 6 | 🔄 Partial | `.github/workflows/desktop.yml:9-18,55-56,72-85,116-117,144-146`<br>`.github/workflows/release-desktop.yml:55`<br>`.github/workflows/release-desktop.yml:137-182,236-252,304`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:997 (QA-001)` | CI runs platform checks. The packaging job prints help and a matrix. Release publication does not depend on a successful readiness or real installer gate. |
| **F172** Reject incomplete tasks, parity and release evidence | 6 | ✅ Done | `scripts/check-release-readiness.mts:93-168`<br>`scripts/generate-parity-ledger.mts:335-395`<br>`scripts/generate-parity-ledger.mts:178`<br>`docs/status/evidence/catalog.json:1-12`<br>`bun run release:check = exit 1, 963 findings`<br>`bun scripts/generate-parity-ledger.mts --self-test = 8 rejection paths and valid decisions passed`<br>`scripts/check-release-readiness.mts:13-32`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1078 (QA-005)` | The gate rejects stale evidence as intended. Its failure is recorded under release readiness. |

### Desktop phase 7


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F173** Signed updater discovery, platform manifest and authenticity checks | 7 | 🛑 Broken | `crates/desktop/src/lib.rs:1182`<br>`crates/desktop/tauri.conf.json:28-36,56-66`<br>`scripts/verify-desktop-artifacts.mts:54-73`<br>`crates/desktop/tauri.conf.json:57-66`<br>`ui/src/components/AppUpdater.tsx:113-149`<br>`.github/workflows/release-desktop.yml:150-173,252-299`<br>`crates/desktop/src/lib.rs:781-805,880-914`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1100 (REL-001)` | A failed signed update check falls back to GitHub. URL, extension and size checks do not verify installer authenticity. Release signing and latest.json are optional. |
| **F174** Back up, download and install an available update | 7 | 🔄 Partial | `ui/src/components/AppUpdater.tsx:167-234`<br>`crates/desktop/src/lib.rs:781-805,880-914`<br>`crates/desktop/src/lib.rs:939-951`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1100 (REL-001)` | Backup, download and install are connected. No signed N−1 to N installation or tampered-package rejection run. Fallback has the authenticity gap above. |
| **F175** Capture the old database before upgrading | 7 | ✅ Done | `crates/desktop/src/lib.rs:1127-1129`<br>`crates/services/src/lib.rs:56-70`<br>`crates/db/src/pool.rs:176`<br>`crates/desktop/src/lib.rs:1110-1129`<br>`crates/services/src/operations.rs:261-289`<br>**Source** `docs/desktop-plan.md:121` | — |
| **F176** Offline rollback, sidecar preservation and binary recovery | 7 | 🔄 Partial | `crates/desktop/src/lib.rs:959-982`<br>`crates/desktop/src/lib.rs:1092-1098`<br>`ui/src/pages/SettingsHubPage.tsx:738`<br>`crates/services/src/operations.rs:303-362`<br>`docs/runbooks/desktop-cutover.md:19-27`<br>**Source** `docs/desktop-plan.md:121` · `docs/status/IMPLEMENTATION_PLAN.md:1182 (REL-005)` | Offline restore preserves files and staged rollback has a UI. Binary downgrade and compatible data recovery together have no package rehearsal. |
| **F177** macOS signing, notarization and DMG qualification | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:108-122,185-234`<br>`docs/runbooks/macos-signing.md:1-23`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1122 (REL-002)` | macOS bundle targets and instructions exist. No mandatory platform signing, stapling verification or qualified DMG evidence in this workflow. |
| **F178** Windows NSIS and MSI Authenticode signing | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:108-122,185-234`<br>`docs/runbooks/windows-signing.md:1-19`<br>`crates/desktop/tauri.conf.json:35-55`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1142 (REL-003)` | NSIS and MSI are configured. Authenticode signing and verification are absent from the publish steps inspected. Updater signatures are a separate control. |
| **F179** DEB and AppImage metadata, checksums and provenance | 7 | 🔄 Partial | `crates/desktop/tauri.conf.json:35-41`<br>`.github/workflows/release-desktop.yml:231-234`<br>`scripts/verify-desktop-artifacts.mts:32-54`<br>`.github/workflows/release-desktop.yml:252-299`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1162 (REL-004)` | Targets, metadata and checksums exist. Retained signed package provenance and clean distribution-specific checks are missing. |
| **F180** Signed clean-install, upgrade, rollback, link and uninstall matrix | 7 | ❓ Unknown | `scripts/desktop-smoke.mts:46-64`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>`docs/runbooks/desktop-cutover.md:3-8`<br>`bun scripts/desktop-smoke.mts --matrix = 3 platforms, 5 journey names each`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1182 (REL-005)` | The matrix names journeys and the smoke note describes helpers. No signed artifact-linked results for all five journeys on each package. |
| **F181** Desktop orientation, data locations and agent quickstart | 7 | ✅ Done | `README.md:30-39`<br>`docs/desktop-user-guide.md:3-38`<br>`docs/agent-quickstart.md:1-30`<br>**Source** `docs/desktop-plan.md:121` | — |
| **F182** Keep CLI, SDK and operator procedures synchronized | 7 | 🔄 Partial | `crates/cli/src/main.rs:81-157,183-225`<br>`sdk/verk.ts:131-368`<br>`docs/desktop-user-guide.md:27-46`<br>`.agents/skills/verk/references/development.md:12-24`<br>`sdk/README.md:1-23`<br>`ui/src/pages/McpHubPage.tsx:50-103`<br>**Source** `docs/desktop-plan.md:121` · `docs/mcp.md:18-31` | Type checks pass for selected DTOs. CLI client options, SDK coverage and installed skill guidance diverge from the desktop hub and current server. |
| **F183** Remove active Next.js, Prisma, Docker, Vercel and web service entry points | 7 | ✅ Done | `Cargo.toml:1-14`<br>`package.json:1-15`<br>`docs/decisions/0028-rust-desktop-rewrite.md:50-61`<br>**Source** `docs/desktop-plan.md:121` | — |
| **F184** Freeze, approve, distribute and monitor a releasable candidate | 7 | 🛑 Broken | `docs/runbooks/desktop-cutover.md:3-30`<br>`docs/status/RELEASE_READINESS.md:3-11`<br>`scripts/check-release-readiness.mts:93-168`<br>`.github/workflows/release-desktop.yml:236-304`<br>`bun run release:check = exit 1, 963 findings`<br>`.github/workflows/deploy-site.yml:21-39`<br>`site/app.js:79-94,128-164`<br>`.github/workflows/release-desktop.yml:137-182`<br>**Source** `docs/status/IMPLEMENTATION_PLAN.md:1202 (REL-006)` | Readiness exits 1 on the original clean commit. Publishing can proceed independently. No matching approval, signed package matrix or monitoring record. |
| **F185** Close every legacy contract by test, reviewed replacement or accepted gap | 7 | 🛑 Broken | `docs/status/evidence/catalog.json:1-12`<br>`scripts/generate-parity-ledger.mts:178`<br>`docs/parity.md:9-21`<br>`bun run contracts:check = exit 1, catalog commit mismatch`<br>`scripts/check-release-readiness.mts:108-140`<br>**Source** `docs/desktop-plan.md:123` · `docs/status/IMPLEMENTATION_PLAN.md:1078 (QA-005)` | All ten evidence records cite a previous commit. The generator rejects them and operation comparisons reveal unaccounted differences. |

### Linear program L0


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F186** Reference capture, consumer inventory and environment separation | L0 | 🔄 Partial | `crates/services/tests/linear_contract.rs:11`<br>`scripts/capture-reference-issue.mts:1-40`<br>**Source** `docs/linear-master-plan.md:167-179` | Issue capture and schema pin exist. No current authorized workspace, tool, SDK consumer, environment and visual baseline. |
| **F187** Importer corrections and read-only canaries | L0 | 🔄 Partial | `crates/services/tests/linear_contract.rs:11`<br>`crates/services/src/import_export.rs:895-905`<br>`crates/services/src/import_export/issues.graphql:1-9`<br>**Source** `docs/linear-master-plan.md:180-192` | One issue selection is pinned. Seven successful source selections and read-only canary runs have no supporting trace. |

### Linear program L1


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F188** Workspace identity, nested teams, common labels and cross-team portfolio | L1 | 🔄 Partial | `crates/db/migrations/0001_initial.sql:52,270`<br>`crates/services/src/teams.rs:146,980`<br>`crates/server/src/route_catalog.rs:137-151`<br>**Source** `docs/linear-master-plan.md:201-214` | Membership and team records exist. Full nested team, workspace label, alias and cross-team portfolio behavior is missing. |
| **F189** Exact workflow identity, duplicate and intake semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:697-721`<br>`crates/services/src/workflow.rs:42,97`<br>`crates/services/src/webhooks_inbound.rs:180-181`<br>`crates/services/src/import_export/issues.graphql:5`<br>**Source** `docs/linear-master-plan.md:215-232` | Reordering and merge completion pair status. Import retains a state category, losing source workflow identity and full duplicate semantics. |
| **F190** Distinct archive, deletion, automated closing and recovery semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:1051,1120`<br>`crates/services/src/issues_extra.rs:221,252`<br>`crates/services/src/operations.rs:20`<br>**Source** `docs/linear-master-plan.md:233-245` | Archive, recovery and retention exist. Missing evidence for automatic closure, cascading lifecycle rules and legacy tombstone semantics. |
| **F191** Compatibility schema and operational source mapping | L1 | 🔄 Partial | `crates/db/migrations/0001_initial.sql:270,698,1589,1974`<br>`crates/services/src/import_export.rs:895-905`<br>`crates/services/src/import_export/linear.rs:353-409`<br>**Source** `docs/linear-master-plan.md:246-266` | Source issue mappings exist. Other historical entities and their relationships lack an equivalent migration graph. |

### Linear program L2


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F192** Source discovery, manifest, graph import and cutover | L2 | 🔄 Partial | `crates/services/src/import_export.rs:210,874`<br>`crates/server/src/route_catalog.rs:238-241`<br>`crates/services/src/import_export/issues.graphql:1-9`<br>`crates/services/src/import_export/linear.rs:235-282`<br>**Source** `docs/linear-master-plan.md:275-308` | CSV and single-team issue pagination exist. Missing source-wide discovery, complete manifest, relationship stages and cutover rehearsal. |
| **F193** Source attribution, idempotency, checkpoints and deltas | L2 | 🔄 Partial | `crates/services/src/import_export.rs:895-905`<br>`crates/services/tests/import_export_contract.rs:124`<br>`crates/services/src/import_export/linear.rs:353-409,478`<br>**Source** `docs/linear-master-plan.md:309-331` | Page commits and stable source IDs support replay. Missing author attribution, delta reconciliation and deletion tracking. |
| **F194** Migrate embedded media and rewrite references with checksums | L2 | ⏳ Pending | `crates/services/src/storage.rs:53`<br>`crates/services/src/import_export.rs:895-905`<br>`crates/services/src/import_export/issues.graphql:1-9`<br>`docs/desktop-workflows.md:21-25`<br>**Source** `docs/linear-master-plan.md:332-342` | The import query has no files. No authenticated media migration, checksum reconciliation or embedded URL rewrite stage. |
| **F195** Interoperable export and complete workspace recovery | L2 | 🔄 Partial | `crates/services/src/import_export.rs:971-1009`<br>`crates/services/src/operations.rs:113,229`<br>`crates/services/src/import_export/archive.rs:150-245`<br>`docs/desktop-workflows.md:27-31`<br>**Source** `docs/linear-master-plan.md:343-354` | Local ZIP and SQLite recovery are separate. No complete graph, identity, file and external asset restore rehearsal. |

### Linear program L3


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F196** Workspace GraphQL, Relay filters and compatible mutations | L3 | 🔄 Partial | `crates/server/src/graphql.rs:518-562`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>**Source** `docs/linear-master-plan.md:362-388` | The shared API returns arrays and JSON wrappers. Missing workspace-wide Relay cursors, filters and mutation coverage. |
| **F197** Pinned upstream SDK drop-in acceptance | L3 | ⏳ Pending | `sdk/package.json:1-13`<br>`sdk/verk.ts:44`<br>`crates/services/tests/linear_contract.rs:11`<br>`sdk/linear-documents.test.ts:1-9`<br>**Source** `docs/linear-master-plan.md:389-405` | The local SDK and standalone SDL checks do not run a pinned upstream client against Verk. No upstream acceptance suite located. |
| **F198** Tool, resource, identifier and sharing compatibility | L3 | 🔄 Partial | `crates/server/src/mcp.rs:87-120,560`<br>`crates/server/tests/mcp_contract.rs:119`<br>`crates/server/src/mcp.rs:528-565`<br>**Source** `docs/linear-master-plan.md:406-437` | Legacy identifier, resource and tool coverage exceeds the selected profiles. Full caller and sharing behavior remains unverified. |
| **F199** Dual-format webhook contracts and replay reliability | L3 | 🔄 Partial | `crates/services/src/integrations.rs:415,525`<br>`crates/services/src/events.rs:48-68`<br>`crates/services/tests/event_inventory.rs:114`<br>`crates/services/src/events.rs:48-67`<br>**Source** `docs/linear-master-plan.md:438-458` | Signing and retries exist for a subset. Missing complete legacy envelopes, subscriber filters and independently replayed deliveries. |

### Linear program L4


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F200** Rich multi-property composer, templates and automatic drafts | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:324,457`<br>`crates/services/src/issues.rs:1693`<br>`ui/src/pages/IssuesPage.tsx:173-184,1250`<br>**Source** `docs/linear-master-plan.md:466-482` | In-memory drafts and schedule controls exist. No complete rich creation, automatic durable drafts and template selection journey. |
| **F201** Full issue detail navigation, rich editing, hierarchy and lifecycle | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:170,441,1367`<br>`crates/services/src/issues_extra.rs:67,502`<br>**Source** `docs/linear-master-plan.md:483-503` | Issue editing and links exist. Rich editing, subscriber controls, conversion and previous/next navigation remain incomplete. |
| **F202** Virtualized tables, swimlanes, nested filtering and display defaults | L4 | 🔄 Partial | `crates/services/src/views_search.rs:78`<br>`ui/src/pages/IssuesPage.tsx:422,970,1018`<br>**Source** `docs/linear-master-plan.md:504-524` | List, board and basic filters exist. Missing virtualization, swimlanes, nested display filters and persisted view defaults. |
| **F203** Two keyboard maps and complete shortcut registry | L4 | 🔄 Partial | `ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31`<br>**Source** `docs/linear-master-plan.md:525-555` | Palette and selected shortcuts exist. No selectable two-map registry and complete key-by-key acceptance results. |

### Linear program L5


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F204** Priority inbox, reminders, grouping and multi-channel notifications | L5 | 🔄 Partial | `crates/services/src/customers_inbox.rs:1127,1217`<br>`crates/server/src/route_catalog.rs:222-223`<br>`crates/services/src/customers_inbox.rs:1389-1475`<br>`ui/src/pages/TriageAndInboxPages.tsx:277-300`<br>**Source** `docs/linear-master-plan.md:562-574` | Grouping, snooze and personal reminders exist. Priority sorting and outbound digest, push and email paths remain incomplete. |
| **F205** Four personal work tabs and independent display preferences | L5 | 🔄 Partial | `crates/services/src/views_search.rs:696`<br>`crates/server/src/route_catalog.rs:161`<br>`ui/src/App.tsx:135-180`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:377-410`<br>**Source** `docs/linear-master-plan.md:575-585` | Four query tabs are present. Independent layouts, filters and display preference persistence per tab are missing. |
| **F206** Assignment, wake-up, required properties and SLA triage | L5 | 🔄 Partial | `crates/services/src/workflow.rs:254,294`<br>`crates/services/src/phase4_areas1_4.rs:1142`<br>`crates/server/src/route_catalog.rs:160`<br>`crates/services/src/phase4_completion.rs:199-301`<br>**Source** `docs/linear-master-plan.md:586-598` | Queue decisions and rule application exist. No complete required-property, rotation, wake-up and SLA escalation workflow. |
| **F207** Automatic cycles, exceptions, capacity and burndown | L5 | 🔄 Partial | `crates/services/src/planning_extra.rs:121`<br>`crates/db/migrations/0001_initial.sql:1613,1641`<br>`ui/src/pages/DocsAndCyclesPages.tsx:485`<br>**Source** `docs/linear-master-plan.md:599-613` | Manual lifecycle and history exist. Automatic scheduling exceptions, capacity and burndown experience are incomplete. |
| **F208** Nested portfolio, timelines, status updates and Pulse | L5 | 🛑 Broken | `crates/services/src/planning.rs:298`<br>`crates/services/src/portfolio_and_templates.rs:115,159`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:107`<br>`crates/services/src/phase4_completion.rs:643`<br>`crates/db/migrations/0001_initial.sql:357-374`<br>`SQLite 3.50.4 EXPLAIN = no such column: description`<br>**Source** `docs/linear-master-plan.md:614-631` | Initiative editing fails SQL preparation. Multi-team timeline editing and Pulse distribution also remain incomplete. |
| **F209** Nested knowledge, real-time editing, embeds and export | L5 | 🔄 Partial | `crates/services/src/knowledge.rs:320,665`<br>`crates/server/src/route_catalog.rs:317`<br>`ui/src/pages/DocsAndCyclesPages.tsx:151`<br>`crates/server/src/collab.rs:89-105`<br>`ui/src/pages/DocsAndCyclesPages.tsx:378-382`<br>**Source** `docs/linear-master-plan.md:632-652` | Text relay and Markdown export exist. Conflict-safe simultaneous editing, rich embeds, nested navigation and full export are incomplete. |

### Linear program L6


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F210** Customer demand aggregation and communication | L6 | 🔄 Partial | `crates/services/src/customers_inbox.rs:326,470,957`<br>`crates/server/src/route_catalog.rs:209-216`<br>`crates/services/src/customers_inbox.rs:520-554`<br>**Source** `docs/linear-master-plan.md:658-667` | Contact history, requests and progress links exist. Demand aggregation, impact filters and communication workflows are incomplete. |
| **F211** Release stages, commit attribution and deployment history | L6 | 🔄 Partial | `crates/services/src/planning.rs:694`<br>`crates/services/src/phase4_areas5_12.rs:109`<br>`crates/server/src/route_catalog.rs:312`<br>`crates/services/src/phase4_completion.rs:684-794`<br>**Source** `docs/linear-master-plan.md:668-678` | Pipeline and release objects exist. Missing deployment ingestion, commit attribution and end-to-end stage history. |
| **F212** Interactive metrics, shared dashboards and scheduled reports | L6 | 🔄 Partial | `crates/services/src/reporting.rs:223,591`<br>`crates/services/src/governance.rs:413`<br>`crates/server/src/route_catalog.rs:299-300`<br>`crates/services/src/phase4_completion.rs:1054-1079`<br>**Source** `docs/linear-master-plan.md:679-695` | The report runner returns generic analytics and flow with metric metadata. Missing computed dimensions, dashboard interaction and scheduled delivery. |
| **F213** Nested automation designer, dry runs, priority and recovery | L6 | 🔄 Partial | `crates/services/src/workflow.rs:470,713,955`<br>`crates/server/src/route_catalog.rs:189-190`<br>**Source** `docs/linear-master-plan.md:696-712` | Rules can run. No complete nested designer, simulation, priority management and recovery UI. |
| **F214** Connector ecosystem, diagnostics and replay | L6 | 🔄 Partial | `crates/server/src/route_catalog.rs:252-255`<br>`crates/services/src/webhooks_inbound.rs:195-230`<br>`crates/server/src/rest_completion.rs:707-813`<br>**Source** `docs/linear-master-plan.md:713-725` | Selected webhooks and intake exist. Missing full provider lifecycle, Teams, Jira, design and calendar coverage with diagnostics. |

### Linear program L7


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F215** Canonical workspace URLs, alias preservation and migration redirects | L7 | 🛑 Broken | `ui/src/App.tsx:103-180`<br>`crates/desktop/src/lib.rs:177-215`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:461-486`<br>**Source** `docs/linear-master-plan.md:731-755` | The redirect reads teamKey and identifier but ignores workspaceSlug and nested paths. Alias and detail round-trips fail by construction. |
| **F216** Administrative policies, identity, credentials and operator console | L7 | 🔄 Partial | `ui/src/pages/SettingsHubPage.tsx:120-198`<br>`crates/server/src/route_catalog.rs:137-152,246-256`<br>`crates/services/src/federated_auth.rs:924-1000`<br>**Source** `docs/linear-master-plan.md:756-776` | Settings and scoped credentials exist. Federation, private team policy and unified administrative controls are incomplete. |
| **F217** Visual consistency and inclusive states | L7 | 🔄 Partial | `ui/src/main.tsx:7-12`<br>`ui/e2e/workspace.spec.ts:71`<br>`ui/e2e/accessibility.spec.ts:70`<br>`ui/e2e/accessibility.spec.ts:58-70`<br>**Source** `docs/linear-master-plan.md:777-791` | Theme and keyboard tests cover a subset. Visual comparison, all interaction states and inclusive review lack full evidence. |
| **F218** Production web certification under the former hosting model | L7 | ❓ Unknown | `docs/decisions/0028-rust-desktop-rewrite.md:4-11`<br>`docs/process/launch-readiness-2026-12-17.md:1-8`<br>**Source** `docs/linear-master-plan.md:792-806` | ADR 0028 retires this target. The historical launch notes cannot establish an external production deployment or certification. |

### Linear program L8


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F219** Asks portals, request discussions and approvals | L8 | 🔄 Partial | `crates/services/src/webhooks_inbound.rs:234,263`<br>`crates/server/src/route_catalog.rs:255`<br>`ui/src/App.tsx:103-180`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:204-237`<br>**Source** `docs/linear-master-plan.md:812-827` | Link intake exists with a requester field mismatch (F103). Missing builder, requester conversations, approvals and status portal. |
| **F220** Provider-authorized code reviews | L8 | ⏳ Pending | `crates/services/src/webhooks_inbound.rs:32,88`<br>`ui/src/App.tsx:135-180`<br>`crates/server/src/route_catalog.rs:252-254`<br>**Source** `docs/linear-master-plan.md:828-847` | Git callbacks link issues. No provider review inbox, diff threads, review criteria, checks or merge interface found. |
| **F221** Integration manifests, extension catalog, health and revocation | L8 | 🔄 Partial | `crates/services/src/identity_extra.rs:108,151`<br>`crates/server/src/route_catalog.rs:295-296`<br>`crates/services/src/events.rs:48`<br>**Source** `docs/linear-master-plan.md:848-863` | Registration and callbacks exist. No full extension catalog, manifest lifecycle, health management and revocation journey. |

### Linear program L9


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F222** AI gateway, retrieval, drafting, suggestions, summaries and spending controls | L9 | 🔄 Partial | `crates/services/src/embeddings.rs:145-165`<br>`crates/services/src/views_search.rs:841`<br>`crates/server/src/mcp.rs:185`<br>**Source** `docs/linear-master-plan.md:869-889` | Embeddings and search exist. No model gateway, permission-aware generation, summaries, suggestions or spend policy. |
| **F223** Isolated coding jobs, validation and human-reviewed PR delivery | L9 | 🔄 Partial | `crates/services/src/agents.rs:248,334,441`<br>`crates/services/src/jobs.rs:531-691`<br>**Source** `docs/linear-master-plan.md:890-930` | Agent claims and results exist. Missing isolated repository execution, bounded validation, branch controls and reviewed PR handoff. |
| **F224** Review agent, criteria, findings and human resolution | L9 | ⏳ Pending | `crates/server/src/mcp.rs:185-553`<br>`crates/server/src/route_catalog.rs:230-237`<br>`crates/services/src/jobs.rs:531-691`<br>**Source** `docs/linear-master-plan.md:931-940` | No pull-request analysis worker or attributable findings and dismissal flow found in the tool or job inventory. |
| **F225** Installable agent skills, delegation, approvals and results | L9 | 🔄 Partial | `crates/services/src/agents.rs:863`<br>`crates/server/src/route_catalog.rs:230-237`<br>`crates/server/src/mcp.rs:1119`<br>`crates/desktop/src/lib.rs:1018-1075`<br>`ui/src/pages/McpHubPage.tsx:231-243`<br>`crates/services/src/skill_bundle.rs:16-35`<br>**Source** `docs/linear-master-plan.md:941-947` | Skill bundles install and claims track work. Missing full delegation lifecycle and approval support beyond issue edits. |

### Linear program L10


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F226** Desktop and browser platform qualification | L10 | 🔄 Partial | `crates/desktop/src/lib.rs:1082,1167-1211`<br>`crates/desktop/tauri.conf.json:28-40`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>**Source** `docs/linear-master-plan.md:953-978` | Desktop and browser clients exist. No complete device certification. ADR 0028 supersedes the remote PWA host model. |
| **F227** Android and iOS, touch, share, push, camera and background sync | L10 | ⏳ Pending | `Cargo.toml:1-10`<br>`ui/package.json:16-25`<br>`docs/status/audit-scope.json:16-20`<br>**Source** `docs/linear-master-plan.md:979-998` | Explicitly excluded by the current audit scope. No iOS or Android project, push, share, camera or background synchronization implementation found. |

### Linear program L11


| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| **F228** Enterprise performance, isolation, resilience and final certification | L11 | 🔄 Partial | `.github/workflows/desktop.yml:48-56`<br>`crates/server/tests/perf_budget.rs:43,134,196-209`<br>**Source** `docs/linear-master-plan.md:1000-1029` | Local checks cover smaller workloads. Missing enterprise scale, resilience exercises, monitored cutover, localization and independent certification. |
| **F229** Optional entitlements and organizational usage administration | L11 | ⏳ Pending | `crates/server/src/route_catalog.rs:124-317`<br>`ui/src/App.tsx:103-180`<br>`crates/server/src/route_catalog.rs:348-371`<br>**Source** `docs/linear-master-plan.md:1000-1029` | No usage metering, optional entitlement routes or administration screens found in the router and SPA. |

### Structural comparison of all 952 legacy contracts

This comparison tests presence only. The ledger reports 745 verified and 207 replaced across 908 solo and 44 organization contracts. Every row references one of ten catalog entries. All ten point to source or test files at the older commit. The original inventory still has 952 MISSING markers. The counts below are independent of those labels.

For REST, compare method and literal path after normalizing bracketed parameters and Axum captures to a common placeholder. GraphQL compares root kind and field name. MCP compares exact tool names in the full and Linear profiles. Jobs and events compare exact strings. The same current name can match in more than one surface. A match does not prove schemas, authorization, delivery or replay. Pages include redirects and nested routes. Actions have moved to services. Those two surfaces require explicit behavioral mappings.

| Surface | Legacy | Current | Names found | Unmatched | Current source |
| --- | --- | --- | --- | --- | --- |
| API method and path | 307 | 341 | 190 | 117 | crates/server/src/route_catalog.rs:124-371 |
| Team GraphQL | 51 | 26 | 22 | 29 | crates/server/tests/snapshots/current_graphql_schema.graphql:55-84 |
| Linear GraphQL | 116 | 26 | 14 | 102 | crates/server/src/graphql.rs:524-562 |
| Verk MCP | 81 | 51 | 31 | 50 | crates/server/src/mcp.rs:185-595 |
| Linear MCP | 45 | 9 | 7 | 38 | crates/server/src/mcp.rs:528-565 |
| Jobs | 17 | 17 | 17 | 0 | crates/services/src/jobs.rs:12-29,531-690 |
| Domain events | 83 | 27 | 22 | 61 | crates/services/src/events.rs:16-44 |
| Webhook subscriptions | 45 | 18 | 11 | 34 | crates/services/src/events.rs:48-67 |
| Pages | 99 | Nested SPA | — | — | ui/src/App.tsx:103-180 and ui/src/pages/WorkspaceExtrasPages.tsx:461-486 |
| Server actions | 108 | REST and services | — | — | crates/server/src/route_catalog.rs:124-371 and crates/server/tests/phase4_parity.rs:41 |

**The counts measure different things.** The 341 current method/path pairs include endpoints absent in the reference. For example, the legacy MCP bulk update operation lacks a name match, while REST has a bulk endpoint at `crates/server/src/route_catalog.rs:267`. Both GraphQL endpoints share one schema. All 17 job names remain, yet the generic import fallback records source_required at `crates/services/src/import_export.rs:874-906`.

<details>
<summary>Contract lookup by surface, source line and comparison result</summary>

Numbers below are `docs/parity.md` lines. For HTTP matches the arrow gives the line in `crates/server/src/route_catalog.rs`. See F004, F009, F116, F120–F121, F146 and F185 for behavioral status.

**Pages**

Requires journey comparison (99)

- 27 `/forgot` · 28 `/invite/[token]` · 29 `/invite/workspace/[token]` · 30 `/login` · 31 `/register`
- 32 `/reset/[token]` · 33 `/verify/[token]` · 34 `/about` · 35 `/docs` · 36 `/`
- 37 `/privacy` · 38 `/terms` · 39 `/[workspaceSlug]/cycle/[cycle]` · 40 `/[workspaceSlug]/document/[doc]/[[...tab]]` · 41 `/[workspaceSlug]/inbox`
- 42 `/[workspaceSlug]/initiative/[...rest]` · 43 `/[workspaceSlug]/initiatives` · 44 `/[workspaceSlug]/issue/[identifier]/[[...slug]]` · 45 `/[workspaceSlug]/my-issues/[[...tab]]` · 46 `/[workspaceSlug]/project/[project]/[[...tab]]`
- 47 `/[workspaceSlug]/projects/[[...rest]]` · 48 `/[workspaceSlug]/settings/[[...rest]]` · 49 `/[workspaceSlug]/team/[teamKey]/[[...view]]` · 50 `/[workspaceSlug]/view/[view]/[[...tab]]` · 51 `/~offline`
- 52 `/account/api` · 53 `/account` · 54 `/ask/[token]` · 55 `/customer-progress` · 56 `/oauth/authorize`
- 57 `/onboarding` · 58 `/share/[token]` · 59 `/t/[teamSlug]/agent/brief` · 60 `/t/[teamSlug]/agent/context/[snapshotId]` · 61 `/t/[teamSlug]/automations`
- 62 `/t/[teamSlug]/board` · 63 `/t/[teamSlug]/calendar` · 64 `/t/[teamSlug]/customers/[customerId]` · 65 `/t/[teamSlug]/customers/demand` · 66 `/t/[teamSlug]/customers`
- 67 `/t/[teamSlug]/cycles/[cycleId]` · 68 `/t/[teamSlug]/cycles` · 69 `/t/[teamSlug]/dashboards` · 70 `/t/[teamSlug]/docs/[docId]/history` · 71 `/t/[teamSlug]/docs/[docId]`
- 72 `/t/[teamSlug]/docs` · 73 `/t/[teamSlug]/drafts` · 74 `/t/[teamSlug]/inbox` · 75 `/t/[teamSlug]/initiatives/[initiativeId]/updates` · 76 `/t/[teamSlug]/initiatives`
- 77 `/t/[teamSlug]/insights/builder` · 78 `/t/[teamSlug]/insights` · 79 `/t/[teamSlug]/intake` · 80 `/t/[teamSlug]/issues/[issueNumber]` · 81 `/t/[teamSlug]/issues`
- 82 `/t/[teamSlug]/issues/tmp/[tmpId]` · 83 `/t/[teamSlug]/my-issues/[[...tab]]` · 84 `/t/[teamSlug]` · 85 `/t/[teamSlug]/projects/[projectId]` · 86 `/t/[teamSlug]/projects/[projectId]/phases/[phaseId]`
- 87 `/t/[teamSlug]/projects/[projectId]/phases` · 88 `/t/[teamSlug]/projects/[projectId]/roadmap` · 89 `/t/[teamSlug]/projects` · 90 `/t/[teamSlug]/releases/[releaseId]` · 91 `/t/[teamSlug]/releases`
- 92 `/t/[teamSlug]/roadmap` · 93 `/t/[teamSlug]/settings/account` · 94 `/t/[teamSlug]/settings/agents` · 95 `/t/[teamSlug]/settings/api-keys` · 96 `/t/[teamSlug]/settings/api`
- 97 `/t/[teamSlug]/settings/appearance` · 98 `/t/[teamSlug]/settings/ask` · 99 `/t/[teamSlug]/settings/audit` · 100 `/t/[teamSlug]/settings/automations` · 101 `/t/[teamSlug]/settings/export`
- 102 `/t/[teamSlug]/settings/import/csv` · 103 `/t/[teamSlug]/settings/import` · 104 `/t/[teamSlug]/settings/labels` · 105 `/t/[teamSlug]/settings/members` · 106 `/t/[teamSlug]/settings/notifications`
- 107 `/t/[teamSlug]/settings/oauth` · 108 `/t/[teamSlug]/settings` · 109 `/t/[teamSlug]/settings/project-statuses` · 110 `/t/[teamSlug]/settings/system` · 111 `/t/[teamSlug]/settings/templates`
- 112 `/t/[teamSlug]/settings/views` · 113 `/t/[teamSlug]/settings/webhooks` · 114 `/t/[teamSlug]/settings/workflow` · 115 `/t/[teamSlug]/timeline` · 116 `/t/[teamSlug]/triage`
- 117 `/t/[teamSlug]/views` · 118 `/t/go` · 119 `/t` · 120 `/w/[workspaceSlug]/knowledge` · 121 `/w/[workspaceSlug]/knowledge/pages/[pageId]`
- 122 `/w/[workspaceSlug]/knowledge/pages/[pageId]/print` · 123 `/w/[workspaceSlug]/knowledge/search` · 124 `/w/[workspaceSlug]/knowledge/spaces/[spaceId]` · 125 `/w/[workspaceSlug]`

**Api Http Handlers**

No exact match (117)

- 144 `POST:/api/agent` · 145 `GET:/api/auth/[...nextauth]` · 146 `POST:/api/auth/[...nextauth]` · 152 `GET:/api/cron/cycles` · 162 `DELETE:/api/mcp/readonly`
- 165 `DELETE:/api/mcp` · 168 `DELETE:/api/mcp/teams/[teamId]` · 179 `PUT:/api/scim/Groups` · 180 `PATCH:/api/scim/Groups` · 196 `GET:/api/teams/[teamId]/agent/next`
- 209 `POST:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]/share` · 210 `PATCH:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]/updates/[updateId]` · 227 `GET:/api/teams/[teamId]/documents/[documentId]` · 238 `DELETE:/api/teams/[teamId]/export/linear/[runId]` · 243 `GET:/api/teams/[teamId]/hooks`
- 244 `POST:/api/teams/[teamId]/hooks` · 245 `DELETE:/api/teams/[teamId]/hooks` · 248 `PATCH:/api/teams/[teamId]/initiatives/[initiativeId]/updates` · 251 `PATCH:/api/teams/[teamId]/initiatives` · 252 `DELETE:/api/teams/[teamId]/initiatives`
- 253 `GET:/api/teams/[teamId]/insights` · 254 `POST:/api/teams/[teamId]/intake` · 259 `POST:/api/teams/[teamId]/issues/[issueId]/attachments` · 260 `DELETE:/api/teams/[teamId]/issues/[issueId]/attachments` · 263 `PATCH:/api/teams/[teamId]/issues/[issueId]/comments`
- 264 `DELETE:/api/teams/[teamId]/issues/[issueId]/comments` · 265 `PUT:/api/teams/[teamId]/issues/[issueId]/labels` · 266 `PATCH:/api/teams/[teamId]/issues/[issueId]/labels` · 269 `DELETE:/api/teams/[teamId]/issues/[issueId]/links` · 271 `GET:/api/teams/[teamId]/issues/[issueId]/presence`
- 273 `POST:/api/teams/[teamId]/issues/[issueId]/reactions` · 274 `DELETE:/api/teams/[teamId]/issues/[issueId]/relations/[relationId]` · 283 `POST:/api/teams/[teamId]/issues/[issueId]/sub-issues` · 284 `PUT:/api/teams/[teamId]/issues/[issueId]/sub-issues` · 285 `GET:/api/teams/[teamId]/issues/[issueId]/subscription`
- 286 `POST:/api/teams/[teamId]/issues/[issueId]/subscription` · 287 `DELETE:/api/teams/[teamId]/issues/[issueId]/subscription` · 288 `GET:/api/teams/[teamId]/issues/[issueId]/summary` · 289 `POST:/api/teams/[teamId]/issues/[issueId]/triage` · 291 `POST:/api/teams/[teamId]/issues/deleted/[issueId]/restore`
- 292 `GET:/api/teams/[teamId]/issues/deleted` · 295 `GET:/api/teams/[teamId]/issues/similar` · 296 `GET:/api/teams/[teamId]/issues/sync` · 297 `POST:/api/teams/[teamId]/issues/sync` · 300 `PATCH:/api/teams/[teamId]/labels`
- 301 `DELETE:/api/teams/[teamId]/labels` · 304 `GET:/api/teams/[teamId]/notifications/desktop` · 306 `POST:/api/teams/[teamId]/project-states/[stateId]/restore` · 307 `PATCH:/api/teams/[teamId]/project-states/[stateId]` · 311 `PUT:/api/teams/[teamId]/project-states`
- 314 `GET:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` · 315 `POST:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` · 316 `PATCH:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` · 317 `DELETE:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` · 318 `GET:/api/teams/[teamId]/projects/[projectId]/phases/analytics`
- 326 `PATCH:/api/teams/[teamId]/projects/[projectId]/updates` · 329 `GET:/api/teams/[teamId]/pulls` · 333 `POST:/api/teams/[teamId]/releases/pipelines/[pipelineId]/notes` · 334 `PATCH:/api/teams/[teamId]/releases/pipelines/[pipelineId]/notes` · 335 `PATCH:/api/teams/[teamId]/releases/pipelines/[pipelineId]`
- 338 `PUT:/api/teams/[teamId]/releases` · 343 `PATCH:/api/teams/[teamId]/statuses/[statusId]` · 344 `DELETE:/api/teams/[teamId]/statuses/[statusId]` · 345 `GET:/api/teams/[teamId]/statuses` · 346 `POST:/api/teams/[teamId]/statuses`
- 347 `PUT:/api/teams/[teamId]/statuses` · 359 `PATCH:/api/workspaces/[workspaceId]/approval-policies` · 361 `POST:/api/workspaces/[workspaceId]/backups/verify` · 362 `GET:/api/workspaces/[workspaceId]/credentials` · 363 `POST:/api/workspaces/[workspaceId]/credentials`
- 364 `DELETE:/api/workspaces/[workspaceId]/credentials` · 368 `GET:/api/workspaces/[workspaceId]/knowledge/exports/[jobId]` · 369 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/access` · 370 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets/[assetId]/content` · 371 `DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets/[assetId]/content`
- 372 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets` · 373 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets` · 374 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/collab-token` · 375 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/comments/[commentId]/resolve` · 377 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants`
- 378 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants` · 379 `DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants` · 380 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews` · 381 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews` · 382 `PATCH:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews`
- 383 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/revisions/[revisionId]/restore` · 384 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/revisions` · 385 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]` · 386 `PATCH:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]` · 387 `DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]`
- 392 `GET:/api/workspaces/[workspaceId]/knowledge/settings` · 393 `PATCH:/api/workspaces/[workspaceId]/knowledge/settings` · 394 `GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/access` · 395 `GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/export` · 399 `POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/import`
- 401 `POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/pages` · 402 `GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` · 403 `PATCH:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` · 404 `DELETE:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` · 407 `GET:/api/workspaces/[workspaceId]/knowledge/subjects`
- 411 `DELETE:/api/workspaces/[workspaceId]/page-templates/[templateId]` · 412 `GET:/api/workspaces/[workspaceId]/page-templates` · 413 `POST:/api/workspaces/[workspaceId]/page-templates` · 418 `GET:/api/workspaces/[workspaceId]/portfolio/export` · 419 `POST:/api/workspaces/[workspaceId]/portfolio/initiatives`
- 420 `PATCH:/api/workspaces/[workspaceId]/portfolio/initiatives` · 421 `DELETE:/api/workspaces/[workspaceId]/portfolio/initiatives` · 422 `GET:/api/workspaces/[workspaceId]/portfolio` · 423 `PATCH:/api/workspaces/[workspaceId]/proposals/[proposalId]` · 424 `GET:/api/workspaces/[workspaceId]/proposals`
- 425 `POST:/api/workspaces/[workspaceId]/proposals` · 427 `GET:/api/workspaces/[workspaceId]/service-accounts` · 428 `POST:/api/workspaces/[workspaceId]/service-accounts` · 429 `DELETE:/api/workspaces/[workspaceId]/service-accounts` · 430 `GET:/api/workspaces/[workspaceId]/storage`
- 436 `POST:/share/[token]/comment` · 437 `POST:/share/[token]/session`

Name present (190)

- 131 `GET:/.well-known/mcp/server-card.json` → 126 · 132 `GET:/.well-known/oauth-authorization-server` → 325 · 133 `GET:/.well-known/oauth-protected-resource/api/mcp/readonly` → 328 · 134 `GET:/.well-known/oauth-protected-resource/api/mcp` → 327 · 135 `GET:/.well-known/oauth-protected-resource/api/mcp/teams/[teamId]` → 329
- 136 `GET:/.well-known/oauth-protected-resource` → 326 · 137 `GET:/.well-known/verk-agent.json` → 333 · 138 `DELETE:/api/account/connected-apps/[id]` → 332 · 139 `GET:/api/account/connected-apps` → 331 · 140 `GET:/api/account/export` → 136
- 141 `DELETE:/api/account/sessions/[sessionId]` → 343 · 142 `POST:/api/account/sessions/revoke-all` → 135 · 143 `GET:/api/account/sessions` → 134 · 147 `POST:/api/auth/password` → 133 · 148 `POST:/api/auth/saml/acs` → 335
- 149 `GET:/api/auth/saml/complete` → 336 · 150 `GET:/api/auth/saml/login` → 334 · 151 `GET:/api/auth/saml/metadata` → 256 · 153 `GET:/api/cron/jobs` → 262 · 154 `POST:/api/customer-progress` → 291
- 155 `GET:/api/files/[...key]` → 264 · 156 `POST:/api/github/webhook` → 252 · 157 `POST:/api/gitlab/webhook` → 253 · 158 `POST:/api/graphql` → 265 · 159 `GET:/api/health` → 124
- 160 `GET:/api/mcp/readonly` → 319 · 161 `POST:/api/mcp/readonly` → 319 · 163 `GET:/api/mcp` → 318 · 164 `POST:/api/mcp` → 318 · 166 `GET:/api/mcp/teams/[teamId]` → 320
- 167 `POST:/api/mcp/teams/[teamId]` → 320 · 169 `POST:/api/oauth/register` → 295 · 170 `POST:/api/oauth/revoke` → 303 · 171 `POST:/api/oauth/token` → 302 · 172 `GET:/api/openapi` → 125
- 173 `GET:/api/scim/Groups/[id]` → 251 · 174 `PUT:/api/scim/Groups/[id]` → 251 · 175 `PATCH:/api/scim/Groups/[id]` → 251 · 176 `DELETE:/api/scim/Groups/[id]` → 251 · 177 `GET:/api/scim/Groups` → 250
- 178 `POST:/api/scim/Groups` → 250 · 181 `GET:/api/scim/ResourceTypes` → 247 · 182 `GET:/api/scim/ServiceProviderConfig` → 246 · 183 `GET:/api/scim/Users/[id]` → 249 · 184 `PUT:/api/scim/Users/[id]` → 249
- 185 `PATCH:/api/scim/Users/[id]` → 249 · 186 `DELETE:/api/scim/Users/[id]` → 249 · 187 `GET:/api/scim/Users` → 248 · 188 `POST:/api/scim/Users` → 248 · 189 `POST:/api/slack/command` → 370
- 190 `POST:/api/slack/events` → 254 · 191 `POST:/api/slack/interactivity` → 371 · 192 `GET:/api/teams/[teamId]/agent/claims` → 230 · 193 `POST:/api/teams/[teamId]/agent/claims` → 230 · 194 `GET:/api/teams/[teamId]/agent/context/[snapshotId]` → 235
- 195 `POST:/api/teams/[teamId]/agent/context` → 234 · 197 `GET:/api/teams/[teamId]/analytics` → 224 · 198 `GET:/api/teams/[teamId]/audit/export` → 314 · 199 `GET:/api/teams/[teamId]/audit` → 227 · 200 `PATCH:/api/teams/[teamId]/automations/[automationId]` → 190
- 201 `DELETE:/api/teams/[teamId]/automations/[automationId]` → 190 · 202 `GET:/api/teams/[teamId]/automations` → 189 · 203 `POST:/api/teams/[teamId]/automations` → 189 · 204 `PATCH:/api/teams/[teamId]/customers/[customerId]/contacts/[contactId]` → 212 · 205 `DELETE:/api/teams/[teamId]/customers/[customerId]/contacts/[contactId]` → 212
- 206 `POST:/api/teams/[teamId]/customers/[customerId]/contacts` → 168 · 207 `PATCH:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]` → 213 · 208 `DELETE:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]` → 213 · 211 `POST:/api/teams/[teamId]/customers/[customerId]/requests` → 215 · 212 `GET:/api/teams/[teamId]/customers/[customerId]` → 211
- 213 `PATCH:/api/teams/[teamId]/customers/[customerId]` → 211 · 214 `GET:/api/teams/[teamId]/customers` → 209 · 215 `POST:/api/teams/[teamId]/customers` → 209 · 216 `POST:/api/teams/[teamId]/cycles/[cycleId]/archive` → 353 · 217 `DELETE:/api/teams/[teamId]/cycles/[cycleId]/archive` → 353
- 218 `GET:/api/teams/[teamId]/cycles/[cycleId]/history` → 196 · 219 `POST:/api/teams/[teamId]/cycles/[cycleId]/pause` → 279 · 220 `POST:/api/teams/[teamId]/cycles/[cycleId]/resume` → 280 · 221 `GET:/api/teams/[teamId]/cycles/[cycleId]` → 352 · 222 `PATCH:/api/teams/[teamId]/cycles/[cycleId]` → 352
- 223 `DELETE:/api/teams/[teamId]/cycles/[cycleId]` → 352 · 224 `GET:/api/teams/[teamId]/cycles` → 195 · 225 `POST:/api/teams/[teamId]/cycles` → 195 · 226 `GET:/api/teams/[teamId]/diagnostics` → 257 · 228 `PUT:/api/teams/[teamId]/documents/[documentId]` → 203
- 229 `DELETE:/api/teams/[teamId]/documents/[documentId]` → 203 · 230 `GET:/api/teams/[teamId]/documents` → 202 · 231 `POST:/api/teams/[teamId]/documents` → 202 · 232 `GET:/api/teams/[teamId]/drafts` → 184 · 233 `POST:/api/teams/[teamId]/drafts` → 184
- 234 `POST:/api/teams/[teamId]/email` → 368 · 235 `GET:/api/teams/[teamId]/events` → 261 · 236 `GET:/api/teams/[teamId]/export/analytics` → 366 · 237 `GET:/api/teams/[teamId]/export/linear/[runId]` → 316 · 239 `GET:/api/teams/[teamId]/export/linear` → 315
- 240 `POST:/api/teams/[teamId]/export/linear` → 315 · 241 `GET:/api/teams/[teamId]/export` → 226 · 242 `POST:/api/teams/[teamId]/graphql` → 266 · 246 `GET:/api/teams/[teamId]/initiatives/[initiativeId]/updates` → 311 · 247 `POST:/api/teams/[teamId]/initiatives/[initiativeId]/updates` → 311
- 249 `GET:/api/teams/[teamId]/initiatives` → 200 · 250 `POST:/api/teams/[teamId]/initiatives` → 200 · 255 `GET:/api/teams/[teamId]/issues/[issueId]/activity` → 182 · 256 `POST:/api/teams/[teamId]/issues/[issueId]/archive` → 177 · 257 `DELETE:/api/teams/[teamId]/issues/[issueId]/archive` → 177
- 258 `GET:/api/teams/[teamId]/issues/[issueId]/attachments` → 181 · 261 `GET:/api/teams/[teamId]/issues/[issueId]/comments` → 178 · 262 `POST:/api/teams/[teamId]/issues/[issueId]/comments` → 178 · 267 `GET:/api/teams/[teamId]/issues/[issueId]/links` → 271 · 268 `POST:/api/teams/[teamId]/issues/[issueId]/links` → 271
- 270 `POST:/api/teams/[teamId]/issues/[issueId]/move` → 268 · 272 `POST:/api/teams/[teamId]/issues/[issueId]/presence` → 270 · 275 `GET:/api/teams/[teamId]/issues/[issueId]/relations` → 180 · 276 `POST:/api/teams/[teamId]/issues/[issueId]/relations` → 180 · 277 `GET:/api/teams/[teamId]/issues/[issueId]` → 176
- 278 `PATCH:/api/teams/[teamId]/issues/[issueId]` → 176 · 279 `DELETE:/api/teams/[teamId]/issues/[issueId]` → 176 · 280 `GET:/api/teams/[teamId]/issues/[issueId]/schedule` → 154 · 281 `POST:/api/teams/[teamId]/issues/[issueId]/schedule` → 154 · 282 `GET:/api/teams/[teamId]/issues/[issueId]/sub-issues` → 153
- 290 `POST:/api/teams/[teamId]/issues/bulk` → 267 · 293 `GET:/api/teams/[teamId]/issues` → 175 · 294 `POST:/api/teams/[teamId]/issues` → 175 · 298 `GET:/api/teams/[teamId]/labels` → 183 · 299 `POST:/api/teams/[teamId]/labels` → 183
- 302 `GET:/api/teams/[teamId]/members` → 171 · 303 `PATCH:/api/teams/[teamId]/notifications/[notificationId]` → 219 · 305 `GET:/api/teams/[teamId]/notifications` → 218 · 308 `DELETE:/api/teams/[teamId]/project-states/[stateId]` → 355 · 309 `GET:/api/teams/[teamId]/project-states` → 354
- 310 `POST:/api/teams/[teamId]/project-states` → 354 · 312 `POST:/api/teams/[teamId]/projects/[projectId]/archive` → 198 · 313 `DELETE:/api/teams/[teamId]/projects/[projectId]/archive` → 198 · 319 `POST:/api/teams/[teamId]/projects/[projectId]/phases/from-template` → 208 · 320 `GET:/api/teams/[teamId]/projects/[projectId]/phases` → 199
- 321 `POST:/api/teams/[teamId]/projects/[projectId]/phases` → 199 · 322 `GET:/api/teams/[teamId]/projects/[projectId]` → 163 · 323 `PATCH:/api/teams/[teamId]/projects/[projectId]` → 163 · 324 `GET:/api/teams/[teamId]/projects/[projectId]/updates` → 283 · 325 `POST:/api/teams/[teamId]/projects/[projectId]/updates` → 283
- 327 `GET:/api/teams/[teamId]/projects` → 197 · 328 `POST:/api/teams/[teamId]/projects` → 197 · 330 `GET:/api/teams/[teamId]/releases/[releaseId]` → 357 · 331 `PATCH:/api/teams/[teamId]/releases/[releaseId]` → 357 · 332 `DELETE:/api/teams/[teamId]/releases/[releaseId]` → 357
- 336 `GET:/api/teams/[teamId]/releases` → 201 · 337 `POST:/api/teams/[teamId]/releases` → 201 · 339 `GET:/api/teams/[teamId]/search/reindex` → 162 · 340 `POST:/api/teams/[teamId]/search/reindex` → 162 · 341 `GET:/api/teams/[teamId]/search` → 194
- 342 `POST:/api/teams/[teamId]/sentry` → 369 · 348 `POST:/api/teams/[teamId]/uploads` → 263 · 349 `PATCH:/api/teams/[teamId]/views/[viewId]` → 192 · 350 `DELETE:/api/teams/[teamId]/views/[viewId]` → 192 · 351 `GET:/api/teams/[teamId]/views` → 191
- 352 `POST:/api/teams/[teamId]/views` → 191 · 353 `PATCH:/api/teams/[teamId]/webhooks/[webhookId]` → 245 · 354 `DELETE:/api/teams/[teamId]/webhooks/[webhookId]` → 245 · 355 `GET:/api/teams/[teamId]/webhooks` → 242 · 356 `POST:/api/teams/[teamId]/webhooks` → 242
- 357 `GET:/api/workspaces/[workspaceId]/approval-policies` → 367 · 358 `POST:/api/workspaces/[workspaceId]/approval-policies` → 367 · 360 `DELETE:/api/workspaces/[workspaceId]/approval-policies` → 367 · 365 `DELETE:/api/workspaces/[workspaceId]/invites/[inviteId]` → 141 · 366 `GET:/api/workspaces/[workspaceId]/invites` → 140
- 367 `POST:/api/workspaces/[workspaceId]/invites` → 140 · 376 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/export` → 360 · 388 `GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` → 205 · 389 `POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` → 205 · 390 `DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` → 205
- 391 `GET:/api/workspaces/[workspaceId]/knowledge/search` → 361 · 396 `GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` → 358 · 397 `POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` → 358 · 398 `DELETE:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` → 358 · 400 `GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/pages` → 359
- 405 `GET:/api/workspaces/[workspaceId]/knowledge/spaces` → 204 · 406 `POST:/api/workspaces/[workspaceId]/knowledge/spaces` → 204 · 408 `PATCH:/api/workspaces/[workspaceId]/members/[membershipId]` → 151 · 409 `DELETE:/api/workspaces/[workspaceId]/members/[membershipId]` → 151 · 410 `GET:/api/workspaces/[workspaceId]/members` → 150
- 414 `PATCH:/api/workspaces/[workspaceId]/phase-templates/[templateId]` → 207 · 415 `DELETE:/api/workspaces/[workspaceId]/phase-templates/[templateId]` → 207 · 416 `GET:/api/workspaces/[workspaceId]/phase-templates` → 206 · 417 `POST:/api/workspaces/[workspaceId]/phase-templates` → 206 · 426 `GET:/api/workspaces/[workspaceId]` → 138
- 431 `GET:/api/workspaces/[workspaceId]/teams` → 139 · 432 `POST:/api/workspaces/[workspaceId]/teams` → 139 · 433 `GET:/api/workspaces` → 137 · 434 `GET:/llms-full.txt` → 128 · 435 `GET:/llms.txt` → 127

**Server Actions**

Requires journey comparison (108)

- 443 `agents#forceReleaseClaimAction` · 444 `api-keys#createApiKeyAction` · 445 `api-keys#revokeApiKeyAction` · 446 `asks#rotateAskLinkAction` · 447 `asks#setAskLinkAction`
- 448 `auth#registerAction` · 449 `auth#loginAction` · 450 `auth#resendConfirmationAction` · 451 `auth#passkeySignInAction` · 452 `auth#logoutAction`
- 453 `auth#githubSignInAction` · 454 `auth#googleSignInAction` · 455 `auth#oidcSignInAction` · 456 `automations#createAutomationAction` · 457 `automations#toggleAutomationAction`
- 458 `automations#deleteAutomationAction` · 459 `cycles#createCycleAction` · 460 `cycles#updateCycleAction` · 461 `cycles#pauseCycleAction` · 462 `cycles#resumeCycleAction`
- 463 `cycles#scheduleNextCycleAction` · 464 `cycles#advanceCycleAction` · 465 `cycles#deleteCycleAction` · 466 `cycles#setActiveCycleAction` · 467 `documents#createDocumentAction`
- 468 `documents#updateDocumentAction` · 469 `documents#deleteDocumentAction` · 470 `documents#addDocumentCommentAction` · 471 `drafts#saveDraftAction` · 472 `drafts#deleteDraftAction`
- 473 `drafts#publishDraftAction` · 474 `favorites#toggleFavoriteAction` · 475 `favorites#moveFavoriteToFolderAction` · 476 `favorites#reorderFavoritesAction` · 477 `import#previewCsvAction`
- 478 `import#importCsvAction` · 479 `insight-reports#saveInsightReportAction` · 480 `insight-reports#deleteInsightReportAction` · 481 `issue-schedules#editSchedule` · 482 `issues#createIssueAction`
- 483 `issues#updateIssueAction` · 484 `issues#triageIssueAction` · 485 `issues#deleteIssueAction` · 486 `issues#archiveIssueAction` · 487 `issues#restoreIssueAction`
- 488 `issues#bulkIssuesAction` · 489 `issues#reorderIssueAction` · 490 `knowledge#createSpaceAction` · 491 `knowledge#createPageAction` · 492 `knowledge#archivePageAction`
- 493 `knowledge#addPageCommentAction` · 494 `knowledge#restorePageRevisionAction` · 495 `knowledge#requestReviewAction` · 496 `knowledge#decideReviewAction` · 497 `knowledge#resolveCommentAction`
- 498 `members#inviteMemberAction` · 499 `members#resendInviteAction` · 500 `members#revokeInviteAction` · 501 `members#updateMemberRoleAction` · 502 `members#leaveTeamAction`
- 503 `members#removeMemberAction` · 504 `members#setGuestProjectsAction` · 505 `notifications#saveNotificationPrefsAction` · 506 `oauth#decideAuthorizationAction` · 507 `oauth#createOAuthAppAction`
- 508 `oauth#deleteOAuthAppAction` · 509 `oauth#updateOAuthAppAction` · 510 `oauth#revokeTeamOAuthGrantAction` · 511 `passkeys#beginPasskeyAction` · 512 `passkeys#finishPasskeyAction`
- 513 `passkeys#removePasskeyAction` · 514 `passkeys#beginPasskeySignInAction` · 515 `password-reset#requestPasswordResetAction` · 516 `password-reset#completePasswordResetAction` · 517 `password#changePasswordAction`
- 518 `planning#saveCapacityAction` · 519 `planning#linkProjectTeamAction` · 520 `planning#unlinkProjectTeamAction` · 521 `planning#createKeyResultAction` · 522 `preferences#saveWorkspacePreferenceDefaultsAction`
- 523 `preferences#saveMyPreferencesAction` · 524 `preferences#clearMyPreferencesAction` · 525 `preferences#adoptBrowserPreferencesAction` · 526 `privacy#eraseAccountAction` · 527 `profile#updateProfileAction`
- 528 `retention#setAuditRetentionAction` · 529 `roadmap#shiftProjectAction` · 530 `roadmap#setProjectDatesAction` · 531 `teams#createTeamAction` · 532 `teams#updateTeamAction`
- 533 `teams#deleteTeamAction` · 534 `teams#acceptInviteAction` · 535 `teams#getMyTeamsAction` · 536 `two-factor#beginTwoFactorAction` · 537 `two-factor#confirmTwoFactorAction`
- 538 `two-factor#disableTwoFactorAction` · 539 `two-factor#regenerateRecoveryCodesAction` · 540 `views#saveFilterViewAction` · 541 `workflow#addStatusAction` · 542 `workflow#updateStatusAction`
- 543 `workflow#reorderStatusesAction` · 544 `workflow#deleteStatusAction` · 545 `workflow#setDefaultStatusAction` · 546 `workspaces#inviteWorkspaceMemberAction` · 547 `workspaces#updateWorkspaceMemberRoleAction`
- 548 `workspaces#removeWorkspaceMemberAction` · 549 `workspaces#revokeWorkspaceInviteAction` · 550 `workspaces#acceptWorkspaceInviteAction`

**Mcp Verk**

No exact match (50)

- 562 `bulk_update_issues` · 564 `list_sub_issues` · 565 `create_sub_issue` · 566 `set_parent_issue` · 567 `list_notifications`
- 568 `update_notifications` · 571 `list_issue_state_history` · 572 `bulk_create_issues` · 575 `delete_comment` · 577 `summarize_issue`
- 578 `suggest_triage` · 582 `list_project_statuses` · 585 `update_project` · 588 `create_status` · 592 `update_initiative`
- 595 `set_issue_release` · 597 `save_document` · 599 `get_customer` · 600 `update_customer_request` · 601 `add_customer_request`
- 603 `list_project_dependencies` · 604 `add_project_dependency` · 605 `remove_project_dependency` · 606 `set_customer_value` · 608 `list_audit_log`
- 609 `list_webhooks` · 610 `create_webhook` · 611 `set_webhook_enabled` · 612 `delete_webhook` · 613 `list_webhook_deliveries`
- 614 `retry_webhook_delivery` · 615 `create_automation` · 616 `set_automation_enabled` · 617 `delete_automation` · 618 `list_jobs`
- 619 `get_diagnostics` · 621 `agent_heartbeat` · 622 `report_result` · 623 `release_issue` · 625 `context_delta`
- 626 `begin_run` · 627 `end_run` · 628 `undo_run` · 630 `get_knowledge_page` · 631 `propose_change`
- 632 `proposal_status` · 633 `search_knowledge` · 634 `evaluate_phase` · 635 `pin_context` · 636 `manage_review`

Name present (31)

- 556 `list_issues` · 557 `get_issue` · 558 `create_issue` · 559 `update_issue` · 560 `archive_issue`
- 561 `restore_issue` · 563 `add_relation` · 569 `get_issue_schedule` · 570 `update_issue_schedule` · 573 `add_comment`
- 574 `list_comments` · 576 `search` · 579 `find_similar_issues` · 580 `list_cycles` · 581 `list_members`
- 583 `list_projects` · 584 `create_project` · 586 `list_labels` · 587 `list_statuses` · 589 `get_team`
- 590 `list_initiatives` · 591 `create_initiative` · 593 `list_releases` · 594 `create_release` · 596 `list_documents`
- 598 `list_customers` · 602 `list_views` · 607 `list_automations` · 620 `claim_issue` · 624 `request_context`
- 629 `list_phases`

**Mcp Linear**

No exact match (38)

- 643 `get_workspace` · 644 `list_teams` · 645 `list_users` · 647 `list_project_statuses` · 648 `list_issue_statuses`
- 649 `list_templates` · 650 `list_custom_views` · 651 `get_team` · 652 `get_user` · 653 `get_project`
- 654 `get_template` · 655 `get_issue_status` · 657 `list_milestones` · 658 `get_milestone` · 662 `list_comments`
- 664 `delete_comment` · 665 `get_attachment` · 666 `create_attachment` · 667 `delete_attachment` · 668 `get_notifications`
- 669 `mark_notification` · 670 `save_project` · 671 `save_milestone` · 672 `get_status_updates` · 673 `save_status_update`
- 674 `delete_status_update` · 675 `list_issue_labels` · 676 `save_issue_label` · 677 `create_issue_label` · 678 `retire_issue_label`
- 679 `restore_issue_label` · 680 `list_release_pipelines` · 681 `list_releases` · 682 `get_release` · 683 `list_release_notes`
- 684 `get_release_note` · 685 `save_release` · 686 `save_release_note`

Name present (7)

- 642 `whoami` · 646 `list_projects` · 656 `list_cycles` · 659 `list_issues` · 660 `get_issue`
- 661 `save_issue` · 663 `save_comment`

**Background Jobs**

Name present (17)

- 692 `issue.remind` · 693 `issue.repeat` · 694 `maintenance.daily` · 695 `webhook.retry_due` · 696 `search.reindex_team`
- 697 `search.repair_document` · 698 `search.embed_document` · 699 `search.embed_team` · 700 `analytics.snapshot_teams` · 701 `knowledge.review_reminders`
- 702 `knowledge.stale_detect` · 703 `knowledge.compact_revisions` · 704 `knowledge.export_space` · 705 `import.run` · 706 `export.linear`
- 707 `export.linear.cleanup` · 708 `automation.schedule`

**Domain Events**

No exact match (61)

- 714 `agent.claim.compensated` · 716 `attachment.deleted` · 720 `customer.created` · 721 `customer.updated` · 722 `customerContact.created`
- 723 `customerContact.deleted` · 724 `customerContact.updated` · 725 `customerRequest.corrected` · 726 `customerRequest.created` · 727 `customerRequest.deleted`
- 728 `customerRequest.revoked` · 729 `customerRequest.shared` · 730 `customerRequest.updated` · 731 `customerRequest.withdrawn` · 734 `cycle.created`
- 735 `cycle.deleted` · 738 `cycle.scheduled` · 739 `cycle.updated` · 740 `import.completed` · 741 `initiative.created`
- 742 `initiative.deleted` · 743 `initiative.updated` · 744 `initiativeUpdate.created` · 745 `initiativeUpdate.updated` · 750 `issue.parent_changed`
- 751 `issue.release_changed` · 756 `knowledge.asset.created` · 757 `knowledge.asset.deleted` · 758 `knowledge.export.ready` · 759 `knowledge.page.archived`
- 760 `knowledge.page.created` · 761 `knowledge.page.deprecated` · 762 `knowledge.page.restored` · 763 `knowledge.review.approved` · 765 `knowledge.review.rejected`
- 766 `knowledge.review.requested` · 767 `knowledge.save.conflict` · 768 `knowledge.share.created` · 769 `knowledge.share.denied` · 770 `knowledge.share.revoked`
- 771 `label.restored` · 772 `label.retired` · 773 `phase.approval.recorded` · 774 `phase.created` · 775 `phase.deleted`
- 776 `phase.gate.blocked` · 777 `phase.requirement.added` · 778 `phase.requirement.removed` · 779 `phase.template.instantiated` · 781 `phase.updated`
- 782 `pipeline.updated` · 783 `planningSubscription.updated` · 788 `projectUpdate.updated` · 789 `release.created` · 790 `release.deleted`
- 791 `release.updated` · 792 `releaseNote.created` · 793 `releaseNote.updated` · 794 `triage.awakened` · 795 `triage.rotation.updated`
- 796 `triage.snoozed`

Name present (22)

- 715 `attachment.created` · 717 `comment.created` · 718 `comment.deleted` · 719 `comment.updated` · 732 `cycle.activated`
- 733 `cycle.advanced` · 736 `cycle.paused` · 737 `cycle.resumed` · 746 `issue.archived` · 747 `issue.created`
- 748 `issue.deleted` · 749 `issue.labeled` · 752 `issue.restored` · 753 `issue.transferred_in` · 754 `issue.transferred_out`
- 755 `issue.updated` · 764 `knowledge.review.overdue` · 780 `phase.transitioned` · 784 `project.created` · 785 `project.deleted`
- 786 `project.updated` · 787 `projectUpdate.created`

**Outbound Webhook Events**

No exact match (34)

- 808 `comment.updated` · 809 `comment.deleted` · 811 `attachment.deleted` · 812 `project.updated` · 813 `release.created`
- 814 `release.updated` · 815 `release.deleted` · 816 `releaseNote.created` · 817 `releaseNote.updated` · 818 `initiativeUpdate.created`
- 819 `initiativeUpdate.updated` · 821 `projectUpdate.updated` · 823 `knowledge.page.created` · 824 `knowledge.page.archived` · 825 `knowledge.page.deprecated`
- 826 `knowledge.page.restored` · 827 `knowledge.review.requested` · 828 `knowledge.review.approved` · 829 `knowledge.review.rejected` · 831 `knowledge.save.conflict`
- 832 `knowledge.share.created` · 833 `knowledge.share.revoked` · 834 `knowledge.share.denied` · 835 `knowledge.asset.created` · 836 `knowledge.asset.deleted`
- 837 `knowledge.export.ready` · 838 `phase.created` · 839 `phase.updated` · 840 `phase.deleted` · 842 `phase.requirement.added`
- 843 `phase.requirement.removed` · 844 `phase.approval.recorded` · 845 `phase.gate.blocked` · 846 `agent.claim.compensated`

Name present (11)

- 802 `issue.created` · 803 `issue.updated` · 804 `issue.deleted` · 805 `issue.archived` · 806 `issue.restored`
- 807 `comment.created` · 810 `attachment.created` · 820 `projectUpdate.created` · 822 `cycle.advanced` · 830 `knowledge.review.overdue`
- 841 `phase.transitioned`

**Graphql Team**

No exact match (29)

- 852 `Query.changeProposals` · 853 `Query.contextSnapshot` · 854 `Query.customers` · 856 `Query.documentReviews` · 857 `Query.documentRevisions`
- 858 `Query.documents` · 859 `Query.evaluatePhase` · 863 `Query.knowledgePage` · 864 `Query.knowledgeSpaces` · 867 `Query.pageTree`
- 868 `Query.projectDependencies` · 869 `Query.projectPhases` · 875 `Mutation.addPhaseRequirement` · 876 `Mutation.addProjectDependency` · 877 `Mutation.archiveIssue`
- 878 `Mutation.commentCreate` · 882 `Mutation.createKnowledgePage` · 884 `Mutation.createPhase` · 887 `Mutation.decidePageReview` · 888 `Mutation.deletePhase`
- 893 `Mutation.recordPhaseApproval` · 894 `Mutation.removeProjectDependency` · 895 `Mutation.requestPageReview` · 896 `Mutation.restoreIssue` · 897 `Mutation.setCustomerValue`
- 898 `Mutation.setIssueRelease` · 899 `Mutation.transitionPhase` · 900 `Mutation.updateInitiative` · 902 `Mutation.updateKnowledgePage`

Name present (22)

- 855 `Query.cycles` · 860 `Query.initiatives` · 861 `Query.issue` · 862 `Query.issues` · 865 `Query.labels`
- 866 `Query.members` · 870 `Query.projects` · 871 `Query.releases` · 872 `Query.views` · 873 `Query.workflowStatuses`
- 874 `Mutation.addComment` · 879 `Mutation.createCycle` · 880 `Mutation.createInitiative` · 881 `Mutation.createIssue` · 883 `Mutation.createLabel`
- 885 `Mutation.createProject` · 886 `Mutation.createRelease` · 889 `Mutation.issueArchive` · 890 `Mutation.issueCreate` · 891 `Mutation.issueUnarchive`
- 892 `Mutation.issueUpdate` · 901 `Mutation.updateIssue`

**Graphql Linear**

No exact match (102)

- 908 `Query.attachments` · 909 `Query.comment` · 910 `Query.comments` · 911 `Query.customer` · 912 `Query.customerNeed`
- 913 `Query.customerNeeds` · 914 `Query.customers` · 915 `Query.customView` · 916 `Query.customViews` · 917 `Query.cycle`
- 919 `Query.initiative` · 921 `Query.initiativeToProject` · 922 `Query.initiativeToProjects` · 923 `Query.initiativeUpdate` · 924 `Query.initiativeUpdates`
- 926 `Query.issueLabel` · 927 `Query.issueLabels` · 928 `Query.issueRelation` · 929 `Query.issueRelations` · 931 `Query.notification`
- 932 `Query.notifications` · 933 `Query.organization` · 934 `Query.project` · 935 `Query.projectMilestone` · 936 `Query.projectMilestones`
- 937 `Query.projectRelation` · 938 `Query.projectRelations` · 940 `Query.projectStatus` · 941 `Query.projectStatuses` · 942 `Query.projectUpdate`
- 943 `Query.projectUpdates` · 944 `Query.release` · 945 `Query.releaseNote` · 946 `Query.releaseNotes` · 947 `Query.releasePipeline`
- 948 `Query.releasePipelines` · 950 `Query.releaseStage` · 951 `Query.releaseStages` · 955 `Query.template` · 956 `Query.templates`
- 957 `Query.user` · 958 `Query.users` · 960 `Query.webhook` · 961 `Query.webhooks` · 962 `Query.workflowStates`
- 963 `Mutation.commentCreate` · 964 `Mutation.commentDelete` · 965 `Mutation.commentResolve` · 966 `Mutation.commentUnresolve` · 967 `Mutation.commentUpdate`
- 968 `Mutation.customerCreate` · 969 `Mutation.customerNeedArchive` · 970 `Mutation.customerNeedCreate` · 971 `Mutation.customerNeedDelete` · 972 `Mutation.customerNeedUnarchive`
- 973 `Mutation.customerNeedUpdate` · 974 `Mutation.customerUpdate` · 975 `Mutation.initiativeCreate` · 976 `Mutation.initiativeToProjectCreate` · 977 `Mutation.initiativeToProjectDelete`
- 978 `Mutation.initiativeToProjectUpdate` · 979 `Mutation.initiativeUpdate` · 980 `Mutation.initiativeUpdateArchive` · 981 `Mutation.initiativeUpdateCreate` · 982 `Mutation.initiativeUpdateUnarchive`
- 983 `Mutation.initiativeUpdateUpdate` · 986 `Mutation.issueDelete` · 987 `Mutation.issueLabelCreate` · 988 `Mutation.issueLabelRestore` · 989 `Mutation.issueLabelRetire`
- 990 `Mutation.issueLabelUpdate` · 991 `Mutation.issueRelationCreate` · 992 `Mutation.issueRelationDelete` · 993 `Mutation.issueReminder` · 994 `Mutation.issueSubscribe`
- 996 `Mutation.issueUnsubscribe` · 998 `Mutation.notificationArchive` · 999 `Mutation.notificationArchiveAll` · 1000 `Mutation.notificationMarkReadAll` · 1001 `Mutation.notificationMarkUnreadAll`
- 1002 `Mutation.notificationSnoozeAll` · 1003 `Mutation.notificationUnarchive` · 1004 `Mutation.notificationUnsnoozeAll` · 1005 `Mutation.notificationUpdate` · 1006 `Mutation.projectCreate`
- 1007 `Mutation.projectUpdate` · 1008 `Mutation.projectUpdateArchive` · 1009 `Mutation.projectUpdateCreate` · 1010 `Mutation.projectUpdateDelete` · 1011 `Mutation.projectUpdateUnarchive`
- 1012 `Mutation.projectUpdateUpdate` · 1013 `Mutation.releaseArchive` · 1014 `Mutation.releaseComplete` · 1015 `Mutation.releaseCreate` · 1016 `Mutation.releaseNoteCreate`
- 1017 `Mutation.releaseNoteUpdate` · 1018 `Mutation.releaseUnarchive` · 1019 `Mutation.releaseUpdate` · 1020 `Mutation.webhookCreate` · 1021 `Mutation.webhookDelete`
- 1022 `Mutation.webhookRotateSecret` · 1023 `Mutation.webhookUpdate`

Name present (14)

- 918 `Query.cycles` · 920 `Query.initiatives` · 925 `Query.issue` · 930 `Query.issues` · 939 `Query.projects`
- 949 `Query.releases` · 952 `Query.searchIssues` · 953 `Query.team` · 954 `Query.teams` · 959 `Query.viewer`
- 984 `Mutation.issueArchive` · 985 `Mutation.issueCreate` · 995 `Mutation.issueUnarchive` · 997 `Mutation.issueUpdate`

</details>

## 6. Completion Summary

**118 of 185 desktop acceptance checks are done (63.8%).** The 67 open checks include 15 broken ones. On the broader inventory **118 of 229 are done (51.5%)**. The legacy criteria ask for whole workflows and demonstrated equivalence beyond the corresponding narrower desktop items. The 44 legacy groups contribute no fully verified groups. They are tracked separately to make the distinction visible.

Completion is 100 × Done ÷ total. Partial work receives no fractional credit. Every row weighs one. The percentage through P7 is an analytical projection, excluding the 21 organization-oriented checks assigned to P8. It does not waive dependencies shared with the solo product. The tracked roadmap does not expose enough task detail to compute a defensible percentage of the 134 claimed tasks.

| Scope | Total | Done | Partial | Pending | Broken | Unknown | Done % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Through P7, excluding P8 mapping | 164 | 107 | 41 | 2 | 10 | 4 | 65.2% |
| P8 crosswalk | 21 | 11 | 5 | 0 | 5 | 0 | 52.4% |
| Desktop D0–D7 including P8 | 185 | 118 | 46 | 2 | 15 | 4 | 63.8% |
| Historical L0–L11 | 44 | 0 | 35 | 6 | 2 | 1 | 0.0% |
| All tracked | 229 | 118 | 81 | 8 | 17 | 5 | 51.5% |

### Per-phase results

The first table uses unmodified JSON phase identifiers. The second moves the cross-cutting organization checks to P8 once. The two presentations cover the same desktop rows.

| Scope | Total | Done | Partial | Pending | Broken | Unknown | Done % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D0 | 2 | 1 | 1 | 0 | 0 | 0 | 50.0% |
| D1 | 10 | 5 | 3 | 1 | 1 | 0 | 50.0% |
| D2 | 9 | 1 | 3 | 1 | 2 | 2 | 11.1% |
| D3 | 36 | 30 | 4 | 0 | 2 | 0 | 83.3% |
| D4 | 86 | 61 | 19 | 0 | 6 | 0 | 70.9% |
| D5 | 16 | 10 | 4 | 0 | 1 | 1 | 62.5% |
| D6 | 13 | 7 | 6 | 0 | 0 | 0 | 53.8% |
| D7 | 13 | 3 | 6 | 0 | 3 | 1 | 23.1% |
| L0 | 2 | 0 | 2 | 0 | 0 | 0 | 0.0% |
| L1 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L2 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L3 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L4 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L5 | 6 | 0 | 5 | 0 | 1 | 0 | 0.0% |
| L6 | 5 | 0 | 5 | 0 | 0 | 0 | 0.0% |
| L7 | 4 | 0 | 2 | 0 | 1 | 1 | 0.0% |
| L8 | 3 | 0 | 2 | 1 | 0 | 0 | 0.0% |
| L9 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L10 | 2 | 0 | 1 | 1 | 0 | 0 | 0.0% |
| L11 | 2 | 0 | 1 | 1 | 0 | 0 | 0.0% |

| Root phase | Declared tasks | Audit checks | Done | Partial | Pending | Broken | Unknown | Done % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D0 | Baseline | 2 | 1 | 1 | 0 | 0 | 0 | 50.0% |
| P1 | 12 | 10 | 5 | 3 | 1 | 1 | 0 | 50.0% |
| P2 | 7 | 6 | 1 | 2 | 1 | 0 | 2 | 16.7% |
| P3 | 16 | 34 | 28 | 4 | 0 | 2 | 0 | 82.4% |
| P4 | 36 | 71 | 52 | 16 | 0 | 3 | 0 | 73.2% |
| P5 | 24 | 16 | 10 | 4 | 0 | 1 | 1 | 62.5% |
| P6 | 11 | 12 | 7 | 5 | 0 | 0 | 0 | 58.3% |
| P7 | 10 | 13 | 3 | 6 | 0 | 3 | 1 | 23.1% |
| P8 | 18 | 21 | 11 | 5 | 0 | 5 | 0 | 52.4% |

### Top five release blockers

| Priority | Blocking finding | What closes it |
| --- | --- | --- |
| 1 | **Permission and data integrity defects.** Workspace knowledge reads omit document checks. Socket writes lose revision protection. Initiative edits reference missing columns. F017, F094, F099, F103. | Exercise denied list, search and export attempts, confirm no disclosure, prove simultaneous editing preserves both changes and test a successful initiative PATCH against the actual migration. Verify requester attribution from the browser. |
| 2 | **Credential continuity and identity.** The Windows default keyring backend is transient. Password reset discards the token. Passkey and provider callbacks do not match their clients. F016, F018, F037, F055, F136. | Demonstrate decryption after cold restart with default settings, trusted reset delivery, authenticator enrollment and repeat login, plus real provider acceptance and denial cases. |
| 3 | **Release evidence and public contract gaps.** Contract and readiness gates fail. The 952 rows point to stale evidence and large portions of REST, GraphQL, MCP and event coverage lack matches. F009–F012, F116, F120–F121, F185. | Compare both targets with fixed inputs and failures. Record accepted changes individually and bind test outputs to an immutable candidate. Require green contract and release checks. |
| 4 | **Independent migration and recovery.** Issue-only import and partial ZIP output leave identities, relationships, history and files behind. F123–F125, F192–F195. | Reconcile record counts, IDs, links, permissions and checksums. Repeat the import, resume after interruption and demonstrate restoration after new writes without Linear. |
| 5 | **Installer and update trust.** Publication and fallback installation can proceed without signed-update evidence. No retained package-level acceptance matrix. F171, F173–F180, F184. | Require authenticated packages on every path, reject tampering, verify signatures and provenance, and run clean install, upgrade, rollback, links and uninstall on each advertised package. |

These are ranked by potential impact on access, data, substitutability and distribution. They are not five independent test failures. Performance and accessibility checks below remain required before release.

## 7. Critical Path to Final Phase

| Sequence | Dependency and next deliverable | Exit evidence |
| --- | --- | --- |
| 1 · **Blocked** | Freeze a source candidate and reference inputs. Separate source identity from attached evidence. Reconcile scope and fixtures first. F002–F012. | Reference and candidate both run the same comparison harness. Catalog resolves the tested revision and every difference has an owner. |
| 2 · **Blocked** | With contracts fixed, repair restricted knowledge reads, socket revision and index behavior, initiative persistence, credential durability and account recovery. F016–F018, F037, F055, F094, F099. | Negative permission tests, concurrent window proof, valid SQL, successful cold restart and real account journeys. No changes to denial state. |
| 3 · **Blocked** | Build full source mapping on durable credentials. Reconcile workflows, teams, identity and links before historical graph and file transfer. F123–F125, F188–F195. | Idempotent repeated import, resume after failure, two reconciled rehearsals and a restore with files accessible independently. |
| 4 · **Blocked** | Stabilize public contracts against the reconciled domain. Then close SPA, SDK, agent, canonical URL, native notification, file and integration gaps. F070–F084, F103, F114–F121, F131–F136, F146–F159. | Dual-target HTTP, GraphQL, MCP, event, browser, editor and signed provider comparisons, including stale writes and authorization failures. |
| 5 · **Blocked** | Run the performance, security, accessibility and recovery trials on the integrated candidate. F013–F021, F160–F171. | 100k issues and 1M activity records, measured board/list/search timings, both themes, keyboard and assistive technology review, power interruption tests and signed review notes. |
| 6 · **Blocked** | Gate production publication on the tested commit, authenticated installers, rollback and user/operator guidance. F172–F185. | Complete all requirements of `docs/runbooks/desktop-cutover.md:3-30`. Obtain a recorded release decision, monitor update failures and keep previous binaries and data available. This is P7. |
| 7 · **Blocked** | Qualify organization workflows after the shared foundation is safe. Validate provider identity, group membership, shared editing, policy enforcement, scoped reporting and enterprise recovery. | P8 checks pass across teams and workspace boundaries. Confirm provider and multi-user behavior outside unit fixtures. |
| 8 · Historical extension | For full L11 certification, resolve the earlier roadmap’s deployment and mobile decisions first. Complete Asks, Reviews, provider ecosystem, bounded AI, reviewed code execution and client qualification where retained. | Demonstrate the acceptance scenarios, production rehearsal, post-write rollback and final signoff in `docs/linear-master-plan.md:1081-1148,1187-1279`. These targets are separate from the current solo contract. |

### Cross-cutting gaps (inferred)

These are analytical implications of the preceding rows. They do not add to the denominator.

| Area | Inferred gap and evidence | Proposed verification |
| --- | --- | --- |
| Auth | Local fixture signatures do not demonstrate real federation. The default credential persistence branch differs from its fallback test. F016, F018, F055, F136. | Exercise the actual Windows backend, real browser and IdP callbacks, expired state, repeat sign-in and revocation. |
| Authorization and security | The document service and workspace access sites enforce different boundaries. Slack command handling does not implement the documented member identity. F099, F131. | Apply the same resource-level checks to every transport and assert denial leaves no changes. |
| Error handling | Background initialization logs failures and continues at `crates/services/src/lib.rs:71-79`. Socket persistence ignores its result at `crates/server/src/collab.rs:154-156`. | Report unsaved edits to clients, retain retry state and exercise error recovery before advertising synchronization. |
| Testing | Small workloads, selected fixtures and synthetic authorization cases pass despite incompatible provider and SQL paths. F015, F021, F094, F166–F167. | Include an actual database mutation for each route and representative provider, role, scale and fault cases. |
| CI/CD | Readiness checks a clean HEAD and committed evidence for that same HEAD. A committed catalog edit changes HEAD. The publishing workflow has no corresponding prerequisite. See `scripts/check-release-readiness.mts:13-32,108-140` and `.github/workflows/release-desktop.yml:35-43,236-304`. | Attach an independently verified evidence artifact to the exact source commit. Gate publication on it. Simply editing ten hashes would not establish behavior. |
| Observability | Job health exposes timing and queue counts, but incident and release signoffs are not attached to this candidate. See `crates/services/src/jobs.rs:904-962`, `docs/runbooks/incident-response.md:1-23` and F184. | Retain redacted evidence for failed jobs, recovery, stale queues, update outcomes and rollback ownership. |
| Docs and maintenance | Skill guidance still describes Next.js and an offline queue. Inventory and release documents disagree. See `.agents/skills/verk/references/development.md:11-24,36-43`, `docs/desktop-plan.md:3` and `PLAN.md:3`. | Version support instructions with the desktop binary. Check examples and agent installation targets in CI. |
| Repository hygiene | `git ls-files .data` counts 1,908 tracked paths under a legacy database tree. Contents were not inspected. That count alone establishes no leak. | Review repository data provenance and release inputs separately before public distribution. |

## 8. Assumptions, Contradictions and Unknowns

### Assumptions

1. **Source of truth.** This audit concerns the Windows checkout of HEAD `16773e3`. Current code and repeatable observations take priority over completion labels. The accepted architecture in `docs/decisions/0028-rust-desktop-rewrite.md:3-10,26-50` and the root roadmap define current scope. The tag supplies comparison data only.
2. **Unit of completion.** I retained the 229 unique feature names, 185 desktop rows, 44 historical rows, phase types and six JSON fields required by `scripts/check-status-plan-coverage.mts:33-66`. I traced the existing inventory to current code and replaced its ratings. Historical feature names, references and task lists are inputs to this review. No earlier status was assumed correct. A broad requirement remains open even when individual parts pass. A defect affecting two roadmap groups counts in both, so 17 broken entries do not imply 17 distinct bugs.
3. **Multiple roadmaps.** `PLAN.md:11-20,26-35` gives eight totals and only ten named tasks. There is no complete breakdown from which to recreate 011–134. The program called “Final” in the root is P7 for solo desktop, followed by P8 organizations. The current desktop denominator includes both. P8 correspondence uses the organization-related acceptance groups explicitly marked in Section 5. D0 is a prerequisite. The 55 remediation tasks, 541 earlier criteria and 952 legacy contracts describe overlapping work, so none are added to the 229.
4. **Layer boundaries.** A working local API, route, database operation, helper or client is sufficient only when the row asks for that contract. For browser, native, end-to-end, third-party and trial obligations, separate unit results do not establish observed interoperability. A missing recorded real-world trial is Unknown when the outcome itself is unknowable, and Partial where a required implementation or test is visibly incomplete. Pending means the requested functionality was absent in the inspected sources, even when separately scoped out.
5. **Evidence limits.** This is a repository analysis, without live credentials, customer records, private environment contents or production probes. Documentation was read as text in chunks, including large plans, tables and JSON. Structured inventories were processed programmatically. Binary visual assets were inventoried by filename, without a pixel comparison. No new screenshots were created. Normal Cargo artifacts and test scratch data are tool-managed. The only project deliverables changed are the two requested files.

### Conflicting claims and unresolved outcomes

| Claim or unknown | Resolution and evidence |
| --- | --- |
| Everything is complete | `PLAN.md:3`, `docs/status/DEVELOPMENT.md:3-5` and `docs/status/RELEASE_READINESS.md:3-11` assert completion. `README.md:40-43` and `docs/desktop-plan.md:3-15` report gaps. Some formerly missing routes now exist. Actual failures and incomplete contracts in Sections 4–5 settle the release recommendation. |
| Tag availability | `docs/status/audit-scope.json:9-15` records the tag as unavailable during an earlier audit. This checkout resolves the annotated tag to the requested source commit. A local resolution does not establish a fresh reference run. |
| 285 versus 307 handlers | `docs/desktop-plan.md:21-28` quotes an older estimate. The current baseline enumerates 307 method/path rows, 108 actions and 99 pages. The structural table uses that ledger and separate current code counts. |
| All 952 rows resolved | `docs/parity.md:9-21` and its row markers conflict with `docs/status/parity-ledger.json:1-36`. The ten evidence entries are shared across groups. The underlying paths are mostly implementation or test source. Per-operation equivalence cannot be inferred from them. |
| Installer and accessibility PASS | `docs/status/evidence/installer-smoke.md:5-13` cites contract tests and script modes. The matrix branch exits after printing at `scripts/desktop-smoke.mts:22-32`. The separate executable mode checks health. `ui/lighthouse.config.cjs:3-18` collects two URLs. Signed real-device runs and manual accessibility remain open. |
| Performance and safety claims | The SQLite test comment says 500 but the loop inserts 250. HTTP setup uses 100 and assertions cover p95. See `crates/server/tests/perf_budget.rs:16,43,134,196-209`. The larger target remains in `docs/desktop-plan.md:60-71`. `crates/server/tests/authorization_matrix.rs:190-351` exercises named cases, leaving additional role and object combinations. |
| Live collaboration | README describes Yjs. The room supports binary updates but the visible editor uses JSON replacement frames (`ui/src/pages/DocsAndCyclesPages.tsx:104-121,378-382`, `crates/server/src/collab.rs:64-105`). Simultaneous edit convergence and durable reconnect were not demonstrated. |
| Fixed port versus testability | `AGENTS.md:8` fixes 23817. `crates/services/src/config.rs:130-137` fixes the host to loopback but allows a port override. `crates/cli/src/main.rs:81-85` and `ui/playwright.config.ts:8-13` use this capability. |
| Historical product versus current product | The old Vercel/Neon, Docker, storage and installed-client decisions are superseded in ADR 0028. Former PWA outbox behavior was retired. `docs/status/audit-scope.json:16-20` excludes mobile. L7 and L10 still preserve those commitments for historical comparison. |
| Material outside the repository | Release owners, live CI conclusions, externally retained artifacts, certificate possession, remote deployment, source migration completeness and operational signoff cannot be inferred from local workflow definitions. No release state or approval record was modified. |

### History trace

`git log --oneline -- PLAN.md docs/status/evidence/catalog.json` identifies the baseline `774e04d` and the completion change `576be9d`. The latter marked the earlier inventory complete. Later history adds OAuth and desktop setup (`5b02eaf`), client and skill installation (`0e4f9c2`), automatic releases and site deployment (`cf48d1a`) and release collection/download changes (`16773e3`). The server rewrite is visible at `442135e`. Static site publication uses `.github/workflows/deploy-site.yml:21-39`. A checked-in publication workflow is evidence for plumbing only.

### Document coverage

The text corpus before replacing the two reports contained **122 files and 59,234 lines**. It includes 110 Markdown files, 10 JSON documents and 2 CSV files, including two local audit references. The following index records input lengths at audit time, including the prior version of each output. Local audit material is context only. No active deployment decision depends on a local-only note.

<details>
<summary>Source census with line counts and section counts</summary>


| Input | Lines | Headings or structured records |
| --- | --- | --- |
| `.agents/skills/verk/SKILL.md` | 45 | 5 headings |
| `.agents/skills/verk/references/development.md` | 64 | 7 headings |
| `.agents/skills/verk/references/domain-model.md` | 50 | 7 headings |
| `.agents/skills/verk/references/mcp-operations.md` | 135 | 12 headings |
| `.github/ISSUE_TEMPLATE/bug_report.md` | 17 | 0 headings |
| `.github/ISSUE_TEMPLATE/docs_issue.md` | 11 | 0 headings |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 11 | 0 headings |
| `.github/PULL_REQUEST_TEMPLATE.md` | 15 | 3 headings |
| `.kilo/plans/1798207940609-complete-phases-4-7.md` | 213 | 23 headings |
| `AGENTS.md` | 39 | 4 headings |
| `CHANGELOG.md` | 388 | 16 headings |
| `CODE_OF_CONDUCT.md` | 123 | 12 headings |
| `CONTRIBUTING.md` | 31 | 5 headings |
| `PLAN.md` | 35 | 3 headings |
| `README.md` | 91 | 12 headings |
| `SECURITY.md` | 37 | 6 headings |
| `crates/services/tests/fixtures/linear/README.md` | 32 | 2 headings |
| `docs/README.md` | 81 | 8 headings |
| `docs/accessibility.md` | 60 | 5 headings |
| `docs/agent-quickstart.md` | 119 | 7 headings |
| `docs/architecture.md` | 255 | 13 headings |
| `docs/data-model.md` | 157 | 10 headings |
| `docs/decisions/0001-vercel-neon-only-no-docker.md` | 36 | 4 headings |
| `docs/decisions/0002-pwa-only-no-native-shells.md` | 27 | 4 headings |
| `docs/decisions/0003-additive-migrations.md` | 32 | 4 headings |
| `docs/decisions/0004-domain-events-then-handlers.md` | 41 | 4 headings |
| `docs/decisions/0005-workflow-status-vs-coarse-status.md` | 36 | 4 headings |
| `docs/decisions/0006-optional-external-collaboration.md` | 31 | 4 headings |
| `docs/decisions/0007-mcp-idempotency-and-runs.md` | 33 | 4 headings |
| `docs/decisions/0008-one-services-layer.md` | 32 | 4 headings |
| `docs/decisions/0009-offline-outbox-supersession.md` | 36 | 4 headings |
| `docs/decisions/0010-staged-rollout-flags.md` | 32 | 4 headings |
| `docs/decisions/0011-staged-surfaces-ga-opt-out-flags.md` | 42 | 5 headings |
| `docs/decisions/0012-mcp-two-protocol-eras.md` | 41 | 4 headings |
| `docs/decisions/0013-agent-surface-contract.md` | 57 | 4 headings |
| `docs/decisions/0014-optional-container-packaging.md` | 61 | 4 headings |
| `docs/decisions/0015-object-storage-is-a-driver.md` | 50 | 4 headings |
| `docs/decisions/0016-the-database-is-never-seeded.md` | 55 | 4 headings |
| `docs/decisions/0017-linear-drop-in-parity.md` | 42 | 4 headings |
| `docs/decisions/0018-workflow-state-at-the-boundary.md` | 58 | 4 headings |
| `docs/decisions/0019-mcp-oauth-dynamic-registration.md` | 54 | 4 headings |
| `docs/decisions/0020-linear-shaped-graphql-schema.md` | 47 | 4 headings |
| `docs/decisions/0021-workspace-credentials.md` | 35 | 4 headings |
| `docs/decisions/0022-imports-keep-source-identifiers.md` | 53 | 4 headings |
| `docs/decisions/0023-linear-keymap-default.md` | 34 | 4 headings |
| `docs/decisions/0024-canonical-linear-urls.md` | 32 | 4 headings |
| `docs/decisions/0025-virtualised-issue-list.md` | 28 | 4 headings |
| `docs/decisions/0026-installed-clients-beside-the-pwa.md` | 52 | 4 headings |
| `docs/decisions/0027-asks-reviews-and-agents-in-scope.md` | 54 | 4 headings |
| `docs/decisions/0028-rust-desktop-rewrite.md` | 65 | 4 headings |
| `docs/decisions/README.md` | 64 | 7 headings |
| `docs/deployment.md` | 108 | 7 headings |
| `docs/desktop-plan.md` | 162 | 14 headings |
| `docs/desktop-user-guide.md` | 70 | 12 headings |
| `docs/desktop-workflows.md` | 47 | 8 headings |
| `docs/docker.md` | 273 | 15 headings |
| `docs/environments.md` | 97 | 9 headings |
| `docs/i18n.md` | 43 | 5 headings |
| `docs/integrations/email-intake.md` | 21 | 5 headings |
| `docs/integrations/github-gitlab.md` | 33 | 6 headings |
| `docs/integrations/saml-scim.md` | 35 | 5 headings |
| `docs/integrations/sentry.md` | 24 | 5 headings |
| `docs/integrations/slack.md` | 43 | 9 headings |
| `docs/knowledge-phases-agents.md` | 156 | 10 headings |
| `docs/linear-change-register.md` | 335 | 19 headings |
| `docs/linear-dropin-plan.md` | 226 | 26 headings |
| `docs/linear-master-plan.md` | 1301 | 81 headings |
| `docs/linear-parity-matrix.md` | 146 | 12 headings |
| `docs/linear-parity-report.md` | 132 | 15 headings |
| `docs/linear-remaining-development.md` | 975 | 72 headings |
| `docs/linear-remaining-tasks.md` | 1051 | 63 headings |
| `docs/linear-remaining-work.csv` | 496 | 495 data rows |
| `docs/linear-replacement-plan.md` | 317 | 23 headings |
| `docs/linear-task-list.md` | 942 | 67 headings |
| `docs/local-database.md` | 55 | 6 headings |
| `docs/mcp.md` | 271 | 17 headings |
| `docs/migrations.md` | 49 | 6 headings |
| `docs/parity.md` | 1023 | 12 headings |
| `docs/performance.md` | 50 | 4 headings |
| `docs/process/README.md` | 17 | 1 headings |
| `docs/process/final-audit-report.md` | 352 | 28 headings |
| `docs/process/ga-checklist.md` | 41 | 4 headings |
| `docs/process/knowledge-closure-history.md` | 127 | 4 headings |
| `docs/process/launch-readiness-2026-12-17.md` | 84 | 8 headings |
| `docs/process/live-qa-log.md` | 117 | 7 headings |
| `docs/process/plans/2026-11-13-verk-remaining-linear-features.md` | 168 | 11 headings |
| `docs/process/roadmap-completion.md` | 32 | 3 headings |
| `docs/process/ship-plan.md` | 864 | 91 headings |
| `docs/process/ship-report.md` | 3537 | 146 headings |
| `docs/process/vision.md` | 88 | 13 headings |
| `docs/reference/error-codes.md` | 41 | 4 headings |
| `docs/reference/rate-limits.md` | 44 | 4 headings |
| `docs/runbooks/backup-restore.md` | 102 | 7 headings |
| `docs/runbooks/desktop-cutover.md` | 30 | 5 headings |
| `docs/runbooks/incident-response.md` | 55 | 6 headings |
| `docs/runbooks/macos-signing.md` | 28 | 4 headings |
| `docs/runbooks/secret-rotation.md` | 90 | 9 headings |
| `docs/runbooks/windows-signing.md` | 20 | 4 headings |
| `docs/slack-app-manifest.json` | 58 | 5 top-level items |
| `docs/status/DEVELOPMENT.md` | 70 | 6 headings |
| `docs/status/IMPLEMENTATION_PLAN.md` | 1230 | 67 headings |
| `docs/status/PROJECT_STATUS_REPORT.md` | 2645 | 46 headings |
| `docs/status/RELEASE_READINESS.md` | 11 | 1 headings |
| `docs/status/audit-coverage.json` | 207 | 36 top-level items |
| `docs/status/audit-scope.json` | 43 | 6 top-level items |
| `docs/status/evidence/accessibility.md` | 8 | 1 headings |
| `docs/status/evidence/catalog.json` | 1077 | 5 top-level items |
| `docs/status/evidence/catalog.schema.json` | 58 | 6 top-level items |
| `docs/status/evidence/hardening.md` | 17 | 2 headings |
| `docs/status/evidence/installer-smoke.md` | 13 | 2 headings |
| `docs/status/implementation-plan.json` | 2836 | 12 top-level items |
| `docs/status/parity-ledger.json` | 22194 | 5 top-level items |
| `docs/status/parity-mapping.json` | 7377 | 8 top-level items |
| `docs/status/project-status.json` | 3045 | 229 top-level items |
| `docs/status/reference/issue.json` | 39 | 8 top-level items |
| `docs/testing.md` | 123 | 6 headings |
| `docs/troubleshooting.md` | 86 | 11 headings |
| `docs/webhooks.md` | 185 | 9 headings |
| `extensions/vscode/README.md` | 40 | 5 headings |
| `sdk/README.md` | 66 | 5 headings |
| `.audit/linear-to-drop-2026-12-18.md` | 191 | 14 headings |
| `.audit/linear-to-drop-checklist-2026-12-18.csv` | 28 | 27 data rows |

</details>
