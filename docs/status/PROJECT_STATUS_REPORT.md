# Verk project status report

**28 December 2026 · Windows · 0.2.0 · `a5f66fcb5345521b72bb4841061e625821354eec`**

**Release blocked.** **136 of 229 Done (59.4%)**. 93 remain open, including 85 Partial, 1 Pending, 2 Broken and 5 Unknown. Desktop coverage is 134 of 185 (72.4%).

The follow-up added backward GraphQL paging, restart recovery for scheduled rules, workspace-wide personal views and import accounting checks. Release checks still reject missing approvals and outdated evidence. PostgreSQL integration tests cover concurrent document writes, GitHub retries and signed intake. See [verification](#4-verification-results), [the feature table](#5-master-feature-status-table), [completion](#6-completion-summary) and [importable JSON](project-status.json).

## 1. Project Overview

| App or package | Language and runtime | Framework | Project type | Entry point | Key dependencies |
| --- | --- | --- | --- | --- | --- |
| Workspace | Rust edition 2024, Bun 1.4.5 | Cargo resolver 2 | Six crates and independent client packages | `Cargo.toml:1-15`, `package.json:1-23` | Cargo workspace declarations and Bun scripts |
| verk-domain | Rust | Serde | Types, permissions, identifiers, search and signing library | `crates/domain/src/lib.rs:1` | chrono, uuid, thiserror, hmac |
| verk-db | Rust, PostgreSQL 16+ | SQLx | Pool, schema, transactions and derived data library | `crates/db/src/lib.rs:1`, `crates/db/src/pool.rs:11-15,113-168` | Tokio, SHA-2, url |
| verk-services | Rust | Tokio | Domain services, background work, identity, storage, providers | `crates/services/src/lib.rs:3-84`, `crates/services/src/cloud.rs:72-120` | SQLx, object_store, reqwest, yrs, keyring |
| verk-server | Rust | Axum and Tower | Loopback REST, GraphQL, Streamable HTTP MCP, WebSocket, static SPA and workers | `crates/server/src/lib.rs:36-103`, `crates/server/src/setup.rs:121-155` | async-graphql, tower-http, Tokio |
| verk-cli | Rust | Clap | Login, serve, doctor, backup, restore, migrate, diagnostics, type export and MCP setup | `crates/cli/src/main.rs:77-135,156-219` | directories, syn, tracing |
| verk-desktop | Rust, OS WebView | Tauri 2 | Installed desktop host with native commands, tray and updates | `crates/desktop/src/main.rs:3-4`, `crates/desktop/src/lib.rs:938-1049,1168-1190` | Tauri plugins, embedded server |
| verk-desktop-ui | TypeScript, browser or WebView | React 19, Vite 6, Tailwind 4 | Client-rendered SPA | `ui/src/main.tsx:16-31`, `ui/src/App.tsx:102-200` | Router, TanStack Query, Yjs, Tauri JS |
| @verk/sdk | TypeScript, Fetch | Bun tooling | Private HTTP client and generated types | `sdk/verk.ts:44-145,278-295`, `sdk/package.json:1-13` | graphql and TypeScript for development |
| Verk for VS Code 0.1.0 | JavaScript, VS Code ≥1.90 | Editor API | Sign-in and create/open issue extension | `extensions/vscode/package.json:1-14,28-32`, `extensions/vscode/extension.js:100-160` | SecretStorage and Fetch |
| Download site | HTML, CSS, JavaScript | GitHub Pages | Static marketing and release downloads | `site/index.html:382`, `site/app.js:79-115` | Browser APIs and GitHub Releases |
| Engineering tools | TypeScript, Bun | Bun runtime | Comparison, validation, package and evidence scripts | `package.json:7-23`, `scripts/check-contract-drift.mts:1-28` | Git, Cargo, filesystem APIs |

### Runtime boundaries

- Tauri and the CLI start the server on IPv4 loopback. Setup issues a local ticket, exchanges a Google authorization code and unlocks one owner’s installation. The ready router rejects most legacy authentication paths. Debug port 23819 initializes a test schema and bypasses that restriction. See `crates/desktop/src/lib.rs:958-985`, `crates/cli/src/main.rs:88-130`, `crates/server/src/setup.rs:95-155` and `crates/server/src/lib.rs:67-85`.
- PostgreSQL holds workspace data and encrypted bucket configuration. Drive app data holds the installation key. A device can remember the profile in its credential vault. S3 stores bytes. PostgreSQL invalidations feed a session-checked WebSocket with a 60-second fallback tick. Active queries refetch on notification. At least one running process is needed for scheduled work. See F023–F026, F035–F036, F043, F051 and F144.
- The declared dependency direction is desktop and CLI → server → services → db → domain. Manifests also include direct downward imports. The server uses db and domain, the CLI uses all four lower crates, and desktop uses services and domain. See `crates/server/Cargo.toml:24-29`, `crates/cli/Cargo.toml:21-24`, `crates/desktop/Cargo.toml:40-42`, `crates/services/Cargo.toml:38-39` and `crates/db/Cargo.toml:16`.
- Source inventory found 60 React Route elements, 339 one-line router macro declarations and two explicit builder additions. These counts include layout and multi-method routes. Seven setup endpoints and the events socket are separately registered. There are 58 literal tool names in the MCP definition block and 199 CREATE TABLE statements across the four PostgreSQL scripts (181, 0, 11, 7). These are source counts, independent of dynamic visibility, permissions or an installed schema. See `ui/src/App.tsx:102-200`, `crates/server/src/route_catalog.rs:121-489`, `crates/server/src/setup.rs:131-137`, `crates/server/src/lib.rs:41`, `crates/server/src/mcp.rs:192-608` and `crates/db/src/pool.rs:11-15`.

### Direct dependencies by package

The table covers 82 distinct direct third-party packages including build, target-specific and development dependencies. Root means `Cargo.toml`, crate labels mean `crates/<label>/Cargo.toml` and ui and sdk refer to their respective `package.json`. Numbers identify manifest lines. Requirements preserve the declared ranges. Transitive resolution lives in `Cargo.lock`, `ui/bun.lock` and `sdk/bun.lock`. The root scripts also invoke `@tauri-apps/cli@2` through bunx. The VS Code API is supplied by its host. PostgreSQL backup and recovery require installed pg_dump and pg_restore binaries (`docs/cloud.md:23-37`).

| External dependency | Declared version | Manifest and line | Purpose |
| --- | --- | --- | --- |
| `@axe-core/playwright` | ^4.14.1 | ui:29 dev | Accessibility assertions in browser tests |
| `@eslint/js` | ^10 | ui:30 dev | JavaScript and TypeScript linting |
| `@fontsource-variable/inter` | ^6.0.0 | ui:18 | Local interface and monospace fonts |
| `@fontsource-variable/jetbrains-mono` | ^6.0.0 | ui:19 | Local interface and monospace fonts |
| `@lhci/cli` | ^0.18.0 | ui:31 dev | Lighthouse CI audits |
| `@playwright/test` | ^1.66.1 | ui:32 dev | Browser acceptance tests |
| `@tailwindcss/vite` | ^4.1.0 | ui:33 dev | Utility styles and Vite integration |
| `@tanstack/react-query` | ^5.90.0 | ui:20 | Server-state queries, caching and invalidation |
| `@tauri-apps/api` | ^2.9.0 | ui:21 | Native IPC and events |
| `@tauri-apps/plugin-updater` | ^2.9.0 | ui:22 | Frontend updater calls |
| `@testing-library/jest-dom` | ^8.0.0 | ui:34 dev | DOM assertions, component rendering and input simulation |
| `@testing-library/react` | ^16.3.3 | ui:35 dev | DOM assertions, component rendering and input simulation |
| `@testing-library/user-event` | ^14.6.15 | ui:36 dev | DOM assertions, component rendering and input simulation |
| `@types/react` | ^19.1.0 | ui:37 dev | React and browser renderer type declarations |
| `@types/react-dom` | ^19.1.0 | ui:38 dev | React and browser renderer type declarations |
| `@vitejs/plugin-react` | ^4.5.0 | ui:39 dev | JSX transforms, development and production bundling |
| `aes-gcm` | 0.10 | services:11 · root:21 | Authenticated credential and backup encryption |
| `anyhow` | 1.0 | cli:12, desktop:22, server:8 · root:19 | Error context and typed failures |
| `argon2` | 0.5 | services:12 · root:20 | Password hashing and legacy password checks |
| `async-graphql` | 7.0 | server:9 · root:22 | GraphQL schema and resolvers |
| `async-graphql-axum` | 7.0 | server:10 · root:23 | GraphQL transport integration |
| `async-graphql-parser` | 7.0 | services:49 test | GraphQL parsing in service tests |
| `axum` | 0.8 | server:11 · root:24 | HTTP, multipart and WebSocket handlers |
| `base64` | 0.22 | server:12, server:31 test, services:13 · root:25 | Binary and text encoding |
| `bcrypt` | 0.17 | services:14 · root:26 | Password hashing and legacy password checks |
| `chrono` | 0.4 | db:8, domain:8, server:13, services:15 · root:27 | UTC and local calendar calculations including DST |
| `chrono-tz` | 0.10 | services:40 | UTC and local calendar calculations including DST |
| `clap` | 4.5 | cli:13 · root:28 | Command parsing and environment options |
| `csv` | 1.3 | services:16 · root:29 | Issue import and export |
| `directories` | 6.0 | cli:14, desktop:23, services:17 · root:30 | Platform data and configuration paths |
| `eslint` | ^10 | ui:40 dev | JavaScript and TypeScript linting |
| `futures` | 0.3 | server:14, services:18 · root:31 | Asynchronous execution, sockets, streams and timers |
| `graphql` | ^16 | sdk:11 dev | Validate Linear query documents against the pinned schema |
| `hex` | 0.4 | domain:9, services:19 · root:32 | Binary and text encoding |
| `hmac` | 0.12 | domain:10, services:20 · root:33 | Webhook signatures and TOTP |
| `http` | 1.2 | server:15 · root:34 | HTTP types and headers |
| `jsdom` | ^31.3.0 | ui:41 dev | Browser DOM simulation |
| `keyring` | 3.6 | services:21, services:46 Linux · root:35 | Native credential backends for Windows, Apple and Linux |
| `object_store` | 0.12 | services:8 | S3-compatible bucket and in-memory object backends |
| `openidconnect` | 4.1.0 | services:42 | Google identity verification and OIDC state, nonce and PKCE helpers |
| `percent-encoding` | 2 | services:10 | Encode and decode URL components |
| `rand` | 0.9 | domain:11, services:22 · root:36 | Random material and generated IDs |
| `react` | ^19.1.0 | ui:23 | Component state and rendering |
| `react-dom` | ^19.1.0 | ui:24 | DOM rendering |
| `react-router-dom` | ^7.6.0 | ui:25 | Client-side routing |
| `regex` | 1.11 | services:23 · root:37 | Pattern and identifier matching |
| `reqwest` | 0.12 | desktop:24, services:24 · root:38 | Outbound HTTPS clients |
| `saml-rs` | 0.12.0 | services:43 | SAML protocol and XML signature support |
| `serde` | 1.0 | db:9, desktop:25, domain:12, server:16, services:25 · root:39 | Wire formats and JSON values |
| `serde_json` | 1.0 | cli:15, db:10, desktop:26, domain:13, server:17, services:26 · root:40 | Wire formats and JSON values |
| `sha1` | 0.10 | services:27 · root:41 | TOTP digest |
| `sha2` | 0.10 | db:11, domain:14, server:32 test, services:28 · root:42 | Content digests and checksums |
| `sqlx` | 0.8 | db:12, server:29, services:29 · root:43 | PostgreSQL pools, SQL queries and transactions |
| `syn` | 2.0 | cli:16 | Rust syntax parsing for TypeScript export |
| `tailwindcss` | ^4.1.0 | ui:42 dev | Utility styles and Vite integration |
| `tauri` | 2 | desktop:27 | Native WebView, menus, tray and command runtime |
| `tauri-build` | 2 | desktop:19 build | Build-time Tauri integration |
| `tauri-plugin-autostart` | 2 | desktop:28 | Launch at login |
| `tauri-plugin-deep-link` | 2 | desktop:29 | Native URL handling |
| `tauri-plugin-dialog` | 2 | desktop:30 | Native open and save dialog support |
| `tauri-plugin-global-shortcut` | 2 | desktop:31 | Global capture shortcut |
| `tauri-plugin-notification` | 2 | desktop:32 | System notification adapter |
| `tauri-plugin-single-instance` | 2 | desktop:33 | Forward secondary launches |
| `tauri-plugin-updater` | =2.14.1 | desktop:34 | Signed updater API |
| `tauri-plugin-window-state` | 2 | desktop:35 | Window geometry persistence |
| `tempfile` | 3 | services:9 | Staged dumps and temporary backup archives |
| `thiserror` | 2.0 | db:13, domain:15, services:30 · root:44 | Error context and typed failures |
| `tokio` | 1.44 | cli:17, db:14, desktop:36, server:18, services:31 · root:45 | Asynchronous execution, sockets, streams and timers |
| `tower` | 0.5 | server:19 · root:46 | Service composition and in-process HTTP requests |
| `tower-http` | 0.6 | server:20 · root:47 | Static assets, trace and limit layers |
| `tracing` | 0.1 | cli:18, db:15, desktop:37, server:21, services:32 · root:48 | Structured instrumentation, filters and logging |
| `tracing-subscriber` | 0.3 | cli:19, desktop:38 · root:49 | Structured instrumentation, filters and logging |
| `typescript` | ^5.9.3, ^5.8.0 | sdk:12 dev, ui:43 dev | Static type checking |
| `typescript-eslint` | ^8 | ui:44 dev | JavaScript and TypeScript linting |
| `url` | 2.5 | db:18, domain:16, services:33 · root:50 | Connection and request URL parsing |
| `uuid` | 1.16 | domain:17, server:22, services:34 · root:51 | Random material and generated IDs |
| `vite` | ^6.3.0 | ui:45 dev | JSX transforms, development and production bundling |
| `vitest` | ^5.1.2 | ui:46 dev | Component and unit test runner |
| `webauthn-rs` | 0.6.3 | services:41 | Verify passkey registration and authentication against server-side state |
| `yjs` | ^13.6.27 | ui:26 | Browser document synchronization with the Rust yrs service |
| `yrs` | 0.21 | server:23, services:35 · root:52 | Shared Yjs-compatible document state |
| `zip` | 2.2 | server:33 test, services:36 · root:53 | Bundle archives, diagnostics and MCP skills |

## 2. Folder Structure Map

The map combines the top-level directory listing with tracked paths from `git ls-files`. Local tool output and private data are identified by location only.

| Directory | Responsibility |
| --- | --- |
| `.agents/skills/verk/` | Repository guidance, MCP operations and domain references under references/. |
| `.audit/` | Local screenshots, logs and pinned audit material. No evidence for the current candidate inferred from filenames. |
| `.data/db/` | Tracked database tree with 1,908 paths. Contents left unread. See T003 and Section 8. |
| `.git/` | Repository metadata, reference tag and history. |
| `.github/ISSUE_TEMPLATE/`, `.github/workflows/` | Issue templates, PR template, Pages deployment, desktop CI and release. |
| `.kilo/plans/` | Earlier phases 4–7 implementation proposal. |
| `.postqode/` | Local review and commit notes. |
| `.vscode/` | Editor settings, separate from the shipped extension. |
| `crates/` | Six Rust packages. Each has src/ and tests/ for implementation and contract or integration checks. |
| `crates/domain/src/` | Enums, models, IDs, errors, permissions, search grammar, webhook, GitHub and SCM types. |
| `crates/db/src/`, `postgres/`, `migrations/`, `tests/fixtures/` | Pools and trigger functions, five live SQL scripts, 23 historical SQLite migrations and a synthetic fixture. |
| `crates/services/src/` | Identity, teams, issues, planning, knowledge, reporting, jobs, events, agents, governance, diagnostics and cloud recovery. |
| `crates/services/src/import_export/` | Linear discovery and pages, media, archive construction and restore. |
| `crates/services/src/github/`, `scm/` | Separate GitHub and multi-provider clients, authorization, polling, links and policies. GitHub also has reporting and issue import. |
| `crates/services/tests/fixtures/linear/` | Licensed pinned GraphQL schema, provenance and license. |
| `crates/server/src/` | route_catalog registers rest*, inbound, workspace and SCM handlers. setup, middleware, extractors and rate_limit guard requests. graphql, linear_graphql, mcp, collab and openapi serve other protocols. |
| `crates/server/tests/snapshots/` | GraphQL and MCP snapshots next to transport and security tests. |
| `crates/cli/src/`, `tests/` | Clap dispatch, Rust to TypeScript generation and drift tests. |
| `crates/desktop/src/`, `capabilities/`, `icons/`, `linux/` | Native runtime, IPC permissions, bundle assets and AppStream metadata. |
| `docs/` | Operating guides, reference inventories, migration plans, product scope and historical web guidance. |
| `docs/decisions/`, `process/`, `process/plans/` | Architecture decisions, vision, earlier release audits, QA and product proposals. |
| `docs/integrations/`, `reference/`, `runbooks/` | Provider specifications, error and rate-limit documentation, restore, incident and signing procedures. |
| `docs/screenshots/`, `docs/status/` | Illustrations, plans, release disposition and both reports. evidence/ holds catalog records and reference/ holds one issue fixture. |
| `extensions/vscode/` | Editor command manifest, implementation, tests and guide. |
| `node_modules/`, `ui/node_modules/`, `sdk/node_modules/` | Installed package trees, excluded from the source documentation inventory. |
| `scripts/` | Contracts, reference, plan, artifact, installer and evidence tooling and tests. |
| `sdk/` | HTTP client, generated declarations, operation manifest, tests and developer documentation. |
| `site/`, `site/assets/` | Static download page, browser logic, styles, icons and screenshots. |
| `styles/` | Root design-system reference. |
| `target/` | Local Cargo build outputs including debug artifacts. Existing binaries were not treated as current builds. |
| `ui/` | SPA package, Vite, TypeScript, ESLint, Vitest, Lighthouse and Playwright configuration. |
| `ui/src/pages/`, `components/` | Routed screens and reusable controls, workspace panels, editors and native bridges. |
| `ui/src/lib/`, `styles/`, `test/` | HTTP and IPC clients, collaboration, shortcuts, localization, generated types, CSS and unit setup. |
| `ui/e2e/`, `public/`, `dist/` | Browser journeys and setup, manifest and icons, existing production output. |
| `ui/.lighthouseci/`, `ui/lighthouse-report/`, `ui/playwright-report/`, `ui/test-results/` | Existing local QA outputs of unverified revision. |

## 3. Product Phases Summary

The original vision combines issues, cycles, role-based teams, boards and agent access (`docs/process/vision.md:13-26`). The desktop rewrite defines phases 0–7. The current implementation plan adds phase 8 and labels its later work L8–L11. The broader Linear roadmap uses a separate numbering scheme, shown as L0–L11 throughout. These are overlapping views of one product. The following lists use stable feature IDs and the current plan’s task IDs. Section 5 supplies the status and source for each feature. Section 7 traces each task to those features.

**Current destination.** A trusted owner can use the same online workspace from multiple computers. The solo release requires safe Google and Drive recovery, direct PostgreSQL, private S3, installed clients, agent connectivity, migration fidelity and signed recovery-tested distribution. The ultimate product adds independently operated organization controls, intake, review, extension management and supervised agents. See `docs/decisions/0029-personal-postgres.md:3-17`, `docs/status/IMPLEMENTATION_PLAN.md:18-32` and `docs/linear-master-plan.md:1000-1028,1256-1278`.

### Phase 0 · Reference decision

Keep the former application identifiable and reproducible while replacing the runtime. Verify both the pinned commit and a runnable baseline before using historical behavior as a release oracle. `docs/desktop-plan.md:10`

- **F001** Accept the desktop architecture and preserve reference history
- **F002** Freeze a runnable tagged comparison baseline

### Phase 1 · Contracts and foundations

Describe observable behavior before porting it. Compare both systems through the same authenticated clients, keep representative fixtures and enforce drift checks in CI. `docs/desktop-plan.md:46`

- **F003** Record scope, input files, baseline digest and mobile decision
- **F004** Inventory pages, handlers, actions, tools, jobs, events and both schemas
- **F005** Build and test a deterministic current Axum catalog
- **F006** Pin and validate the licensed external GraphQL fixture
- **F007** Run component tests under Vitest and jsdom
- **F008** Start an isolated browser database and exercise onboarding
- **F009** Dual-target HTTP, GraphQL, MCP and browser conformance harness
- **F010** Record fixed legacy HTTP requests and responses
- **F011** Capture every reference page in both themes
- **F012** Validate status coverage and generated contracts in CI

### Phase 2 · Technical trials

Prove high-risk workflows inside the actual desktop shell. Capture repeatable concurrency, performance, identity, collaboration and installation results. `docs/desktop-plan.md:59`

- **F013** Prove sign-in, list, create, move and MCP through the actual shell
- **F014** Concurrent application and agent edits
- **F015** Windows parser and ranked 100k-issue search
- **F016** WebView and browser passkey registration and login
- **F017** Live editing and convergence between two windows
- **F018** SAML test IdP login and tamper rejection
- **F019** Clean Windows install, launch and uninstall trial
- **F020** First Vite page visual equivalence
- **F021** Large list, board and activity stress trial

### Phase 3 · Core infrastructure

Provide empty first-run setup, trusted identity, data integrity, authorization, event handling, jobs and client contracts. ADR 0029 supersedes local SQLite, password-first onboarding and local object storage. `docs/desktop-plan.md:78`

- **F022** Six-crate Rust workspace and Windows/Linux check definitions
- **F023** PostgreSQL 16+ direct connection, TLS, notification probe and checksummed schema bootstrap
- **F024** Full equivalence with the old schema
- **F025** Empty install, owner bootstrap, storage authorization and first-team onboarding
- **F026** PostgreSQL transaction commit, rollback, cancellation and row locking
- **F027** Reject stale issue and document revisions already visible at read time
- **F028** Open and close workflow history on issue transitions
- **F029** Record cycle membership, scope and estimate changes
- **F030** Reset issue triage clock at queue boundaries
- **F031** Group notifications by thread
- **F032** Revoke progress links on target archival or deletion
- **F033** Maintain and repair the FTS projection
- **F034** Domain errors, HTTP translation, structured logging and data folders
- **F035** Google desktop sign-in with PKCE, verified owner, session and disconnect
- **F036** Drive app-data key retrieval, device vault, temporary session and offline key export or recovery
- **F037** Self-service password reset
- **F038** Issue, authenticate and revoke scoped API keys
- **F039** OAuth registration, authorization, PKCE exchange and revocation API
- **F040** Role and project-scoped guest checks at the team boundary
- **F041** Service account creation, listing, modification, revocation and scope checks
- **F042** Ordered search, webhook, notification and automation dispatch with effect suppression
- **F043** Validate jobs, claim due work, hold, release, retry and report outcomes
- **F044** Restart catch-up, recurring scheduling and exactly-once effects
- **F045** Repair or remove individual search documents on queued work
- **F046** Execute configured document embeddings and skip disabled providers
- **F047** Fan out queued team embeddings and deduplicate by model and content
- **F048** Process queued review reminders once per recipient and day
- **F049** Record queued knowledge staleness by due period
- **F050** Compact autosaves while protecting current and referenced revisions
- **F051** Private S3 object staging, 25 MiB limit, digest verification, retrieval and deferred deletion
- **F052** Confine new file writes to the storage root
- **F053** Loopback host, fixed port and strict origin validation
- **F054** CSP, native permissions and request throttling
- **F055** Encrypt integration secrets and persist the key in OS credentials
- **F056** Generate OpenAPI operations, parameters and responses for catalog routes
- **F057** Generate identical UI and SDK declarations for selected Rust contracts

### Phase 4 · Twelve functional areas

Deliver each business workflow through its applicable model, service, client, API and authorization paths. The numbered prefixes identify the original delivery areas in docs/desktop-plan.md:100–112. `docs/desktop-plan.md:100`

- **F058** 1 · Workspace detail, team directory, invites, acceptance and member administration API
- **F059** 1 · Create, inspect, change, leave and delete teams
- **F060** 1 · Team invite, resend, revoke, join, member role and removal APIs
- **F061** 1 · Read and save member preferences
- **F062** 1 · Workspace and team admin screens
- **F063** 2 · List, inspect, create and edit issues with priority, status and filters
- **F064** 2 · Drag board cards and re-pair workflow state with revision
- **F065** 2 · Bulk updates and cross-team transfer API
- **F066** 2 · Archive, restore, soft-delete and recover issues through the API
- **F067** 2 · Issue comments, edits, reactions, resolution and deletion API
- **F068** 2 · Issue activity and team label list, create and edit
- **F069** 2 · Sub-issue listing and relation create, list and remove API
- **F070** 2 · Upload, list and remove attachment records
- **F071** 2 · Reusable issue templates and drafts
- **F072** 2 · Schedule a reminder job and deliver an inbox notification
- **F073** 2 · Repeat an issue on schedule
- **F074** 2 · Watchers, link management and live presence
- **F075** 2 · Large collections, keyboard commands and composer depth
- **F076** 3 · Create, edit, order and retire workflow states with issue reassignment
- **F077** 3 · Display triage queue and decide an issue
- **F078** 3 · Manage and apply triage rules
- **F079** 3 · Validate, list, add, edit and delete automations
- **F080** 3 · Event-driven and scheduled rule execution
- **F081** 4 · Stored filters, layout validation, view CRUD and owner enforcement
- **F082** 4 · Toggle, file and reorder favorites via API
- **F083** 4 · Paginate personal issues including comment activity
- **F084** 4 · Personal navigation and view editing
- **F085** 4 · Team-scoped search, filter before limit, index health and rebuild
- **F086** 5 · Create and list cycles, read history, activate, pause, resume and advance
- **F087** 5 · Project creation, update, listing and archive
- **F088** 5 · Add and read project milestones and status updates
- **F089** 5 · Create phases, evaluate requirements, transition and require override reasons
- **F090** 5 · Workspace phase-template CRUD and transactional deep-copy instantiation
- **F091** 5 · Roadmap aggregation and dependency cycle checks
- **F092** 5 · Create and list initiatives and record initiative updates via API
- **F093** 5 · Release and pipeline creation, listing and release note posting
- **F094** 5 · Full portfolio detail and release workflows
- **F095** 6 · Space and document access, creation, editing and archive
- **F096** 6 · Document comments, revisions and restore API
- **F097** 6 · Request and decide document reviews under ACL and revision checks
- **F098** 6 · Issue, list, revoke and resolve public document links
- **F099** 6 · Knowledge library, templates, grants and export
- **F100** 7 · Create customers and requests, archive customers and add contacts
- **F101** 7 · Customer detail, contact changes, request revision and update history
- **F102** 7 · Issue customer progress links and resolve public progress API
- **F103** 7 · Ask links and requester intake
- **F104** 7 · Browse and mark individual inbox items
- **F105** 7 · Snooze, bulk inbox actions, channel preferences and delivery
- **F106** 8 · Guest-scoped team analytics and flow metrics
- **F107** 8 · Historical snapshots, selectable windows and risk analysis
- **F108** 8 · Persist reports, dashboards and widgets
- **F109** 8 · Issue CSV, audit listing and audit export API
- **F110** 8 · Filterable audit evidence for every mutation
- **F111** 9 · Claim, heartbeat, release and submit issue results under ownership checks
- **F112** 9 · Persist and retrieve token-budgeted context manifests for supported targets
- **F113** 9 · Propose and review protected issue edits against a base revision
- **F114** 9 · Broader proposal targets, approvals and operator UX
- **F115** 9 · Serve and snapshot the shared authenticated GraphQL schema
- **F116** 9 · Preserve Team and Linear GraphQL contracts
- **F117** 9 · MCP JSON-RPC discovery, validated tool registry, core and read-only profiles
- **F118** 9 · Agent card, machine-readable text, resources, templates and prompts
- **F119** 9 · Cross-surface issue reads, writes, conflicts and MCP replay checks
- **F120** 9 · Preserve full legacy tool schemas, authorization and idempotency
- **F121** 9 · Preserve every domain fact, subscription and payload contract
- **F122** 10 · Automatic CSV mapping, validation, preview, atomic deduplicated issue import and checkpoint
- **F123** 10 · Persist, inspect, resume and reconcile import runs
- **F124** 10 · Live Linear migration of identities, identifiers, graph, history and files
- **F125** 10 · Portable Linear export, retrieval and cleanup
- **F126** 11 · Store encrypted integration credentials and list metadata
- **F127** 11 · Outbound signed delivery, retry and delivery history
- **F128** 11 · Edit, pause, rotate webhook secrets and retry individual deliveries
- **F129** 11 · Authenticate GitHub and GitLab callbacks and associate issue keys
- **F130** 11 · GitHub merge completion and history consistency
- **F131** 11 · Slack integration
- **F132** 11 · Authenticated email-to-issue intake
- **F133** 11 · Sentry event intake
- **F134** 11 · SCIM discovery, user lifecycle and groups
- **F135** 11 · SCIM cross-workspace duplicate error contract
- **F136** 11 · Workspace-configured GitHub, Google and generic OIDC sign-in
- **F137** 12 · Profile editing
- **F138** 12 · Personal data export completeness and privacy
- **F139** 12 · Erasure and successor ownership contract
- **F140** 12 · Workspace controls and stale-write rejection
- **F141** 12 · Retention, recovery holds and daily maintenance
- **F142** 12 · Health, job and event listing and explicit queue drain
- **F143** 12 · Administration across reporting, imports, automation and governance

### Phase 5 · Desktop and clients

Make the web interface usable from the installed shell, browsers, coding-agent hosts and editor. Preserve navigation and interaction semantics across clients. `docs/desktop-plan.md:114`

- **F144** Serve React SPA with route splitting, Query cache, shared client and authenticated cross-device refresh
- **F145** Team shell, persisted appearance, search palette, shortcuts and responsive navigation
- **F146** Legacy canonical links and replacement routes
- **F147** Resolve bundled SPA, start embedded server and create main WebView
- **F148** Tray, hide-on-close and switchable background execution
- **F149** Start-at-login setting and plugin wiring
- **F150** Native notifications
- **F151** Global quick capture shortcut, window and issue creation
- **F152** Single instance, restored window state, menus, navigation and additional windows
- **F153** Open a specific issue from a verk URI
- **F154** Native file dialogs and OS file drops
- **F155** Configure Cursor, Claude, Codex, VS Code and Windsurf MCP
- **F156** Clean Windows acceptance of all native behaviors
- **F157** VS Code SecretStorage migration, sign-in, create and open issue command wiring
- **F158** SDK transport, timeout, cancellation, conflict handling and 69 manifest operations
- **F159** Fully typed SDK operation contracts and live integration suite

### Phase 6 · Reliability and quality

Protect data through failures and upgrades. Measure latency, security, recovery and accessibility and retain reproducible evidence. `docs/desktop-plan.md:120`

- **F160** Mandatory Rust formatting, lint and workspace test gates
- **F161** Crash and power-loss durability
- **F162** Encrypted PostgreSQL snapshot and object archive with manifest verification and fresh-target restore
- **F163** CLI restore over an existing offline installation
- **F164** Manual backup from Settings
- **F165** PostgreSQL migration checksums, idempotence, backup prerequisite and future-version refusal
- **F166** Enforce measured release performance budgets
- **F167** Authorization matrix across all credential, role, resource and transport combinations
- **F168** Repeatable webhook and secret-redaction test gates
- **F169** Team diagnostics JSON, ZIP, logs and final security review
- **F170** Both themes, keyboard, zoom, motion, contrast and assistive technology
- **F171** CI matrices and retained evidence
- **F172** Reject incomplete tasks, parity and release evidence

### Phase 7 · Final solo desktop release

Distribute approved signed builds, validate upgrades and recovery, preserve agent and client compatibility and retire the former web runtime. The release exit requires every inventory row to have an accepted disposition. `docs/desktop-plan.md:124`

- **F173** Signed updater discovery, platform manifest and authenticity checks
- **F174** Back up, download and install an available update
- **F175** Capture the old database before upgrading
- **F176** Offline rollback, sidecar preservation and binary recovery
- **F177** macOS signing, notarization and DMG qualification
- **F178** Windows NSIS and MSI Authenticode signing
- **F179** DEB and AppImage metadata, checksums and provenance
- **F180** Signed clean-install, upgrade, rollback, link and uninstall matrix
- **F181** Desktop orientation, data locations and agent quickstart
- **F182** Keep CLI, SDK and operator procedures synchronized
- **F183** Remove active Next.js, Prisma, Docker, Vercel and web service entry points
- **F184** Freeze, approve, distribute and monitor a releasable candidate
- **F185** Close every legacy contract by test, reviewed replacement or accepted gap

### Phase 8 · Organizations and enterprise controls

Apply identity, delegated administration and policy across two isolated workspaces after solo release. This is a delivery track over existing checks. The personal installation still has one Google owner. T116 depends on both organization delivery and earlier identity and quality work (`docs/status/IMPLEMENTATION_PLAN.md:2411-2494`).

- **T113** Enforce private-team policy, delegated roles and credential revocation across organizations (F216, F134)
- **T114** Add multi-workspace private-team policy, domain restrictions and delegated roles to workspace directory (F216)
- **T115** Expose organization sign-in, private-team policy and credential administration (F216)
- **T116** Qualify all eight open organization checks across two isolated workspaces (F016, F018, F099, F114, F131, F134, F136, F167)

### L0 · Baseline and consumer inventory

Capture representative source behavior, integrations, permissions and rehearsal environments. Remove importer and contract-validation failures before canaries. `docs/linear-master-plan.md:161`

- **F186** Reference capture, consumer inventory and environment separation — Restore authorized live Verk MCP connectivity and verify the intended target workspace · Capture Linear workspace configuration, settings, workflows, shortcuts and permission boundaries · Capture representative light and dark screenshots for desktop and mobile · Pin the Linear SDK, GraphQL schema and MCP tool definitions · Inventory existing integrations and client operations · Build a versioned feature and contract comparison framework · Establish separate development, integration-test and migration-rehearsal environments · Record current database schema, deployment configuration and performance measurements
- **F187** Importer corrections and read-only canaries — Correct the four invalid Linear import queries · Resolve ZIP export response typing · Handle nullable project references in document export · Register the Linear export endpoint in OpenAPI · Eliminate failing regression tests · Add automated GraphQL document validation against the pinned external schema

### L1 · Domain fidelity

Preserve workspace boundaries, team hierarchy, workflow identity, archival semantics and cross-platform mappings. `docs/linear-master-plan.md:195`

- **F188** Workspace identity, nested teams, common labels and cross-team portfolio — Workspace-wide identity and membership · Public, private and nested teams · Historical team identifiers and aliases · Guest and project-specific permissions · Workspace and team labels · Cross-team projects · Multiple initiatives per project · Team-specific workflow and estimation settings · Workspace-level views and preferences
- **F189** Exact workflow identity, duplicate and intake semantics
- **F190** Distinct archive, deletion, automated closing and recovery semantics — Separate archived status from soft-deleted status · Preserve archived issues until explicitly removed through authorized retention behavior · Implement Recently deleted recovery · Apply the 30-day deletion window to eligible deleted records · Implement configurable automatic closing and archiving · Preserve historical state transitions · Prevent maintenance jobs from purging archived work · Retain offline deletion tombstones
- **F191** Compatibility schema and operational source mapping

### L2 · Migration and recovery

Reconstruct the source graph and history, account for files and attribution, repeat the import without duplicate effects and restore independently. `docs/linear-master-plan.md:269`

- **F192** Source discovery, manifest, graph import and cutover
- **F193** Source attribution, idempotency, checkpoints and deltas — Preserve original identifiers, source UUID mappings and historical timestamps · Preserve source attribution without inventing authors or granting access · Reject number collisions during strict migration · Import archived work safely · Preserve nested comments and reactions · Preserve cross-team issue relationships · Import project documents, attachments and embedded assets · Preserve custom views, templates, settings and automation configuration wherever exposed · Page every collection independently · Handle source API rate limits and complexity limits · Support cancellation, pause, retry and restart · Resume child imports without skipping partially imported records · Prevent notifications, webhooks and automations during historical replay · Reconcile changed, moved and deleted source records before cutover
- **F194** Migrate embedded media and rewrite references with checksums — Process inline media independently of attachment collections · Download authorized source assets through server-side storage services · Record file size, MIME type and content digest · Rewrite embedded references to authorized Verk routes · Retain external links to third-party resources · Report inaccessible, missing or oversized files individually
- **F195** Interoperable export and complete workspace recovery

### L3 · Developer compatibility

Run captured GraphQL, SDK, MCP and webhook workflows against Verk including denials, pagination and retries. `docs/linear-master-plan.md:356`

- **F196** Workspace GraphQL, Relay filters and compatible mutations — Viewer, organization, teams and users · Issues, states, labels and searchable connections · Comments, attachments and reactions · Projects, milestones, updates and dependencies · Initiatives, cycles and documents · Customers, releases and custom views · Notifications, subscriptions and webhooks · Corresponding creation, update, deletion and batch operations
- **F197** Pinned upstream SDK drop-in acceptance — Query validation · Response structures · Pagination · Mutation effects · Error behavior · Access restrictions · Rate-limit handling · Nested relationships
- **F198** Tool, resource, identifier and sharing compatibility — Issue discovery, creation and modification · Human-readable identifiers · Additive and replacement label operations · Comment editing and threaded discussions · Team and workspace discovery · Statuses, cycles and milestones · Documents and content patches · Attachments and uploads · Templates and saved views · Notifications · Status updates · Releases · Reviews and review criteria · Agent skills and documentation · Permission-sensitive sharing
- **F199** Dual-format webhook contracts and replay reliability — `Linear-Delivery` · `Linear-Event` · `Linear-Signature` · `Linear-Timestamp` · Actor identity · Resource-specific payloads · Previous field values · Organization and webhook identifiers · Resource subscriptions · Signed delivery and replay protection · Retry scheduling and delivery diagnostics

### L4 · Daily issue management

Match routine creation, editing, navigation, filtering and keyboard operations at realistic collection sizes. `docs/linear-master-plan.md:460`

- **F200** Rich multi-property composer, templates and automatic drafts — Team and template selection · Rich descriptions · Property popovers · Labels and label groups · Parent issues and sub-issues · Cycles, projects and milestones · Attachments and image paste · Automatic drafts · Create more · Keyboard submission · Recurring issues · Offline creation and recovery
- **F201** Full issue detail navigation, rich editing, hierarchy and lifecycle — Breadcrumb navigation · Previous and next issue navigation · Editable issue properties · Rich description editing · Unified activity and discussion feed · Threaded comments and reactions · File previews · Subscriber management · Related and blocking issues · Parent and sub-issue hierarchy · Linked pull requests and commits · Move between teams · Duplicate, convert, archive, delete and restore actions · Copy identifier, URL, branch and Markdown reference
- **F202** Virtualized tables, swimlanes, nested filtering and display defaults — Virtualized rendering · Multi-selection and range selection · Bulk actions and contextual menus · Nested filter groups · Multiple filter values and operators · Saved filters and shared views · Grouping and subgrouping · Board swimlanes · Column and property visibility · Completed-issue windows · Empty-group preferences · Personal and team defaults · Table and timeline layouts · Keyboard-based navigation and movement
- **F203** Two keyboard maps and complete shortcut registry — Linear-compatible keymap, default for new accounts · Classic Verk keymap, available through account preferences

### L5 · Personal work and planning

Coordinate notifications, private work queues, triage, cycles, project portfolios and shared knowledge on the same underlying records. `docs/linear-master-plan.md:558`

- **F204** Priority inbox, reminders, grouping and multi-channel notifications — Priority and standard inbox · Read and unread management · Snooze and automatic resurfacing · Reminders · Notification grouping · Assignment and subscription triggers · Mention notifications · Keyboard actions · Contextual issue editing · Email, browser and device preferences
- **F205** Four personal work tabs and independent display preferences — Assigned · Created · Subscribed · Activity
- **F206** Assignment, wake-up, required properties and SLA triage — Team-level enablement · Triage ownership and responsibility schedules · Assignment and routing rules · Accept, decline, duplicate and snooze · Automatic wake-up after relevant new activity · Required-property rules · SLA-based prioritization · Optional AI suggestions
- **F207** Automatic cycles, exceptions, capacity and burndown — Configurable schedules · Start weekday and timezone · Upcoming cycle generation · Cooldown periods · Automatic assignment rules · Carryover and rollover · Capacity planning · Historical scope changes · Burndown and completion analysis · Paused cycles and exceptional dates
- **F208** Nested portfolio, timelines, status updates and Pulse — Multi-team projects · Multiple initiative associations · Project lifecycle and custom statuses · Milestones and target dates · Project dependencies · Project health · Progress calculations · Project and initiative updates · Nested initiatives · Portfolio views · Roadmap and timeline editing · Update reminders · Subscription and Pulse distribution
- **F209** Nested knowledge, real-time editing, embeds and export — Personal documents · Team and workspace documents · Project and initiative documents · Nested pages · Collaborative editing · Comments and inline discussions · Revisions and restoration · Sharing and access control · Document templates · Embeds, attachments and cross-references · Export and printing

### L6 · Business workflows

Connect customer needs to delivery, reporting, automation and external systems without relying on Linear. `docs/linear-master-plan.md:654`

- **F210** Customer demand aggregation and communication — Customer organizations and contacts · Tier and revenue attributes · Customer-to-issue and project relationships · Request history and priority · Demand aggregation · Customer-impact filtering · Customer-facing progress updates
- **F211** Release stages, commit attribution and deployment history — Continuous and scheduled pipelines · Pipeline stages · Release ownership · Commit and issue attribution · Issue-based release tracking · Release notes · Release history · Deployment integration
- **F212** Interactive metrics, shared dashboards and scheduled reports — Interactive charts · Custom metrics · Saved reports · Shared dashboards · Historical snapshots · Cycle and lead time · Throughput · Workload and estimate distribution · SLA compliance · Project and initiative progress · Customer demand · Scheduled report delivery
- **F213** Nested automation designer, dry runs, priority and recovery — Trigger, condition and action configuration · Nested conditions · Scheduled execution · Issue, project and cycle transitions · Notifications and integrations · Rule priorities · Execution history · Dry runs · Loop prevention · Idempotency and failure recovery
- **F214** Connector ecosystem, diagnostics and replay

### L7 · Navigation and administration

Keep migrated URLs useful and provide consistent administration, visual behavior and operator readiness. Hosted web certification is retained for historical comparison. `docs/linear-master-plan.md:727`

- **F215** Canonical workspace URLs, alias preservation and migration redirects — `/{workspace}/issue/{identifier}/{slug}` · `/{workspace}/team/{key}/all` · `/{workspace}/team/{key}/active` · `/{workspace}/team/{key}/backlog` · `/{workspace}/team/{key}/triage` · `/{workspace}/inbox` · `/{workspace}/my-issues/{tab}` · `/{workspace}/project/{slug-id}` · `/{workspace}/cycle/{id}` · `/{workspace}/view/{slug-id}` · `/{workspace}/document/{slug-id}` · `/{workspace}/settings`
- **F216** Administrative policies, identity, credentials and operator console — Workspace and team administration · Invitations and membership approval · Private-team management · Guest permissions · Domain restrictions · Sessions and device management · OAuth applications · Personal, workspace and service-account credentials · SAML and SCIM · Audit logs · Security settings · Data retention · Backup and restore · Migration history · Integration diagnostics · System health and background jobs
- **F217** Visual consistency and inclusive states — Consistent navigation and sidebar behavior · Compact issue rows · Predictable popovers · Consistent typography · Accessible focus indicators · Responsive properties and dialogs · Light and dark themes · Loading, empty, offline, permission and error states
- **F218** Production web certification under the former hosting model — All P0 migration and integrity blockers pass · All customer-required web workflows pass · All active integrations are verified · No unresolved permissions discrepancy exists · Performance and accessibility budgets pass · Backup and rollback are demonstrated · Out-of-scope advanced workflows remain explicitly documented

### L8 · Asks, reviews and integrations

Turn external requests and code review into attributable, authorized workflows. Manage provider installation, consent, revocation and troubleshooting. `docs/linear-master-plan.md:808`

- **F219** Asks portals, request discussions and approvals — Request forms and templates · Public and authenticated submission portals · Slack and email submission · Customer and internal requester identities · Configurable routing · Triage and SLA rules · Request discussions · Progress notifications · Approval flows · Requester-accessible status pages · Administrative controls and audit history
- **F220** Provider-authorized code reviews — Pull request discovery · Repository authorization · Review inbox · Diff visualization · File navigation · Threaded review comments · CI status · Reviewer assignment · Review criteria · Approval and change-request workflows · Issue linking · Merge eligibility · Review history
- **F221** Integration manifests, extension catalog, health and revocation — OAuth application registration · Scoped permissions · Integration manifests · Outbound events · Supported extension points · Developer documentation · Locally managed integration catalog · Health monitoring and revocation

### L9 · AI and development agents

Use permission-aware context, explicit model policy, isolated execution, review and human control. Keep ordinary workflows available without a model. `docs/linear-master-plan.md:865`

- **F222** AI gateway, retrieval, drafting, suggestions, summaries and spending controls — Natural-language issue search · Natural-language filters · Summaries · Duplicate suggestions · Triage recommendations · Issue drafting · Project updates · Document assistance · Workspace question answering · Permission-aware retrieval · Suggested automations · Configurable spending and usage limits
- **F223** Isolated coding jobs, validation and human-reviewed PR delivery — Disposable execution environments · Explicit repository allowlists · Per-task credentials with minimum permissions · Restricted network access · Time, resource and spending limits · Execution cancellation · Redacted logs · Human review requirements · Complete audit history · Administrator emergency disablement
- **F224** Review agent, criteria, findings and human resolution — Analyze eligible pull requests · Apply administrator-defined criteria · Identify actionable findings · Reference relevant issue requirements · Suggest tests and improvements · Support human dismissal and resolution · Preserve review history and attribution
- **F225** Installable agent skills, delegation, approvals and results

### L10 · Installed clients

Qualify desktop and browser behavior across platforms. The master plan also describes mobile capabilities, explicitly excluded by the current desktop decision. `docs/linear-master-plan.md:949`

- **F226** Desktop and browser platform qualification — Workspace server selection · Secure authentication · Native notifications · Deep links · Keyboard integration · Application menus · Multiple windows · File handling · Offline caching and synchronization · Signed updates · Crash diagnostics
- **F227** Android and iOS, touch, share, push, camera and background sync — Responsive navigation · Touch-optimized issue editing · Quick issue creation · Camera and file attachments · Share-to-Verk · Push notifications · Deep links · Offline drafts and queued edits · Secure session storage · Background synchronization within platform limits

### L11 · Final enterprise certification

Verify independence from Linear for every supported dimension, including recovery, security, scale and operation. Optional organizational usage controls are in scope. Commercial SaaS billing is separate. `docs/linear-master-plan.md:1000`

- **F228** Enterprise performance, isolation, resilience and final certification — Multi-workspace isolation · Large workspace performance · High-volume job processing · Database indexing and query optimization · Horizontal application scaling · Storage lifecycle management · Backup automation · Disaster recovery · Monitoring and alerting · Security review · Accessibility validation · Internationalization readiness · Version upgrades · Compatibility migration documentation · Operator and developer manuals
- **F229** Optional entitlements and organizational usage administration

### Personal workspace and source-control milestones

These smaller checks explain which parts of the broader rows work. The numbers in parentheses are the parent rows used for counting. A working code path and a live release trial have different exit criteria.

#### Trusted devices and recovery

The operating contract comes from `docs/cloud.md:3-45,47-73` and ADR 0029. The expected sequence is Google sign-in, URL validation, one-time storage authorization, owner setup and a second machine resuming the same installation.

| Capability | Status | Implementation evidence and remaining work |
| --- | --- | --- |
| Private desktop and CLI launch, state, PKCE, nonce and verified subject (F035) | ✅ Done | `crates/cli/src/main.rs:88-106`, `crates/server/src/setup.rs:95-118,190-217`, `crates/services/src/google.rs:47-125`, `ui/src/components/CloudGate.tsx:8-36,65-104` |
| Database ownership, TLS, notification probe, empty schema and checksums (F023, F025) | ✅ Done | `crates/db/src/pool.rs:32-65,134-168,179-254`, `crates/services/src/cloud.rs:141-189,213-231` |
| Bucket URL, path-style or virtual-hosted endpoint, probe and encrypted configuration (F025, F051) | ✅ Done | `crates/services/src/storage.rs:25-135`, `crates/services/src/cloud.rs:160-176,213-230` |
| Matching owner and bucket, app-data key, manual fallback and remembered session (F035–F036) | ✅ Done | `crates/services/src/cloud.rs:82-119,129-139,191-211,242-266`, `crates/services/src/google.rs:155-233` |
| Authenticated change feed, periodic refresh and reconnect (F144) | ✅ Done | `crates/db/postgres/0002_notifications.sql:1-12`, `crates/server/src/setup.rs:26-60`, `ui/src/components/CloudGate.tsx:192-211` |
| Infrastructure, backup, recovery export and disconnect (F036, F164) | ✅ Done | `ui/src/pages/AccountPage.tsx:96`, `ui/src/components/Infrastructure.tsx:12-45`, `crates/desktop/src/lib.rs:778-830`, `crates/server/src/setup.rs:251-270`. Full quit is required to reconnect per `docs/cloud.md:11`. |
| Snapshot, session exclusion, digest checks, fresh restore and provider credential reset (F162, F175) | ✅ Done | `crates/services/src/backup.rs:155-184,251-287,306-384`, `crates/services/src/cloud.rs:116-119`. A failed restore can leave partial destinations. |
| Hosted services and two real machines, lost key, denial and restart trials (F161, F180) | ❓ Unknown | `ui/e2e/cloud-setup.spec.ts:22-46` mocks setup and `crates/services/src/cloud.rs:281-288` marks the recovery test ignored. No live results for this commit were located. |

#### GitHub delivery phases 0–7

The plan recommends a read-only public release through G3. Further work is conditional. Each line below points to the corresponding exit test in `docs/integrations/github-desktop-plan.md:143-169`. The actual integration reaches several later features while earlier qualification is outstanding. Parent checks are F123, F129–F130, F169, F214 and F220.

| Phase and goal | Status | What is connected and what remains |
| --- | --- | --- |
| G0 · Prove app permissions and multi-device rotation, line 149 | ❓ Unknown | `crates/server/tests/github_desktop_contract.rs:42,311` uses a mock. No live organization, private repository or two-device permissions record was found. |
| G1 · Owner-only connect, installation selection, refresh, mapping and disconnect, line 150 | ✅ Done | `crates/db/postgres/0003_github_desktop.sql:1-40`, `crates/server/src/route_catalog.rs:437-449`, `crates/services/src/github/mod.rs:198-262`, `crates/services/src/github/auth.rs:130,201,539,807,1143`, `ui/src/components/GitHubIntegrationPanel.tsx:239,416`. Live rotation belongs to G0. |
| G2 · Poll, catch up, suggest, link and monitor, line 151 | ✅ Done | `crates/server/src/lib.rs:170-189`, `crates/services/src/github/sync.rs:501,911,959,1027`, `crates/services/src/github/linking.rs:117,298,645,768,800,833`, `ui/src/pages/IssuesPage.tsx:1374`, `ui/src/components/IssueDevelopmentPanel.tsx:170-227`. Three-page real-device replay remains a rollout check. |
| G3 · Read-only review and CI summaries, protected data, release rehearsal, line 152 | 🔄 Partial | `crates/services/src/github/sync.rs:1848,1932`, `crates/services/src/github/mod.rs:172,262,278`, `crates/services/src/backup.rs:377`, `ui/e2e/github-desktop.spec.ts:1-28`. Missing private-repo force-push, revocation, Google-only regression and platform acceptance results. |
| G4 · Opt-in status mapping, required PRs, simulation, opt-out and override, line 153 | ✅ Done | `crates/server/src/route_catalog.rs:456-461`, `crates/services/src/github/linking.rs:864,915`, `crates/services/src/github/policy.rs:109,264,427,762,968`, `crates/services/src/issues.rs:1047`, `ui/src/components/GitHubIntegrationPanel.tsx:593-614`. Provider-side rehearsal still applies. |
| G5 · Dashboard, delivery chain and notifications, line 154 | 🔄 Partial | `crates/services/src/github/client.rs:671-762`, `crates/services/src/github/sync.rs:1315,1628`, `crates/services/src/github/reporting.rs:79,160-204`, `ui/src/components/GitHubIntegrationPanel.tsx:1559-1580`. Deployment signals and counts exist. Complete standalone commit, branch, release, Actions and deduplicated follow-up feeds were not found. |
| G6 · One-way issue import, provenance, retries and flow metrics, line 155 | 🔄 Partial | `crates/services/src/github/reporting.rs:210-264,444-568` and `crates/server/tests/github_desktop_contract.rs:1060-1125` cover atomic issue imports and retries. Cycle and first-review metrics remain incomplete. |
| G7 · Explicit outbound consent, create branch, publish issue and comment, line 156 | ⏳ Pending | `crates/server/src/route_catalog.rs:437-461` and `crates/services/src/github/client.rs:606-762` expose reads and local actions. No matching provider-write workflows were found. Bidirectional ownership and loop prevention are deferred by design. |

#### Other SCM providers

The scope comes from `docs/integrations/scm-desktop.md:5-32`. The three providers share F214. They use the same owner gate, normalized change requests, mapped-team references and policies. Implementation is present for the following paths. The live-provider acceptance status remains **❓ Unknown** for all three. The server contract starts a mock (`crates/server/tests/scm_providers_contract.rs:33,347`) and the UI test uses fixture cards (`ui/src/components/ScmProvidersPanel.test.tsx:158-230`).

- **GitLab, including configured self-hosted origins** — ✅ Done for client configuration, repository discovery, MR, approval and pipeline normalization. See `crates/services/src/scm/mod.rs:68-79` and `crates/services/src/scm/client.rs:636,794,1271`.
- **Bitbucket Cloud** — ✅ Done for client configuration, repository, PR, participant and build-state normalization. See `crates/services/src/scm/mod.rs:84-94` and `crates/services/src/scm/client.rs:675,943,997,1362`.
- **Azure DevOps Services** — ✅ Done for tenant configuration, device or browser authorization, project repositories, PRs and reviewer state. See `crates/services/src/scm/mod.rs:98-110`, `crates/services/src/scm/client.rs:724,1107,1431` and `ui/src/components/ScmProvidersPanel.tsx:262-263,716-719`.
- **Shared lifecycle** — ✅ Done for schema, callback and session routes, credential coordination, mapping, polling, manual references, policy preview and restore reset. See `crates/db/postgres/0004_scm_providers.sql:6-173`, `crates/server/src/route_catalog.rs:464-483`, `crates/services/src/scm/auth.rs:141,304,778,1017,1338,1429`, `crates/services/src/scm/sync.rs:283,636,693`, `crates/services/src/scm/linking.rs:47,211,431`, `crates/services/src/scm/policy.rs:759,843`, `crates/services/src/github/linking.rs:572-576`, `ui/src/pages/SettingsHubPage.tsx:378` and `ui/src/components/ScmProvidersPanel.tsx:255,329,529,554`.

### Earlier plans and overlapping scope

| Source and sections | Goal and corresponding feature groups |
| --- | --- |
| `docs/process/vision.md:13-26,62-86`, `docs/process/ship-plan.md:142-650,734-838` | Early web product, authentication, issue management, planning, triage, inbox, offline outbox, administration, integrations, CI and launch. F035–F144 cover retained workflows. Web-only demo reset, service worker, Clarity, SEO, terms and hosted launch belong to retired F218. |
| `docs/process/plans/2026-11-13-verk-remaining-linear-features.md:43-166` | Phases 1 planning depth, 2 presence and GitHub, 3 Slack and Asks, 4 small agent, 5 directory correspond to F086–F094, F074/F130, F131/F219, F222–F225 and F058–F062. |
| `docs/linear-dropin-plan.md:190-204` | M0 reference → M1 model → M2 workspace and cycles → M3 navigation → M4 everyday UX → M5 API → M6 import and integrations → M7 planning → M8 quality. Covered across L0–L7 and phases 6–7. |
| `docs/linear-replacement-plan.md:140-220` | Earlier phases 0 reference, 1 migration, 2 APIs, 3 UX, 4 planning and settings, 5 URLs and styling, 6 hardening and cutover map to L0, L2, L3, L4, L5–L6, L7 and L11. |
| `docs/linear-task-list.md:57-777,778-928` | L0–L11 plus Q engineering, R migration and G governance. Verification and cutover obligations appear in phases 1, 6–7 and L11. |
| `docs/linear-remaining-development.md:88-921`, `docs/linear-remaining-tasks.md:81-1039`, `docs/linear-remaining-work.csv:1` | D01–06 foundation, D07–12 migration, D13–20 API and daily work, D21–27 business, D28–33 clients and integrations, D34–39 Asks and agents, D40–45 installed clients and operations, V01–05 acceptance and R01 transition. These are historical work packages for the same roadmap. |
| `docs/knowledge-phases-agents.md:6-153` | Flags, ACLs, tools, sharing, media, document formats, templates and recovery map to F089–F090, F095–F099, F111–F120 and F209. Legacy Word and PDF workflows exceed the current Markdown export scope. |
| `.kilo/plans/1798207940609-complete-phases-4-7.md:24-207` | Prior implementation and rollout proposal. The current 136-task plan and ADR 0029 control the assessment. |

## 4. Verification Results

Local Windows checks on 28 December 2026 used the working tree based on `a5f66fc`. The development follow-up allowed build outputs and test fixtures. Results from the earlier audit are retained for checks outside the changed paths. Database checks used the isolated test configuration in `crates/db/src/pool.rs:259-275` with a disposable PostgreSQL 16 container on loopback. Each test allocated its own schema. Browser tests used the debug CLI on port 23819 and internal test credentials. These results describe local development builds.

| Invocation | Exit | Observation |
| --- | ---: | --- |
| `cargo metadata --offline --locked --no-deps --format-version 1` and `cargo tree --locked --offline --workspace --depth 1 --prefix none` | 0 | Six workspace packages and dependency graph inspected. |
| `cargo fmt --all -- --check` | 0 | Formatting clean. |
| `cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings` | 0 | Strict lint passed. |
| `cargo build -p verk-cli` | 0 | Rebuilt the local CLI used for browser tests. |
| `cargo test -p verk-db --test migration_upgrade -p verk-server --test phase4_completion_contract --test perf_budget -- --test-threads=1` | 0 | Nine passed. Existing policy survived the guarded v4 upgrade. Cross-workspace read and write denials passed. The scale test runs separately. |
| In `ui`, `node node_modules/@lhci/cli/src/cli.js autorun --config=lighthouse.config.cjs` | 0 | Accessibility and best practices each scored 1.00 for both login and registration on Vite preview. |
| `cargo check -p verk-desktop` and `cargo test -p verk-desktop` | 0 | The Windows desktop compile check passed again. Nine desktop tests passed in the earlier audit. The first local readiness probe failed in the sandbox. It passed with loopback access. |
| `cargo test -p verk-services --lib secrets::tests::native_key_survives_a_cold_process -- --ignored --exact` | 0 | Parent and child tests passed using a temporary Windows credential. Removing the credential left the key store locked. |
| `cargo test --workspace --exclude verk-desktop --no-fail-fast` | 0 | Final follow-up passed 128 tests, failed none and ignored four. The scale and vault checks passed separately in the earlier audit. The real two-device cloud restore was not run. |
| In `ui`, `node node_modules/@playwright/test/cli.js test --reporter=line` with `VERK_E2E_USE_BUILT_CLI=1` and `VERK_E2E_BROWSER_CHANNEL=chrome` | 0 | The earlier audit passed 32 tests in 3.0 minutes. See the follow-up results below for the changed browser flows. Included signed-in SDK policy updates, stale revision rejection, search and demand, workspace limits, passkeys, access controls, uploads and reconnect. |
| `bun --cwd ui lint`, `bun --cwd ui typecheck`, `bun --cwd ui build` | 0 | ESLint, TypeScript and production Vite build passed. Vite reported the mixed static and dynamic AuthPages import and a main chunk over 500 kB. |
| `bun --cwd ui test` | 0 | 17 passed in seven files. |
| `bun --cwd sdk typecheck` and `bun --cwd sdk test` | 0 | 82 passed, 552 expectations. All 69 public methods are required by the case map. A test transport inspects encoded requests. |
| `node --test extensions/vscode/extension.test.js` and `node --check site/app.js` | 0 | Four extension tests and site syntax passed. |
| `bun test scripts/` | 0 | 11 tests passed across five files, including plan links and release evidence rejection. |
| `bun scripts/check-reference-inventory.mts` and `bun scripts/generate-parity-ledger.mts --check --snapshot` | 0 | 952 declarations and ledger rows match their pinned inputs. The evidence snapshot references 774e04d. |
| `bun scripts/compare-schema.mts` | 0 | Historical SQLite comparison covered 139 models, 1,374 columns, 341 indexes, 263 relations and 46 enum checks. |
| `bun scripts/compare-postgres.mts` | 0 | Applied five registered migrations in a rolled-back test schema. All 139 reference models and 1,374 columns matched by name, mapped type and nullability. RecurringIssue.paused uses PostgreSQL boolean. Matched 1,374 defaults, 139 primary key definitions, 341 ordered indexes and unique keys, 263 foreign keys with both actions, 46 enum checks and four raw target or self-dependency constraints. The pinned reference declares no partial indexes. Ten probes ran against both SQLite and PostgreSQL. |
| `bun scripts/package-inputs.mts` and `bun scripts/desktop-smoke.mts --matrix` | 0 | Packaging inputs inspected and five installer journeys enumerated. No signed package was installed. |
| `bun run contracts:check` | 0 | SDK transport cases, historical ledger, status, OpenAPI, route and CLI export tests passed. UI and SDK declarations match a fresh export. |
| `bun run check:status-plan` | 0 | 229 audit rows, 93 non-Done, 136 tasks, 18 gaps and 952 parity entries. |
| `bun run release:check` | **1** | **965 findings**. The worktree has changes. The checker reports missing signed evidence, run ID or trusted key, stale catalog and ledger references and blocked readiness. The script truncates the displayed list. |

### Changes from the 89-item follow-up

| Area | Checks and outcome |
| --- | --- |
| PostgreSQL migration coverage | `bun scripts/compare-postgres.mts` passed against PostgreSQL 16. `bun test scripts/` included deliberate default, check, relation and index omissions. The same ten SQL probes ran on both engines. UTC epoch defaults and the native recurrence boolean are explicit translations. Rust migration and trigger tests passed. |
| MCP and GraphQL | `cargo test -p verk-server --test inbound_and_mcp --test security_audit` passed all three tests. A simulated interruption after issue commit recovered a single issue. Two database reservations had one winner. Reverse paging preserved filtered order across teams and rejected a mismatched cursor. JSON and the single ZIP entry excluded foreign storage totals. |
| Jobs, archives and usage | `cargo test -p verk-services --test jobs_contract --test import_export_contract` passed 20 tests. Two workers recovered three intervals and replayed a stale checkpoint without double updates. The archive test initially failed on a path-like legacy display name. After sanitizing export names, restore reached the quota check, then proved rollback, receipt replay and capacity recovery. |
| Personal views | The `views_search_contract` and `phase4_completion_contract` targets passed seven tests. They exercised permission filtering, per-user settings, concurrent quotas across teams and denial from another workspace. Browser checks cover four independent layouts and rollback after an unsuccessful preference save. |
| Developer tools | `target/debug/verk.exe setup-mcp --client <profile>` generated valid JSON for cursor, claude, claude-code, codex, vscode, windsurf and postqode. `target/debug/verk.exe export-types --check` returned 0. The Rust HTTP test compared each bundled file byte for byte and checked for obsolete web instructions. Host configuration files were left untouched. |
| Browser verification | In `ui`, `node node_modules/@playwright/test/cli.js test --reporter=line --timeout=90000` passed 36 of 36 tests in 3.3 minutes on the rebuilt CLI. An earlier run exposed two issue panels sharing a React key. Distinct keys fixed the duplicated reminders control. Verified SDK key and session examples, nested predicate preview and reload, per-tab preference failure recovery and navigation through a 101-issue collection. |
| Build and test scope | Windows, an isolated PostgreSQL 16 instance and debug-only browser accounts. The UI production build passed with chunk-size and mixed import warnings. Clippy, formatting, the desktop compile check, UI lint and typecheck, 17 UI tests, SDK typecheck and 82 SDK tests passed. Native packaging, delivery and live Google key recovery remain unverified. |

### Regression evidence

- The original SDK source parser stopped before the OpenAPI and export checks. The typed transport inventory replaces it. Seven missing plan links were repaired without changing the validator.
- Concurrent PostgreSQL document saves produced one accepted revision and one conflict. Concurrent GitHub imports created one issue. The email and Sentry route tests covered retry identity, unsupported actions, sender isolation and signature rejection. See F014, F123, F132 and F133.
- `cargo test -p verk-server --test perf_budget -- --include-ignored --nocapture --test-threads=1` passed all three tests. The explicit scale run created 100,000 issues and 1,000,000 activities via SQL and measured 40 service reads per case. It checked that a title hit outranked a newer body hit. Timings exclude UI rendering, real network latency and fixture creation.

| Read | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| Ranked search | 14 ms | 18 ms | 46 ms |
| First 200 issues | 12 ms | 21 ms | 33 ms |
| First 200 issues in one status | 11 ms | 16 ms | 29 ms |

### Limits and reproducibility

The first run after migration 0005 exposed a stale 196-table assertion. The revised test checks all 197 tables in its count and explicitly requires the five policy-history columns (`crates/db/tests/phase3_db.rs:29-39`). Repeated test schemas and the scale dataset filled the original 3 GB test volume. A fresh disposable PostgreSQL instance was used for both final runs. In earlier browser runs, two tests shared an account and onboarding once exceeded five seconds. The SDK journey now has its own account. The complete browser rerun passed with unchanged timeouts.

Initial sandbox runs could not connect to loopback or load the Vite config through esbuild. Local reruns with access are distinguished above. The original GitHub browser test clicked quick capture and waited for a list row inside that separate page. The updated test uses the issue composer and checks the development panel. The browser tests exercise simulated transport loss, two-window convergence, file selection and drag events. A real two-device provider recovery, hardware passkeys, live external migrations and signed installer trials are still outstanding. See `docs/cloud.md:47-73` and `crates/services/src/cloud.rs:281-288`.

An independent Node comparison checked all 229 names, statuses, phase labels, evidence entries, missing fields and requirement references against the JSON array. Path and line-range checks catch missing locations. They cannot establish runtime correctness.

## 5. Master Feature Status Table

The first column includes an F number for lookup. In [the JSON array](project-status.json) the one-based position is the F number. The Evidence cell ends with the source document and line for the requirement. The JSON separates that reference as `source_doc`. Paths are relative to the repository root. Commas after a line number identify additional locations in the same file.

- ✅ **Done** means the named scope has a connected implementation. A test or CI feature can be Done when the runnable check is wired. It does not confer product certification.
- 🔄 **Partial** means concrete layers are present with missing behavior or acceptance evidence required by that feature.
- ⏳ **Pending** means the documented implementation was not found.
- 🛑 **Broken** means a command failed or the traced logic contradicts the contract. The missing column distinguishes these cases.
- ❓ **Unknown** means the required external or runtime result cannot be established from the repository.

### Phase 0 · Reference decision

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F001 · Accept the desktop architecture and preserve reference history | 0 | ✅ Done | `Cargo.toml:1-14`<br>`docs/decisions/0028-rust-desktop-rewrite.md:26-50`<br>`README.md:12`<br>`git rev-parse v0.1.0-reference^{} → aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e`<br>**Source** `docs/desktop-plan.md:12` | — |
| F002 · Freeze a runnable tagged comparison baseline | 0 | 🔄 Partial | `scripts/capture-reference-issue.mts:1-40`<br>`docs/status/reference/issue.json:1-39`<br>`git rev-parse v0.1.0-reference^{} → aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e`<br>**Source** `docs/desktop-plan.md:12` · `docs/status/IMPLEMENTATION_PLAN.md:219` | The tag resolves and one fixture exists. A running reference environment and a reproducible full replay remain unverified. |

### Phase 1 · Contracts and foundations

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F003 · Record scope, input files, baseline digest and mobile decision | 1 | ✅ Done | `docs/status/audit-scope.json:1-23`<br>`scripts/check-reference-inventory.mts:1-18`<br>**Source** `docs/desktop-plan.md:46` | — |
| F004 · Inventory pages, handlers, actions, tools, jobs, events and both schemas | 1 | ✅ Done | `scripts/check-reference-inventory.mts:9-18,66-88`<br>`scripts/compare-schema.mts:8-47`<br>`scripts/compare-postgres.mts:13-54`<br>`crates/db/src/pool.rs:11-17`<br>`.github/workflows/desktop.yml:129-158`<br>`bun scripts/check-reference-inventory.mts → 952 matches`<br>`bun scripts/compare-postgres.mts → 139 models and 1,374 columns across five migrations`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:240,1476` | — |
| F005 · Build and test a deterministic current Axum catalog | 1 | ✅ Done | `crates/server/src/lib.rs:36-41`<br>`crates/server/src/route_catalog.rs:71-125,489`<br>`crates/server/tests/route_catalog.rs:6-39`<br>**Source** `docs/desktop-plan.md:46` · `README.md:33-39` | — |
| F006 · Pin and validate the licensed external GraphQL fixture | 1 | ✅ Done | `crates/services/tests/linear_contract.rs:11-20`<br>`crates/services/tests/fixtures/linear/README.md:1-20`<br>`sdk/linear-documents.test.ts:1-9`<br>**Source** `docs/desktop-plan.md:46` · `crates/services/tests/fixtures/linear/README.md:1-20` | — |
| F007 · Run component tests under Vitest and jsdom | 1 | ✅ Done | `ui/vitest.config.ts:1-15`<br>`ui/package.json:10-14`<br>`ui/src/components/GitHubIntegrationPanel.test.tsx:1-32`<br>`Vitest → 17 passed in 7 files`<br>**Source** `docs/desktop-plan.md:46` · `docs/cloud.md:47` | — |
| F008 · Start an isolated browser database and exercise onboarding | 1 | ✅ Done | `ui/playwright.config.ts:9-42`<br>`crates/cli/src/main.rs:117-126`<br>`crates/db/src/pool.rs:260-275`<br>`ui/e2e/global.setup.ts:4-17`<br>`ui/e2e/smoke.spec.ts:3`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:381` | — |
| F009 · Dual-target HTTP, GraphQL, MCP and browser conformance harness | 1 | 🔄 Partial | `crates/server/tests/surface_parity.rs:160-181`<br>`ui/e2e/conformance.spec.ts:5-64`<br>`ui/playwright.config.ts:9-16`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:279,1476` | The harness targets the current isolated server. Matched authenticated runs against the tag across four transports are absent. |
| F010 · Record fixed legacy HTTP requests and responses | 1 | 🔄 Partial | `docs/status/reference/issue.json:1-39`<br>`scripts/capture-reference-issue.mts:125-194`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:300` | Only one stored reference fixture under docs/status/reference. The plan requires 307 routes including denial and conflict responses. |
| F011 · Capture every reference page in both themes | 1 | 🔄 Partial | `ui/e2e/accessibility.spec.ts:58-70`<br>`ui/playwright.config.ts:18-23`<br>`docs/desktop-plan.md:55`<br>`git ls-files docs/screenshots → 14 files, 0 under reference/`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:321` | 14 tracked screenshots, zero in screenshots/reference. The 99-page two-theme baseline is missing. |
| F012 · Validate status coverage and generated contracts in CI | 1 | ✅ Done | `.github/workflows/desktop.yml:20-31`<br>`scripts/check-contract-drift.mts:12-39`<br>`sdk/operation-cases.ts:1-128`<br>`sdk/operations.test.ts:5-71`<br>`crates/server/tests/openapi_contract.rs:72-102`<br>`bun run contracts:check → exit 0, UI and SDK match fresh export`<br>**Source** `docs/desktop-plan.md:46` · `docs/status/IMPLEMENTATION_PLAN.md:360` | — |

### Phase 2 · Technical trials

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F013 · Prove sign-in, list, create, move and MCP through the actual shell | 2 | ❓ Unknown | `crates/desktop/src/lib.rs:960-987`<br>`ui/e2e/smoke.spec.ts:3`<br>`crates/server/tests/surface_parity.rs:181`<br>`scripts/desktop-smoke.mts:24-36`<br>**Source** `docs/desktop-plan.md:59` | Browser, service and health checks are separate. No packaged shell sign-in through MCP transcript was found. |
| F014 · Concurrent application and agent edits | 2 | ✅ Done | `crates/server/tests/hardening.rs:25-29,75,100`<br>`crates/services/src/issues.rs:1164-1178`<br>`crates/services/src/knowledge.rs:579-608,618-664`<br>`crates/server/tests/knowledge_contract.rs:268-306`<br>`crates/domain/src/error.rs:72-98`<br>`cargo test -p verk-server --test knowledge_contract → 2 passed`<br>**Source** `docs/desktop-plan.md:59` · `docs/decisions/0029-personal-postgres.md:13` | — |
| F015 · Windows parser and ranked 100k-issue search | 2 | ✅ Done | `crates/domain/src/search.rs:19-75`<br>`crates/services/src/views_search.rs:967-981,1053,1168`<br>`crates/server/tests/perf_budget.rs:126-238`<br>`Windows PostgreSQL 16 scale run → 100,000 issues, correct title ranking, search p95 18 ms`<br>**Source** `docs/desktop-plan.md:59` · `docs/status/IMPLEMENTATION_PLAN.md:547` | — |
| F016 · WebView and browser passkey registration and login | 2 | 🔄 Partial | `crates/server/src/route_catalog.rs:394-403`<br>`crates/services/src/passkeys.rs:116,204,376,481`<br>`crates/desktop/src/lib.rs:647`<br>`crates/server/src/setup.rs:150-155`<br>`ui/src/App.tsx:114-119`<br>**Source** `docs/desktop-plan.md:59` · `docs/status/IMPLEMENTATION_PLAN.md:410,428,469,2475` | Handoff and browser ceremonies exist in test mode. Personal mode blocks the routes. No physical authenticator trial. |
| F017 · Live editing and convergence between two windows | 2 | ✅ Done | `crates/server/src/route_catalog.rs:353`<br>`crates/server/src/collab.rs:37-110`<br>`crates/services/src/knowledge.rs:1196,1242-1277`<br>`ui/src/lib/collaboration.ts:41-110`<br>`ui/e2e/knowledge.spec.ts:4-82`<br>`Playwright knowledge.spec.ts → 3 passed, including a lost update before server receipt`<br>**Source** `docs/desktop-plan.md:59` | — |
| F018 · SAML test IdP login and tamper rejection | 2 | 🔄 Partial | `crates/server/src/route_catalog.rs:370-372`<br>`crates/services/src/federated_auth.rs:97,191,476`<br>`crates/server/src/setup.rs:150-155`<br>**Source** `docs/desktop-plan.md:59` · `docs/status/IMPLEMENTATION_PLAN.md:505,1579,2475` | SAML handlers exist behind the personal auth deny rule. No current IdP success and tamper trial. |
| F019 · Clean Windows install, launch and uninstall trial | 2 | ❓ Unknown | `scripts/desktop-smoke.mts:24-32`<br>`scripts/installer-matrix.mts:1-21`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>**Source** `docs/desktop-plan.md:59` | The recorded checks cover helpers. A clean Windows installation, launch and uninstall log for HEAD could not be located. |
| F020 · First Vite page visual equivalence | 2 | 🔄 Partial | `ui/src/pages/AuthPages.tsx:153,314-319`<br>`ui/e2e/accessibility.spec.ts:58-70`<br>`ui/src/components/CloudGate.tsx:51`<br>`git ls-files docs/screenshots → 14 files, 0 under reference/`<br>**Source** `docs/desktop-plan.md:59` · `docs/status/IMPLEMENTATION_PLAN.md:567` | Accessibility coverage exists. No reference images or approved visual differences for both themes and the new setup page. |
| F021 · Large list, board and activity stress trial | 2 | 🔄 Partial | `crates/server/tests/perf_budget.rs:126-238`<br>`ui/src/pages/IssuesPage.tsx:183,907,1105`<br>`PostgreSQL 16 scale run → list p95 21 ms, board query p95 16 ms`<br>**Source** `docs/desktop-plan.md:59` · `docs/status/IMPLEMENTATION_PLAN.md:527` | The 100k-issue and million-activity database run passed. Native WebView rendering and activity navigation at this scale remain unmeasured. |

### Phase 3 · Core infrastructure

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F022 · Six-crate Rust workspace and Windows/Linux check definitions | 3 | ✅ Done | `Cargo.toml:1-14`<br>`.github/workflows/desktop.yml:127-163,178-208`<br>**Source** `docs/desktop-plan.md:78` | — |
| F023 · PostgreSQL 16+ direct connection, TLS, notification probe and checksummed schema bootstrap | 3 | ✅ Done | `crates/db/src/pool.rs:11-16,33-66,135-169,180-217`<br>`crates/db/tests/migration_upgrade.rs:3-73`<br>`crates/db/postgres/0001_initial.sql:1-16`<br>**Source** `docs/cloud.md:13` · `docs/decisions/0029-personal-postgres.md:7` | — |
| F024 · Full equivalence with the old schema | 3 | ✅ Done | `scripts/compare-schema.mts:50-95,149-202`<br>`scripts/compare-postgres.mts:17-118`<br>`crates/db/tests/migration_upgrade.rs:3-63`<br>`crates/db/tests/phase3_db.rs:14,359`<br>`bun scripts/compare-postgres.mts → 139 models, 1,374 defaults, 341 indexes, 263 relations, 46 enums, 4 raw checks, 10 probes`<br>**Source** `docs/desktop-plan.md:78` · `docs/status/IMPLEMENTATION_PLAN.md:593` | — |
| F025 · Empty install, owner bootstrap, storage authorization and first-team onboarding | 3 | ✅ Done | `crates/services/src/cloud.rs:141-189,213-252`<br>`crates/server/src/setup.rs:105-118,228-249`<br>`ui/src/components/CloudGate.tsx:51-81,170-181`<br>`ui/src/pages/AuthPages.tsx:427-454`<br>`crates/db/postgres/0001_initial.sql:20`<br>**Source** `docs/cloud.md:3` · `docs/cloud.md:5` | — |
| F026 · PostgreSQL transaction commit, rollback, cancellation and row locking | 3 | ✅ Done | `crates/db/src/pool.rs:79-99,290-318`<br>`crates/db/tests/phase3_db.rs:329,549`<br>`crates/services/src/issues.rs:1164-1178`<br>**Source** `docs/cloud.md:19` · `docs/decisions/0029-personal-postgres.md:13` | — |
| F027 · Reject stale issue and document revisions already visible at read time | 3 | ✅ Done | `crates/server/src/rest.rs:509-549,1243-1263`<br>`crates/services/src/issues.rs:1164-1178`<br>`crates/services/src/knowledge.rs:542-547,592-607`<br>`crates/server/src/extractors.rs:135`<br>`crates/domain/src/error.rs:72-98`<br>**Source** `docs/desktop-plan.md:82` | — |
| F028 · Open and close workflow history on issue transitions | 3 | ✅ Done | `crates/db/src/triggers.rs:10`<br>`crates/services/src/issues.rs:818,1404`<br>`crates/services/src/agents.rs:165`<br>`crates/db/postgres/0001_initial.sql:1852`<br>**Source** `docs/desktop-plan.md:83` | — |
| F029 · Record cycle membership, scope and estimate changes | 3 | ✅ Done | `crates/db/src/triggers.rs:188`<br>`crates/services/src/issues.rs:844,1432,1571`<br>`crates/services/src/agents.rs:180`<br>`crates/db/postgres/0001_initial.sql:1542`<br>**Source** `docs/desktop-plan.md:84` | — |
| F030 · Reset issue triage clock at queue boundaries | 3 | ✅ Done | `crates/db/src/triggers.rs:460`<br>`crates/services/src/issues.rs:1267`<br>`crates/db/tests/phase3_db.rs:355`<br>`crates/db/postgres/0001_initial.sql:459`<br>**Source** `docs/desktop-plan.md:85` | — |
| F031 · Group notifications by thread | 3 | ✅ Done | `crates/db/src/triggers.rs:486`<br>`crates/services/src/customers_inbox.rs:1114-1142`<br>`crates/db/tests/phase3_db.rs:355`<br>`crates/db/postgres/0001_initial.sql:591`<br>**Source** `docs/desktop-plan.md:86` | — |
| F032 · Revoke progress links on target archival or deletion | 3 | ✅ Done | `crates/db/src/triggers.rs:520`<br>`crates/services/src/issues.rs:1565,1615`<br>`crates/services/src/planning.rs:487-512`<br>`crates/services/src/customers_inbox.rs:298-325`<br>`crates/db/postgres/0001_initial.sql:910`<br>**Source** `docs/desktop-plan.md:87` | — |
| F033 · Maintain and repair the FTS projection | 3 | ✅ Done | `crates/db/src/triggers.rs:572,604`<br>`crates/services/src/views_search.rs:1327,1349,1411,1936`<br>`crates/services/src/jobs.rs:608`<br>`crates/db/postgres/0001_initial.sql:4076`<br>**Source** `docs/desktop-plan.md:88` | — |
| F034 · Domain errors, HTTP translation, structured logging and data folders | 3 | ✅ Done | `crates/domain/src/error.rs:72-98`<br>`crates/server/src/extractors.rs:14-33`<br>`crates/server/src/lib.rs:50-61`<br>`crates/services/src/config.rs:1-45`<br>`crates/desktop/src/lib.rs:940-956`<br>**Source** `docs/desktop-plan.md:78` · `docs/desktop-plan.md:90` | — |
| F035 · Google desktop sign-in with PKCE, verified owner, session and disconnect | 3 | ✅ Done | `ui/src/components/CloudGate.tsx:65-104`<br>`crates/server/src/setup.rs:190-217,228-267`<br>`crates/services/src/google.rs:47-125`<br>`crates/services/src/cloud.rs:129-160,234-264`<br>`crates/services/src/auth.rs:269,316`<br>`crates/db/postgres/0001_initial.sql:36`<br>**Source** `docs/cloud.md:41` · `docs/cloud.md:6` | — |
| F036 · Drive app-data key retrieval, device vault, temporary session and offline key export or recovery | 3 | ✅ Done | `crates/services/src/google.rs:155-211`<br>`crates/services/src/cloud.rs:25-58,191-211,253-266`<br>`ui/src/components/Infrastructure.tsx:18-23,38-45`<br>`crates/desktop/src/lib.rs:780-814`<br>`crates/services/src/google.rs:211-233`<br>**Source** `docs/cloud.md:21` · `docs/cloud.md:9` | — |
| F037 · Self-service password reset | 3 | 🔄 Partial | `crates/server/src/route_catalog.rs:129-133,335-336`<br>`crates/services/src/oauth_and_privacy.rs:530-592`<br>`crates/services/src/delivery.rs:53`<br>`ui/src/App.tsx:116-119`<br>`crates/server/src/setup.rs:150-155`<br>`crates/services/src/auth.rs:64,150,208,837`<br>`crates/services/src/identity_extra.rs:25,52,95`<br>`ui/src/pages/SettingsHubPage.tsx:984-993`<br>**Source** `docs/desktop-plan.md:78` · `docs/cloud.md:3` · `docs/process/ship-plan.md:144` | Password registration, TOTP and reset paths remain for historical or test clients. Personal mode redirects login and reset pages, hides TOTP and forbids password APIs. No real relay recovery trial. |
| F038 · Issue, authenticate and revoke scoped API keys | 3 | ✅ Done | `crates/server/src/route_catalog.rs:239-240`<br>`crates/server/src/rest.rs:1619-1644`<br>`crates/services/src/auth.rs:365,635,725`<br>`ui/src/pages/SettingsHubPage.tsx:490`<br>`crates/db/postgres/0001_initial.sql:702`<br>**Source** `docs/desktop-plan.md:91` | — |
| F039 · OAuth registration, authorization, PKCE exchange and revocation API | 3 | ✅ Done | `crates/server/src/route_catalog.rs:325,331-333,361-368`<br>`crates/services/src/identity_extra.rs:108`<br>`crates/services/src/oauth_and_privacy.rs:112,196,314,437,512`<br>`ui/src/pages/OAuthAuthorizePage.tsx:87`<br>`crates/db/postgres/0001_initial.sql:1439`<br>**Source** `docs/desktop-plan.md:91` | — |
| F040 · Role and project-scoped guest checks at the team boundary | 3 | ✅ Done | `crates/server/src/extractors.rs:109-134`<br>`crates/services/src/auth.rs:526,604`<br>`crates/services/src/teams.rs:1009`<br>`crates/services/src/team_access.rs:34,68`<br>`crates/db/postgres/0001_initial.sql:281`<br>**Source** `docs/desktop-plan.md:91` | — |
| F041 · Service account creation, listing, modification, revocation and scope checks | 3 | ✅ Done | `crates/server/src/route_catalog.rs:250-251`<br>`crates/server/src/rest.rs:1763-1856`<br>`crates/services/src/agents.rs:632,723,799,871`<br>`crates/services/src/auth.rs:365-395`<br>`crates/server/tests/authorization_matrix.rs:71`<br>`crates/db/postgres/0001_initial.sql:166`<br>**Source** `docs/desktop-plan.md:91` | — |
| F042 · Ordered search, webhook, notification and automation dispatch with effect suppression | 3 | ✅ Done | `crates/services/src/events.rs:108,156,219-230,266-289`<br>`crates/services/src/issues.rs:576-591`<br>`crates/db/postgres/0001_initial.sql:1642`<br>**Source** `docs/desktop-plan.md:92` | — |
| F043 · Validate jobs, claim due work, hold, release, retry and report outcomes | 3 | ✅ Done | `crates/services/src/jobs.rs:90,289-331,347,369,396-421,486-505`<br>`crates/server/src/lib.rs:103-139`<br>`crates/db/postgres/0001_initial.sql:1692`<br>**Source** `docs/desktop-plan.md:93` · `docs/decisions/0029-personal-postgres.md:13` | — |
| F044 · Restart catch-up, recurring scheduling and exactly-once effects | 3 | 🔄 Partial | `crates/services/src/jobs.rs:289-331,424-443,989-1021`<br>`crates/server/src/lib.rs:103-139`<br>`crates/services/src/workflow.rs:781-902`<br>`crates/services/tests/jobs_contract.rs:765-807`<br>**Source** `docs/desktop-plan.md:93` · `docs/cloud.md:19` · `docs/status/IMPLEMENTATION_PLAN.md:675,693,974` | Scheduled rules now catch up in batches of 32 intervals with atomic receipts. Process-kill tests across all 17 job effects and ambiguous external delivery reconciliation remain open. |
| F045 · Repair or remove individual search documents on queued work | 3 | ✅ Done | `crates/services/src/jobs.rs:608-621`<br>`crates/services/src/views_search.rs:1936-1978`<br>`crates/services/tests/jobs_contract.rs:139`<br>`crates/db/postgres/0001_initial.sql:1670`<br>**Source** `docs/desktop-plan.md:93` | — |
| F046 · Execute configured document embeddings and skip disabled providers | 3 | ✅ Done | `crates/services/src/jobs.rs:622-648`<br>`crates/services/src/embeddings.rs:87,145,165`<br>`crates/services/tests/jobs_contract.rs:211`<br>**Source** `docs/desktop-plan.md:93` | — |
| F047 · Fan out queued team embeddings and deduplicate by model and content | 3 | ✅ Done | `crates/services/src/jobs.rs:649-662,751-810`<br>`crates/services/tests/jobs_contract.rs:301`<br>`crates/db/postgres/0001_initial.sql:1670`<br>**Source** `docs/desktop-plan.md:93` | — |
| F048 · Process queued review reminders once per recipient and day | 3 | ✅ Done | `crates/services/src/jobs.rs:663-672`<br>`crates/services/src/knowledge_extra.rs:326-357`<br>`crates/services/tests/jobs_contract.rs:416`<br>`crates/db/postgres/0001_initial.sql:834`<br>**Source** `docs/desktop-plan.md:93` | — |
| F049 · Record queued knowledge staleness by due period | 3 | ✅ Done | `crates/services/src/jobs.rs:673-686`<br>`crates/services/src/knowledge.rs:1117-1148`<br>`crates/services/tests/jobs_contract.rs:482`<br>`crates/db/postgres/0001_initial.sql:787`<br>**Source** `docs/desktop-plan.md:93` | — |
| F050 · Compact autosaves while protecting current and referenced revisions | 3 | ✅ Done | `crates/services/src/jobs.rs:687-701`<br>`crates/services/src/knowledge_extra.rs:442-470`<br>`crates/services/tests/jobs_contract.rs:514`<br>`crates/db/postgres/0001_initial.sql:817`<br>**Source** `docs/desktop-plan.md:93` | — |
| F051 · Private S3 object staging, 25 MiB limit, digest verification, retrieval and deferred deletion | 3 | ✅ Done | `crates/server/src/route_catalog.rs:285-290`<br>`crates/server/src/rest.rs:2110-2140,2213`<br>`crates/services/src/storage.rs:77-116,159-224,233`<br>`ui/src/pages/IssuesPage.tsx:512,1611`<br>`crates/server/src/lib.rs:217`<br>`crates/db/postgres/0001_initial.sql:4091`<br>**Source** `docs/cloud.md:17` | — |
| F052 · Confine new file writes to the storage root | 3 | ✅ Done | `crates/services/src/storage.rs:140-168`<br>`crates/services/tests/offline_recovery.rs:2-12`<br>**Source** `docs/cloud.md:17` | — |
| F053 · Loopback host, fixed port and strict origin validation | 3 | ✅ Done | `crates/server/src/setup.rs:121-144`<br>`crates/server/src/lib.rs:67-85`<br>`crates/server/src/middleware.rs:8-83`<br>`crates/cli/src/main.rs:108-118`<br>`crates/desktop/src/lib.rs:960`<br>`crates/server/src/middleware.rs:88-145`<br>**Source** `docs/desktop-plan.md:78` · `docs/desktop-plan.md:95` | — |
| F054 · CSP, native permissions and request throttling | 3 | 🔄 Partial | `crates/desktop/tauri.conf.json:26`<br>`crates/desktop/capabilities/workspace.json:1-19`<br>`crates/server/src/rate_limit.rs:14-47`<br>`crates/server/src/rest_completion.rs:780-792`<br>`crates/server/src/lib.rs:50-63`<br>**Source** `docs/desktop-plan.md:78` · `docs/status/IMPLEMENTATION_PLAN.md:634,654,732,894` · `docs/desktop-plan.md:95` | CSP, grants and selected endpoint limits exist. A packaged least-privilege review and uniform public endpoint throttling remain unverified. |
| F055 · Encrypt integration secrets and persist the key in OS credentials | 3 | ✅ Done | `crates/services/src/secrets.rs:47,155,174`<br>`crates/services/src/cloud.rs:25-44,209-231,253-265`<br>`crates/services/src/identity_extra.rs:151-194`<br>`crates/db/postgres/0001_initial.sql:148`<br>`crates/services/src/secrets.rs:205-230`<br>`Windows cold-process credential test → parent and child passed`<br>**Source** `docs/cloud.md:9` · `docs/desktop-plan.md:95` | — |
| F056 · Generate OpenAPI operations, parameters and responses for catalog routes | 3 | ✅ Done | `crates/server/src/route_catalog.rs:121-125`<br>`crates/server/src/openapi.rs:162-200,241-269`<br>`crates/server/tests/openapi_contract.rs:30,47,110`<br>**Source** `docs/desktop-plan.md:96` | — |
| F057 · Generate identical UI and SDK declarations for selected Rust contracts | 3 | ✅ Done | `crates/cli/src/main.rs:188-214,269-325`<br>`crates/cli/tests/export_types.rs:34,61`<br>`ui/src/lib/generated-types.ts:1`<br>`sdk/generated-types.ts:1`<br>`git diff --no-index --exit-code --quiet ui/src/lib/generated-types.ts sdk/generated-types.ts → 0`<br>**Source** `docs/desktop-plan.md:96` | — |

### Phase 4 · Twelve functional areas

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F058 · 1 · Workspace detail, team directory, invites, acceptance and member administration API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:137-143,150-151`<br>`crates/server/src/rest_phase4.rs:65-122,166-231`<br>`crates/services/src/phase4_areas1_4.rs:254,291,411,600,716,815`<br>`crates/db/postgres/0001_initial.sql:133`<br>**Source** `docs/desktop-plan.md:106` | — |
| F059 · 1 · Create, inspect, change, leave and delete teams | 4 | ✅ Done | `crates/server/src/route_catalog.rs:144-146`<br>`crates/server/src/rest.rs:302-339`<br>`crates/services/src/teams.rs:146,378,554`<br>`crates/services/src/phase4_areas1_4.rs:193,229`<br>`ui/src/pages/AuthPages.tsx:442`<br>`crates/db/postgres/0001_initial.sql:225`<br>**Source** `docs/desktop-plan.md:106` | — |
| F060 · 1 · Team invite, resend, revoke, join, member role and removal APIs | 4 | ✅ Done | `crates/server/src/route_catalog.rs:147-149,174-177`<br>`crates/services/src/teams.rs:632,793,870,945`<br>`crates/services/src/phase4_areas1_4.rs:18,132`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:147-167`<br>`crates/db/postgres/0001_initial.sql:293`<br>**Source** `docs/desktop-plan.md:106` | — |
| F061 · 1 · Read and save member preferences | 4 | ✅ Done | `crates/server/src/route_catalog.rs:178`<br>`crates/server/src/rest.rs:432-454`<br>`crates/services/src/teams.rs:1082,1111`<br>`crates/db/postgres/0001_initial.sql:89`<br>**Source** `docs/desktop-plan.md:106` | — |
| F062 · 1 · Workspace and team admin screens | 4 | ✅ Done | `ui/src/App.tsx:113,191`<br>`ui/src/components/WorkspaceDirectory.tsx:35,165`<br>`ui/src/pages/SettingsHubPage.tsx:140,274,852`<br>`crates/server/src/route_catalog.rs:150-151,175`<br>`crates/services/src/team_access.rs:94,124`<br>`crates/services/src/phase4_areas1_4.rs:716,815`<br>`crates/db/postgres/0001_initial.sql:121`<br>**Source** `docs/desktop-plan.md:106` · `docs/status/IMPLEMENTATION_PLAN.md:2411` | — |
| F063 · 2 · List, inspect, create and edit issues with priority, status and filters | 4 | ✅ Done | `ui/src/App.tsx:150-151`<br>`ui/src/pages/IssuesPage.tsx:183,193,363,378`<br>`crates/server/src/route_catalog.rs:179-180`<br>`crates/server/src/rest.rs:463-509`<br>`crates/services/src/issues.rs:350,409,576,898`<br>`crates/db/postgres/0001_initial.sql:459`<br>**Source** `docs/desktop-plan.md:107` | — |
| F064 · 2 · Drag board cards and re-pair workflow state with revision | 4 | ✅ Done | `ui/src/pages/IssuesPage.tsx:400-407,555,1105`<br>`crates/server/src/rest.rs:509-545`<br>`crates/services/src/issues.rs:871-898,1164-1178,1404`<br>`crates/db/postgres/0001_initial.sql:331`<br>**Source** `docs/desktop-plan.md:107` | — |
| F065 · 2 · Bulk updates and cross-team transfer API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:294-295`<br>`crates/services/src/issues_extra.rs:11,67`<br>`ui/src/pages/IssuesPage.tsx:466`<br>`crates/db/postgres/0001_initial.sql:459`<br>**Source** `docs/desktop-plan.md:107` | — |
| F066 · 2 · Archive, restore, soft-delete and recover issues through the API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:180-181,300-301`<br>`crates/services/src/issues.rs:1500,1599,1686`<br>`crates/services/src/issues_extra.rs:220,255`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:454-459`<br>`crates/db/postgres/0001_initial.sql:691`<br>**Source** `docs/desktop-plan.md:107` | — |
| F067 · 2 · Issue comments, edits, reactions, resolution and deletion API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:182-183,302-303`<br>`crates/services/src/issues.rs:1765,1815,1899`<br>`crates/services/src/issues_extra.rs:265,300,321`<br>`ui/src/pages/IssuesPage.tsx:1505,1524`<br>`crates/db/postgres/0001_initial.sql:543`<br>**Source** `docs/desktop-plan.md:107` | — |
| F068 · 2 · Issue activity and team label list, create and edit | 4 | ✅ Done | `crates/server/src/route_catalog.rs:186-187,304`<br>`crates/services/src/issues.rs:1942,1972,2225`<br>`crates/services/src/issues_extra.rs:345`<br>`ui/src/pages/SettingsHubPage.tsx:131,204`<br>`crates/db/postgres/0001_initial.sql:776`<br>`crates/db/postgres/0001_initial.sql:378`<br>**Source** `docs/desktop-plan.md:107` | — |
| F069 · 2 · Sub-issue listing and relation create, list and remove API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:153,155,184`<br>`crates/services/src/issues.rs:2012,2053`<br>`crates/services/src/phase4_areas1_4.rs:898,934`<br>`ui/src/components/IssueHierarchy.tsx:7-30`<br>`crates/db/postgres/0001_initial.sql:515`<br>**Source** `docs/desktop-plan.md:107` | — |
| F070 · 2 · Upload, list and remove attachment records | 4 | ✅ Done | `crates/server/src/route_catalog.rs:156,185,285-290`<br>`crates/server/src/rest.rs:2110,2213`<br>`crates/services/src/issues.rs:2089,2191`<br>`crates/services/src/phase4_areas1_4.rs:964`<br>`ui/src/pages/IssuesPage.tsx:512,1568,1611`<br>`crates/db/postgres/0001_initial.sql:551`<br>**Source** `docs/desktop-plan.md:107` | — |
| F071 · 2 · Reusable issue templates and drafts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:157-158,188,305`<br>`crates/services/src/issues.rs:2263,2304`<br>`crates/services/src/phase4_areas1_4.rs:998,1025`<br>`crates/services/src/issues_extra.rs:396,427`<br>`ui/src/components/IssueComposer.tsx:19-52`<br>`ui/src/pages/IssuesPage.tsx:788`<br>`crates/db/postgres/0001_initial.sql:1350`<br>`crates/db/postgres/0001_initial.sql:760`<br>**Source** `docs/desktop-plan.md:107` · `docs/status/IMPLEMENTATION_PROGRESS.md:14` · `docs/status/IMPLEMENTATION_PLAN.md:1637` | — |
| F072 · 2 · Schedule a reminder job and deliver an inbox notification | 4 | ✅ Done | `crates/server/src/route_catalog.rs:154`<br>`crates/services/src/schedules.rs:144,356-408`<br>`crates/services/src/jobs.rs:572`<br>`ui/src/components/IssueSchedule.tsx:29-51`<br>`ui/src/pages/IssuesPage.tsx:1377`<br>`crates/db/postgres/0001_initial.sql:1902`<br>**Source** `docs/desktop-plan.md:107` | — |
| F073 · 2 · Repeat an issue on schedule | 4 | ✅ Done | `crates/server/src/route_catalog.rs:154`<br>`crates/services/src/schedules.rs:144,356,451-469,503`<br>`crates/services/src/jobs.rs:572`<br>`ui/src/components/IssueSchedule.tsx:29-51`<br>`crates/db/postgres/0001_initial.sql:1913`<br>**Source** `docs/desktop-plan.md:107` | — |
| F074 · 2 · Watchers, link management and live presence | 4 | ✅ Done | `crates/server/src/route_catalog.rs:296-299`<br>`crates/services/src/issues_extra.rs:464,551,582,609,637,708`<br>`ui/src/components/IssueCollaboration.tsx:26-49`<br>`ui/src/pages/IssuesPage.tsx:1387`<br>`crates/db/postgres/0001_initial.sql:1087`<br>`crates/db/postgres/0001_initial.sql:567`<br>**Source** `docs/desktop-plan.md:107` · `docs/status/IMPLEMENTATION_PLAN.md:1673` | — |
| F075 · 2 · Large collections, keyboard commands and composer depth | 4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:183,788,907,1105`<br>`ui/src/components/IssueComposer.tsx:19-52`<br>`ui/src/lib/shortcuts.ts:5-29`<br>`crates/services/src/issues.rs:292-319`<br>`crates/server/tests/perf_budget.rs:89-122`<br>`ui/src/pages/IssuesPage.tsx:239-285`<br>`ui/e2e/workspace.spec.ts:206-225`<br>**Source** `docs/desktop-plan.md:107` · `docs/status/IMPLEMENTATION_PLAN.md:1750,1768` | The detail panel crosses adjacent pages using buttons and keyboard handlers. Nested filters, list-focus paging and native rendering at scale still need qualification. |
| F076 · 3 · Create, edit, order and retire workflow states with issue reassignment | 4 | ✅ Done | `crates/server/src/route_catalog.rs:159,189-190`<br>`crates/services/src/workflow.rs:42,97`<br>`crates/services/src/phase4_areas1_4.rs:1072,1144`<br>`ui/src/pages/SettingsHubPage.tsx:124,191`<br>`crates/db/postgres/0001_initial.sql:331`<br>**Source** `docs/desktop-plan.md:108` | — |
| F077 · 3 · Display triage queue and decide an issue | 4 | ✅ Done | `crates/server/src/route_catalog.rs:192-193`<br>`crates/server/src/rest.rs:822,834`<br>`crates/services/src/workflow.rs:258,278`<br>`crates/services/src/triage.rs:140`<br>`ui/src/pages/TriageAndInboxPages.tsx:44-61`<br>`crates/db/postgres/0001_initial.sql:459`<br>**Source** `docs/desktop-plan.md:108` | — |
| F078 · 3 · Manage and apply triage rules | 4 | ✅ Done | `crates/server/src/route_catalog.rs:160,410-412`<br>`crates/services/src/phase4_areas1_4.rs:1189,1219`<br>`crates/services/src/phase4_completion.rs:16,137,157,199`<br>`crates/server/src/rest_completion.rs:343-384`<br>`crates/db/postgres/0001_initial.sql:1094`<br>**Source** `docs/desktop-plan.md:108` | — |
| F079 · 3 · Validate, list, add, edit and delete automations | 4 | ✅ Done | `crates/server/src/route_catalog.rs:197-198`<br>`crates/server/src/rest.rs:856-910`<br>`crates/services/src/workflow.rs:440,484,535,637`<br>`ui/src/components/AutomationEditor.tsx:146-168`<br>`ui/src/pages/SettingsHubPage.tsx:922`<br>`crates/db/postgres/0001_initial.sql:1375`<br>**Source** `docs/desktop-plan.md:108` | — |
| F080 · 3 · Event-driven and scheduled rule execution | 4 | ✅ Done | `crates/services/src/events.rs:283`<br>`crates/services/src/jobs.rs:603,989`<br>`crates/services/src/workflow.rs:658,781,899`<br>`crates/db/postgres/0001_initial.sql:1394`<br>**Source** `docs/desktop-plan.md:108` | — |
| F081 · 4 · Stored filters, layout validation, view CRUD and owner enforcement | 4 | ✅ Done | `crates/server/src/route_catalog.rs:199-200`<br>`crates/services/src/views_search.rs:30,231,285,386`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:56,115,133`<br>`crates/db/postgres/0001_initial.sql:619`<br>**Source** `docs/desktop-plan.md:109` | — |
| F082 · 4 · Toggle, file and reorder favorites via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:201`<br>`crates/server/src/rest.rs:963-1019`<br>`crates/services/src/views_search.rs:541,617,646`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:64-95`<br>`crates/db/postgres/0001_initial.sql:1297`<br>**Source** `docs/desktop-plan.md:109` | — |
| F083 · 4 · Paginate personal issues including comment activity | 4 | ✅ Done | `crates/server/src/route_catalog.rs:161-162`<br>`crates/services/src/views_search.rs:726,756,774`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:442,472,505`<br>`crates/db/postgres/0001_initial.sql:2164`<br>**Source** `docs/desktop-plan.md:109` | — |
| F084 · 4 · Personal navigation and view editing | 4 | ✅ Done | `ui/src/App.tsx:180-182`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:41-95,115-133`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:442-505`<br>`crates/server/src/route_catalog.rs:161-162,199-201`<br>`crates/services/src/views_search.rs:285,617,726`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:1711,1732` | — |
| F085 · 4 · Team-scoped search, filter before limit, index health and rebuild | 4 | ✅ Done | `crates/server/src/route_catalog.rs:163,202`<br>`crates/server/src/rest.rs:1021`<br>`crates/services/src/views_search.rs:937,1058,1168,1360,1585`<br>`ui/src/pages/PlanningAndOpsPages.tsx:45`<br>`crates/db/postgres/0001_initial.sql:4076`<br>**Source** `docs/desktop-plan.md:109` | — |
| F086 · 5 · Create and list cycles, read history, activate, pause, resume and advance | 4 | ✅ Done | `crates/server/src/route_catalog.rs:203,205,306-309`<br>`crates/services/src/planning.rs:12,44,110`<br>`crates/services/src/planning_extra.rs:12,54,121`<br>`ui/src/pages/DocsAndCyclesPages.tsx:659-696`<br>`crates/db/postgres/0001_initial.sql:308`<br>**Source** `docs/desktop-plan.md:109` | — |
| F087 · 5 · Project creation, update, listing and archive | 4 | ✅ Done | `crates/server/src/route_catalog.rs:164,206-207`<br>`crates/services/src/planning.rs:163,211,304,487`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:62-98`<br>`crates/db/postgres/0001_initial.sql:415`<br>**Source** `docs/desktop-plan.md:109` | — |
| F088 · 5 · Add and read project milestones and status updates | 4 | ✅ Done | `crates/server/src/route_catalog.rs:310-311`<br>`crates/services/src/planning_extra.rs:293,316,368,437`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:98-111`<br>`crates/db/postgres/0001_initial.sql:447`<br>`crates/db/postgres/0001_initial.sql:739`<br>**Source** `docs/desktop-plan.md:109` | — |
| F089 · 5 · Create phases, evaluate requirements, transition and require override reasons | 4 | ✅ Done | `crates/server/src/route_catalog.rs:165-166,208,312-313`<br>`crates/services/src/planning.rs:565`<br>`crates/services/src/planning_extra.rs:478,522,626,756`<br>`ui/src/components/ProjectPhases.tsx:12-39`<br>`crates/db/postgres/0001_initial.sql:1200`<br>**Source** `docs/desktop-plan.md:109` | — |
| F090 · 5 · Workspace phase-template CRUD and transactional deep-copy instantiation | 4 | ✅ Done | `crates/server/src/route_catalog.rs:215-217`<br>`crates/services/src/phase_templates.rs:109,148,202,284,313`<br>`ui/src/components/ProjectPhases.tsx:12-39`<br>`crates/server/tests/planning_contract.rs:150`<br>`crates/db/postgres/0001_initial.sql:1273`<br>**Source** `docs/desktop-plan.md:109` · `docs/desktop-workflows.md:33` | — |
| F091 · 5 · Roadmap aggregation and dependency cycle checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:339-340`<br>`crates/services/src/portfolio_and_templates.rs:11,70,115`<br>`ui/src/pages/RoadmapPage.tsx:41-46`<br>`crates/db/postgres/0001_initial.sql:437`<br>**Source** `docs/desktop-plan.md:109` | — |
| F092 · 5 · Create and list initiatives and record initiative updates via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:209,341`<br>`crates/services/src/planning.rs:641,681`<br>`crates/services/src/portfolio_and_templates.rs:131,159`<br>`ui/src/App.tsx:167`<br>`crates/db/postgres/0001_initial.sql:346`<br>**Source** `docs/desktop-plan.md:109` | — |
| F093 · 5 · Release and pipeline creation, listing and release note posting | 4 | ✅ Done | `crates/server/src/route_catalog.rs:167,210,342`<br>`crates/services/src/planning.rs:729,769`<br>`crates/services/src/portfolio_and_templates.rs:228,261`<br>`crates/services/src/phase4_areas5_12.rs:109`<br>`ui/src/App.tsx:178`<br>`crates/db/postgres/0001_initial.sql:951`<br>`crates/db/postgres/0001_initial.sql:1011`<br>**Source** `docs/desktop-plan.md:109` | — |
| F094 · 5 · Full portfolio detail and release workflows | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:415-419`<br>`crates/services/src/phase4_completion.rs:431,605,757,805`<br>`crates/services/src/deployments.rs:31`<br>`ui/src/pages/PlanningAndOpsPages.tsx:162,326`<br>`crates/db/postgres/0001_initial.sql:1826`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:876,1456,1789` | Portfolio and deployment APIs exist. Cross-team timeline editing, Pulse distribution and a live CI-to-release rehearsal are missing. |
| F095 · 6 · Space and document access, creation, editing and archive | 4 | ✅ Done | `crates/server/src/route_catalog.rs:211-213`<br>`crates/services/src/knowledge.rs:136,207,315,375,507,722,781`<br>`crates/services/src/phase4_areas5_12.rs:208`<br>`ui/src/pages/DocsAndCyclesPages.tsx:121,136,198`<br>`crates/db/postgres/0001_initial.sql:787`<br>`crates/db/postgres/0001_initial.sql:1123`<br>**Source** `docs/desktop-plan.md:109` | — |
| F096 · 6 · Document comments, revisions and restore API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:168,316-317`<br>`crates/services/src/phase4_areas5_12.rs:153,179`<br>`crates/services/src/knowledge_extra.rs:9,44`<br>`ui/src/components/DocInspector.tsx:81-97`<br>`crates/db/postgres/0001_initial.sql:817`<br>`crates/db/postgres/0001_initial.sql:1110`<br>**Source** `docs/desktop-plan.md:109` | — |
| F097 · 6 · Request and decide document reviews under ACL and revision checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:318-319`<br>`crates/services/src/knowledge_extra.rs:78,168`<br>`crates/services/src/knowledge.rs:294`<br>`crates/server/tests/knowledge_contract.rs:20`<br>`crates/db/postgres/0001_initial.sql:834`<br>**Source** `docs/desktop-plan.md:109` | — |
| F098 · 6 · Issue, list, revoke and resolve public document links | 4 | ✅ Done | `crates/server/src/route_catalog.rs:214,320`<br>`crates/server/src/rest.rs:1309,1350,1370`<br>`crates/services/src/knowledge.rs:849,924,960`<br>`crates/services/src/knowledge_extra.rs:270`<br>`ui/src/pages/PublicSharePage.tsx:15`<br>`crates/db/postgres/0001_initial.sql:849`<br>**Source** `docs/desktop-plan.md:109` | — |
| F099 · 6 · Knowledge library, templates, grants and export | 4 | ✅ Done | `crates/server/src/route_catalog.rs:314-315,343,420-423`<br>`crates/services/src/phase4_completion.rs:957,994,1047,1126,1168,1192`<br>`crates/services/src/knowledge.rs:1296,1399`<br>`crates/services/src/portfolio_and_templates.rs:312,329`<br>`ui/src/components/DocInspector.tsx:73,116,165`<br>`ui/src/pages/DocsAndCyclesPages.tsx:257`<br>`crates/db/postgres/0001_initial.sql:2005`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:857,1828,2475` · `docs/status/IMPLEMENTATION_PLAN.md:2411` | — |
| F100 · 7 · Create customers and requests, archive customers and add contacts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:169,219-220,225`<br>`crates/services/src/customers_inbox.rs:244,298,326`<br>`crates/services/src/phase4_areas5_12.rs:234,264`<br>`ui/src/pages/CustomersPage.tsx:35-40`<br>`crates/db/postgres/0001_initial.sql:885`<br>**Source** `docs/desktop-plan.md:109` | — |
| F101 · 7 · Customer detail, contact changes, request revision and update history | 4 | ✅ Done | `crates/server/src/route_catalog.rs:221-225`<br>`crates/services/src/customers_inbox.rs:49,120,529,563,635`<br>`crates/services/src/phase4_areas5_12.rs:324,420`<br>`ui/src/pages/CustomersPage.tsx:40,260`<br>`crates/db/postgres/0001_initial.sql:896`<br>**Source** `docs/desktop-plan.md:109` | — |
| F102 · 7 · Issue customer progress links and resolve public progress API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:226,321`<br>`crates/services/src/customers_inbox.rs:975`<br>`crates/services/src/identity_extra.rs:228`<br>`ui/src/pages/CustomersPage.tsx:287`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:369-392`<br>`crates/db/postgres/0001_initial.sql:910`<br>**Source** `docs/desktop-plan.md:109` | — |
| F103 · 7 · Ask links and requester intake | 4 | ✅ Done | `crates/server/src/route_catalog.rs:227,277`<br>`crates/server/src/rest_inbound.rs:239-273`<br>`crates/services/src/customers_inbox.rs:1055`<br>`crates/services/src/webhooks_inbound.rs:341,366`<br>`crates/services/src/requests.rs:46`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:213-254`<br>`crates/db/postgres/0001_initial.sql:1469`<br>**Source** `docs/desktop-plan.md:109` | — |
| F104 · 7 · Browse and mark individual inbox items | 4 | ✅ Done | `crates/server/src/route_catalog.rs:228-234`<br>`crates/services/src/customers_inbox.rs:1155,1272,1283`<br>`ui/src/pages/TriageAndInboxPages.tsx:307-330`<br>`crates/db/postgres/0001_initial.sql:591`<br>**Source** `docs/desktop-plan.md:109` | — |
| F105 · 7 · Snooze, bulk inbox actions, channel preferences and delivery | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:229-232`<br>`crates/services/src/customers_inbox.rs:1283,1393,1497`<br>`crates/services/src/delivery.rs:115,151`<br>`ui/src/components/DeliveryPreferences.tsx:93`<br>`ui/src/components/InboxAlerts.tsx:106`<br>`ui/src/pages/TriageAndInboxPages.tsx:381`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:713,1093,1850` | Snooze, bulk reads, preferences and mail queue are present. Background push, bounce processing and live relay delivery remain unqualified. |
| F106 · 8 · Guest-scoped team analytics and flow metrics | 4 | ✅ Done | `crates/server/src/route_catalog.rs:235-236`<br>`crates/services/src/reporting.rs:211-223,581-587`<br>`ui/src/pages/PlanningAndOpsPages.tsx:665-672`<br>`crates/services/tests/reporting_contract.rs:85`<br>`crates/db/postgres/0001_initial.sql:459`<br>**Source** `docs/desktop-plan.md:109` | — |
| F107 · 8 · Historical snapshots, selectable windows and risk analysis | 4 | 🔄 Partial | `crates/services/src/reporting.rs:223,587,662`<br>`crates/server/src/rest.rs:1521-1554`<br>`ui/src/pages/PlanningAndOpsPages.tsx:640,665-672`<br>`crates/db/postgres/0001_initial.sql:634`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:1112` | Window parameters and snapshots exist. Historical backfill and cross-team capacity and dependency risk drilldowns are incomplete. |
| F108 · 8 · Persist reports, dashboards and widgets | 4 | ✅ Done | `crates/server/src/route_catalog.rs:170,329-330,424-428`<br>`crates/services/src/governance.rs:568,594,630,653`<br>`crates/services/src/dashboards.rs:72,123,157`<br>`ui/src/components/DashboardStudio.tsx:15-31`<br>`crates/db/postgres/0001_initial.sql:1602`<br>**Source** `docs/desktop-plan.md:109` | — |
| F109 · 8 · Issue CSV, audit listing and audit export API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:237-238,344`<br>`crates/services/src/reporting.rs:872,983`<br>`crates/services/src/portfolio_and_templates.rs:363`<br>`ui/src/components/OperationsConsole.tsx:46,244`<br>`crates/db/postgres/0001_initial.sql:1323`<br>**Source** `docs/desktop-plan.md:109` | — |
| F110 · 8 · Filterable audit evidence for every mutation | 4 | 🔄 Partial | `crates/services/src/reporting.rs:739,761,872`<br>`crates/services/src/teams.rs:12`<br>`crates/services/src/scim.rs:23`<br>`crates/services/src/phase4_areas5_12.rs:179-207`<br>`crates/db/postgres/0001_initial.sql:1323`<br>**Source** `docs/desktop-plan.md:109` · `docs/status/IMPLEMENTATION_PLAN.md:829,1032` | Filtered audit reads and selected mutation records exist. No exhaustive mutation-to-audit inventory or actor coverage test was found. |
| F111 · 9 · Claim, heartbeat, release and submit issue results under ownership checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:244-247`<br>`crates/server/src/rest.rs:1657-1731`<br>`crates/services/src/agents.rs:248,334,389,441`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:367-399`<br>`crates/db/postgres/0001_initial.sql:1512`<br>**Source** `docs/desktop-plan.md:110` | — |
| F112 · 9 · Persist and retrieve token-budgeted context manifests for supported targets | 4 | ✅ Done | `crates/server/src/route_catalog.rs:248-249`<br>`crates/services/src/agents.rs:909,1056,1149`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:399`<br>`crates/db/postgres/0001_initial.sql:1229`<br>**Source** `docs/desktop-plan.md:110` | — |
| F113 · 9 · Propose and review protected issue edits against a base revision | 4 | ✅ Done | `crates/server/src/route_catalog.rs:327-328`<br>`crates/services/src/governance.rs:253,358`<br>`crates/services/src/issues.rs:920`<br>`ui/src/components/ProposalReview.tsx:20-54`<br>`crates/db/postgres/0001_initial.sql:202`<br>**Source** `docs/desktop-plan.md:110` | — |
| F114 · 9 · Broader proposal targets, approvals and operator UX | 4 | ✅ Done | `crates/server/src/route_catalog.rs:327-328,430`<br>`crates/services/src/governance.rs:253,284-302,358,387,426-445`<br>`crates/services/src/phase4_completion.rs:1349,1384`<br>`ui/src/components/ProposalReview.tsx:20-54,181`<br>`crates/db/postgres/0001_initial.sql:202`<br>**Source** `docs/desktop-plan.md:110` · `docs/status/IMPLEMENTATION_PLAN.md:1072,1905,2475` · `docs/status/IMPLEMENTATION_PLAN.md:2411` | — |
| F115 · 9 · Serve and snapshot the shared authenticated GraphQL schema | 4 | ✅ Done | `crates/server/src/route_catalog.rs:292-293`<br>`crates/server/src/graphql.rs:520-550`<br>`crates/server/tests/graphql_contract.rs:51-56`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>**Source** `docs/desktop-plan.md:110` | — |
| F116 · 9 · Preserve Team and Linear GraphQL contracts | 4 | 🔄 Partial | `crates/server/src/linear_graphql.rs:204-330,421-453,756-819,977-1040,1163`<br>`crates/server/tests/inbound_and_mcp.rs:477-535`<br>`crates/server/src/route_catalog.rs:291-293`<br>`sdk/README.md:72-89`<br>`crates/server/src/graphql.rs:154,272,520`<br>**Source** `docs/desktop-plan.md:110` · `docs/status/IMPLEMENTATION_PLAN.md:1400` | Backward and forward paging are wired. Full legacy field and mutation replay and upstream client qualification remain open. |
| F117 · 9 · MCP JSON-RPC discovery, validated tool registry, core and read-only profiles | 4 | ✅ Done | `crates/server/src/route_catalog.rs:354-356`<br>`crates/server/src/mcp.rs:85,192,609,656,1325,1563,1609`<br>`crates/server/tests/mcp_contract.rs:95,119`<br>**Source** `docs/desktop-plan.md:110` | — |
| F118 · 9 · Agent card, machine-readable text, resources, templates and prompts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:126-128,357-358,369`<br>`crates/server/src/rest.rs:91,109`<br>`crates/server/src/mcp.rs:1213,1245,1384-1480`<br>`crates/server/src/rest_completion.rs:112-138`<br>`crates/services/src/skill_bundle.rs:16-36`<br>**Source** `docs/desktop-plan.md:110` | — |
| F119 · 9 · Cross-surface issue reads, writes, conflicts and MCP replay checks | 4 | ✅ Done | `crates/server/tests/surface_parity.rs:160-181,261,316`<br>`crates/server/src/rest.rs:509`<br>`crates/server/src/graphql.rs:311`<br>`crates/server/src/mcp.rs:706,757,1207`<br>`crates/services/src/agents.rs:514,556`<br>`crates/db/postgres/0001_initial.sql:665`<br>**Source** `docs/desktop-plan.md:110` | — |
| F120 · 9 · Preserve full legacy tool schemas, authorization and idempotency | 4 | 🔄 Partial | `crates/server/src/mcp.rs:706-813,883-908,1204`<br>`crates/services/src/agents.rs:514-638`<br>`crates/server/tests/inbound_and_mcp.rs:97-185`<br>`crates/server/tests/snapshots/mcp_contract.json:1-12`<br>**Source** `docs/desktop-plan.md:110` · `docs/status/IMPLEMENTATION_PLAN.md:1418` | New issue writes and replay pointers commit together. Other tools reserve before the write but can leave an ambiguous pending receipt until expiry. Legacy catalog and role denial replay remain open. |
| F121 · 9 · Preserve every domain fact, subscription and payload contract | 4 | 🔄 Partial | `crates/services/src/events.rs:16-68,156,219`<br>`crates/services/tests/event_inventory.rs:22,114`<br>`crates/services/src/integrations.rs:415-451`<br>`docs/parity.md:9-21`<br>**Source** `docs/desktop-plan.md:110` · `docs/webhooks.md:1` · `docs/status/IMPLEMENTATION_PLAN.md:993` | The inventory and dispatch paths exist. No current payload-by-payload replay of all 83 reference facts and 45 webhook events. |
| F122 · 10 · Automatic CSV mapping, validation, preview, atomic deduplicated issue import and checkpoint | 4 | ✅ Done | `crates/server/src/route_catalog.rs:252-253`<br>`crates/server/src/rest.rs:1857-1889`<br>`crates/services/src/import_export.rs:212,401,466,721,839`<br>`ui/src/components/DataTransfer.tsx:52-135`<br>`crates/db/postgres/0001_initial.sql:1713`<br>`crates/db/postgres/0001_initial.sql:1813`<br>**Source** `docs/desktop-plan.md:110` · `docs/desktop-workflows.md:5` | — |
| F123 · 10 · Persist, inspect, resume and reconcile import runs | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:254-257,451-452`<br>`crates/services/src/import_export/linear.rs:222,410,459,651,801`<br>`crates/services/src/github/reporting.rs:444-568`<br>`crates/server/tests/github_desktop_contract.rs:1060-1125`<br>`ui/src/components/DataTransfer.tsx:469-477`<br>`ui/src/components/GitHubIntegrationPanel.tsx:620-631`<br>`github_desktop_contract → concurrent runs created one issue`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/github-desktop-plan.md:155` · `docs/status/IMPLEMENTATION_PLAN.md:1247,1922` | Linear has persisted runs and checkpoints. GitHub now commits each issue, event and source mapping together and preserves local edits on retry. A durable GitHub run history with page-level resume remains open. |
| F124 · 10 · Live Linear migration of identities, identifiers, graph, history and files | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:255-257`<br>`crates/services/src/import_export/linear.rs:279,287,462,503,547,651`<br>`crates/services/src/import_export/linear_media.rs:21,160,194`<br>`crates/services/src/import_export/issues.graphql:1-9`<br>`docs/desktop-workflows.md:19-25`<br>**Source** `docs/desktop-plan.md:110` · `docs/desktop-workflows.md:19` · `docs/status/IMPLEMENTATION_PLAN.md:1284,1922` | Issue pages, parent reconciliation and inline media exist. Full identities, comments, project graph, custom states and historical assets require migration and comparison. |
| F125 · 10 · Portable Linear export, retrieval and cleanup | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:345-352`<br>`crates/services/src/import_export/archive.rs:88,150`<br>`crates/services/src/import_export/restore.rs:34,109,138`<br>`crates/services/src/import_export.rs:984,1024`<br>`ui/src/components/DataTransfer.tsx:52`<br>`crates/db/postgres/0001_initial.sql:1933`<br>`crates/services/src/import_export/archive.rs:272-294`<br>`crates/services/tests/import_export_contract.rs:407-465,543-630`<br>**Source** `docs/desktop-plan.md:110` · `docs/desktop-workflows.md:27` · `docs/status/IMPLEMENTATION_PLAN.md:1341,1922` | Archive restoration now handles old path-like attachment names. External files, full history, permission fidelity and large-archive rehearsal remain open. |
| F126 · 11 · Store encrypted integration credentials and list metadata | 4 | ✅ Done | `crates/server/src/route_catalog.rs:326`<br>`crates/services/src/identity_extra.rs:151,194`<br>`crates/services/src/secrets.rs:155,174`<br>`crates/db/postgres/0001_initial.sql:148`<br>**Source** `docs/desktop-plan.md:110` | — |
| F127 · 11 · Outbound signed delivery, retry and delivery history | 4 | ✅ Done | `crates/server/src/route_catalog.rs:171,258`<br>`crates/services/src/integrations.rs:193,415,472,505,550`<br>`crates/services/src/jobs.rs:551`<br>`crates/services/src/phase4_areas5_12.rs:464`<br>`ui/src/pages/SettingsHubPage.tsx:931`<br>`crates/db/postgres/0001_initial.sql:1451`<br>**Source** `docs/desktop-plan.md:110` | — |
| F128 · 11 · Edit, pause, rotate webhook secrets and retry individual deliveries | 4 | ✅ Done | `crates/server/src/route_catalog.rs:259-261`<br>`crates/server/src/rest_inbound.rs:160,211,222`<br>`crates/services/src/integrations.rs:257,336,366,494`<br>`crates/db/postgres/0001_initial.sql:723`<br>**Source** `docs/desktop-plan.md:110` | — |
| F129 · 11 · Authenticate GitHub and GitLab callbacks and associate issue keys | 4 | ✅ Done | `crates/server/src/route_catalog.rs:268-269`<br>`crates/server/src/rest_inbound.rs:91-136`<br>`crates/services/src/webhooks_inbound.rs:32,88,133,231`<br>`crates/db/postgres/0001_initial.sql:934`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/github-gitlab.md:1` | — |
| F130 · 11 · GitHub merge completion and history consistency | 4 | ✅ Done | `crates/services/src/webhooks_inbound.rs:152-159,231-263`<br>`crates/services/src/issues.rs:997,1047,1404,1432`<br>`crates/services/src/github/policy.rs:427,762,968`<br>`crates/server/src/route_catalog.rs:459-461`<br>`crates/db/postgres/0001_initial.sql:1852`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/github-desktop-plan.md:153` | — |
| F131 · 11 · Slack integration | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:172-173,270,433-434`<br>`crates/server/src/rest_completion.rs:813-848`<br>`crates/services/src/webhooks_inbound.rs:271,286`<br>`crates/services/src/phase4_completion.rs:1937-2056`<br>`docs/integrations/slack.md:17-35`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/slack.md:1` · `docs/status/IMPLEMENTATION_PLAN.md:914,2475` | Signed, mapped commands and shortcuts exist. The documented email matching, full slash grammar, mention replies and bot notification flows are not demonstrated on loopback. |
| F132 · 11 · Authenticated email-to-issue intake | 4 | ✅ Done | `docs/integrations/email-intake.md:7-13`<br>`crates/server/src/route_catalog.rs:431`<br>`crates/server/src/rest_completion.rs:780-804`<br>`crates/services/src/phase4_completion.rs:1513-1619,1620-1822`<br>`crates/server/tests/phase4_completion_contract.rs:568-687`<br>`phase4_completion_contract → signed and Bearer deliveries, suppression and customer separation passed`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/email-intake.md:7` · `docs/status/IMPLEMENTATION_PLAN.md:933` | — |
| F133 · 11 · Sentry event intake | 4 | ✅ Done | `crates/server/src/route_catalog.rs:432`<br>`crates/server/src/rest_completion.rs:805-832`<br>`crates/services/src/phase4_completion.rs:1513-1575,1827-1933`<br>`crates/server/tests/phase4_completion_contract.rs:689-766`<br>`phase4_completion_contract → invalid signature, filtered actions and repeat alert passed`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/sentry.md:14` · `docs/status/IMPLEMENTATION_PLAN.md:1052` | — |
| F134 · 11 · SCIM discovery, user lifecycle and groups | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:262-267`<br>`crates/services/src/webhooks_inbound.rs:443,559,613,714,830`<br>`crates/services/src/scim.rs:119,147,271,422,518`<br>`crates/server/src/rest_completion.rs:874-922`<br>**Source** `docs/desktop-plan.md:110` · `docs/integrations/saml-scim.md:9` · `docs/status/IMPLEMENTATION_PLAN.md:1032,2419,2475` | Users, mapped groups and revocations are implemented. Multi-workspace live provisioning, membership reconciliation and reachability from a real IdP remain unproven. |
| F135 · 11 · SCIM cross-workspace duplicate error contract | 4 | ✅ Done | `crates/server/src/rest_inbound.rs:33-59,326`<br>`crates/services/src/webhooks_inbound.rs:613-650`<br>`crates/server/tests/identity_integrations_contract.rs:326-341`<br>`crates/db/postgres/0001_initial.sql:121`<br>**Source** `docs/desktop-plan.md:110` | — |
| F136 · 11 · Workspace-configured GitHub, Google and generic OIDC sign-in | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:405-407`<br>`crates/server/src/rest_completion.rs:303-329`<br>`crates/services/src/federated_auth.rs:702,763,907`<br>`crates/server/src/setup.rs:150-155`<br>`ui/src/App.tsx:115-119`<br>**Source** `docs/desktop-plan.md:110` · `docs/decisions/0029-personal-postgres.md:7` · `docs/status/IMPLEMENTATION_PLAN.md:953,1579,2475` | SSO start and callback implementations are blocked by personal mode. Desktop Google setup does not provide organization federation. |
| F137 · 12 · Profile editing | 4 | ✅ Done | `crates/server/src/route_catalog.rs:337`<br>`crates/services/src/oauth_and_privacy.rs:1618`<br>`ui/src/pages/AccountPage.tsx:41`<br>`crates/db/postgres/0001_initial.sql:3`<br>**Source** `docs/desktop-plan.md:110` | — |
| F138 · 12 · Personal data export completeness and privacy | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:136`<br>`crates/server/src/rest.rs:282`<br>`crates/services/src/oauth_and_privacy.rs:643-681,1590-1617`<br>`ui/src/pages/AccountPage.tsx:107`<br>`crates/server/tests/governance_contract.rs:407-473`<br>**Source** `docs/desktop-plan.md:110` | Export and privacy tests exist. Completeness for the later SCM, delegated work and cloud identity tables has no current coverage matrix. |
| F139 · 12 · Erasure and successor ownership contract | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:338`<br>`crates/services/src/oauth_and_privacy.rs:1648-1724`<br>`crates/server/tests/governance_contract.rs:478`<br>`crates/services/src/cloud.rs:129-137,234-240`<br>`ui/src/pages/AccountPage.tsx:96-107`<br>**Source** `docs/desktop-plan.md:110` | Historical erasure and ownership tests exist. No verified personal owner succession, Drive-key transition or reconnect journey after erasure. |
| F140 · 12 · Workspace controls and stale-write rejection | 4 | ✅ Done | `crates/server/src/route_catalog.rs:152`<br>`crates/services/src/phase4_areas5_12.rs:505,551`<br>`crates/server/tests/governance_contract.rs:172`<br>`ui/src/components/WorkspaceControls.tsx:286`<br>`crates/db/postgres/0001_initial.sql:65`<br>**Source** `docs/desktop-plan.md:110` | — |
| F141 · 12 · Retention, recovery holds and daily maintenance | 4 | ✅ Done | `crates/services/src/operations.rs:13-51`<br>`crates/services/src/governance.rs:489,535`<br>`crates/services/src/jobs.rs:543,989`<br>`crates/server/tests/governance_contract.rs:748`<br>`crates/db/postgres/0001_initial.sql:65`<br>**Source** `docs/desktop-plan.md:110` | — |
| F142 · 12 · Health, job and event listing and explicit queue drain | 4 | ✅ Done | `crates/server/src/route_catalog.rs:124,282-284`<br>`crates/server/src/rest.rs:73,2068-2109`<br>`crates/services/src/jobs.rs:396,858`<br>`crates/services/src/events.rs:364`<br>`ui/src/components/OperationsConsole.tsx:54`<br>`crates/db/postgres/0001_initial.sql:1692`<br>**Source** `docs/desktop-plan.md:110` | — |
| F143 · 12 · Administration across reporting, imports, automation and governance | 4 | 🔄 Partial | `ui/src/pages/SettingsHubPage.tsx:274-275,922,982`<br>`ui/src/components/OperationsConsole.tsx:46-70,168,244`<br>`crates/server/src/route_catalog.rs:279-284,424-430`<br>**Source** `docs/desktop-plan.md:110` · `docs/status/IMPLEMENTATION_PLAN.md:1940` | Audit, diagnostics, job visibility and workflow editors exist. Complete failure recovery, replay controls and end-to-end organization policy administration remain open. |

### Phase 5 · Desktop and clients

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F144 · Serve React SPA with route splitting, Query cache, shared client and authenticated cross-device refresh | 5 | ✅ Done | `ui/src/main.tsx:6-31`<br>`ui/src/App.tsx:1-35,102-116`<br>`ui/src/lib/api.ts:114-129`<br>`crates/server/src/lib.rs:36-48`<br>`crates/server/src/setup.rs:26-59`<br>`ui/src/components/CloudGate.tsx:192-211`<br>`crates/db/postgres/0002_notifications.sql:1-10`<br>**Source** `docs/desktop-plan.md:114` · `docs/decisions/0029-personal-postgres.md:13` · `docs/desktop-plan.md:112` | — |
| F145 · Team shell, persisted appearance, search palette, shortcuts and responsive navigation | 5 | ✅ Done | `ui/src/main.tsx:12`<br>`ui/src/components/Layout.tsx:94,143,195`<br>`ui/src/components/CommandPalette.tsx:21,68`<br>`ui/src/lib/appearance.ts:1`<br>`ui/src/lib/shortcuts.ts:53`<br>**Source** `docs/desktop-plan.md:114` · `docs/desktop-plan.md:112` | — |
| F146 · Legacy canonical links and replacement routes | 5 | 🔄 Partial | `ui/src/App.tsx:129-148`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:625`<br>`ui/src/lib/workspaceLinks.ts:21-83`<br>`ui/src/lib/workspaceLinks.test.ts:15-36`<br>**Source** `docs/desktop-plan.md:114` · `docs/status/IMPLEMENTATION_PLAN.md:1524,1543` | Redirects cover major workspace paths. Nested object and alias history coverage across signed-out and native journeys is incomplete. |
| F147 · Resolve bundled SPA, start embedded server and create main WebView | 5 | ✅ Done | `crates/desktop/src/lib.rs:41-72,940-987,1047`<br>`crates/server/src/setup.rs:105-143`<br>`crates/server/src/lib.rs:36-48`<br>`crates/desktop/tests/native_contract.rs:22-42`<br>**Source** `docs/desktop-plan.md:114` | — |
| F148 · Tray, hide-on-close and switchable background execution | 5 | ✅ Done | `crates/desktop/src/lib.rs:557,1102-1124,1161-1173`<br>`ui/src/pages/SettingsHubPage.tsx:580`<br>**Source** `docs/desktop-plan.md:114` | — |
| F149 · Start-at-login setting and plugin wiring | 5 | ✅ Done | `crates/desktop/src/lib.rs:566,1005,1173`<br>`ui/src/pages/SettingsHubPage.tsx:593`<br>**Source** `docs/desktop-plan.md:114` | — |
| F150 · Native notifications | 5 | ✅ Done | `crates/server/src/route_catalog.rs:231`<br>`crates/services/src/customers_inbox.rs:1238`<br>`ui/src/components/InboxAlerts.tsx:52-53,79-106,150`<br>`crates/desktop/src/lib.rs:577-605,1176`<br>**Source** `docs/desktop-plan.md:114` · `docs/status/IMPLEMENTATION_PLAN.md:1960` | — |
| F151 · Global quick capture shortcut, window and issue creation | 5 | ✅ Done | `crates/desktop/src/lib.rs:519,1014-1018,1049-1051`<br>`ui/src/App.tsx:126`<br>`ui/src/pages/QuickCapturePage.tsx:27-39`<br>`crates/server/src/rest.rs:474`<br>**Source** `docs/desktop-plan.md:114` | — |
| F152 · Single instance, restored window state, menus, navigation and additional windows | 5 | ✅ Done | `crates/desktop/src/lib.rs:332,620,997-1005,1078,1177`<br>`ui/src/components/NativeMenuBridge.tsx:25-65`<br>**Source** `docs/desktop-plan.md:114` | — |
| F153 · Open a specific issue from a verk URI | 5 | ✅ Done | `crates/desktop/src/lib.rs:176-265,1228`<br>`ui/src/components/NativeMenuBridge.tsx:47`<br>`ui/src/App.tsx:148-151`<br>`ui/src/pages/IssuesPage.tsx:193`<br>`crates/services/src/issues.rs:409,471`<br>**Source** `docs/desktop-plan.md:114` | — |
| F154 · Native file dialogs and OS file drops | 5 | 🔄 Partial | `crates/desktop/tauri.conf.json:12-16`<br>`crates/desktop/src/lib.rs:277-284,629-637,780-814`<br>`ui/src/components/NativeMenuBridge.tsx:68-83`<br>`ui/src/pages/IssuesPage.tsx:496-528,1568-1599`<br>`ui/e2e/workspace.spec.ts:77-104`<br>**Source** `docs/desktop-plan.md:114` · `docs/status/IMPLEMENTATION_PLAN.md:1979` | File picker and HTML drops passed in Chrome. The desktop windows route drops through WebView file objects. Physical OS drag and drop on each packaged platform remains unverified. |
| F155 · Configure Cursor, Claude, Codex, VS Code and Windsurf MCP | 5 | 🔄 Partial | `crates/services/src/mcp_hosts.rs:24-55,124,256,279`<br>`crates/desktop/src/lib.rs:842-874`<br>`crates/cli/src/main.rs:214-253`<br>`ui/src/pages/SettingsHubPage.tsx:404`<br>`ui/src/pages/McpHubPage.tsx:108-156`<br>**Source** `docs/desktop-plan.md:114` · `docs/status/IMPLEMENTATION_PLAN.md:1999,2019` | Seven host profiles, backups and rollback exist. Installed-host discovery and authenticated tool calls after writing these JSON files remain unverified. |
| F156 · Clean Windows acceptance of all native behaviors | 5 | ❓ Unknown | `scripts/desktop-smoke.mts:24-32`<br>`.github/workflows/desktop.yml:165-176`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>**Source** `docs/desktop-plan.md:114` | Matrix output and helper checks do not show a packaged clean-machine tray, alert, capture, file and deep-link journey. |
| F157 · VS Code SecretStorage migration, sign-in, create and open issue command wiring | 5 | ✅ Done | `extensions/vscode/package.json:8-14,28-32`<br>`extensions/vscode/extension.js:14-65,100-160`<br>`extensions/vscode/extension.test.js:39-85`<br>`crates/server/src/route_catalog.rs:179`<br>`node --test extensions/vscode/extension.test.js → 4 passed`<br>**Source** `docs/desktop-plan.md:114` · `extensions/vscode/README.md:1` | — |
| F158 · SDK transport, timeout, cancellation, conflict handling and 69 manifest operations | 5 | ✅ Done | `sdk/verk.ts:44-135,940-1008`<br>`sdk/operation-cases.ts:1-128`<br>`sdk/operations.test.ts:1-71`<br>`sdk/openapi-operations.json:1-15`<br>`crates/server/tests/openapi_contract.rs:72-102`<br>`bun --cwd sdk test → 82 passed`<br>**Source** `docs/desktop-plan.md:114` · `sdk/README.md:1` | — |
| F159 · Fully typed SDK operation contracts and live integration suite | 5 | 🔄 Partial | `sdk/verk.ts:319-326,568,1011-1080`<br>`sdk/operation-cases.ts:1-128`<br>`sdk/operations.test.ts:1-71`<br>`scripts/check-contract-drift.mts:12-39`<br>`ui/e2e/team-settings.spec.ts:4-25`<br>`bun --cwd sdk test → 82 passed`<br>**Source** `docs/desktop-plan.md:114` · `sdk/README.md:1` · `docs/status/IMPLEMENTATION_PLAN.md:1495,1599` | All 69 methods have transport coverage. Search, gates, links, deployments, access and demand now have response types. Dynamic automation and proposal payloads and live coverage for every method remain open. |

### Phase 6 · Reliability and quality

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F160 · Mandatory Rust formatting, lint and workspace test gates | 6 | ✅ Done | `.github/workflows/desktop.yml:127-163`<br>`Cargo.toml:1-14`<br>**Source** `docs/desktop-plan.md:120` | — |
| F161 · Crash and power-loss durability | 6 | 🔄 Partial | `crates/db/tests/crash_recovery.rs:3-15`<br>`crates/db/tests/phase3_db.rs:329,549`<br>`crates/services/src/storage.rs:159-201,233`<br>**Source** `docs/cloud.md:23` · `docs/status/IMPLEMENTATION_PLAN.md:2084` | Rollback and cancellation tests exist. Real process death, device power interruption and database/object-store fault injection were not established. |
| F162 · Encrypted PostgreSQL snapshot and object archive with manifest verification and fresh-target restore | 6 | ✅ Done | `crates/services/src/backup.rs:137-184,251,287-351`<br>`crates/cli/src/main.rs:156-164`<br>`crates/services/src/storage.rs:202-223`<br>**Source** `docs/cloud.md:25` | — |
| F163 · CLI restore over an existing offline installation | 6 | 🔄 Partial | `crates/cli/src/main.rs:161-164`<br>`crates/services/src/backup.rs:306-330,352-384`<br>`docs/cloud.md:27-37`<br>**Source** `docs/cloud.md:27` | In-place offline restore was superseded. Only a fresh database and unused bucket prefix are supported. |
| F164 · Manual backup from Settings | 6 | ✅ Done | `ui/src/pages/SettingsHubPage.tsx:718`<br>`ui/src/components/Infrastructure.tsx:25-30`<br>`crates/desktop/src/lib.rs:815-833`<br>`crates/services/src/backup.rs:137`<br>**Source** `docs/cloud.md:23` | — |
| F165 · PostgreSQL migration checksums, idempotence, backup prerequisite and future-version refusal | 6 | ✅ Done | `crates/db/src/pool.rs:179-216,222-256`<br>`crates/db/tests/migration_upgrade.rs:3-73`<br>`crates/services/src/cloud.rs:116-119`<br>`crates/db/postgres/0005_entitlement_history.sql:1-12`<br>`crates/db/tests/phase3_db.rs:29-39`<br>**Source** `docs/cloud.md:25` | — |
| F166 · Enforce measured release performance budgets | 6 | 🔄 Partial | `crates/server/tests/perf_budget.rs:126-251`<br>`.github/workflows/desktop.yml:78-84`<br>`cargo test -p verk-server --test perf_budget -- --include-ignored → 3 passed`<br>**Source** `docs/desktop-plan.md:120` · `docs/status/IMPLEMENTATION_PLAN.md:2128` | Synthetic database budgets passed. Sustained production hardware measurements and board rendering budgets are still missing. |
| F167 · Authorization matrix across all credential, role, resource and transport combinations | 6 | 🔄 Partial | `crates/server/src/extractors.rs:95-134`<br>`crates/server/tests/authorization_matrix.rs:71-152`<br>`crates/server/tests/scm_providers_contract.rs:347`<br>`crates/server/src/setup.rs:150-155`<br>**Source** `docs/desktop-plan.md:120` · `docs/status/IMPLEMENTATION_PLAN.md:2065,2475` | Selected credential denials exist. No full cross-product matrix for personal mode, organization boundaries, resource classes and transports. |
| F168 · Repeatable webhook and secret-redaction test gates | 6 | ✅ Done | `crates/services/tests/event_inventory.rs:215-227`<br>`crates/server/tests/security_audit.rs:129-150`<br>`crates/services/src/integrations.rs:53,193`<br>`.github/workflows/desktop.yml:79,163`<br>**Source** `docs/desktop-plan.md:120` | — |
| F169 · Team diagnostics JSON, ZIP, logs and final security review | 6 | 🔄 Partial | `crates/services/src/operations.rs:56-103,127-168`<br>`crates/services/src/storage.rs:258-268`<br>`crates/server/tests/security_audit.rs:139-211`<br>`crates/server/src/lib.rs:51-61`<br>**Source** `docs/desktop-plan.md:120` · `docs/status/IMPLEMENTATION_PLAN.md:612,2104` | Team-scoped JSON and ZIP totals and five credential canaries passed. Provider log, recovery artifact and independent security review coverage remains open. |
| F170 · Both themes, keyboard, zoom, motion, contrast and assistive technology | 6 | 🔄 Partial | `ui/e2e/accessibility.spec.ts:58-70`<br>`ui/lighthouse.config.cjs:1-24`<br>`docs/status/evidence/accessibility.md:3-8`<br>`Playwright accessibility.spec.ts → 5 passed`<br>`Lighthouse CI → login and registration accessibility and best practices each scored 1.00`<br>**Source** `docs/desktop-plan.md:120` · `docs/status/IMPLEMENTATION_PLAN.md:2149` | Automated browser accessibility cases passed. Full keyboard, motion, zoom, theme and screen reader acceptance on signed packages is outstanding. |
| F171 · CI matrices and retained evidence | 6 | 🔄 Partial | `.github/workflows/desktop.yml:20-32,76-84,109-124,126-163,165-201`<br>`.github/workflows/release-desktop.yml:303-316`<br>`scripts/installer-matrix.mts:1-30`<br>**Source** `docs/desktop-plan.md:120` · `docs/status/IMPLEMENTATION_PLAN.md:2170` | The local contract check passed. Hosted CI execution, signed installation trials and retained release evidence are unverified. |
| F172 · Reject incomplete tasks, parity and release evidence | 6 | ✅ Done | `scripts/check-release-readiness.mts:16-42,65-117`<br>`scripts/evidence.mts:1-49`<br>`scripts/read-plan.mts:52-84`<br>`.github/workflows/release-desktop.yml:340-356`<br>`bun run release:check → exit 1, 965 findings in working tree`<br>**Source** `docs/desktop-plan.md:120` | — |

### Phase 7 · Final solo desktop release

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F173 · Signed updater discovery, platform manifest and authenticity checks | 7 | 🔄 Partial | `ui/src/components/AppUpdater.tsx:105-142`<br>`crates/desktop/tauri.conf.json:63-65`<br>`.github/workflows/release-desktop.yml:141-186,259-314`<br>`scripts/verify-desktop-artifacts.mts:59-101`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2219` | Release-time key injection and signature checks exist. No current approved signed feed and matching installers were verified. |
| F174 · Back up, download and install an available update | 7 | 🔄 Partial | `ui/src/components/AppUpdater.tsx:148-195`<br>`ui/src/components/AppUpdater.test.tsx:28-47`<br>`crates/desktop/src/lib.rs:815-833`<br>`crates/services/src/backup.rs:137`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2346` | Backup precedes download and install. A real signed previous-version upgrade with data validation is unproven. |
| F175 · Capture the old database before upgrading | 7 | ✅ Done | `crates/services/src/cloud.rs:116-119`<br>`crates/db/src/pool.rs:217-255`<br>`crates/services/src/backup.rs:137-184`<br>`ui/src/components/AppUpdater.tsx:157-161`<br>**Source** `docs/cloud.md:25` | — |
| F176 · Offline rollback, sidecar preservation and binary recovery | 7 | 🔄 Partial | `crates/desktop/src/lib.rs:834-836,1181`<br>`crates/services/src/backup.rs:306-330`<br>`docs/cloud.md:27-37`<br>**Source** `docs/cloud.md:37` · `docs/status/IMPLEMENTATION_PLAN.md:2367` | The rollback command returns a restore instruction. Binary downgrade and post-write recovery rehearsal remain open. SQLite sidecars are historical. |
| F177 · macOS signing, notarization and DMG qualification | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:110-141,197-213,259-305`<br>`docs/runbooks/macos-signing.md:1-15`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2284` | DMG assembly exists. No matching Developer ID, notarization, stapling or Gatekeeper acceptance evidence. |
| F178 · Windows NSIS and MSI Authenticode signing | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:110-141,197-213,303-315`<br>`docs/runbooks/windows-signing.md:1-15`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2304` | NSIS and MSI packaging paths exist. Authenticode certificate, timestamp and actual signed package verification were not found. |
| F179 · DEB and AppImage metadata, checksums and provenance | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:110-141,208-239,313-315`<br>`scripts/verify-desktop-artifacts.mts:54-65,95-101`<br>`crates/desktop/tauri.conf.json:34-47`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2324` | Linux artifact collection and checks exist. Provenance and native DEB and AppImage installation results for HEAD remain unverified. |
| F180 · Signed clean-install, upgrade, rollback, link and uninstall matrix | 7 | ❓ Unknown | `scripts/installer-matrix.mts:1-33`<br>`scripts/desktop-smoke.mts:24-32`<br>`docs/status/evidence/installer-smoke.md:5-13`<br>**Source** `docs/desktop-plan.md:124` | No signed results for all five journeys across five installer formats were found. |
| F181 · Desktop orientation, data locations and agent quickstart | 7 | ✅ Done | `README.md:30-49`<br>`docs/cloud.md:3-45`<br>`docs/desktop-user-guide.md:1-25`<br>`docs/agent-quickstart.md:1-30`<br>**Source** `docs/desktop-plan.md:124` | — |
| F182 · Keep CLI, SDK and operator procedures synchronized | 7 | ✅ Done | `crates/cli/src/main.rs:20-75,220-248`<br>`docs/desktop-user-guide.md:1-10`<br>`docs/cloud.md:19-49`<br>`sdk/README.md:9-90`<br>`.agents/skills/verk/references/development.md:1-27`<br>`.agents/skills/verk/references/mcp-operations.md:13-24`<br>`crates/server/tests/oauth_and_roadmap.rs:615-672`<br>`ui/e2e/team-settings.spec.ts:69-104`<br>`verk setup-mcp --client <profile> → seven previews passed, verk export-types --check → exit 0`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2036` · `docs/cloud.md:45` | — |
| F183 · Remove active Next.js, Prisma, Docker, Vercel and web service entry points | 7 | ✅ Done | `Cargo.toml:1-14`<br>`package.json:1-23`<br>`docs/decisions/0028-rust-desktop-rewrite.md:4-11`<br>`ui/src/main.tsx:25`<br>**Source** `docs/desktop-plan.md:124` | — |
| F184 · Freeze, approve, distribute and monitor a releasable candidate | 7 | 🛑 Broken | `scripts/check-release-readiness.mts:16-42,65-117`<br>`.github/workflows/release-desktop.yml:322-375`<br>`docs/status/RELEASE_READINESS.md:1-8`<br>`bun run release:check → exit 1, 965 findings in working tree`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:2261,2390` | The release gate rejects the uncommitted tree, missing signed evidence and old approvals. No approved distribution or monitoring run. |
| F185 · Close every legacy contract by test, reviewed replacement or accepted gap | 7 | 🛑 Broken | `docs/status/evidence/catalog.json:1-12`<br>`scripts/generate-parity-ledger.mts:335-341`<br>`scripts/check-release-readiness.mts:65-117`<br>`bun run release:check → exit 1, 965 findings in working tree`<br>**Source** `docs/desktop-plan.md:124` · `docs/status/IMPLEMENTATION_PLAN.md:177,360,1476,2241` | The 952-row inventory matches its tag, but release:check rejects evidence tied to 774e04d. Fresh behavioral results and reviewed dispositions are required. |

### L0 · Baseline and consumer inventory

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F186 · Reference capture, consumer inventory and environment separation | L0 | 🔄 Partial | `scripts/capture-reference-issue.mts:1-40`<br>`docs/status/reference/issue.json:1-39`<br>`ui/e2e/conformance.spec.ts:5-32`<br>**Source** `docs/linear-master-plan.md:167` · `docs/status/IMPLEMENTATION_PLAN.md:259` | No complete consumer register, authorized reference environment and paired visual inventory. |
| F187 · Importer corrections and read-only canaries | L0 | 🔄 Partial | `crates/services/tests/linear_contract.rs:11-20`<br>`sdk/linear-documents.test.ts:1-9`<br>`crates/services/src/import_export/linear.rs:287,346`<br>**Source** `docs/linear-master-plan.md:180` · `docs/status/IMPLEMENTATION_PLAN.md:339` | Pinned issue selections validate. No complete seven-selection read-only canary report from a live source. |

### L1 · Domain fidelity

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F188 · Workspace identity, nested teams, common labels and cross-team portfolio | L1 | 🔄 Partial | `crates/services/src/teams.rs:146`<br>`crates/services/src/team_access.rs:34-94`<br>`ui/src/components/WorkspaceDirectory.tsx:35,165`<br>`crates/db/postgres/0001_initial.sql:2114`<br>`crates/db/postgres/0001_initial.sql:2127`<br>`crates/db/postgres/0001_initial.sql:1826`<br>**Source** `docs/linear-master-plan.md:201` · `docs/status/IMPLEMENTATION_PLAN.md:769` | Hierarchy and invite controls exist. Complete shared label management and cross-team portfolio operation are not established. |
| F189 · Exact workflow identity, duplicate and intake semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:540,871`<br>`crates/services/src/workflow.rs:278`<br>`crates/services/src/triage.rs:140`<br>`crates/services/src/import_export.rs:187`<br>`crates/services/src/import_export/linear.rs:503`<br>`crates/db/postgres/0001_initial.sql:331`<br>**Source** `docs/linear-master-plan.md:215` · `docs/status/IMPLEMENTATION_PLAN.md:791` | Local pairing exists. Imported categories, duplicate-to-canonical transitions and original workflow identity lack full fidelity. |
| F190 · Distinct archive, deletion, automated closing and recovery semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:1500,1599,1686`<br>`crates/server/src/route_catalog.rs:194`<br>`crates/services/src/issue_lifecycle.rs:71,88,112`<br>`ui/src/components/IssueLifecycle.tsx:13`<br>`crates/db/postgres/0001_initial.sql:691`<br>**Source** `docs/linear-master-plan.md:233` · `docs/status/IMPLEMENTATION_PLAN.md:811` | Tombstones and opt-in cancellation and archive exist. Parent completion and cross-team retention rules remain incomplete. |
| F191 · Compatibility schema and operational source mapping | L1 | 🔄 Partial | `crates/db/postgres/0001_initial.sql:2087`<br>`crates/db/postgres/0001_initial.sql:1744`<br>`crates/db/postgres/0001_initial.sql:1798`<br>`crates/services/src/import_export/linear.rs:459,651,734`<br>**Source** `docs/linear-master-plan.md:246` · `docs/status/IMPLEMENTATION_PLAN.md:675,751` | Mapping tables and issue reconciliation exist. No complete operational mapping for every historical entity and unresolved dependency. |

### L2 · Migration and recovery

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F192 · Source discovery, manifest, graph import and cutover | L2 | 🔄 Partial | `crates/server/src/route_catalog.rs:255-257`<br>`crates/services/src/import_export/linear.rs:287,410,459,734,801`<br>`ui/src/components/DataTransfer.tsx:52`<br>`crates/db/postgres/0001_initial.sql:1783`<br>**Source** `docs/linear-master-plan.md:275` · `docs/status/IMPLEMENTATION_PLAN.md:1267` | Discovery and issue checkpoints exist. Multi-entity graph cutover, complete manifests and two rehearsals are missing. |
| F193 · Source attribution, idempotency, checkpoints and deltas | L2 | 🔄 Partial | `crates/services/src/import_export/linear.rs:459,651-705,734`<br>`crates/db/postgres/0001_initial.sql:2527`<br>`crates/db/postgres/0001_initial.sql:2546`<br>**Source** `docs/linear-master-plan.md:309` · `docs/status/IMPLEMENTATION_PLAN.md:1304` | Source issues and tombstones reconcile. Historical author and delta coverage across projects, comments and files is incomplete. |
| F194 · Migrate embedded media and rewrite references with checksums | L2 | 🔄 Partial | `crates/services/src/import_export/linear_media.rs:21-58,93,160,183,194`<br>`crates/services/src/storage.rs:159-201`<br>`crates/db/postgres/0001_initial.sql:551`<br>**Source** `docs/linear-master-plan.md:332` · `docs/status/IMPLEMENTATION_PLAN.md:1322` | Authenticated inline images have digest and rewrite logic. Arbitrary files, all embedded references and full source-to-destination verification remain open. |
| F195 · Interoperable export and complete workspace recovery | L2 | 🔄 Partial | `crates/services/src/import_export/archive.rs:150`<br>`crates/services/src/import_export/restore.rs:109,138`<br>`crates/services/src/backup.rs:137,287`<br>`crates/services/src/cloud.rs:282`<br>`docs/desktop-workflows.md:31-36`<br>`ui/src/components/DataTransfer.tsx:403-459`<br>**Source** `docs/linear-master-plan.md:343` · `docs/status/IMPLEMENTATION_PLAN.md:1361` | Team ZIP and infrastructure backup serve different scopes. Independent complete cross-product recovery with external assets has no rehearsal result. |

### L3 · Developer compatibility

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F196 · Workspace GraphQL, Relay filters and compatible mutations | L3 | 🔄 Partial | `crates/server/src/linear_graphql.rs:204-330,421-453,756-819,977-1040,1163`<br>`crates/server/tests/inbound_and_mcp.rs:477-535`<br>`crates/server/src/route_catalog.rs:291-293`<br>`sdk/README.md:72-89`<br>**Source** `docs/linear-master-plan.md:362` · `docs/status/IMPLEMENTATION_PLAN.md:1383` | Cursor boundaries, backward ordering and filtered cross-team pages passed. Complete upstream comparator and mutation parity remains open. |
| F197 · Pinned upstream SDK drop-in acceptance | L3 | 🔄 Partial | `sdk/package.json:1-13`<br>`sdk/linear-documents.test.ts:1-9`<br>`crates/server/src/linear_graphql.rs:1163`<br>**Source** `docs/linear-master-plan.md:389` · `docs/status/IMPLEMENTATION_PLAN.md:1618` | The bundled client and SDL test do not constitute a pinned upstream SDK acceptance suite. |
| F198 · Tool, resource, identifier and sharing compatibility | L3 | 🔄 Partial | `crates/server/src/mcp.rs:85,192,609,1213,1325`<br>`crates/server/tests/mcp_contract.rs:119`<br>`docs/parity.md:9-21`<br>**Source** `docs/linear-master-plan.md:406` · `docs/status/IMPLEMENTATION_PLAN.md:1436` | Profiles and resources exist. Identifier aliases, restricted sharing and full legacy client compatibility are not proven. |
| F199 · Dual-format webhook contracts and replay reliability | L3 | 🔄 Partial | `crates/services/src/integrations.rs:415-451,472,505,550-558`<br>`crates/services/src/jobs.rs:551`<br>`crates/db/postgres/0001_initial.sql:1451`<br>**Source** `docs/linear-master-plan.md:438` · `docs/status/IMPLEMENTATION_PLAN.md:1012` | Dual envelopes and retries exist. Missing full payload fixture comparisons and crash-replay qualification with consumers. |

### L4 · Daily issue management

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F200 · Rich multi-property composer, templates and automatic drafts | L4 | 🔄 Partial | `ui/src/components/IssueComposer.tsx:19-52`<br>`ui/src/pages/IssuesPage.tsx:788`<br>`crates/services/src/issues.rs:2304`<br>`crates/services/src/phase4_areas1_4.rs:1025`<br>`crates/db/postgres/0001_initial.sql:1350`<br>**Source** `docs/linear-master-plan.md:466` · `docs/status/IMPLEMENTATION_PLAN.md:1655` | Templates and autosave exist. Full creation properties, rich content and conflict recovery across devices are incomplete. |
| F201 · Full issue detail navigation, rich editing, hierarchy and lifecycle | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:193,1387`<br>`ui/src/components/IssueHierarchy.tsx:7,157`<br>`ui/src/components/IssueCollaboration.tsx:26`<br>`crates/services/src/issue_lifecycle.rs:112`<br>`ui/src/pages/IssuesPage.tsx:239-285,1280-1311`<br>`ui/e2e/workspace.spec.ts:206-225`<br>**Source** `docs/linear-master-plan.md:483` · `docs/status/IMPLEMENTATION_PLAN.md:1691` | Previous and next issue controls now preserve drafts across page boundaries. Complete rich editing and parent lifecycle semantics remain open. |
| F202 · Virtualized tables, swimlanes, nested filtering and display defaults | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:69-110,183,907,1105`<br>`ui/src/components/IssueWindow.tsx:5`<br>`crates/services/src/views_search.rs:30`<br>**Source** `docs/linear-master-plan.md:504` · `docs/status/IMPLEMENTATION_PLAN.md:1750` | Priority lanes and windowed placeholders exist. Nested Boolean filtering, general swimlanes and large-list qualification remain open. |
| F203 · Two keyboard maps and complete shortcut registry | L4 | 🔄 Partial | `ui/src/lib/shortcuts.ts:5-29,53-80`<br>`ui/src/components/CommandPalette.tsx:21`<br>`ui/src/components/Layout.tsx:94`<br>**Source** `docs/linear-master-plan.md:525` · `docs/status/IMPLEMENTATION_PLAN.md:1768` | Two selectable maps exist. No exhaustive mapping and keyboard acceptance for all legacy commands. |

### L5 · Personal work and planning

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F204 · Priority inbox, reminders, grouping and multi-channel notifications | L5 | 🔄 Partial | `crates/services/src/customers_inbox.rs:1155,1283,1497`<br>`crates/services/src/delivery.rs:115,151`<br>`ui/src/components/InboxAlerts.tsx:79-106`<br>`ui/src/pages/TriageAndInboxPages.tsx:307`<br>**Source** `docs/linear-master-plan.md:562` · `docs/status/IMPLEMENTATION_PLAN.md:1850` | Active-client alerts and mail queue exist. Full background push and provider delivery evidence are missing. |
| F205 · Four personal work tabs and independent display preferences | L5 | ✅ Done | `crates/server/src/rest_phase4.rs:401-430`<br>`crates/services/src/views_search.rs:696-900`<br>`crates/server/src/route_catalog.rs:161-162`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:442-607`<br>`crates/server/tests/views_search_contract.rs:383-440`<br>`ui/e2e/workspace.spec.ts:171-204`<br>**Source** `docs/linear-master-plan.md:575` · `docs/status/IMPLEMENTATION_PLAN.md:1711,1732` | — |
| F206 · Assignment, wake-up, required properties and SLA triage | L5 | 🔄 Partial | `crates/server/src/route_catalog.rs:191-193`<br>`crates/services/src/triage.rs:49,81,140,243`<br>`ui/src/components/TriagePolicy.tsx:20`<br>`crates/services/src/jobs.rs:547`<br>`crates/db/postgres/0001_initial.sql:2462`<br>**Source** `docs/linear-master-plan.md:586` · `docs/status/IMPLEMENTATION_PLAN.md:1131,1868` | Rotation, required fields, wake and SLA tick exist. Individual availability and richer business calendars are incomplete. |
| F207 · Automatic cycles, exceptions, capacity and burndown | L5 | 🔄 Partial | `crates/services/src/capacity.rs:40,81,170`<br>`crates/services/src/planning_extra.rs:121`<br>`crates/server/src/route_catalog.rs:204`<br>`ui/src/components/CycleCapacity.tsx:28`<br>`ui/src/pages/DocsAndCyclesPages.tsx:632`<br>`crates/db/postgres/0001_initial.sql:1533`<br>**Source** `docs/linear-master-plan.md:599` · `docs/status/IMPLEMENTATION_PLAN.md:1149,1868` | Capacity, exceptions and burndown exist. Unattended recurring rollover and historical backfill remain unverified. |
| F208 · Nested portfolio, timelines, status updates and Pulse | L5 | 🔄 Partial | `crates/services/src/phase4_completion.rs:605`<br>`crates/services/src/portfolio_and_templates.rs:115,159`<br>`ui/src/pages/PlanningAndOpsPages.tsx:162,326`<br>`ui/src/pages/RoadmapPage.tsx:46`<br>`crates/db/postgres/0001_initial.sql:1826`<br>**Source** `docs/linear-master-plan.md:614` · `docs/status/IMPLEMENTATION_PLAN.md:876,1807` | Associations and updates exist. Cross-team interactive timelines and Pulse distribution are missing. |
| F209 · Nested knowledge, real-time editing, embeds and export | L5 | 🔄 Partial | `crates/services/src/knowledge.rs:1196,1242,1296,1399`<br>`ui/src/components/DocInspector.tsx:49-97`<br>`ui/src/pages/DocsAndCyclesPages.tsx:96-161`<br>`crates/db/postgres/0001_initial.sql:2553`<br>**Source** `docs/linear-master-plan.md:632` · `docs/status/IMPLEMENTATION_PLAN.md:447,487,1828` | Tree, embeds, synchronization and Markdown export exist. Full rich export and robust concurrent reconnect remain open. |

### L6 · Business workflows

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F210 · Customer demand aggregation and communication | L6 | 🔄 Partial | `crates/server/src/route_catalog.rs:218,224`<br>`crates/services/src/customers_inbox.rs:563,1674`<br>`ui/src/pages/CustomersPage.tsx:531`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:392`<br>`crates/db/postgres/0001_initial.sql:896`<br>**Source** `docs/linear-master-plan.md:658` · `docs/status/IMPLEMENTATION_PLAN.md:1169,1888` | Demand and public progress updates exist. Full authorized outbound communication, impact and delivery tracking remain incomplete. |
| F211 · Release stages, commit attribution and deployment history | L6 | 🔄 Partial | `crates/server/src/route_catalog.rs:418-419`<br>`crates/services/src/phase4_completion.rs:757,805`<br>`crates/services/src/deployments.rs:21,31`<br>`ui/src/pages/PlanningAndOpsPages.tsx:326`<br>`crates/db/postgres/0001_initial.sql:2499`<br>**Source** `docs/linear-master-plan.md:668` · `docs/status/IMPLEMENTATION_PLAN.md:1188,1789` | Deployment history is persisted. Automated commit attribution and live CI stage reconciliation are unproven. |
| F212 · Interactive metrics, shared dashboards and scheduled reports | L6 | 🔄 Partial | `crates/services/src/dashboards.rs:72,123,225,249`<br>`crates/server/src/route_catalog.rs:426`<br>`ui/src/components/DashboardStudio.tsx:15`<br>`crates/db/postgres/0001_initial.sql:2491`<br>**Source** `docs/linear-master-plan.md:679` · `docs/status/IMPLEMENTATION_PLAN.md:1207,1888` | Dimensions, widgets and subscriptions exist. Shared cross-team drilldowns and end-to-end scheduled delivery need evidence. |
| F213 · Nested automation designer, dry runs, priority and recovery | L6 | 🔄 Partial | `crates/services/src/workflow.rs:657,781-902,961-1010`<br>`ui/src/components/AutomationEditor.tsx:43-147,193-217,328-362`<br>`crates/services/tests/jobs_contract.rs:765-807`<br>`ui/e2e/team-settings.spec.ts:39-66`<br>**Source** `docs/linear-master-plan.md:696` · `docs/status/IMPLEMENTATION_PLAN.md:974,1226,1905` | Visual condition groups, rollback previews and scheduled catch-up are wired. Failed-action retry eligibility and the full approval and recovery journey still require evidence. |
| F214 · Connector ecosystem, diagnostics and replay | L6 | 🔄 Partial | `crates/server/src/route_catalog.rs:379-380,437-452,464-483`<br>`crates/services/src/connectors.rs:278,380`<br>`crates/server/src/lib.rs:170-211`<br>`crates/services/src/scm/sync.rs:636`<br>`ui/src/components/GitHubIntegrationPanel.tsx:239`<br>`ui/src/components/ScmProvidersPanel.tsx:238`<br>`crates/services/src/github/auth.rs:130,539,807,1143`<br>`crates/services/src/github/sync.rs:911,1848,1932`<br>`crates/services/src/scm/auth.rs:141,304,778,1017,1338`<br>`crates/services/src/scm/client.rs:794,943,1107`<br>`crates/services/src/scm/policy.rs:759,843`<br>`crates/services/src/backup.rs:377-378`<br>`ui/src/components/IssueDevelopmentPanel.tsx:170-227`<br>**Source** `docs/linear-master-plan.md:713` · `docs/integrations/scm-desktop.md:5` · `docs/status/IMPLEMENTATION_PLAN.md:2542,2602` · `docs/integrations/github-desktop-plan.md:143-169` | GitHub and SCM polling are implemented. Teams, Jira, design and calendar use normalized intake. Live subscriptions, provider sandboxes and complete replay remain open. GitHub outbound writes are deferred. See the provider breakdown in Section 3. |

### L7 · Navigation and administration

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F215 · Canonical workspace URLs, alias preservation and migration redirects | L7 | 🔄 Partial | `ui/src/App.tsx:129-148`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:625`<br>`ui/src/lib/workspaceLinks.ts:21-83`<br>`crates/desktop/src/lib.rs:176-265`<br>**Source** `docs/linear-master-plan.md:731` · `docs/status/IMPLEMENTATION_PLAN.md:1524` | Current redirects lack a complete historical alias and destination replay against migrated records. |
| F216 · Administrative policies, identity, credentials and operator console | L7 | 🔄 Partial | `crates/server/src/route_catalog.rs:175,370-372,405-407`<br>`crates/services/src/team_access.rs:34,54,124`<br>`ui/src/components/OperationsConsole.tsx:70,109`<br>`ui/src/components/WorkspaceDirectory.tsx:165`<br>`crates/server/src/setup.rs:150-155`<br>**Source** `docs/linear-master-plan.md:756` · `docs/status/IMPLEMENTATION_PLAN.md:2419,2438,2455` | Policy APIs exist. A single-owner setup and blocked provider endpoints prevent full organization sign-in certification. |
| F217 · Visual consistency and inclusive states | L7 | 🔄 Partial | `ui/src/pages/AuthPages.tsx:314-319`<br>`ui/src/components/AccountPasskeys.tsx:108-110`<br>`ui/e2e/workspace.spec.ts:28,128`<br>`ui/e2e/accessibility.spec.ts:58-70`<br>**Source** `docs/linear-master-plan.md:777` · `docs/status/IMPLEMENTATION_PLAN.md:158,469,732,1562,2149` | Chrome regression checks cover selected interaction states. Full interaction-state, native theme and assistive technology qualification remains open. |
| F218 · Production web certification under the former hosting model | L7 | ❓ Unknown | `docs/decisions/0028-rust-desktop-rewrite.md:4-11`<br>`docs/process/launch-readiness-2026-12-17.md:1-8`<br>`package.json:7-23`<br>**Source** `docs/linear-master-plan.md:792` | The former hosted runtime was retired. Historical launch notes and the active static site do not establish an external production web deployment. |

### L8 · Asks, reviews and integrations

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F219 · Asks portals, request discussions and approvals | L8 | 🔄 Partial | `crates/server/src/route_catalog.rs:271-277`<br>`crates/services/src/requests.rs:46,137,178,231,287`<br>`ui/src/components/RequestInbox.tsx:167,184`<br>`ui/src/pages/WorkspaceExtrasPages.tsx:239`<br>`crates/db/postgres/0001_initial.sql:2199`<br>**Source** `docs/linear-master-plan.md:812` · `docs/status/IMPLEMENTATION_PLAN.md:894,1562,2503,2562,2619` | Forms, approval, verification and conversations exist. Arbitrary custom fields, abuse review and live requester delivery remain open. |
| F220 · Provider-authorized code reviews | L8 | 🔄 Partial | `crates/server/src/route_catalog.rs:381-388`<br>`crates/services/src/reviews.rs:29,458,726`<br>`ui/src/pages/ReviewsPage.tsx:216-218,482`<br>`crates/services/src/github/sync.rs:1848,1932`<br>`crates/db/postgres/0001_initial.sql:2251`<br>**Source** `docs/linear-master-plan.md:828` · `docs/status/IMPLEMENTATION_PLAN.md:2503,2581,2637` | Local diffs, provider summaries and approval exist. No complete remote diff, thread synchronization and human-authorized provider merge. |
| F221 · Integration manifests, extension catalog, health and revocation | L8 | 🔄 Partial | `crates/server/src/route_catalog.rs:373-375`<br>`crates/services/src/connectors.rs:21,69,142,225,342`<br>`ui/src/components/WorkspaceControls.tsx:286`<br>`crates/db/postgres/0001_initial.sql:2212`<br>**Source** `docs/linear-master-plan.md:848` · `docs/status/IMPLEMENTATION_PLAN.md:2503,2523,2602` | Catalog, scoped installs, removal and health records exist. External manifest lifecycle, native OAuth and subscriptions remain incomplete. |

### L9 · AI and development agents

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F222 · AI gateway, retrieval, drafting, suggestions, summaries and spending controls | L9 | 🔄 Partial | `crates/server/src/route_catalog.rs:376-377`<br>`crates/services/src/model_gateway.rs:122-133,214,246,307-316`<br>`ui/src/components/WorkspaceControls.tsx:349`<br>`crates/db/postgres/0001_initial.sql:2344`<br>**Source** `docs/linear-master-plan.md:869` · `docs/status/IMPLEMENTATION_PLAN.md:2662,2680,2756` | Built-in summaries and local Ollama generation exist. External providers are disabled. Paid budgets and comprehensive source retrieval are unfinished. |
| F223 · Isolated coding jobs, validation and human-reviewed PR delivery | L9 | 🔄 Partial | `crates/server/src/route_catalog.rs:389-393`<br>`crates/services/src/isolated_runs.rs:341,592,784,837-842,913`<br>`ui/src/components/IsolatedRunsPanel.tsx:63`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:461`<br>`crates/db/postgres/0001_initial.sql:2579`<br>**Source** `docs/linear-master-plan.md:890` · `docs/status/IMPLEMENTATION_PLAN.md:2662,2719,2756` | Policy and validation records plus review decisions are wired. No provisioned disposable worker or verified remote PR publication. A solo owner can approve their own run. |
| F224 · Review agent, criteria, findings and human resolution | L9 | 🔄 Partial | `crates/server/src/route_catalog.rs:385-388`<br>`crates/services/src/reviews.rs:572,667,838,958`<br>`ui/src/pages/ReviewsPage.tsx:329`<br>`crates/db/postgres/0001_initial.sql:2290`<br>**Source** `docs/linear-master-plan.md:931` · `docs/status/IMPLEMENTATION_PLAN.md:2662,2737,2756` | Local added-line checks and decisions exist. Broader criteria, provider diff acquisition and automated review synchronization are missing. |
| F225 · Installable agent skills, delegation, approvals and results | L9 | 🔄 Partial | `crates/server/src/route_catalog.rs:241-243`<br>`crates/services/src/delegation.rs:92,145,190`<br>`ui/src/components/DelegatedWork.tsx:36`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:460`<br>`crates/desktop/src/lib.rs:876,922`<br>`crates/db/postgres/0001_initial.sql:2379`<br>**Source** `docs/linear-master-plan.md:941` · `docs/status/IMPLEMENTATION_PLAN.md:2662,2699,2756` | Built-in delegated work and skill installation exist. Third-party versioned packages and broader execution and approval workflows remain incomplete. |

### L10 · Installed clients

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F226 · Desktop and browser platform qualification | L10 | 🔄 Partial | `crates/desktop/src/lib.rs:940,997-1017`<br>`.github/workflows/desktop.yml:114-124,178-208`<br>`scripts/installer-matrix.mts:1-30`<br>**Source** `docs/linear-master-plan.md:953` · `docs/status/IMPLEMENTATION_PLAN.md:2190,2802` | Desktop and Chromium paths exist. Full browser and native platform qualification is unrecorded. |
| F227 · Android and iOS, touch, share, push, camera and background sync | L10 | ⏳ Pending | `docs/status/audit-scope.json:17-23`<br>`Cargo.toml:1-10`<br>`ui/package.json:6-25`<br>**Source** `docs/linear-master-plan.md:979` · `docs/desktop-plan.md:169` · `docs/status/IMPLEMENTATION_PLAN.md:2782` | Explicitly excluded by current scope. No iOS or Android application entry, mobile transport, share, push, camera or background sync implementation found. |

### L11 · Final enterprise certification

| Feature | Phase | Status | Evidence | What's Missing |
| --- | --- | --- | --- | --- |
| F228 · Enterprise performance, isolation, resilience and final certification | L11 | 🔄 Partial | `crates/server/tests/perf_budget.rs:125-238`<br>`.github/workflows/desktop.yml:122-150`<br>`ui/src/lib/localization.ts:34-60`<br>`docs/linear-master-plan.md:1000-1028`<br>**Source** `docs/linear-master-plan.md:1000` · `docs/status/IMPLEMENTATION_PLAN.md:2872,2889` | A two-workspace access denial and a synthetic scale trial passed. Full localization, cross-platform isolation, disaster recovery and monitored cutover still need evidence. |
| F229 · Optional entitlements and organizational usage administration | L11 | ✅ Done | `crates/server/src/route_catalog.rs:378`<br>`crates/server/src/rest_workspace.rs:118-137`<br>`crates/services/src/entitlements.rs:21-174`<br>`crates/db/postgres/0005_entitlement_history.sql:1-12`<br>`ui/src/components/WorkspaceUsage.tsx:12-117`<br>`ui/src/components/WorkspaceDirectory.tsx:121-129`<br>`crates/server/tests/phase4_completion_contract.rs:295-405`<br>`ui/e2e/directory.spec.ts:6-38,62-71`<br>`crates/services/tests/import_export_contract.rs:543-647`<br>`crates/services/src/phase4_areas1_4.rs:99-108,652-663`<br>`crates/services/src/import_export/linear_media.rs:199-216`<br>`crates/services/src/import_export/restore.rs:393-406`<br>**Source** `docs/linear-master-plan.md:1023` · `docs/status/IMPLEMENTATION_PLAN.md:2831,2852` | — |

## 6. Completion Summary

**136 of 229 Done (59.4%)**. 93 remain open, including 85 Partial, 1 Pending, 2 Broken and 5 Unknown. Desktop coverage is 134 of 185 (72.4%).

Excluding retired web certification (F218) and excluded mobile (F227), active coverage is **136 of 227 (59.9%)**. Counts use equal weights and give no credit for partial implementation. F228 remains open for L11.

| Phase or scope | Tracked | Done | Partial | Pending | Broken | Unknown | Done % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 2 | 1 | 1 | 0 | 0 | 0 | 50.0% |
| 1 | 10 | 7 | 3 | 0 | 0 | 0 | 70.0% |
| 2 | 9 | 3 | 4 | 0 | 0 | 2 | 33.3% |
| 3 | 36 | 33 | 3 | 0 | 0 | 0 | 91.7% |
| 4 | 86 | 69 | 17 | 0 | 0 | 0 | 80.2% |
| 5 | 16 | 11 | 4 | 0 | 0 | 1 | 68.8% |
| 6 | 13 | 6 | 7 | 0 | 0 | 0 | 46.2% |
| 7 | 13 | 4 | 6 | 0 | 2 | 1 | 30.8% |
| L0 | 2 | 0 | 2 | 0 | 0 | 0 | 0.0% |
| L1 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L2 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L3 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L4 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L5 | 6 | 1 | 5 | 0 | 0 | 0 | 16.7% |
| L6 | 5 | 0 | 5 | 0 | 0 | 0 | 0.0% |
| L7 | 4 | 0 | 3 | 0 | 0 | 1 | 0.0% |
| L8 | 3 | 0 | 3 | 0 | 0 | 0 | 0.0% |
| L9 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L10 | 2 | 0 | 1 | 1 | 0 | 0 | 0.0% |
| L11 | 2 | 1 | 1 | 0 | 0 | 0 | 50.0% |
| Desktop 0–7 | 185 | 134 | 45 | 0 | 2 | 4 | 72.4% |
| Extended L0–L11 | 44 | 2 | 40 | 1 | 0 | 1 | 4.5% |
| All tracked | 229 | 136 | 85 | 1 | 2 | 5 | 59.4% |
| Active final scope | 227 | 136 | 85 | 0 | 2 | 4 | 59.9% |

Phase 8 is a task overlay. Its four tasks reference nine distinct feature groups (F016, F018, F099, F114, F131, F134, F136, F167 and F216). Two are Done and seven are Partial, giving 22.2% on this overlapping view. T116 still requires a two-workspace qualification.

### Progress on the 89 partial features

Four groups met their implementation checks in this pass. These cover legacy schema translations (F024), current CLI, SDK and packaged guidance (F182), personal work tabs (F205) and optional usage controls (F229). The remaining 85 retain explicit outstanding work in Section 5. The 93 open rows also include the previous pending item, two broken release gates and five unknowns.

### Five blockers for the next release

| Priority | Blocker | Exit condition |
| --- | --- | --- |
| 1 | **Signed candidate and parity evidence** (F184–F185) | Bind approval, trust key, run ID and current proof for the 952 ledger entries to a clean release commit. |
| 2 | **Platform certification** (F019, F156, F173–F180) | Verify signed installers, OS integration, updates and rollback on clean Windows, macOS and Linux machines. |
| 3 | **Data recovery and ownership** (F139, F161, F163) | Demonstrate Google revocation and key recovery, sealed backups and a fresh PostgreSQL and S3 restore across two devices. |
| 4 | **Migration and interoperability** (F009–F011, F120–F125, F192–F199) | Replay the pinned reference, reconcile imported history and files, and qualify live clients and providers. |
| 5 | **End-user and operational scope** (F021, F166–F171, F218, F226–F228) | Verify sustained rendering and accessibility, isolation, incident response and scope decisions on retired web and excluded mobile. |

## 7. Critical Path to Final Phase

The following order combines explicit prerequisites in `docs/status/implementation-plan.json` with the later storage and provider work. **Blocked** indicates a failed or unmet prerequisite. Items already implemented can be qualified in that order.

1. **Blocked — establish a reproducible baseline.** Confirm clean package inputs, verify the reference tag, obtain sanitized fixtures and run the paired HTTP, UI, GraphQL and MCP comparisons. T001–T012 and F002–F012.
2. **Blocked — qualify online ownership and consistency.** Prove Google consent denial, private bucket setup, device vault restart, key fallback, disconnect and two-machine invalidation. Repeat concurrent writes and collaborative retry across separate installs and exercise stale issue edits and lost workers before trusting stateful migrations. T013–T034 and F014–F026, F035–F044. Use `docs/cloud.md:47-73` for the separate recovery trial.
3. **Blocked — close integrity and interoperability gaps.** Complete migration identity, graph, file and delta reconciliation, then repeat exports and independent restores. Validate mail, Sentry, GitHub retry behavior, agent receipts, event envelopes, restrictions and upstream clients. T035–T068, T073–T074, F115–F136 and L1–L3. Keep GitHub read-only until G0–G3 acceptance.
4. **Blocked — qualify daily and native workflows.** Test desktop, browser, editor, shortcut, navigation, drag/drop and host configurations. Include permissions, diagnostics redaction, accessibility and scale. T069–T103. Proposed targets include issue-list p95 ≤500 ms, search/write p95 ≤750 ms, propagation p95 ≤2 s, 100,000 issues, Lighthouse ≥95 and 4.5:1 contrast (`docs/linear-master-plan.md:1108-1128`). The database samples in Section 4 cover only part of these targets.
5. **Blocked — certify solo release.** T104 establishes updater trust. T105 reconciles all 952 historical contracts. T106 gates publication. T107–T109 qualify platform signing and artifacts. T110 needs recovery tests and all three platform paths. T111 needs T061 and T110. T112 requires T096, T103, T106 and T111. Bind approval to the exact commit and package digests before staged distribution. See `scripts/check-release-readiness.mts:94-117` and `.github/workflows/release-desktop.yml:322-375`.
6. **Blocked — establish multi-workspace operation.** T113 depends on T044, T097 and T112. Close T114–T116 with delegated administration, live IdPs and cross-workspace isolation. ADR 0029 describes a trusted-owner model. An organization deployment needs a supported credential boundary before certification.
7. **Blocked — finish external workflows and controlled agents.** T117–T124 cover extensions, intake and reviews. T125–T130 add attributable model use, skill grants, independent validation and human decisions. Verify provider-side PR delivery and revocation. T131 records the mobile exclusion. T132 requalifies the extended desktop and browser.
8. **Blocked — certify the final product.** T133–T134 cover verified usage controls. T135 still requires localization. T136 depends directly on T112, T116, T132 and T135. Require documented discrepancy resolution, recovery after new writes, security and accessibility acceptance, monitoring and no hidden dependency on Linear. See `docs/linear-master-plan.md:1187-1278`.

### Task-to-feature index in dependency order

The 136 items below are the delivery plan, not an additional 136 completed features. Each row gives the task’s source heading line in `docs/status/IMPLEMENTATION_PLAN.md`, its direct predecessors and the audit rows where implementation evidence and gaps are recorded. T003 and T012 name inferred areas instead of an F number. Task IDs and prerequisites come from the JSON plan. The array carries no completion field (`scripts/read-plan.mts:15-36`).

| Task | Track | Planned deliverable | Depends on | Feature references | Line |
| --- | --- | --- | --- | --- | --- |
| T001 | 1 | Fix raw localhost fallback copy breaking Playwright auth and account journeys | — | F217 | 158 |
| T002 | 1 | Bind contract, status and release evidence to an immutable candidate | T001 | F185 | 177 |
| T003 | 1 | Audit tracked .data provenance and enforce clean package inputs on every build | — | inferred Repository hygiene | 199 |
| T004 | 1 | Reproduce the tagged application in an isolated test environment | T003 | F002 | 219 |
| T005 | 1 | Extract and reconcile all 952 legacy contracts from the tag | T004 | F004 | 240 |
| T006 | 1 | Inventory authorized workspaces, clients and environment boundaries | T004 | F186 | 259 |
| T007 | 1 | Run identical authenticated HTTP, GraphQL, MCP and browser journeys against both targets | T002, T005, T006 | F009 | 279 |
| T008 | 1 | Record sanitized HTTP fixtures for all 307 reference routes | T007 | F010 | 300 |
| T009 | 1 | Capture all 99 reference pages in both themes | T007 | F011 | 321 |
| T010 | 1 | Validate seven Linear source selections with read-only canaries | T006, T007 | F187 | 339 |
| T011 | 1 | Enforce router, OpenAPI, DTO and protocol inventory drift checks | T002, T005 | F185, F012 | 360 |
| T012 | 1 | Exercise real migrated databases and browser failure paths in CI | T003, T007, T011 | inferred Testing | 381 |
| T013 | 2 | Add one-use browser handoff tokens for WebView and non-localhost passkeys | T012 | F016 | 410 |
| T014 | 2 | Wire native WebView passkey handoff and physical authenticator verification | T013 | F016 | 428 |
| T015 | 2 | Qualify interrupted collaborative writes, offline reconnect and mid-edit revocation | T013 | F209, F014 | 447 |
| T016 | 2 | Verify passkey re-enrollment of retired version-0 records and fallback UX | T014 | F016, F217 | 469 |
| T017 | 2 | Verify collaborative editor retry, conflict reconciliation and revocation states across reconnect | T015 | F209, F017 | 487 |
| T018 | 2 | Replace manual SAML XML and HMAC parsing with saml-rs X.509 XML-DSIG verification | T013 | F018 | 505 |
| T019 | 2 | Build an isolated 100k issue and 1M activity benchmark | T012 | F021 | 527 |
| T020 | 2 | Qualify ranked search and parser compatibility on Windows | T019 | F015 | 547 |
| T021 | 2 | Compare the first Vite login page in both themes | T009 | F020 | 567 |
| T022 | 3 | Extend schema comparison to partial indexes, raw SQL constraints and runtime behavior | T005, T013 | F024 | 593 |
| T023 | 3 | Qualify persistent OS keyring recovery on macOS Keychain and Linux Secret Service | T013 | F169 | 612 |
| T024 | 3 | Verify release-build loopback port lock, WebSocket origin checks and packaged CSP | T007 | F054 | 634 |
| T025 | 3 | Limit public intake and narrow desktop permissions | T024 | F054 | 654 |
| T026 | 3 | Add migration 0008 for durable effect receipts, delivery outbox and scoped external entity maps | T022 | F044, F191 | 675 |
| T027 | 3 | Recover startup failures and make recurring effects replay-safe | T026 | F044 | 693 |
| T028 | 3 | Qualify trusted HTTPS mail relay delivery, bounce handling and restart replay | T023, T025, T027 | F105 | 713 |
| T029 | 3 | Verify account recovery error states, throttling and disabled-relay UX in browser | T028 | F054, F217, F037 | 732 |
| T030 | 3 | Map every source entity, relationship and unresolved reference | T026 | F191 | 751 |
| T031 | 3 | Add migration 0009 for nested teams, workspace labels, aliases and cross-team portfolios | T030 | F188 | 769 |
| T032 | 3 | Preserve exact workflow states, duplicate links and intake decisions | T031 | F189 | 791 |
| T033 | 3 | Separate archive, tombstone, automatic close and recovery behavior | T027, T032 | F190 | 811 |
| T034 | 3 | Record actor and resource audit entries for every successful mutation | T027, T031 | F110 | 829 |
| T035 | 4 | Enforce document permissions on workspace list, search, export and sharing | T015, T031, T034 | F099 | 857 |
| T036 | 4 | Complete portfolio detail, multi-initiative associations and release-stage APIs | T022, T031 | F094, F208 | 876 |
| T037 | 4 | Add external requester verification, abuse throttling and status lookup for Ask intake | T025, T034 | F054, F219 | 894 |
| T038 | 4 | Authenticate Slack commands, shortcuts and interactive events by mapped member and channel | T023, T027, T031, T034 | F131 | 914 |
| T039 | 4 | Align email setup with signed intake and sender attribution | T023, T027, T034 | F132 | 933 |
| T040 | 4 | Replace custom SSO HMAC callbacks with openidconnect code exchange for GitHub, Google and OIDC | T023, T024, T031 | F136 | 953 |
| T041 | 4 | Prove crash-recovery and missed-interval catch-up for team-scoped scheduled automations | T027, T034 | F044, F213 | 974 |
| T042 | 4 | Restore domain facts and outbound subscription payloads | T005, T027, T034 | F121 | 993 |
| T043 | 4 | Deliver both webhook formats with filters and safe replay | T042 | F199 | 1012 |
| T044 | 4 | Align SCIM Groups with docs/integrations/saml-scim.md (scimGroupRoles, link-existing POST, empty-not-delete DELETE and audit) | T031, T034, T042 | F134, F110 | 1032 |
| T045 | 4 | Filter Sentry events and map severity with durable delivery IDs | T027, T042 | F133 | 1052 |
| T046 | 4 | Extend reviewed proposals to document and project changes | T034, T035, T036, T042 | F114 | 1072 |
| T047 | 4 | Dispatch email, digests and browser notifications according to preferences | T027, T028, T042 | F105 | 1093 |
| T048 | 4 | Compute selectable snapshot ranges and drillable capacity and dependency risks | T031, T042 | F107 | 1112 |
| T049 | 4 | Implement triage rotations, mandatory properties, wake-up and SLA escalation | T032, T041, T047 | F206 | 1131 |
| T050 | 4 | Compute recurring cycles, exceptions, capacity and burndown | T027, T042 | F207 | 1149 |
| T051 | 4 | Aggregate customer demand and track authorized outbound updates | T037, T039, T047 | F210 | 1169 |
| T052 | 4 | Attach commits and deployment events to release stages | T036, T043 | F211 | 1188 |
| T053 | 4 | Calculate metric dimensions and schedule scoped dashboard reports | T047, T048 | F212 | 1207 |
| T054 | 4 | Evaluate nested automation rules with priority and simulation | T041, T042 | F213 | 1226 |
| T055 | 4 | Persist source manifests, run state, checkpoints and reconciliation reports | T010, T027, T030 | F123 | 1247 |
| T056 | 4 | Discover all authorized teams, identities and historical graph pages | T031, T032, T033, T055 | F192 | 1267 |
| T057 | 4 | Import identities, workflows, identifiers, graph edges and history in dependency order | T023, T035, T042, T056 | F124 | 1284 |
| T058 | 4 | Reconcile attribution, tombstones and incremental changes | T057 | F193 | 1304 |
| T059 | 4 | Transfer authenticated media and rewrite embedded references | T057 | F194 | 1322 |
| T060 | 4 | Version complete portable archives with file checksums and private retrieval | T058, T059 | F125 | 1341 |
| T061 | 4 | Rehearse independent restoration and post-write recovery twice | T060 | F195 | 1361 |
| T062 | 4 | Implement workspace Relay connections, filters and compatible mutations | T031, T032, T035, T042 | F196 | 1383 |
| T063 | 4 | Qualify Team and Linear GraphQL profiles separately | T007, T062 | F116 | 1400 |
| T064 | 4 | Restore both tool catalogs, caller restrictions and replay behavior | T007, T035, T046, T060 | F120 | 1418 |
| T065 | 4 | Restore resources, prompts, shared identifiers and access semantics | T064 | F198 | 1436 |
| T066 | 4 | Exercise existing phase-template lifecycle and portfolio contract | T031, T036, T052 | F094 | 1456 |
| T067 | 4 | Close remaining HTTP and server-action differences through shared services | T008, T038, T040, T043, T044, T045, T049, T050, T051, T053, T054, T060, T063, T065, T066 | F004, F009, F185 | 1476 |
| T068 | 4 | Publish typed operation contracts for client work | T067 | F159 | 1495 |
| T069 | 5 | Resolve canonical workspace, team and nested object identifiers | T031, T067 | F146, F215 | 1524 |
| T070 | 5 | Preserve browser and native destinations through redirects and login | T069 | F146 | 1543 |
| T071 | 5 | Connect Ask rate-limit recovery, requester tracking link and revoked-link UX | T037, T068 | F219, F217 | 1562 |
| T072 | 5 | Connect workspace provider setup and real browser sign-in | T018, T040, T068 | F136, F018 | 1579 |
| T073 | 5 | Type all SDK operations and exercise them against a running server | T068 | F159 | 1599 |
| T074 | 5 | Pin and run the upstream SDK against the compatibility profile | T063, T073 | F197 | 1618 |
| T075 | 5 | Connect issue templates and durable draft management | T068 | F071 | 1637 |
| T076 | 5 | Autosave rich composer properties with retry and conflict handling | T075 | F200 | 1655 |
| T077 | 5 | Manage participants, watchers, links and presence in the issue drawer | T068 | F074 | 1673 |
| T078 | 5 | Add rich detail editing, hierarchy conversion and adjacent navigation | T070, T077 | F201 | 1691 |
| T079 | 5 | Persist saved-view edits, favorite folders and personal tab defaults | T031, T068 | F084, F205 | 1711 |
| T080 | 5 | Edit personal views, folder order and per-tab preferences | T079 | F084, F205 | 1732 |
| T081 | 5 | Virtualize large issue collections and add swimlanes and nested filtering | T019, T076, T079 | F075, F202 | 1750 |
| T082 | 5 | Centralize two selectable keyboard maps and palette commands | T078, T081 | F075, F203 | 1768 |
| T083 | 5 | Build portfolio and release detail journeys | T052, T066, T070 | F094, F211 | 1789 |
| T084 | 5 | Support nested timelines, multi-team updates and Pulse distribution | T047, T083 | F208 | 1807 |
| T085 | 5 | Complete nested knowledge navigation, rich embeds, templates, grants and export | T017, T035, T068, T070 | F099, F209 | 1828 |
| T086 | 5 | Expose priority inbox groups, reminders and delivery preferences | T047, T068 | F105, F204 | 1850 |
| T087 | 5 | Add triage controls and cycle exception and capacity views | T049, T050, T068 | F206, F207 | 1868 |
| T088 | 5 | Connect demand filters, customer updates, dashboards and scheduled reports | T051, T053, T068 | F210, F212 | 1888 |
| T089 | 5 | Build nested rule simulation, approval and recovery controls | T046, T054, T068 | F114, F213 | 1905 |
| T090 | 5 | Display import source scope, reconciliation, checkpoints and restore | T061, T068 | F123, F124, F125 | 1922 |
| T091 | 5 | Unify audit filters, dashboard editing, provider health, policy and queue recovery | T034, T072, T088, T089, T090 | F143 | 1940 |
| T092 | 5 | Deliver authorized inbox events through native notifications | T047, T086 | F150 | 1960 |
| T093 | 5 | Connect native file selection and drops to issue attachments | T059, T078 | F154 | 1979 |
| T094 | 5 | Align host-specific MCP setup for Cursor, Claude, Codex, VS Code and Windsurf | T065, T068 | F155 | 1999 |
| T095 | 5 | Test editor secret migration, revocation and real issue links | T070, T073, T094 | F155 | 2019 |
| T096 | 5 | Synchronize installed guidance, CLI commands and SDK examples | T073, T074, T091, T095 | F182 | 2036 |
| T097 | 6 | Generate the credential, role, resource and transport authorization matrix | T016, T029, T035, T044, T067, T071, T073, T084, T085, T091, T092, T093, T095, T096 | F167, F138, F139 | 2065 |
| T098 | 6 | Inject abrupt termination, storage failures and host power interruption | T027, T061, T090, T093 | F161 | 2084 |
| T099 | 6 | Redact logs, diagnostics and recovery evidence and expose job health | T027, T097 | F169 | 2104 |
| T100 | 6 | Gate sustained large-workspace performance on reference hardware | T019, T020, T081, T085, T087 | F166 | 2128 |
| T101 | 6 | Extend inclusive review across authenticated screens and all interaction states | T009, T016, T021, T029, T070, T071, T072, T080, T082, T083, T084, T085, T086, T087, T088, T089, T090, T091, T095 | F170, F217 | 2149 |
| T102 | 6 | Replace matrix printouts with executable package qualification jobs | T002, T003, T092, T093, T094, T097, T098, T099, T100, T101 | F171 | 2170 |
| T103 | 6 | Qualify supported browsers and native shells on the OS matrix | T092, T093, T094, T101, T102 | F226 | 2190 |
| T104 | 7 | Require verified updater manifests and installers on every path | T002, T102, T103 | F173 | 2219 |
| T105 | 7 | Reconcile every legacy row with executable evidence or reviewed disposition | T005, T008, T043, T063, T065, T067, T074, T096, T097, T099, T100, T101, T103, T104 | F185 | 2241 |
| T106 | 7 | Block publication until the exact candidate passes all release prerequisites | T002, T102, T104, T105 | F184 | 2261 |
| T107 | 7 | Sign, notarize, staple and verify macOS DMGs | T104 | F177 | 2284 |
| T108 | 7 | Require Authenticode on Windows NSIS and MSI packages | T104 | F178 | 2304 |
| T109 | 7 | Verify DEB and AppImage identity, provenance and checksums | T104 | F179 | 2324 |
| T110 | 7 | Rehearse signed previous-version upgrades with preflight backups | T098, T106, T107, T108, T109 | F174 | 2346 |
| T111 | 7 | Rehearse offline binary and data rollback after new writes | T061, T110 | F176, F163 | 2367 |
| T112 | 7 | Run the solo release decision, staged distribution and rollback monitoring | T096, T103, T106, T111 | F184 | 2390 |
| T113 | 8 | Enforce private-team policy, delegated roles and credential revocation across organizations | T044, T097, T112 | F216, F134 | 2419 |
| T114 | 8 | Add multi-workspace private-team policy, domain restrictions and delegated roles to workspace directory | T113 | F216 | 2438 |
| T115 | 8 | Expose organization sign-in, private-team policy and credential administration | T072, T091, T113, T114 | F216 | 2455 |
| T116 | 8 | Qualify all eight open organization checks across two isolated workspaces | T016, T017, T038, T072, T085, T089, T097, T115 | F016, F018, F099, F114, F131, F134, F136, F167 | 2475 |
| T117 | L8 | Add migration 0010 for scoped requests, conversations, provider installations and review state | T116 | F219, F220, F221 | 2503 |
| T118 | L8 | Validate extension manifests, grant scopes, installation health and revocation | T117 | F221 | 2523 |
| T119 | L8 | Implement Teams, Jira, design and calendar adapters with diagnostics and replay | T118 | F214 | 2542 |
| T120 | L8 | Add scoped Ask forms, requester conversations, approvals and status | T071, T117 | F219 | 2562 |
| T121 | L8 | Implement provider-authorized review inbox, diffs, threads, criteria and merge checks | T118 | F220 | 2581 |
| T122 | L8 | Expose extension discovery, consent, health, replay and removal | T119 | F214, F221 | 2602 |
| T123 | L8 | Build portal designer, requester status and approver views | T120 | F219 | 2619 |
| T124 | L8 | Build the review inbox, diff, discussion and explicit merge workflow | T118, T121 | F220 | 2637 |
| T125 | L9 | Persist delegated runs, budgets, evidence, findings and human decisions | T116, T117 | F222, F223, F224, F225 | 2662 |
| T126 | L9 | Gate generation by permission, explicit provider selection and spending limits | T035, T113, T125 | F222 | 2680 |
| T127 | L9 | Version skill installation and bind delegated work to approvals and attributable results | T046, T125 | F225 | 2699 |
| T128 | L9 | Validate proposed changes in isolated workspaces and prepare reviewed pull requests | T121, T126, T127 | F223 | 2719 |
| T129 | L9 | Run review criteria against a pinned diff and store attributable findings | T121, T126, T127 | F224 | 2737 |
| T130 | L9 | Expose drafts, suggestions, summaries, budgets and human review for agent output | T124, T128, T129 | F222, F223, F224, F225 | 2756 |
| T131 | L10 | Record the explicit mobile exclusion and reopening requirements | T116 | F227 | 2782 |
| T132 | L10 | Repeat desktop and browser certification on the extended product | T122, T123, T125, T130, T131 | F226 | 2802 |
| T133 | L11 | Implement optional organization entitlements and usage accounting | T113, T116, T125, T132 | F229 | 2831 |
| T134 | L11 | Expose usage, allowances and policy changes to authorized administrators | T133 | F229 | 2852 |
| T135 | L11 | Localize desktop workflows and verify layout and accessible formatting | T132, T134 | F228 | 2872 |
| T136 | L11 | Certify enterprise scale, isolation, recovery and monitored cutover | T112, T116, T132, T135 | F228 | 2889 |

## 8. Assumptions, doc contradictions and anything not determined

### Assumptions and evidence standard

- **Follow-up scope.** The development request authorizes implementation and verification. The initial 89 Partial rows remain the denominator for this pass. F024 measures the documented schema translations and tests. F205 uses the newest accessible team preference in a workspace and supports list and card layouts. The default API feed stays scoped to the current team unless a session requests workspace scope. F229 counts live issue attachments and monthly additions in UTC. A purge frees capacity while the historical addition remains. Commercial billing is excluded by the product plan.
- **Retry boundaries.** Missed schedule slots evaluate currently eligible issues that existed at the slot. Historical issue values are not reconstructed. A rule definition change starts a fresh schedule. MCP receipts expire after 24 hours. Browser checks use the isolated test profile, with no live personal sign-in or external delivery.

- **Snapshot.** The audit covers working-tree changes based on `a5f66fcb5345521b72bb4841061e625821354eec`. The initial Git status had no changed files. A later status reported a separate deletion of `PLAN.md` during the audit. Its committed contents were already read. I did not delete or restore it. Both reports existed at the start. The subsequent development request expanded the earlier report-only scope to implementation, configuration and test changes. Migration 0005 adds a workspace policy change history. Existing installations must complete the backup prerequisite before upgrading.
- **Counting.** Stable one-based feature positions preserve the plan’s F references. The JSON uses six fields, English status values and evidence arrays. The Markdown adds icons. A dash means no specific missing implementation at that scope. New cloud semantics replace retired storage and authentication descriptions in their existing groups. Provider milestones, earlier plans, 136 delivery tasks and 952 protocol obligations are mapped into these groups and never summed as additional completed features. Section 3 supplies finer-grained scope. The broader rollup retains both historical exclusions to make the denominator explicit.
- **Feature versus qualification.** Done requires connected code for the named capability. API-only checks end at their stated transport. UI claims require the client path as well. The cited locations are selected anchors in the call chain. Test definitions alone do not establish a successful live run. Partial can indicate that the deliverable explicitly requires a missing trial. Unknown is reserved for external acceptance with no decisive current result. Broken includes deterministic logic mismatches even if a failure was not exercised.
- **Full-text inventory.** All 114 tracked Markdown inputs present at discovery and 11 JSON/CSV documents were read locally in chunks and indexed, including historical reports, decisions, hidden plans, templates and the previous versions of both outputs. Binary illustrations under docs consist of a demo GIF and 14 screenshots. They were inventoried as media, not used as proof of behavior. Third-party packages, build caches, private environment values and database contents were excluded. No live workspace was accessed.
- **Scope precedence.** `README.md:7-14`, `docs/decisions/0029-personal-postgres.md:3-17` and `docs/cloud.md:3-37` control current installation and recovery. `docs/status/IMPLEMENTATION_PLAN.md:18-32` controls delivery ordering. The final replacement vision is `docs/linear-master-plan.md:1000-1028`. The historical plans remain useful for compatibility and explicit gaps.

### Conflicting records and unresolved questions

| Record | Resolution in this report |
| --- | --- |
| `a5f66fc:PLAN.md:3-20` asserts 134/134 and 229/229. The existing status files at HEAD had 126 Done. | The task array contains 136 tasks with no status field. The prior 55-task checklist was superseded (`docs/status/RELEASE_READINESS.md:3-8`). Git history shows the completion claim at 576be9d followed by further implementation. All ratings were reassessed. |
| `docs/status/IMPLEMENTATION_PLAN.md:12-32` describes 98 open features. The pre-edit coverage command found 103 non-Done. | The counts describe earlier audits. Seven repaired task links are reflected in Section 7. Current totals come from the 229 JSON rows. |
| `docs/status/audit-scope.json:9-23` records the reference tag as unavailable. | `git rev-parse 'v0.1.0-reference^{}'` returned `aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e` and the reference script matched 952 declarations. A live paired replay was not found. |
| `docs/desktop-plan.md:1-21`, `docs/desktop-user-guide.md:12-27` and former installer evidence describe SQLite, WAL, local folders and offline rollback. | Commit 46c4127 moved the personal workspace to PostgreSQL and S3. SQLite files are left in place without import. Fresh-target restore is implemented. The native rollback command returns instructions (`crates/desktop/src/lib.rs:832-834`). |
| `a5f66fc:.agents/skills/verk/references/development.md:9-24`, older ADRs and web operations guides assume Next.js, public endpoints and offline outbox. | The updated bundled skill follows the desktop code and current storage guidance. Commit 442135e replaced the active application. The current deployment has no local replica or offline write queue (`docs/cloud.md:19`). Historical webhooks, public links and identity integrations require a reachable transport beyond this loopback-only installation to serve remote consumers. No public deployment was inferred. |
| Legacy identity and team administration coexist with owner-only setup. | Browser debug tests branch at `crates/cli/src/main.rs:117-129`. Personal mode denies most auth routes (`crates/server/src/setup.rs:150-155`). Password and TOTP remain in code. GitHub and SCM connections do not establish a second Verk owner. |
| `docs/status/IMPLEMENTATION_PROGRESS.md:7-42,64-66` describes progress across 78 feature tasks. | The file explicitly disclaims acceptance. Commit c47c449 added solo self-approval, 326af13 added GitHub and a5f66fc added broader providers. T128 still lacks independent execution and publication evidence. |
| Legacy parity and release evidence use different clocks. | `docs/parity.md:7-21` lists 99 pages, 307 handlers, 108 actions, 81 Verk and 45 Linear tools, 17 jobs, 83 domain events, 45 webhooks and 51 Team and 116 Linear operations. The historical ledger describes implementation mappings. Full current acceptance requires independent signed evidence. |
| Earlier raw-localhost browser failures and historical passing results | Descriptive links now exist at `ui/src/pages/AuthPages.tsx:314-319` and `ui/src/components/AccountPasskeys.tsx:108-110`. Local Chrome tests now cover the sign-in fallback and passkey cancellation. Packaged WebView behavior needs a separate check. |
| Current external status | Live OAuth consent, credential recovery, hosted persistence, lost device, real provider scopes, signed platform artifacts, production telemetry and the existence of any approvals outside the checkout could not be established. No inference about external deployments follows from this review. |

### Cross-cutting gaps (inferred)

| Area | Evidence and implication |
| --- | --- |
| Auth | `crates/server/src/setup.rs:150-155`, `crates/server/src/lib.rs:78-83`, `ui/e2e/cloud-setup.spec.ts:22-46`. Add acceptance against the production owner gate to distinguish supported identity journeys from debug-only login. |
| Authorization and security | `crates/services/src/github/mod.rs:198-262`, `crates/services/src/scm/mod.rs:172-187`, `crates/server/tests/authorization_matrix.rs:71-152`. Verify every new private resource across revoked sessions, scoped tokens, guests and different workspaces. Direct database access remains outside the app’s enforcement. |
| Error handling | `crates/services/src/knowledge.rs:618-657`, `crates/domain/src/error.rs:78-81`, `crates/services/src/backup.rs:332-384`. Exercise lost-update responses, partial restores and retry guidance before trusting automated recovery. |
| Testing | `crates/server/tests/perf_budget.rs:125-238` measures disposable PostgreSQL data. Add sustained packaged WebView and slow-network trials. |
| CI/CD | `.github/workflows/desktop.yml:20-32,147-163` and `scripts/check-contract-drift.mts:12-39` enforce local contracts. Hosted CI and signed installer execution still require retained evidence. |
| Observability | `crates/services/src/jobs.rs:926`, `crates/services/src/operations.rs:56-100`, `crates/server/src/lib.rs:170-217`. Health queries and warnings exist. No demonstrated alert delivery or operator response for stale synchronization, failed jobs and collection backlog. |
| Docs and maintenance | `crates/server/src/openapi.rs:168-196`, `crates/server/src/setup.rs:131-137`. Inventory separately registered setup routes and check remaining historical deployment material. |
| Repository hygiene | `git ls-files .data/db` counted 1,908 paths. `git log -1 -- .data` identifies dff08da. `scripts/package-inputs.mts:5-19` screens packaged resources. The tracked database tree still needs a provenance decision. File count alone establishes no secret exposure. |

### Documentation register

Line counts refer to the initial snapshot. The two original report versions can be retrieved from the audited commit. The index includes supporting material without treating historical completion claims as current evidence.

| Source at audit start | Lines | Title or structured input |
| --- | --- | --- |
| `.agents/skills/verk/SKILL.md` | 33 | Verk |
| `.agents/skills/verk/references/development.md` | 32 | Developing Verk |
| `.agents/skills/verk/references/domain-model.md` | 50 | Verk domain model |
| `.agents/skills/verk/references/mcp-operations.md` | 96 | Verk MCP operations |
| `.github/ISSUE_TEMPLATE/bug_report.md` | 17 | bug_report.md |
| `.github/ISSUE_TEMPLATE/docs_issue.md` | 11 | docs_issue.md |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 11 | feature_request.md |
| `.github/PULL_REQUEST_TEMPLATE.md` | 15 | PULL_REQUEST_TEMPLATE.md |
| `.kilo/plans/1798207940609-complete-phases-4-7.md` | 213 | Complete Verk Phases 4-7 |
| `AGENTS.md` | 41 | Verk — agent working guide |
| `CHANGELOG.md` | 394 | Changelog |
| `CODE_OF_CONDUCT.md` | 123 | Contributor Covenant Code of Conduct |
| `CONTRIBUTING.md` | 32 | Contributing to Verk |
| `PLAN.md` | 35 | Verk — Local-First Linear Replacement |
| `README.md` | 84 | Verk |
| `SECURITY.md` | 37 | Security policy |
| `crates/services/tests/fixtures/linear/README.md` | 32 | Linear's published GraphQL schema, pinned |
| `docs/README.md` | 83 | Verk documentation |
| `docs/accessibility.md` | 60 | Accessibility |
| `docs/agent-quickstart.md` | 119 | Agent quickstart |
| `docs/architecture.md` | 255 | Architecture |
| `docs/cloud.md` | 73 | Verk on trusted computers |
| `docs/data-model.md` | 157 | Data model |
| `docs/decisions/0001-vercel-neon-only-no-docker.md` | 36 | ADR 0001 — Vercel + Neon only, no Docker |
| `docs/decisions/0002-pwa-only-no-native-shells.md` | 27 | ADR 0002 — The installed PWA is the only client |
| `docs/decisions/0003-additive-migrations.md` | 32 | ADR 0003 — Migrations are additive-only |
| `docs/decisions/0004-domain-events-then-handlers.md` | 41 | ADR 0004 — Services record domain events, handlers consume them |
| `docs/decisions/0005-workflow-status-vs-coarse-status.md` | 36 | ADR 0005 — Every issue carries a workflow status and a coarse status |
| `docs/decisions/0006-optional-external-collaboration.md` | 31 | ADR 0006 — Realtime collaboration is a separate, optional process |
| `docs/decisions/0007-mcp-idempotency-and-runs.md` | 33 | ADR 0007 — Every MCP write is idempotent, runs can be undone |
| `docs/decisions/0008-one-services-layer.md` | 32 | ADR 0008 — One services layer behind UI, REST, GraphQL, MCP and sync |
| `docs/decisions/0009-offline-outbox-supersession.md` | 36 | ADR 0009 — The offline outbox — supersession, rebase-once, parked conflicts |
| `docs/decisions/0010-staged-rollout-flags.md` | 32 | ADR 0010 — New surfaces ship behind opt-in production flags |
| `docs/decisions/0011-staged-surfaces-ga-opt-out-flags.md` | 42 | ADR 0011 — Staged surfaces are GA, their flags become opt-out |
| `docs/decisions/0012-mcp-two-protocol-eras.md` | 41 | ADR 0012 — One MCP endpoint serves two protocol eras |
| `docs/decisions/0013-agent-surface-contract.md` | 57 | ADR 0013 — The agent surface is a contract, held by a test |
| `docs/decisions/0014-optional-container-packaging.md` | 61 | ADR 0014 — Container packaging is optional and lives beside the Vercel deploy |
| `docs/decisions/0015-object-storage-is-a-driver.md` | 50 | ADR 0015 — Object storage is a driver, not a vendor |
| `docs/decisions/0016-the-database-is-never-seeded.md` | 55 | ADR 0016 — The database is never seeded |
| `docs/decisions/0017-linear-drop-in-parity.md` | 42 | ADR 0017 — Verk targets Linear drop-in parity |
| `docs/decisions/0018-workflow-state-at-the-boundary.md` | 58 | 0018-workflow-state-at-the-boundary.md |
| `docs/decisions/0019-mcp-oauth-dynamic-registration.md` | 54 | ADR 0019 — MCP hosts sign in with OAuth and register themselves |
| `docs/decisions/0020-linear-shaped-graphql-schema.md` | 47 | ADR 0020 — A Linear-shaped GraphQL schema lives beside Verk's |
| `docs/decisions/0021-workspace-credentials.md` | 35 | ADR 0021 — Workspace credentials and the raw Authorization header |
| `docs/decisions/0022-imports-keep-source-identifiers.md` | 53 | ADR 0022 — Imports keep the source's identifiers, creators and dates |
| `docs/decisions/0023-linear-keymap-default.md` | 34 | ADR 0023 — The Linear keymap is the default |
| `docs/decisions/0024-canonical-linear-urls.md` | 32 | ADR 0024 — Linear-shaped URLs become the canonical ones |
| `docs/decisions/0025-virtualised-issue-list.md` | 28 | ADR 0025 — The issue list is virtualised with @tanstack/react-virtual |
| `docs/decisions/0026-installed-clients-beside-the-pwa.md` | 52 | ADR 0026 — Installed clients ship beside the PWA |
| `docs/decisions/0027-asks-reviews-and-agents-in-scope.md` | 54 | ADR 0027 — Asks, Reviews and coding agents are in scope |
| `docs/decisions/0028-rust-desktop-rewrite.md` | 65 | ADR 0028 — Verk becomes a local-first desktop app with a Rust backend |
| `docs/decisions/0029-personal-postgres.md` | 17 | 0029. Personal PostgreSQL workspaces |
| `docs/decisions/README.md` | 64 | Architecture decision records |
| `docs/deployment.md` | 108 | Deployment and operations |
| `docs/desktop-plan.md` | 176 | Verk desktop rewrite — the final plan |
| `docs/desktop-user-guide.md` | 108 | Current desktop quick start |
| `docs/desktop-workflows.md` | 47 | Desktop workflows |
| `docs/docker.md` | 273 | Running Verk in Docker |
| `docs/environments.md` | 97 | Environments, controls and revisions |
| `docs/i18n.md` | 43 | Languages (i18n) |
| `docs/integrations/email-intake.md` | 21 | Email intake |
| `docs/integrations/github-desktop-plan.md` | 169 | GitHub for Verk desktop |
| `docs/integrations/github-gitlab.md` | 75 | GitHub and GitLab |
| `docs/integrations/saml-scim.md` | 35 | SAML and SCIM |
| `docs/integrations/scm-desktop.md` | 32 | Source Code Providers for Verk Desktop (GitHub, GitLab, Bitbucket, Azure DevOps) |
| `docs/integrations/sentry.md` | 24 | Sentry |
| `docs/integrations/slack.md` | 43 | Slack |
| `docs/knowledge-phases-agents.md` | 156 | Knowledge, Phases & the Agent Control Plane |
| `docs/linear-change-register.md` | 335 | Remaining work — contracts, change register and iterations |
| `docs/linear-dropin-plan.md` | 226 | Verk as a Linear drop-in — implementation plan |
| `docs/linear-master-plan.md` | 1301 | VERK — Complete Linear Replacement Development Master Plan |
| `docs/linear-parity-matrix.md` | 146 | Linear parity matrix |
| `docs/linear-parity-report.md` | 132 | Verk vs Linear — parity report |
| `docs/linear-remaining-development.md` | 975 | Verk · Remaining Linear replacement work |
| `docs/linear-remaining-tasks.md` | 1051 | Remaining Linear replacement work — the execution task list |
| `docs/linear-remaining-work.csv` | 496 | linear-remaining-work.csv |
| `docs/linear-replacement-plan.md` | 317 | Linear → Verk — the final implementation plan |
| `docs/linear-task-list.md` | 942 | Linear replacement — the master task list |
| `docs/local-database.md` | 55 | A local database for development |
| `docs/mcp.md` | 271 | MCP server |
| `docs/migrations.md` | 49 | Migrations |
| `docs/parity.md` | 1023 | Verk Parity Inventory |
| `docs/performance.md` | 50 | Performance |
| `docs/process/README.md` | 17 | Process records |
| `docs/process/final-audit-report.md` | 352 | Verk — Final-Phase Audit & Status Report |
| `docs/process/ga-checklist.md` | 41 | Verk GA candidate checklist |
| `docs/process/knowledge-closure-history.md` | 127 | Knowledge, phases and agents — closure history |
| `docs/process/launch-readiness-2026-12-17.md` | 84 | Verk — product completion and launch readiness |
| `docs/process/live-qa-log.md` | 117 | Live QA log — production-readiness pass (15 December 2026) |
| `docs/process/plans/2026-11-13-verk-remaining-linear-features.md` | 168 | Remaining Linear features implementation plan |
| `docs/process/roadmap-completion.md` | 32 | Twelve-month roadmap completion |
| `docs/process/ship-plan.md` | 864 | Ship plan |
| `docs/process/ship-report.md` | 3537 | Verk — Ship Readiness Report |
| `docs/process/vision.md` | 88 | Verk — the founding vision |
| `docs/reference/error-codes.md` | 41 | Error codes |
| `docs/reference/rate-limits.md` | 44 | Rate limits |
| `docs/runbooks/backup-restore.md` | 102 | Backup and restore |
| `docs/runbooks/desktop-cutover.md` | 30 | Desktop Cutover and Rollback |
| `docs/runbooks/incident-response.md` | 55 | Runbook — incident response |
| `docs/runbooks/macos-signing.md` | 28 | macOS Signing and Notarization |
| `docs/runbooks/secret-rotation.md` | 90 | Runbook — rotating secrets |
| `docs/runbooks/windows-signing.md` | 20 | Windows Authenticode Signing |
| `docs/slack-app-manifest.json` | 58 | slack-app-manifest.json |
| `docs/status/DEVELOPMENT.md` | 70 | Desktop development report |
| `docs/status/IMPLEMENTATION_PLAN.md` | 3237 | Verk development implementation plan |
| `docs/status/IMPLEMENTATION_PROGRESS.md` | 66 | Verk development progress |
| `docs/status/PROJECT_STATUS_REPORT.md` | 2121 | Verk project status report |
| `docs/status/RELEASE_READINESS.md` | 135 | Release readiness |
| `docs/status/audit-coverage.json` | 207 | audit-coverage.json |
| `docs/status/audit-scope.json` | 44 | audit-scope.json |
| `docs/status/evidence/accessibility.md` | 8 | Accessibility Evidence |
| `docs/status/evidence/catalog.json` | 1077 | catalog.json |
| `docs/status/evidence/catalog.schema.json` | 58 | catalog.schema.json |
| `docs/status/evidence/hardening.md` | 17 | Hardening Evidence |
| `docs/status/evidence/installer-smoke.md` | 13 | Installer Smoke Evidence |
| `docs/status/implementation-plan.json` | 6548 | implementation-plan.json |
| `docs/status/parity-ledger.json` | 22194 | parity-ledger.json |
| `docs/status/parity-mapping.json` | 7377 | parity-mapping.json |
| `docs/status/project-status.json` | 3023 | project-status.json |
| `docs/status/reference/issue.json` | 39 | issue.json |
| `docs/testing.md` | 123 | Testing |
| `docs/troubleshooting.md` | 86 | Troubleshooting |
| `docs/webhooks.md` | 185 | Webhooks |
| `extensions/vscode/README.md` | 40 | Verk for VS Code |
| `sdk/README.md` | 93 | Verk TypeScript SDK |
