# Verk project status report

**26 December 2026 · v0.2.0 working tree · NO-GO**

**96 of 185 current desktop checks are Done (51.9%).** The issue editing, planning and knowledge journeys run in Chromium. A production upgrade can stop before download, and startup opens and migrates the database before it takes the intended safety copy. No signed installation has been certified. See [verification](#verification), [counts](#counts) and [critical path](#path).

This is a local audit of `b3973052f1705027bae2bd73ab7ab0b79c66cb49` plus 92 modified and 90 untracked files, including the two pre-existing reports. The [JSON array](project-status.json) has 229 rows. Numeric phases are the desktop target. L0–L11 describe 44 broader historical requirements separately. Their scopes overlap. Repository paths and line numbers refer to this working tree. V1–V10 identify command results in Section 4.

## Section 1. Project Overview

| Package or app | Language and runtime | Framework | Project type | Entry point | Key dependencies and manifest |
|---|---|---|---|---|---|
| Root Verk | Rust 2024 and Bun 1.4.5 | Cargo resolver 2 | Workspace and task runner | `Cargo.toml:1-14`, `package.json:4-22` | Six workspace crates, Bun scripts. No root JS packages declared |
| verk-domain | Rust | Serde | Domain library | `crates/domain/src/lib.rs:1` | Models, permissions, IDs, search, errors, signatures. `crates/domain/Cargo.toml:7-17` |
| verk-db | Rust and SQL | SQLx, SQLite | Persistence library | `crates/db/src/lib.rs:1`, `pool.rs:91` | Tokio, migrations, SHA-2 and domain. `crates/db/Cargo.toml:7-16` |
| verk-services | Rust | Tokio | Business logic and queued work | `crates/services/src/lib.rs:51-70` | DB, domain, auth, HTTP, storage, Yrs. `crates/services/Cargo.toml:7-38` |
| verk-server | Rust | Axum, Tower, async-graphql | Loopback REST, GraphQL, WebSocket, MCP, webhooks, static SPA and in-process worker | `crates/server/src/lib.rs:30-84` | Services, DB, domain, Tokio and Yrs. `crates/server/Cargo.toml:7-31` |
| verk-cli | Rust | Clap | Headless server and operator CLI | `crates/cli/src/main.rs:69-93` | Server, services, DB, domain and syn. `crates/cli/Cargo.toml:7-24` |
| verk-desktop | Rust, native WebView | Tauri 2 | Desktop executable and native library | `crates/desktop/src/main.rs:3`, `crates/desktop/src/lib.rs:631` | Server, services, domain, Tauri plugins. `crates/desktop/Cargo.toml:10-41` |
| verk-desktop-ui | TypeScript, browser/WebView | React 19, Vite 6, Tailwind 4 | Client-rendered SPA | `ui/index.html`, `ui/src/main.tsx:1-29`, `ui/src/App.tsx:64-118` | Router, TanStack Query, Tauri. `ui/package.json:5-40` |
| @verk/sdk | TypeScript, Fetch | No framework | Private client library | `sdk/verk.ts:44` | TypeScript for development, no declared runtime packages. `sdk/package.json:1-12` |
| verk extension 0.1.0 | JavaScript, VS Code ≥1.90 | VS Code extension API | Editor commands | `extensions/vscode/package.json:6-14`, `extension.js:35-85` | Editor host, SecretStorage and Fetch. Node test runner |

The desktop executable or `verk serve` starts the same router. The server serves built files with SPA fallback and drains jobs in batches every 60 seconds. The default is `127.0.0.1:23817`. Vite proxies `/api` on 23818 during development. Tests override the API port to 23819. See `crates/server/src/lib.rs:29-84`, `crates/services/src/config.rs:130-144`, `ui/vite.config.ts:7-18` and `ui/playwright.config.ts:9-39`. No separate queue daemon, mobile package, gRPC service or SSR runtime appears in the active manifests.

### Direct dependency inventory

The following covers every direct declaration, including development and build dependencies. Versions resolve in `Cargo.lock`, `ui/bun.lock` and `sdk/bun.lock`. The Cargo lock has 701 named package records (counted with `rg -c "^name = " Cargo.lock`) including workspace crates, transitive dependencies, platform alternatives and multiple versions. A declaration alone does not demonstrate runtime use.

| Purpose | Direct dependencies |
|---|---|
| Runtime and transport | `tokio` async runtime and timers, `futures` stream utilities, `axum` handlers and WS, `http` types, `tower` services, `tower-http` static files, limits and tracing, `reqwest` outbound HTTPS via rustls, `url` address parsing |
| Protocols and data | `async-graphql` schema/execution, `async-graphql-axum` adapter, `async-graphql-parser` test fixture parsing, `serde` serialization, `serde_json` JSON, `sqlx` SQLite access and migration support, `yrs` document CRDT, `csv` tabular transfer, `zip` diagnostics and archives |
| Credentials and encoding | `argon2` password hashing, `bcrypt` prior hash verification, `aes-gcm` encrypted secrets, `keyring` OS credentials, `hmac` authentication tags, `sha1` TOTP, `sha2` digests and signatures, `base64` and `hex` encodings, `rand` random material, `uuid` identifiers |
| Runtime utilities | `chrono` dates, `regex` parsing, `directories` platform data paths, `clap` command arguments, `syn` Rust syntax for exported types, `anyhow` app errors, `thiserror` typed errors, `tracing` events, `tracing-subscriber` filtered logs |
| Native build and integration | `tauri-build` build-time setup, `tauri` shell and tray. Each `tauri-plugin-` suffix names its function — `autostart`, `deep-link`, `dialog`, `global-shortcut`, `notification`, `single-instance`, `updater`, `window-state`. Root build script invokes `@tauri-apps/cli@2` via bunx |
| SPA runtime | `react` component model, `react-dom` rendering, `react-router-dom` browser navigation, `@tanstack/react-query` server state, `@tauri-apps/api` native events, `@tauri-apps/plugin-updater` update controls, `@fontsource-variable/inter` interface type, `@fontsource-variable/jetbrains-mono` monospace |
| Build and type system | `typescript` static checking in UI and SDK, `@types/react` and `@types/react-dom` declarations, `vite` bundling and proxy, `@vitejs/plugin-react` React transform, `tailwindcss` utilities, `@tailwindcss/vite` CSS build integration |
| Client verification | `vitest` test runner, `jsdom` browser DOM, `@testing-library/react` rendering, `@testing-library/jest-dom` assertions, `@testing-library/user-event` inputs, `@playwright/test` Chromium journeys, `@axe-core/playwright` accessibility rules, `@lhci/cli` Lighthouse checks |

Sources are `Cargo.toml:17-56` and the individual manifests above. Direct internal edges are listed per crate. Dependencies point downward but skip levels, including CLI → DB and server → domain. A strict adjacent-only reading of `AGENTS.md` differs from the manifests.

## Section 2. Folder Structure Map

| Location | Responsibility |
|---|---|
| `.agents/skills/verk/{references,agents}` | Repository usage, domain, agent operations and development guidance |
| `.data/db/` | Tracked legacy PostgreSQL data tree. `git ls-files .data` has 1,908 entries including `PG_VERSION`. No database contents were opened |
| `.git/` | Local history, index and references used for V1 |
| `.github/{ISSUE_TEMPLATE,workflows}/` | Issue forms, pull request template, desktop CI and release automation |
| `.kilo/plans/` | Local phase 4–7 closure and verification decisions |
| `.vscode/` | Repository editor settings, separate from the shipped extension |
| `crates/domain/{src,tests}/` | Enums, DTOs, errors, IDs, roles, search grammar, webhooks and scope checks |
| `crates/db/{migrations,src,tests}/` | Initial SQL, key-scope migration, pool, explicit trigger functions, recovery and synthetic upgrade fixtures |
| `crates/services/src/` | Auth, identity, privacy, teams, issue/workflow, planning, portfolio, templates, views, search, knowledge, embeddings, customers, inbox, reporting, agents, import, integration, governance, event, job, storage and operations modules |
| `crates/services/tests/{fixtures/linear,…}` | Service contracts, schema pin, queue, event, isolation and reporting tests |
| `crates/server/src/` | `route_catalog.rs` registers `rest*.rs` handlers. `extractors.rs`, `middleware.rs` and `rate_limit.rs` cover request boundaries. `graphql.rs`, `mcp.rs`, `collab.rs` and `openapi.rs` provide protocols |
| `crates/server/tests/{snapshots,…}` | HTTP journeys, schema snapshots, auth, domain contracts, performance and hardening |
| `crates/cli/{src,tests}/` | Server runner, doctor, migration, backup, restore, diagnostics, type export, MCP setup and generator tests |
| `crates/desktop/{src,tests,capabilities,icons,linux}/` | Shell lifecycle, native helpers, permission grants, icons, package metadata and native contracts |
| `docs/{decisions,integrations,process,reference,runbooks,screenshots,status}/` | ADRs, connector setup, historical plans, API notes, release operations, visual references and evidence. `process/plans` holds the November plan and `status/evidence` the current catalog |
| `extensions/vscode/` | Editor manifest, extension implementation, tests and README |
| `scripts/` | Generate icons and parity ledger, check plan and type drift, block release, verify packages and probe a packaged app |
| `sdk/` | Typed client, generated DTOs, OpenAPI operation manifest, Bun tests and usage guide |
| `styles/` | Canonical design tokens in `globals.css` |
| `target/` | Existing Cargo build and test artifacts, excluded from the source inventory |
| `ui/{public,src,e2e}/` | Static assets, browser bootstrap and Chromium journeys. `src/pages` contains route screens, `components` the layout, controls, dialogs, palette and native bridge, `lib` HTTP, generated types, Markdown and appearance, `styles` mirrored tokens and `test` setup |
| `ui/dist`, `ui/node_modules`, `sdk/node_modules`, UI test-output directories | Existing generated assets, dependencies and previous tool output, excluded from source counts |

Source map from `ls -la`, `git ls-files`, `rg --files --hidden` with build, data, dependency and Git trees excluded, and the entry points above. Root policy, release notes, license, READMEs and tool configuration are files alongside these directories.

### Data model anchors

`crates/db/migrations/0001_initial.sql` defines users and sessions at 8/38, workspaces at 52, integration credentials at 141, service accounts and proposals at 161/196, teams at 222, cycles and statuses at 305/326, projects and issues at 412/462, inbox at 608, agent runs at 698, keys and hooks at 722/742, documents and customers at 809/891, releases at 997, phase templates at 1356, audit at 1405, claims at 1589, dashboards at 1675, events at 1712, search at 1754, jobs at 1776 and imports at 1796. `0002_api_key_scopes.sql:1` is the follow-on migration.

## Section 3. Product Phases Summary

ADR 0028 (`docs/decisions/0028-rust-desktop-rewrite.md:20-50`) makes `docs/desktop-plan.md` the product sequence. The later remediation backlog (`docs/status/IMPLEMENTATION_PLAN.md:13-25`) uses different numbering. Both sources appear in the table. The original vision targeted small teams using issues, cycles, board/list, role-based teams and MCP with one-click hosting (`docs/process/vision.md:5-31`). The current deliverable runs on one machine.

### Phase 0 — Reference and decisions

Set the version and architectural baseline for comparing the desktop application with the frozen web behavior. [Plan, line 7](../desktop-plan.md#L7)

- Approve local-first Rust, SQLite, Vite and Tauri
- Preserve reference history and a usable tagged build

### Phase 1 — Inventory and reproducible comparisons

Identify every user and agent contract, who can use it and which evidence proves the replacement. [Plan, line 41](../desktop-plan.md#L41)

- Catalog pages, HTTP, actions, MCP, jobs, events, webhooks and both GraphQL schemas
- Run signed-in black-box tests on both targets, record fixed responses and capture both themes
- Pin fixtures and automate UI tests, catalog, coverage and drift detection

### Phase 2 — Risk trials

Test uncertain behavior in the real stack and record enough measurements to define acceptance limits. [Plan, line 54](../desktop-plan.md#L54)

- Exercise the Tauri issue journey and MCP, then run 100 conflicting changes per writer
- Measure Windows search at 100k issues, list and board with a million activity records
- Prove passkeys, two-window editing, tamper-resistant SAML, a clean Windows installer and Vite visual equivalence

### Phase 3 — Core

Keep one local data model and permission boundary across desktop, CLI, browsers and agents. [Plan, line 73](../desktop-plan.md#L73)

- Establish crates, migrations, serialized transactions, six trigger groups, configuration, errors and logging
- Provide sessions, keys, OAuth, RBAC, service accounts, file containment, credential storage and request guards
- Order event handlers and run resumable background work including repair, embedding, reminders, stale detection and compaction
- Generate the OpenAPI contract and shared client types

### Phase 4 — Product behavior

Move the twelve business areas with their services, transport, interface and tests. Area numbers in Section 5 follow the desktop plan. Each area still requires its legacy evidence. [Plan, line 95](../desktop-plan.md#L95)

- 1–3. Teams and workspace administration, issues and related content, workflow, triage and automation
- 4–8. Personal views and search, cycles and portfolio, knowledge and reviews, customer requests and inbox, reporting and audit
- 9–12. Agent claims, context, proposals and public APIs, migration and export, integrations and identity, governance, diagnostics and maintenance

### Phase 5 — Native and client journeys

Make the shared product usable in the desktop shell and companion clients, then demonstrate native behavior on clean Windows. [Plan, line 109](../desktop-plan.md#L109)

- Connect tray, background mode, autostart, notifications, single-instance handling, window state, menus and multiple windows
- Handle links, quick capture, dialogs, file drops and agent setup
- Verify role-aware SPA journeys, SDK requests and editor commands

### Phase 6 — Hardening

Prove data safety, secure access, speed and accessibility under release conditions. [Plan, line 115](../desktop-plan.md#L115)

- Exercise crash recovery, verified backups, offline restoration and prior-schema upgrades
- Check authorization, redaction, realistic load, accessibility and CI matrices
- Retain candidate-specific results and reject unexplained parity gaps

### Phase 7 — Release and retirement

Ship signed Windows, macOS and Linux installations with safe upgrades, tested rollback, maintained clients and documented support. The exit requires fresh installation, upgrade and full inventory disposition. [Plan, line 119](../desktop-plan.md#L119)

- Produce NSIS, MSI, DMG, DEB and AppImage artifacts with checksums and platform verification
- Sign updates, reject tampering, test downgrade, restore, links and uninstall
- Retire the web stack, keep CLI and SDK contracts synchronized and authorize monitored cutover

### Remediation backlog crosswalk

These are planning labels from `docs/status/implementation-plan.json`, read separately from implementation status. Every task ID is cited in Section 5. The Markdown plan and task registry are time-specific records.

| Backlog phase | Goal and assigned work | Recorded complete | Planned |
|---|---|---:|---:|
| 1 | Contract foundations and migration control (FND-001–FND-010) | 10 | 0 |
| 2 | Public surface parity and contract verification (SUR-001–SUR-005) | 5 | 0 |
| 3 | Background jobs and maintenance (JOB-001–JOB-007) | 7 | 0 |
| 4 | Feature-area backend closure (BE-001–BE-014) | 3 | 11 |
| 5 | Client surfaces and product journeys (CLI-001–CLI-008) | 1 | 7 |
| 6 | Cross-cutting hardening and CI (QA-001–QA-005) | 0 | 5 |
| 7 | Distribution, updater, and cutover (REL-001–REL-006) | 0 | 6 |

<details>
<summary>All 55 remediation objectives, dependencies and recorded flags</summary>

| Task | Objective | Depends on | Registry |
|---|---|---|---|
| FND-001 | Record authoritative audit inputs and accepted scope | — | Completed |
| FND-002 | Generate the current Axum route inventory | FND-001 | Completed |
| FND-003 | Generate the row-level parity ledger | FND-001, FND-002 | Completed |
| FND-004 | Make OpenAPI exhaustive and route-backed | FND-002 | Completed |
| FND-005 | Generate shared TypeScript contracts from canonical schemas | FND-004 | Completed |
| FND-006 | Add contract drift and generated-file checks | FND-003, FND-004, FND-005 | Completed |
| FND-007 | Restore pinned Linear contract fixtures | FND-001 | Completed |
| FND-008 | Establish UI unit and component test infrastructure | FND-005 | Completed |
| FND-009 | Establish deterministic browser journey infrastructure | FND-008 | Completed |
| FND-010 | Pin status-to-plan coverage validation | FND-003, FND-006 | Completed |
| SUR-001 | Snapshot and test the full GraphQL schema | FND-004 | Completed |
| SUR-002 | Snapshot MCP tools, schemas, annotations, and toolsets | FND-004 | Completed |
| SUR-003 | Complete MCP resources, prompts, and discovery | SUR-002 | Completed |
| SUR-004 | Add cross-surface service parity tests | SUR-001, SUR-002 | Completed |
| SUR-005 | Verify webhook and domain-event inventories | FND-003 | Completed |
| JOB-001 | Define job payloads, outcomes, and disabled-provider semantics | FND-005 | Completed |
| JOB-002 | Implement search document repair | JOB-001 | Completed |
| JOB-003 | Implement document embedding with explicit provider configuration | JOB-001 | Completed |
| JOB-004 | Implement team embedding fan-out and deduplication | JOB-003 | Completed |
| JOB-005 | Implement knowledge review reminders | JOB-001 | Completed |
| JOB-006 | Implement stale knowledge detection | JOB-001 | Completed |
| JOB-007 | Implement safe revision compaction | JOB-001 | Completed |
| BE-001 | Close team, workspace, invite, membership, and control contracts | FND-004 | Planned |
| BE-002 | Complete workflow, triage-rule, and automation behavior | SUR-005 | Planned |
| BE-003 | Complete saved-view filters, favorites, and personal issue views | JOB-002 | Completed |
| BE-004 | Complete planning detail and portfolio operations | FND-004 | Planned |
| BE-005 | Implement phase-template CRUD and instantiation | BE-004 | Planned |
| BE-006 | Complete knowledge ACLs, search, page, review, and export contracts | JOB-005, JOB-006, JOB-007 | Completed |
| BE-007 | Fix knowledge share-link creation and revocation | BE-006 | Completed |
| BE-008 | Complete customer, contact, request, intake, progress, and inbox contracts | FND-004 | Planned |
| BE-009 | Complete analytics, flow, dashboard, report, export, and audit contracts | FND-004 | Planned |
| BE-010 | Complete agent context snapshots, proposals, and public API contracts | SUR-004 | Planned |
| BE-011 | Complete CSV and Linear import/export workflows | FND-007, JOB-001 | Planned |
| BE-012 | Complete SCIM and integration administration contracts | SUR-005 | Planned |
| BE-013 | Implement SAML login, passkeys, and social/OIDC sign-in | BE-012 | Planned |
| BE-014 | Complete privacy, governance, controls, and diagnostics contracts | BE-001, BE-010 | Planned |
| CLI-001 | Synchronize the TypeScript SDK with canonical OpenAPI | BE-005, BE-007, BE-010, BE-011, FND-005 | Planned |
| CLI-002 | Secure and test the VS Code extension | CLI-001 | Completed |
| CLI-003 | Build team, workflow, view, and settings SPA journeys | BE-001, BE-002, BE-003, FND-009 | Planned |
| CLI-004 | Build planning, phase-template, and release SPA journeys | BE-004, BE-005, FND-009 | Planned |
| CLI-005 | Build knowledge and public-sharing SPA journeys | BE-006, BE-007, FND-009 | Planned |
| CLI-006 | Build customer, reporting, agent, import, and governance SPA journeys | BE-008, BE-009, BE-010, BE-011, BE-014, FND-009 | Planned |
| CLI-007 | Add SPA accessibility and Lighthouse evidence | CLI-003, CLI-004, CLI-005, CLI-006 | Planned |
| CLI-008 | Add desktop native unit seams and packaged smoke tests | CLI-003 | Planned |
| QA-001 | Enforce the complete CI verification matrix | FND-006, SUR-004, JOB-007, CLI-002, CLI-007, CLI-008 | Planned |
| QA-002 | Add cross-surface authorization matrices | BE-013, BE-014, CLI-001 | Planned |
| QA-003 | Add representative migration-upgrade fixtures | BE-005, BE-013 | Planned |
| QA-004 | Retain security, redaction, backup, recovery, and performance evidence | QA-001, QA-002, QA-003 | Planned |
| QA-005 | Gate release readiness on a zero-unexplained-gap ledger | FND-010, QA-004 | Planned |
| REL-001 | Configure the Tauri updater and signed manifests | CLI-008, QA-005 | Planned |
| REL-002 | Configure macOS signing and notarization | REL-001 | Planned |
| REL-003 | Configure Windows Authenticode signing | REL-001 | Planned |
| REL-004 | Verify Linux packages, metadata, and checksums | REL-001 | Planned |
| REL-005 | Run fresh-install, upgrade, rollback, deep-link, and uninstall smoke tests | REL-002, REL-003, REL-004, QA-003 | Planned |
| REL-006 | Document release cutover and rollback decision | REL-005 | Planned |

</details>

### Broader product vision and earlier sequences

The Linear master plan describes an independent replacement with reconciled records, familiar interactions and verified consumer compatibility. Its end state includes advanced requests, code review, optional AI and real-device clients (`docs/linear-master-plan.md:50-71,808-1028`). Its final certification requires evidence across supported dimensions. Commercial SaaS billing remains separate. L labels preserve that scope while keeping superseded platform choices outside the desktop denominator.

**L0 — Reference capture and engineering foundation** ([master plan, lines 161–194](../linear-master-plan.md#L161))

Capture reference behavior and establish test environments and contracts.

- Reference capture, consumer inventory and environment separation
- Importer corrections and read-only canaries

**L1 — Domain model and data integrity** ([master plan, lines 195–268](../linear-master-plan.md#L195))

Represent the original permission, identity and workflow rules without losing history.

- Workspace identity, nested teams, common labels and cross-team portfolio
- Exact workflow identity, duplicate and intake semantics
- Distinct archive, deletion, automated closing and recovery semantics
- Compatibility schema and operational source mapping

**L2 — Complete migration and export engine** ([master plan, lines 269–355](../linear-master-plan.md#L269))

Move a workspace safely, reconcile every collection and prove recovery.

- Source discovery, manifest, graph import and cutover
- Source attribution, idempotency, checkpoints and deltas
- Migrate embedded media and rewrite references with checksums
- Interoperable export and complete workspace recovery

**L3 — GraphQL, SDK, MCP and webhook compatibility** ([master plan, lines 356–459](../linear-master-plan.md#L356))

Support the existing SDK, agents and event consumers with contract checks.

- Workspace GraphQL, Relay filters and compatible mutations
- Pinned upstream SDK drop-in acceptance
- Tool, resource, identifier and sharing compatibility
- Dual-format webhook contracts and replay reliability

**L4 — Complete issue management and daily experience** ([master plan, lines 460–557](../linear-master-plan.md#L460))

Preserve everyday issue work, interaction speed and keyboard behavior.

- Rich multi-property composer, templates and automatic drafts
- Full issue detail navigation, rich editing, hierarchy and lifecycle
- Virtualized tables, swimlanes, nested filtering and display defaults
- Two keyboard maps and complete shortcut registry

**L5 — Personal productivity, collaboration and planning** ([master plan, lines 558–653](../linear-master-plan.md#L558))

Connect personal work, notifications, collaboration and the planning hierarchy.

- Priority inbox, reminders, grouping and multi-channel notifications
- Four personal work tabs and independent display preferences
- Assignment, wake-up, required properties and SLA triage
- Automatic cycles, exceptions, capacity and burndown
- Nested portfolio, timelines, status updates and Pulse
- Nested knowledge, real-time editing, embeds and export

**L6 — Business features, analytics and integration ecosystem** ([master plan, lines 654–726](../linear-master-plan.md#L654))

Turn customer demand, delivery and metrics into repeatable operations.

- Customer demand aggregation and communication
- Release stages, commit attribution and deployment history
- Interactive metrics, shared dashboards and scheduled reports
- Nested automation designer, dry runs, priority and recovery
- Connector ecosystem, diagnostics and replay

**L7 — Navigation, administration and production web release** ([master plan, lines 727–807](../linear-master-plan.md#L727))

Make established links, administration and visual behavior ready for web production.

- Canonical workspace URLs, alias preservation and migration redirects
- Administrative policies, identity, credentials and operator console
- Visual consistency and inclusive states
- Production web certification under the former hosting model

**L8 — Asks, Reviews and advanced operational workflows** ([master plan, lines 808–864](../linear-master-plan.md#L808))

Provide independent request intake, connected code reviews and an integration platform.

- Asks portals, request discussions and approvals
- Provider-authorized code reviews
- Integration manifests, extension catalog, health and revocation

**L9 — AI and autonomous development platform** ([master plan, lines 865–948](../linear-master-plan.md#L865))

Support optional inference and human-controlled delegation in isolated environments.

- AI gateway, retrieval, drafting, suggestions, summaries and spending controls
- Isolated coding jobs, validation and human-reviewed PR delivery
- Review agent, criteria, findings and human resolution
- Installable agent skills, delegation, approvals and results

**L10 — Desktop and mobile applications** ([master plan, lines 949–999](../linear-master-plan.md#L949))

Qualify installed desktop and mobile experiences beside browser clients.

- Desktop and browser platform qualification
- Android and iOS, touch, share, push, camera and background sync

**L11 — Enterprise hardening and final product certification** ([master plan, lines 1000–1029](../linear-master-plan.md#L1000))

Demonstrate operating readiness and independence across the supported product.

- Enterprise performance, isolation, resilience and final certification
- Optional entitlements and organizational usage administration

<details>
<summary>Exact historical requirement index, including quality, rollout and governance</summary>

All 541 task names from `docs/linear-task-list.md:57-942` are grouped below by source section. Numbers identify requirements. They are acceptance details under the larger features, not separate completion votes. Q covers QA including AT-01–20, R covers rehearsal, switching and rollback, and G covers governance. The 495 previously unresolved entries were assigned to D01–D45, V01–V05 and R01 (`docs/linear-remaining-development.md:11-26`, `docs/linear-remaining-work.csv`, `docs/linear-remaining-tasks.md:1-23`).


**0 — Reference capture and engineering foundation**

- [0.01](../linear-task-list.md#L63) Restore live MCP connectivity and verify the target workspace (D00)
- [0.02](../linear-task-list.md#L64) Capture workspace configuration, settings, workflows, shortcuts, permission boundaries
- [0.03](../linear-task-list.md#L65) Capture light and dark screenshots, desktop and mobile
- [0.04](../linear-task-list.md#L66) Pin the Linear SDK at a recorded version
- [0.05](../linear-task-list.md#L67) Pin the Linear GraphQL schema by digest
- [0.06](../linear-task-list.md#L68) Pin the Linear MCP tool definitions
- [0.07](../linear-task-list.md#L69) Inventory integrations and client operations (D00)
- [0.08](../linear-task-list.md#L70) Versioned feature and contract comparison framework
- [0.09](../linear-task-list.md#L71) Separate development, integration-test and rehearsal environments
- [0.10](../linear-task-list.md#L72) Record schema, deployment configuration and performance baseline
- [0.11](../linear-task-list.md#L73) RUP as the first acceptance case, with sanitized fixtures
- [0.12](../linear-task-list.md#L74) Correct the four invalid Linear import queries (Q00)
- [0.13](../linear-task-list.md#L75) Resolve ZIP export response typing (G08)
- [0.14](../linear-task-list.md#L76) Handle nullable project references in document export (G08)
- [0.15](../linear-task-list.md#L77) Register the Linear export endpoint in OpenAPI (G08)
- [0.16](../linear-task-list.md#L78) Eliminate failing regression tests (G08)
- [0.17](../linear-task-list.md#L79) Validate importer documents against the pinned schema (Q00)
- [0.18](../linear-task-list.md#L80) Run a read-only canary for every importer document
- [0.19](../linear-task-list.md#L81) Exit gate: gates clean, seven selections, canaries, inventory

**1 — Domain model and data integrity**

- [1.01](../linear-task-list.md#L93) Workspace-wide identity and membership
- [1.02](../linear-task-list.md#L94) Public, private and nested teams
- [1.03](../linear-task-list.md#L95) Historical team identifiers and aliases
- [1.04](../linear-task-list.md#L96) Guest and project-specific permissions
- [1.05](../linear-task-list.md#L97) Workspace and team labels
- [1.06](../linear-task-list.md#L98) Cross-team projects
- [1.07](../linear-task-list.md#L99) `ProjectInitiative`: several initiatives per project
- [1.08](../linear-task-list.md#L100) Team-specific workflow and estimation settings
- [1.09](../linear-task-list.md#L101) Workspace-level views and preferences
- [1.10](../linear-task-list.md#L107) Triage as an enabled, team-specific intake state
- [1.11](../linear-task-list.md#L108) Backlog stays out of Triage when Triage is off
- [1.12](../linear-task-list.md#L109) Todo: unstarted, with the team's default state read separately
- [1.13](../linear-task-list.md#L110) In Progress: custom started columns keep order, color and start time
- [1.14](../linear-task-list.md#L111) Done: completion history, reporting and reopen transitions
- [1.15](../linear-task-list.md#L112) Canceled: UI spelling and the Linear type at the boundary (ADR 0018)
- [1.16](../linear-task-list.md#L113) Duplicate: reserved system state linked to its canonical issue
- [1.17](../linear-task-list.md#L114) The importer preserves state IDs, names, colors, order, defaults, transitions
- [1.18](../linear-task-list.md#L115) Two-key reorder wire format and workflow-keyed columns preserved
- [1.19](../linear-task-list.md#L121) Archived and deleted are separate statuses
- [1.20](../linear-task-list.md#L122) Archived issues are kept until an authorized removal
- [1.21](../linear-task-list.md#L123) Recently deleted: restore inside the recovery window (AT-05)
- [1.22](../linear-task-list.md#L124) The 30-day window applies to deleted records only
- [1.23](../linear-task-list.md#L125) Configurable automatic closing and archiving
- [1.24](../linear-task-list.md#L126) State transitions survive archive, delete and restore
- [1.25](../linear-task-list.md#L127) Maintenance never purges archived work (AT-04)
- [1.26](../linear-task-list.md#L128) Offline deletion tombstones retained
- [1.27](../linear-task-list.md#L136) `WorkspaceApiKey`
- [1.28](../linear-task-list.md#L137) `ExternalIdentity`
- [1.29](../linear-task-list.md#L138) `SourceMapping`
- [1.30](../linear-task-list.md#L139) `ImportCheckpoint`
- [1.31](../linear-task-list.md#L140) `ImportException`
- [1.32](../linear-task-list.md#L141) `IssueStateHistory`
- [1.33](../linear-task-list.md#L142) `IssueDeletion` extensions
- [1.34](../linear-task-list.md#L143) `Reminder`
- [1.35](../linear-task-list.md#L144) `RecurringIssue`
- [1.36](../linear-task-list.md#L145) `SavedView` extensions
- [1.37](../linear-task-list.md#L146) `Webhook` extensions
- [1.38](../linear-task-list.md#L147) Exit gate: the invariants on every surface

**2 — Complete migration and export engine**

- [2.01](../linear-task-list.md#L159) Connect and authenticate
- [2.02](../linear-task-list.md#L160) Discover the workspace and its capabilities
- [2.03](../linear-task-list.md#L161) Validate source queries and permissions; the plan fails on any miss
- [2.04](../linear-task-list.md#L162) Generate the migration manifest
- [2.05](../linear-task-list.md#L163) Map identities and access before any content
- [2.06](../linear-task-list.md#L164) Import teams, settings and workflow states
- [2.07](../linear-task-list.md#L165) Import labels, cycles and planning objects
- [2.08](../linear-task-list.md#L166) Import issues and their historical properties
- [2.09](../linear-task-list.md#L167) Import comments, reactions and subscribers
- [2.10](../linear-task-list.md#L168) Resolve relationships and dependencies
- [2.11](../linear-task-list.md#L169) Transfer attachments and embedded media
- [2.12](../linear-task-list.md#L170) Rewrite verified internal references
- [2.13](../linear-task-list.md#L171) Reconcile all records and permissions
- [2.14](../linear-task-list.md#L172) Apply the final delta
- [2.15](../linear-task-list.md#L173) Verify and approve the cutover
- [2.16](../linear-task-list.md#L179) Identifiers, source UUID mappings and timestamps preserved
- [2.17](../linear-task-list.md#L180) Source attribution kept; no invented author, invite or grant (G04)
- [2.18](../linear-task-list.md#L181) Number collisions rejected in a strict migration (G06)
- [2.19](../linear-task-list.md#L182) Archived work imported safely
- [2.20](../linear-task-list.md#L183) Nested comments and reactions preserved
- [2.21](../linear-task-list.md#L184) Cross-team issue relationships preserved
- [2.22](../linear-task-list.md#L185) Project documents, attachments and embedded assets imported
- [2.23](../linear-task-list.md#L186) Custom views, templates, settings and automations imported where exposed
- [2.24](../linear-task-list.md#L187) Every collection paged independently, children included (G02)
- [2.25](../linear-task-list.md#L188) Rate and complexity limits: `Retry-After`, scheduled retries
- [2.26](../linear-task-list.md#L189) Cancel, pause, retry and restart
- [2.27](../linear-task-list.md#L190) Child imports resume without skipping partial records (AT-03)
- [2.28](../linear-task-list.md#L191) No notification, webhook or automation fires during replay
- [2.29](../linear-task-list.md#L192) Changed, moved and deleted source records reconciled before cutover
- [2.30](../linear-task-list.md#L193) Crosswalk key: source system, workspace, resource type, source ID
- [2.31](../linear-task-list.md#L194) Outcomes planned, running, paused, partial, failed, cancelled, imported, verified
- [2.32](../linear-task-list.md#L200) Inline media processed apart from attachment rows (AT-01)
- [2.33](../linear-task-list.md#L201) Authorized assets downloaded through `lib/object-storage`
- [2.34](../linear-task-list.md#L202) Size, MIME type and content digest recorded
- [2.35](../linear-task-list.md#L203) Embedded references rewritten to authorized Verk routes
- [2.36](../linear-task-list.md#L204) External links to third parties retained
- [2.37](../linear-task-list.md#L205) Inaccessible, missing and oversized files reported one by one
- [2.38](../linear-task-list.md#L211) Interoperable export: Linear-shaped CSV, Markdown, attachments, manifest
- [2.39](../linear-task-list.md#L212) Complete Verk backup: database, object storage, configuration, mappings
- [2.40](../linear-task-list.md#L213) Large exports run as jobs, with manifests and integrity checks
- [2.41](../linear-task-list.md#L214) A repeat import is a no-op (AT-02)
- [2.42](../linear-task-list.md#L215) Exit gate: restoration demonstrated (AT-19)

**3 — GraphQL, SDK, MCP and webhook compatibility**

- [3.01](../linear-task-list.md#L227) `/api/graphql`: the Linear-compatible schema (ADR 0020)
- [3.02](../linear-task-list.md#L228) `/api/teams/{teamId}/graphql`: the Verk schema, unchanged
- [3.03](../linear-task-list.md#L229) `x-verk-schema: verk`: the native fallback
- [3.04](../linear-task-list.md#L230) Workspace credentials, raw keys, OAuth bearers, revocation, rotation, team scope
- [3.05](../linear-task-list.md#L231) `viewer`, `organization`, `teams`, `users`
- [3.06](../linear-task-list.md#L232) `issues`, `workflowStates`, `issueLabels`, searchable connections
- [3.07](../linear-task-list.md#L233) Comments, attachments, reactions
- [3.08](../linear-task-list.md#L234) Projects, `projectMilestones`, updates, dependencies
- [3.09](../linear-task-list.md#L235) Initiatives, cycles, documents
- [3.10](../linear-task-list.md#L236) Customers, releases, custom views
- [3.11](../linear-task-list.md#L237) Notifications, subscriptions, webhooks
- [3.12](../linear-task-list.md#L238) Mutations: create, update, delete, batch, with Linear's payloads
- [3.13](../linear-task-list.md#L239) Connections, filters, ordering, nullability, dates, scalars, errors all match
- [3.14](../linear-task-list.md#L240) Unsupported operations identifiable; empty means genuinely empty
- [3.15](../linear-task-list.md#L246) Contract tests on a pinned `@linear/sdk`
- [3.16](../linear-task-list.md#L247) Supported consumers move by changing endpoint and credential only
- [3.17](../linear-task-list.md#L248) Compared: validation, response shape, pagination, mutation effects, errors, access, rate limits, nesting
- [3.18](../linear-task-list.md#L254) `/api/mcp`: the native Verk tools, kept
- [3.19](../linear-task-list.md#L255) `/api/mcp?tools=linear`: the Linear-compatible profile
- [3.20](../linear-task-list.md#L256) `/api/mcp?tools=readonly`: read-only discovery
- [3.21](../linear-task-list.md#L257) The suite tracks the pinned 81-tool catalog
- [3.22](../linear-task-list.md#L258) Issue discovery, creation and modification
- [3.23](../linear-task-list.md#L259) Human-readable identifiers everywhere
- [3.24](../linear-task-list.md#L260) Additive and replacement label operations
- [3.25](../linear-task-list.md#L261) Comment editing and threaded discussions
- [3.26](../linear-task-list.md#L262) Team and workspace discovery
- [3.27](../linear-task-list.md#L263) Statuses, cycles and milestones
- [3.28](../linear-task-list.md#L264) Documents and content patches
- [3.29](../linear-task-list.md#L265) Attachments and uploads
- [3.30](../linear-task-list.md#L266) Templates and saved views
- [3.31](../linear-task-list.md#L267) Notifications
- [3.32](../linear-task-list.md#L268) Status updates
- [3.33](../linear-task-list.md#L269) Releases
- [3.34](../linear-task-list.md#L270) Reviews and review criteria
- [3.35](../linear-task-list.md#L271) Agent skills and documentation
- [3.36](../linear-task-list.md#L272) Permission-sensitive sharing
- [3.37](../linear-task-list.md#L273) Every tool goes through the shared services
- [3.38](../linear-task-list.md#L279) Two payload formats, `verk` and `linear`
- [3.39](../linear-task-list.md#L280) `Linear-Delivery`, `Linear-Event`, `Linear-Signature`, `Linear-Timestamp`
- [3.40](../linear-task-list.md#L281) Actor identity
- [3.41](../linear-task-list.md#L282) Resource-specific payloads with previous values
- [3.42](../linear-task-list.md#L283) Organization and webhook identifiers
- [3.43](../linear-task-list.md#L284) Resource subscriptions
- [3.44](../linear-task-list.md#L285) Signed delivery and replay protection
- [3.45](../linear-task-list.md#L286) Retry schedule and delivery diagnostics (AT-12)
- [3.46](../linear-task-list.md#L287) Exit gate: captured workflows, denials and replays pass

**4 — Complete issue management and daily experience**

- [4.01](../linear-task-list.md#L299) Team and template selection
- [4.02](../linear-task-list.md#L300) Rich descriptions
- [4.03](../linear-task-list.md#L301) Property popovers
- [4.04](../linear-task-list.md#L302) Labels and label groups
- [4.05](../linear-task-list.md#L303) Parent issues and sub-issues
- [4.06](../linear-task-list.md#L304) Cycles, projects and milestones
- [4.07](../linear-task-list.md#L305) Attachments and image paste
- [4.08](../linear-task-list.md#L306) Automatic drafts
- [4.09](../linear-task-list.md#L307) Create more
- [4.10](../linear-task-list.md#L308) Keyboard submission
- [4.11](../linear-task-list.md#L309) Recurring issues
- [4.12](../linear-task-list.md#L310) Offline creation and recovery
- [4.13](../linear-task-list.md#L316) Breadcrumb navigation
- [4.14](../linear-task-list.md#L317) Previous and next issue
- [4.15](../linear-task-list.md#L318) Editable issue properties
- [4.16](../linear-task-list.md#L319) Rich description editing
- [4.17](../linear-task-list.md#L320) One activity and discussion feed
- [4.18](../linear-task-list.md#L321) Threaded comments and reactions
- [4.19](../linear-task-list.md#L322) File previews
- [4.20](../linear-task-list.md#L323) Subscriber management
- [4.21](../linear-task-list.md#L324) Related and blocking issues
- [4.22](../linear-task-list.md#L325) Parent and sub-issue hierarchy
- [4.23](../linear-task-list.md#L326) Linked pull requests and commits
- [4.24](../linear-task-list.md#L327) Move between teams
- [4.25](../linear-task-list.md#L328) Duplicate, convert, archive, delete, restore
- [4.26](../linear-task-list.md#L329) Copy identifier, URL, branch, Markdown reference
- [4.27](../linear-task-list.md#L330) TipTap capabilities extracted from the knowledge editor; Markdown and offline kept
- [4.28](../linear-task-list.md#L336) Virtualized rendering (ADR 0025)
- [4.29](../linear-task-list.md#L337) Multi-selection and range selection
- [4.30](../linear-task-list.md#L338) Bulk actions and contextual menus
- [4.31](../linear-task-list.md#L339) Nested filter groups
- [4.32](../linear-task-list.md#L340) Several filter values and operators
- [4.33](../linear-task-list.md#L341) Saved filters and shared views (AT-15)
- [4.34](../linear-task-list.md#L342) Grouping and subgrouping
- [4.35](../linear-task-list.md#L343) Board swimlanes
- [4.36](../linear-task-list.md#L344) Column and property visibility
- [4.37](../linear-task-list.md#L345) Completed-issue windows
- [4.38](../linear-task-list.md#L346) Empty-group preferences
- [4.39](../linear-task-list.md#L347) Personal and team defaults
- [4.40](../linear-task-list.md#L348) Table and timeline layouts
- [4.41](../linear-task-list.md#L349) Keyboard navigation and movement (AT-16)
- [4.42](../linear-task-list.md#L350) Board cancellation, off-board drops, conflict recovery, queued updates kept
- [4.43](../linear-task-list.md#L356) One shortcut registry, two keymaps (ADR 0023)
- [4.44](../linear-task-list.md#L357) `Ctrl/Cmd+K`, `C`, `F`, `J`/`K`, `X`, `Space`, `S`/`P`/`A`
- [4.45](../linear-task-list.md#L358) `G I`, `G M`, `G B`, `G R` (Reviews), `G X` (Archives)
- [4.46](../linear-task-list.md#L359) `Shift+S`, `Alt+C`, `Alt+V`
- [4.47](../linear-task-list.md#L360) Classic `M` board pickup kept; an accessible equivalent in the Linear map
- [4.48](../linear-task-list.md#L361) Every shortcut checked against the capture, Windows and macOS
- [4.49](../linear-task-list.md#L362) Exit gate: the daily journeys, unaided

**5 — Personal productivity, collaboration and planning**

- [5.01](../linear-task-list.md#L374) Priority and standard inbox
- [5.02](../linear-task-list.md#L375) Read and unread management
- [5.03](../linear-task-list.md#L376) Snooze and automatic resurfacing
- [5.04](../linear-task-list.md#L377) Reminders
- [5.05](../linear-task-list.md#L378) Notification grouping
- [5.06](../linear-task-list.md#L379) Assignment and subscription triggers
- [5.07](../linear-task-list.md#L380) Mention notifications
- [5.08](../linear-task-list.md#L381) Inbox keyboard actions
- [5.09](../linear-task-list.md#L382) Contextual issue editing from the inbox
- [5.10](../linear-task-list.md#L383) Email, browser and device preferences
- [5.11](../linear-task-list.md#L389) Assigned, Created, Subscribed and Activity, workspace-wide and permission-aware
- [5.12](../linear-task-list.md#L390) Each tab keeps its own filters, layout and display settings
- [5.13](../linear-task-list.md#L396) Team-level enablement
- [5.14](../linear-task-list.md#L397) Triage ownership and responsibility schedules
- [5.15](../linear-task-list.md#L398) Assignment and routing rules
- [5.16](../linear-task-list.md#L399) Accept, decline, duplicate, snooze
- [5.17](../linear-task-list.md#L400) Wake-up after relevant new activity
- [5.18](../linear-task-list.md#L401) Required-property rules
- [5.19](../linear-task-list.md#L402) SLA-based prioritization
- [5.20](../linear-task-list.md#L403) Optional AI suggestions
- [5.21](../linear-task-list.md#L409) Configurable schedules: start weekday, timezone
- [5.22](../linear-task-list.md#L410) Upcoming cycle generation
- [5.23](../linear-task-list.md#L411) Cooldown periods
- [5.24](../linear-task-list.md#L412) Automatic assignment rules
- [5.25](../linear-task-list.md#L413) Carryover and rollover (AT-14)
- [5.26](../linear-task-list.md#L414) Capacity planning
- [5.27](../linear-task-list.md#L415) Historical scope changes
- [5.28](../linear-task-list.md#L416) Burndown and completion analysis
- [5.29](../linear-task-list.md#L417) Paused cycles and exceptional dates
- [5.30](../linear-task-list.md#L423) Multi-team projects under several initiatives
- [5.31](../linear-task-list.md#L424) Project lifecycle and custom statuses
- [5.32](../linear-task-list.md#L425) Milestones and target dates
- [5.33](../linear-task-list.md#L426) Project dependencies
- [5.34](../linear-task-list.md#L427) Project health
- [5.35](../linear-task-list.md#L428) Progress calculations
- [5.36](../linear-task-list.md#L429) Project and initiative updates
- [5.37](../linear-task-list.md#L430) Nested initiatives
- [5.38](../linear-task-list.md#L431) Portfolio views
- [5.39](../linear-task-list.md#L432) Roadmap and timeline editing
- [5.40](../linear-task-list.md#L433) Update reminders
- [5.41](../linear-task-list.md#L434) Subscription and Pulse distribution
- [5.42](../linear-task-list.md#L440) Personal, team, workspace, project and initiative documents
- [5.43](../linear-task-list.md#L441) Nested pages
- [5.44](../linear-task-list.md#L442) Collaborative editing
- [5.45](../linear-task-list.md#L443) Comments and inline discussions
- [5.46](../linear-task-list.md#L444) Revisions and restoration
- [5.47](../linear-task-list.md#L445) Sharing and access control
- [5.48](../linear-task-list.md#L446) Document templates
- [5.49](../linear-task-list.md#L447) Embeds, attachments and cross-references
- [5.50](../linear-task-list.md#L448) Export and printing
- [5.51](../linear-task-list.md#L449) Verk-specific knowledge complexity kept out of standard documents
- [5.52](../linear-task-list.md#L450) Exit gate: results match the reference

**6 — Business features, analytics and the integration ecosystem**

- [6.01](../linear-task-list.md#L462) Customer organizations and contacts
- [6.02](../linear-task-list.md#L463) Tier and revenue attributes
- [6.03](../linear-task-list.md#L464) Customer links to issues and projects
- [6.04](../linear-task-list.md#L465) Request history and priority
- [6.05](../linear-task-list.md#L466) Demand aggregation
- [6.06](../linear-task-list.md#L467) Customer-impact filtering
- [6.07](../linear-task-list.md#L468) Customer-facing progress updates
- [6.08](../linear-task-list.md#L474) Continuous and scheduled pipelines
- [6.09](../linear-task-list.md#L475) Pipeline stages
- [6.10](../linear-task-list.md#L476) Release ownership
- [6.11](../linear-task-list.md#L477) Commit and issue attribution
- [6.12](../linear-task-list.md#L478) Issue-based release tracking
- [6.13](../linear-task-list.md#L479) Release notes
- [6.14](../linear-task-list.md#L480) Release history
- [6.15](../linear-task-list.md#L481) Deployment integration
- [6.16](../linear-task-list.md#L487) Interactive charts
- [6.17](../linear-task-list.md#L488) Custom metrics
- [6.18](../linear-task-list.md#L489) Saved reports
- [6.19](../linear-task-list.md#L490) Shared dashboards
- [6.20](../linear-task-list.md#L491) Historical snapshots
- [6.21](../linear-task-list.md#L492) Cycle time and lead time
- [6.22](../linear-task-list.md#L493) Throughput
- [6.23](../linear-task-list.md#L494) Workload and estimate distribution
- [6.24](../linear-task-list.md#L495) SLA compliance
- [6.25](../linear-task-list.md#L496) Project and initiative progress
- [6.26](../linear-task-list.md#L497) Customer demand
- [6.27](../linear-task-list.md#L498) Scheduled report delivery
- [6.28](../linear-task-list.md#L499) Every metric defined by time boundaries, exclusions, transitions and aggregation, and verified independently
- [6.29](../linear-task-list.md#L505) Trigger, condition and action configuration
- [6.30](../linear-task-list.md#L506) Nested conditions
- [6.31](../linear-task-list.md#L507) Scheduled execution
- [6.32](../linear-task-list.md#L508) Issue, project and cycle transitions
- [6.33](../linear-task-list.md#L509) Notification and integration actions
- [6.34](../linear-task-list.md#L510) Rule priorities
- [6.35](../linear-task-list.md#L511) Execution history
- [6.36](../linear-task-list.md#L512) Dry runs
- [6.37](../linear-task-list.md#L513) Loop prevention
- [6.38](../linear-task-list.md#L514) Idempotency and failure recovery
- [6.39](../linear-task-list.md#L515) Synchronous automations and handler ordering preserved
- [6.40](../linear-task-list.md#L521) P0 where used: GitHub, GitLab, Slack, email, webhooks (AT-17)
- [6.41](../linear-task-list.md#L522) P1: Sentry, Jira, Microsoft Teams, support systems
- [6.42](../linear-task-list.md#L523) P2: calendar, design tools, document services, marketplace
- [6.43](../linear-task-list.md#L524) Every connector: configuration, auth lifecycle, permission changes, diagnostics, retries, disconnect, recovery
- [6.44](../linear-task-list.md#L525) Exit gate: active integrations run without Linear

**7 — Navigation, administration and the production web release**

- [7.01](../linear-task-list.md#L537) `/{workspace}/issue/{identifier}/{slug}`
- [7.02](../linear-task-list.md#L538) `/{workspace}/team/{key}/all`, `/active`, `/backlog`, `/triage`
- [7.03](../linear-task-list.md#L539) `/{workspace}/inbox`, `/{workspace}/my-issues/{tab}`
- [7.04](../linear-task-list.md#L540) `/{workspace}/project/{slug-id}`, `/cycle/{id}`, `/view/{slug-id}`, `/document/{slug-id}`
- [7.05](../linear-task-list.md#L541) `/{workspace}/settings`
- [7.06](../linear-task-list.md#L542) Identifiers, aliases, fragments and query parameters preserved (AT-06)
- [7.07](../linear-task-list.md#L543) Verk routes keep working through the transition, then redirect
- [7.08](../linear-task-list.md#L544) Links on Linear's own domain: rewriting, managed handling or temporary access
- [7.09](../linear-task-list.md#L550) Workspace and team administration
- [7.10](../linear-task-list.md#L551) Invitations and membership approval
- [7.11](../linear-task-list.md#L552) Private-team management
- [7.12](../linear-task-list.md#L553) Guest permissions (AT-13)
- [7.13](../linear-task-list.md#L554) Domain restrictions
- [7.14](../linear-task-list.md#L555) Sessions and device management
- [7.15](../linear-task-list.md#L556) OAuth applications
- [7.16](../linear-task-list.md#L557) Personal, workspace and service-account credentials
- [7.17](../linear-task-list.md#L558) SAML and SCIM
- [7.18](../linear-task-list.md#L559) Audit logs
- [7.19](../linear-task-list.md#L560) Security settings
- [7.20](../linear-task-list.md#L561) Data retention
- [7.21](../linear-task-list.md#L562) Backup and restore
- [7.22](../linear-task-list.md#L563) Migration history
- [7.23](../linear-task-list.md#L564) Integration diagnostics
- [7.24](../linear-task-list.md#L565) System health and background jobs
- [7.25](../linear-task-list.md#L571) Navigation and sidebar behavior
- [7.26](../linear-task-list.md#L572) Compact issue rows
- [7.27](../linear-task-list.md#L573) Predictable popovers
- [7.28](../linear-task-list.md#L574) Consistent typography
- [7.29](../linear-task-list.md#L575) Accessible focus indicators
- [7.30](../linear-task-list.md#L576) Responsive properties and dialogs
- [7.31](../linear-task-list.md#L577) Light and dark themes
- [7.32](../linear-task-list.md#L578) Loading, empty, offline, permission and error states
- [7.33](../linear-task-list.md#L579) Semantic colors, radius and elevation only
- [7.34](../linear-task-list.md#L585) Qualified: P0 blockers closed, required workflows pass, integrations verified, no permission discrepancy, budgets met, backup and rollback shown, out-of-scope work documented
- [7.35](../linear-task-list.md#L586) Exit gate: a web-first production replacement

**8 — Asks, Reviews and the integration platform**

- [8.01](../linear-task-list.md#L598) Request forms and templates
- [8.02](../linear-task-list.md#L599) Public and authenticated submission portals
- [8.03](../linear-task-list.md#L600) Slack and email submission
- [8.04](../linear-task-list.md#L601) Customer and internal requester identities
- [8.05](../linear-task-list.md#L602) Configurable routing
- [8.06](../linear-task-list.md#L603) Triage and SLA rules
- [8.07](../linear-task-list.md#L604) Request discussions
- [8.08](../linear-task-list.md#L605) Progress notifications
- [8.09](../linear-task-list.md#L606) Approval flows
- [8.10](../linear-task-list.md#L607) Requester-accessible status pages
- [8.11](../linear-task-list.md#L608) Administrative controls and audit history
- [8.12](../linear-task-list.md#L614) Pull request discovery
- [8.13](../linear-task-list.md#L615) Repository authorization
- [8.14](../linear-task-list.md#L616) Review inbox
- [8.15](../linear-task-list.md#L617) Diff visualization
- [8.16](../linear-task-list.md#L618) File navigation
- [8.17](../linear-task-list.md#L619) Threaded review comments
- [8.18](../linear-task-list.md#L620) CI status
- [8.19](../linear-task-list.md#L621) Reviewer assignment
- [8.20](../linear-task-list.md#L622) Review criteria
- [8.21](../linear-task-list.md#L623) Approval and change-request workflows
- [8.22](../linear-task-list.md#L624) Issue linking
- [8.23](../linear-task-list.md#L625) Merge eligibility
- [8.24](../linear-task-list.md#L626) Review history
- [8.25](../linear-task-list.md#L627) The Git provider stays authoritative for access and merges
- [8.26](../linear-task-list.md#L633) OAuth application registration (ADR 0019)
- [8.27](../linear-task-list.md#L634) Scoped permissions
- [8.28](../linear-task-list.md#L635) Integration manifests
- [8.29](../linear-task-list.md#L636) Outbound events
- [8.30](../linear-task-list.md#L637) Supported extension points
- [8.31](../linear-task-list.md#L638) Developer documentation
- [8.32](../linear-task-list.md#L639) Locally managed integration catalog
- [8.33](../linear-task-list.md#L640) Health monitoring and revocation
- [8.34](../linear-task-list.md#L641) Exit gate

**9 — AI and the autonomous development platform**

- [9.01](../linear-task-list.md#L653) Provider-independent gateway for cloud and local models
- [9.02](../linear-task-list.md#L654) Natural-language issue search
- [9.03](../linear-task-list.md#L655) Natural-language filters
- [9.04](../linear-task-list.md#L656) Summaries
- [9.05](../linear-task-list.md#L657) Duplicate suggestions
- [9.06](../linear-task-list.md#L658) Triage recommendations
- [9.07](../linear-task-list.md#L659) Issue drafting
- [9.08](../linear-task-list.md#L660) Project updates
- [9.09](../linear-task-list.md#L661) Document assistance
- [9.10](../linear-task-list.md#L662) Workspace question answering
- [9.11](../linear-task-list.md#L663) Permission-aware retrieval
- [9.12](../linear-task-list.md#L664) Suggested automations
- [9.13](../linear-task-list.md#L665) Spending and usage limits
- [9.14](../linear-task-list.md#L666) Each capability configurable; tracking and planning work with no AI credentials
- [9.15](../linear-task-list.md#L672) Delegation to result on the claim, heartbeat and result lifecycle
- [9.16](../linear-task-list.md#L673) Disposable execution environments
- [9.17](../linear-task-list.md#L674) Repository allowlists
- [9.18](../linear-task-list.md#L675) Per-task credentials with least privilege
- [9.19](../linear-task-list.md#L676) Restricted network access
- [9.20](../linear-task-list.md#L677) Time, resource and spending limits
- [9.21](../linear-task-list.md#L678) Execution cancellation
- [9.22](../linear-task-list.md#L679) Redacted logs
- [9.23](../linear-task-list.md#L680) Human review required; an agent never merges or deploys (AT-18)
- [9.24](../linear-task-list.md#L681) Complete audit history
- [9.25](../linear-task-list.md#L682) Administrator emergency disablement
- [9.26](../linear-task-list.md#L688) Eligible pull requests analyzed against administrator-defined criteria
- [9.27](../linear-task-list.md#L689) Actionable findings that reference the issue's requirements
- [9.28](../linear-task-list.md#L690) Suggested tests and improvements
- [9.29](../linear-task-list.md#L691) Human dismissal and resolution
- [9.30](../linear-task-list.md#L692) Review history and attribution kept
- [9.31](../linear-task-list.md#L693) Installation, skills, delegation, progress, results, approvals and lifecycle over API and MCP
- [9.32](../linear-task-list.md#L694) Exit gate

**10 — Desktop and mobile applications**

- [10.01](../linear-task-list.md#L706) Tauri desktop for Windows, macOS and Linux; supersedes ADR 0002
- [10.02](../linear-task-list.md#L707) Capacitor for Android and iOS
- [10.03](../linear-task-list.md#L708) The browser app and the installable PWA, kept
- [10.04](../linear-task-list.md#L714) Workspace server selection
- [10.05](../linear-task-list.md#L715) Secure authentication
- [10.06](../linear-task-list.md#L716) Native notifications
- [10.07](../linear-task-list.md#L717) Deep links
- [10.08](../linear-task-list.md#L718) Keyboard integration
- [10.09](../linear-task-list.md#L719) Application menus
- [10.10](../linear-task-list.md#L720) Multiple windows
- [10.11](../linear-task-list.md#L721) File handling
- [10.12](../linear-task-list.md#L722) Offline caching and synchronization
- [10.13](../linear-task-list.md#L723) Signed updates
- [10.14](../linear-task-list.md#L724) Crash diagnostics
- [10.15](../linear-task-list.md#L730) Responsive navigation
- [10.16](../linear-task-list.md#L731) Touch-optimized issue editing
- [10.17](../linear-task-list.md#L732) Quick issue creation
- [10.18](../linear-task-list.md#L733) Camera and file attachments
- [10.19](../linear-task-list.md#L734) Share to Verk
- [10.20](../linear-task-list.md#L735) Push notifications
- [10.21](../linear-task-list.md#L736) Deep links
- [10.22](../linear-task-list.md#L737) Offline drafts and queued edits
- [10.23](../linear-task-list.md#L738) Secure session storage
- [10.24](../linear-task-list.md#L739) Background synchronization within platform limits
- [10.25](../linear-task-list.md#L745) Native adapters kept apart from the shared web app; one domain implementation
- [10.26](../linear-task-list.md#L746) Signing and distribution: accounts, certificates, approvals
- [10.27](../linear-task-list.md#L747) Exit gate

**11 — Enterprise hardening and final certification**

- [11.01](../linear-task-list.md#L757) Multi-workspace isolation
- [11.02](../linear-task-list.md#L758) Large-workspace performance
- [11.03](../linear-task-list.md#L759) High-volume job processing
- [11.04](../linear-task-list.md#L760) Indexing and query optimization
- [11.05](../linear-task-list.md#L761) Horizontal application scaling
- [11.06](../linear-task-list.md#L762) Storage lifecycle management
- [11.07](../linear-task-list.md#L763) Backup automation
- [11.08](../linear-task-list.md#L764) Disaster recovery
- [11.09](../linear-task-list.md#L765) Monitoring and alerting
- [11.10](../linear-task-list.md#L766) Security review
- [11.11](../linear-task-list.md#L767) Accessibility validation
- [11.12](../linear-task-list.md#L768) Internationalization readiness
- [11.13](../linear-task-list.md#L769) Version upgrades
- [11.14](../linear-task-list.md#L770) Compatibility migration documentation
- [11.15](../linear-task-list.md#L771) Operator and developer manuals
- [11.16](../linear-task-list.md#L772) Optional entitlement, usage accounting and administration interfaces
- [11.17](../linear-task-list.md#L773) Self-hosted Verk needs no vendor billing infrastructure
- [11.18](../linear-task-list.md#L774) Exit gate

**Q — Engineering execution and quality assurance**

- [Q.01](../linear-task-list.md#L786) Contracts approved before backend and frontend run in parallel
- [Q.02](../linear-task-list.md#L787) Two-week iterations, each a testable increment and an updated parity inventory
- [Q.03](../linear-task-list.md#L788) The twelve engineering rules hold on every change
- [Q.04](../linear-task-list.md#L794) Unit: domain rules, conversions, transitions, calculations
- [Q.05](../linear-task-list.md#L795) Integration: services, persistence, permissions, events, storage
- [Q.06](../linear-task-list.md#L796) Contract: GraphQL SDK, MCP, REST, OAuth, webhooks
- [Q.07](../linear-task-list.md#L797) Migration: object graph, historical fidelity, reconciliation
- [Q.08](../linear-task-list.md#L798) Browser: journeys, keyboard, responsive
- [Q.09](../linear-task-list.md#L799) Visual: reference screenshots, themes, dialogs, layout
- [Q.10](../linear-task-list.md#L800) Offline: queued operations, retries, conflicts, recovery
- [Q.11](../linear-task-list.md#L801) Performance: large datasets, latency, background processing
- [Q.12](../linear-task-list.md#L802) Security: permission boundaries, revocation, tenant isolation, files
- [Q.13](../linear-task-list.md#L803) Native: device integration, authentication, signed updates
- [Q.14](../linear-task-list.md#L804) Disaster recovery: restoration, rollback, upgrade recovery
- [Q.15](../linear-task-list.md#L812) Import RUP-1: identifier, body, timestamps, state and inline image retained
- [Q.16](../linear-task-list.md#L813) Import the same workspace twice: zero duplicate records
- [Q.17](../linear-task-list.md#L814) Interrupt a migration during child processing: complete recovery
- [Q.18](../linear-task-list.md#L815) Import an archived issue older than 30 days: it stays archived
- [Q.19](../linear-task-list.md#L816) Delete and restore an issue: content and relationships recovered
- [Q.20](../linear-task-list.md#L817) Rename a team identifier: historical links still open
- [Q.21](../linear-task-list.md#L818) Move an issue between custom columns: the state survives sync
- [Q.22](../linear-task-list.md#L819) Edit an issue offline: it syncs after reconnecting
- [Q.23](../linear-task-list.md#L820) Concurrent conflicting edits: controlled resolution
- [Q.24](../linear-task-list.md#L821) The Linear SDK against Verk: captured operations succeed
- [Q.25](../linear-task-list.md#L822) A Linear MCP-compatible client: equivalent behavior
- [Q.26](../linear-task-list.md#L823) Retry a webhook delivery: one business effect downstream
- [Q.27](../linear-task-list.md#L824) A guest reaches for private content: denied everywhere
- [Q.28](../linear-task-list.md#L825) A complete cycle rollover: eligible issues move once
- [Q.29](../linear-task-list.md#L826) Save and reopen an advanced view: identical
- [Q.30](../linear-task-list.md#L827) A complete keyboard journey: right actions, focus restored
- [Q.31](../linear-task-list.md#L828) An issue through Slack or email: one, correctly attributed
- [Q.32](../linear-task-list.md#L829) Delegate coding work: a reviewed pull request, a recorded result
- [Q.33](../linear-task-list.md#L830) Restore an infrastructure backup: reconciled database and storage
- [Q.34](../linear-task-list.md#L831) Roll back after production edits: every accepted change accounted for
- [Q.35](../linear-task-list.md#L837) Budgets ratified against measured hardware
- [Q.36](../linear-task-list.md#L838) Cached interaction response ≤ 100 ms
- [Q.37](../linear-task-list.md#L839) Issue-list API p95 ≤ 500 ms
- [Q.38](../linear-task-list.md#L840) Search API p95 ≤ 750 ms
- [Q.39](../linear-task-list.md#L841) Standard write API p95 ≤ 750 ms
- [Q.40](../linear-task-list.md#L842) Real-time update propagation p95 ≤ 2 s
- [Q.41](../linear-task-list.md#L843) A 10,000-issue virtualized list
- [Q.42](../linear-task-list.md#L844) A 100,000-issue rehearsal workspace
- [Q.43](../linear-task-list.md#L845) Lighthouse accessibility ≥ 95
- [Q.44](../linear-task-list.md#L846) Text contrast ≥ 4.5:1 in both themes
- [Q.45](../linear-task-list.md#L847) Zero unresolved migration discrepancies
- [Q.46](../linear-task-list.md#L848) Zero unauthorized data exposure
- [Q.47](../linear-task-list.md#L849) Zero duplicate migration records
- [Q.48](../linear-task-list.md#L850) Zero critical workflow regressions
- [Q.49](../linear-task-list.md#L856) CI runs every gate and the contract, migration and Playwright suites
- [Q.50](../linear-task-list.md#L857) Chrome DevTools verifies everything visible; no milestone on mocked tests alone
- [Q.51](../linear-task-list.md#L858) Generated fixtures only; the application database is never seeded (ADR 0016)
- [Q.52](../linear-task-list.md#L859) Master implementation roadmap
- [Q.53](../linear-task-list.md#L860) Feature parity matrix
- [Q.54](../linear-task-list.md#L861) Architecture decision records
- [Q.55](../linear-task-list.md#L862) Migration and reconciliation specification
- [Q.56](../linear-task-list.md#L863) API compatibility inventory
- [Q.57](../linear-task-list.md#L864) MCP tool compatibility matrix
- [Q.58](../linear-task-list.md#L865) Acceptance-test catalog
- [Q.59](../linear-task-list.md#L866) Integration configuration guides
- [Q.60](../linear-task-list.md#L867) Security and permission matrix
- [Q.61](../linear-task-list.md#L868) Performance benchmark report
- [Q.62](../linear-task-list.md#L869) Backup and disaster recovery runbook
- [Q.63](../linear-task-list.md#L870) Operator deployment guide
- [Q.64](../linear-task-list.md#L871) End-user migration guide
- [Q.65](../linear-task-list.md#L872) Release notes and known limitations

**R — Migration, rollout and final acceptance**

- [R.01](../linear-task-list.md#L884) Four environments: development, integration, staging, production
- [R.02](../linear-task-list.md#L885) Reversible controls, additive changes, rollback to the previous release
- [R.03](../linear-task-list.md#L886) Rehearsal one, data integrity: capture, manifest, import, reconcile, repeat, recover from interruption
- [R.04](../linear-task-list.md#L887) Rehearsal two, operational transition: ongoing changes, freeze, delta, switch destinations, workflows, rollback, recovery time
- [R.05](../linear-task-list.md#L893) Before the freeze: a cutover lead, snapshot time and high-water mark, counts by type, mappings, hashes; target backup with a proven restore; a shadow copy with outbound effects off
- [R.06](../linear-task-list.md#L894) Final synchronization: Linear the only writer, offline work drained, an overlapping delta, an independent second read
- [R.07](../linear-task-list.md#L895) The switch: read-only validation, each client and integration repointed once, every accepted write journaled
- [R.08](../linear-task-list.md#L896) A write freeze of 30 minutes or less, or the switch is aborted
- [R.09](../linear-task-list.md#L897) Rollback before Verk accepts writes: destinations restored, work continues in Linear
- [R.10](../linear-task-list.md#L898) Rollback after Verk accepts writes: freeze, outbound effects off, snapshots, the cutover journal replayed, both sides verified (AT-20)
- [R.11](../linear-task-list.md#L899) Documented recovery for a change that cannot be replayed
- [R.12](../linear-task-list.md#L900) The source workspace kept through stabilization, 30 days
- [R.13](../linear-task-list.md#L906) All approved parity requirements implemented
- [R.14](../linear-task-list.md#L907) All 22 audit gaps resolved or explicitly accounted for
- [R.15](../linear-task-list.md#L908) All supported Linear GraphQL operations verified
- [R.16](../linear-task-list.md#L909) All supported MCP tool contracts verified
- [R.17](../linear-task-list.md#L910) All required webhooks and integrations verified
- [R.18](../linear-task-list.md#L911) The complete historical migration reconciled
- [R.19](../linear-task-list.md#L912) Files accessible without Linear
- [R.20](../linear-task-list.md#L913) No unresolved identity or permission discrepancy
- [R.21](../linear-task-list.md#L914) Keyboard shortcuts and daily workflows verified
- [R.22](../linear-task-list.md#L915) Desktop and mobile applications certified
- [R.23](../linear-task-list.md#L916) AI and coding-agent controls verified
- [R.24](../linear-task-list.md#L917) Accessibility and performance gates passed
- [R.25](../linear-task-list.md#L918) Security review completed
- [R.26](../linear-task-list.md#L919) Database and object-storage restoration demonstrated
- [R.27](../linear-task-list.md#L920) Two successful migration rehearsals
- [R.28](../linear-task-list.md#L921) Rollback after new writes demonstrated
- [R.29](../linear-task-list.md#L922) Administrator and user documentation complete
- [R.30](../linear-task-list.md#L923) No required production dependency on Linear remains
- [R.31](../linear-task-list.md#L924) Final operational acceptance recorded

**G — Repository governance**

- [G.01](../linear-task-list.md#L934) The plans consolidated into one authoritative roadmap
- [G.02](../linear-task-list.md#L935) The audit findings and the 27-item checklist retained, outside version control
- [G.03](../linear-task-list.md#L936) The parity matrix updated with independently verified evidence
- [G.04](../linear-task-list.md#L937) An ADR superseding PWA-only ([0002](decisions/0002-pwa-only-no-native-shells.md))
- [G.05](../linear-task-list.md#L938) An ADR superseding the exclusions of Asks, Reviews, native apps and coding agents
- [G.06](../linear-task-list.md#L939) Accepted decisions kept: additive migrations, shared services, offline sync, workflow identity, storage
- [G.07](../linear-task-list.md#L940) Uncommitted work preserved and brought in through reviewed changes
- [G.08](../linear-task-list.md#L941) Captures and migration evidence stay outside version control
- [G.09](../linear-task-list.md#L942) The local origin stays `http://localhost:23817`

</details>

<details>
<summary>Earlier delivery sequences and overlapping inventories</summary>

| Source | Ordered scope |
|---|---|
| `docs/process/roadmap-completion.md:6-19` | Months 1–4 platform kernel, correctness, tenancy, search and knowledge. Months 5–8 offline/realtime, portfolio metrics, integration secrets, agent governance. Months 9–12 intelligence and monitoring, public platform, recovery, GA hardening |
| `docs/process/plans/2026-11-13-verk-remaining-linear-features.md:43-166` | Phases 1–5 planning depth, presence and GitHub, Slack and Asks, constrained agent, directory |
| `docs/linear-dropin-plan.md:190-202` | M0 capture and decisions, M1 model, M2 workspace and cycles, M3 terminology and links, M4 daily UX, M5 API, M6 migration and integrations, M7 planning, M8 visual and quality checks |
| `docs/linear-replacement-plan.md:140-220` | Phases 0–6 capture, lossless migration, compatible APIs, daily UX, planning and administration, canonical navigation, hardening and cutover |
| `docs/linear-remaining-development.md:88-921` | Packages 01–09 foundation, data moves and links, API and daily work, planning and business, integrations, requests/review/AI, installed apps and operations, rehearsals, transition |
| `docs/process/ship-plan.md:23-108,734-837`, `docs/process/ship-report.md:13`, `docs/process/final-audit-report.md:267-302` | Web release planning, test results and tiers for blockers, GA and polish. Superseded deployment and seeding assumptions are excluded |
| `docs/linear-parity-matrix.md:1-146`, `docs/linear-parity-report.md:1-132`, `docs/linear-change-register.md:20-315` | Vocabulary, navigation, issues, planning, SDK, events, migration, identity, workflow and targeted gap decisions. These inform L0–L11 |

**Development and certification packages**

- [D01 · Working tree and decisions](../linear-remaining-development.md#L92)
- [D02 · Reference and consumer inventory](../linear-remaining-development.md#L108)
- [D03 · Deployable environments and controls](../linear-remaining-development.md#L124)
- [D04 · Effective access and workspace identity](../linear-remaining-development.md#L140)
- [D05 · Workflow and recovery semantics](../linear-remaining-development.md#L156)
- [D06 · Project statuses and interrupted schema work](../linear-remaining-development.md#L172)
- [D07 · Identity resolution and migration state](../linear-remaining-development.md#L190)
- [D08 · Object graph, history and child recovery](../linear-remaining-development.md#L206)
- [D09 · Files, rich content and links](../linear-remaining-development.md#L222)
- [D10 · Incremental migration and reconciliation](../linear-remaining-development.md#L238)
- [D11 · Export, backup and restore tooling](../linear-remaining-development.md#L254)
- [D12 · Canonical navigation and workspace preferences](../linear-remaining-development.md#L270)
- [D13 · Credentials and API foundations](../linear-remaining-development.md#L288)
- [D14 · Issue composer and offline writes](../linear-remaining-development.md#L304)
- [D15 · Issue detail and lifecycle actions](../linear-remaining-development.md#L320)
- [D16 · Filters, saved views and search](../linear-remaining-development.md#L336)
- [D17 · Large collections, keyboard and accessibility](../linear-remaining-development.md#L352)
- [D18 · Personal work, inbox and delivery](../linear-remaining-development.md#L368)
- [D19 · Triage and service levels](../linear-remaining-development.md#L384)
- [D20 · Cycle planning and history](../linear-remaining-development.md#L400)
- [D21 · Portfolio and progress](../linear-remaining-development.md#L418)
- [D22 · Update reminders and Pulse](../linear-remaining-development.md#L434)
- [D23 · Documents and collaborative knowledge](../linear-remaining-development.md#L450)
- [D24 · Customer accounts, demand and communication](../linear-remaining-development.md#L466)
- [D25 · Release lifecycle and deployment events](../linear-remaining-development.md#L482)
- [D26 · Metric definitions and dashboards](../linear-remaining-development.md#L498)
- [D27 · Automation execution](../linear-remaining-development.md#L514)
- [D28 · GraphQL and client operation coverage](../linear-remaining-development.md#L532)
- [D29 · MCP compatibility profile](../linear-remaining-development.md#L548)
- [D30 · Reliable outbound events](../linear-remaining-development.md#L564)
- [D31 · Administration and operations UI](../linear-remaining-development.md#L580)
- [D32 · Integration platform and catalog](../linear-remaining-development.md#L596)
- [D33 · Active integrations and remaining connectors](../linear-remaining-development.md#L612)
- [D34 · Asks and requester portal](../linear-remaining-development.md#L630)
- [D35 · Reviews and provider authority](../linear-remaining-development.md#L646)
- [D36 · Optional AI and retrieval](../linear-remaining-development.md#L662)
- [D37 · Duplicate and triage suggestions](../linear-remaining-development.md#L678)
- [D38 · Isolated coding jobs](../linear-remaining-development.md#L694)
- [D39 · Review agent and agent client operations](../linear-remaining-development.md#L710)
- [D40 · Shared native interfaces](../linear-remaining-development.md#L728)
- [D41 · Desktop clients](../linear-remaining-development.md#L744)
- [D42 · Mobile clients](../linear-remaining-development.md#L760)
- [D43 · Scale, observability and upgrades](../linear-remaining-development.md#L776)
- [D44 · Cutover controls and write journal](../linear-remaining-development.md#L792)
- [D45 · Cross-surface completion and handoff](../linear-remaining-development.md#L808)
- [V01 · Reference and contract qualification](../linear-remaining-development.md#L826)
- [V02 · Migration and restoration evidence](../linear-remaining-development.md#L842)
- [V03 · Daily journeys and integrations](../linear-remaining-development.md#L858)
- [V04 · Security, accessibility, capacity and native certification](../linear-remaining-development.md#L874)
- [V05 · Operational rehearsal and acceptance dossier](../linear-remaining-development.md#L890)
- [R01 · Authorized production transition and stabilization](../linear-remaining-development.md#L908)

</details>

<a id="verification"></a>

## Section 4. Verification Results

Local Darwin arm64, Xcode CLT, Rust/Cargo 1.100.1, Bun 1.4.5, Node 26.15.0. Installed dependencies were present. Commands used the working tree. Standard compiler caches and disposable test fixtures are distinct from audit deliverables. No dependencies were installed or source files edited. The audit used disposable test data and did not open a production instance.

| ID | Command or inspection | Result |
|---|---|---|
| V1 | `git rev-parse HEAD`, `git status --porcelain -uall`, `git diff --check`, `git log --oneline -- docs/desktop-plan.md docs/parity.md crates/server/src/mcp.rs` | 92 modified, 90 untracked before output. Whitespace check clean. `442135e` replaced web runtime, `b397305` added native menus. `git log -- docs/linear-master-plan.md` identifies `d5c7276`. No active tracked app, lib, prisma, Dockerfile, Next or Vercel entries in root path filter |
| V1 | `git tag -l`, `git rev-parse 'v0.1.0-reference^{commit}'`, `git rev-parse 'aa58159^{commit}'` | No local tags. Named tag failed resolution. Fallback `aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e` resolves and agrees with `docs/status/audit-scope.json:9-15`. No assertion about the remote |
| V2 | `rg --files --hidden` and chunked source scan, `ls -d tests/parity docs/screenshots/reference` | 106 Markdown files, eight JSON documents and one CSV under the combined documentation inventory. Both requested comparison directories absent. 14 PNG screenshots. Source scan found 139 CREATE TABLE and 315 index declarations in initial SQL, no top-level INSERT/REPLACE seed statements |
| V2 | `rg -n` on `ui/src`, `ui/e2e`, `crates/server/src` and `crates/services/src` | No UI hits for WebSocket, navigator.credentials, /resolve/issue, rollback_last_upgrade, send_native_notification, onDragDropEvent, plugin-dialog or toHaveScreenshot. Current catalog has SAML metadata only, no upstream provider callbacks, passkey, email receiver or Sentry endpoint. Enqueue call sites cover reminders, team reindex, Linear export and embedding fan-out. The 952-entry comparison is in Section 8 |
| V3 | `cargo fmt --all -- --check` | **Fail 1.** 17 diff locations across `crates/desktop/src/lib.rs:93`, `crates/server/tests/identity_integrations_contract.rs:5,14` and `crates/services/src/customers_inbox.rs:139` onward |
| V3 | `cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings` | **Fail 101.** `crates/services/tests/reporting_contract.rs:57` has 8 arguments against the limit of 7. Other compile errors may mask additional warnings |
| V3 | `cargo test --workspace --exclude verk-desktop` and repeat with `--no-fail-fast` | **Fail 101 before full execution.** 43 E0433 unresolved sqlx references in `crates/server/tests/governance_contract.rs:240-823`. `crates/server/Cargo.toml:7-31` has no direct sqlx declaration. Five governance tests consequently unrun |
| V3 | `cargo build --locked -p verk-cli`, `cargo check -p verk-desktop`, `cargo metadata --format-version 1 --no-deps --locked` | Pass. Six crates, workspace target under root `target/`. Host check does not package an installer |
| V4 | `cargo test --workspace --exclude verk-desktop --exclude verk-server --no-fail-fast` | **46 passed, 1 failed.** Domain, DB, CLI, agent, reporting, jobs, import and other service checks executed. `crates/services/tests/event_inventory.rs:227` fails creating the example webhook. Retry with network permission reported “Webhook URL host could not be resolved” |
| V4 | `cargo test -p verk-server --lib` with `--test NAME` for every `crates/server/tests/*.rs` stem except governance_contract, plus `--no-fail-fast` | **34 passed, 3 failed.** Repeated all three outside sandbox with same failures. Separate `cargo test -p verk-server --test governance_contract` reproduced the compilation block |
| V5 | `bun --cwd ui typecheck`, `cd ui && bun run test` | Pass, 2 Vitest files, 4 tests. No UI lint script in `ui/package.json:6-15` |
| V5 | `bun --cwd ui build --write=false` then Vite 6.4.6 `build({build:{write:false}})` via Node from ui | Initial CLI flag rejected as unknown after tsc. In-memory production build passed, 118 modules, all 26 output names and bytes matched existing `ui/dist`. Used the API to avoid emptying dist (`ui/vite.config.ts:18-21`). No claim that the disk-writing wrapper ran unchanged |
| V5 | `cd sdk && bun run typecheck`, `cd sdk && bun run test`, `node --test extensions/vscode/extension.test.js` | Pass. 7 SDK and 3 editor tests. The initial root Bun --cwd run forms displayed help, so tests were rerun in their own directories |
| V6 | `cd ui && node_modules/.bin/playwright test --reporter=list` with temporary output and existing matching build | **13/13 Chromium passed** in 1 minute, fresh disposable server on 23819. Includes sign-in, onboarding, issues, board, customer, project, docs, team invitation, narrow windows and axe in both themes |
| V6 | Node in-memory Lighthouse 13.9.0 against Vite preview using URLs, categories and thresholds from `ui/lighthouse.config.cjs:1-24` | Login and register each scored 1.00 accessibility and 1.00 best practices, above 0.90. No filesystem upload or authenticated Lighthouse run |
| V7 | `bun run check:status-plan`, `bun run check:contract-drift` before report replacement, `cargo run --quiet --locked -p verk-cli -- export-types --check` | Pass on original input. 36 prior capabilities, 23 non-Done, 55 tasks, 18 gaps. All 16 SDK operations mapped. 7 router/OpenAPI and 2 export tests passed. Both generated files matched |
| V8 | `cargo test -p verk-desktop`, `cargo test -p verk-desktop --test native_contract` | Two unit tests passed. Native tests initially 4/6 with loopback denied. Outside sandbox 5/6. Merge test at `crates/desktop/tests/native_contract.rs:49` rejected symlinked parent. `ls -ld /var` shows link to private/var. `TMPDIR=/private/tmp cargo test -p verk-desktop --test native_contract` passed 6/6. Default-path portability unresolved |
| V9 | `bun scripts/generate-parity-ledger.mts --self-test` and `--check`, `bun scripts/desktop-smoke.mts --matrix`, `bun scripts/verify-desktop-artifacts.mts --help` | Eight rejection paths and valid fixtures pass. Ledger current, **952 missing**. Matrix lists five journeys per package. Help and matrix are configuration checks only |
| V9 | `bun run release:check` before and after JSON output | **Fail 1, 1,030 findings** including dirty worktree, incomplete tasks and dependencies, unresolved parity and missing evidence. Script emits first 100 and “930 more”. Registry has 26 Completed, 29 Planned and 43 dependency references to Planned tasks. Four required files lack PASS and installer smoke also says NOT RUN |
| V10 | `bun run check:status-plan` and `bun run contracts:check` with requested output | **Both fail 1.** `scripts/check-status-plan-coverage.mts:32-33` reads `status.capabilities.map` from the old object. The requested top-level array cannot expose this JSON property. The drift command stops before running Rust comparisons. This failure is introduced by the output-format change. Previous results in V7 remain separately identified |

**V4 failure attribution.** `crates/server/tests/identity_integrations_contract.rs:366-370` got HTTP 409 but looked for `error` where `rest_inbound.rs:42-46` emits `detail`. `crates/server/tests/oauth_and_roadmap.rs:284` received 409 instead of 200 on account erasure, after PKCE, roadmap and password-reset assertions succeeded. Sole ownership is guarded in `crates/services/src/oauth_and_privacy.rs:1432-1474`. `crates/server/tests/security_audit.rs:127-148` failed obtaining the example webhook secret before the diagnostic assertions. The DNS error is confirmed in the related service test. The server test does not establish the exact cause or a credential leak. The split Rust runs therefore yielded **80 passed and 4 failed**, excluding desktop and uncompiled governance. Focused retries are excluded from this subtotal.

No signing, installation, release publication, credential provisioning, real IdP, live Linear calls, manual screen-reader session or destructive fault injection was attempted. Their outcomes require separate evidence.

## Section 5. Master Feature Status Table

Each row identifies one scoped capability or acceptance test. API-only rows cover the public operation named. Screen, worker execution, scheduling and release certification are evaluated independently where their outcomes differ. Done means the named path connects through its relevant layers. It does not imply every historical variant or platform passed. Partial identifies unfinished scope, Pending an absent deliverable, Broken a reproducible failing check or incorrect control flow, and Unknown an outcome unavailable locally. Evidence includes the source requirement after **Plan**. Phase 4 prefixes identify the twelve areas.


### Desktop release scope

#### Phase 0 — Reference and decisions

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Accept the desktop architecture and preserve reference history | 0 | ✅ Done | `docs/decisions/0028-rust-desktop-rewrite.md:26-50`<br>`Cargo.toml:1-14`<br>§4 V1<br>**Plan** docs/desktop-plan.md:7 | — |
| Freeze a runnable tagged comparison baseline | 0 | 🔄 Partial | `docs/status/audit-scope.json:9-15`<br>§4 V1<br>**Plan** docs/desktop-plan.md:7 | Commit aa58159 resolves. The named tag is absent here and no reference run was captured. |

#### Phase 1 — Inventory and reproducible comparisons

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Record scope, input files, baseline digest and mobile decision | 1 | ✅ Done | `docs/status/audit-scope.json:1-21`<br>`docs/status/implementation-plan.json:6-18`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:29 (FND-001) | — |
| Inventory pages, handlers, actions, tools, jobs, events and both schemas | 1 | 🔄 Partial | `docs/parity.md:3-21`<br>`scripts/generate-parity-ledger.mts:1-35`<br>`docs/status/parity-mapping.json:1-9`<br>§4 V7<br>**Plan** docs/desktop-plan.md:43 · docs/status/IMPLEMENTATION_PLAN.md:73 (FND-003) | Ledger generation works from hand-maintained Markdown. No reference-code extractor or reviewed per-row disposition. |
| Build and test a deterministic current Axum catalog | 1 | ✅ Done | `crates/server/src/lib.rs:30-38`<br>`crates/server/src/route_catalog.rs:123-306`<br>`crates/server/tests/route_catalog.rs:6-32`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:51 (FND-002) | — |
| Pin and validate the licensed external GraphQL fixture | 1 | ✅ Done | `crates/services/tests/linear_contract.rs:11-20`<br>`crates/services/tests/fixtures/linear/README.md:1-15`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:162 (FND-007) | — |
| Run component tests under Vitest and jsdom | 1 | ✅ Done | `ui/package.json:9-14`<br>`ui/vitest.config.ts:1-11`<br>`ui/src/App.test.tsx:1`<br>§4 V5<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:185 (FND-008) | — |
| Start an isolated browser database and exercise onboarding | 1 | ✅ Done | `ui/playwright.config.ts:8-39`<br>`ui/e2e/global.setup.ts:4-17`<br>`ui/e2e/smoke.spec.ts:3`<br>§4 V6<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:208 (FND-009) | — |
| Dual-target HTTP, GraphQL, MCP and browser conformance harness | 1 | 🔄 Partial | `crates/server/tests/surface_parity.rs:181`<br>`crates/server/tests/graphql_contract.rs:56`<br>`crates/server/tests/mcp_contract.rs:119`<br>`ui/playwright.config.ts:9`<br>§4 V2<br>**Plan** docs/desktop-plan.md:44-48 | Current-target tests exist. Missing a switchable signed-in harness and full reference run. |
| Record fixed legacy HTTP requests and responses | 1 | ⏳ Pending | §4 V2<br>`docs/parity.md:3-5`<br>**Plan** docs/desktop-plan.md:49 | No tests/parity/recorded corpus. |
| Capture every reference page in both themes | 1 | ⏳ Pending | §4 V2<br>`ui/playwright.config.ts:18-23`<br>**Plan** docs/desktop-plan.md:50 | 14 loose images. No paired reference directory or image comparisons. |
| Validate status coverage and generated contracts in CI | 1 | 🛑 Broken | `scripts/check-status-plan-coverage.mts:20-39`<br>`scripts/check-contract-drift.mts:81-89`<br>`.github/workflows/desktop.yml:17-18`<br>§4 V10<br>`scripts/check-status-plan-coverage.mts:97-106`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:232 (FND-010) · docs/status/IMPLEMENTATION_PLAN.md:140 (FND-006) | Pre-audit object passed. Required array has no capabilities property. Consumer and frozen plan counts need a separate adapter. |

#### Phase 2 — Risk trials

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Prove sign-in, list, create, move and MCP through the actual shell | 2 | 🔄 Partial | `crates/desktop/src/lib.rs:749-758`<br>`ui/e2e/smoke.spec.ts:3`<br>`ui/e2e/workspace.spec.ts:31`<br>`crates/server/tests/surface_parity.rs:181`<br>**Plan** docs/desktop-plan.md:56 | Browser and API paths pass separately. No combined Tauri session result. |
| Concurrent application and agent edits | 2 | 🔄 Partial | `crates/server/tests/hardening.rs:29,75,100`<br>§4 V4<br>**Plan** docs/desktop-plan.md:60 | Two 30-iteration loops fall short of 100 changes per writer. |
| Windows parser and ranked 100k-issue search | 2 | 🔄 Partial | `crates/domain/src/search.rs:19,75`<br>`crates/server/tests/views_search_contract.rs:201`<br>`crates/server/tests/perf_budget.rs:38`<br>§4 V4<br>**Plan** docs/desktop-plan.md:61 | No Windows 100k trace or original parser acceptance run. |
| WebView and browser passkey registration and login | 2 | ⏳ Pending | `crates/server/src/route_catalog.rs:128-135,279-295`<br>`ui/src/pages/AuthPages.tsx:94`<br>§4 V2<br>**Plan** docs/desktop-plan.md:62 · docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013) | No WebAuthn challenge, verification or client ceremony. |
| Live editing and convergence between two windows | 2 | 🔄 Partial | `crates/server/src/route_catalog.rs:303`<br>`crates/server/src/collab.rs:76-99`<br>`crates/services/src/knowledge.rs:801`<br>`ui/src/pages/DocsAndCyclesPages.tsx:113`<br>§4 V2<br>**Plan** docs/desktop-plan.md:63 | Authorized room relay exists. Editor saves via HTTP. No socket consumer, durable convergence or two-window evidence. |
| SAML test IdP login and tamper rejection | 2 | 🔄 Partial | `crates/server/src/route_catalog.rs:243`<br>`crates/services/src/webhooks_inbound.rs:824-835`<br>`crates/server/src/rest_inbound.rs:379`<br>**Plan** docs/desktop-plan.md:64 · docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013) · .kilo/plans/1798207940609-complete-phases-4-7.md:87-95 | Metadata advertises an ACS that has no route. No assertion trial. |
| Clean Windows install, launch and uninstall trial | 2 | ❓ Unknown | `docs/status/evidence/installer-smoke.md:3-5`<br>`.github/workflows/release-desktop.yml:42-55`<br>**Plan** docs/desktop-plan.md:65 | No recorded run. Workflow configuration cannot establish the result. |
| First Vite page visual equivalence | 2 | ⏳ Pending | `ui/playwright.config.ts:18-23`<br>§4 V2<br>**Plan** docs/desktop-plan.md:66 | No paired light and dark baselines or screenshot assertions. |
| Large list, board and activity stress trial | 2 | 🔄 Partial | `crates/server/tests/perf_budget.rs:11,38,74,85`<br>`docs/status/evidence/hardening.md:19`<br>**Plan** docs/desktop-plan.md:67 | 250 inserts, no 100k issues, million activity rows or board timing. |

#### Phase 3 — Core

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Six-crate Rust workspace and Windows/Linux check definitions | 3 | 🔄 Partial | `Cargo.toml:1-14`<br>`.github/workflows/desktop.yml:85-97`<br>`crates/server/src/lib.rs:30`<br>`crates/desktop/src/lib.rs:631`<br>`crates/cli/src/main.rs:81`<br>`.github/workflows/desktop.yml:112-140`<br>**Plan** docs/desktop-plan.md:75 | Six crates build as a workspace. Core CI is Ubuntu-only. Windows is in the native matrix, without the full core suite. |
| SQLite bootstrap, checksummed migrations, constraints and FTS5 | 3 | ✅ Done | `crates/db/migrations/0001_initial.sql:1`<br>`crates/db/src/pool.rs:91-146`<br>`crates/db/tests/phase3_db.rs:14-58`<br>`crates/db/tests/migration_upgrade.rs:54`<br>**Plan** docs/desktop-plan.md:76 | — |
| Full equivalence with the old schema | 3 | 🔄 Partial | `crates/db/tests/phase3_db.rs:35-55`<br>`crates/db/tests/migration_upgrade.rs:69`<br>**Plan** docs/desktop-plan.md:76 | Selected column assertions and synthetic SQLite fixture. No live legacy catalog diff. |
| Empty first launch and registration bootstrap | 3 | ✅ Done | `crates/db/src/pool.rs:233`<br>`crates/services/src/lib.rs:52-68`<br>`crates/services/src/auth.rs:64`<br>`ui/e2e/global.setup.ts:9-14`<br>§4 V2<br>**Plan** docs/desktop-user-guide.md:10 | — |
| Foreign keys, WAL, ten-second wait, readers, serialized immediate writes and rollback | 3 | ✅ Done | `crates/db/src/pool.rs:91-146,188-227`<br>`crates/db/tests/phase3_db.rs:168`<br>`crates/server/tests/hardening.rs:29`<br>**Plan** docs/desktop-plan.md:77 | — |
| Issue and document revision conflict detection | 3 | ✅ Done | `crates/server/src/rest.rs:471-515`<br>`crates/services/src/issues.rs:668`<br>`crates/services/src/knowledge.rs:422`<br>`crates/server/tests/surface_parity.rs:181`<br>`crates/server/tests/knowledge_contract.rs:20`<br>**Plan** docs/desktop-plan.md:77 | — |
| Open and close workflow history on issue transitions | 3 | ✅ Done | `crates/db/src/triggers.rs:10`<br>`crates/services/src/issues.rs:889`<br>`crates/db/tests/phase3_db.rs:194`<br>**Plan** docs/desktop-plan.md:79 | — |
| Record cycle membership, scope and estimate changes | 3 | ✅ Done | `crates/db/src/triggers.rs:186`<br>`crates/services/src/issues.rs:589,917`<br>`crates/services/src/planning_extra.rs:229`<br>`crates/db/tests/phase3_db.rs:194`<br>**Plan** docs/desktop-plan.md:80 | — |
| Reset issue triage clock at queue boundaries | 3 | ✅ Done | `crates/db/src/triggers.rs:457`<br>`crates/services/src/issues.rs:768`<br>`crates/db/tests/phase3_db.rs:194`<br>**Plan** docs/desktop-plan.md:81 | — |
| Group notifications by thread | 3 | ✅ Done | `crates/db/src/triggers.rs:483`<br>`crates/services/src/customers_inbox.rs:1044,1226`<br>`crates/db/tests/phase3_db.rs:194`<br>**Plan** docs/desktop-plan.md:82 | — |
| Revoke progress links on target archival or deletion | 3 | ✅ Done | `crates/db/src/triggers.rs:517`<br>`crates/services/src/issues.rs:982,1032`<br>`crates/services/src/planning.rs:444`<br>`crates/services/src/customers_inbox.rs:308`<br>**Plan** docs/desktop-plan.md:83 | — |
| Maintain and repair the FTS projection | 3 | ✅ Done | `crates/db/src/triggers.rs:569`<br>`crates/services/src/views_search.rs:1136,1221`<br>`crates/services/src/events.rs:217`<br>`crates/services/tests/jobs_contract.rs:139`<br>**Plan** docs/desktop-plan.md:84 | — |
| Domain errors, HTTP translation, structured logging and data folders | 3 | ✅ Done | `crates/domain/src/error.rs:72-98`<br>`crates/server/src/extractors.rs:19-33`<br>`crates/services/src/config.rs:121-144`<br>`crates/desktop/src/lib.rs:632-637`<br>`crates/services/src/lib.rs:52`<br>**Plan** docs/desktop-plan.md:85 | — |
| Password registration, login, logout, sessions and password changes | 3 | ✅ Done | `crates/server/src/route_catalog.rs:128-134`<br>`crates/services/src/auth.rs:64,150,268,746`<br>`ui/src/pages/AuthPages.tsx:109,227`<br>`ui/src/pages/AccountPage.tsx:26`<br>**Plan** docs/desktop-plan.md:86 | — |
| TOTP enrollment, verification and disabling | 3 | ✅ Done | `crates/server/src/route_catalog.rs:279-281`<br>`crates/services/src/identity_extra.rs:25,52,95`<br>`crates/services/src/auth.rs:693`<br>`ui/src/pages/SettingsHubPage.tsx:1054,1111`<br>**Plan** docs/desktop-plan.md:86 | — |
| Self-service password reset | 3 | 🔄 Partial | `crates/server/src/route_catalog.rs:292-293`<br>`crates/services/src/oauth_and_privacy.rs:291-301,333`<br>`ui/src/App.tsx:70-118`<br>**Plan** docs/desktop-plan.md:86 | Public request discards token. No delivery adapter or forgot/reset screen. |
| Issue, authenticate and revoke scoped API keys | 3 | ✅ Done | `crates/server/src/route_catalog.rs:219-220`<br>`crates/services/src/auth.rs:317,585,675`<br>`ui/src/pages/SettingsHubPage.tsx:389`<br>`crates/domain/tests/auth_scopes.rs:16`<br>**Plan** docs/desktop-plan.md:86 | — |
| OAuth registration, authorization, PKCE exchange and revocation API | 3 | ✅ Done | `crates/server/src/route_catalog.rs:282,288-291`<br>`crates/services/src/oauth_and_privacy.rs:85,141,273`<br>`crates/server/tests/oauth_and_roadmap.rs:48`<br>§4 V4<br>**Plan** docs/desktop-plan.md:86 | — |
| Role and project-scoped guest checks at the team boundary | 3 | ✅ Done | `crates/services/src/auth.rs:470,554`<br>`crates/services/src/teams.rs:980`<br>`crates/services/tests/phase3_core.rs:18`<br>`crates/server/tests/teams_contract.rs:179`<br>**Plan** docs/desktop-plan.md:86 | — |
| Service account creation, listing, modification, revocation and scope checks | 3 | ✅ Done | `crates/server/src/route_catalog.rs:227-228`<br>`crates/services/src/agents.rs:586,677,753,825`<br>`crates/services/tests/agents_contract.rs:415`<br>`crates/server/tests/authorization_matrix.rs:71`<br>**Plan** docs/desktop-plan.md:86 | — |
| Ordered search, webhook, notification and automation dispatch with effect suppression | 3 | ✅ Done | `crates/services/src/events.rs:106,154,217-279`<br>`crates/services/tests/event_inventory.rs:255`<br>**Plan** docs/desktop-plan.md:87 · docs/status/IMPLEMENTATION_PLAN.md:336 (SUR-005) | — |
| Validate jobs, claim due work, hold, release, retry and report outcomes | 3 | ✅ Done | `crates/services/src/jobs.rs:90,282,337,359,386`<br>`crates/services/tests/jobs_contract.rs:86,639`<br>**Plan** docs/desktop-plan.md:88 · docs/status/IMPLEMENTATION_PLAN.md:359 (JOB-001) | — |
| Restart catch-up, recurring scheduling and exactly-once effects | 3 | 🔄 Partial | `crates/services/src/lib.rs:67-68`<br>`crates/server/src/lib.rs:62-75`<br>`crates/services/src/jobs.rs:524-672`<br>§4 V2<br>**Plan** docs/desktop-plan.md:88 | Ticker drains 25 queued items. No general recurring producer found or crash-after-effect proof. |
| Repair or remove individual search documents on queued work | 3 | ✅ Done | `crates/services/src/jobs.rs:579`<br>`crates/services/src/views_search.rs:1746`<br>`crates/services/tests/jobs_contract.rs:139`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:380 (JOB-002) | — |
| Execute configured document embeddings and skip disabled providers | 3 | ✅ Done | `crates/services/src/jobs.rs:593`<br>`crates/services/src/embeddings.rs:87,145,165`<br>`crates/services/tests/jobs_contract.rs:211`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:400 (JOB-003) | — |
| Fan out queued team embeddings and deduplicate by model and content | 3 | ✅ Done | `crates/services/src/jobs.rs:620,722,777`<br>`crates/services/tests/jobs_contract.rs:301`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:421 (JOB-004) | — |
| Process queued review reminders once per recipient and day | 3 | ✅ Done | `crates/services/src/jobs.rs:634`<br>`crates/services/src/knowledge_extra.rs:326`<br>`crates/services/tests/jobs_contract.rs:416`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:440 (JOB-005) | — |
| Record queued knowledge staleness by due period | 3 | ✅ Done | `crates/services/src/jobs.rs:644`<br>`crates/services/src/knowledge.rs:899`<br>`crates/services/tests/jobs_contract.rs:482`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:460 (JOB-006) | — |
| Compact autosaves while protecting current and referenced revisions | 3 | ✅ Done | `crates/services/src/jobs.rs:658`<br>`crates/services/src/knowledge_extra.rs:439`<br>`crates/services/tests/jobs_contract.rs:514,602`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:480 (JOB-007) | — |
| Store and retrieve local attachments with size limits | 3 | ✅ Done | `crates/server/src/route_catalog.rs:250-251`<br>`crates/server/src/rest.rs:1985,2061`<br>`crates/services/src/storage.rs:37,57`<br>`ui/src/pages/IssuesPage.tsx:456`<br>**Plan** docs/desktop-plan.md:89 | — |
| Confine new file writes to the storage root | 3 | 🔄 Partial | `crates/services/src/storage.rs:25-34,44-51`<br>`crates/services/tests/phase3_core.rs:268`<br>**Plan** docs/desktop-plan.md:89 | Only existing targets are canonicalized. Parent containment for new files is unproven. |
| Loopback host, fixed port and strict origin validation | 3 | 🔄 Partial | `crates/services/src/config.rs:130-137`<br>`crates/cli/src/main.rs:81-83`<br>`crates/server/src/lib.rs:56-59`<br>`crates/server/src/middleware.rs:8-52`<br>**Plan** docs/desktop-plan.md:90 | Loopback defaults to 23817 but port is overridable. Tauri origin checks use prefixes. |
| CSP, native permissions and request throttling | 3 | 🔄 Partial | `crates/desktop/capabilities/default.json:5-28`<br>`crates/desktop/tauri.conf.json:23-26`<br>`crates/server/src/rate_limit.rs:18`<br>`crates/server/src/route_catalog.rs:242`<br>`crates/server/src/middleware.rs:31`<br>`crates/server/src/rest.rs:150`<br>**Plan** docs/desktop-plan.md:90 | Configured defenses need packaged review and public intake rate-limit proof. |
| Encrypt integration secrets and persist the key in OS credentials | 3 | 🔄 Partial | `crates/services/src/secrets.rs:20-70,95,114`<br>`crates/services/tests/phase3_core.rs:268`<br>**Plan** docs/desktop-plan.md:90 | Environment overrides and an ephemeral fallback exist. Restart recovery when the store is unavailable is unproven. |
| Generate OpenAPI paths, operation IDs, parameters and response entries from the router | 3 | ✅ Done | `crates/server/src/route_catalog.rs:124`<br>`crates/server/src/openapi.rs:4,199,240`<br>`crates/server/tests/openapi_contract.rs:30,47,110`<br>**Plan** docs/desktop-plan.md:91 · docs/status/IMPLEMENTATION_PLAN.md:96 (FND-004) | — |
| Generate identical UI and SDK declarations for selected Rust contracts | 3 | ✅ Done | `crates/cli/src/main.rs:151-173,266-306`<br>`crates/cli/tests/export_types.rs:34,61`<br>`scripts/check-contract-drift.mts:89-109`<br>§4 V7<br>**Plan** docs/desktop-plan.md:91 · docs/status/IMPLEMENTATION_PLAN.md:117 (FND-005) | — |

#### Phase 4 — Product behavior

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| 1 · Workspace detail, team directory, invites, acceptance and member administration API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:136-142,149-150`<br>`crates/services/src/phase4_areas1_4.rs:286,406,595,678`<br>`crates/server/tests/teams_contract.rs:475`<br>**Plan** docs/desktop-plan.md:101 · docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001) | — |
| 1 · Create, inspect, change, leave and delete teams | 4 | ✅ Done | `crates/server/src/route_catalog.rs:143-145`<br>`crates/services/src/teams.rs:146,363`<br>`crates/services/src/phase4_areas1_4.rs:188,224`<br>`ui/src/pages/AuthPages.tsx:328`<br>`crates/server/tests/teams_contract.rs:138`<br>**Plan** docs/desktop-plan.md:101 · docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001) | — |
| 1 · Team invite, resend, revoke, join, member role and removal APIs | 4 | ✅ Done | `crates/server/src/route_catalog.rs:146-148,170-172`<br>`crates/services/src/teams.rs:616,763,832,905`<br>`crates/services/src/phase4_areas1_4.rs:18`<br>`crates/server/tests/teams_contract.rs:298`<br>**Plan** docs/desktop-plan.md:101 · docs/status/IMPLEMENTATION_PLAN.md:502 (BE-001) | — |
| 1 · Read and save member preferences | 4 | ✅ Done | `crates/server/src/route_catalog.rs:173`<br>`crates/services/src/teams.rs:1053,1082`<br>**Plan** docs/desktop-plan.md:101 | — |
| 1 · Workspace and team admin screens | 4 | 🔄 Partial | `ui/src/App.tsx:76-118`<br>`ui/src/pages/SettingsHubPage.tsx:151,782`<br>`ui/e2e/team-settings.spec.ts:4`<br>**Plan** docs/desktop-plan.md:101 · docs/status/IMPLEMENTATION_PLAN.md:863 (CLI-003) | Browser invite creation passes. Workspace directory and full invite acceptance, transfer and removal flows absent from SPA routes. |
| 2 · List, inspect, create and edit issues with priority, status and filters | 4 | ✅ Done | `crates/server/src/route_catalog.rs:174-175`<br>`crates/services/src/issues.rs:247,330,404,668`<br>`ui/src/pages/IssuesPage.tsx:158,323,379`<br>`ui/e2e/workspace.spec.ts:31`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Drag board cards and re-pair workflow state with revision | 4 | ✅ Done | `ui/src/pages/IssuesPage.tsx:352-358,1017`<br>`crates/server/src/rest.rs:471-515`<br>`crates/services/src/issues.rs:622`<br>`ui/e2e/workspace.spec.ts:31`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Bulk updates and cross-team transfer API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:254-255`<br>`crates/services/src/issues_extra.rs:11,67`<br>`ui/src/pages/IssuesPage.tsx:421`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Archive, restore, soft-delete and recover issues through the API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:175-176,259-260`<br>`crates/services/src/issues.rs:951,1018`<br>`crates/services/src/issues_extra.rs:196,227`<br>`ui/src/pages/ViewsAndDeletedPage.tsx:249-254`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Issue comments, edits, reactions, resolution and deletion API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:177-178,261-262`<br>`crates/services/src/issues.rs:1137,1206`<br>`crates/services/src/issues_extra.rs:249,284,304`<br>`ui/src/pages/IssuesPage.tsx:440,1362`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Issue activity and team label list, create and edit | 4 | ✅ Done | `crates/server/src/route_catalog.rs:181-182,263`<br>`crates/services/src/issues.rs:1489,1279`<br>`crates/services/src/issues_extra.rs:328`<br>`ui/src/pages/SettingsHubPage.tsx:198`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Sub-issue listing and relation create, list and remove API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:152,154,179`<br>`crates/services/src/issues.rs:1319,1360`<br>`crates/services/src/phase4_areas1_4.rs:825,861`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Upload, list and remove attachment records | 4 | ✅ Done | `crates/server/src/route_catalog.rs:155,180`<br>`crates/server/src/rest.rs:1985`<br>`crates/services/src/issues.rs:1396,1455`<br>`crates/services/src/phase4_areas1_4.rs:891`<br>`ui/src/pages/IssuesPage.tsx:456`<br>**Plan** docs/desktop-plan.md:102 | — |
| 2 · Reusable issue templates and drafts | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:156-157,183,264`<br>`crates/services/src/issues.rs:1556`<br>`crates/services/src/phase4_areas1_4.rs:943`<br>`crates/services/src/issues_extra.rs:410`<br>`ui/src/pages/IssuesPage.tsx:323`<br>**Plan** docs/desktop-plan.md:102 | Backend save, delete, publish and template endpoints exist. No template or draft selection in the composer. |
| 2 · Schedule a reminder job and deliver an inbox notification | 4 | ✅ Done | `crates/server/src/route_catalog.rs:153`<br>`crates/services/src/phase4_areas1_4.rs:991`<br>`crates/services/src/jobs.rs:556`<br>`crates/services/src/issues.rs:1614-1629`<br>**Plan** docs/desktop-plan.md:102 · docs/parity.md:692 | — |
| 2 · Repeat an issue on schedule | 4 | 🛑 Broken | `crates/services/src/jobs.rs:556-558`<br>`crates/services/src/issues.rs:1595-1630`<br>**Plan** docs/parity.md:693 | Dispatcher accepts issue.repeat but the handler only acts on issue.remind and otherwise returns success. |
| 2 · Watchers, link management and live presence | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:256-258`<br>`crates/services/src/issues_extra.rs:447,477,522,550`<br>`ui/src/pages/IssuesPage.tsx:287-323`<br>**Plan** docs/desktop-plan.md:102 | Subscribe, touch presence and link APIs exist. No connected participant display or full client management. |
| 2 · Large collections, keyboard commands and composer depth | 4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:158,969,1017`<br>`ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31`<br>**Plan** docs/desktop-plan.md:102 · docs/linear-master-plan.md:460-557 | Basic keyboard and board interactions work. No virtualized list, full legacy keymap or large-board proof. |
| 3 · Create, edit, order and retire workflow states with issue reassignment | 4 | ✅ Done | `crates/server/src/route_catalog.rs:158,184-185`<br>`crates/services/src/workflow.rs:42,97`<br>`crates/services/src/phase4_areas1_4.rs:1020,1092`<br>`crates/server/tests/workflow_contract.rs:55,201`<br>**Plan** docs/desktop-plan.md:103 · docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002) | — |
| 3 · Display triage queue and decide an issue | 4 | ✅ Done | `crates/server/src/route_catalog.rs:186-187`<br>`crates/services/src/workflow.rs:254,294`<br>`ui/src/pages/TriageAndInboxPages.tsx:44-49`<br>**Plan** docs/desktop-plan.md:103 | — |
| 3 · Manage and apply triage rules | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:159`<br>`crates/services/src/phase4_areas1_4.rs:1137,1167`<br>`crates/services/src/workflow.rs:294`<br>**Plan** docs/desktop-plan.md:103 · .kilo/plans/1798207940609-complete-phases-4-7.md:38-49 | Only GET and POST. No item update, removal or reorder route or complete rule application proof. |
| 3 · Validate, list, add, edit and delete automations | 4 | ✅ Done | `crates/server/src/route_catalog.rs:188-189`<br>`crates/services/src/workflow.rs:381,540,591,692`<br>`crates/server/tests/workflow_contract.rs:254`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002) | — |
| 3 · Event-driven and scheduled rule execution | 4 | 🔄 Partial | `crates/services/src/events.rs:279`<br>`crates/services/src/workflow.rs:470,713,955`<br>`crates/services/src/jobs.rs:576`<br>§4 V2<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:525 (BE-002) | Event handler and schedule worker exist. No periodic automation.schedule enqueue found or complete retry proof. |
| 4 · Stored filters, layout validation, view CRUD and owner enforcement | 4 | ✅ Done | `crates/server/src/route_catalog.rs:190-191`<br>`crates/services/src/views_search.rs:30,231,285,386`<br>`crates/server/tests/views_search_contract.rs:116`<br>**Plan** docs/desktop-plan.md:104 · docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003) | — |
| 4 · Toggle, file and reorder favorites via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:192`<br>`crates/server/src/rest.rs:926-964`<br>`crates/services/src/views_search.rs:541,617,646`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003) | — |
| 4 · Paginate personal issues including comment activity | 4 | ✅ Done | `crates/server/src/route_catalog.rs:160`<br>`crates/services/src/views_search.rs:696`<br>`crates/server/tests/views_search_contract.rs:324`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:547 (BE-003) | — |
| 4 · Personal navigation and view editing | 4 | 🔄 Partial | `ui/src/pages/ViewsAndDeletedPage.tsx:57-80`<br>`ui/src/App.tsx:76-118`<br>`crates/server/src/rest.rs:926`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:863 (CLI-003) | Saved view creation and deletion exist. Missing full edit, favorite folders and dedicated My Issues journey. |
| 4 · Team-scoped search, filter before limit, index health and rebuild | 4 | ✅ Done | `crates/server/src/route_catalog.rs:161,193`<br>`crates/services/src/views_search.rs:841,1170,1395`<br>`ui/src/pages/PlanningAndOpsPages.tsx:44`<br>`crates/server/tests/views_search_contract.rs:201`<br>**Plan** docs/desktop-plan.md:104 | — |
| 5 · Create and list cycles, read history, activate, pause, resume and advance | 4 | ✅ Done | `crates/server/src/route_catalog.rs:194-195,265-268`<br>`crates/services/src/planning.rs:44,110`<br>`crates/services/src/planning_extra.rs:12,54,121`<br>`ui/src/pages/DocsAndCyclesPages.tsx:437,477`<br>**Plan** docs/desktop-plan.md:104 · docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004) | — |
| 5 · Project creation, update, listing and archive | 4 | ✅ Done | `crates/server/src/route_catalog.rs:162,196-197`<br>`crates/services/src/planning.rs:205,298,423`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:79`<br>`ui/e2e/planning.spec.ts:4`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004) | — |
| 5 · Add and read project milestones and status updates | 4 | ✅ Done | `crates/server/src/route_catalog.rs:269-270`<br>`crates/services/src/planning_extra.rs:304,356`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:92,105`<br>**Plan** docs/desktop-plan.md:104 | — |
| 5 · Create phases, evaluate requirements, transition and require override reasons | 4 | ✅ Done | `crates/server/src/route_catalog.rs:163-164,198,271-272`<br>`crates/services/src/planning_extra.rs:466,509,612,742`<br>`crates/server/tests/planning_contract.rs:332,474`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004) | — |
| 5 · Workspace phase-template CRUD and transactional deep-copy instantiation | 4 | ✅ Done | `crates/server/src/route_catalog.rs:205-207`<br>`crates/services/src/phase_templates.rs:109,147,195,271,293`<br>`crates/server/tests/planning_contract.rs:162`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:592 (BE-005) | — |
| 5 · Roadmap aggregation and dependency cycle checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:296-297`<br>`crates/services/src/portfolio_and_templates.rs:70,115`<br>`ui/src/pages/RoadmapPage.tsx:46`<br>`crates/server/tests/oauth_and_roadmap.rs:48`<br>**Plan** docs/desktop-plan.md:104 | — |
| 5 · Create and list initiatives and record initiative updates via API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:199,298`<br>`crates/services/src/planning.rs:577,606`<br>`crates/services/src/portfolio_and_templates.rs:159`<br>`ui/src/App.tsx:84-105`<br>**Plan** docs/desktop-plan.md:104 | — |
| 5 · Release and pipeline creation, listing and release note posting | 4 | ✅ Done | `crates/server/src/route_catalog.rs:165,200,299`<br>`crates/services/src/planning.rs:654,694`<br>`crates/services/src/portfolio_and_templates.rs:251`<br>`crates/services/src/phase4_areas5_12.rs:109`<br>**Plan** docs/desktop-plan.md:104 | — |
| 5 · Full portfolio detail and release workflows | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:194-200,265-272,298-299`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:56-105`<br>`ui/src/pages/PlanningAndOpsPages.tsx:169-174`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:569 (BE-004) · docs/status/IMPLEMENTATION_PLAN.md:885 (CLI-004) | Missing cycle, initiative and release detail mutations, delivery tracking and SPA phase/template controls. |
| 6 · Space and document access, creation, editing and archive | 4 | ✅ Done | `crates/server/src/route_catalog.rs:201-203`<br>`crates/services/src/knowledge.rs:136,194,268,320,422`<br>`ui/src/pages/DocsAndCyclesPages.tsx:98,113`<br>`ui/e2e/knowledge.spec.ts:4`<br>`crates/services/src/phase4_areas5_12.rs:208`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006) | — |
| 6 · Document comments, revisions and restore API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:166,273-274`<br>`crates/services/src/phase4_areas5_12.rs:153,179`<br>`crates/services/src/knowledge_extra.rs:9,44`<br>`ui/src/pages/DocsAndCyclesPages.tsx:78`<br>**Plan** docs/desktop-plan.md:104 | — |
| 6 · Request and decide document reviews under ACL and revision checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:275-276`<br>`crates/services/src/knowledge_extra.rs:78,168`<br>`crates/server/tests/knowledge_contract.rs:20`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006) | — |
| 6 · Issue, list, revoke and resolve public document links | 4 | ✅ Done | `crates/server/src/route_catalog.rs:204,277`<br>`crates/services/src/knowledge.rs:665,740,776`<br>`crates/services/src/knowledge_extra.rs:270`<br>`ui/src/pages/PublicSharePage.tsx:15`<br>`crates/server/tests/knowledge_contract.rs:20`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:636 (BE-007) | — |
| 6 · Knowledge library, templates, grants and export | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:203-204,300`<br>`crates/services/src/knowledge.rs:844`<br>`crates/services/src/jobs.rs:559`<br>`ui/src/pages/DocsAndCyclesPages.tsx:140,154`<br>`crates/services/src/portfolio_and_templates.rs:306`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:614 (BE-006) · docs/status/IMPLEMENTATION_PLAN.md:907 (CLI-005) | Spaces and page-template APIs plus export worker exist. Missing complete page tree, grant administration, export initiation and rich media workflows. |
| 7 · Create customers and requests, archive customers and add contacts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:167,208-210`<br>`crates/services/src/customers_inbox.rs:233,286,313`<br>`crates/services/src/phase4_areas5_12.rs:234,263`<br>`ui/src/pages/CustomersPage.tsx:49,70`<br>`ui/e2e/admin-journeys.spec.ts:4`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008) | — |
| 7 · Customer detail, contact changes, request revision and update history | 4 | 🔄 Partial | `crates/server/src/rest_phase4_b.rs:202-317`<br>`crates/services/src/customers_inbox.rs:118,606,789`<br>`crates/server/src/route_catalog.rs:167,208-212`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008) | Implemented handlers lack matching catalog registrations for detail, edit, history and delete. |
| 7 · Issue customer progress links and resolve public progress API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:211,278`<br>`crates/services/src/customers_inbox.rs:920`<br>`crates/services/src/identity_extra.rs:228`<br>`crates/services/tests/customer_reporting_security.rs:68`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008) | — |
| 7 · Ask links and requester intake | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:212,242`<br>`crates/services/src/webhooks_inbound.rs:269,298`<br>`ui/src/App.tsx:70-118`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008) | Public API exists. No requester portal route or authenticated email ingestion pipeline. |
| 7 · Browse and mark individual inbox items | 4 | ✅ Done | `crates/server/src/route_catalog.rs:213-214`<br>`crates/services/src/customers_inbox.rs:1073,1151`<br>`ui/src/pages/TriageAndInboxPages.tsx:270-292`<br>**Plan** docs/desktop-plan.md:104 | — |
| 7 · Snooze, bulk inbox actions, channel preferences and delivery | 4 | 🔄 Partial | `crates/services/src/customers_inbox.rs:1162,1269,1327`<br>`crates/server/src/rest_phase4_b.rs:334-406`<br>`crates/server/src/route_catalog.rs:213-214`<br>`crates/server/src/rest.rs:1447`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:658 (BE-008) | Expanded handlers are unregistered. No full digest, push and email delivery path. |
| 8 · Guest-scoped team analytics and flow metrics | 4 | ✅ Done | `crates/server/src/route_catalog.rs:215-216`<br>`crates/services/src/reporting.rs:223,591`<br>`ui/src/pages/PlanningAndOpsPages.tsx:278,285`<br>`crates/services/tests/reporting_contract.rs:87`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009) | — |
| 8 · Historical snapshots, selectable windows and risk analysis | 4 | 🔄 Partial | `crates/services/src/reporting.rs:666`<br>`crates/services/src/jobs.rs:553`<br>`crates/server/src/rest.rs:1467-1484`<br>`ui/src/pages/PlanningAndOpsPages.tsx:267`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009) | Worker and window calculations exist. Missing complete range controls, capacity and dependency drill-downs. |
| 8 · Persist reports, dashboards and widgets | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:168,286-287`<br>`crates/services/src/governance.rs:397,423,458,481`<br>`crates/services/src/phase4_areas5_12.rs:449`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009) | List/create and widget insertion stop short of report execution, editing, deletion, ordering and export. |
| 8 · Issue CSV, audit listing and audit export API | 4 | ✅ Done | `crates/server/src/route_catalog.rs:217-218,301`<br>`crates/services/src/reporting.rs:827,938`<br>`crates/services/src/portfolio_and_templates.rs:340`<br>`crates/services/tests/reporting_contract.rs:378`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009) | — |
| 8 · Filterable audit evidence for every mutation | 4 | 🔄 Partial | `crates/services/src/teams.rs:12`<br>`crates/services/src/reporting.rs:715,827`<br>`crates/server/src/rest.rs:1505`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:681 (BE-009) | Recorder and service cursor filters exist. Complete HTTP filters and per-mutation coverage unproven. |
| 9 · Claim, heartbeat, release and submit issue results under ownership checks | 4 | ✅ Done | `crates/server/src/route_catalog.rs:221-224`<br>`crates/services/src/agents.rs:248,334,389,441`<br>`crates/services/tests/agents_contract.rs:83,307`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:374`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010) | — |
| 9 · Persist and retrieve token-budgeted context manifests for supported targets | 4 | ✅ Done | `crates/server/src/route_catalog.rs:225-226`<br>`crates/services/src/agents.rs:863,1010,1103`<br>`crates/services/tests/agents_contract.rs:365`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:400`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010) | — |
| 9 · Propose and review protected issue edits against a base revision | 4 | ✅ Done | `crates/server/src/route_catalog.rs:284-285`<br>`crates/services/src/governance.rs:137,200`<br>`crates/services/tests/agents_contract.rs:454`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010) | — |
| 9 · Broader proposal targets, approvals and operator UX | 4 | 🔄 Partial | `crates/services/src/governance.rs:12,200`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:369-417`<br>`sdk/verk.ts:344,406`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:704 (BE-010) · docs/status/IMPLEMENTATION_PLAN.md:929 (CLI-006) | No complete approval screen or verified executor for every SDK proposal kind. |
| 9 · Serve and snapshot the shared authenticated GraphQL schema | 4 | ✅ Done | `crates/server/src/route_catalog.rs:252-253`<br>`crates/server/src/graphql.rs:524,531,544`<br>`crates/server/tests/graphql_contract.rs:51-56`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:254 (SUR-001) | — |
| 9 · Preserve Team and Linear GraphQL contracts | 4 | 🔄 Partial | `crates/server/src/graphql.rs:544-562`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>`docs/parity.md:19-20`<br>§4 V2<br>**Plan** docs/desktop-plan.md:46 · docs/status/IMPLEMENTATION_PLAN.md:254 (SUR-001) | 14 queries and 12 mutations shared across endpoints. Legacy sets have 51 and 116 operations. Missing fields and workspace shapes need reviewed dispositions. |
| 9 · MCP JSON-RPC discovery, validated tool registry, core and read-only profiles | 4 | ✅ Done | `crates/server/src/route_catalog.rs:304-306`<br>`crates/server/src/mcp.rs:185,534,581,1206`<br>`crates/server/tests/mcp_contract.rs:95,119`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:275 (SUR-002) | — |
| 9 · Agent card, machine-readable text, resources, templates and prompts | 4 | ✅ Done | `crates/server/src/route_catalog.rs:125-127`<br>`crates/server/src/rest.rs:90`<br>`crates/server/src/mcp.rs:1284-1369`<br>`crates/server/tests/mcp_contract.rs:119`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:296 (SUR-003) | — |
| 9 · Cross-surface issue reads, writes, conflicts and MCP replay checks | 4 | ✅ Done | `crates/server/tests/surface_parity.rs:181`<br>`crates/server/src/rest.rs:471`<br>`crates/server/src/graphql.rs:308`<br>`crates/server/src/mcp.rs:627`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:317 (SUR-004) | — |
| 9 · Preserve full legacy tool schemas, authorization and idempotency | 4 | 🔄 Partial | `crates/server/src/mcp.rs:91-121,541,645`<br>`crates/server/tests/snapshots/mcp_contract.json:1-12`<br>`docs/parity.md:14-15`<br>§4 V2<br>**Plan** docs/desktop-plan.md:47 · docs/status/IMPLEMENTATION_PLAN.md:275 (SUR-002) | 49 total current tools, 9 in Linear mode. Legacy lists 81 and 45. No per-tool equivalence results. |
| 9 · Preserve every domain fact, subscription and payload contract | 4 | 🔄 Partial | `crates/services/src/events.rs:16-68`<br>`crates/services/tests/event_inventory.rs:22,114`<br>`docs/parity.md:17-18`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:336 (SUR-005) | Current lists contain 27 facts and 18 webhook events versus 83 and 45. No reviewed disposition of differences. |
| 10 · Automatic CSV mapping, validation, preview, atomic deduplicated issue import and checkpoint | 4 | ✅ Done | `crates/server/src/route_catalog.rs:229-230`<br>`crates/services/src/import_export.rs:207,396,459`<br>`ui/src/pages/SettingsHubPage.tsx:991,1010`<br>`crates/services/tests/import_export_contract.rs:46,93,124`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011) | — |
| 10 · Persist, inspect, resume and reconcile import runs | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:231`<br>`crates/server/src/rest.rs:1800`<br>`crates/services/src/import_export.rs:841-891,1052`<br>`crates/services/tests/import_export_contract.rs:335`<br>`crates/server/src/rest.rs:1759-1786`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011) | Records exist. Generic executor returns source_required and cannot restart from stored input. HTTP handlers also omit explicit mapping controls. |
| 10 · Live Linear migration of identities, identifiers, graph, history and files | 4 | 🔄 Partial | `crates/services/src/import_export.rs:858-870`<br>`crates/services/tests/linear_contract.rs:11`<br>`crates/services/src/identity_extra.rs:151`<br>`ui/src/pages/SettingsHubPage.tsx:991`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011) | Fixture and job shell only. No live credential-to-page execution, full identifier reconciliation, delta replay or recovery proof. |
| 10 · Portable Linear export, retrieval and cleanup | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:302`<br>`crates/server/src/rest_wave2.rs:431-453`<br>`crates/services/src/jobs.rs:568-575`<br>`crates/services/src/import_export.rs:935-971`<br>`crates/services/tests/import_export_contract.rs:181`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:727 (BE-011) | Worker emits team JSON limited to 5,000 issues. Missing full ZIP, related objects, attachments and round-trip acceptance. |
| 11 · Store encrypted integration credentials and list metadata | 4 | ✅ Done | `crates/server/src/route_catalog.rs:283`<br>`crates/services/src/identity_extra.rs:151,194`<br>`crates/services/src/secrets.rs:95`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | — |
| 11 · Outbound signed delivery, retry and delivery history | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:232-233,169`<br>`crates/services/src/integrations.rs:192,409,519`<br>`ui/src/pages/SettingsHubPage.tsx:926`<br>`crates/services/tests/event_inventory.rs:227`<br>§4 V4<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | Creation depends on DNS. No successful delivery and retry evidence in this run. |
| 11 · Edit, pause, rotate webhook secrets and retry individual deliveries | 4 | 🔄 Partial | `crates/server/src/rest_inbound.rs:160,211,222`<br>`crates/services/src/integrations.rs:255,362,615`<br>`crates/server/src/route_catalog.rs:169,232-233`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | Existing handlers lack catalog bindings. Only list, create, delete and history exposed. |
| 11 · Authenticate GitHub and GitLab callbacks and associate issue keys | 4 | ✅ Done | `crates/server/src/route_catalog.rs:239-240`<br>`crates/server/src/rest_inbound.rs:91,116`<br>`crates/services/src/webhooks_inbound.rs:32,148`<br>`crates/server/tests/inbound_and_mcp.rs:50`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | — |
| 11 · GitHub merge completion and history consistency | 4 | 🛑 Broken | `crates/services/src/webhooks_inbound.rs:125-141`<br>`crates/services/src/issues.rs:889,917`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) · docs/desktop-plan.md:78-81 | Direct status UPDATE omits workflow pairing and history/cycle calls. SQL result is discarded before counting completion. |
| 11 · Slack integration | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:241`<br>`crates/services/src/webhooks_inbound.rs:230-265`<br>`docs/integrations/slack.md:1-18`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | Validates signatures and answers challenges. Ordinary events return OK without issue actions. |
| 11 · Authenticated email-to-issue intake | 4 | ⏳ Pending | `crates/server/src/route_catalog.rs:234-243`<br>`crates/services/src/webhooks_inbound.rs:298`<br>§4 V2<br>**Plan** docs/integrations/email-intake.md:1-14 · .kilo/plans/1798207940609-complete-phases-4-7.md:55-60 | No email receiver in current router. |
| 11 · Sentry event intake | 4 | ⏳ Pending | `crates/server/src/route_catalog.rs:232-243`<br>§4 V2<br>**Plan** docs/integrations/sentry.md:1-14 | No Sentry-specific callback or consumer found. |
| 11 · SCIM discovery, user lifecycle and groups | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:234-238`<br>`crates/server/src/rest_inbound.rs:278,325,352`<br>`crates/services/src/webhooks_inbound.rs:420,511,536`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | Collection GET selects the older rest handler. Item GET and DELETE handlers exist without routes. Groups expose listing only. |
| 11 · SCIM cross-workspace duplicate error contract | 4 | 🛑 Broken | `crates/server/tests/identity_integrations_contract.rs:357-370`<br>`crates/services/src/webhooks_inbound.rs:642-659`<br>`crates/server/src/rest_inbound.rs:314`<br>§4 V4<br>`crates/server/src/rest_inbound.rs:32-53`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:749 (BE-012) | 409 is correct. Response uses detail while test expects error. Reconcile the contract without weakening isolation. |
| 11 · Workspace-configured GitHub, Google and generic OIDC sign-in | 4 | ⏳ Pending | `crates/server/src/route_catalog.rs:128-135,243,282,288-295`<br>`ui/src/pages/AuthPages.tsx:94`<br>§4 V2<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:771 (BE-013) | No upstream provider initiation, callback or account linking. OAuth server endpoints serve a different purpose. |
| 12 · Profile editing | 4 | ✅ Done | `crates/server/src/route_catalog.rs:294`<br>`crates/services/src/oauth_and_privacy.rs:1372`<br>`ui/src/pages/AccountPage.tsx:33`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014) | — |
| 12 · Personal data export completeness and privacy | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:135`<br>`crates/services/src/oauth_and_privacy.rs:397,1366`<br>`ui/src/pages/AccountPage.tsx:155`<br>`crates/server/tests/governance_contract.rs:236`<br>§4 V3<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014) | Download exists. Credential exclusion and completeness suite cannot compile. |
| 12 · Erasure and successor ownership contract | 4 | 🛑 Broken | `crates/server/src/route_catalog.rs:295`<br>`crates/services/src/oauth_and_privacy.rs:1432-1474`<br>`ui/src/pages/AccountPage.tsx:193`<br>`crates/server/tests/oauth_and_roadmap.rs:284`<br>`crates/server/tests/governance_contract.rs:478`<br>§4 V4<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014) | Erasure returned 409 where the older test expects 200. Reconcile sole-owner transfer and successful anonymization evidence. |
| 12 · Workspace controls and stale-write rejection | 4 | 🔄 Partial | `crates/server/src/route_catalog.rs:151`<br>`crates/services/src/phase4_areas5_12.rs:517,563`<br>`crates/server/src/rest_phase4_b.rs:447,458`<br>`crates/server/tests/governance_contract.rs:172`<br>§4 V3<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014) | GET and PUT exist. Governance regression covering preservation and conflicts cannot run. |
| 12 · Retention, recovery holds and daily maintenance | 4 | 🔄 Partial | `crates/services/src/operations.rs:19-55`<br>`crates/services/src/governance.rs:310,364`<br>`crates/services/src/jobs.rs:532`<br>`crates/server/tests/governance_contract.rs:748`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:794 (BE-014) | Maintenance action exists. No proven periodic producer or passing hold regression. Several SQL errors become zero counts. |
| 12 · Health, job and event listing and explicit queue drain | 4 | ✅ Done | `crates/server/src/route_catalog.rs:123,247-249`<br>`crates/server/src/rest.rs:72,1943,1954,1965`<br>`crates/services/src/jobs.rs:829`<br>`crates/services/src/events.rs:360`<br>**Plan** docs/desktop-plan.md:105 | — |
| 12 · Administration across reporting, imports, automation and governance | 4 | 🔄 Partial | `ui/src/App.tsx:105-114`<br>`ui/src/pages/SettingsHubPage.tsx:165,173,991`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:369`<br>`ui/src/pages/PlanningAndOpsPages.tsx:267`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:929 (CLI-006) | Basic settings exist. Missing complete job, audit, policy, import recovery and operator dashboards. |

#### Phase 5 — Native and client journeys

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Serve the React SPA with route splitting, query caching and a shared HTTP client | 5 | ✅ Done | `ui/src/main.tsx:1-20`<br>`ui/src/App.tsx:64-118`<br>`crates/server/src/lib.rs:40-46`<br>`ui/src/lib/api.ts:114-129`<br>§4 V5<br>**Plan** docs/desktop-plan.md:107 | — |
| Team shell, persisted appearance, search palette, shortcuts and responsive navigation | 5 | ✅ Done | `ui/src/main.tsx:7-12`<br>`ui/src/components/Layout.tsx:128,166`<br>`ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31,71`<br>**Plan** docs/desktop-plan.md:107 | — |
| Legacy canonical links and replacement routes | 5 | 🔄 Partial | `ui/src/App.tsx:70-118`<br>`crates/server/src/lib.rs:40-46`<br>`docs/parity.md:23-30`<br>**Plan** docs/desktop-plan.md:107 · docs/linear-master-plan.md:727-757 | Team-slug sections and public share resolve. Unmatched URLs redirect to login. No full alias or redirect inventory. |
| Resolve bundled SPA, start embedded server and create main WebView | 5 | ✅ Done | `crates/desktop/src/lib.rs:631-662,749-758`<br>`crates/server/src/lib.rs:52-60`<br>`crates/desktop/tests/native_contract.rs:18-38`<br>§4 V8<br>**Plan** docs/desktop-plan.md:111 | — |
| Tray, hide-on-close and switchable background execution | 5 | ✅ Done | `crates/desktop/src/lib.rs:506,803-818,857-863`<br>`ui/src/pages/SettingsHubPage.tsx:487`<br>**Plan** docs/desktop-plan.md:111 | — |
| Start-at-login setting and plugin wiring | 5 | ✅ Done | `crates/desktop/src/lib.rs:515,731-734`<br>`ui/src/pages/SettingsHubPage.tsx:500`<br>**Plan** docs/desktop-plan.md:111 | — |
| Native notifications | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:526,735,870`<br>`crates/desktop/capabilities/default.json:13-26`<br>§4 V2<br>**Plan** docs/desktop-plan.md:111 | Command and capability exist. No UI invocation or inbox delivery bridge found. |
| Global quick capture shortcut, window and issue creation | 5 | ✅ Done | `crates/desktop/src/lib.rs:471,740-762`<br>`ui/src/App.tsx:73`<br>`ui/src/pages/QuickCapturePage.tsx:27-39`<br>**Plan** docs/desktop-plan.md:111 | — |
| Single instance, restored window state, menus, navigation and additional windows | 5 | ✅ Done | `crates/desktop/src/lib.rs:231,284,723-731,825`<br>`ui/src/components/NativeMenuBridge.tsx:28-43`<br>**Plan** docs/desktop-plan.md:111 | — |
| Open a specific issue from a verk URI | 5 | 🛑 Broken | `crates/desktop/src/lib.rs:208-228`<br>`ui/src/components/NativeMenuBridge.tsx:25`<br>`ui/src/App.tsx:70-118`<br>`crates/desktop/tests/native_contract.rs:73`<br>**Plan** docs/desktop-plan.md:111 · docs/desktop-user-guide.md:25 | Native mapper emits /resolve/issue/{ident}. Router has no resolver, so its wildcard sends this to login. |
| Native file dialogs and OS file drops | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:736`<br>`crates/desktop/capabilities/default.json:22-24`<br>`ui/src/pages/IssuesPage.tsx:456,1017`<br>§4 V2<br>**Plan** docs/desktop-plan.md:111 | Plugin and uploads exist. Board drag handlers move cards. No dialog caller or native file-drop handler found. |
| Configure Cursor, Claude, Codex, VS Code and Windsurf MCP | 5 | 🔄 Partial | `crates/desktop/src/lib.rs:145-204,606-627`<br>`ui/src/pages/SettingsHubPage.tsx:426`<br>`crates/desktop/tests/native_contract.rs:40,104`<br>§4 V8<br>**Plan** docs/desktop-plan.md:111 · docs/status/IMPLEMENTATION_PLAN.md:973 (CLI-008) | Atomic JSON helper passes with physical temp path. Client-specific discovery and connection unverified. Default macOS temp path fails. |
| Clean Windows acceptance of all native behaviors | 5 | ❓ Unknown | `docs/status/evidence/installer-smoke.md:3-5`<br>`.github/workflows/desktop.yml:109-110`<br>`scripts/desktop-smoke.mts:22-34`<br>**Plan** docs/desktop-plan.md:113 · docs/status/IMPLEMENTATION_PLAN.md:973 (CLI-008) | Matrix output describes required journeys. No packaged Windows observations. |
| VS Code SecretStorage migration, sign-in, create and open issue command wiring | 5 | ✅ Done | `extensions/vscode/extension.js:35,50-61,82`<br>`extensions/vscode/extension.test.js:1`<br>§4 V5<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:841 (CLI-002) | — |
| SDK request pipeline, cancellation, timeouts, conflicts and 16 declared method/path pairs | 5 | ✅ Done | `sdk/verk.ts:24,44,127,161,222,272,307,344`<br>`crates/server/tests/openapi_contract.rs:72`<br>`sdk/verk.test.ts:1`<br>§4 V5<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:819 (CLI-001) | — |
| Fully typed SDK operation contracts and live integration suite | 5 | 🔄 Partial | `crates/server/src/openapi.rs:199,240`<br>`sdk/verk.ts:376-420`<br>`scripts/check-contract-drift.mts:42-76`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:819 (CLI-001) · .kilo/plans/1798207940609-complete-phases-4-7.md:107-115 | Generic OpenAPI fallbacks, handwritten shapes and mock fetch tests leave body, error, binary and live coverage incomplete. |

#### Phase 6 — Hardening

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Mandatory Rust formatting, lint and workspace test gates | 6 | 🛑 Broken | `.github/workflows/desktop.yml:95-97`<br>`crates/desktop/src/lib.rs:93`<br>`crates/services/tests/reporting_contract.rs:57`<br>`crates/server/tests/governance_contract.rs:240`<br>`crates/server/Cargo.toml:25-31`<br>§4 V3<br>**Plan** docs/desktop-plan.md:75 · docs/status/IMPLEMENTATION_PLAN.md:997 (QA-001) | Formatting differs in three files. Clippy fails on an eight-argument helper. Governance test cannot resolve sqlx. |
| Crash and power-loss durability | 6 | 🔄 Partial | `crates/db/tests/crash_recovery.rs:8`<br>`crates/db/src/pool.rs:390`<br>`docs/status/evidence/hardening.md:19`<br>**Plan** docs/desktop-plan.md:117 · docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004) | WAL reopen test passes. No killed child process or power-loss report. |
| Create and hash SQLite backups, verify integrity and stage at an unused destination | 6 | ✅ Done | `crates/services/src/operations.rs:112,177,211`<br>`crates/db/src/pool.rs:369`<br>`crates/server/tests/hardening.rs:324`<br>`crates/desktop/tests/native_contract.rs:84`<br>**Plan** docs/desktop-plan.md:117 | — |
| CLI restore over an existing offline installation | 6 | 🛑 Broken | `crates/cli/src/main.rs:123-125`<br>`crates/services/src/operations.rs:211-224`<br>**Plan** docs/desktop-plan.md:117 · docs/desktop-user-guide.md:44 | Command passes the current DB path. Service refuses existing targets. Documented safety-copy and replacement flow is missing. |
| Manual backup from Settings | 6 | 🛑 Broken | `ui/src/pages/SettingsHubPage.tsx:656`<br>`crates/server/src/route_catalog.rs:246`<br>`crates/server/src/rest.rs:1934-1941`<br>`crates/desktop/src/lib.rs:565`<br>`ui/src/lib/api.ts:125-129`<br>**Plan** docs/desktop-plan.md:117 | Team endpoint always rejects whole-DB creation. Connect the privileged native command and retain the server restriction. |
| Upgrade a synthetic prior SQLite schema and reject corrupt, modified and future migrations | 6 | ✅ Done | `crates/db/tests/migration_upgrade.rs:54,69,238,279,299,325`<br>`crates/db/src/pool.rs:233`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1036 (QA-003) | — |
| Enforce measured release performance budgets | 6 | 🔄 Partial | `crates/server/tests/perf_budget.rs:38,74,85`<br>`.github/workflows/desktop.yml:97`<br>`docs/status/evidence/hardening.md:19`<br>**Plan** docs/desktop-plan.md:117 · docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004) | Small service budget passes. Missing sustained HTTP p50/p95/p99, large-dataset and hardware-linked CI evidence. |
| Authorization matrix across all credential, role, resource and transport combinations | 6 | 🔄 Partial | `crates/server/tests/authorization_matrix.rs:71`<br>`crates/services/tests/phase3_core.rs:18`<br>`crates/server/tests/teams_contract.rs:179`<br>`docs/status/evidence/hardening.md:19`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1017 (QA-002) | Service-account and selected guest cases pass. Full OAuth, session, key, SDK and denied-write side-effect matrix absent. |
| Repeatable webhook and secret-redaction test gates | 6 | 🛑 Broken | `crates/services/tests/event_inventory.rs:215-227`<br>`crates/server/tests/security_audit.rs:127-148`<br>`crates/services/src/integrations.rs:53,192`<br>§4 V4<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004) | Host resolution failed and security test unwrapped an absent webhook secret. Bundle assertions were never reached. |
| Team diagnostics JSON, ZIP, logs and final security review | 6 | 🔄 Partial | `crates/services/src/operations.rs:60,231-252`<br>`crates/server/src/rest.rs:1889-1929`<br>`crates/server/tests/security_audit.rs:137`<br>`docs/status/evidence/hardening.md:19`<br>**Plan** docs/desktop-plan.md:117 · docs/status/IMPLEMENTATION_PLAN.md:1056 (QA-004) | Implementation exists. No passing full scan or reviewer signoff in this checkout. |
| Both themes, keyboard, zoom, motion, contrast and assistive technology | 6 | 🔄 Partial | `ui/e2e/accessibility.spec.ts:56,68`<br>`ui/lighthouse.config.cjs:1-24`<br>`docs/status/evidence/accessibility.md:3-7`<br>§4 V6<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:952 (CLI-007) | Chromium and axe passed sampled routes. Missing full route Lighthouse artifacts, manual review and signed-build checks. |
| CI matrices and retained evidence | 6 | 🔄 Partial | `.github/workflows/desktop.yml:9-18,50-53,69-82,109-110,137-140`<br>`.github/workflows/release-desktop.yml:30-39`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:997 (QA-001) | Checks defined. Smoke step prints a matrix and verifier help. No complete packaged runs or retained candidate evidence. |
| Reject incomplete tasks, parity and release evidence | 6 | 🔄 Partial | `scripts/check-release-readiness.mts:93-168`<br>`scripts/generate-parity-ledger.mts:295-354`<br>`docs/status/evidence/catalog.json:1-7`<br>§4 V9<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1078 (QA-005) | Current gate fails closed. It checks evidence strings and references without proving actual signed files and smoke outcomes. |

#### Phase 7 — Release and retirement

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Signed updater discovery, platform manifest and authenticity checks | 7 | 🔄 Partial | `crates/desktop/src/lib.rs:738`<br>`crates/desktop/tauri.conf.json:28-36,55-62`<br>`ui/src/pages/SettingsHubPage.tsx:529`<br>`scripts/verify-desktop-artifacts.mts:54-73`<br>`crates/desktop/tauri.conf.json:56-62`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1100 (REL-001) | Plugin and artifact flag exist. No updater endpoints or public key in checked-in config or tested rejection of tampering. |
| Back up, download and install an available update | 7 | 🛑 Broken | `ui/src/pages/SettingsHubPage.tsx:569-601`<br>`ui/src/lib/api.ts:125-129`<br>`crates/server/src/rest.rs:1934-1941`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1100 (REL-001) | The awaited backup returns forbidden before download. No working signed update journey. |
| Capture the old database before upgrading | 7 | 🛑 Broken | `crates/desktop/src/lib.rs:659-674`<br>`crates/services/src/lib.rs:52-68`<br>`crates/db/src/pool.rs:146`<br>**Plan** docs/desktop-plan.md:121 | Initialization runs migrations and due jobs before the pre-upgrade backup. It cannot protect the original schema. |
| Offline rollback, sidecar preservation and binary recovery | 7 | 🔄 Partial | `crates/desktop/src/lib.rs:104,578-601,642`<br>`crates/desktop/tests/native_contract.rs:84`<br>`docs/status/evidence/installer-smoke.md:3-5`<br>**Plan** docs/desktop-plan.md:121 · docs/status/IMPLEMENTATION_PLAN.md:1182 (REL-005) | Restore staging works in a helper. No UI rollback caller, proven N−1 safety copy or binary rollback exercise. |
| macOS signing, notarization and DMG qualification | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:78-113`<br>`docs/runbooks/macos-signing.md:1-18`<br>`docs/status/evidence/installer-smoke.md:3-5`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1122 (REL-002) | Workflow inputs and instructions exist. No signed, stapled and verified DMG evidence. |
| Windows NSIS and MSI Authenticode signing | 7 | 🔄 Partial | `.github/workflows/release-desktop.yml:85-94,101-120`<br>`crates/desktop/tauri.conf.json:35-54`<br>`docs/runbooks/windows-signing.md:1-19`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1142 (REL-003) | Flag preflight exists. No demonstrated signing provider execution or signature verification on artifacts. |
| DEB and AppImage metadata, checksums and provenance | 7 | 🔄 Partial | `crates/desktop/tauri.conf.json:35-41`<br>`.github/workflows/release-desktop.yml:121-126`<br>`scripts/verify-desktop-artifacts.mts:32-54`<br>`docs/status/evidence/installer-smoke.md:3`<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1162 (REL-004) | Targets and verifier exist. No retained verified packages or provenance. Confirm upload path against workspace target. |
| Signed clean-install, upgrade, rollback, link and uninstall matrix | 7 | ⏳ Pending | `docs/status/evidence/installer-smoke.md:3-5`<br>`scripts/desktop-smoke.mts:46-64`<br>§4 V9<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1182 (REL-005) | Evidence explicitly NOT RUN. Health probe alone cannot establish all five journeys per package. |
| Desktop orientation, data locations and agent quickstart | 7 | ✅ Done | `docs/desktop-user-guide.md:1-43`<br>`README.md:1-20`<br>`docs/agent-quickstart.md:67`<br>**Plan** docs/desktop-plan.md:121 | — |
| Keep CLI, SDK and operator procedures synchronized | 7 | 🔄 Partial | `crates/cli/src/main.rs:81-151,177-219`<br>`sdk/verk.ts:127-344`<br>`docs/desktop-user-guide.md:38-48`<br>§4 V7<br>**Plan** docs/desktop-plan.md:121 | Selected generated types match. CLI restore behavior, host-specific MCP setup and complete live client contracts remain open. |
| Remove active Next.js, Prisma, Docker, Vercel and web service entry points | 7 | ✅ Done | `Cargo.toml:1-14`<br>`package.json:1-15`<br>`docs/decisions/0028-rust-desktop-rewrite.md:50-61`<br>§4 V1<br>**Plan** docs/desktop-plan.md:121 | — |
| Freeze, approve, distribute and monitor a releasable candidate | 7 | 🔄 Partial | `docs/runbooks/desktop-cutover.md:3-30`<br>`docs/status/RELEASE_READINESS.md:3-7`<br>§4 V9<br>**Plan** docs/status/IMPLEMENTATION_PLAN.md:1202 (REL-006) | Runbook exists. NO-GO, dirty tree, missing signatures, owners, observation evidence and rollback rehearsal. |
| Close every legacy contract by test, reviewed replacement or accepted gap | 7 | ⏳ Pending | `docs/status/parity-mapping.json:1-6,33`<br>`docs/status/evidence/catalog.json:1-7`<br>`docs/parity.md:9-21`<br>§4 V9<br>**Plan** docs/desktop-plan.md:123 · docs/status/IMPLEMENTATION_PLAN.md:1078 (QA-005) | No evidence entries, replacements or gap decisions. All 952 remain unresolved. |


### Earlier Linear program, separate scope

These broad requirement groups overlap the desktop rows. Their stricter acceptance criteria explain why some implemented desktop functions appear within a Partial historical program.

#### L0

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Reference capture, consumer inventory and environment separation | L0 | 🔄 Partial | `crates/services/tests/linear_contract.rs:11`<br>`docs/status/audit-scope.json:9-14`<br>`docs/status/evidence/catalog.json:1-7`<br>**Plan** docs/linear-master-plan.md:167-179 | Pinned SDL exists. No complete authorized workspace, SDK, tool or screenshot capture or rehearsal environment record. |
| Importer corrections and read-only canaries | L0 | 🔄 Partial | `crates/services/tests/linear_contract.rs:11`<br>`crates/services/src/import_export.rs:858-869`<br>`crates/server/src/route_catalog.rs:302`<br>§4 V3<br>**Plan** docs/linear-master-plan.md:180-192 | No staged selections or seven successful canaries on the current stack. Rust gates fail. |

#### L1

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Workspace identity, nested teams, common labels and cross-team portfolio | L1 | 🔄 Partial | `crates/db/migrations/0001_initial.sql:52,270`<br>`crates/services/src/teams.rs:146,980`<br>`crates/server/src/route_catalog.rs:136-150`<br>**Plan** docs/linear-master-plan.md:201-214 | Workspace membership exists. No full alias, nested team, workspace label and shared portfolio administration. |
| Exact workflow identity, duplicate and intake semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:622-665`<br>`crates/services/src/workflow.rs:42,97`<br>`crates/services/src/webhooks_inbound.rs:125-140`<br>**Plan** docs/linear-master-plan.md:215-232 | Default pairing exists. Direct merge writes bypass it and import identity is missing. |
| Distinct archive, deletion, automated closing and recovery semantics | L1 | 🔄 Partial | `crates/services/src/issues.rs:951,1018`<br>`crates/services/src/issues_extra.rs:196,227`<br>`crates/services/src/operations.rs:19`<br>**Plan** docs/linear-master-plan.md:233-245 | Explicit archive and recovery exist. Automatic closing, retention and offline tombstone equivalence absent. |
| Compatibility schema and operational source mapping | L1 | 🔄 Partial | `crates/db/migrations/0001_initial.sql:270,698,1589,1974`<br>`crates/services/src/import_export.rs:858-869`<br>**Plan** docs/linear-master-plan.md:246-266 | Many entities are present. Complete historical import and use of the mapping graph remain open. |

#### L2

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Source discovery, manifest, graph import and cutover | L2 | 🔄 Partial | `crates/services/src/import_export.rs:207,459,841`<br>`crates/server/src/route_catalog.rs:229-231`<br>**Plan** docs/linear-master-plan.md:275-308 | CSV works. No working live Linear discovery, object pagination or staged migration. |
| Source attribution, idempotency, checkpoints and deltas | L2 | 🔄 Partial | `crates/services/src/import_export.rs:628,652,858-869`<br>`crates/services/tests/import_export_contract.rs:124`<br>**Plan** docs/linear-master-plan.md:309-331 | CSV checkpointing is narrower than complete identity, delta, deletion and repeat-import reconciliation. |
| Migrate embedded media and rewrite references with checksums | L2 | ⏳ Pending | `crates/services/src/storage.rs:37`<br>`crates/services/src/import_export.rs:858-869`<br>**Plan** docs/linear-master-plan.md:332-342 | Local upload exists. No authorized Linear file transfer or rewrite stage. |
| Interoperable export and complete workspace recovery | L2 | 🔄 Partial | `crates/services/src/import_export.rs:935-969`<br>`crates/services/src/operations.rs:112,211`<br>**Plan** docs/linear-master-plan.md:343-354 | SQLite and issue JSON exist separately. No tested object-store and graph recovery package. |

#### L3

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Workspace GraphQL, Relay filters and compatible mutations | L3 | 🔄 Partial | `crates/server/src/graphql.rs:518-562`<br>`crates/server/tests/snapshots/current_graphql_schema.graphql:55-84`<br>**Plan** docs/linear-master-plan.md:362-388 | Shared schema returns lists and JSON wrappers. Missing full workspace and connection semantics. |
| Pinned upstream SDK drop-in acceptance | L3 | ⏳ Pending | `sdk/package.json:1-12`<br>`sdk/verk.ts:44`<br>`crates/services/tests/linear_contract.rs:11`<br>**Plan** docs/linear-master-plan.md:389-405 | Local client tests do not exercise pinned upstream SDK queries against the server. |
| Tool, resource, identifier and sharing compatibility | L3 | 🔄 Partial | `crates/server/src/mcp.rs:87-120,541`<br>`crates/server/tests/mcp_contract.rs:119`<br>**Plan** docs/linear-master-plan.md:406-437 | Current discovery and calls work for a subset. Full legacy operation diff unresolved. |
| Dual-format webhook contracts and replay reliability | L3 | 🔄 Partial | `crates/services/src/integrations.rs:409,519`<br>`crates/services/src/events.rs:48-68`<br>`crates/services/tests/event_inventory.rs:114`<br>**Plan** docs/linear-master-plan.md:438-458 | Mapped envelopes exist. Event subsets and unverified replay and delivery behavior remain. |

#### L4

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Rich multi-property composer, templates and automatic drafts | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:323,456`<br>`crates/services/src/issues.rs:1556`<br>**Plan** docs/linear-master-plan.md:466-482 | Missing complete template and draft workflow, recurring creation and offline recovery. |
| Full issue detail navigation, rich editing, hierarchy and lifecycle | L4 | 🔄 Partial | `ui/src/pages/IssuesPage.tsx:169,440,1362`<br>`crates/services/src/issues_extra.rs:67,477`<br>**Plan** docs/linear-master-plan.md:483-503 | Core editing works. Full rich editor, subscriber, conversion and previous/next journeys unverified. |
| Virtualized tables, swimlanes, nested filtering and display defaults | L4 | 🔄 Partial | `crates/services/src/views_search.rs:78`<br>`ui/src/pages/IssuesPage.tsx:421,969,1017`<br>**Plan** docs/linear-master-plan.md:504-524 | Bulk list and board exist. Full layouts and virtualization absent. |
| Two keyboard maps and complete shortcut registry | L4 | 🔄 Partial | `ui/src/components/CommandPalette.tsx:71`<br>`ui/e2e/workspace.spec.ts:31`<br>**Plan** docs/linear-master-plan.md:525-555 | Only selected shortcuts and focus behavior substantiated. |

#### L5

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Priority inbox, reminders, grouping and multi-channel notifications | L5 | 🔄 Partial | `crates/services/src/customers_inbox.rs:1073,1162,1327`<br>`crates/server/src/route_catalog.rs:213-214`<br>**Plan** docs/linear-master-plan.md:562-574 | Missing connected snooze, preference and cross-channel delivery workflows. |
| Four personal work tabs and independent display preferences | L5 | 🔄 Partial | `crates/services/src/views_search.rs:696`<br>`crates/server/src/route_catalog.rs:160`<br>`ui/src/App.tsx:76-118`<br>**Plan** docs/linear-master-plan.md:575-585 | Personal query exists without complete per-tab UI. |
| Assignment, wake-up, required properties and SLA triage | L5 | 🔄 Partial | `crates/services/src/workflow.rs:254,294`<br>`crates/services/src/phase4_areas1_4.rs:1167`<br>`crates/server/src/route_catalog.rs:159`<br>**Plan** docs/linear-master-plan.md:586-598 | Queue decisions exist. No complete routing, wake-up and SLA lifecycle. |
| Automatic cycles, exceptions, capacity and burndown | L5 | 🔄 Partial | `crates/services/src/planning_extra.rs:121`<br>`crates/db/migrations/0001_initial.sql:1613,1641`<br>`ui/src/pages/DocsAndCyclesPages.tsx:437`<br>**Plan** docs/linear-master-plan.md:599-613 | Manual advance and history exist. Full scheduling and capacity journey missing. |
| Nested portfolio, timelines, status updates and Pulse | L5 | 🔄 Partial | `crates/services/src/planning.rs:298`<br>`crates/services/src/portfolio_and_templates.rs:115,159`<br>`ui/src/pages/ProjectsAndAgentsPages.tsx:105`<br>**Plan** docs/linear-master-plan.md:614-631 | Roadmap and updates exist. Multi-team editing, reminders and Pulse distribution incomplete. |
| Nested knowledge, real-time editing, embeds and export | L5 | 🔄 Partial | `crates/services/src/knowledge.rs:320,665`<br>`crates/server/src/route_catalog.rs:303`<br>`ui/src/pages/DocsAndCyclesPages.tsx:113`<br>**Plan** docs/linear-master-plan.md:632-652 | Missing end-to-end live editor, deep tree and full export UX. |

#### L6

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Customer demand aggregation and communication | L6 | 🔄 Partial | `crates/services/src/customers_inbox.rs:313,456,920`<br>`crates/server/src/route_catalog.rs:208-211`<br>**Plan** docs/linear-master-plan.md:658-667 | Creation and progress links exist. Missing wired history, impact filters and complete demand analysis. |
| Release stages, commit attribution and deployment history | L6 | 🔄 Partial | `crates/services/src/planning.rs:694`<br>`crates/services/src/phase4_areas5_12.rs:109`<br>`crates/server/src/route_catalog.rs:299`<br>**Plan** docs/linear-master-plan.md:668-678 | Release records and notes lack a complete deployment-event lifecycle. |
| Interactive metrics, shared dashboards and scheduled reports | L6 | 🔄 Partial | `crates/services/src/reporting.rs:223,591`<br>`crates/services/src/governance.rs:423`<br>`crates/server/src/route_catalog.rs:286-287`<br>**Plan** docs/linear-master-plan.md:679-695 | Metrics exist. No complete saved execution or delivery flow. |
| Nested automation designer, dry runs, priority and recovery | L6 | 🔄 Partial | `crates/services/src/workflow.rs:470,713,955`<br>`crates/server/src/route_catalog.rs:188-189`<br>**Plan** docs/linear-master-plan.md:696-712 | Core rule engine lacks complete simulation, action and execution-history UX. |
| Connector ecosystem, diagnostics and replay | L6 | 🔄 Partial | `crates/server/src/route_catalog.rs:239-242`<br>`crates/services/src/webhooks_inbound.rs:230-265`<br>**Plan** docs/linear-master-plan.md:713-725 | Selected signed hooks exist. Full Slack, Teams, Jira, design, calendar and other connectors absent. |

#### L7

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Canonical workspace URLs, alias preservation and migration redirects | L7 | 🔄 Partial | `ui/src/App.tsx:70-118`<br>`crates/desktop/src/lib.rs:208-219`<br>**Plan** docs/linear-master-plan.md:731-755 | Current SPA uses team-slug paths. No complete legacy resolution. |
| Administrative policies, identity, credentials and operator console | L7 | 🔄 Partial | `ui/src/pages/SettingsHubPage.tsx:135-198`<br>`crates/server/src/route_catalog.rs:136-151,234-243`<br>**Plan** docs/linear-master-plan.md:756-776 | Missing federation, private-team management and full retention and integration administration. |
| Visual consistency and inclusive states | L7 | 🔄 Partial | `ui/src/main.tsx:7-12`<br>`ui/e2e/workspace.spec.ts:71`<br>`ui/e2e/accessibility.spec.ts:68`<br>**Plan** docs/linear-master-plan.md:777-791 | Sampled journeys pass. Full visual equivalence and state review outstanding. |
| Production web certification under the former hosting model | L7 | ❓ Unknown | `docs/decisions/0028-rust-desktop-rewrite.md:4-11`<br>`docs/README.md:3`<br>§4 V1<br>`docs/process/launch-readiness-2026-12-17.md:1-8`<br>**Plan** docs/linear-master-plan.md:792-806 | Retired target. Historical external production outcome cannot be verified from this checkout. |

#### L8

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Asks portals, request discussions and approvals | L8 | 🔄 Partial | `crates/services/src/webhooks_inbound.rs:269,298`<br>`crates/server/src/route_catalog.rs:242`<br>`ui/src/App.tsx:70-118`<br>**Plan** docs/linear-master-plan.md:812-827 | Link intake lacks full form builder, discussion, approvals and requester portal. |
| Provider-authorized code reviews | L8 | 🔄 Partial | `crates/services/src/webhooks_inbound.rs:32,148`<br>`ui/src/App.tsx:76-118`<br>`crates/server/src/route_catalog.rs:239-241`<br>**Plan** docs/linear-master-plan.md:828-847 | Issue linking exists. Missing review inbox, diffs, threads, criteria, CI state and merge eligibility. |
| Integration manifests, extension catalog, health and revocation | L8 | 🔄 Partial | `crates/services/src/identity_extra.rs:108,151`<br>`crates/server/src/route_catalog.rs:282-283`<br>`crates/services/src/events.rs:48`<br>**Plan** docs/linear-master-plan.md:848-863 | OAuth and events exist. No complete local catalog or extension lifecycle. |

#### L9

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| AI gateway, retrieval, drafting, suggestions, summaries and spending controls | L9 | 🔄 Partial | `crates/services/src/embeddings.rs:145-165`<br>`crates/services/src/views_search.rs:841`<br>`crates/server/src/mcp.rs:185`<br>**Plan** docs/linear-master-plan.md:869-889 | Embedding worker exists. No full inference, permissions, drafting or usage administration experience. |
| Isolated coding jobs, validation and human-reviewed PR delivery | L9 | 🔄 Partial | `crates/services/src/agents.rs:248,334,441`<br>`crates/services/src/jobs.rs:524-673`<br>**Plan** docs/linear-master-plan.md:890-930 | Claim lifecycle present. No repository sandbox, bounded executor or PR handoff pipeline. |
| Review agent, criteria, findings and human resolution | L9 | ⏳ Pending | `crates/server/src/mcp.rs:185-534`<br>`crates/server/src/route_catalog.rs:221-228`<br>`crates/services/src/jobs.rs:524-673`<br>**Plan** docs/linear-master-plan.md:931-940 | No review-analysis worker or findings workflow. |
| Installable agent skills, delegation, approvals and results | L9 | 🔄 Partial | `crates/services/src/agents.rs:863`<br>`crates/server/src/route_catalog.rs:221-228`<br>`crates/server/src/mcp.rs:1094`<br>**Plan** docs/linear-master-plan.md:941-947 | MCP, context and claims exist. No complete installation and skill lifecycle. |

#### L10

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Desktop and browser platform qualification | L10 | 🔄 Partial | `crates/desktop/src/lib.rs:631,723-761`<br>`crates/desktop/tauri.conf.json:28-40`<br>`docs/status/evidence/installer-smoke.md:3`<br>**Plan** docs/linear-master-plan.md:953-978 | Local app builds. Remote workspace selection and former PWA model superseded. Real-device qualification open. |
| Android and iOS, touch, share, push, camera and background sync | L10 | ⏳ Pending | `docs/status/audit-scope.json:16-20`<br>`Cargo.toml:1-10`<br>`ui/package.json:15-24`<br>**Plan** docs/linear-master-plan.md:979-998 | No Capacitor applications. Explicitly excluded from current desktop scope. |

#### L11

| Feature | Phase | Status | Evidence | What's Missing |
|---|---|---|---|---|
| Enterprise performance, isolation, resilience and final certification | L11 | 🔄 Partial | `.github/workflows/desktop.yml:45-53`<br>`docs/status/evidence/hardening.md:17-19`<br>`docs/status/evidence/installer-smoke.md:3-5`<br>**Plan** docs/linear-master-plan.md:1000-1029 | Missing sustained scale, disaster rehearsal, monitoring, internationalization and independent acceptance dossier. |
| Optional entitlements and organizational usage administration | L11 | ⏳ Pending | `crates/server/src/route_catalog.rs:123-306`<br>`ui/src/App.tsx:70-118`<br>**Plan** docs/linear-master-plan.md:1000-1029 | No corresponding operations or settings found. Commercial billing was separately scoped. |


<a id="counts"></a>

## Section 6. Completion Summary

**Desktop release progress is 96 / 185 = 51.9%.** Only Done earns credit. All 89 unresolved desktop checks remain in the denominator. The metric measures capability count, without weighting effort, time or severity. Three distinct measures matter here.

- **Product implementation** has 96 Done, 66 Partial, 9 Pending, 12 Broken and 2 Unknown across desktop phases 0–7.
- **Plan administration** shows 26 of 55 tasks marked Completed in `docs/status/implementation-plan.json`. Section 5 cites all 55 task IDs.
- **Formal reference closure** is 0/952 in `docs/status/parity-ledger.json:19-39`. The release gate is red. Neither a passing unit test nor an identical route name automatically changes the official ledger.

| Phase | Total | Done | Partial | Pending | Broken | Unknown | Done / total |
|---|---:|---:|---:|---:|---:|---:|---:|
| 0 | 2 | 1 | 1 | 0 | 0 | 0 | 50.0% |
| 1 | 10 | 5 | 2 | 2 | 1 | 0 | 50.0% |
| 2 | 9 | 0 | 6 | 2 | 0 | 1 | 0.0% |
| 3 | 36 | 28 | 8 | 0 | 0 | 0 | 77.8% |
| 4 | 86 | 49 | 30 | 3 | 4 | 0 | 57.0% |
| 5 | 16 | 9 | 5 | 0 | 1 | 1 | 56.3% |
| 6 | 13 | 2 | 7 | 0 | 4 | 0 | 15.4% |
| 7 | 13 | 2 | 7 | 2 | 2 | 0 | 15.4% |
| **Desktop total** | 185 | 96 | 66 | 9 | 12 | 2 | 51.9% |

| Phase | Total | Done | Partial | Pending | Broken | Unknown | Done / total |
|---|---:|---:|---:|---:|---:|---:|---:|
| L0 | 2 | 0 | 2 | 0 | 0 | 0 | 0.0% |
| L1 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L2 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L3 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L4 | 4 | 0 | 4 | 0 | 0 | 0 | 0.0% |
| L5 | 6 | 0 | 6 | 0 | 0 | 0 | 0.0% |
| L6 | 5 | 0 | 5 | 0 | 0 | 0 | 0.0% |
| L7 | 4 | 0 | 3 | 0 | 0 | 1 | 0.0% |
| L8 | 3 | 0 | 3 | 0 | 0 | 0 | 0.0% |
| L9 | 4 | 0 | 3 | 1 | 0 | 0 | 0.0% |
| L10 | 2 | 0 | 1 | 1 | 0 | 0 | 0.0% |
| L11 | 2 | 0 | 1 | 1 | 0 | 0 | 0.0% |
| Earlier scope | 44 | 0 | 38 | 5 | 0 | 1 | 0.0% |
| All tracked rows | 229 | 96 | 104 | 14 | 12 | 3 | 41.9% |

The JSON therefore tracks 229 assessments across both scopes. The combined rate describes the rows only. L0–L11 repeat and expand earlier capabilities, so the combined rate is unsuitable as a release estimate.

### Five blockers to the next release decision

1. **Verification is red.** Fix the governance test build, lint and formatting, resolve SCIM and erasure expectations and isolate DNS-dependent tests. Support the array in the coverage consumer independently of the product. See V3, V4 and V10.
2. **All 952 parity decisions are open.** Establish reference fixtures and attach focused evidence or approved replacements to the empty catalog (`docs/status/parity-mapping.json:3-6,33`, `docs/status/evidence/catalog.json:4-6`).
3. **Migration and identity paths are incomplete.** The live Linear executor fails intentionally. SAML lacks assertion handling, passkeys and upstream sign-in are absent, and customer and SCIM handlers are unregistered (`crates/services/src/import_export.rs:858-869`, `crates/server/src/route_catalog.rs:208-243`).
4. **Upgrade and recovery can fail.** The backup request is refused, startup migrates before the safety copy, and CLI restore refuses the existing target (`ui/src/pages/SettingsHubPage.tsx:569`, `crates/server/src/rest.rs:1940`, `crates/desktop/src/lib.rs:659-674`, `crates/services/src/operations.rs:211-224`).
5. **No qualified release candidate.** No complete large-data, killed-process, accessibility, signed package or real-platform rollback evidence. Updater configuration and clean candidate proof remain open (`docs/status/evidence/hardening.md:19`, `accessibility.md:7`, `installer-smoke.md:3-5`, `docs/status/RELEASE_READINESS.md:3-7`).

<a id="path"></a>

## Section 7. Critical Path to Final Phase

This is an engineering ordering based on `docs/desktop-plan.md:41-123`, task dependencies in `docs/status/implementation-plan.json` and `docs/runbooks/desktop-cutover.md:3-30`. Bold steps currently block acceptance.

1. **Recover a reproducible baseline.** Freeze an identified tree. Restore a compatible plan-check input path or teach the consumer the array shape and explicitly map the old IDs. Make the Rust suites compile and run without external DNS. Preserve ownership safeguards when reconciling tests.
2. **Qualify the reference.** Confirm the fallback commit, construct comparable fixtures and capture the four black-box surfaces. Define each row's authorization, expected output, errors, side effects and accepted replacement. Establish risk-trial budgets before interpreting performance results.
3. **Close shared data and access invariants.** Resolve provider and guest boundaries, privacy, ownership and request scopes. Route merge completion through the issue transition rules. Restore recurring work and complete import credentials, mapping, checkpoints, graph transfer and replay. Prove no duplicate effects.
4. **Complete product areas and clients.** Start with teams → issues → workflow. Then qualify views, planning, knowledge, customers and reporting. Bind missing handlers and implement their UI. Use these contracts for MCP, GraphQL, SDK, integrations and governance. Record behavior and replacement evidence with the candidate commit.
5. **Verify native safety before rollout.** Take a verified host-authorized backup before database initialization, support stopped-process restore with the original preserved, validate links and updater configuration, and show upgrade, rejection and rollback on disposable databases. Keep whole-database privileges outside the team HTTP API.
6. **Qualify candidate artifacts.** Run clean-checkout matrices for authorization, redaction, crash, realistic HTTP load and accessibility. Create and verify signed candidate artifacts privately. Record signed hashes, platform tests and decision owners. The release workflow currently puts readiness before building (`.github/workflows/release-desktop.yml:38-42,101-126`), while readiness requires installer evidence. A separate candidate-producing job or prior immutable build is needed to break that dependency without bypassing the publication gate.
7. **Approve and monitor.** Require complete ledger dispositions, version alignment, PASS records and the authorized release decision. Promote the exact verified draft, observe the agreed window, and withdraw the manifest before any coordinated binary or data rollback if thresholds are breached.

## Section 8. Assumptions, contradictions and unknowns

- **Source priority.** ADR 0028 and the desktop plan define the target. `docs/README.md:3` labels most other docs as historical. The formal backlog and local `.kilo/plans/1798207940609-complete-phases-4-7.md:3-24` supply finer expectations. No decision in this report promotes or changes a plan or ledger entry.
- **Chronology.** `docs/desktop-plan.md:3-17` claims broad completion while labeling feature areas partial and skipping the Phase 2 checklist. Its own exit conditions, current code, local tests and release gate take precedence. The plan's 285 handlers (`docs/desktop-plan.md:22-30`), the 307 legacy HTTP operations and 249 current method/path entries count different snapshots or units.
- **Labels versus code.** BE-005 remains Planned despite the tested template implementation. G05–G08 in `docs/status/audit-scope.json:27-30` describe older gaps. Current job tests, browser infrastructure, SDK manifest and editor SecretStorage supersede parts of that diagnosis. G15 and G17 still identify identity and parity gaps. See V4–V9.
- **Archived platforms.** The hosted Next.js/Neon, Docker, object-storage driver, service worker and offline outbox promises were displaced by ADR 0028. Mobile is an accepted scope exclusion (`docs/status/audit-scope.json:16-20`). A Pending L10 entry is historical scope, not a desktop launch requirement. The old PostgreSQL data directory is still tracked despite removal of active runtime code.
- **Counting.** A feature is a user outcome, named API, worker responsibility or independently testable gate. Repeated references and acceptance clauses are grouped. A failing contract is attributed to the affected row. A failing suite alone does not prove every covered production operation fails. The synthetic fixture cannot certify a real prior release. No remote tags, installed client configurations, production keys, pipeline history or external approval state were inferred.
- **Output compatibility.** Both report paths existed and were refreshed as requested. The previous weighted object, summary and phase IDs are replaced with the six-field array. This creates V10 even though the independent release checker already failed at baseline. No checker, configuration, dependency, plan, source or ledger changes were made.
- **Evidence boundaries.** Text documents were read in chunks including untracked plans and the previous report pair. JSON and CSV were parsed as records. Images and the demo GIF are inventoried as historical assets, not accepted as fresh runtime proof. Code citations are repository relative. No upstream behavior was inferred from similarly named files.

### Cross-cutting gaps (inferred)

| Area | Additional engineering implication | Basis |
|---|---|---|
| Auth and security | Add a route-to-policy regression for every sensitive handler, including direct URL denials and post-denial state. Distinguish host and team authority. | `crates/server/tests/authorization_matrix.rs:71`, `crates/server/src/rest.rs:1934-1941` |
| Error handling | Make failure counts explicit. GitHub counts completion after ignoring the query result. Maintenance treats several SQL failures as zero rows. | `crates/services/src/webhooks_inbound.rs:125-140`, `crates/services/src/operations.rs:19-53` |
| Testing | Add assertions for unreachable handlers, recurring job producers and native-to-SPA navigation. An OpenAPI comparison against the same catalog cannot reveal unregistered code. | `crates/server/tests/openapi_contract.rs:30`, `crates/server/src/rest_phase4_b.rs:202-406`, `ui/src/App.tsx:118` |
| CI/CD | Separate evidence production from promotion. Confirm artifact upload paths with Cargo metadata and isolate machine-consumed status schemas from human report redesign. | `.github/workflows/release-desktop.yml:38-42,121-126`, `scripts/check-status-plan-coverage.mts:32-33`, V3 |
| Data protection | Review tracked legacy data provenance, key persistence after restart and host configuration file handling. No claim of data exposure. | `git ls-files .data`, `crates/services/src/secrets.rs:50-71`, `crates/desktop/src/lib.rs:145-204` |
| Observability | Surface missed catch-up and ticker failures, including age of oldest due job, without recording secrets. The loop ignores the outer result. | `crates/services/src/lib.rs:67-68`, `crates/server/src/lib.rs:62-75` |
| Docs | Mark retired runbooks individually, correct the restore and issue-link examples, and replace references to removed importer tests. | `docs/desktop-user-guide.md:25,44`, `crates/services/tests/fixtures/linear/README.md:15-19`, V1 |


### Structural reference comparison

The audit scanned every ID in `docs/parity.md` against the inventories below. There are **270 structural matches**, **574 without a direct match** and **108 retired server actions requiring replacement decisions**. HTTP comparisons retain the method, normalize parameter names and distinguish catch-all paths. Pages count declared non-wildcard path patterns, including the team parent. GraphQL compares operation type plus root field in the shared schema. MCP compares names in the relevant profile. The same field may occur on both endpoints. A name match gives no guarantee about authorization, schema, state or effects. Unmatched paths can have functional replacements. Official status for every row remains missing.

| Surface | Legacy rows | Current entries | Direct matches | Current source |
|---|---:|---:|---:|---|
| SPA page patterns | 99 | 24 | 19 | `ui/src/App.tsx:70-118` |
| HTTP method and path | 307 | 249 | 129 | `crates/server/src/route_catalog.rs:123-306` |
| Next server actions | 108 | 0 | 0 | `crates/server/src/lib.rs:29-45` |
| MCP full | 81 | 49 | 29 | `crates/server/tests/snapshots/mcp_contract.json:1` |
| MCP Linear profile | 45 | 9 | 7 | `crates/server/tests/snapshots/mcp_contract.json:1` |
| Job identifiers | 17 | 17 | 17 | `crates/services/src/jobs.rs:11-29` |
| Domain events | 83 | 27 | 22 | `crates/services/src/events.rs:16-44` |
| Webhook events | 45 | 18 | 11 | `crates/services/src/events.rs:48-67` |
| Team GraphQL roots | 51 | 26 | 22 | `crates/server/tests/snapshots/current_graphql_schema.graphql:55-84` |
| Linear GraphQL roots | 116 | 26 | 14 | `crates/server/tests/snapshots/current_graphql_schema.graphql:55-84` |

<details>
<summary>SPA page patterns — 99 reference entries</summary>

Current line numbers refer to `ui/src/App.tsx`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [27](../parity.md#L27) | `PAGE:/forgot` | No direct match | BE-012, BE-013, FND-009, QA-005 |
| [28](../parity.md#L28) | `PAGE:/invite/[token]` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [29](../parity.md#L29) | `PAGE:/invite/workspace/[token]` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [30](../parity.md#L30) | `PAGE:/login` | 70 | BE-012, BE-013, FND-009, QA-005 |
| [31](../parity.md#L31) | `PAGE:/register` | 71 | BE-012, BE-013, FND-009, QA-005 |
| [32](../parity.md#L32) | `PAGE:/reset/[token]` | No direct match | BE-012, BE-013, FND-009, QA-005 |
| [33](../parity.md#L33) | `PAGE:/verify/[token]` | No direct match | BE-012, BE-013, FND-009, QA-005 |
| [34](../parity.md#L34) | `PAGE:/about` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [35](../parity.md#L35) | `PAGE:/docs` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [36](../parity.md#L36) | `PAGE:/` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [37](../parity.md#L37) | `PAGE:/privacy` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [38](../parity.md#L38) | `PAGE:/terms` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [39](../parity.md#L39) | `PAGE:/[workspaceSlug]/cycle/[cycle]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [40](../parity.md#L40) | `PAGE:/[workspaceSlug]/document/[doc]/[[...tab]]` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [41](../parity.md#L41) | `PAGE:/[workspaceSlug]/inbox` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [42](../parity.md#L42) | `PAGE:/[workspaceSlug]/initiative/[...rest]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [43](../parity.md#L43) | `PAGE:/[workspaceSlug]/initiatives` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [44](../parity.md#L44) | `PAGE:/[workspaceSlug]/issue/[identifier]/[[...slug]]` | No direct match | FND-009, QA-005, SUR-004 |
| [45](../parity.md#L45) | `PAGE:/[workspaceSlug]/my-issues/[[...tab]]` | No direct match | BE-003, CLI-003, FND-009, QA-005 |
| [46](../parity.md#L46) | `PAGE:/[workspaceSlug]/project/[project]/[[...tab]]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [47](../parity.md#L47) | `PAGE:/[workspaceSlug]/projects/[[...rest]]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [48](../parity.md#L48) | `PAGE:/[workspaceSlug]/settings/[[...rest]]` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [49](../parity.md#L49) | `PAGE:/[workspaceSlug]/team/[teamKey]/[[...view]]` | No direct match | BE-003, CLI-003, FND-009, QA-005 |
| [50](../parity.md#L50) | `PAGE:/[workspaceSlug]/view/[view]/[[...tab]]` | No direct match | BE-003, CLI-003, FND-009, QA-005 |
| [51](../parity.md#L51) | `PAGE:/`offline` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [52](../parity.md#L52) | `PAGE:/account/api` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [53](../parity.md#L53) | `PAGE:/account` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [54](../parity.md#L54) | `PAGE:/ask/[token]` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [55](../parity.md#L55) | `PAGE:/customer-progress` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [56](../parity.md#L56) | `PAGE:/oauth/authorize` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [57](../parity.md#L57) | `PAGE:/onboarding` | 72 | FND-009, QA-005, SUR-004 |
| [58](../parity.md#L58) | `PAGE:/share/[token]` | 74 | BE-006, CLI-005, FND-009, QA-005 |
| [59](../parity.md#L59) | `PAGE:/t/[teamSlug]/agent/brief` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [60](../parity.md#L60) | `PAGE:/t/[teamSlug]/agent/context/[snapshotId]` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [61](../parity.md#L61) | `PAGE:/t/[teamSlug]/automations` | No direct match | BE-002, CLI-003, FND-009, QA-005 |
| [62](../parity.md#L62) | `PAGE:/t/[teamSlug]/board` | 78 | FND-009, QA-005, SUR-004 |
| [63](../parity.md#L63) | `PAGE:/t/[teamSlug]/calendar` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [64](../parity.md#L64) | `PAGE:/t/[teamSlug]/customers/[customerId]` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [65](../parity.md#L65) | `PAGE:/t/[teamSlug]/customers/demand` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [66](../parity.md#L66) | `PAGE:/t/[teamSlug]/customers` | 109 | BE-008, CLI-006, FND-009, QA-005 |
| [67](../parity.md#L67) | `PAGE:/t/[teamSlug]/cycles/[cycleId]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [68](../parity.md#L68) | `PAGE:/t/[teamSlug]/cycles` | 82 | BE-004, CLI-004, FND-009, QA-005 |
| [69](../parity.md#L69) | `PAGE:/t/[teamSlug]/dashboards` | No direct match | BE-009, CLI-006, FND-009, QA-005 |
| [70](../parity.md#L70) | `PAGE:/t/[teamSlug]/docs/[docId]/history` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [71](../parity.md#L71) | `PAGE:/t/[teamSlug]/docs/[docId]` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [72](../parity.md#L72) | `PAGE:/t/[teamSlug]/docs` | 108 | BE-006, CLI-005, FND-009, QA-005 |
| [73](../parity.md#L73) | `PAGE:/t/[teamSlug]/drafts` | No direct match | FND-009, QA-005, SUR-004 |
| [74](../parity.md#L74) | `PAGE:/t/[teamSlug]/inbox` | 80 | BE-008, CLI-006, FND-009, QA-005 |
| [75](../parity.md#L75) | `PAGE:/t/[teamSlug]/initiatives/[initiativeId]/updates` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [76](../parity.md#L76) | `PAGE:/t/[teamSlug]/initiatives` | 94 | BE-004, CLI-004, FND-009, QA-005 |
| [77](../parity.md#L77) | `PAGE:/t/[teamSlug]/insights/builder` | No direct match | BE-009, CLI-006, FND-009, QA-005 |
| [78](../parity.md#L78) | `PAGE:/t/[teamSlug]/insights` | 110 | BE-009, CLI-006, FND-009, QA-005 |
| [79](../parity.md#L79) | `PAGE:/t/[teamSlug]/intake` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [80](../parity.md#L80) | `PAGE:/t/[teamSlug]/issues/[issueNumber]` | No direct match | FND-009, QA-005, SUR-004 |
| [81](../parity.md#L81) | `PAGE:/t/[teamSlug]/issues` | 77 | FND-009, QA-005, SUR-004 |
| [82](../parity.md#L82) | `PAGE:/t/[teamSlug]/issues/tmp/[tmpId]` | No direct match | FND-009, QA-005, SUR-004 |
| [83](../parity.md#L83) | `PAGE:/t/[teamSlug]/my-issues/[[...tab]]` | No direct match | BE-003, CLI-003, FND-009, QA-005 |
| [84](../parity.md#L84) | `PAGE:/t/[teamSlug]` | 76 | BE-001, CLI-003, FND-009, QA-005 |
| [85](../parity.md#L85) | `PAGE:/t/[teamSlug]/projects/[projectId]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [86](../parity.md#L86) | `PAGE:/t/[teamSlug]/projects/[projectId]/phases/[phaseId]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [87](../parity.md#L87) | `PAGE:/t/[teamSlug]/projects/[projectId]/phases` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [88](../parity.md#L88) | `PAGE:/t/[teamSlug]/projects/[projectId]/roadmap` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [89](../parity.md#L89) | `PAGE:/t/[teamSlug]/projects` | 83 | BE-004, CLI-004, FND-009, QA-005 |
| [90](../parity.md#L90) | `PAGE:/t/[teamSlug]/releases/[releaseId]` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [91](../parity.md#L91) | `PAGE:/t/[teamSlug]/releases` | 105 | BE-004, CLI-004, FND-009, QA-005 |
| [92](../parity.md#L92) | `PAGE:/t/[teamSlug]/roadmap` | 84 | BE-004, CLI-004, FND-009, QA-005 |
| [93](../parity.md#L93) | `PAGE:/t/[teamSlug]/settings/account` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [94](../parity.md#L94) | `PAGE:/t/[teamSlug]/settings/agents` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [95](../parity.md#L95) | `PAGE:/t/[teamSlug]/settings/api-keys` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [96](../parity.md#L96) | `PAGE:/t/[teamSlug]/settings/api` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [97](../parity.md#L97) | `PAGE:/t/[teamSlug]/settings/appearance` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [98](../parity.md#L98) | `PAGE:/t/[teamSlug]/settings/ask` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [99](../parity.md#L99) | `PAGE:/t/[teamSlug]/settings/audit` | No direct match | BE-009, CLI-006, FND-009, QA-005 |
| [100](../parity.md#L100) | `PAGE:/t/[teamSlug]/settings/automations` | No direct match | BE-002, CLI-003, FND-009, QA-005 |
| [101](../parity.md#L101) | `PAGE:/t/[teamSlug]/settings/export` | No direct match | BE-011, CLI-006, FND-009, QA-005 |
| [102](../parity.md#L102) | `PAGE:/t/[teamSlug]/settings/import/csv` | No direct match | BE-011, CLI-006, FND-009, QA-005 |
| [103](../parity.md#L103) | `PAGE:/t/[teamSlug]/settings/import` | No direct match | BE-011, CLI-006, FND-009, QA-005 |
| [104](../parity.md#L104) | `PAGE:/t/[teamSlug]/settings/labels` | No direct match | FND-009, QA-005, SUR-004 |
| [105](../parity.md#L105) | `PAGE:/t/[teamSlug]/settings/members` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [106](../parity.md#L106) | `PAGE:/t/[teamSlug]/settings/notifications` | No direct match | BE-008, CLI-006, FND-009, QA-005 |
| [107](../parity.md#L107) | `PAGE:/t/[teamSlug]/settings/oauth` | No direct match | BE-010, CLI-006, FND-009, QA-005 |
| [108](../parity.md#L108) | `PAGE:/t/[teamSlug]/settings` | 114 | BE-001, CLI-003, FND-009, QA-005 |
| [109](../parity.md#L109) | `PAGE:/t/[teamSlug]/settings/project-statuses` | No direct match | BE-002, CLI-003, FND-009, QA-005 |
| [110](../parity.md#L110) | `PAGE:/t/[teamSlug]/settings/system` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [111](../parity.md#L111) | `PAGE:/t/[teamSlug]/settings/templates` | No direct match | BE-001, CLI-003, FND-009, QA-005 |
| [112](../parity.md#L112) | `PAGE:/t/[teamSlug]/settings/views` | No direct match | BE-003, CLI-003, FND-009, QA-005 |
| [113](../parity.md#L113) | `PAGE:/t/[teamSlug]/settings/webhooks` | No direct match | BE-012, BE-013, FND-009, QA-005 |
| [114](../parity.md#L114) | `PAGE:/t/[teamSlug]/settings/workflow` | No direct match | BE-002, CLI-003, FND-009, QA-005 |
| [115](../parity.md#L115) | `PAGE:/t/[teamSlug]/timeline` | No direct match | BE-004, CLI-004, FND-009, QA-005 |
| [116](../parity.md#L116) | `PAGE:/t/[teamSlug]/triage` | 79 | BE-002, CLI-003, FND-009, QA-005 |
| [117](../parity.md#L117) | `PAGE:/t/[teamSlug]/views` | 107 | BE-003, CLI-003, FND-009, QA-005 |
| [118](../parity.md#L118) | `PAGE:/t/go` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [119](../parity.md#L119) | `PAGE:/t` | No direct match | BE-014, FND-009, QA-004, QA-005 |
| [120](../parity.md#L120) | `PAGE:/w/[workspaceSlug]/knowledge` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [121](../parity.md#L121) | `PAGE:/w/[workspaceSlug]/knowledge/pages/[pageId]` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [122](../parity.md#L122) | `PAGE:/w/[workspaceSlug]/knowledge/pages/[pageId]/print` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [123](../parity.md#L123) | `PAGE:/w/[workspaceSlug]/knowledge/search` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [124](../parity.md#L124) | `PAGE:/w/[workspaceSlug]/knowledge/spaces/[spaceId]` | No direct match | BE-006, CLI-005, FND-009, QA-005 |
| [125](../parity.md#L125) | `PAGE:/w/[workspaceSlug]` | No direct match | BE-001, CLI-003, FND-009, QA-005 |

</details>

<details>
<summary>HTTP method and path — 307 reference entries</summary>

Current line numbers refer to `crates/server/src/route_catalog.rs`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [131](../parity.md#L131) | `API:GET:/.well-known/mcp/server-card.json` | 125 | BE-010, CLI-006, FND-004, QA-005 |
| [132](../parity.md#L132) | `API:GET:/.well-known/oauth-authorization-server` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [133](../parity.md#L133) | `API:GET:/.well-known/oauth-protected-resource/api/mcp/readonly` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [134](../parity.md#L134) | `API:GET:/.well-known/oauth-protected-resource/api/mcp` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [135](../parity.md#L135) | `API:GET:/.well-known/oauth-protected-resource/api/mcp/teams/[teamId]` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [136](../parity.md#L136) | `API:GET:/.well-known/oauth-protected-resource` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [137](../parity.md#L137) | `API:GET:/.well-known/verk-agent.json` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [138](../parity.md#L138) | `API:DELETE:/api/account/connected-apps/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [139](../parity.md#L139) | `API:GET:/api/account/connected-apps` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [140](../parity.md#L140) | `API:GET:/api/account/export` | 135 | BE-011, CLI-006, FND-004, QA-005 |
| [141](../parity.md#L141) | `API:DELETE:/api/account/sessions/[sessionId]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [142](../parity.md#L142) | `API:POST:/api/account/sessions/revoke-all` | 134 | BE-012, BE-013, FND-004, QA-005 |
| [143](../parity.md#L143) | `API:GET:/api/account/sessions` | 133 | BE-012, BE-013, FND-004, QA-005 |
| [144](../parity.md#L144) | `API:POST:/api/agent` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [145](../parity.md#L145) | `API:GET:/api/auth/[...nextauth]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [146](../parity.md#L146) | `API:POST:/api/auth/[...nextauth]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [147](../parity.md#L147) | `API:POST:/api/auth/password` | 132 | BE-012, BE-013, FND-004, QA-005 |
| [148](../parity.md#L148) | `API:POST:/api/auth/saml/acs` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [149](../parity.md#L149) | `API:GET:/api/auth/saml/complete` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [150](../parity.md#L150) | `API:GET:/api/auth/saml/login` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [151](../parity.md#L151) | `API:GET:/api/auth/saml/metadata` | 243 | BE-012, BE-013, FND-004, QA-005 |
| [152](../parity.md#L152) | `API:GET:/api/cron/cycles` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [153](../parity.md#L153) | `API:GET:/api/cron/jobs` | 249 | BE-014, FND-004, QA-004, QA-005 |
| [154](../parity.md#L154) | `API:POST:/api/customer-progress` | 278 | BE-008, CLI-006, FND-004, QA-005 |
| [155](../parity.md#L155) | `API:GET:/api/files/[...key]` | 251 | BE-014, FND-004, QA-004, QA-005 |
| [156](../parity.md#L156) | `API:POST:/api/github/webhook` | 239 | BE-012, BE-013, FND-004, QA-005 |
| [157](../parity.md#L157) | `API:POST:/api/gitlab/webhook` | 240 | BE-012, BE-013, FND-004, QA-005 |
| [158](../parity.md#L158) | `API:POST:/api/graphql` | 252 | BE-010, CLI-006, FND-004, QA-005 |
| [159](../parity.md#L159) | `API:GET:/api/health` | 123 | BE-014, FND-004, QA-004, QA-005 |
| [160](../parity.md#L160) | `API:GET:/api/mcp/readonly` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [161](../parity.md#L161) | `API:POST:/api/mcp/readonly` | 305 | BE-010, CLI-006, FND-004, QA-005 |
| [162](../parity.md#L162) | `API:DELETE:/api/mcp/readonly` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [163](../parity.md#L163) | `API:GET:/api/mcp` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [164](../parity.md#L164) | `API:POST:/api/mcp` | 304 | BE-010, CLI-006, FND-004, QA-005 |
| [165](../parity.md#L165) | `API:DELETE:/api/mcp` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [166](../parity.md#L166) | `API:GET:/api/mcp/teams/[teamId]` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [167](../parity.md#L167) | `API:POST:/api/mcp/teams/[teamId]` | 306 | BE-010, CLI-006, FND-004, QA-005 |
| [168](../parity.md#L168) | `API:DELETE:/api/mcp/teams/[teamId]` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [169](../parity.md#L169) | `API:POST:/api/oauth/register` | 282 | BE-010, CLI-006, FND-004, QA-005 |
| [170](../parity.md#L170) | `API:POST:/api/oauth/revoke` | 290 | BE-010, CLI-006, FND-004, QA-005 |
| [171](../parity.md#L171) | `API:POST:/api/oauth/token` | 289 | BE-010, CLI-006, FND-004, QA-005 |
| [172](../parity.md#L172) | `API:GET:/api/openapi` | 124 | BE-010, CLI-006, FND-004, QA-005 |
| [173](../parity.md#L173) | `API:GET:/api/scim/Groups/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [174](../parity.md#L174) | `API:PUT:/api/scim/Groups/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [175](../parity.md#L175) | `API:PATCH:/api/scim/Groups/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [176](../parity.md#L176) | `API:DELETE:/api/scim/Groups/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [177](../parity.md#L177) | `API:GET:/api/scim/Groups` | 238 | BE-012, BE-013, FND-004, QA-005 |
| [178](../parity.md#L178) | `API:POST:/api/scim/Groups` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [179](../parity.md#L179) | `API:PUT:/api/scim/Groups` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [180](../parity.md#L180) | `API:PATCH:/api/scim/Groups` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [181](../parity.md#L181) | `API:GET:/api/scim/ResourceTypes` | 235 | BE-012, BE-013, FND-004, QA-005 |
| [182](../parity.md#L182) | `API:GET:/api/scim/ServiceProviderConfig` | 234 | BE-012, BE-013, FND-004, QA-005 |
| [183](../parity.md#L183) | `API:GET:/api/scim/Users/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [184](../parity.md#L184) | `API:PUT:/api/scim/Users/[id]` | 237 | BE-012, BE-013, FND-004, QA-005 |
| [185](../parity.md#L185) | `API:PATCH:/api/scim/Users/[id]` | 237 | BE-012, BE-013, FND-004, QA-005 |
| [186](../parity.md#L186) | `API:DELETE:/api/scim/Users/[id]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [187](../parity.md#L187) | `API:GET:/api/scim/Users` | 236 | BE-012, BE-013, FND-004, QA-005 |
| [188](../parity.md#L188) | `API:POST:/api/scim/Users` | 236 | BE-012, BE-013, FND-004, QA-005 |
| [189](../parity.md#L189) | `API:POST:/api/slack/command` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [190](../parity.md#L190) | `API:POST:/api/slack/events` | 241 | BE-012, BE-013, FND-004, QA-005 |
| [191](../parity.md#L191) | `API:POST:/api/slack/interactivity` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [192](../parity.md#L192) | `API:GET:/api/teams/[teamId]/agent/claims` | 221 | BE-010, CLI-006, FND-004, QA-005 |
| [193](../parity.md#L193) | `API:POST:/api/teams/[teamId]/agent/claims` | 221 | BE-010, CLI-006, FND-004, QA-005 |
| [194](../parity.md#L194) | `API:GET:/api/teams/[teamId]/agent/context/[snapshotId]` | 226 | BE-010, CLI-006, FND-004, QA-005 |
| [195](../parity.md#L195) | `API:POST:/api/teams/[teamId]/agent/context` | 225 | BE-010, CLI-006, FND-004, QA-005 |
| [196](../parity.md#L196) | `API:GET:/api/teams/[teamId]/agent/next` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [197](../parity.md#L197) | `API:GET:/api/teams/[teamId]/analytics` | 215 | BE-009, CLI-006, FND-004, QA-005 |
| [198](../parity.md#L198) | `API:GET:/api/teams/[teamId]/audit/export` | 301 | BE-009, CLI-006, FND-004, QA-005 |
| [199](../parity.md#L199) | `API:GET:/api/teams/[teamId]/audit` | 218 | BE-009, CLI-006, FND-004, QA-005 |
| [200](../parity.md#L200) | `API:PATCH:/api/teams/[teamId]/automations/[automationId]` | 189 | BE-002, CLI-003, FND-004, QA-005 |
| [201](../parity.md#L201) | `API:DELETE:/api/teams/[teamId]/automations/[automationId]` | 189 | BE-002, CLI-003, FND-004, QA-005 |
| [202](../parity.md#L202) | `API:GET:/api/teams/[teamId]/automations` | 188 | BE-002, CLI-003, FND-004, QA-005 |
| [203](../parity.md#L203) | `API:POST:/api/teams/[teamId]/automations` | 188 | BE-002, CLI-003, FND-004, QA-005 |
| [204](../parity.md#L204) | `API:PATCH:/api/teams/[teamId]/customers/[customerId]/contacts/[contactId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [205](../parity.md#L205) | `API:DELETE:/api/teams/[teamId]/customers/[customerId]/contacts/[contactId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [206](../parity.md#L206) | `API:POST:/api/teams/[teamId]/customers/[customerId]/contacts` | 167 | BE-008, CLI-006, FND-004, QA-005 |
| [207](../parity.md#L207) | `API:PATCH:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [208](../parity.md#L208) | `API:DELETE:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [209](../parity.md#L209) | `API:POST:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]/share` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [210](../parity.md#L210) | `API:PATCH:/api/teams/[teamId]/customers/[customerId]/requests/[requestId]/updates/[updateId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [211](../parity.md#L211) | `API:POST:/api/teams/[teamId]/customers/[customerId]/requests` | 210 | BE-008, CLI-006, FND-004, QA-005 |
| [212](../parity.md#L212) | `API:GET:/api/teams/[teamId]/customers/[customerId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [213](../parity.md#L213) | `API:PATCH:/api/teams/[teamId]/customers/[customerId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [214](../parity.md#L214) | `API:GET:/api/teams/[teamId]/customers` | 208 | BE-008, CLI-006, FND-004, QA-005 |
| [215](../parity.md#L215) | `API:POST:/api/teams/[teamId]/customers` | 208 | BE-008, CLI-006, FND-004, QA-005 |
| [216](../parity.md#L216) | `API:POST:/api/teams/[teamId]/cycles/[cycleId]/archive` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [217](../parity.md#L217) | `API:DELETE:/api/teams/[teamId]/cycles/[cycleId]/archive` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [218](../parity.md#L218) | `API:GET:/api/teams/[teamId]/cycles/[cycleId]/history` | 195 | BE-004, CLI-004, FND-004, QA-005 |
| [219](../parity.md#L219) | `API:POST:/api/teams/[teamId]/cycles/[cycleId]/pause` | 266 | BE-004, CLI-004, FND-004, QA-005 |
| [220](../parity.md#L220) | `API:POST:/api/teams/[teamId]/cycles/[cycleId]/resume` | 267 | BE-004, CLI-004, FND-004, QA-005 |
| [221](../parity.md#L221) | `API:GET:/api/teams/[teamId]/cycles/[cycleId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [222](../parity.md#L222) | `API:PATCH:/api/teams/[teamId]/cycles/[cycleId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [223](../parity.md#L223) | `API:DELETE:/api/teams/[teamId]/cycles/[cycleId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [224](../parity.md#L224) | `API:GET:/api/teams/[teamId]/cycles` | 194 | BE-004, CLI-004, FND-004, QA-005 |
| [225](../parity.md#L225) | `API:POST:/api/teams/[teamId]/cycles` | 194 | BE-004, CLI-004, FND-004, QA-005 |
| [226](../parity.md#L226) | `API:GET:/api/teams/[teamId]/diagnostics` | 244 | BE-001, CLI-003, FND-004, QA-005 |
| [227](../parity.md#L227) | `API:GET:/api/teams/[teamId]/documents/[documentId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [228](../parity.md#L228) | `API:PUT:/api/teams/[teamId]/documents/[documentId]` | 202 | BE-006, CLI-005, FND-004, QA-005 |
| [229](../parity.md#L229) | `API:DELETE:/api/teams/[teamId]/documents/[documentId]` | 202 | BE-006, CLI-005, FND-004, QA-005 |
| [230](../parity.md#L230) | `API:GET:/api/teams/[teamId]/documents` | 201 | BE-006, CLI-005, FND-004, QA-005 |
| [231](../parity.md#L231) | `API:POST:/api/teams/[teamId]/documents` | 201 | BE-006, CLI-005, FND-004, QA-005 |
| [232](../parity.md#L232) | `API:GET:/api/teams/[teamId]/drafts` | 183 | FND-004, QA-005, SUR-004 |
| [233](../parity.md#L233) | `API:POST:/api/teams/[teamId]/drafts` | 183 | FND-004, QA-005, SUR-004 |
| [234](../parity.md#L234) | `API:POST:/api/teams/[teamId]/email` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [235](../parity.md#L235) | `API:GET:/api/teams/[teamId]/events` | 248 | BE-001, CLI-003, FND-004, QA-005 |
| [236](../parity.md#L236) | `API:GET:/api/teams/[teamId]/export/analytics` | No direct match | BE-009, CLI-006, FND-004, QA-005 |
| [237](../parity.md#L237) | `API:GET:/api/teams/[teamId]/export/linear/[runId]` | No direct match | BE-011, CLI-006, FND-004, QA-005 |
| [238](../parity.md#L238) | `API:DELETE:/api/teams/[teamId]/export/linear/[runId]` | No direct match | BE-011, CLI-006, FND-004, QA-005 |
| [239](../parity.md#L239) | `API:GET:/api/teams/[teamId]/export/linear` | No direct match | BE-011, CLI-006, FND-004, QA-005 |
| [240](../parity.md#L240) | `API:POST:/api/teams/[teamId]/export/linear` | 302 | BE-011, CLI-006, FND-004, QA-005 |
| [241](../parity.md#L241) | `API:GET:/api/teams/[teamId]/export` | 217 | BE-011, CLI-006, FND-004, QA-005 |
| [242](../parity.md#L242) | `API:POST:/api/teams/[teamId]/graphql` | 253 | BE-010, CLI-006, FND-004, QA-005 |
| [243](../parity.md#L243) | `API:GET:/api/teams/[teamId]/hooks` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [244](../parity.md#L244) | `API:POST:/api/teams/[teamId]/hooks` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [245](../parity.md#L245) | `API:DELETE:/api/teams/[teamId]/hooks` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [246](../parity.md#L246) | `API:GET:/api/teams/[teamId]/initiatives/[initiativeId]/updates` | 298 | BE-004, CLI-004, FND-004, QA-005 |
| [247](../parity.md#L247) | `API:POST:/api/teams/[teamId]/initiatives/[initiativeId]/updates` | 298 | BE-004, CLI-004, FND-004, QA-005 |
| [248](../parity.md#L248) | `API:PATCH:/api/teams/[teamId]/initiatives/[initiativeId]/updates` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [249](../parity.md#L249) | `API:GET:/api/teams/[teamId]/initiatives` | 199 | BE-004, CLI-004, FND-004, QA-005 |
| [250](../parity.md#L250) | `API:POST:/api/teams/[teamId]/initiatives` | 199 | BE-004, CLI-004, FND-004, QA-005 |
| [251](../parity.md#L251) | `API:PATCH:/api/teams/[teamId]/initiatives` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [252](../parity.md#L252) | `API:DELETE:/api/teams/[teamId]/initiatives` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [253](../parity.md#L253) | `API:GET:/api/teams/[teamId]/insights` | No direct match | BE-009, CLI-006, FND-004, QA-005 |
| [254](../parity.md#L254) | `API:POST:/api/teams/[teamId]/intake` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [255](../parity.md#L255) | `API:GET:/api/teams/[teamId]/issues/[issueId]/activity` | 181 | FND-004, QA-005, SUR-004 |
| [256](../parity.md#L256) | `API:POST:/api/teams/[teamId]/issues/[issueId]/archive` | 176 | FND-004, QA-005, SUR-004 |
| [257](../parity.md#L257) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/archive` | 176 | FND-004, QA-005, SUR-004 |
| [258](../parity.md#L258) | `API:GET:/api/teams/[teamId]/issues/[issueId]/attachments` | 180 | FND-004, QA-005, SUR-004 |
| [259](../parity.md#L259) | `API:POST:/api/teams/[teamId]/issues/[issueId]/attachments` | No direct match | FND-004, QA-005, SUR-004 |
| [260](../parity.md#L260) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/attachments` | No direct match | FND-004, QA-005, SUR-004 |
| [261](../parity.md#L261) | `API:GET:/api/teams/[teamId]/issues/[issueId]/comments` | 177 | FND-004, QA-005, SUR-004 |
| [262](../parity.md#L262) | `API:POST:/api/teams/[teamId]/issues/[issueId]/comments` | 177 | FND-004, QA-005, SUR-004 |
| [263](../parity.md#L263) | `API:PATCH:/api/teams/[teamId]/issues/[issueId]/comments` | No direct match | FND-004, QA-005, SUR-004 |
| [264](../parity.md#L264) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/comments` | No direct match | FND-004, QA-005, SUR-004 |
| [265](../parity.md#L265) | `API:PUT:/api/teams/[teamId]/issues/[issueId]/labels` | No direct match | FND-004, QA-005, SUR-004 |
| [266](../parity.md#L266) | `API:PATCH:/api/teams/[teamId]/issues/[issueId]/labels` | No direct match | FND-004, QA-005, SUR-004 |
| [267](../parity.md#L267) | `API:GET:/api/teams/[teamId]/issues/[issueId]/links` | 258 | FND-004, QA-005, SUR-004 |
| [268](../parity.md#L268) | `API:POST:/api/teams/[teamId]/issues/[issueId]/links` | 258 | FND-004, QA-005, SUR-004 |
| [269](../parity.md#L269) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/links` | No direct match | FND-004, QA-005, SUR-004 |
| [270](../parity.md#L270) | `API:POST:/api/teams/[teamId]/issues/[issueId]/move` | 255 | FND-004, QA-005, SUR-004 |
| [271](../parity.md#L271) | `API:GET:/api/teams/[teamId]/issues/[issueId]/presence` | No direct match | FND-004, QA-005, SUR-004 |
| [272](../parity.md#L272) | `API:POST:/api/teams/[teamId]/issues/[issueId]/presence` | 257 | FND-004, QA-005, SUR-004 |
| [273](../parity.md#L273) | `API:POST:/api/teams/[teamId]/issues/[issueId]/reactions` | No direct match | FND-004, QA-005, SUR-004 |
| [274](../parity.md#L274) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/relations/[relationId]` | No direct match | FND-004, QA-005, SUR-004 |
| [275](../parity.md#L275) | `API:GET:/api/teams/[teamId]/issues/[issueId]/relations` | 179 | FND-004, QA-005, SUR-004 |
| [276](../parity.md#L276) | `API:POST:/api/teams/[teamId]/issues/[issueId]/relations` | 179 | FND-004, QA-005, SUR-004 |
| [277](../parity.md#L277) | `API:GET:/api/teams/[teamId]/issues/[issueId]` | 175 | FND-004, QA-005, SUR-004 |
| [278](../parity.md#L278) | `API:PATCH:/api/teams/[teamId]/issues/[issueId]` | 175 | FND-004, QA-005, SUR-004 |
| [279](../parity.md#L279) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]` | 175 | FND-004, QA-005, SUR-004 |
| [280](../parity.md#L280) | `API:GET:/api/teams/[teamId]/issues/[issueId]/schedule` | No direct match | FND-004, QA-005, SUR-004 |
| [281](../parity.md#L281) | `API:POST:/api/teams/[teamId]/issues/[issueId]/schedule` | 153 | FND-004, QA-005, SUR-004 |
| [282](../parity.md#L282) | `API:GET:/api/teams/[teamId]/issues/[issueId]/sub-issues` | 152 | FND-004, QA-005, SUR-004 |
| [283](../parity.md#L283) | `API:POST:/api/teams/[teamId]/issues/[issueId]/sub-issues` | No direct match | FND-004, QA-005, SUR-004 |
| [284](../parity.md#L284) | `API:PUT:/api/teams/[teamId]/issues/[issueId]/sub-issues` | No direct match | FND-004, QA-005, SUR-004 |
| [285](../parity.md#L285) | `API:GET:/api/teams/[teamId]/issues/[issueId]/subscription` | No direct match | FND-004, QA-005, SUR-004 |
| [286](../parity.md#L286) | `API:POST:/api/teams/[teamId]/issues/[issueId]/subscription` | No direct match | FND-004, QA-005, SUR-004 |
| [287](../parity.md#L287) | `API:DELETE:/api/teams/[teamId]/issues/[issueId]/subscription` | No direct match | FND-004, QA-005, SUR-004 |
| [288](../parity.md#L288) | `API:GET:/api/teams/[teamId]/issues/[issueId]/summary` | No direct match | FND-004, QA-005, SUR-004 |
| [289](../parity.md#L289) | `API:POST:/api/teams/[teamId]/issues/[issueId]/triage` | No direct match | BE-002, CLI-003, FND-004, QA-005 |
| [290](../parity.md#L290) | `API:POST:/api/teams/[teamId]/issues/bulk` | 254 | FND-004, QA-005, SUR-004 |
| [291](../parity.md#L291) | `API:POST:/api/teams/[teamId]/issues/deleted/[issueId]/restore` | No direct match | FND-004, QA-005, SUR-004 |
| [292](../parity.md#L292) | `API:GET:/api/teams/[teamId]/issues/deleted` | No direct match | FND-004, QA-005, SUR-004 |
| [293](../parity.md#L293) | `API:GET:/api/teams/[teamId]/issues` | 174 | FND-004, QA-005, SUR-004 |
| [294](../parity.md#L294) | `API:POST:/api/teams/[teamId]/issues` | 174 | FND-004, QA-005, SUR-004 |
| [295](../parity.md#L295) | `API:GET:/api/teams/[teamId]/issues/similar` | No direct match | FND-004, QA-005, SUR-004 |
| [296](../parity.md#L296) | `API:GET:/api/teams/[teamId]/issues/sync` | No direct match | FND-004, QA-005, SUR-004 |
| [297](../parity.md#L297) | `API:POST:/api/teams/[teamId]/issues/sync` | No direct match | FND-004, QA-005, SUR-004 |
| [298](../parity.md#L298) | `API:GET:/api/teams/[teamId]/labels` | 182 | FND-004, QA-005, SUR-004 |
| [299](../parity.md#L299) | `API:POST:/api/teams/[teamId]/labels` | 182 | FND-004, QA-005, SUR-004 |
| [300](../parity.md#L300) | `API:PATCH:/api/teams/[teamId]/labels` | No direct match | FND-004, QA-005, SUR-004 |
| [301](../parity.md#L301) | `API:DELETE:/api/teams/[teamId]/labels` | No direct match | FND-004, QA-005, SUR-004 |
| [302](../parity.md#L302) | `API:GET:/api/teams/[teamId]/members` | 170 | BE-001, CLI-003, FND-004, QA-005 |
| [303](../parity.md#L303) | `API:PATCH:/api/teams/[teamId]/notifications/[notificationId]` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [304](../parity.md#L304) | `API:GET:/api/teams/[teamId]/notifications/desktop` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [305](../parity.md#L305) | `API:GET:/api/teams/[teamId]/notifications` | No direct match | BE-008, CLI-006, FND-004, QA-005 |
| [306](../parity.md#L306) | `API:POST:/api/teams/[teamId]/project-states/[stateId]/restore` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [307](../parity.md#L307) | `API:PATCH:/api/teams/[teamId]/project-states/[stateId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [308](../parity.md#L308) | `API:DELETE:/api/teams/[teamId]/project-states/[stateId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [309](../parity.md#L309) | `API:GET:/api/teams/[teamId]/project-states` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [310](../parity.md#L310) | `API:POST:/api/teams/[teamId]/project-states` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [311](../parity.md#L311) | `API:PUT:/api/teams/[teamId]/project-states` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [312](../parity.md#L312) | `API:POST:/api/teams/[teamId]/projects/[projectId]/archive` | 197 | BE-004, CLI-004, FND-004, QA-005 |
| [313](../parity.md#L313) | `API:DELETE:/api/teams/[teamId]/projects/[projectId]/archive` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [314](../parity.md#L314) | `API:GET:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [315](../parity.md#L315) | `API:POST:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [316](../parity.md#L316) | `API:PATCH:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [317](../parity.md#L317) | `API:DELETE:/api/teams/[teamId]/projects/[projectId]/phases/[phaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [318](../parity.md#L318) | `API:GET:/api/teams/[teamId]/projects/[projectId]/phases/analytics` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [319](../parity.md#L319) | `API:POST:/api/teams/[teamId]/projects/[projectId]/phases/from-template` | 207 | BE-004, CLI-004, FND-004, QA-005 |
| [320](../parity.md#L320) | `API:GET:/api/teams/[teamId]/projects/[projectId]/phases` | 198 | BE-004, CLI-004, FND-004, QA-005 |
| [321](../parity.md#L321) | `API:POST:/api/teams/[teamId]/projects/[projectId]/phases` | 198 | BE-004, CLI-004, FND-004, QA-005 |
| [322](../parity.md#L322) | `API:GET:/api/teams/[teamId]/projects/[projectId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [323](../parity.md#L323) | `API:PATCH:/api/teams/[teamId]/projects/[projectId]` | 162 | BE-004, CLI-004, FND-004, QA-005 |
| [324](../parity.md#L324) | `API:GET:/api/teams/[teamId]/projects/[projectId]/updates` | 270 | BE-004, CLI-004, FND-004, QA-005 |
| [325](../parity.md#L325) | `API:POST:/api/teams/[teamId]/projects/[projectId]/updates` | 270 | BE-004, CLI-004, FND-004, QA-005 |
| [326](../parity.md#L326) | `API:PATCH:/api/teams/[teamId]/projects/[projectId]/updates` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [327](../parity.md#L327) | `API:GET:/api/teams/[teamId]/projects` | 196 | BE-004, CLI-004, FND-004, QA-005 |
| [328](../parity.md#L328) | `API:POST:/api/teams/[teamId]/projects` | 196 | BE-004, CLI-004, FND-004, QA-005 |
| [329](../parity.md#L329) | `API:GET:/api/teams/[teamId]/pulls` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [330](../parity.md#L330) | `API:GET:/api/teams/[teamId]/releases/[releaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [331](../parity.md#L331) | `API:PATCH:/api/teams/[teamId]/releases/[releaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [332](../parity.md#L332) | `API:DELETE:/api/teams/[teamId]/releases/[releaseId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [333](../parity.md#L333) | `API:POST:/api/teams/[teamId]/releases/pipelines/[pipelineId]/notes` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [334](../parity.md#L334) | `API:PATCH:/api/teams/[teamId]/releases/pipelines/[pipelineId]/notes` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [335](../parity.md#L335) | `API:PATCH:/api/teams/[teamId]/releases/pipelines/[pipelineId]` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [336](../parity.md#L336) | `API:GET:/api/teams/[teamId]/releases` | 200 | BE-004, CLI-004, FND-004, QA-005 |
| [337](../parity.md#L337) | `API:POST:/api/teams/[teamId]/releases` | 200 | BE-004, CLI-004, FND-004, QA-005 |
| [338](../parity.md#L338) | `API:PUT:/api/teams/[teamId]/releases` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [339](../parity.md#L339) | `API:GET:/api/teams/[teamId]/search/reindex` | 161 | BE-003, CLI-003, FND-004, QA-005 |
| [340](../parity.md#L340) | `API:POST:/api/teams/[teamId]/search/reindex` | 161 | BE-003, CLI-003, FND-004, QA-005 |
| [341](../parity.md#L341) | `API:GET:/api/teams/[teamId]/search` | 193 | BE-003, CLI-003, FND-004, QA-005 |
| [342](../parity.md#L342) | `API:POST:/api/teams/[teamId]/sentry` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [343](../parity.md#L343) | `API:PATCH:/api/teams/[teamId]/statuses/[statusId]` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [344](../parity.md#L344) | `API:DELETE:/api/teams/[teamId]/statuses/[statusId]` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [345](../parity.md#L345) | `API:GET:/api/teams/[teamId]/statuses` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [346](../parity.md#L346) | `API:POST:/api/teams/[teamId]/statuses` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [347](../parity.md#L347) | `API:PUT:/api/teams/[teamId]/statuses` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [348](../parity.md#L348) | `API:POST:/api/teams/[teamId]/uploads` | 250 | BE-001, CLI-003, FND-004, QA-005 |
| [349](../parity.md#L349) | `API:PATCH:/api/teams/[teamId]/views/[viewId]` | 191 | BE-003, CLI-003, FND-004, QA-005 |
| [350](../parity.md#L350) | `API:DELETE:/api/teams/[teamId]/views/[viewId]` | 191 | BE-003, CLI-003, FND-004, QA-005 |
| [351](../parity.md#L351) | `API:GET:/api/teams/[teamId]/views` | 190 | BE-003, CLI-003, FND-004, QA-005 |
| [352](../parity.md#L352) | `API:POST:/api/teams/[teamId]/views` | 190 | BE-003, CLI-003, FND-004, QA-005 |
| [353](../parity.md#L353) | `API:PATCH:/api/teams/[teamId]/webhooks/[webhookId]` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [354](../parity.md#L354) | `API:DELETE:/api/teams/[teamId]/webhooks/[webhookId]` | 233 | BE-012, BE-013, FND-004, QA-005 |
| [355](../parity.md#L355) | `API:GET:/api/teams/[teamId]/webhooks` | 232 | BE-012, BE-013, FND-004, QA-005 |
| [356](../parity.md#L356) | `API:POST:/api/teams/[teamId]/webhooks` | 232 | BE-012, BE-013, FND-004, QA-005 |
| [357](../parity.md#L357) | `API:GET:/api/workspaces/[workspaceId]/approval-policies` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [358](../parity.md#L358) | `API:POST:/api/workspaces/[workspaceId]/approval-policies` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [359](../parity.md#L359) | `API:PATCH:/api/workspaces/[workspaceId]/approval-policies` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [360](../parity.md#L360) | `API:DELETE:/api/workspaces/[workspaceId]/approval-policies` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [361](../parity.md#L361) | `API:POST:/api/workspaces/[workspaceId]/backups/verify` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [362](../parity.md#L362) | `API:GET:/api/workspaces/[workspaceId]/credentials` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [363](../parity.md#L363) | `API:POST:/api/workspaces/[workspaceId]/credentials` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [364](../parity.md#L364) | `API:DELETE:/api/workspaces/[workspaceId]/credentials` | No direct match | BE-012, BE-013, FND-004, QA-005 |
| [365](../parity.md#L365) | `API:DELETE:/api/workspaces/[workspaceId]/invites/[inviteId]` | 140 | BE-001, CLI-003, FND-004, QA-005 |
| [366](../parity.md#L366) | `API:GET:/api/workspaces/[workspaceId]/invites` | 139 | BE-001, CLI-003, FND-004, QA-005 |
| [367](../parity.md#L367) | `API:POST:/api/workspaces/[workspaceId]/invites` | 139 | BE-001, CLI-003, FND-004, QA-005 |
| [368](../parity.md#L368) | `API:GET:/api/workspaces/[workspaceId]/knowledge/exports/[jobId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [369](../parity.md#L369) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/access` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [370](../parity.md#L370) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets/[assetId]/content` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [371](../parity.md#L371) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets/[assetId]/content` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [372](../parity.md#L372) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [373](../parity.md#L373) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/assets` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [374](../parity.md#L374) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/collab-token` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [375](../parity.md#L375) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/comments/[commentId]/resolve` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [376](../parity.md#L376) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/export` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [377](../parity.md#L377) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [378](../parity.md#L378) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [379](../parity.md#L379) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [380](../parity.md#L380) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [381](../parity.md#L381) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [382](../parity.md#L382) | `API:PATCH:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/reviews` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [383](../parity.md#L383) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/revisions/[revisionId]/restore` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [384](../parity.md#L384) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/revisions` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [385](../parity.md#L385) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [386](../parity.md#L386) | `API:PATCH:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [387](../parity.md#L387) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [388](../parity.md#L388) | `API:GET:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` | 204 | BE-006, CLI-005, FND-004, QA-005 |
| [389](../parity.md#L389) | `API:POST:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` | 204 | BE-006, CLI-005, FND-004, QA-005 |
| [390](../parity.md#L390) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/pages/[pageId]/share-links` | 204 | BE-006, CLI-005, FND-004, QA-005 |
| [391](../parity.md#L391) | `API:GET:/api/workspaces/[workspaceId]/knowledge/search` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [392](../parity.md#L392) | `API:GET:/api/workspaces/[workspaceId]/knowledge/settings` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [393](../parity.md#L393) | `API:PATCH:/api/workspaces/[workspaceId]/knowledge/settings` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [394](../parity.md#L394) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/access` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [395](../parity.md#L395) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/export` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [396](../parity.md#L396) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [397](../parity.md#L397) | `API:POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [398](../parity.md#L398) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/grants` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [399](../parity.md#L399) | `API:POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/import` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [400](../parity.md#L400) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/pages` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [401](../parity.md#L401) | `API:POST:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]/pages` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [402](../parity.md#L402) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [403](../parity.md#L403) | `API:PATCH:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [404](../parity.md#L404) | `API:DELETE:/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [405](../parity.md#L405) | `API:GET:/api/workspaces/[workspaceId]/knowledge/spaces` | 203 | BE-006, CLI-005, FND-004, QA-005 |
| [406](../parity.md#L406) | `API:POST:/api/workspaces/[workspaceId]/knowledge/spaces` | 203 | BE-006, CLI-005, FND-004, QA-005 |
| [407](../parity.md#L407) | `API:GET:/api/workspaces/[workspaceId]/knowledge/subjects` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [408](../parity.md#L408) | `API:PATCH:/api/workspaces/[workspaceId]/members/[membershipId]` | 150 | BE-001, CLI-003, FND-004, QA-005 |
| [409](../parity.md#L409) | `API:DELETE:/api/workspaces/[workspaceId]/members/[membershipId]` | 150 | BE-001, CLI-003, FND-004, QA-005 |
| [410](../parity.md#L410) | `API:GET:/api/workspaces/[workspaceId]/members` | 149 | BE-001, CLI-003, FND-004, QA-005 |
| [411](../parity.md#L411) | `API:DELETE:/api/workspaces/[workspaceId]/page-templates/[templateId]` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [412](../parity.md#L412) | `API:GET:/api/workspaces/[workspaceId]/page-templates` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [413](../parity.md#L413) | `API:POST:/api/workspaces/[workspaceId]/page-templates` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [414](../parity.md#L414) | `API:PATCH:/api/workspaces/[workspaceId]/phase-templates/[templateId]` | 206 | BE-004, CLI-004, FND-004, QA-005 |
| [415](../parity.md#L415) | `API:DELETE:/api/workspaces/[workspaceId]/phase-templates/[templateId]` | 206 | BE-004, CLI-004, FND-004, QA-005 |
| [416](../parity.md#L416) | `API:GET:/api/workspaces/[workspaceId]/phase-templates` | 205 | BE-004, CLI-004, FND-004, QA-005 |
| [417](../parity.md#L417) | `API:POST:/api/workspaces/[workspaceId]/phase-templates` | 205 | BE-004, CLI-004, FND-004, QA-005 |
| [418](../parity.md#L418) | `API:GET:/api/workspaces/[workspaceId]/portfolio/export` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [419](../parity.md#L419) | `API:POST:/api/workspaces/[workspaceId]/portfolio/initiatives` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [420](../parity.md#L420) | `API:PATCH:/api/workspaces/[workspaceId]/portfolio/initiatives` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [421](../parity.md#L421) | `API:DELETE:/api/workspaces/[workspaceId]/portfolio/initiatives` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [422](../parity.md#L422) | `API:GET:/api/workspaces/[workspaceId]/portfolio` | No direct match | BE-004, CLI-004, FND-004, QA-005 |
| [423](../parity.md#L423) | `API:PATCH:/api/workspaces/[workspaceId]/proposals/[proposalId]` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [424](../parity.md#L424) | `API:GET:/api/workspaces/[workspaceId]/proposals` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [425](../parity.md#L425) | `API:POST:/api/workspaces/[workspaceId]/proposals` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [426](../parity.md#L426) | `API:GET:/api/workspaces/[workspaceId]` | 137 | BE-001, CLI-003, FND-004, QA-005 |
| [427](../parity.md#L427) | `API:GET:/api/workspaces/[workspaceId]/service-accounts` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [428](../parity.md#L428) | `API:POST:/api/workspaces/[workspaceId]/service-accounts` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [429](../parity.md#L429) | `API:DELETE:/api/workspaces/[workspaceId]/service-accounts` | No direct match | BE-010, CLI-006, FND-004, QA-005 |
| [430](../parity.md#L430) | `API:GET:/api/workspaces/[workspaceId]/storage` | No direct match | BE-001, CLI-003, FND-004, QA-005 |
| [431](../parity.md#L431) | `API:GET:/api/workspaces/[workspaceId]/teams` | 138 | BE-001, CLI-003, FND-004, QA-005 |
| [432](../parity.md#L432) | `API:POST:/api/workspaces/[workspaceId]/teams` | 138 | BE-001, CLI-003, FND-004, QA-005 |
| [433](../parity.md#L433) | `API:GET:/api/workspaces` | 136 | BE-001, CLI-003, FND-004, QA-005 |
| [434](../parity.md#L434) | `API:GET:/llms-full.txt` | 127 | BE-010, CLI-006, FND-004, QA-005 |
| [435](../parity.md#L435) | `API:GET:/llms.txt` | 126 | BE-010, CLI-006, FND-004, QA-005 |
| [436](../parity.md#L436) | `API:POST:/share/[token]/comment` | No direct match | BE-006, CLI-005, FND-004, QA-005 |
| [437](../parity.md#L437) | `API:POST:/share/[token]/session` | No direct match | BE-006, CLI-005, FND-004, QA-005 |

</details>

<details>
<summary>Next server actions — 108 reference entries</summary>

Current line numbers refer to `crates/server/src/lib.rs`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [443](../parity.md#L443) | `ACTION:agents#forceReleaseClaimAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [444](../parity.md#L444) | `ACTION:api-keys#createApiKeyAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [445](../parity.md#L445) | `ACTION:api-keys#revokeApiKeyAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [446](../parity.md#L446) | `ACTION:asks#rotateAskLinkAction` | Replacement required | BE-014, QA-004, QA-005, SUR-004 |
| [447](../parity.md#L447) | `ACTION:asks#setAskLinkAction` | Replacement required | BE-014, QA-004, QA-005, SUR-004 |
| [448](../parity.md#L448) | `ACTION:auth#registerAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [449](../parity.md#L449) | `ACTION:auth#loginAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [450](../parity.md#L450) | `ACTION:auth#resendConfirmationAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [451](../parity.md#L451) | `ACTION:auth#passkeySignInAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [452](../parity.md#L452) | `ACTION:auth#logoutAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [453](../parity.md#L453) | `ACTION:auth#githubSignInAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [454](../parity.md#L454) | `ACTION:auth#googleSignInAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [455](../parity.md#L455) | `ACTION:auth#oidcSignInAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [456](../parity.md#L456) | `ACTION:automations#createAutomationAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [457](../parity.md#L457) | `ACTION:automations#toggleAutomationAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [458](../parity.md#L458) | `ACTION:automations#deleteAutomationAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [459](../parity.md#L459) | `ACTION:cycles#createCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [460](../parity.md#L460) | `ACTION:cycles#updateCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [461](../parity.md#L461) | `ACTION:cycles#pauseCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [462](../parity.md#L462) | `ACTION:cycles#resumeCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [463](../parity.md#L463) | `ACTION:cycles#scheduleNextCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [464](../parity.md#L464) | `ACTION:cycles#advanceCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [465](../parity.md#L465) | `ACTION:cycles#deleteCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [466](../parity.md#L466) | `ACTION:cycles#setActiveCycleAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [467](../parity.md#L467) | `ACTION:documents#createDocumentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [468](../parity.md#L468) | `ACTION:documents#updateDocumentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [469](../parity.md#L469) | `ACTION:documents#deleteDocumentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [470](../parity.md#L470) | `ACTION:documents#addDocumentCommentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [471](../parity.md#L471) | `ACTION:drafts#saveDraftAction` | Replacement required | QA-005, SUR-004 |
| [472](../parity.md#L472) | `ACTION:drafts#deleteDraftAction` | Replacement required | QA-005, SUR-004 |
| [473](../parity.md#L473) | `ACTION:drafts#publishDraftAction` | Replacement required | QA-005, SUR-004 |
| [474](../parity.md#L474) | `ACTION:favorites#toggleFavoriteAction` | Replacement required | BE-003, CLI-003, QA-005, SUR-004 |
| [475](../parity.md#L475) | `ACTION:favorites#moveFavoriteToFolderAction` | Replacement required | BE-003, CLI-003, QA-005, SUR-004 |
| [476](../parity.md#L476) | `ACTION:favorites#reorderFavoritesAction` | Replacement required | BE-003, CLI-003, QA-005, SUR-004 |
| [477](../parity.md#L477) | `ACTION:import#previewCsvAction` | Replacement required | BE-011, CLI-006, QA-005, SUR-004 |
| [478](../parity.md#L478) | `ACTION:import#importCsvAction` | Replacement required | BE-011, CLI-006, QA-005, SUR-004 |
| [479](../parity.md#L479) | `ACTION:insight-reports#saveInsightReportAction` | Replacement required | BE-009, CLI-006, QA-005, SUR-004 |
| [480](../parity.md#L480) | `ACTION:insight-reports#deleteInsightReportAction` | Replacement required | BE-009, CLI-006, QA-005, SUR-004 |
| [481](../parity.md#L481) | `ACTION:issue-schedules#editSchedule` | Replacement required | QA-005, SUR-004 |
| [482](../parity.md#L482) | `ACTION:issues#createIssueAction` | Replacement required | QA-005, SUR-004 |
| [483](../parity.md#L483) | `ACTION:issues#updateIssueAction` | Replacement required | QA-005, SUR-004 |
| [484](../parity.md#L484) | `ACTION:issues#triageIssueAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [485](../parity.md#L485) | `ACTION:issues#deleteIssueAction` | Replacement required | QA-005, SUR-004 |
| [486](../parity.md#L486) | `ACTION:issues#archiveIssueAction` | Replacement required | QA-005, SUR-004 |
| [487](../parity.md#L487) | `ACTION:issues#restoreIssueAction` | Replacement required | QA-005, SUR-004 |
| [488](../parity.md#L488) | `ACTION:issues#bulkIssuesAction` | Replacement required | QA-005, SUR-004 |
| [489](../parity.md#L489) | `ACTION:issues#reorderIssueAction` | Replacement required | QA-005, SUR-004 |
| [490](../parity.md#L490) | `ACTION:knowledge#createSpaceAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [491](../parity.md#L491) | `ACTION:knowledge#createPageAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [492](../parity.md#L492) | `ACTION:knowledge#archivePageAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [493](../parity.md#L493) | `ACTION:knowledge#addPageCommentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [494](../parity.md#L494) | `ACTION:knowledge#restorePageRevisionAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [495](../parity.md#L495) | `ACTION:knowledge#requestReviewAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [496](../parity.md#L496) | `ACTION:knowledge#decideReviewAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [497](../parity.md#L497) | `ACTION:knowledge#resolveCommentAction` | Replacement required | BE-006, CLI-005, QA-005, SUR-004 |
| [498](../parity.md#L498) | `ACTION:members#inviteMemberAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [499](../parity.md#L499) | `ACTION:members#resendInviteAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [500](../parity.md#L500) | `ACTION:members#revokeInviteAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [501](../parity.md#L501) | `ACTION:members#updateMemberRoleAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [502](../parity.md#L502) | `ACTION:members#leaveTeamAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [503](../parity.md#L503) | `ACTION:members#removeMemberAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [504](../parity.md#L504) | `ACTION:members#setGuestProjectsAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [505](../parity.md#L505) | `ACTION:notifications#saveNotificationPrefsAction` | Replacement required | BE-008, CLI-006, QA-005, SUR-004 |
| [506](../parity.md#L506) | `ACTION:oauth#decideAuthorizationAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [507](../parity.md#L507) | `ACTION:oauth#createOAuthAppAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [508](../parity.md#L508) | `ACTION:oauth#deleteOAuthAppAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [509](../parity.md#L509) | `ACTION:oauth#updateOAuthAppAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [510](../parity.md#L510) | `ACTION:oauth#revokeTeamOAuthGrantAction` | Replacement required | BE-010, CLI-006, QA-005, SUR-004 |
| [511](../parity.md#L511) | `ACTION:passkeys#beginPasskeyAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [512](../parity.md#L512) | `ACTION:passkeys#finishPasskeyAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [513](../parity.md#L513) | `ACTION:passkeys#removePasskeyAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [514](../parity.md#L514) | `ACTION:passkeys#beginPasskeySignInAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [515](../parity.md#L515) | `ACTION:password-reset#requestPasswordResetAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [516](../parity.md#L516) | `ACTION:password-reset#completePasswordResetAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [517](../parity.md#L517) | `ACTION:password#changePasswordAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [518](../parity.md#L518) | `ACTION:planning#saveCapacityAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [519](../parity.md#L519) | `ACTION:planning#linkProjectTeamAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [520](../parity.md#L520) | `ACTION:planning#unlinkProjectTeamAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [521](../parity.md#L521) | `ACTION:planning#createKeyResultAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [522](../parity.md#L522) | `ACTION:preferences#saveWorkspacePreferenceDefaultsAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [523](../parity.md#L523) | `ACTION:preferences#saveMyPreferencesAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [524](../parity.md#L524) | `ACTION:preferences#clearMyPreferencesAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [525](../parity.md#L525) | `ACTION:preferences#adoptBrowserPreferencesAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [526](../parity.md#L526) | `ACTION:privacy#eraseAccountAction` | Replacement required | BE-014, QA-004, QA-005, SUR-004 |
| [527](../parity.md#L527) | `ACTION:profile#updateProfileAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [528](../parity.md#L528) | `ACTION:retention#setAuditRetentionAction` | Replacement required | BE-009, CLI-006, QA-005, SUR-004 |
| [529](../parity.md#L529) | `ACTION:roadmap#shiftProjectAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [530](../parity.md#L530) | `ACTION:roadmap#setProjectDatesAction` | Replacement required | BE-004, CLI-004, QA-005, SUR-004 |
| [531](../parity.md#L531) | `ACTION:teams#createTeamAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [532](../parity.md#L532) | `ACTION:teams#updateTeamAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [533](../parity.md#L533) | `ACTION:teams#deleteTeamAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [534](../parity.md#L534) | `ACTION:teams#acceptInviteAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [535](../parity.md#L535) | `ACTION:teams#getMyTeamsAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [536](../parity.md#L536) | `ACTION:two-factor#beginTwoFactorAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [537](../parity.md#L537) | `ACTION:two-factor#confirmTwoFactorAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [538](../parity.md#L538) | `ACTION:two-factor#disableTwoFactorAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [539](../parity.md#L539) | `ACTION:two-factor#regenerateRecoveryCodesAction` | Replacement required | BE-012, BE-013, QA-005, SUR-004 |
| [540](../parity.md#L540) | `ACTION:views#saveFilterViewAction` | Replacement required | BE-003, CLI-003, QA-005, SUR-004 |
| [541](../parity.md#L541) | `ACTION:workflow#addStatusAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [542](../parity.md#L542) | `ACTION:workflow#updateStatusAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [543](../parity.md#L543) | `ACTION:workflow#reorderStatusesAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [544](../parity.md#L544) | `ACTION:workflow#deleteStatusAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [545](../parity.md#L545) | `ACTION:workflow#setDefaultStatusAction` | Replacement required | BE-002, CLI-003, QA-005, SUR-004 |
| [546](../parity.md#L546) | `ACTION:workspaces#inviteWorkspaceMemberAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [547](../parity.md#L547) | `ACTION:workspaces#updateWorkspaceMemberRoleAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [548](../parity.md#L548) | `ACTION:workspaces#removeWorkspaceMemberAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [549](../parity.md#L549) | `ACTION:workspaces#revokeWorkspaceInviteAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |
| [550](../parity.md#L550) | `ACTION:workspaces#acceptWorkspaceInviteAction` | Replacement required | BE-001, CLI-003, QA-005, SUR-004 |

</details>

<details>
<summary>MCP full — 81 reference entries</summary>

Current line numbers refer to `crates/server/tests/snapshots/mcp_contract.json`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [556](../parity.md#L556) | `MCP:list_issues` | 129 | QA-005, SUR-002, SUR-004 |
| [557](../parity.md#L557) | `MCP:get_issue` | 162 | QA-005, SUR-002, SUR-004 |
| [558](../parity.md#L558) | `MCP:create_issue` | 216 | QA-005, SUR-002, SUR-004 |
| [559](../parity.md#L559) | `MCP:update_issue` | 265 | QA-005, SUR-002, SUR-004 |
| [560](../parity.md#L560) | `MCP:archive_issue` | 299 | QA-005, SUR-002, SUR-004 |
| [561](../parity.md#L561) | `MCP:restore_issue` | 334 | QA-005, SUR-002, SUR-004 |
| [562](../parity.md#L562) | `MCP:bulk_update_issues` | No direct match | QA-005, SUR-002, SUR-004 |
| [563](../parity.md#L563) | `MCP:add_relation` | 517 | QA-005, SUR-002, SUR-004 |
| [564](../parity.md#L564) | `MCP:list_sub_issues` | No direct match | QA-005, SUR-002, SUR-004 |
| [565](../parity.md#L565) | `MCP:create_sub_issue` | No direct match | QA-005, SUR-002, SUR-004 |
| [566](../parity.md#L566) | `MCP:set_parent_issue` | No direct match | QA-005, SUR-002, SUR-004 |
| [567](../parity.md#L567) | `MCP:list_notifications` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [568](../parity.md#L568) | `MCP:update_notifications` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [569](../parity.md#L569) | `MCP:get_issue_schedule` | No direct match | QA-005, SUR-002, SUR-004 |
| [570](../parity.md#L570) | `MCP:update_issue_schedule` | No direct match | QA-005, SUR-002, SUR-004 |
| [571](../parity.md#L571) | `MCP:list_issue_state_history` | No direct match | QA-005, SUR-002, SUR-004 |
| [572](../parity.md#L572) | `MCP:bulk_create_issues` | No direct match | QA-005, SUR-002, SUR-004 |
| [573](../parity.md#L573) | `MCP:add_comment` | 437 | QA-005, SUR-002, SUR-004 |
| [574](../parity.md#L574) | `MCP:list_comments` | 398 | QA-005, SUR-002, SUR-004 |
| [575](../parity.md#L575) | `MCP:delete_comment` | No direct match | QA-005, SUR-002, SUR-004 |
| [576](../parity.md#L576) | `MCP:search` | 581 | BE-003, CLI-003, QA-005, SUR-002 |
| [577](../parity.md#L577) | `MCP:summarize_issue` | No direct match | QA-005, SUR-002, SUR-004 |
| [578](../parity.md#L578) | `MCP:suggest_triage` | No direct match | BE-002, CLI-003, QA-005, SUR-002 |
| [579](../parity.md#L579) | `MCP:find_similar_issues` | 614 | QA-005, SUR-002, SUR-004 |
| [580](../parity.md#L580) | `MCP:list_cycles` | 749 | BE-004, CLI-004, QA-005, SUR-002 |
| [581](../parity.md#L581) | `MCP:list_members` | 67 | BE-001, CLI-003, QA-005, SUR-002 |
| [582](../parity.md#L582) | `MCP:list_project_statuses` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [583](../parity.md#L583) | `MCP:list_projects` | 816 | BE-004, CLI-004, QA-005, SUR-002 |
| [584](../parity.md#L584) | `MCP:create_project` | 855 | BE-004, CLI-004, QA-005, SUR-002 |
| [585](../parity.md#L585) | `MCP:update_project` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [586](../parity.md#L586) | `MCP:list_labels` | 91 | QA-005, SUR-002, SUR-004 |
| [587](../parity.md#L587) | `MCP:list_statuses` | 43 | BE-014, QA-004, QA-005, SUR-002 |
| [588](../parity.md#L588) | `MCP:create_status` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [589](../parity.md#L589) | `MCP:get_team` | 18 | BE-001, CLI-003, QA-005, SUR-002 |
| [590](../parity.md#L590) | `MCP:list_initiatives` | 909 | BE-004, CLI-004, QA-005, SUR-002 |
| [591](../parity.md#L591) | `MCP:create_initiative` | 944 | BE-004, CLI-004, QA-005, SUR-002 |
| [592](../parity.md#L592) | `MCP:update_initiative` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [593](../parity.md#L593) | `MCP:list_releases` | 967 | BE-004, CLI-004, QA-005, SUR-002 |
| [594](../parity.md#L594) | `MCP:create_release` | 1005 | BE-004, CLI-004, QA-005, SUR-002 |
| [595](../parity.md#L595) | `MCP:set_issue_release` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [596](../parity.md#L596) | `MCP:list_documents` | 1028 | BE-006, CLI-005, QA-005, SUR-002 |
| [597](../parity.md#L597) | `MCP:save_document` | No direct match | BE-006, CLI-005, QA-005, SUR-002 |
| [598](../parity.md#L598) | `MCP:list_customers` | 1159 | BE-008, CLI-006, QA-005, SUR-002 |
| [599](../parity.md#L599) | `MCP:get_customer` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [600](../parity.md#L600) | `MCP:update_customer_request` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [601](../parity.md#L601) | `MCP:add_customer_request` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [602](../parity.md#L602) | `MCP:list_views` | 639 | BE-003, CLI-003, QA-005, SUR-002 |
| [603](../parity.md#L603) | `MCP:list_project_dependencies` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [604](../parity.md#L604) | `MCP:add_project_dependency` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [605](../parity.md#L605) | `MCP:remove_project_dependency` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [606](../parity.md#L606) | `MCP:set_customer_value` | No direct match | BE-008, CLI-006, QA-005, SUR-002 |
| [607](../parity.md#L607) | `MCP:list_automations` | 725 | BE-002, CLI-003, QA-005, SUR-002 |
| [608](../parity.md#L608) | `MCP:list_audit_log` | No direct match | BE-009, CLI-006, QA-005, SUR-002 |
| [609](../parity.md#L609) | `MCP:list_webhooks` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [610](../parity.md#L610) | `MCP:create_webhook` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [611](../parity.md#L611) | `MCP:set_webhook_enabled` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [612](../parity.md#L612) | `MCP:delete_webhook` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [613](../parity.md#L613) | `MCP:list_webhook_deliveries` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [614](../parity.md#L614) | `MCP:retry_webhook_delivery` | No direct match | BE-012, BE-013, QA-005, SUR-002 |
| [615](../parity.md#L615) | `MCP:create_automation` | No direct match | BE-002, CLI-003, QA-005, SUR-002 |
| [616](../parity.md#L616) | `MCP:set_automation_enabled` | No direct match | BE-002, CLI-003, QA-005, SUR-002 |
| [617](../parity.md#L617) | `MCP:delete_automation` | No direct match | BE-002, CLI-003, QA-005, SUR-002 |
| [618](../parity.md#L618) | `MCP:list_jobs` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [619](../parity.md#L619) | `MCP:get_diagnostics` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [620](../parity.md#L620) | `MCP:claim_issue` | 1336 | QA-005, SUR-002, SUR-004 |
| [621](../parity.md#L621) | `MCP:agent_heartbeat` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [622](../parity.md#L622) | `MCP:report_result` | No direct match | BE-009, CLI-006, QA-005, SUR-002 |
| [623](../parity.md#L623) | `MCP:release_issue` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [624](../parity.md#L624) | `MCP:request_context` | 1495 | BE-010, CLI-006, QA-005, SUR-002 |
| [625](../parity.md#L625) | `MCP:context_delta` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [626](../parity.md#L626) | `MCP:begin_run` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [627](../parity.md#L627) | `MCP:end_run` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [628](../parity.md#L628) | `MCP:undo_run` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [629](../parity.md#L629) | `MCP:list_phases` | 885 | BE-004, CLI-004, QA-005, SUR-002 |
| [630](../parity.md#L630) | `MCP:get_knowledge_page` | No direct match | BE-006, CLI-005, QA-005, SUR-002 |
| [631](../parity.md#L631) | `MCP:propose_change` | No direct match | BE-014, QA-004, QA-005, SUR-002 |
| [632](../parity.md#L632) | `MCP:proposal_status` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [633](../parity.md#L633) | `MCP:search_knowledge` | No direct match | BE-006, CLI-005, QA-005, SUR-002 |
| [634](../parity.md#L634) | `MCP:evaluate_phase` | No direct match | BE-004, CLI-004, QA-005, SUR-002 |
| [635](../parity.md#L635) | `MCP:pin_context` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [636](../parity.md#L636) | `MCP:manage_review` | No direct match | BE-014, QA-004, QA-005, SUR-002 |

</details>

<details>
<summary>MCP Linear profile — 45 reference entries</summary>

Current line numbers refer to `crates/server/tests/snapshots/mcp_contract.json`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [642](../parity.md#L642) | `MCP-LINEAR:whoami` | 1518 | BE-010, CLI-006, QA-005, SUR-002 |
| [643](../parity.md#L643) | `MCP-LINEAR:get_workspace` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [644](../parity.md#L644) | `MCP-LINEAR:list_teams` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [645](../parity.md#L645) | `MCP-LINEAR:list_users` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [646](../parity.md#L646) | `MCP-LINEAR:list_projects` | 816 | BE-010, CLI-006, QA-005, SUR-002 |
| [647](../parity.md#L647) | `MCP-LINEAR:list_project_statuses` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [648](../parity.md#L648) | `MCP-LINEAR:list_issue_statuses` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [649](../parity.md#L649) | `MCP-LINEAR:list_templates` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [650](../parity.md#L650) | `MCP-LINEAR:list_custom_views` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [651](../parity.md#L651) | `MCP-LINEAR:get_team` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [652](../parity.md#L652) | `MCP-LINEAR:get_user` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [653](../parity.md#L653) | `MCP-LINEAR:get_project` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [654](../parity.md#L654) | `MCP-LINEAR:get_template` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [655](../parity.md#L655) | `MCP-LINEAR:get_issue_status` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [656](../parity.md#L656) | `MCP-LINEAR:list_cycles` | 749 | BE-010, CLI-006, QA-005, SUR-002 |
| [657](../parity.md#L657) | `MCP-LINEAR:list_milestones` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [658](../parity.md#L658) | `MCP-LINEAR:get_milestone` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [659](../parity.md#L659) | `MCP-LINEAR:list_issues` | 129 | BE-010, CLI-006, QA-005, SUR-002 |
| [660](../parity.md#L660) | `MCP-LINEAR:get_issue` | 162 | BE-010, CLI-006, QA-005, SUR-002 |
| [661](../parity.md#L661) | `MCP-LINEAR:save_issue` | 1563 | BE-010, CLI-006, QA-005, SUR-002 |
| [662](../parity.md#L662) | `MCP-LINEAR:list_comments` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [663](../parity.md#L663) | `MCP-LINEAR:save_comment` | 1602 | BE-010, CLI-006, QA-005, SUR-002 |
| [664](../parity.md#L664) | `MCP-LINEAR:delete_comment` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [665](../parity.md#L665) | `MCP-LINEAR:get_attachment` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [666](../parity.md#L666) | `MCP-LINEAR:create_attachment` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [667](../parity.md#L667) | `MCP-LINEAR:delete_attachment` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [668](../parity.md#L668) | `MCP-LINEAR:get_notifications` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [669](../parity.md#L669) | `MCP-LINEAR:mark_notification` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [670](../parity.md#L670) | `MCP-LINEAR:save_project` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [671](../parity.md#L671) | `MCP-LINEAR:save_milestone` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [672](../parity.md#L672) | `MCP-LINEAR:get_status_updates` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [673](../parity.md#L673) | `MCP-LINEAR:save_status_update` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [674](../parity.md#L674) | `MCP-LINEAR:delete_status_update` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [675](../parity.md#L675) | `MCP-LINEAR:list_issue_labels` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [676](../parity.md#L676) | `MCP-LINEAR:save_issue_label` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [677](../parity.md#L677) | `MCP-LINEAR:create_issue_label` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [678](../parity.md#L678) | `MCP-LINEAR:retire_issue_label` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [679](../parity.md#L679) | `MCP-LINEAR:restore_issue_label` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [680](../parity.md#L680) | `MCP-LINEAR:list_release_pipelines` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [681](../parity.md#L681) | `MCP-LINEAR:list_releases` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [682](../parity.md#L682) | `MCP-LINEAR:get_release` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [683](../parity.md#L683) | `MCP-LINEAR:list_release_notes` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [684](../parity.md#L684) | `MCP-LINEAR:get_release_note` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [685](../parity.md#L685) | `MCP-LINEAR:save_release` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |
| [686](../parity.md#L686) | `MCP-LINEAR:save_release_note` | No direct match | BE-010, CLI-006, QA-005, SUR-002 |

</details>

<details>
<summary>Job identifiers — 17 reference entries</summary>

Current line numbers refer to `crates/services/src/jobs.rs`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [692](../parity.md#L692) | `JOB:issue.remind` | 12 | JOB-001, QA-005, SUR-004 |
| [693](../parity.md#L693) | `JOB:issue.repeat` | 13 | JOB-001, QA-005, SUR-004 |
| [694](../parity.md#L694) | `JOB:maintenance.daily` | 14 | BE-014, JOB-001, QA-004, QA-005 |
| [695](../parity.md#L695) | `JOB:webhook.retry_due` | 15 | BE-012, BE-013, JOB-001, QA-005 |
| [696](../parity.md#L696) | `JOB:search.reindex_team` | 16 | BE-003, CLI-003, JOB-001, QA-005 |
| [697](../parity.md#L697) | `JOB:search.repair_document` | 17 | BE-006, CLI-005, JOB-001, QA-005 |
| [698](../parity.md#L698) | `JOB:search.embed_document` | 18 | BE-006, CLI-005, JOB-001, QA-005 |
| [699](../parity.md#L699) | `JOB:search.embed_team` | 19 | BE-003, CLI-003, JOB-001, QA-005 |
| [700](../parity.md#L700) | `JOB:analytics.snapshot_teams` | 20 | BE-009, CLI-006, JOB-001, QA-005 |
| [701](../parity.md#L701) | `JOB:knowledge.review_reminders` | 21 | BE-006, CLI-005, JOB-001, QA-005 |
| [702](../parity.md#L702) | `JOB:knowledge.stale_detect` | 22 | BE-006, CLI-005, JOB-001, QA-005 |
| [703](../parity.md#L703) | `JOB:knowledge.compact_revisions` | 23 | BE-006, CLI-005, JOB-001, QA-005 |
| [704](../parity.md#L704) | `JOB:knowledge.export_space` | 24 | BE-006, CLI-005, JOB-001, QA-005 |
| [705](../parity.md#L705) | `JOB:import.run` | 25 | BE-011, CLI-006, JOB-001, QA-005 |
| [706](../parity.md#L706) | `JOB:export.linear` | 26 | BE-011, CLI-006, JOB-001, QA-005 |
| [707](../parity.md#L707) | `JOB:export.linear.cleanup` | 27 | BE-011, CLI-006, JOB-001, QA-005 |
| [708](../parity.md#L708) | `JOB:automation.schedule` | 28 | BE-002, CLI-003, JOB-001, QA-005 |

</details>

<details>
<summary>Domain events — 83 reference entries</summary>

Current line numbers refer to `crates/services/src/events.rs`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [714](../parity.md#L714) | `EVENT:agent.claim.compensated` | No direct match | BE-010, CLI-006, QA-005, SUR-005 |
| [715](../parity.md#L715) | `EVENT:attachment.created` | 17 | QA-005, SUR-004, SUR-005 |
| [716](../parity.md#L716) | `EVENT:attachment.deleted` | No direct match | QA-005, SUR-004, SUR-005 |
| [717](../parity.md#L717) | `EVENT:comment.created` | 18 | QA-005, SUR-004, SUR-005 |
| [718](../parity.md#L718) | `EVENT:comment.deleted` | 19 | QA-005, SUR-004, SUR-005 |
| [719](../parity.md#L719) | `EVENT:comment.updated` | 20 | QA-005, SUR-004, SUR-005 |
| [720](../parity.md#L720) | `EVENT:customer.created` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [721](../parity.md#L721) | `EVENT:customer.updated` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [722](../parity.md#L722) | `EVENT:customerContact.created` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [723](../parity.md#L723) | `EVENT:customerContact.deleted` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [724](../parity.md#L724) | `EVENT:customerContact.updated` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [725](../parity.md#L725) | `EVENT:customerRequest.corrected` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [726](../parity.md#L726) | `EVENT:customerRequest.created` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [727](../parity.md#L727) | `EVENT:customerRequest.deleted` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [728](../parity.md#L728) | `EVENT:customerRequest.revoked` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [729](../parity.md#L729) | `EVENT:customerRequest.shared` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [730](../parity.md#L730) | `EVENT:customerRequest.updated` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [731](../parity.md#L731) | `EVENT:customerRequest.withdrawn` | No direct match | BE-008, CLI-006, QA-005, SUR-005 |
| [732](../parity.md#L732) | `EVENT:cycle.activated` | 21 | BE-004, CLI-004, QA-005, SUR-005 |
| [733](../parity.md#L733) | `EVENT:cycle.advanced` | 22 | BE-004, CLI-004, QA-005, SUR-005 |
| [734](../parity.md#L734) | `EVENT:cycle.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [735](../parity.md#L735) | `EVENT:cycle.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [736](../parity.md#L736) | `EVENT:cycle.paused` | 23 | BE-004, CLI-004, QA-005, SUR-005 |
| [737](../parity.md#L737) | `EVENT:cycle.resumed` | 24 | BE-004, CLI-004, QA-005, SUR-005 |
| [738](../parity.md#L738) | `EVENT:cycle.scheduled` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [739](../parity.md#L739) | `EVENT:cycle.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [740](../parity.md#L740) | `EVENT:import.completed` | No direct match | BE-011, CLI-006, QA-005, SUR-005 |
| [741](../parity.md#L741) | `EVENT:initiative.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [742](../parity.md#L742) | `EVENT:initiative.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [743](../parity.md#L743) | `EVENT:initiative.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [744](../parity.md#L744) | `EVENT:initiativeUpdate.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [745](../parity.md#L745) | `EVENT:initiativeUpdate.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [746](../parity.md#L746) | `EVENT:issue.archived` | 29 | QA-005, SUR-004, SUR-005 |
| [747](../parity.md#L747) | `EVENT:issue.created` | 30 | QA-005, SUR-004, SUR-005 |
| [748](../parity.md#L748) | `EVENT:issue.deleted` | 31 | QA-005, SUR-004, SUR-005 |
| [749](../parity.md#L749) | `EVENT:issue.labeled` | 32 | QA-005, SUR-004, SUR-005 |
| [750](../parity.md#L750) | `EVENT:issue.parent_changed` | No direct match | QA-005, SUR-004, SUR-005 |
| [751](../parity.md#L751) | `EVENT:issue.release_changed` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [752](../parity.md#L752) | `EVENT:issue.restored` | 33 | QA-005, SUR-004, SUR-005 |
| [753](../parity.md#L753) | `EVENT:issue.transferred_in` | 34 | QA-005, SUR-004, SUR-005 |
| [754](../parity.md#L754) | `EVENT:issue.transferred_out` | 35 | QA-005, SUR-004, SUR-005 |
| [755](../parity.md#L755) | `EVENT:issue.updated` | 36 | QA-005, SUR-004, SUR-005 |
| [756](../parity.md#L756) | `EVENT:knowledge.asset.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [757](../parity.md#L757) | `EVENT:knowledge.asset.deleted` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [758](../parity.md#L758) | `EVENT:knowledge.export.ready` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [759](../parity.md#L759) | `EVENT:knowledge.page.archived` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [760](../parity.md#L760) | `EVENT:knowledge.page.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [761](../parity.md#L761) | `EVENT:knowledge.page.deprecated` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [762](../parity.md#L762) | `EVENT:knowledge.page.restored` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [763](../parity.md#L763) | `EVENT:knowledge.review.approved` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [764](../parity.md#L764) | `EVENT:knowledge.review.overdue` | 37 | BE-006, CLI-005, QA-005, SUR-005 |
| [765](../parity.md#L765) | `EVENT:knowledge.review.rejected` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [766](../parity.md#L766) | `EVENT:knowledge.review.requested` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [767](../parity.md#L767) | `EVENT:knowledge.save.conflict` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [768](../parity.md#L768) | `EVENT:knowledge.share.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [769](../parity.md#L769) | `EVENT:knowledge.share.denied` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [770](../parity.md#L770) | `EVENT:knowledge.share.revoked` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [771](../parity.md#L771) | `EVENT:label.restored` | No direct match | QA-005, SUR-004, SUR-005 |
| [772](../parity.md#L772) | `EVENT:label.retired` | No direct match | QA-005, SUR-004, SUR-005 |
| [773](../parity.md#L773) | `EVENT:phase.approval.recorded` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [774](../parity.md#L774) | `EVENT:phase.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [775](../parity.md#L775) | `EVENT:phase.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [776](../parity.md#L776) | `EVENT:phase.gate.blocked` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [777](../parity.md#L777) | `EVENT:phase.requirement.added` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [778](../parity.md#L778) | `EVENT:phase.requirement.removed` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [779](../parity.md#L779) | `EVENT:phase.template.instantiated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [780](../parity.md#L780) | `EVENT:phase.transitioned` | 38 | BE-004, CLI-004, QA-005, SUR-005 |
| [781](../parity.md#L781) | `EVENT:phase.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [782](../parity.md#L782) | `EVENT:pipeline.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [783](../parity.md#L783) | `EVENT:planningSubscription.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [784](../parity.md#L784) | `EVENT:project.created` | 40 | BE-004, CLI-004, QA-005, SUR-005 |
| [785](../parity.md#L785) | `EVENT:project.deleted` | 41 | BE-004, CLI-004, QA-005, SUR-005 |
| [786](../parity.md#L786) | `EVENT:project.updated` | 42 | BE-004, CLI-004, QA-005, SUR-005 |
| [787](../parity.md#L787) | `EVENT:projectUpdate.created` | 43 | BE-004, CLI-004, QA-005, SUR-005 |
| [788](../parity.md#L788) | `EVENT:projectUpdate.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [789](../parity.md#L789) | `EVENT:release.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [790](../parity.md#L790) | `EVENT:release.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [791](../parity.md#L791) | `EVENT:release.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [792](../parity.md#L792) | `EVENT:releaseNote.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [793](../parity.md#L793) | `EVENT:releaseNote.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [794](../parity.md#L794) | `EVENT:triage.awakened` | No direct match | BE-002, CLI-003, QA-005, SUR-005 |
| [795](../parity.md#L795) | `EVENT:triage.rotation.updated` | No direct match | BE-002, CLI-003, QA-005, SUR-005 |
| [796](../parity.md#L796) | `EVENT:triage.snoozed` | No direct match | BE-002, CLI-003, QA-005, SUR-005 |

</details>

<details>
<summary>Webhook events — 45 reference entries</summary>

Current line numbers refer to `crates/services/src/events.rs`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [802](../parity.md#L802) | `WEBHOOK:issue.created` | 56 | QA-005, SUR-004, SUR-005 |
| [803](../parity.md#L803) | `WEBHOOK:issue.updated` | 61 | QA-005, SUR-004, SUR-005 |
| [804](../parity.md#L804) | `WEBHOOK:issue.deleted` | 57 | QA-005, SUR-004, SUR-005 |
| [805](../parity.md#L805) | `WEBHOOK:issue.archived` | 55 | QA-005, SUR-004, SUR-005 |
| [806](../parity.md#L806) | `WEBHOOK:issue.restored` | 58 | QA-005, SUR-004, SUR-005 |
| [807](../parity.md#L807) | `WEBHOOK:comment.created` | 50 | QA-005, SUR-004, SUR-005 |
| [808](../parity.md#L808) | `WEBHOOK:comment.updated` | No direct match | QA-005, SUR-004, SUR-005 |
| [809](../parity.md#L809) | `WEBHOOK:comment.deleted` | No direct match | QA-005, SUR-004, SUR-005 |
| [810](../parity.md#L810) | `WEBHOOK:attachment.created` | 49 | QA-005, SUR-004, SUR-005 |
| [811](../parity.md#L811) | `WEBHOOK:attachment.deleted` | No direct match | QA-005, SUR-004, SUR-005 |
| [812](../parity.md#L812) | `WEBHOOK:project.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [813](../parity.md#L813) | `WEBHOOK:release.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [814](../parity.md#L814) | `WEBHOOK:release.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [815](../parity.md#L815) | `WEBHOOK:release.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [816](../parity.md#L816) | `WEBHOOK:releaseNote.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [817](../parity.md#L817) | `WEBHOOK:releaseNote.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [818](../parity.md#L818) | `WEBHOOK:initiativeUpdate.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [819](../parity.md#L819) | `WEBHOOK:initiativeUpdate.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [820](../parity.md#L820) | `WEBHOOK:projectUpdate.created` | 66 | BE-004, CLI-004, QA-005, SUR-005 |
| [821](../parity.md#L821) | `WEBHOOK:projectUpdate.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [822](../parity.md#L822) | `WEBHOOK:cycle.advanced` | 52 | BE-004, CLI-004, QA-005, SUR-005 |
| [823](../parity.md#L823) | `WEBHOOK:knowledge.page.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [824](../parity.md#L824) | `WEBHOOK:knowledge.page.archived` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [825](../parity.md#L825) | `WEBHOOK:knowledge.page.deprecated` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [826](../parity.md#L826) | `WEBHOOK:knowledge.page.restored` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [827](../parity.md#L827) | `WEBHOOK:knowledge.review.requested` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [828](../parity.md#L828) | `WEBHOOK:knowledge.review.approved` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [829](../parity.md#L829) | `WEBHOOK:knowledge.review.rejected` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [830](../parity.md#L830) | `WEBHOOK:knowledge.review.overdue` | 62 | BE-006, CLI-005, QA-005, SUR-005 |
| [831](../parity.md#L831) | `WEBHOOK:knowledge.save.conflict` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [832](../parity.md#L832) | `WEBHOOK:knowledge.share.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [833](../parity.md#L833) | `WEBHOOK:knowledge.share.revoked` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [834](../parity.md#L834) | `WEBHOOK:knowledge.share.denied` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [835](../parity.md#L835) | `WEBHOOK:knowledge.asset.created` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [836](../parity.md#L836) | `WEBHOOK:knowledge.asset.deleted` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [837](../parity.md#L837) | `WEBHOOK:knowledge.export.ready` | No direct match | BE-006, CLI-005, QA-005, SUR-005 |
| [838](../parity.md#L838) | `WEBHOOK:phase.created` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [839](../parity.md#L839) | `WEBHOOK:phase.updated` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [840](../parity.md#L840) | `WEBHOOK:phase.deleted` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [841](../parity.md#L841) | `WEBHOOK:phase.transitioned` | 63 | BE-004, CLI-004, QA-005, SUR-005 |
| [842](../parity.md#L842) | `WEBHOOK:phase.requirement.added` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [843](../parity.md#L843) | `WEBHOOK:phase.requirement.removed` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [844](../parity.md#L844) | `WEBHOOK:phase.approval.recorded` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [845](../parity.md#L845) | `WEBHOOK:phase.gate.blocked` | No direct match | BE-004, CLI-004, QA-005, SUR-005 |
| [846](../parity.md#L846) | `WEBHOOK:agent.claim.compensated` | No direct match | BE-010, CLI-006, QA-005, SUR-005 |

</details>

<details>
<summary>Team GraphQL roots — 51 reference entries</summary>

Current line numbers refer to `crates/server/tests/snapshots/current_graphql_schema.graphql`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [852](../parity.md#L852) | `GQL-TEAM:Query.changeProposals` | No direct match | BE-010, CLI-006, QA-005, SUR-001 |
| [853](../parity.md#L853) | `GQL-TEAM:Query.contextSnapshot` | No direct match | BE-010, CLI-006, QA-005, SUR-001 |
| [854](../parity.md#L854) | `GQL-TEAM:Query.customers` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [855](../parity.md#L855) | `GQL-TEAM:Query.cycles` | 78 | BE-004, CLI-004, QA-005, SUR-001 |
| [856](../parity.md#L856) | `GQL-TEAM:Query.documentReviews` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [857](../parity.md#L857) | `GQL-TEAM:Query.documentRevisions` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [858](../parity.md#L858) | `GQL-TEAM:Query.documents` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [859](../parity.md#L859) | `GQL-TEAM:Query.evaluatePhase` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [860](../parity.md#L860) | `GQL-TEAM:Query.initiatives` | 82 | BE-004, CLI-004, QA-005, SUR-001 |
| [861](../parity.md#L861) | `GQL-TEAM:Query.issue` | 74 | QA-005, SUR-001, SUR-004 |
| [862](../parity.md#L862) | `GQL-TEAM:Query.issues` | 75 | QA-005, SUR-001, SUR-004 |
| [863](../parity.md#L863) | `GQL-TEAM:Query.knowledgePage` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [864](../parity.md#L864) | `GQL-TEAM:Query.knowledgeSpaces` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [865](../parity.md#L865) | `GQL-TEAM:Query.labels` | 79 | QA-005, SUR-001, SUR-004 |
| [866](../parity.md#L866) | `GQL-TEAM:Query.members` | 81 | BE-001, CLI-003, QA-005, SUR-001 |
| [867](../parity.md#L867) | `GQL-TEAM:Query.pageTree` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [868](../parity.md#L868) | `GQL-TEAM:Query.projectDependencies` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [869](../parity.md#L869) | `GQL-TEAM:Query.projectPhases` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [870](../parity.md#L870) | `GQL-TEAM:Query.projects` | 77 | BE-004, CLI-004, QA-005, SUR-001 |
| [871](../parity.md#L871) | `GQL-TEAM:Query.releases` | 83 | BE-004, CLI-004, QA-005, SUR-001 |
| [872](../parity.md#L872) | `GQL-TEAM:Query.views` | 84 | BE-003, CLI-003, QA-005, SUR-001 |
| [873](../parity.md#L873) | `GQL-TEAM:Query.workflowStatuses` | 80 | BE-002, CLI-003, QA-005, SUR-001 |
| [874](../parity.md#L874) | `GQL-TEAM:Mutation.addComment` | 62 | QA-005, SUR-001, SUR-004 |
| [875](../parity.md#L875) | `GQL-TEAM:Mutation.addPhaseRequirement` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [876](../parity.md#L876) | `GQL-TEAM:Mutation.addProjectDependency` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [877](../parity.md#L877) | `GQL-TEAM:Mutation.archiveIssue` | No direct match | QA-005, SUR-001, SUR-004 |
| [878](../parity.md#L878) | `GQL-TEAM:Mutation.commentCreate` | No direct match | QA-005, SUR-001, SUR-004 |
| [879](../parity.md#L879) | `GQL-TEAM:Mutation.createCycle` | 64 | BE-004, CLI-004, QA-005, SUR-001 |
| [880](../parity.md#L880) | `GQL-TEAM:Mutation.createInitiative` | 66 | BE-004, CLI-004, QA-005, SUR-001 |
| [881](../parity.md#L881) | `GQL-TEAM:Mutation.createIssue` | 56 | QA-005, SUR-001, SUR-004 |
| [882](../parity.md#L882) | `GQL-TEAM:Mutation.createKnowledgePage` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |
| [883](../parity.md#L883) | `GQL-TEAM:Mutation.createLabel` | 65 | QA-005, SUR-001, SUR-004 |
| [884](../parity.md#L884) | `GQL-TEAM:Mutation.createPhase` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [885](../parity.md#L885) | `GQL-TEAM:Mutation.createProject` | 63 | BE-004, CLI-004, QA-005, SUR-001 |
| [886](../parity.md#L886) | `GQL-TEAM:Mutation.createRelease` | 67 | BE-004, CLI-004, QA-005, SUR-001 |
| [887](../parity.md#L887) | `GQL-TEAM:Mutation.decidePageReview` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [888](../parity.md#L888) | `GQL-TEAM:Mutation.deletePhase` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [889](../parity.md#L889) | `GQL-TEAM:Mutation.issueArchive` | 60 | QA-005, SUR-001, SUR-004 |
| [890](../parity.md#L890) | `GQL-TEAM:Mutation.issueCreate` | 57 | QA-005, SUR-001, SUR-004 |
| [891](../parity.md#L891) | `GQL-TEAM:Mutation.issueUnarchive` | 61 | QA-005, SUR-001, SUR-004 |
| [892](../parity.md#L892) | `GQL-TEAM:Mutation.issueUpdate` | 59 | QA-005, SUR-001, SUR-004 |
| [893](../parity.md#L893) | `GQL-TEAM:Mutation.recordPhaseApproval` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [894](../parity.md#L894) | `GQL-TEAM:Mutation.removeProjectDependency` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [895](../parity.md#L895) | `GQL-TEAM:Mutation.requestPageReview` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [896](../parity.md#L896) | `GQL-TEAM:Mutation.restoreIssue` | No direct match | QA-005, SUR-001, SUR-004 |
| [897](../parity.md#L897) | `GQL-TEAM:Mutation.setCustomerValue` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [898](../parity.md#L898) | `GQL-TEAM:Mutation.setIssueRelease` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [899](../parity.md#L899) | `GQL-TEAM:Mutation.transitionPhase` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [900](../parity.md#L900) | `GQL-TEAM:Mutation.updateInitiative` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [901](../parity.md#L901) | `GQL-TEAM:Mutation.updateIssue` | 58 | QA-005, SUR-001, SUR-004 |
| [902](../parity.md#L902) | `GQL-TEAM:Mutation.updateKnowledgePage` | No direct match | BE-006, CLI-005, QA-005, SUR-001 |

</details>

<details>
<summary>Linear GraphQL roots — 116 reference entries</summary>

Current line numbers refer to `crates/server/tests/snapshots/current_graphql_schema.graphql`. Baseline links point to the original description and access rule. The task column follows the existing ledger.

| Baseline line | Contract ID | Current line or gap | Review tasks |
|---:|---|---|---|
| [908](../parity.md#L908) | `GQL-LINEAR:Query.attachments` | No direct match | QA-005, SUR-001, SUR-004 |
| [909](../parity.md#L909) | `GQL-LINEAR:Query.comment` | No direct match | QA-005, SUR-001, SUR-004 |
| [910](../parity.md#L910) | `GQL-LINEAR:Query.comments` | No direct match | QA-005, SUR-001, SUR-004 |
| [911](../parity.md#L911) | `GQL-LINEAR:Query.customer` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [912](../parity.md#L912) | `GQL-LINEAR:Query.customerNeed` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [913](../parity.md#L913) | `GQL-LINEAR:Query.customerNeeds` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [914](../parity.md#L914) | `GQL-LINEAR:Query.customers` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [915](../parity.md#L915) | `GQL-LINEAR:Query.customView` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [916](../parity.md#L916) | `GQL-LINEAR:Query.customViews` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [917](../parity.md#L917) | `GQL-LINEAR:Query.cycle` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [918](../parity.md#L918) | `GQL-LINEAR:Query.cycles` | 78 | BE-004, CLI-004, QA-005, SUR-001 |
| [919](../parity.md#L919) | `GQL-LINEAR:Query.initiative` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [920](../parity.md#L920) | `GQL-LINEAR:Query.initiatives` | 82 | BE-004, CLI-004, QA-005, SUR-001 |
| [921](../parity.md#L921) | `GQL-LINEAR:Query.initiativeToProject` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [922](../parity.md#L922) | `GQL-LINEAR:Query.initiativeToProjects` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [923](../parity.md#L923) | `GQL-LINEAR:Query.initiativeUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [924](../parity.md#L924) | `GQL-LINEAR:Query.initiativeUpdates` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [925](../parity.md#L925) | `GQL-LINEAR:Query.issue` | 74 | QA-005, SUR-001, SUR-004 |
| [926](../parity.md#L926) | `GQL-LINEAR:Query.issueLabel` | No direct match | QA-005, SUR-001, SUR-004 |
| [927](../parity.md#L927) | `GQL-LINEAR:Query.issueLabels` | No direct match | QA-005, SUR-001, SUR-004 |
| [928](../parity.md#L928) | `GQL-LINEAR:Query.issueRelation` | No direct match | QA-005, SUR-001, SUR-004 |
| [929](../parity.md#L929) | `GQL-LINEAR:Query.issueRelations` | No direct match | QA-005, SUR-001, SUR-004 |
| [930](../parity.md#L930) | `GQL-LINEAR:Query.issues` | 75 | QA-005, SUR-001, SUR-004 |
| [931](../parity.md#L931) | `GQL-LINEAR:Query.notification` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [932](../parity.md#L932) | `GQL-LINEAR:Query.notifications` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [933](../parity.md#L933) | `GQL-LINEAR:Query.organization` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [934](../parity.md#L934) | `GQL-LINEAR:Query.project` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [935](../parity.md#L935) | `GQL-LINEAR:Query.projectMilestone` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [936](../parity.md#L936) | `GQL-LINEAR:Query.projectMilestones` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [937](../parity.md#L937) | `GQL-LINEAR:Query.projectRelation` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [938](../parity.md#L938) | `GQL-LINEAR:Query.projectRelations` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [939](../parity.md#L939) | `GQL-LINEAR:Query.projects` | 77 | BE-004, CLI-004, QA-005, SUR-001 |
| [940](../parity.md#L940) | `GQL-LINEAR:Query.projectStatus` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [941](../parity.md#L941) | `GQL-LINEAR:Query.projectStatuses` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [942](../parity.md#L942) | `GQL-LINEAR:Query.projectUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [943](../parity.md#L943) | `GQL-LINEAR:Query.projectUpdates` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [944](../parity.md#L944) | `GQL-LINEAR:Query.release` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [945](../parity.md#L945) | `GQL-LINEAR:Query.releaseNote` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [946](../parity.md#L946) | `GQL-LINEAR:Query.releaseNotes` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [947](../parity.md#L947) | `GQL-LINEAR:Query.releasePipeline` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [948](../parity.md#L948) | `GQL-LINEAR:Query.releasePipelines` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [949](../parity.md#L949) | `GQL-LINEAR:Query.releases` | 83 | BE-004, CLI-004, QA-005, SUR-001 |
| [950](../parity.md#L950) | `GQL-LINEAR:Query.releaseStage` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [951](../parity.md#L951) | `GQL-LINEAR:Query.releaseStages` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [952](../parity.md#L952) | `GQL-LINEAR:Query.searchIssues` | 76 | BE-003, CLI-003, QA-005, SUR-001 |
| [953](../parity.md#L953) | `GQL-LINEAR:Query.team` | 72 | BE-001, CLI-003, QA-005, SUR-001 |
| [954](../parity.md#L954) | `GQL-LINEAR:Query.teams` | 73 | BE-001, CLI-003, QA-005, SUR-001 |
| [955](../parity.md#L955) | `GQL-LINEAR:Query.template` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [956](../parity.md#L956) | `GQL-LINEAR:Query.templates` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [957](../parity.md#L957) | `GQL-LINEAR:Query.user` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [958](../parity.md#L958) | `GQL-LINEAR:Query.users` | No direct match | BE-014, QA-004, QA-005, SUR-001 |
| [959](../parity.md#L959) | `GQL-LINEAR:Query.viewer` | 71 | BE-003, CLI-003, QA-005, SUR-001 |
| [960](../parity.md#L960) | `GQL-LINEAR:Query.webhook` | No direct match | BE-012, BE-013, QA-005, SUR-001 |
| [961](../parity.md#L961) | `GQL-LINEAR:Query.webhooks` | No direct match | BE-012, BE-013, QA-005, SUR-001 |
| [962](../parity.md#L962) | `GQL-LINEAR:Query.workflowStates` | No direct match | BE-002, CLI-003, QA-005, SUR-001 |
| [963](../parity.md#L963) | `GQL-LINEAR:Mutation.commentCreate` | No direct match | QA-005, SUR-001, SUR-004 |
| [964](../parity.md#L964) | `GQL-LINEAR:Mutation.commentDelete` | No direct match | QA-005, SUR-001, SUR-004 |
| [965](../parity.md#L965) | `GQL-LINEAR:Mutation.commentResolve` | No direct match | QA-005, SUR-001, SUR-004 |
| [966](../parity.md#L966) | `GQL-LINEAR:Mutation.commentUnresolve` | No direct match | QA-005, SUR-001, SUR-004 |
| [967](../parity.md#L967) | `GQL-LINEAR:Mutation.commentUpdate` | No direct match | QA-005, SUR-001, SUR-004 |
| [968](../parity.md#L968) | `GQL-LINEAR:Mutation.customerCreate` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [969](../parity.md#L969) | `GQL-LINEAR:Mutation.customerNeedArchive` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [970](../parity.md#L970) | `GQL-LINEAR:Mutation.customerNeedCreate` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [971](../parity.md#L971) | `GQL-LINEAR:Mutation.customerNeedDelete` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [972](../parity.md#L972) | `GQL-LINEAR:Mutation.customerNeedUnarchive` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [973](../parity.md#L973) | `GQL-LINEAR:Mutation.customerNeedUpdate` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [974](../parity.md#L974) | `GQL-LINEAR:Mutation.customerUpdate` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [975](../parity.md#L975) | `GQL-LINEAR:Mutation.initiativeCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [976](../parity.md#L976) | `GQL-LINEAR:Mutation.initiativeToProjectCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [977](../parity.md#L977) | `GQL-LINEAR:Mutation.initiativeToProjectDelete` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [978](../parity.md#L978) | `GQL-LINEAR:Mutation.initiativeToProjectUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [979](../parity.md#L979) | `GQL-LINEAR:Mutation.initiativeUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [980](../parity.md#L980) | `GQL-LINEAR:Mutation.initiativeUpdateArchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [981](../parity.md#L981) | `GQL-LINEAR:Mutation.initiativeUpdateCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [982](../parity.md#L982) | `GQL-LINEAR:Mutation.initiativeUpdateUnarchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [983](../parity.md#L983) | `GQL-LINEAR:Mutation.initiativeUpdateUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [984](../parity.md#L984) | `GQL-LINEAR:Mutation.issueArchive` | 60 | QA-005, SUR-001, SUR-004 |
| [985](../parity.md#L985) | `GQL-LINEAR:Mutation.issueCreate` | 57 | QA-005, SUR-001, SUR-004 |
| [986](../parity.md#L986) | `GQL-LINEAR:Mutation.issueDelete` | No direct match | QA-005, SUR-001, SUR-004 |
| [987](../parity.md#L987) | `GQL-LINEAR:Mutation.issueLabelCreate` | No direct match | QA-005, SUR-001, SUR-004 |
| [988](../parity.md#L988) | `GQL-LINEAR:Mutation.issueLabelRestore` | No direct match | QA-005, SUR-001, SUR-004 |
| [989](../parity.md#L989) | `GQL-LINEAR:Mutation.issueLabelRetire` | No direct match | QA-005, SUR-001, SUR-004 |
| [990](../parity.md#L990) | `GQL-LINEAR:Mutation.issueLabelUpdate` | No direct match | QA-005, SUR-001, SUR-004 |
| [991](../parity.md#L991) | `GQL-LINEAR:Mutation.issueRelationCreate` | No direct match | QA-005, SUR-001, SUR-004 |
| [992](../parity.md#L992) | `GQL-LINEAR:Mutation.issueRelationDelete` | No direct match | QA-005, SUR-001, SUR-004 |
| [993](../parity.md#L993) | `GQL-LINEAR:Mutation.issueReminder` | No direct match | QA-005, SUR-001, SUR-004 |
| [994](../parity.md#L994) | `GQL-LINEAR:Mutation.issueSubscribe` | No direct match | QA-005, SUR-001, SUR-004 |
| [995](../parity.md#L995) | `GQL-LINEAR:Mutation.issueUnarchive` | 61 | QA-005, SUR-001, SUR-004 |
| [996](../parity.md#L996) | `GQL-LINEAR:Mutation.issueUnsubscribe` | No direct match | QA-005, SUR-001, SUR-004 |
| [997](../parity.md#L997) | `GQL-LINEAR:Mutation.issueUpdate` | 59 | QA-005, SUR-001, SUR-004 |
| [998](../parity.md#L998) | `GQL-LINEAR:Mutation.notificationArchive` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [999](../parity.md#L999) | `GQL-LINEAR:Mutation.notificationArchiveAll` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1000](../parity.md#L1000) | `GQL-LINEAR:Mutation.notificationMarkReadAll` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1001](../parity.md#L1001) | `GQL-LINEAR:Mutation.notificationMarkUnreadAll` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1002](../parity.md#L1002) | `GQL-LINEAR:Mutation.notificationSnoozeAll` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1003](../parity.md#L1003) | `GQL-LINEAR:Mutation.notificationUnarchive` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1004](../parity.md#L1004) | `GQL-LINEAR:Mutation.notificationUnsnoozeAll` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1005](../parity.md#L1005) | `GQL-LINEAR:Mutation.notificationUpdate` | No direct match | BE-008, CLI-006, QA-005, SUR-001 |
| [1006](../parity.md#L1006) | `GQL-LINEAR:Mutation.projectCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1007](../parity.md#L1007) | `GQL-LINEAR:Mutation.projectUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1008](../parity.md#L1008) | `GQL-LINEAR:Mutation.projectUpdateArchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1009](../parity.md#L1009) | `GQL-LINEAR:Mutation.projectUpdateCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1010](../parity.md#L1010) | `GQL-LINEAR:Mutation.projectUpdateDelete` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1011](../parity.md#L1011) | `GQL-LINEAR:Mutation.projectUpdateUnarchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1012](../parity.md#L1012) | `GQL-LINEAR:Mutation.projectUpdateUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1013](../parity.md#L1013) | `GQL-LINEAR:Mutation.releaseArchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1014](../parity.md#L1014) | `GQL-LINEAR:Mutation.releaseComplete` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1015](../parity.md#L1015) | `GQL-LINEAR:Mutation.releaseCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1016](../parity.md#L1016) | `GQL-LINEAR:Mutation.releaseNoteCreate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1017](../parity.md#L1017) | `GQL-LINEAR:Mutation.releaseNoteUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1018](../parity.md#L1018) | `GQL-LINEAR:Mutation.releaseUnarchive` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1019](../parity.md#L1019) | `GQL-LINEAR:Mutation.releaseUpdate` | No direct match | BE-004, CLI-004, QA-005, SUR-001 |
| [1020](../parity.md#L1020) | `GQL-LINEAR:Mutation.webhookCreate` | No direct match | BE-012, BE-013, QA-005, SUR-001 |
| [1021](../parity.md#L1021) | `GQL-LINEAR:Mutation.webhookDelete` | No direct match | BE-012, BE-013, QA-005, SUR-001 |
| [1022](../parity.md#L1022) | `GQL-LINEAR:Mutation.webhookRotateSecret` | No direct match | BE-012, BE-013, QA-005, SUR-001 |
| [1023](../parity.md#L1023) | `GQL-LINEAR:Mutation.webhookUpdate` | No direct match | BE-012, BE-013, QA-005, SUR-001 |

</details>

<details>
<summary>Documentation census at intake</summary>

The following sources were read from the working tree. Line counts for the two replaced outputs refer to the previous versions. Historical status labels were treated as claims to check.

| Document | Lines |
|---|---:|
| `.agents/skills/verk/SKILL.md` | 45 |
| `.agents/skills/verk/references/development.md` | 64 |
| `.agents/skills/verk/references/domain-model.md` | 50 |
| `.agents/skills/verk/references/mcp-operations.md` | 135 |
| `.github/ISSUE_TEMPLATE/bug_report.md` | 17 |
| `.github/ISSUE_TEMPLATE/docs_issue.md` | 11 |
| `.github/ISSUE_TEMPLATE/feature_request.md` | 11 |
| `.github/PULL_REQUEST_TEMPLATE.md` | 15 |
| `.kilo/plans/1798207940609-complete-phases-4-7.md` | 213 |
| `AGENTS.md` | 39 |
| `CHANGELOG.md` | 388 |
| `CODE_OF_CONDUCT.md` | 123 |
| `CONTRIBUTING.md` | 31 |
| `README.md` | 91 |
| `SECURITY.md` | 37 |
| `crates/services/tests/fixtures/linear/README.md` | 32 |
| `docs/README.md` | 81 |
| `docs/accessibility.md` | 60 |
| `docs/agent-quickstart.md` | 119 |
| `docs/architecture.md` | 252 |
| `docs/data-model.md` | 157 |
| `docs/decisions/0001-vercel-neon-only-no-docker.md` | 36 |
| `docs/decisions/0002-pwa-only-no-native-shells.md` | 27 |
| `docs/decisions/0003-additive-migrations.md` | 32 |
| `docs/decisions/0004-domain-events-then-handlers.md` | 41 |
| `docs/decisions/0005-workflow-status-vs-coarse-status.md` | 36 |
| `docs/decisions/0006-optional-external-collaboration.md` | 31 |
| `docs/decisions/0007-mcp-idempotency-and-runs.md` | 33 |
| `docs/decisions/0008-one-services-layer.md` | 32 |
| `docs/decisions/0009-offline-outbox-supersession.md` | 36 |
| `docs/decisions/0010-staged-rollout-flags.md` | 32 |
| `docs/decisions/0011-staged-surfaces-ga-opt-out-flags.md` | 42 |
| `docs/decisions/0012-mcp-two-protocol-eras.md` | 41 |
| `docs/decisions/0013-agent-surface-contract.md` | 57 |
| `docs/decisions/0014-optional-container-packaging.md` | 61 |
| `docs/decisions/0015-object-storage-is-a-driver.md` | 50 |
| `docs/decisions/0016-the-database-is-never-seeded.md` | 55 |
| `docs/decisions/0017-linear-drop-in-parity.md` | 42 |
| `docs/decisions/0018-workflow-state-at-the-boundary.md` | 58 |
| `docs/decisions/0019-mcp-oauth-dynamic-registration.md` | 54 |
| `docs/decisions/0020-linear-shaped-graphql-schema.md` | 47 |
| `docs/decisions/0021-workspace-credentials.md` | 35 |
| `docs/decisions/0022-imports-keep-source-identifiers.md` | 53 |
| `docs/decisions/0023-linear-keymap-default.md` | 34 |
| `docs/decisions/0024-canonical-linear-urls.md` | 32 |
| `docs/decisions/0025-virtualised-issue-list.md` | 28 |
| `docs/decisions/0026-installed-clients-beside-the-pwa.md` | 52 |
| `docs/decisions/0027-asks-reviews-and-agents-in-scope.md` | 54 |
| `docs/decisions/0028-rust-desktop-rewrite.md` | 65 |
| `docs/decisions/README.md` | 64 |
| `docs/deployment.md` | 108 |
| `docs/desktop-plan.md` | 162 |
| `docs/desktop-user-guide.md` | 70 |
| `docs/docker.md` | 273 |
| `docs/environments.md` | 97 |
| `docs/i18n.md` | 43 |
| `docs/integrations/email-intake.md` | 21 |
| `docs/integrations/github-gitlab.md` | 33 |
| `docs/integrations/saml-scim.md` | 35 |
| `docs/integrations/sentry.md` | 24 |
| `docs/integrations/slack.md` | 43 |
| `docs/knowledge-phases-agents.md` | 156 |
| `docs/linear-change-register.md` | 335 |
| `docs/linear-dropin-plan.md` | 226 |
| `docs/linear-master-plan.md` | 1301 |
| `docs/linear-parity-matrix.md` | 146 |
| `docs/linear-parity-report.md` | 132 |
| `docs/linear-remaining-development.md` | 975 |
| `docs/linear-remaining-tasks.md` | 1051 |
| `docs/linear-remaining-work.csv` | 496 |
| `docs/linear-replacement-plan.md` | 310 |
| `docs/linear-task-list.md` | 942 |
| `docs/local-database.md` | 55 |
| `docs/mcp.md` | 271 |
| `docs/migrations.md` | 49 |
| `docs/parity.md` | 1023 |
| `docs/performance.md` | 50 |
| `docs/process/README.md` | 17 |
| `docs/process/final-audit-report.md` | 352 |
| `docs/process/ga-checklist.md` | 41 |
| `docs/process/knowledge-closure-history.md` | 127 |
| `docs/process/launch-readiness-2026-12-17.md` | 84 |
| `docs/process/live-qa-log.md` | 117 |
| `docs/process/plans/2026-11-13-verk-remaining-linear-features.md` | 168 |
| `docs/process/roadmap-completion.md` | 32 |
| `docs/process/ship-plan.md` | 864 |
| `docs/process/ship-report.md` | 3537 |
| `docs/process/vision.md` | 88 |
| `docs/reference/error-codes.md` | 41 |
| `docs/reference/rate-limits.md` | 44 |
| `docs/runbooks/backup-restore.md` | 102 |
| `docs/runbooks/desktop-cutover.md` | 30 |
| `docs/runbooks/incident-response.md` | 55 |
| `docs/runbooks/macos-signing.md` | 28 |
| `docs/runbooks/secret-rotation.md` | 90 |
| `docs/runbooks/windows-signing.md` | 20 |
| `docs/slack-app-manifest.json` | 58 |
| `docs/status/IMPLEMENTATION_PLAN.md` | 1230 |
| `docs/status/PROJECT_STATUS_REPORT.md` | 281 |
| `docs/status/RELEASE_READINESS.md` | 7 |
| `docs/status/audit-scope.json` | 43 |
| `docs/status/evidence/accessibility.md` | 7 |
| `docs/status/evidence/catalog.json` | 7 |
| `docs/status/evidence/catalog.schema.json` | 58 |
| `docs/status/evidence/hardening.md` | 19 |
| `docs/status/evidence/installer-smoke.md` | 5 |
| `docs/status/implementation-plan.json` | 2836 |
| `docs/status/parity-ledger.json` | 15104 |
| `docs/status/parity-mapping.json` | 34 |
| `docs/status/project-status.json` | 600 |
| `docs/testing.md` | 123 |
| `docs/troubleshooting.md` | 86 |
| `docs/webhooks.md` | 185 |
| `extensions/vscode/README.md` | 40 |
| `sdk/README.md` | 53 |

</details>
