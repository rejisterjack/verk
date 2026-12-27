# Verk development implementation plan

**136 planned tasks · 98 open features · 8 inferred cross-cutting gaps**<br>
Source snapshot `f1846d64f7b343778f41d6182984ab5a913983ea` · 27 December 2026 · [Importable task array](implementation-plan.json) · [Status report](PROJECT_STATUS_REPORT.md) · [Feature audit](project-status.json)

[Summary](#summary) · [Audit corrections](#audit-corrections) · [Verification commands](#verification-commands) · [Phase plan](#phase-plan) · [Master ordered task list](#master-ordered-task-list) · [Parallel tracks](#parallel-tracks) · [Coverage](#coverage) · [Assumptions and risks](#assumptions-and-risks)

## Summary

See [working-tree development progress](IMPLEMENTATION_PROGRESS.md) for changes after the source snapshot and remaining development. The task statuses below reflect the original audit.

Start with **T001** (broken browser regression in `ui/e2e/workspace.spec.ts:28,99` caused by raw `http://localhost` fallback links on `/login` and `/account`). **T003** (`.data` provenance & package input inspection) can start in parallel. The critical release decisions are **T112** for solo desktop, **T116** for organizations and **T136** for enterprise certification. Every task below remains planned.

The freshly verified `f1846d6` audit contains **84 Partial, 8 Pending and 6 Broken** features (**98 open features** total). The plan excludes **126 Done** and **5 Unknown** ratings from the open feature count, covers all **8 inferred cross-cutting areas** in report §7, and reconciles all **18 scope annotations (`G01`–`G18`)**. All 136 task slots (`T001`–`T136`) are preserved to keep `scripts/read-plan.test.ts` and `scripts/legacy-plan-links.json` green without modifying source code; slots whose `16773e3` work shipped in `f1846d6` have been re-scoped to verified remaining gaps, and all file actions and migration numbers (`0008_`–`0012_`) have been verified against disk.

### Effort by phase

| Delivery phase | Task range | Tasks | S | M | L | Open features covered |
| --- | --- | --- | --- | --- | --- | --- |
| [Phase 1 · Foundations, CI and reference parity](#p1) | T001–T012 | 12 | 2 | 5 | 5 | F217, F185, F002, F004, F186, F009, F010, F011, F187 |
| [Phase 2 · Technical validation](#p2) | T013–T021 | 9 | 1 | 7 | 1 | F016, F209, F217, F018, F021, F015, F020 |
| [Phase 3 · Database, authentication and security](#p3) | T022–T034 | 13 | 2 | 6 | 5 | F024, F169, F054, F044, F191, F105, F217, F188, F189, F190, F110 |
| [Phase 4 · Backend and API completion](#p4) | T035–T068 | 34 | 1 | 12 | 21 | F099, F094, F208, F054, F219, F131, F132, F136, F044, F213, F121, F199, F134, F110, F133, F114, F105, F107, F206, F207, F210, F211, F212, F123, F192, F124, F193, F194, F125, F195, F196, F116, F120, F198, F004, F009, F185, F159 |
| [Phase 5 · Desktop UX, SDK and extensions](#p5) | T069–T096 | 28 | 1 | 19 | 8 | F146, F215, F219, F217, F136, F018, F159, F197, F071, F200, F074, F201, F084, F205, F075, F202, F203, F094, F211, F208, F099, F209, F105, F204, F206, F207, F210, F212, F114, F213, F123, F124, F125, F143, F150, F154, F155, F182 |
| [Phase 6 · Reliability and quality assurance](#p6) | T097–T103 | 7 | 0 | 2 | 5 | F167, F161, F169, F166, F170, F217, F171, F226 |
| [Phase 7 · Final solo desktop release](#p7) | T104–T112 | 9 | 0 | 4 | 5 | F173, F185, F184, F177, F178, F179, F174, F176 |
| [Phase 8 · Organizations and enterprise controls](#p8) | T113–T116 | 4 | 0 | 2 | 2 | F216, F134, F016, F018, F099, F114, F131, F136, F167 |
| [L8 · Asks, Reviews and integrations](#pL8) | T117–T124 | 8 | 0 | 2 | 6 | F219, F220, F221, F214 |
| [L9 · AI and agent workflows](#pL9) | T125–T130 | 6 | 0 | 1 | 5 | F222, F223, F224, F225 |
| [L10 · Platform qualification](#pL10) | T131–T132 | 2 | 1 | 1 | 0 | F227, F226 |
| [L11 · Final enterprise certification](#pL11) | T133–T136 | 4 | 0 | 1 | 3 | F229, F228 |
| **Total** | T001–T136 | 136 | 8 | 62 | 66 | **98 unique open features** |

### Effort by primary app or package

| Owner | Tasks | S | M | L |
| --- | --- | --- | --- | --- |
| Services | 43 | 0 | 15 | 28 |
| UI | 32 | 4 | 17 | 11 |
| QA | 17 | 0 | 8 | 9 |
| Server | 14 | 2 | 5 | 7 |
| CI | 11 | 1 | 5 | 5 |
| Desktop | 6 | 0 | 3 | 3 |
| DB | 5 | 0 | 3 | 2 |
| CLI | 2 | 0 | 2 | 0 |
| SDK | 2 | 0 | 1 | 1 |
| Docs | 2 | 1 | 1 | 0 |
| Domain | 1 | 0 | 1 | 0 |
| Extension | 1 | 0 | 1 | 0 |
| **Total** | **136** | **8** | **62** | **66** |

S means a bounded change or focused test, M spans a component and its contract, and L spans multiple layers, data migration or external qualification. Sizes include the listed tests. The primary owner counts each task once. The file groups identify every participating package. Feature links overlap across owners and phases.

### Work touching each package

| Package or area | Tasks touching it | Distinct files | Create | Existing |
| --- | --- | --- | --- | --- |
| Scripts | 28 | 25 | 18 | 7 |
| CI | 13 | 3 | 0 | 3 |
| Docs | 22 | 20 | 0 | 20 |
| Server | 64 | 39 | 3 | 36 |
| UI | 50 | 55 | 13 | 42 |
| Services | 61 | 54 | 7 | 47 |
| SDK | 6 | 10 | 1 | 9 |
| CLI | 4 | 2 | 0 | 2 |
| DB | 10 | 11 | 6 | 5 |
| Workspace | 3 | 2 | 0 | 2 |
| Desktop | 11 | 4 | 0 | 4 |
| Domain | 1 | 1 | 0 | 1 |
| Extension | 1 | 3 | 0 | 3 |
| Site | 1 | 1 | 0 | 1 |

## Audit corrections

Spot-checking the `16773e3` plan against HEAD `f1846d6` and the updated status audit (`docs/status/PROJECT_STATUS_REPORT.md` & `docs/status/project-status.json`) identified the following concrete corrections:

| Finding | Evidence from HEAD `f1846d6` | Planning consequence |
| --- | --- | --- |
| 8 previously open features are now Done | `F012`, `F017` (`collab.rs` + `ui/e2e/knowledge.spec.ts:20`), `F037` (`delivery.rs` + `password-reset.spec.ts`), `F053` (`middleware.rs` + `hardening.rs`), `F055` (`secrets.rs` Windows cold-process vault test passed), `F062` (`WorkspaceDirectory.tsx` + `directory.spec.ts`), `F080` (`jobs_contract.rs`), `F103` (`inbound_and_mcp.rs` + `WorkspaceExtrasPages.test.tsx`) | Removed all Done `F` links from `implementation-plan.json` and re-scoped those task slots to remaining open gaps (cross-OS vault, release CSP, HTTPS mail relay, Ask throttling, multi-workspace directory policies, interrupted collab trials) while preserving `T001`–`T136` for `scripts/read-plan.test.ts`. |
| Live Playwright regression on `F217` (Broken) | `ui/e2e/workspace.spec.ts:28,99` fail because `AuthPages.tsx:252` and `AccountPasskeys.tsx:53` display raw `http://localhost:23819/...` URLs | Promoted to **T001** (Phase 1 first task) so the browser suite turns green immediately. |
| Migrations `0003`–`0007` already exist | `crates/db/migrations/` contains `0003_document_collaboration.sql`, `0004_reset_delivery.sql`, `0005_grant_and_search_constraints.sql`, `0006_auth_ceremonies.sql`, `0007_workspace_membership.sql` | Renumbered all new additive migrations to **`0008_effects_and_source_map.sql`** (T026), **`0009_workspace_hierarchy.sql`** (T031), **`0010_portals_reviews_extensions.sql`** (T117), **`0011_agent_runs.sql`** (T125), **`0012_entitlements.sql`** (T133). Removed redundant `0003_identity_collaboration.sql` from T013. |
| 9 files previously marked `create` already exist | `scripts/read-plan.mts`, `scripts/read-plan.test.ts`, `scripts/legacy-plan-links.json`, `scripts/evidence.test.ts`, `scripts/package-inputs.test.ts`, `scripts/compare-schema.mts`, `scripts/installer-matrix.test.ts`, `crates/services/src/delivery.rs`, `ui/e2e/passkeys.spec.ts`, `ui/e2e/password-reset.spec.ts` | Corrected every existing file action from `create` to `modify`. Verified zero `create`-on-existing and zero invalid `modify`-on-missing across all 136 tasks. |
| `saml-rs` & `openidconnect` declared but unused | `crates/services/Cargo.toml:38-39` declares both crates, but `crates/services/src/federated_auth.rs` still uses manual XML/HMAC checks | T018 and T040 replace the custom parsers/callbacks with the already-declared `saml-rs` and `openidconnect` crates (no new Cargo dependency needed). |
| SCIM Group contract divergences (`F134` Partial) | `Team.scimGroupRoles` exists only in `0001_initial.sql:237`; `scim.rs:93-119` creates an ownerless `Team` on `POST /Groups`; `phase4_completion.rs:1679-1696` deletes the `Team` row on `DELETE /Groups/{id}` instead of emptying membership (`docs/integrations/saml-scim.md:9-13`) | T044 explicitly closes `scimGroupRoles`, link-existing `POST`, empty-not-delete `DELETE`, and SCIM audit logging (`F110`). |
| Native desktop tests now verified on Windows | `cargo check -p verk-desktop` and `cargo test -p verk-desktop` pass (10/10: 2 lib + 8 `native_contract`) | Packaged WebView trials, macOS/Linux signing, and clean-OS installer runs remain open under Phase 6–7 (`T102`–`T112`). |
| Legacy plan format | `scripts/check-status-plan-coverage.mts:21-26,99-117` and `scripts/check-release-readiness.mts:35-37,93-99` | The readers require an object with tasks, completion state and old links. T001 must support array validation alongside preserved historical coverage. The new array alone cannot authorize publication. |
| The comparison tag resolves | `git rev-parse v0.1.0-reference^{}` returned `aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e` | The older unavailable-tag annotation describes another checkout. T004 still needs a reproducible runtime. |
| Evidence is stale | `bun scripts/generate-parity-ledger.mts --check` failed at `scripts/generate-parity-ledger.mts:178` with 774e04d versus 16773e3. | T002 and T105 require fresh, independent evidence. The 745 verified and 207 replaced ledger labels are historical claims. |
| DTO export and protocol tests exist | `crates/cli/src/main.rs:157-179,252-308` and `scripts/check-contract-drift.mts:81-106` | G03 and G04 require broader coverage. T011 and T068 extend existing extraction and snapshot checks. |
| Jobs have dispatch branches | `crates/services/src/jobs.rs:531-691,967-1056` | G05 needs per-effect crash tests and scoped scheduling. T027 and T041 avoid recreating handlers. |
| UI and editor tests already exist | `ui/package.json:6-15`, `extensions/vscode/extension.js:50-76` and `extensions/vscode/extension.test.js` | G06 and G08 become integration and regression work. Reuse SecretStorage and existing suites. |
| Share links, templates and favorites already have operations | `crates/server/src/route_catalog.rs:192-193,205-208` and `crates/server/src/rest.rs:926-956` | Exercise current routes in T035, T066 and T079. Add only missing authorization, tab persistence and clients. |
| A window-aware flow function exists | `crates/services/src/reporting.rs:591` and `crates/server/src/rest.rs:1476-1482` | T048 passes the selected dates through the HTTP handler and adds risk details. |
| Account and Ask wire shapes disagree | `crates/services/src/oauth_and_privacy.rs:530-535`, `crates/server/src/rest_wave2.rs:217`, `crates/server/src/rest_inbound.rs:246-259` and `ui/src/pages/WorkspaceExtrasPages.tsx:86-103,220-236` | Repair delivery and use newPassword. Submit email and consume issueId and number. T028–T029, T037, T071. |
| Initiative SQL references absent columns | `crates/db/migrations/0001_initial.sql:357-374` and `crates/services/src/phase4_completion.rs:605-643` | T036 aligns mutations with health and targetDate. T084 reuses the same fix. |
| Workspace membership is insufficient for restricted reads | `crates/services/src/phase4_completion.rs:950-1027` and `crates/server/src/collab.rs:154-156` | T015 and T035 enforce resource checks and surface failed saves before adding more clients. |
| Updater integration exists but can fall back | `crates/desktop/Cargo.toml:34`, `ui/src/components/AppUpdater.tsx:139-143,203-227` and `.github/workflows/release-desktop.yml:252-299` | T104 closes fallback installation and requires signed metadata. Printing the smoke matrix does not qualify a package. |
| Additional service endpoints identified | `crates/server/src/route_catalog.rs:298-300` and `crates/server/src/rest_extra.rs` | Include the proposal and dashboard handler file in T046, T053 and T067. The final inventory contains 182 existing paths and 48 prospective creates. |
| External dependency citations | `Cargo.toml:35` and `crates/services/Cargo.toml:17` select keyring. The two keyring-3.6.3 source citations in F055 refer to the Cargo cache. | Treat those cached sources as evidence only. T023 changes dependency selection in the workspace and tests the persistent backend. |

## Verification commands

Run the commands from the repository root. Each task inherits **Core** plus the listed V codes. The JSON repeats every command literally. The scenario checklist names the tests to add or extend in the listed files. Keep raw results under the candidate’s CI artifacts, redact secrets and label missing provider, hardware or signing access as blocked. No command in this section indicates that a future change has passed.

| Core check | Required command |
| --- | --- |
| Format | `cargo fmt --all -- --check` |
| Lint Rust | `cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings` |
| Test Rust | `cargo test --workspace --exclude verk-desktop` |
| Build CLI | `cargo build -p verk-cli` |
| Check native host | `cargo check -p verk-desktop` |
| Lint UI | `bun run --cwd ui lint` |
| Typecheck UI | `bun run --cwd ui typecheck` |
| Build UI | `bun --cwd ui build` |
| Test UI | `bun run --cwd ui test` |
| Validate plan coverage | `bun run check:status-plan` |

| Additional gate | Required command |
| --- | --- |
| V01 | `bun test scripts/read-plan.test.ts` |
| V02 | `bun test scripts/evidence.test.ts` |
| V03 | `bun test scripts/package-inputs.test.ts` |
| V04 | `bun test scripts/reference-environment.test.ts` |
| V05 | `bun test scripts/extract-reference.test.ts` |
| V06 | `bun test scripts/consumer-inventory.test.ts` |
| V07 | `bun run --cwd ui test:e2e` |
| V08 | `bun run --cwd sdk typecheck` |
| V09 | `bun run --cwd sdk test` |
| V10 | `cargo run -p verk-cli -- export-types --check` |
| V11 | `cargo test -p verk-desktop` |
| V12 | `bun run --cwd extensions/vscode test` |
| V13 | `bun test scripts/operator-examples.test.ts` |
| V14 | `node --check site/app.js` |
| V15 | `bun run --cwd ui test:a11y` |
| V16 | `bun test scripts/installer-matrix.test.ts` |
| V17 | `bun run build:desktop` |
| V18 | `bun run contracts:check` |
| V19 | `bun scripts/generate-parity-ledger.mts --check` |
| V20 | `bun test scripts/publication.test.ts` |
| V21 | `bun run release:check` |

Use installed native prerequisites on the platform matrix. Run package builds and release checks in isolated CI with a clean candidate. Core coverage initially fails on the new array until T001 lands. T003 and isolated reference preparation may proceed independently, with the final Core check at integration. Validate intentionally invalid fixtures inside test runners so the runner itself exits successfully. Release readiness must reject missing evidence even while ordinary development checks pass.

## Phase plan

Read each task in order from the prerequisite IDs through the two implementation steps and acceptance checklist. File actions refer to the start of that task. A future file is created once and later changes identify its creating task. F numbers retain the audit order, G numbers refer to the scope catalog and I numbers identify the inferred gaps in report §7. See the [coverage tables](#coverage) for the exact mappings.

<a id="p1"></a>

### Phase 1 — Foundations, CI and reference parity

Make the plan readable by CI, isolate reference data and establish repeatable comparisons. Evidence must identify the tested revision, the reference and the observed behavior.

#### Plan readers and evidence integrity

<a id="t001"></a>

##### T001 · Fix raw localhost fallback copy breaking Playwright auth and account journeys

**UI** · fix · **S** · No prerequisites<br>
F217 Broken · G01 · I4 inferred Testing

- **UI** — Modify `ui/src/pages/AuthPages.tsx`, `ui/src/components/AccountPasskeys.tsx`, `ui/e2e/workspace.spec.ts`

1. Replace the visible raw `http://localhost:23819/...` URLs rendered in passkey fallback prompts on `/login` (`AuthPages.tsx:252`) and `/account` (`AccountPasskeys.tsx:53`) with descriptive product link text while keeping the `localhost` `href`.
2. Re-run the full Playwright browser suite (`ui/e2e/workspace.spec.ts:28,99` and all 25 tests) to restore a green browser baseline before starting feature work.

**Acceptance**

- [ ] No raw `localhost`, `127.0.0.1`, `SQLite`, `Rust`, `Tauri`, `FTS5` or `RFC 6238` strings appear in `/login` or `/account` body text.
- [ ] Passkey fallback links retain valid `localhost` destinations.
- [ ] All 25 Playwright browser tests pass on installed Chrome.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t002"></a>

##### T002 · Bind contract, status and release evidence to an immutable candidate

**CI** · fix · **L** · Depends on T001<br>
F185 Broken · G18 · I5 inferred CI/CD

- **Scripts** — Modify `scripts/read-plan.mts`, `scripts/read-plan.test.ts`, `scripts/check-status-plan-coverage.mts`, `scripts/generate-parity-ledger.mts`, `scripts/check-contract-drift.mts`, `scripts/check-release-readiness.mts`, `scripts/evidence.mts`, `scripts/evidence.test.ts`
- **CI** — Modify `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml`

1. Separate deterministic schema and inventory checks from candidate evidence validation. Key candidate evidence by the tested commit, workflow run and artifact digest.
2. Fetch the signed result in a separate verification job. Reject stale `774e04d` catalog entries, missing signatures, untrusted keys and mismatched row IDs before promotion.

**Acceptance**

- [ ] Resolve a signed CI artifact by source SHA and digest.
- [ ] Reject stale `774e04d` catalog entries, missing, untrusted and mismatched results.
- [ ] Local checks never promote unverified rows.
- [ ] Pass [the required checks](#verification-commands) **Core + V02**.

#### Repository hygiene and isolated reference

<a id="t003"></a>

##### T003 · Audit tracked `.data` provenance and enforce clean package inputs on every build

**CI** · infra · **S** · No prerequisites<br>
I8 inferred Repository hygiene

- **Scripts** — Modify `scripts/package-inputs.mts`, `scripts/package-inputs.test.ts`, `scripts/verify-desktop-artifacts.mts`
- **CI** — Modify `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml`
- **Docs** — Modify `docs/status/RELEASE_READINESS.md`

1. Inventory tracked data paths by name and ownership. Record a disposition without opening personal data or removing tracked content.
2. Allowlist distribution inputs, inspect packaged paths and reject database files, WAL sidecars, private environment files and credentials.

**Acceptance**

- [ ] Record owner disposition for .data.
- [ ] A synthetic database or secret in any bundle fails inspection without printing its content.
- [ ] Pass [the required checks](#verification-commands) **Core + V03**.

<a id="t004"></a>

##### T004 · Reproduce the tagged application in an isolated test environment

**QA** · infra · **M** · Depends on T003<br>
F002 Partial

- **Scripts** — Modify `scripts/capture-reference-issue.mts` · Create `scripts/reference-environment.mts`, `scripts/reference-environment.test.ts`
- **Docs** — Modify `docs/status/DEVELOPMENT.md`

1. Resolve the tag to the audited commit and start that revision with its own ephemeral database, isolated credentials and network boundary.
2. Drive registration and a health probe, record tool versions and tear down only that run’s resources. Repeat from a clean instance.

**Acceptance**

- [ ] Resolve aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e.
- [ ] Two clean starts complete login and teardown without contacting production or seeding the desktop database.
- [ ] Pass [the required checks](#verification-commands) **Core + V04**.

#### Inventory and authenticated comparisons

<a id="t005"></a>

##### T005 · Extract and reconcile all 952 legacy contracts from the tag

**CI** · chore · **L** · Depends on T004<br>
F004 Partial · G17

- **Scripts** — Modify `scripts/generate-parity-ledger.mts` · Create `scripts/extract-reference.mts`, `scripts/extract-reference.test.ts`
- **Docs** — Modify `docs/parity.md`, `docs/status/parity-mapping.json`, `docs/status/parity-ledger.json`

1. Extract routes, actions, pages, tools, jobs, events and both schemas directly from the pinned tree. Normalize route parameters without collapsing different methods or callers.
2. Join stable IDs to the existing scope and MCP policy annotations. Diff the generated ledger against the inventory and require review for each addition, deletion or collision.

**Acceptance**

- [ ] Two runs yield identical row IDs and both schemas.
- [ ] Report additions and removals, preserve reviewed permissions and track 908 solo and 44 organization rows.
- [ ] Pass [the required checks](#verification-commands) **Core + V05**.

<a id="t006"></a>

##### T006 · Inventory authorized workspaces, clients and environment boundaries

**QA** · chore · **M** · Depends on T004<br>
F186 Partial

- **Scripts** — Modify `scripts/capture-reference-issue.mts` · Create `scripts/consumer-inventory.test.ts`
- **Docs** — Modify `docs/status/DEVELOPMENT.md`

1. Record authorized consumers by pseudonymous workspace, protocol, version, scope and owner. Keep secret material outside all fixtures.
2. Separate historical, synthetic and authorized read-only targets. Assert that live capture rejects writes and produces only sanitized counts and visual metadata.

**Acceptance**

- [ ] List every consenting consumer, credential scope and fixture owner.
- [ ] Deny production mutation and redact identifiers.
- [ ] Missing authorization blocks live capture.
- [ ] Pass [the required checks](#verification-commands) **Core + V06**.

<a id="t007"></a>

##### T007 · Run identical authenticated HTTP, GraphQL, MCP and browser journeys against both targets

**QA** · test · **L** · Depends on T002, T005, T006<br>
F009 Partial

- **Server** — Modify `crates/server/tests/surface_parity.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/mcp_contract.rs`
- **UI** — Modify `ui/e2e/conformance.spec.ts`, `ui/playwright.config.ts`
- **Scripts** — Create `scripts/compare-targets.mts`

1. Implement target adapters for session creation, credentials, base URLs and deterministic fixture setup. Share the same scenario definitions across adapters.
2. Compare payloads, state transitions and client-visible results. Normalize generated IDs and clocks with a reversible mapping and keep permission errors visible.

**Acceptance**

- [ ] Separate adapters register test users, normalize only unstable values and flag a deliberately changed response, role denial or cursor.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### HTTP, visual and importer fixtures

<a id="t008"></a>

##### T008 · Record sanitized HTTP fixtures for all 307 reference routes

**QA** · test · **L** · Depends on T007<br>
F010 Partial

- **Server** — Modify `crates/server/tests/surface_parity.rs`
- **Scripts** — Modify `scripts/capture-reference-issue.mts` · Create `scripts/capture-http.mts`
- **Docs** — Modify `docs/status/reference/issue.json`

1. Enumerate method and path pairs from the extractor. Capture representative success, denied, invalid and concurrent requests on the isolated reference.
2. Strip secrets, substitute stable identities and replay the cases against the candidate. Retain a diff by ledger row and distinguish intentional replacements.

**Acceptance**

- [ ] Replay each applicable success, invalid input, denial and stale-write case.
- [ ] Preserve response shape, status and side effects.
- [ ] Fail if secrets survive.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t009"></a>

##### T009 · Capture all 99 reference pages in both themes

**QA** · test · **L** · Depends on T007<br>
F011 Pending

- **UI** — Modify `ui/playwright.config.ts`, `ui/e2e/accessibility.spec.ts` · Create `ui/e2e/reference-pages.spec.ts`

1. Bind each page ID to its required fixture, role and final URL. Freeze fonts, locale, viewport, motion and clock before capture.
2. Save light and dark reference artifacts keyed by page ID and revision. Fail on a missing asset, wrong destination or unexpected blank state.

**Acceptance**

- [ ] Retain exactly 198 labeled images per viewport with fixed time, fonts and data.
- [ ] Reject missing pages, login redirects and unreviewed masks.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t010"></a>

##### T010 · Validate seven Linear source selections with read-only canaries

**QA** · test · **M** · Depends on T006, T007<br>
F187 Partial

- **Services** — Modify `crates/services/src/import_export/issues.graphql`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/linear_contract.rs`
- **SDK** — Modify `sdk/linear-documents.test.ts`

1. Recover the seven selections from the pinned source, validate variables and fragments against the schema and repair inconsistent fields.
2. Use the authorized read-only adapter to traverse cursors. Retain counts and scope errors independently for each selection. Never log credentials or returned records.

**Acceptance**

- [ ] Validate each query against the pinned schema, then record paginated authorized results with no mutations.
- [ ] Reject malformed selections and scope loss.
- [ ] Pass [the required checks](#verification-commands) **Core + V08 + V09 + V10**.

#### Contract drift and test infrastructure

<a id="t011"></a>

##### T011 · Enforce router, OpenAPI, DTO and protocol inventory drift checks

**CI** · infra · **M** · Depends on T002, T005<br>
F185 Broken · G02 · G03 · G04 · I5 inferred CI/CD

- **Server** — Modify `crates/server/src/openapi.rs`, `crates/server/tests/openapi_contract.rs`, `crates/server/tests/route_catalog.rs`
- **CLI** — Modify `crates/cli/tests/export_types.rs`
- **Scripts** — Modify `scripts/check-contract-drift.mts`
- **CI** — Modify `.github/workflows/desktop.yml`

1. Compare registered methods, parameters and DTO exports with OpenAPI and the two generated type files. Snapshot both protocol inventories.
2. Run generation in scratch space in CI. Show exact added and removed operations and refuse unreviewed drift without overwriting tracked snapshots.

**Acceptance**

- [ ] An omitted operation, changed DTO or snapshot difference breaks CI.
- [ ] Exported UI and SDK types agree with the CLI.
- [ ] Pass [the required checks](#verification-commands) **Core + V10**.

<a id="t012"></a>

##### T012 · Exercise real migrated databases and browser failure paths in CI

**QA** · test · **M** · Depends on T003, T007, T011<br>
I4 inferred Testing · G06

- **Server** — Modify `crates/server/tests/surface_parity.rs`
- **UI** — Modify `ui/e2e/helpers.ts`, `ui/e2e/conformance.spec.ts`
- **CI** — Modify `.github/workflows/desktop.yml`

1. Run the existing HTTP and browser suites on isolated databases initialized through production migrations. Build fixture records through public registration and domain operations.
2. Add deliberate missing-column, policy-denial and network-failure controls. Attach sanitized browser traces and query failures to the CI run.

**Acceptance**

- [ ] The harness detects a deliberately missing column, denied mutation and injected transport error.
- [ ] No negative control fails silently.
- [ ] Retain redacted Vitest and Playwright results.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="p2"></a>

### Phase 2 — Technical validation

Resolve the highest-risk identity and collaboration failures first. Establish reproducible large-workspace measurements and a first visual baseline before expanding the client.

#### Authentication and collaborative data

<a id="t013"></a>

##### T013 · Add one-use browser handoff tokens for WebView and non-localhost passkeys

**Services** · feature · **M** · Depends on T012<br>
F016 Partial · I1 inferred Auth

- **Services** — Modify `crates/services/src/passkeys.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/src/route_catalog.rs`, `crates/server/tests/phase4_completion_contract.rs`

1. Reuse the existing `AuthCeremony` table (`0006_auth_ceremonies.sql`) to issue and consume single-use loopback handoff tokens when WebView or `127.0.0.1` origins cannot invoke `PublicKeyCredential` directly.
2. Reject replayed, expired or cross-origin handoff tokens while preserving existing `webauthn-rs` registration and authentication checks.

**Acceptance**

- [ ] Issue and consume single-use handoff tokens over loopback without leaking credentials or permitting replay.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t014"></a>

##### T014 · Wire native WebView passkey handoff and physical authenticator verification

**Desktop** · feature · **M** · Depends on T013<br>
F016 Partial · I1 inferred Auth

- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/lib/passkeys.ts`

1. Launch the trusted loopback browser handoff from the installed Tauri WebView when WebAuthn is unsupported and return focus via the `verk://` callback.
2. Exercise physical authenticator registration and sign-in on installed Windows, macOS and Linux WebViews.

**Acceptance**

- [ ] Unsupported WebViews complete passkey login via trusted browser handoff and return via `verk://`.
- [ ] Retain physical authenticator evidence.
- [ ] Pass [the required checks](#verification-commands) **Core + V11**.

<a id="t015"></a>

##### T015 · Qualify interrupted collaborative writes, offline reconnect and mid-edit revocation

**Services** · test · **M** · Depends on T013<br>
F209 Partial · I2 inferred Authorization and security

- **DB** — Modify `crates/db/src/triggers.rs`
- **Services** — Modify `crates/services/src/knowledge.rs`
- **Server** — Modify `crates/server/src/collab.rs`, `crates/server/tests/knowledge_contract.rs`

1. Extend the verified Yrs WebSocket collaboration suite (`F017` Done) to test interrupted binary writes, cross-process SQLite updates and search-index projection parity.
2. Revoke document edit grants mid-session and confirm further frames fail closed with `FORBIDDEN` without mutating SQLite.

**Acceptance**

- [ ] Interrupted binary writes, cross-process updates and search-index parity pass.
- [ ] Mid-session revocation stops further saves immediately.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Browser sign-in, editing and federation

<a id="t016"></a>

##### T016 · Verify passkey re-enrollment of retired version-0 records and fallback UX

**UI** · test · **M** · Depends on T014<br>
F016 Partial · F217 Broken

- **UI** — Modify `ui/src/pages/AuthPages.tsx`, `ui/src/components/AccountPasskeys.tsx`, `ui/e2e/passkeys.spec.ts`

1. Exercise retired `webauthnVersion = 0` passkey notices, re-enrollment and removal in `AccountPasskeys.tsx`.
2. Verify browser handoff completion and password fallback cancellation without exposing raw `localhost` URLs in visible text.

**Acceptance**

- [ ] Retired passkeys prompt re-enrollment cleanly and never authenticate.
- [ ] Browser handoff and cancellation preserve password access and clean product copy.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V11**.

<a id="t017"></a>

##### T017 · Verify collaborative editor retry, conflict reconciliation and revocation states across reconnect

**UI** · test · **M** · Depends on T015<br>
F209 Partial · I3 inferred Error handling

- **UI** — Modify `ui/src/lib/collaboration.ts`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/knowledge.spec.ts`

1. Extend `ui/e2e/knowledge.spec.ts` to drop the WebSocket mid-edit, verify edits stay visibly pending/unsaved until acknowledged after reconnect, and converge cleanly.
2. Verify epoch replacement surfaces explicit conflict reconciliation and revoked access terminates editing immediately.

**Acceptance**

- [ ] Disconnected edits stay visibly unsaved until acknowledged after reconnect.
- [ ] Epoch conflict and revoked access states render and halt local writes.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t018"></a>

##### T018 · Replace manual SAML XML and HMAC parsing with `saml-rs` X.509 XML-DSIG verification

**Services** · feature · **L** · Depends on T013<br>
F018 Partial · G15 · I1 inferred Auth

- **Services** — Modify `crates/services/src/federated_auth.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/phase4_completion_contract.rs`, `crates/server/src/rest_inbound.rs`

1. Replace the manual XML tag/HMAC parser in `federated_auth.rs` with the already-declared `saml-rs` crate (`crates/services/Cargo.toml:39`), loading per-workspace X.509 IdP metadata and correlating requests via `AuthCeremony`.
2. Consume request and assertion identifiers once, validate signature, validity window, audience and destination, then resolve the scoped workspace identity before creating a local session.

**Acceptance**

- [ ] Test IdP login succeeds.
- [ ] Reject tampering, replay, expiration and wrong tenant, audience or destination.
- [ ] Retain local recovery.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Scale, search and visual trials

<a id="t019"></a>

##### T019 · Build an isolated 100k issue and 1M activity benchmark

**QA** · test · **M** · Depends on T012<br>
F021 Partial

- **Server** — Modify `crates/server/tests/perf_budget.rs`
- **UI** — Create `ui/e2e/large-workspace.spec.ts`
- **Scripts** — Create `scripts/measure-workspace.mts`

1. Create deterministic, test-only data with realistic team sizes, statuses, labels and activity skew. Verify row counts before timing.
2. Measure cold and warm HTTP and rendered interactions separately. Store the workload revision, hardware, distributions and peak memory for T100.

**Acceptance**

- [ ] Assert fixture cardinality and retain cold and warm list, board and search p50, p95, p99 and peak memory with hardware metadata.
- [ ] Production starts empty.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t020"></a>

##### T020 · Qualify ranked search and parser compatibility on Windows

**Domain** · feature · **M** · Depends on T019<br>
F015 Partial

- **Domain** — Modify `crates/domain/src/search.rs`
- **Services** — Modify `crates/services/src/views_search.rs`
- **Server** — Modify `crates/server/tests/views_search_contract.rs`, `crates/server/tests/perf_budget.rs`

1. Replay parser cases and ranked result sets using the Windows SQLite build. Compare ties, aliases, typos and permission filters against expectations.
2. Profile slow queries and stabilize secondary ordering. Retest after any query or ranking change with the same workload.

**Acceptance**

- [ ] Compare parsed filters, typo handling and stable result order on reference cases across 100k issues.
- [ ] Save timings for the Phase 6 limit.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t021"></a>

##### T021 · Compare the first Vite login page in both themes

**UI** · test · **S** · Depends on T009<br>
F020 Pending

- **UI** — Modify after T009 `ui/e2e/reference-pages.spec.ts` · Modify `ui/e2e/accessibility.spec.ts`, `ui/src/styles/globals.css`

1. Apply the reference login fixture to the Vite page and wait for settled fonts and data. Compare both themes with matching viewport and controls.
2. Repair token, spacing and focus differences. Preserve contrast and require reviewed image differences before baseline changes.

**Acceptance**

- [ ] Both deterministic snapshots pass with no unreviewed differences.
- [ ] A focus or contrast regression fails.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="p3"></a>

### Phase 3 — Database, authentication and security

Make credentials, job effects and source identities durable. Enforce the local boundary, recover accounts and preserve workflow and audit semantics during upgrades.

#### Schema parity and secret recovery

<a id="t022"></a>

##### T022 · Extend schema comparison to partial indexes, raw SQL constraints and runtime behavior

**DB** · test · **L** · Depends on T005, T013<br>
F024 Partial

- **DB** — Modify `crates/db/tests/phase3_db.rs`, `crates/db/tests/migration_upgrade.rs`
- **Scripts** — Modify `scripts/compare-schema.mts`, `scripts/compare-schema.test.ts`

1. Extend the existing `scripts/compare-schema.mts` (which already checks 139 models, 1,374 columns, 341 indexes/keys, 263 relations and 46 enum checks) to verify partial indexes and raw SQL constraints from legacy migrations.
2. Probe runtime SQLite vs Postgres behavior for checks, cascading deletion and uniqueness; record intentional translations and fail on unresolved omissions.

**Acceptance**

- [ ] Detect omitted partial indexes, raw SQL constraints, defaults, foreign keys and cascades.
- [ ] Record intentional mappings and fail on unresolved differences.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t023"></a>

##### T023 · Qualify persistent OS keyring recovery on macOS Keychain and Linux Secret Service

**QA** · test · **M** · Depends on T013<br>
F169 Partial · I1 inferred Auth

- **Services** — Modify `crates/services/src/secrets.rs`
- **CI** — Modify `.github/workflows/desktop.yml`
- **Docs** — Modify `docs/desktop-user-guide.md`

1. Run `native_key_survives_a_cold_process` on macOS Keychain and Linux Secret Service (Windows Credential Manager already passes at `f1846d6`).
2. Verify locked vaults preserve ciphertext and `.master-key-id` without overwriting inaccessible keys and surface clear operator recovery guidance.

**Acceptance**

- [ ] Two cold processes decrypt the same fixture on macOS and Linux with default settings.
- [ ] Locked vaults preserve ciphertext and report recovery needs without overwriting keys.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Local network and native permissions

<a id="t024"></a>

##### T024 · Verify release-build loopback port lock, WebSocket origin checks and packaged CSP

**Server** · test · **S** · Depends on T007<br>
F054 Partial · I2 inferred Authorization and security

- **Server** — Modify `crates/server/tests/hardening.rs`
- **Desktop** — Modify `crates/desktop/tests/native_contract.rs`
- **CI** — Modify `.github/workflows/desktop.yml`

1. Verify release-profile binaries reject non-23817 ports and spoofed HTTP/WebSocket origins (`cfg!(debug_assertions)` test ports disabled in release builds).
2. Confirm packaged Tauri capabilities (`default.json` and `workspace.json`) enforce least privilege and block unapproved resources.

**Acceptance**

- [ ] Release builds reject non-23817 ports and disallowed HTTP/WebSocket origins.
- [ ] Packaged CSP and capabilities block unapproved commands and resources.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t025"></a>

##### T025 · Limit public intake and narrow desktop permissions

**Server** · fix · **M** · Depends on T024<br>
F054 Partial

- **Server** — Modify `crates/server/src/rate_limit.rs`, `crates/server/src/middleware.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/tests/hardening.rs`
- **Desktop** — Modify `crates/desktop/capabilities/default.json`, `crates/desktop/tauri.conf.json`

1. Throttle Ask and authentication endpoints before expensive parsing or writes. Use bounded counters and return a consistent retry indication.
2. Review WebView origins and desktop commands against actual consumers. Exercise the allowed paths and prove denied capabilities stay inaccessible.

**Acceptance**

- [ ] Flooded Ask and authentication calls return 429 before writing.
- [ ] Test recovery and verify packaged CSP blocks unapproved resources.
- [ ] Pass [the required checks](#verification-commands) **Core + V11**.

#### Durable jobs and account recovery

<a id="t026"></a>

##### T026 · Add migration `0008` for durable effect receipts, delivery outbox and scoped external entity maps

**DB** · feature · **L** · Depends on T022<br>
F044 Partial · F191 Partial

- **DB** — Create `crates/db/migrations/0008_effects_and_source_map.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`

1. Reuse `SourceMapping` and existing job tables (`0001`–`0007`). Add only missing workspace-scoped keys, effect receipts, delivery attempts and unresolved-edge tracking.
2. Register migration `0008_effects_and_source_map` in `crates/db/src/pool.rs`. Enforce unique operation identities, validate historic data during upgrade and preserve the previous restore point.

**Acceptance**

- [ ] Uniqueness prevents replay across restarts without merging tenants.
- [ ] Upgrade, rollback and integrity checks pass on existing workspaces.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t027"></a>

##### T027 · Recover startup failures and make recurring effects replay-safe

**Services** · fix · **L** · Depends on T026<br>
F044 Partial · I3 inferred Error handling · G05

- **Services** — Modify `crates/services/src/lib.rs`, `crates/services/src/jobs.rs`, `crates/services/src/integrations.rs`, `crates/services/tests/jobs_contract.rs`
- **Server** — Modify `crates/server/src/lib.rs`

1. Record local effects and durable receipts in one serialized transaction. Claim due work by lease and recover abandoned jobs on startup.
2. Perform network delivery after commit using stable provider keys. Reconcile ambiguous responses before retry and expose initialization failures in health.

**Acceptance**

- [ ] Kill after each of 17 job effects before acknowledgement.
- [ ] Replay local effects once and reconcile ambiguous external deliveries without blind retries.
- [ ] Surface degraded startup health.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t028"></a>

##### T028 · Qualify trusted HTTPS mail relay delivery, bounce handling and restart replay

**Services** · test · **M** · Depends on T023, T025, T027<br>
F105 Partial · I1 inferred Auth

- **Services** — Modify `crates/services/src/delivery.rs`, `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/tests/oauth_and_roadmap.rs`

1. Extend the verified `MailAdapter` (`delivery.rs`, `F037` Done) to support reusable notification/digest delivery envelopes, TLS verification against an HTTPS relay fixture and idempotent replay across host restarts.
2. Confirm bounce/retry ceilings and ensure no credentials, reset URLs or message contents appear in logs or queue diagnostics.

**Acceptance**

- [ ] HTTPS relay fixture verifies TLS, bearer auth, idempotent retry across restart and bounce limits.
- [ ] No credentials or message bodies appear in logs or queue diagnostics.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t029"></a>

##### T029 · Verify account recovery error states, throttling and disabled-relay UX in browser

**UI** · test · **S** · Depends on T028<br>
F054 Partial · F217 Broken

- **UI** — Modify `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/e2e/password-reset.spec.ts`

1. Extend `ui/e2e/password-reset.spec.ts` (which already covers successful reset and replay rejection) to verify 429 rate-limit feedback, expired-link guidance and uniform responses when no relay is configured.
2. Confirm recovery screens expose zero implementation jargon or token values.

**Acceptance**

- [ ] Rate-limited, expired-link and disabled-relay recovery paths display clear product copy without leaking tokens.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Source identities and workspaces

<a id="t030"></a>

##### T030 · Map every source entity, relationship and unresolved reference

**DB** · feature · **M** · Depends on T026<br>
F191 Partial

- **Services** — Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/import_export_contract.rs`

1. Map external IDs by workspace, provider and entity kind. Preserve original identifiers and store references that cannot yet resolve.
2. Resolve edges after their endpoints exist, persist outstanding exceptions and produce per-kind counts on initial import and replay.

**Acceptance**

- [ ] Import duplicate external IDs in separate workspaces without collision.
- [ ] Retry forward references and reconcile or explicitly report each orphan.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t031"></a>

##### T031 · Add migration `0009` for nested teams, workspace labels, aliases and cross-team portfolios

**Services** · feature · **L** · Depends on T030<br>
F188 Partial

- **DB** — Create `crates/db/migrations/0009_workspace_hierarchy.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`
- **Services** — Modify `crates/services/src/teams.rs`, `crates/services/src/portfolio_and_templates.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/teams_contract.rs`

1. Register migration `0009_workspace_hierarchy` for missing hierarchy, workspace-label and alias relationships. Backfill existing teams conservatively and enforce acyclic ancestry.
2. Resolve effective visibility before returning nested teams or portfolio totals. Preserve former keys on rename and expose scoped service methods through the router.

**Acceptance**

- [ ] Preserve canonical identifiers and membership through rename and reparent.
- [ ] Reject cycles and private team leakage.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Issue semantics and audit history

<a id="t032"></a>

##### T032 · Preserve exact workflow states, duplicate links and intake decisions

**Services** · feature · **M** · Depends on T031<br>
F189 Partial

- **Services** — Modify `crates/services/src/issues.rs`, `crates/services/src/workflow.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/import_export/linear.rs`
- **Server** — Modify `crates/server/tests/workflow_contract.rs`

1. Map importer records to exact workflow status IDs and keep duplicate relationships distinct from workflow categories.
2. Use the existing reorder path for status and order. Exercise duplicate resolution, intake, conflict handling and historical replay across teams.

**Acceptance**

- [ ] Round-trip equal-category states with distinct IDs.
- [ ] Reordering sends only status and order plus revision metadata.
- [ ] Duplicate resolution and stale updates preserve links.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t033"></a>

##### T033 · Separate archive, tombstone, automatic close and recovery behavior

**Services** · feature · **M** · Depends on T027, T032<br>
F190 Partial

- **Services** — Modify `crates/services/src/issues.rs`, `crates/services/src/issues_extra.rs`, `crates/services/src/operations.rs`, `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/tests/surface_parity.rs`

1. Define explicit archive, soft-delete, restore and retention transitions over the existing lifecycle fields. Keep tombstone and relationship state for recovery.
2. Run scheduled automatic closure through the normal mutation service. Test repeated processing, dependent records and expired recovery windows.

**Acceptance**

- [ ] Test scheduled close, cascading visibility, retention edges and repeated restoration across linked records.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t034"></a>

##### T034 · Record actor and resource audit entries for every successful mutation

**Services** · feature · **L** · Depends on T027, T031<br>
F110 Partial · I6 inferred Observability

- **Services** — Modify `crates/services/src/teams.rs`, `crates/services/src/reporting.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest.rs`, `crates/server/tests/security_audit.rs`

1. Enumerate mutation entry points and place redacted audit recording at the successful service transaction boundary, including SCIM rename.
2. Filter by actor, resource, action and time using workspace scope. Prove rollback also removes its audit entry and that credentials never enter audit output.

**Acceptance**

- [ ] Cross-check the write inventory including SCIM rename.
- [ ] Every committed change has a filterable redacted record.
- [ ] Denials leave data unchanged.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="p4"></a>

### Phase 4 — Backend and API completion

Close authorization and persistence faults before exposing new behavior. Restore integrations, migrate and recover data independently, then publish compatible contracts.

#### Restricted content, initiatives and requester intake

<a id="t035"></a>

##### T035 · Enforce document permissions on workspace list, search, export and sharing

**Services** · fix · **L** · Depends on T015, T031, T034<br>
F099 Broken · G13 · I2 inferred Authorization and security

- **Services** — Modify `crates/services/src/knowledge.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/knowledge_contract.rs`

1. Reuse the team library’s actor and document capability checks for workspace pages, search results, grants, exports and share resolution.
2. Apply access filtering before pagination, totals and snippet creation. Recheck authorization during export and invalidate revoked links immediately.

**Acceptance**

- [ ] Guests cannot discover titles, snippets, parents or bodies of restricted pages.
- [ ] Revoke a share and verify link denial, expected response and unaffected authorized access.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t036"></a>

##### T036 · Complete portfolio detail, multi-initiative associations and release-stage APIs

**Services** · feature · **M** · Depends on T022, T031<br>
F094 Partial · F208 Partial

- **Services** — Modify `crates/services/src/planning.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs`

1. Build on the already-repaired initiative `PATCH` (`name`, `health`, nullable `targetDate`) to support nested parent/sub-initiatives, many-to-many `ProjectInitiative` associations and custom project-state transitions.
2. Expose release-stage queries and portfolio rollup filters with strict team isolation.

**Acceptance**

- [ ] Nested initiatives, multi-initiative links and release-stage queries persist and enforce team isolation.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t037"></a>

##### T037 · Add external requester verification, abuse throttling and status lookup for Ask intake

**Server** · feature · **S** · Depends on T025, T034<br>
F054 Partial · F219 Partial

- **Services** — Modify `crates/services/src/webhooks_inbound.rs`
- **Server** — Modify `crates/server/src/rest_inbound.rs`, `crates/server/tests/inbound_and_mcp.rs`

1. Build on the verified Ask contract (`F103` Done) to enforce per-link and global 429 limits before DB writes and issue scoped requester status tokens.
2. Audit Ask link creation/rotation and reject revoked tokens cleanly.

**Acceptance**

- [ ] Flooded Ask requests return 429 before writing and scoped status lookup enforces requester boundaries.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Provider identity and signed inbound traffic

<a id="t038"></a>

##### T038 · Authenticate Slack commands, shortcuts and interactive events by mapped member and channel

**Services** · fix · **L** · Depends on T023, T027, T031, T034<br>
F131 Broken · I2 inferred Authorization and security

- **Services** — Modify `crates/services/src/webhooks_inbound.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/inbound_and_mcp.rs`, `crates/server/src/rest_inbound.rs`
- **Docs** — Modify `docs/integrations/slack.md`

1. Verify Slack’s signed body before decoding form or event payloads. Resolve installation, channel and user mappings and refuse an unmapped actor.
2. Route shortcuts, commands and actions through the same permission-checked services. Persist provider event IDs and acknowledge retries without repeating effects.

**Acceptance**

- [ ] Verify the signed raw body, resolve the exact member and team, process each event once, deny missing mappings and retain the actor.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t039"></a>

##### T039 · Align email setup with signed intake and sender attribution

**Services** · fix · **M** · Depends on T023, T027, T034<br>
F132 Broken

- **Services** — Modify `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/phase4_completion_contract.rs`
- **Docs** — Modify `docs/integrations/email-intake.md`

1. Make signed intake the documented configuration and verify raw payloads before processing. Filter auto-replies, mail loops and duplicate message IDs.
2. Resolve the sender within the destination workspace, attach the customer relationship and acknowledge only accepted or previously processed messages.

**Acceptance**

- [ ] Exercise documented setup against signed mail.
- [ ] Reject invalid credentials, suppress loops and duplicates and attach the correct customer.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t040"></a>

##### T040 · Replace custom SSO HMAC callbacks with `openidconnect` code exchange for GitHub, Google and OIDC

**Services** · fix · **L** · Depends on T023, T024, T031<br>
F136 Broken · G15

- **Services** — Modify `crates/services/src/federated_auth.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs`

1. Wire the already-declared `openidconnect` crate (`crates/services/Cargo.toml:38`) with workspace-scoped credentials, `AuthCeremony` state and PKCE, performing authorization-code token exchange outside SQLite write transactions.
2. Enforce provider-specific issuer, nonce and audience checks and safe account-linking before issuing a session.

**Acceptance**

- [ ] Enforce state, PKCE and provider-specific issuer, nonce and audience rules via `openidconnect`.
- [ ] Verify successful, canceled, replayed and cross-workspace callbacks with provider sandboxes.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Automation, events and delivery

<a id="t041"></a>

##### T041 · Prove crash-recovery and missed-interval catch-up for team-scoped scheduled automations

**Services** · test · **M** · Depends on T027, T034<br>
F044 Partial · F213 Partial

- **Services** — Modify `crates/services/src/workflow.rs`, `crates/services/src/jobs.rs`, `crates/services/src/events.rs`, `crates/services/tests/jobs_contract.rs`
- **Server** — Modify `crates/server/tests/workflow_contract.rs`

1. Build on the verified team-scoped scheduled automation runner (`F080` Done) to prove crash-before-ack replay executes once per team slot via `0008` effect receipts.
2. Verify deterministic missed-interval catch-up after downtime without altering synchronous event-handler ordering.

**Acceptance**

- [ ] Interrupted scheduled runs replay once per team slot across restarts.
- [ ] Missed windows catch up without cross-team bleed or event-order drift.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t042"></a>

##### T042 · Restore domain facts and outbound subscription payloads

**Services** · feature · **L** · Depends on T005, T027, T034<br>
F121 Partial

- **DB** — Modify `crates/db/src/triggers.rs`
- **Services** — Modify `crates/services/src/events.rs`, `crates/services/src/integrations.rs`, `crates/services/tests/event_inventory.rs`

1. Compare emitted facts and subscriber payloads with the pinned event inventory. Add missing events at their domain mutation boundaries.
2. Route changes through the existing ordered handlers and trigger functions. Capture before-and-after values, recipient scope and isolation when a handler fails.

**Acceptance**

- [ ] Compare all 83 facts and 45 webhook names with captured payloads.
- [ ] Verify search, webhooks, notifications and synchronous automations run in order with handler isolation.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t043"></a>

##### T043 · Deliver both webhook formats with filters and safe replay

**Services** · feature · **M** · Depends on T042<br>
F199 Partial

- **Services** — Modify `crates/services/src/integrations.rs`, `crates/services/src/events.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/event_inventory.rs`, `crates/services/tests/jobs_contract.rs`

1. Select recipients by scope and event filter. Serialize each supported envelope from the same fact and persist its stable delivery identity.
2. Sign the transmitted bytes and implement bounded retries. Recheck subscription state before dispatch and retain redacted delivery history.

**Acceptance**

- [ ] Independent subscribers validate signatures, selected event types, stable delivery IDs and retry backoff.
- [ ] Revocation stops queued deliveries Revoke an active subscription during retry and verify isolation.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Provisioning, incident intake and approvals

<a id="t044"></a>

##### T044 · Align SCIM Groups with `docs/integrations/saml-scim.md` (`scimGroupRoles`, link-existing `POST`, empty-not-delete `DELETE` and audit)

**Services** · fix · **L** · Depends on T031, T034, T042<br>
F134 Partial · F110 Partial

- **Services** — Modify `crates/services/src/scim.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_inbound.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs`

1. Read `Team.scimGroupRoles` (`0001_initial.sql:237`) to map SCIM group display names to `MEMBER` or `ADMIN` (never `OWNER`). Change `POST /api/scim/Groups` to link an existing team by `displayName`/`externalId` rather than creating an ownerless `Team` row.
2. Change `DELETE /api/scim/Groups/{id}` (`phase4_completion.rs:1679-1696`) to empty non-owner memberships instead of deleting the `Team` row, and record redacted audit log entries for every SCIM group mutation.

**Acceptance**

- [ ] `scimGroupRoles` maps groups to `MEMBER`/`ADMIN` without elevating to `OWNER`.
- [ ] `POST /Groups` links existing teams and `DELETE /Groups/{id}` empties non-owner members without deleting the team.
- [ ] Every SCIM group change writes an audit entry and invalid operations roll back atomically.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t045"></a>

##### T045 · Filter Sentry events and map severity with durable delivery IDs

**Services** · feature · **M** · Depends on T027, T042<br>
F133 Partial

- **Services** — Modify `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/phase4_completion_contract.rs`
- **Docs** — Modify `docs/integrations/sentry.md`

1. Check signed event type and project binding before ingest. Translate documented severity levels to issue priorities.
2. Reserve a unique provider event ID using the receipt store. Link accepted events to the issue and make repeated deliveries return the original result.

**Acceptance**

- [ ] Replay a signed event with changed text and verify one issue.
- [ ] Check ignored classes, priority mapping and invalid signatures.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t046"></a>

##### T046 · Extend reviewed proposals to document and project changes

**Services** · feature · **L** · Depends on T034, T035, T036, T042<br>
F114 Partial

- **Services** — Modify `crates/services/src/governance.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/governance_contract.rs`, `crates/server/src/rest_extra.rs`

1. Register explicit action definitions and typed changes for issues, documents and projects. Resolve per-target policy, approver eligibility and current revision.
2. Recheck the executing principal and target at approval. Commit the action and decision once and expose a redacted result to reviewers.

**Acceptance**

- [ ] Apply explicit target policies.
- [ ] Test self-approval denial, changed permissions, stale revisions, rejection, idempotent approval and traceable execution.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Notifications, capacity, triage and cycles

<a id="t047"></a>

##### T047 · Dispatch email, digests and browser notifications according to preferences

**Services** · feature · **L** · Depends on T027, T028, T042<br>
F105 Partial

- **Services** — Modify `crates/services/src/customers_inbox.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/customer_reporting_security.rs` · Modify after T028 `crates/services/src/delivery.rs`
- **Server** — Modify `crates/server/src/rest_phase4_b.rs`

1. Resolve recipients, preferences, time zones and quiet hours into deduplicated immediate or digest deliveries. Honor snooze and unsubscribe at dispatch.
2. Use outbox workers for mail and browser delivery. Track attempts and the next retry without including content in logs.

**Acceptance**

- [ ] Test quiet hours, channel opt-out, snooze, batching and retry across restart.
- [ ] A revoked recipient gets no payload.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t048"></a>

##### T048 · Compute selectable snapshot ranges and drillable capacity and dependency risks

**Services** · feature · **M** · Depends on T031, T042<br>
F107 Partial

- **Services** — Modify `crates/services/src/reporting.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/reporting_contract.rs`
- **Server** — Modify `crates/server/src/rest.rs`

1. Accept and validate the requested dates in the flow handler. Call the existing window-aware report function and add capacity and dependency calculations.
2. Return visible supporting records for each aggregate. Handle missing snapshots and empty intervals without introducing misleading zero values.

**Acceptance**

- [ ] Fixed history produces reproducible totals across boundaries and empty ranges.
- [ ] Every visible risk resolves to authorized records.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t049"></a>

##### T049 · Implement triage rotations, mandatory properties, wake-up and SLA escalation

**Services** · feature · **L** · Depends on T032, T041, T047<br>
F206 Partial

- **Services** — Modify `crates/services/src/workflow.rs`, `crates/services/src/phase4_areas1_4.rs`, `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/src/rest_phase4.rs`, `crates/server/tests/workflow_contract.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/rest.rs`

1. Evaluate required fields, rotation availability and escalation policy before transition. Persist the selected assignee and next due wake-up.
2. Use scoped scheduled jobs for reminders and escalation. Cancel stale timers after resolution and prevent repeated assignment on replay.

**Acceptance**

- [ ] Test missing properties, holidays, absent assignees, repeated wake-up and escalation cancellation after resolution.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t050"></a>

##### T050 · Compute recurring cycles, exceptions, capacity and burndown

**Services** · feature · **M** · Depends on T027, T042<br>
F207 Partial

- **Services** — Modify `crates/services/src/planning_extra.rs`, `crates/services/src/schedules.rs`, `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/src/rest.rs`, `crates/server/tests/planning_contract.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/rest_extra.rs`

1. Derive cycle boundaries from team settings, time zone and explicit exceptions. Use idempotent activation and carryover operations.
2. Build capacity and burndown series from historical transitions and expose the time range and rollover details through the planning API.

**Acceptance**

- [ ] Verify skipped weeks, time-zone transitions, carryover and capacity against a known event timeline.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Customers, releases, reporting and rule management

<a id="t051"></a>

##### T051 · Aggregate customer demand and track authorized outbound updates

**Services** · feature · **M** · Depends on T037, T039, T047<br>
F210 Partial

- **Services** — Modify `crates/services/src/customers_inbox.rs`, `crates/services/tests/customer_reporting_security.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4_b.rs`, `crates/server/src/rest.rs`

1. Join customer requests to visible issues and releases, aggregating distinct requests by account and impact. Preserve sender and issue history.
2. Send approved updates through the preference-aware delivery worker. Report delivery outcomes only to authorized operators.

**Acceptance**

- [ ] Deduplicate requests and reconcile filtered impact.
- [ ] Opt-out suppresses delivery while permitted messages retain history.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t052"></a>

##### T052 · Attach commits and deployment events to release stages

**Services** · feature · **L** · Depends on T036, T043<br>
F211 Partial

- **Services** — Modify `crates/services/src/planning.rs`, `crates/services/src/phase4_areas5_12.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs`

1. Map provider deployment IDs and commit references to scoped releases and stages. Record immutable stage transitions with source timestamps.
2. Rebuild current state from ordered history. Expose failed and reversed deployments without counting duplicate webhook deliveries twice.

**Acceptance**

- [ ] Replay out-of-order deployments, failed stages and rollback.
- [ ] History preserves commit, actor and team isolation.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t053"></a>

##### T053 · Calculate metric dimensions and schedule scoped dashboard reports

**Services** · feature · **L** · Depends on T047, T048<br>
F212 Partial

- **Services** — Modify `crates/services/src/reporting.rs`, `crates/services/src/governance.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/reporting_contract.rs`, `crates/services/src/phase4_completion.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/src/rest_extra.rs`, `crates/server/src/rest_phase4_b.rs`

1. Translate report dimensions into scoped aggregate queries. Render each widget from its own metric definition instead of a generic flow summary.
2. Persist report schedules and resolve permissions again at delivery. Retain per-run results and report an unavailable data source explicitly.

**Acceptance**

- [ ] Compare grouped metrics with fixture totals.
- [ ] Recheck recipient access before scheduled delivery and suppress duplicate schedules.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t054"></a>

##### T054 · Evaluate nested automation rules with priority and simulation

**Services** · feature · **M** · Depends on T041, T042<br>
F213 Partial

- **Services** — Modify `crates/services/src/workflow.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/workflow_contract.rs`, `crates/server/src/rest.rs`

1. Use one typed rule evaluator for nested conditions and priority order. Separate the proposed changes from execution to allow effect-free simulation.
2. Expose preview, reorder and recovery operations. Resume failed actions from recorded state and preserve successful effects.

**Acceptance**

- [ ] Dry runs cause no effects.
- [ ] Preview matches execution, deterministic priority resolves ties, and failed runs can resume once.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Discovery and import

<a id="t055"></a>

##### T055 · Persist source manifests, run state, checkpoints and reconciliation reports

**Services** · feature · **L** · Depends on T010, T027, T030<br>
F123 Partial

- **Services** — Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/import_export_contract.rs`
- **Server** — Modify `crates/server/src/rest.rs`

1. Validate the source and credentials before enqueueing a run. Freeze the discovery manifest and store cursor, stage, counters and errors per entity kind.
2. Commit each page with its checkpoint. Expose pause, resume, retry and final reconciliation through the existing run endpoints.

**Acceptance**

- [ ] Reject unsupported sources before enqueueing.
- [ ] Pause, resume and retry at each stage.
- [ ] Counts identify skipped, rejected and unresolved records.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t056"></a>

##### T056 · Discover all authorized teams, identities and historical graph pages

**Services** · feature · **L** · Depends on T031, T032, T033, T055<br>
F192 Partial

- **Services** — Modify `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export/issues.graphql`, `crates/services/tests/linear_contract.rs` · Create `crates/services/src/import_export/discovery.graphql`

1. Extend the validated source selections to identities, teams, workflows, archived items, relations and activity. Capture permissions and pagination metadata.
2. Traverse independent cursors outside database transactions. Surface missing scopes, rate limits and unresolved pages before declaring discovery complete.

**Acceptance**

- [ ] Validate selections against the pinned schema, exhaust all cursors including archived items and flag missing scopes before cutover.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t057"></a>

##### T057 · Import identities, workflows, identifiers, graph edges and history in dependency order

**Services** · feature · **L** · Depends on T023, T035, T042, T056<br>
F124 Partial

- **Services** — Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/linear_contract.rs`, `crates/services/tests/import_export_contract.rs`

1. Load workspace identities and exact workflows before projects, issues and original identifiers. Store stable mappings on page commit.
2. Resolve assignments, comments, relationships and historical events in subsequent passes. Compare imported permissions and counts with the manifest.

**Acceptance**

- [ ] Reconcile assignments, aliases, comments, dependencies and historical states against a multi-team source.
- [ ] Preserve original IDs without leaking permissions.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Delta migration, media and independent restore

<a id="t058"></a>

##### T058 · Reconcile attribution, tombstones and incremental changes

**Services** · feature · **L** · Depends on T057<br>
F193 Partial

- **Services** — Modify `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export.rs`, `crates/services/tests/import_export_contract.rs`

1. Keep source author, time and version separately from the importer account. Record a high-water mark only after each durable page.
2. Process an overlapping delta window using stable keys. Reconcile tombstones and changed links without deleting locally edited data silently.

**Acceptance**

- [ ] Replaying overlapping pages and a crash boundary yields the same graph.
- [ ] New edits and deletions appear once under their original authors.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t059"></a>

##### T059 · Transfer authenticated media and rewrite embedded references

**Services** · feature · **L** · Depends on T057<br>
F194 Pending

- **Services** — Modify `crates/services/src/storage.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export.rs`, `crates/services/tests/import_export_contract.rs`

1. Enumerate file references and embedded URLs. Validate origin and authorization, stream to staging outside transactions and compare checksums.
2. Commit the storage mapping after verification, rewrite references to local assets and record any failures for resumable transfer.

**Acceptance**

- [ ] Stream outside write transactions.
- [ ] Verify checksum, URL scope, retry and local rendering after source disconnection.
- [ ] Reject unsafe or missing content.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t060"></a>

##### T060 · Version complete portable archives with file checksums and private retrieval

**Services** · feature · **L** · Depends on T058, T059<br>
F125 Partial

- **Services** — Modify `crates/services/src/import_export/archive.rs`, `crates/services/src/import_export.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/import_export_contract.rs`
- **Server** — Modify `crates/server/src/rest_wave2.rs`

1. Write a versioned archive manifest containing identity maps, relationships, history, permissions and checksummed files. Authorize retrieval and cleanup per owner.
2. Validate paths and hashes before applying the inverse import. Stage restoration separately and publish only a fully reconciled workspace.

**Acceptance**

- [ ] Round-trip all mapped records, permissions, history and media.
- [ ] Reject traversal, corruption and expired or foreign downloads.
- [ ] Verify cleanup.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t061"></a>

##### T061 · Rehearse independent restoration and post-write recovery twice

**Services** · test · **L** · Depends on T060<br>
F195 Partial

- **Services** — Modify `crates/services/src/operations.rs`, `crates/services/src/import_export/archive.rs`, `crates/services/tests/offline_recovery.rs`
- **Docs** — Modify `docs/runbooks/backup-restore.md`

1. Run two isolated cutovers, each with a repeat import, an interrupted resume and a verification of RUP-1 and its embedded files.
2. Disconnect Linear, make new writes and rehearse recovery with the archive and supported backup. Compare all mappings, checksums and permissions before switching.

**Acceptance**

- [ ] Restore into an empty workspace without Linear.
- [ ] Reconcile counts, edges, permissions, checksums and subsequent edits twice.
- [ ] Failed restores leave prior data usable Include RUP-1 with unchanged identity, workflow, media and history on repeat import.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### GraphQL and agent compatibility

<a id="t062"></a>

##### T062 · Implement workspace Relay connections, filters and compatible mutations

**Server** · feature · **L** · Depends on T031, T032, T035, T042<br>
F196 Partial

- **Server** — Modify `crates/server/src/graphql.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/snapshots/current_graphql_schema.graphql`

1. Build workspace-scoped query and mutation resolvers on service methods. Use stable cursors, deterministic tie-breaking and filters applied before pagination.
2. Check node visibility and optimistic writes on nested selections. Return profile-compatible connection metadata and errors.

**Acceptance**

- [ ] Check cursor stability, page boundaries, invalid filters, stale revisions and hidden resources using a workspace with two teams.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t063"></a>

##### T063 · Qualify Team and Linear GraphQL profiles separately

**Server** · feature · **L** · Depends on T007, T062<br>
F116 Partial · G04

- **Server** — Modify `crates/server/src/graphql.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/snapshots/current_graphql_schema.graphql`, `crates/server/src/route_catalog.rs`

1. Route each GraphQL endpoint to its own contract profile with shared domain resolvers. Produce separate deterministic schema snapshots.
2. Replay captured operations and compare data, errors, pagination and mutation side effects by root field. Record each reviewed divergence.

**Acceptance**

- [ ] Replay all 51 Team and 116 Linear roots including nested selections and error shapes.
- [ ] Exact diffs have a reviewed disposition Verify both profile SDL snapshots independently.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t064"></a>

##### T064 · Restore both tool catalogs, caller restrictions and replay behavior

**Server** · feature · **L** · Depends on T007, T035, T046, T060<br>
F120 Partial · G04

- **Server** — Modify `crates/server/src/mcp.rs`, `crates/server/tests/mcp_contract.rs`, `crates/server/tests/snapshots/mcp_contract.json`

1. Build the tool definitions and argument validators for each profile using the pinned inventory. Bind every tool to actual service authorization and transaction rules.
2. Require caller scope, destructive-operation controls and stable write identities. Compare discovery, success, denial and retry behavior by tool.

**Acceptance**

- [ ] Exercise 81 Verk and 45 Linear tool contracts including destructive, personal-only and guest cases.
- [ ] Replayed writes have no duplicate effects.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t065"></a>

##### T065 · Restore resources, prompts, shared identifiers and access semantics

**Server** · feature · **M** · Depends on T064<br>
F198 Partial

- **Server** — Modify `crates/server/src/mcp.rs`, `crates/server/tests/mcp_contract.rs`, `crates/server/tests/snapshots/mcp_contract.json`

1. Resolve aliases to canonical resource identifiers after caller authorization. Restore missing resources, prompt arguments and share-aware reads.
2. Snapshot discovery with multiple principals and invalidate access on revocation. Verify links cannot cross workspace boundaries.

**Acceptance**

- [ ] Snapshot listings and read prompts and resources using aliases.
- [ ] Restricted and revoked links disclose nothing across profiles.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Template, HTTP and client contracts

<a id="t066"></a>

##### T066 · Exercise existing phase-template lifecycle and portfolio contract

**Server** · test · **M** · Depends on T031, T036, T052<br>
F094 Broken · G14

- **Services** — Modify `crates/services/src/phase_templates.rs`
- **Server** — Modify `crates/server/src/rest_wave2.rs`, `crates/server/tests/planning_contract.rs`, `crates/server/tests/surface_parity.rs`

1. Exercise the registered template endpoints against a migrated database. Compare create, update, materialization, reorder and delete behavior with the SDK contract.
2. Verify isolation and repeat application independently of template deletion. Keep previously created project phases intact.

**Acceptance**

- [ ] Create, update, apply, then delete a template.
- [ ] Applied phases retain order and isolation.
- [ ] Unauthorized writes and repeat application are covered.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t067"></a>

##### T067 · Close remaining HTTP and server-action differences through shared services

**Server** · feature · **L** · Depends on T008, T038, T040, T043, T044, T045, T049, T050, T051, T053, T054, T060, T063, T065, T066<br>
F004 Partial · F009 Partial · F185 Broken

- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/openapi.rs`, `crates/server/src/rest.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/surface_parity.rs`, `crates/server/tests/openapi_contract.rs`, `crates/server/src/rest_wave2.rs`, `crates/server/src/rest_extra.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/src/rest_phase4_b.rs`, `crates/server/src/rest_inbound.rs`

1. Classify each unmatched handler or server action as a preserved route, service-backed replacement or explicitly reviewed exclusion. Implement missing service calls before exposing routes.
2. Replay the HTTP fixtures and equivalent action journeys. Update OpenAPI, enforce stale-write and permission responses and link every difference to evidence.

**Acceptance**

- [ ] Classify all 307 HTTP and 108 action rows.
- [ ] Replay preserved behavior and test approved replacements, denials and conflicts.
- [ ] No unexplained difference remains.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t068"></a>

##### T068 · Publish typed operation contracts for client work

**CLI** · feature · **M** · Depends on T067<br>
F159 Partial · G02 · G03 · G07

- **Server** — Modify `crates/server/src/openapi.rs`
- **CLI** — Modify `crates/cli/src/main.rs`, `crates/cli/tests/export_types.rs`
- **SDK** — Modify `sdk/openapi-operations.json`, `sdk/generated-types.ts`
- **UI** — Modify `ui/src/lib/generated-types.ts`

1. Describe request, response and error bodies for the validated operations. Extend the existing CLI extractor and manifest generator from the Rust contract definitions.
2. Regenerate both type copies from one input and compare them byte for byte. Run the client compiler and a negative drift fixture.

**Acceptance**

- [ ] Check the manifest against the router and generate both DTO copies.
- [ ] Current operations have request, response and error types with no stale names.
- [ ] Pass [the required checks](#verification-commands) **Core + V08 + V09 + V10**.

<a id="p5"></a>

### Phase 5 — Desktop UX, SDK and extensions

Connect the validated APIs to browser, desktop, SDK and editor journeys. Confirm identity, deep links and persisted state through a second client or fresh launch.

#### Canonical links, Ask forms and sign-in

<a id="t069"></a>

##### T069 · Resolve canonical workspace, team and nested object identifiers

**Server** · fix · **M** · Depends on T031, T067<br>
F146 Broken · F215 Broken

- **Services** — Modify `crates/services/src/teams.rs`
- **Server** — Modify `crates/server/src/lib.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest.rs`, `crates/server/tests/teams_contract.rs`

1. Resolve the workspace first, then the team or historical alias, then the nested resource. Check membership at each boundary.
2. Return a canonical destination or an explicit denial or missing-resource result. Prevent ambiguous fallback to the first available team.

**Acceptance**

- [ ] Resolve aliases within the requested workspace only.
- [ ] Test duplicate team keys, changed slugs, denied membership and missing objects without first-team fallback.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t070"></a>

##### T070 · Preserve browser and native destinations through redirects and login

**UI** · fix · **M** · Depends on T069<br>
F146 Broken

- **Desktop** — Modify `crates/desktop/src/lib.rs`
- **UI** — Modify `ui/src/App.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/e2e/workspace.spec.ts`

1. Use the canonical resolver for SPA routes and deep links. Preserve the requested path, query and fragment through session establishment.
2. Replace only the redirected history entry. Test direct opening, reload, sign-in return, back navigation and invalid destinations.

**Acceptance**

- [ ] Open project, document, view and issue links with nested IDs, query and fragment preserved.
- [ ] Invalid links show an explicit error.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V11**.

<a id="t071"></a>

##### T071 · Connect Ask rate-limit recovery, requester tracking link and revoked-link UX

**UI** · feature · **S** · Depends on T037, T068<br>
F219 Partial · F217 Broken

- **UI** — Modify `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/e2e/conformance.spec.ts`

1. Build on the verified Ask submission form (`F103` Done) to display requester tracking links, actionable 429 retry guidance and explicit revoked-link error states.
2. Exercise throttled, anonymous and revoked submissions in Playwright without leaking implementation jargon.

**Acceptance**

- [ ] Browser success displays the confirmed issue number and tracking link; 429 throttling and revoked links render clear product guidance.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t072"></a>

##### T072 · Connect workspace provider setup and real browser sign-in

**UI** · fix · **M** · Depends on T018, T040, T068<br>
F136 Broken · F018 Partial

- **UI** — Modify `ui/src/pages/AuthPages.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/admin-journeys.spec.ts`

1. Expose scoped provider configuration and a connection test in workspace settings. Start the selected browser flow and restore the intended workspace on success.
2. Handle denied consent, invalid state and a locked provider without losing local recovery access. Retain sandbox evidence for each provider.

**Acceptance**

- [ ] Verify SAML, GitHub, Google and generic OIDC return to the correct workspace.
- [ ] Canceled logins and provider failures preserve local access.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Client libraries

<a id="t073"></a>

##### T073 · Type all SDK operations and exercise them against a running server

**SDK** · feature · **L** · Depends on T068<br>
F159 Partial · G07

- **SDK** — Modify `sdk/verk.ts`, `sdk/operations.test.ts`, `sdk/verk.test.ts`
- **UI** — Modify `ui/e2e/conformance.spec.ts`

1. Use the shared DTOs for each public SDK operation, including input validation and typed failures. Correct any remaining URL, verb or shape mismatch.
2. Replace mock-only confidence with a manifest-driven live suite against an isolated local server. Assert authorization and persistence through an independent read.

**Acceptance**

- [ ] Run at least the 39 audited methods including grants, reviews, templates, sharing and proposals.
- [ ] Assert success, schema errors, revoked access and conflicts.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V08 + V09 + V10**.

<a id="t074"></a>

##### T074 · Pin and run the upstream SDK against the compatibility profile

**SDK** · test · **M** · Depends on T063, T073<br>
F197 Pending

- **SDK** — Modify `sdk/package.json`, `sdk/bun.lock`, `sdk/linear-documents.test.ts` · Create `sdk/upstream.test.ts`

1. Pin an upstream client version compatible with the reference schema. Supply only the local endpoint and fixture credentials to an unmodified client.
2. Exercise standard query, pagination and mutation flows with outbound network disabled. Report incompatible operations separately from native SDK coverage.

**Acceptance**

- [ ] An unchanged caller traverses pages, writes and handles errors through local URLs with external access disabled.
- [ ] Pass [the required checks](#verification-commands) **Core + V08 + V09 + V10**.

#### Creation and issue detail

<a id="t075"></a>

##### T075 · Connect issue templates and durable draft management

**UI** · feature · **M** · Depends on T068<br>
F071 Partial

- **UI** — Modify `ui/src/pages/IssuesPage.tsx`, `ui/src/components/IssueSchedule.tsx`, `ui/e2e/workspace.spec.ts`

1. Load templates and saved drafts for the active team. Populate properties only after checking for unsaved work and give drafts a durable identity.
2. Wire reopen, save, discard and publish to the existing APIs. Disable duplicate publication and invalidate affected lists after success.

**Acceptance**

- [ ] Save, reload, edit and publish a draft once.
- [ ] Templates populate fields without overwriting unsaved content.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t076"></a>

##### T076 · Autosave rich composer properties with retry and conflict handling

**UI** · feature · **M** · Depends on T075<br>
F200 Partial

- **UI** — Modify `ui/src/pages/IssuesPage.tsx`, `ui/src/components/IssueSchedule.tsx`, `ui/e2e/workspace.spec.ts`

1. Persist rich text, scheduling, labels, priority, project and assignee on a debounced change cycle with a visible save state.
2. Flush on navigation, recover the last confirmed revision on reopen and offer a deliberate conflict resolution when the server has changed.

**Acceptance**

- [ ] Reopen after interruption with formatting, labels and scheduling intact.
- [ ] A concurrent revision cannot be silently overwritten.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t077"></a>

##### T077 · Manage participants, watchers, links and presence in the issue drawer

**UI** · feature · **M** · Depends on T068<br>
F074 Partial

- **UI** — Modify `ui/src/pages/IssuesPage.tsx`, `ui/e2e/workspace.spec.ts`

1. Read watchers, issue links and active participants on drawer open. Add authorized subscribe, unsubscribe, create-link and remove-link operations.
2. Refresh presence while visible and expire it on close or disconnect. Roll back optimistic controls if the service rejects a change.

**Acceptance**

- [ ] Two sessions see presence enter and expire.
- [ ] Subscriptions and link edits survive reload and respect permissions.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t078"></a>

##### T078 · Add rich detail editing, hierarchy conversion and adjacent navigation

**UI** · feature · **L** · Depends on T070, T077<br>
F201 Partial

- **UI** — Modify `ui/src/pages/IssuesPage.tsx`, `ui/e2e/workspace.spec.ts`

1. Preserve the originating view and selection for previous and next navigation. Compose rich body editing with hierarchy, subscriber and lifecycle controls.
2. Submit revision-aware changes and refresh both parent and child projections. Show an explicit conflict when another editor changes the issue.

**Acceptance**

- [ ] Navigate filtered results in both directions, convert a subissue and restore an archived issue.
- [ ] Reject hierarchy loops and stale saves.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Views, large collections and keyboard control

<a id="t079"></a>

##### T079 · Persist saved-view edits, favorite folders and personal tab defaults

**Server** · feature · **M** · Depends on T031, T068<br>
F084 Partial · F205 Partial

- **Services** — Modify `crates/services/src/views_search.rs`, `crates/services/src/phase4_areas1_4.rs`
- **Server** — Modify `crates/server/src/rest.rs`, `crates/server/src/route_catalog.rs`, `crates/server/tests/views_search_contract.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/src/openapi.rs`
- **SDK** — Modify `sdk/generated-types.ts`
- **UI** — Modify `ui/src/lib/generated-types.ts`

1. Reuse the existing view PATCH, folder assignment and reorder handlers. Add isolated user and tab defaults, validating ownership and filters before saving.
2. Return independent defaults for each tab and retain existing preferences through upgrades. Update the matching operation types and tests.

**Acceptance**

- [ ] Round-trip four independent tab layouts, filters and folder order.
- [ ] Deny access from another user and preserve existing default behavior.
- [ ] Pass [the required checks](#verification-commands) **Core + V08 + V09 + V10**.

<a id="t080"></a>

##### T080 · Edit personal views, folder order and per-tab preferences

**UI** · feature · **M** · Depends on T079<br>
F084 Partial · F205 Partial

- **UI** — Modify `ui/src/pages/ViewsAndDeletedPage.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/src/App.tsx`, `ui/e2e/workspace.spec.ts`

1. Load the chosen tab’s display and filter state, expose edit and reorder controls and persist favorites through T079.
2. Isolate query state by workspace and user. Restore confirmed values after a failed write and verify reload behavior for all tabs.

**Acceptance**

- [ ] Edit and reload all four work tabs and move favorites between folders.
- [ ] Verify persistence and isolation after account change.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t081"></a>

##### T081 · Virtualize large issue collections and add swimlanes and nested filtering

**UI** · feature · **L** · Depends on T019, T076, T079<br>
F075 Partial · F202 Partial

- **UI** — Modify `ui/src/pages/IssuesPage.tsx`, `ui/package.json`, `ui/bun.lock` · Modify after T019 `ui/e2e/large-workspace.spec.ts`

1. Window rows and cards with stable identifiers and accessible focus. Group lanes and evaluate nested filters using persisted view settings.
2. Submit only the permitted reorder fields. Keep keyboard and pointer interactions stable when items leave the rendered window.

**Acceptance**

- [ ] At 100k issues verify bounded rendered nodes, keyboard focus, filtered drag and persisted defaults.
- [ ] Reordering preserves the workflow pairing.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t082"></a>

##### T082 · Centralize two selectable keyboard maps and palette commands

**UI** · feature · **M** · Depends on T078, T081<br>
F075 Partial · F203 Partial

- **UI** — Modify `ui/src/components/CommandPalette.tsx`, `ui/src/pages/IssuesPage.tsx`, `ui/src/pages/AccountPage.tsx`, `ui/e2e/workspace.spec.ts` · Create `ui/src/lib/shortcuts.ts`

1. Define command IDs, contexts, labels and bindings in one registry. Persist the user’s chosen keymap and expose the same actions in the palette.
2. Suppress conflicting shortcuts during text entry or modal interaction and test command availability and focus restoration for both maps.

**Acceptance**

- [ ] Every registered command has a keyboard case.
- [ ] Changing maps persists.
- [ ] Text inputs, modal focus and disabled commands are protected.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Portfolio and knowledge

<a id="t083"></a>

##### T083 · Build portfolio and release detail journeys

**UI** · feature · **L** · Depends on T052, T066, T070<br>
F094 Broken · F211 Partial

- **UI** — Modify `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/src/components/ProjectPhases.tsx`, `ui/e2e/planning.spec.ts`, `ui/src/App.tsx`

1. Build initiative and release detail routes against the repaired APIs. Bind name, health, target date, parent, phases and release stages to typed controls.
2. Show deployment history, failures and rollback actions with scoped access. Confirm edits survive reload and invalid changes remain recoverable.

**Acceptance**

- [ ] Edit an initiative, apply phases and view stage, deployment and rollback history.
- [ ] Confirm reload and access denial.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t084"></a>

##### T084 · Support nested timelines, multi-team updates and Pulse distribution

**UI** · feature · **L** · Depends on T047, T083<br>
F208 Broken

- **Services** — Modify `crates/services/src/portfolio_and_templates.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs`
- **UI** — Modify `ui/src/pages/RoadmapPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/e2e/planning.spec.ts`

1. Validate timeline movement and nested portfolio permissions in the service, then expose updates and scoped subscriptions.
2. Render multi-team timelines and status updates. Send Pulse through preference-aware delivery and verify restricted projects are omitted.

**Acceptance**

- [ ] Backend validates timeline edits before rendering.
- [ ] An update reaches authorized followers once.
- [ ] Private projects remain hidden.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t085"></a>

##### T085 · Complete nested knowledge navigation, rich embeds, templates, grants and export

**UI** · feature · **L** · Depends on T017, T035, T068, T070<br>
F099 Broken · F209 Partial

- **Services** — Modify `crates/services/src/knowledge.rs`
- **Server** — Modify `crates/server/src/rest_wave2.rs`, `crates/server/tests/knowledge_contract.rs`
- **UI** — Modify `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/knowledge.spec.ts`

1. Authorize each nested page, embedded asset and export dependency before resolving its content. Reuse grant, template and share operations.
2. Compose tree navigation with the collaborative editor, grant management and export controls. Verify revoked access with two independent sessions.

**Acceptance**

- [ ] Validate tree and embed access in the service first.
- [ ] Test two-window edits, revoked exports and round-trip of permitted embedded content.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Inbox and planning

<a id="t086"></a>

##### T086 · Expose priority inbox groups, reminders and delivery preferences

**UI** · feature · **M** · Depends on T047, T068<br>
F105 Partial · F204 Partial

- **UI** — Modify `ui/src/pages/TriageAndInboxPages.tsx`, `ui/e2e/workspace.spec.ts`

1. Group and rank inbox items by priority, reminder state and time. Apply bulk changes through the existing queue operations.
2. Expose per-channel controls, browser permission state and quiet hours. Confirm a changed preference affects subsequent delivery.

**Acceptance**

- [ ] Verify priority order, bulk snooze and wake-up.
- [ ] Channel changes suppress the next digest and browser delivery.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t087"></a>

##### T087 · Add triage controls and cycle exception and capacity views

**UI** · feature · **M** · Depends on T049, T050, T068<br>
F206 Partial · F207 Partial

- **UI** — Modify `ui/src/pages/TriageAndInboxPages.tsx`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/planning.spec.ts`

1. Bind triage settings to required fields, assignment and escalation previews. Surface due, deferred and blocked cases in the queue.
2. Render cycle exceptions, capacity and burndown from service results. Test dates across a team time-zone boundary and a skipped cycle.

**Acceptance**

- [ ] Run required-property checks, rotation, wake-up and escalation.
- [ ] Compare burndown and rollover with service fixtures.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Reporting, governance and administration

<a id="t088"></a>

##### T088 · Connect demand filters, customer updates, dashboards and scheduled reports

**UI** · feature · **L** · Depends on T051, T053, T068<br>
F210 Partial · F212 Partial

- **UI** — Modify `ui/src/pages/CustomersPage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/e2e/admin-journeys.spec.ts`

1. Show deduplicated demand totals with impact and customer filters. Expose a recipient preview before sending a customer update.
2. Enable widget configuration and report scheduling. Verify sharing, reload and role changes against the filtered service results.

**Acceptance**

- [ ] Verify filtered totals, saved widgets, shared access and opt-out using an operator and restricted viewer.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t089"></a>

##### T089 · Build nested rule simulation, approval and recovery controls

**UI** · feature · **L** · Depends on T046, T054, T068<br>
F114 Partial · F213 Partial

- **UI** — Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/components/ProposalReview.tsx`, `ui/e2e/proposals.spec.ts`

1. Build a nested rule editor with priority controls and a side-effect-free preview. Surface failed actions with retry eligibility.
2. Display target changes, approver scope and current revision in proposal review. Refresh state after approval, rejection or conflict.

**Acceptance**

- [ ] Preview priority order, recover a failure and review project, document and issue proposals with both allowed and denied actors.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t090"></a>

##### T090 · Display import source scope, reconciliation, checkpoints and restore

**UI** · feature · **M** · Depends on T061, T068<br>
F123 Partial · F124 Partial · F125 Partial

- **UI** — Modify `ui/src/components/DataTransfer.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/data-transfer.spec.ts`

1. Guide the operator from source selection to manifest review, preflight, live counts and unresolved exceptions. Retain the selected run across restarts.
2. Provide pause, retry, resumable archive restore and explicit reconciliation results. Block success messaging while any required item is unresolved.

**Acceptance**

- [ ] Exercise pause, restart, retry and archive restore.
- [ ] Surface missing references or checksum failures before cutover.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t091"></a>

##### T091 · Unify audit filters, dashboard editing, provider health, policy and queue recovery

**UI** · feature · **M** · Depends on T034, T072, T088, T089, T090<br>
F143 Partial

- **UI** — Modify `ui/src/App.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/e2e/admin-journeys.spec.ts`

1. Link audit filters, service health, provider settings, policy decisions and failed jobs through stable resource and run IDs.
2. Gate controls by capability and require confirmation for retries with effects. Reread the recorded outcome and audit entry after recovery.

**Acceptance**

- [ ] An admin traces a failed import to a retry and audit entry.
- [ ] A restricted actor cannot see or invoke privileged actions.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Native workflows, editor setup and documentation

<a id="t092"></a>

##### T092 · Deliver authorized inbox events through native notifications

**Desktop** · feature · **M** · Depends on T047, T086<br>
F150 Partial

- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/components/NativeMenuBridge.tsx`, `ui/src/pages/TriageAndInboxPages.tsx`

1. Resolve channel preference and current session before dispatching a deduplicated notification through the existing native bridge.
2. Handle OS permission denial and click-through using the canonical link resolver. Suppress content after sign-out and on revoked access.

**Acceptance**

- [ ] A permitted notification opens the intended issue once.
- [ ] Denied OS permission, snooze and a revoked session suppress content.
- [ ] Pass [the required checks](#verification-commands) **Core + V11**.

<a id="t093"></a>

##### T093 · Connect native file selection and drops to issue attachments

**Desktop** · feature · **M** · Depends on T059, T078<br>
F154 Partial

- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/capabilities/default.json`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/components/NativeMenuBridge.tsx`, `ui/src/pages/IssuesPage.tsx`, `ui/e2e/workspace.spec.ts`

1. Route dialog results and drop events through one authorized attachment handler. Validate destination, file type, size and safe path before transfer.
2. Show progress, cancellation and retry. Publish the issue link only after verified storage and refresh detail after restart.

**Acceptance**

- [ ] Choose, drop and cancel files.
- [ ] Reject invalid size, path and unauthorized issue.
- [ ] Reopen the uploaded file after restart.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V11**.

<a id="t094"></a>

##### T094 · Align host-specific MCP setup for Cursor, Claude, Codex, VS Code and Windsurf

**CLI** · feature · **M** · Depends on T065, T068<br>
F155 Partial

- **CLI** — Modify `crates/cli/src/main.rs`
- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/pages/McpHubPage.tsx`

1. Implement host-specific path and configuration adapters shared by the native hub and CLI. Validate the existing file and preserve unrelated settings.
2. Back up before replacing the configuration, then verify discovery and a scoped call in each real host. Restore the previous config on failed validation.

**Acceptance**

- [ ] Each actual host discovers an authorized tool after two installations.
- [ ] Preserve unrelated settings and support rollback on malformed configuration.
- [ ] Pass [the required checks](#verification-commands) **Core + V11**.

<a id="t095"></a>

##### T095 · Test editor secret migration, revocation and real issue links

**Extension** · test · **M** · Depends on T070, T073, T094<br>
F155 Partial · G08

- **Extension** — Modify `extensions/vscode/extension.js`, `extensions/vscode/extension.test.js`, `extensions/vscode/README.md`

1. Exercise the existing SecretStorage transition in a real extension host. Confirm ordinary settings are cleared only after secret persistence succeeds.
2. Create and open an issue against the local API. Verify command errors and recovery after token revocation and prevent logging the key.

**Acceptance**

- [ ] A VS Code host migrates ordinary settings into SecretStorage once, creates and opens the correct issue, then denies access after revocation.
- [ ] Pass [the required checks](#verification-commands) **Core + V12**.

<a id="t096"></a>

##### T096 · Synchronize installed guidance, CLI commands and SDK examples

**Docs** · chore · **M** · Depends on T073, T074, T091, T095<br>
F182 Partial · I7 inferred Docs and maintenance

- **Services** — Modify `crates/services/src/skill_bundle.rs`
- **SDK** — Modify `sdk/README.md`
- **Scripts** — Create `scripts/operator-examples.test.ts`
- **Docs** — Modify `.agents/skills/verk/references/development.md`, `docs/desktop-user-guide.md`, `docs/status/DEVELOPMENT.md`

1. Compare installed agent guidance, user documentation and SDK examples against CLI options, supported hosts and current desktop endpoints.
2. Run documented examples in an isolated workspace and compare the installed bundle against the source. Remove references to retired deployment and queue assumptions.

**Acceptance**

- [ ] Run all documented examples against the current binary.
- [ ] No installed skill recommends the retired web stack or an unsupported client.
- [ ] Pass [the required checks](#verification-commands) **Core + V08 + V09 + V10 + V13 + V12 + V14 + V11 + V07**.

<a id="p6"></a>

### Phase 6 — Reliability and quality assurance

Collect repeatable evidence for access control, recovery, performance, accessibility and package behavior. Any missing environment remains an open qualification.

#### Security, durability and observability

<a id="t097"></a>

##### T097 · Generate the credential, role, resource and transport authorization matrix

**QA** · test · **L** · Depends on T016, T029, T035, T044, T067, T071, T073, T084, T085, T091, T092, T093, T095, T096<br>
F167 Partial · I2 inferred Authorization and security

- **Services** — Modify `crates/services/tests/phase3_core.rs`
- **Server** — Modify `crates/server/tests/authorization_matrix.rs`, `crates/server/tests/teams_contract.rs`, `crates/server/tests/security_audit.rs`

1. Generate allowed and denied cases from caller, credential, role, resource and transport inventories. Include restricted documents, guest projects and revoked sessions.
2. Compare response payloads, database state and outbound effects for each denial. Fail the coverage check for an unclassified action.

**Acceptance**

- [ ] Run HTTP, socket, GraphQL, MCP and SDK cases including OAuth, guest, service accounts and revoked access.
- [ ] Denied cases disclose nothing and leave no changes.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t098"></a>

##### T098 · Inject abrupt termination, storage failures and host power interruption

**QA** · test · **L** · Depends on T027, T061, T090, T093<br>
F161 Partial

- **DB** — Modify `crates/db/tests/crash_recovery.rs`, `crates/db/src/pool.rs`
- **Services** — Modify `crates/services/tests/offline_recovery.rs`
- **Scripts** — Create `scripts/crash-matrix.mts`

1. Inject process and storage faults at write, checkpoint, file replacement and restore boundaries on disposable machines. Include an actual host interruption trial.
2. Reopen with recovery enabled and compare integrity, sidecars, file hashes and effect receipts. Record reproducible failure locations and restore steps.

**Acceptance**

- [ ] Interrupt commits, outbox dispatch, file replacement and restore.
- [ ] Verify integrity, sidecars, checksums and replay after restart on isolated hosts.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t099"></a>

##### T099 · Redact logs, diagnostics and recovery evidence and expose job health

**Services** · fix · **M** · Depends on T027, T097<br>
F169 Partial · I6 inferred Observability

- **Services** — Modify `crates/services/src/operations.rs`, `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/src/rest.rs`, `crates/server/tests/security_audit.rs`, `crates/server/tests/governance_contract.rs`
- **Docs** — Modify `docs/runbooks/incident-response.md`

1. Apply one redaction policy before formatting logs, JSON and ZIP entries. Include queue age, retries, startup degradation and responsible recovery roles.
2. Inspect every output using synthetic marker credentials and retain a redacted incident trial. Require independent review of the production configuration.

**Acceptance**

- [ ] Inject canaries for every credential type.
- [ ] Inspect JSON, ZIP and logs.
- [ ] Stale queue and retry alerts name recovery steps without exposing secrets.
- [ ] Require independent review.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Performance and inclusive access

<a id="t100"></a>

##### T100 · Gate sustained large-workspace performance on reference hardware

**QA** · test · **L** · Depends on T019, T020, T081, T085, T087<br>
F166 Partial

- **Server** — Modify `crates/server/tests/perf_budget.rs`
- **UI** — Modify after T019 `ui/e2e/large-workspace.spec.ts`
- **Scripts** — Modify after T019 `scripts/measure-workspace.mts`
- **CI** — Modify `.github/workflows/desktop.yml`

1. Pin the Phase 2 fixture and hardware profile. Collect repeated cold and warm distributions, rendered latency and peak memory under sustained load.
2. Compare against frozen budgets with a regression control. Block release on missing or failed measurements and retain raw timing data.

**Acceptance**

- [ ] Freeze reviewed Phase 2 time and memory limits.
- [ ] Retain raw p50, p95 and p99 traces for all views and reject an injected regression Also check provisional cached interactions ≤100ms, API p95 list ≤500ms, search and writes ≤750ms, live propagation ≤2s.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t101"></a>

##### T101 · Extend inclusive review across authenticated screens and all interaction states

**QA** · test · **L** · Depends on T009, T016, T021, T029, T070, T071, T072, T080, T082, T083, T084, T085, T086, T087, T088, T089, T090, T091, T095<br>
F170 Partial · F217 Partial

- **UI** — Modify `ui/e2e/accessibility.spec.ts`, `ui/lighthouse.config.cjs`, `ui/src/styles/globals.css` · Modify after T009 `ui/e2e/reference-pages.spec.ts`
- **Docs** — Modify `docs/status/evidence/accessibility.md`

1. Exercise authenticated routes in both themes with keyboard, zoom, motion preferences, loading, empty and failure states. Expand Lighthouse beyond login.
2. Review focus, contrast and screen-reader output in a packaged build. Retain screenshots, automated results and manual findings by platform.

**Acceptance**

- [ ] Cover keyboard, focus, zoom, motion, screen readers, empty, loading and error states in both themes.
- [ ] Verify 4.5 to 1 text contrast, axe and Lighthouse results Require Lighthouse accessibility ≥95.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V15**.

#### Installer and shell qualification

<a id="t102"></a>

##### T102 · Replace matrix printouts with executable package qualification jobs

**CI** · infra · **L** · Depends on T002, T003, T092, T093, T094, T097, T098, T099, T100, T101<br>
F171 Partial · G09 · G12 · G18

- **Scripts** — Modify `scripts/desktop-smoke.mts`, `scripts/verify-desktop-artifacts.mts`, `scripts/installer-matrix.test.ts`
- **CI** — Modify `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml`

1. Replace the matrix-print shortcut with jobs that provision isolated systems, run package-specific commands and collect exit status and version evidence.
2. Validate every format and journey combination using controlled candidates. Block publication on skipped cells and reserve distribution signoff for the signed builds.

**Acceptance**

- [ ] Run disposable OS images for five formats and five journeys.
- [ ] Reject missing logs, skipped cells and package hash mismatches.
- [ ] Keep publication disabled until signed trials pass.
- [ ] Pass [the required checks](#verification-commands) **Core + V16 + V17**.

<a id="t103"></a>

##### T103 · Qualify supported browsers and native shells on the OS matrix

**QA** · test · **M** · Depends on T092, T093, T094, T101, T102<br>
F226 Partial

- **Desktop** — Modify `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/e2e/conformance.spec.ts`
- **Scripts** — Modify `scripts/desktop-smoke.mts`
- **Docs** — Modify `docs/status/evidence/installer-smoke.md`

1. Run the same login, list, create, move and agent journeys in browser and native shells. Verify links, notification permissions and file access.
2. Capture build, OS, browser and WebView versions plus observed accessibility and recovery results. Mark any untested environment explicitly.

**Acceptance**

- [ ] Record versions and outcomes for deep links, permission denial, reconnect, file dialogs, screen readers and browser fallback.
- [ ] Exclude retired remote PWA behavior.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V11 + V17**.

<a id="p7"></a>

### Phase 7 — Final solo desktop release

Make every distribution route fail closed. Approve only the exact rehearsed candidate, retain its predecessor and demonstrate recovery before widening distribution.

#### Updater integrity, parity and promotion controls

<a id="t104"></a>

##### T104 · Require verified updater manifests and installers on every path

**Desktop** · fix · **L** · Depends on T002, T102, T103<br>
F173 Broken · G10

- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tauri.conf.json`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/components/AppUpdater.tsx`
- **Scripts** — Modify `scripts/verify-desktop-artifacts.mts`
- **CI** — Modify `.github/workflows/release-desktop.yml`

1. Make the signed updater manifest mandatory for distribution, with a verified artifact per supported target. Disable the unsigned fallback in the UI and native installation path.
2. Bind downloads to the approved target and digest. Verify again before execution and leave the existing application intact on verification or network failure.

**Acceptance**

- [ ] Remove unverified fallback.
- [ ] Test missing signature, wrong platform, altered download and invalid metadata.
- [ ] No failed check starts installation.
- [ ] Pass [the required checks](#verification-commands) **Core + V11**.

<a id="t105"></a>

##### T105 · Reconcile every legacy row with executable evidence or reviewed disposition

**CI** · fix · **L** · Depends on T005, T008, T043, T063, T065, T067, T074, T096, T097, T099, T100, T101, T103, T104<br>
F185 Broken · G17

- **Scripts** — Modify `scripts/generate-parity-ledger.mts`, `scripts/check-contract-drift.mts`, `scripts/check-release-readiness.mts` · Modify after T002 `scripts/evidence.test.ts`
- **Docs** — Modify `docs/status/parity-mapping.json`, `docs/status/parity-ledger.json`, `docs/status/evidence/catalog.json`, `docs/parity.md`

1. Join every ledger row to a candidate-specific test record, an exercised replacement or a signed scope decision. Keep unproved rows open even if previously marked verified.
2. Regenerate the ledger deterministically, validate both directions of evidence membership and retain raw results independently of the source commit.

**Acceptance**

- [ ] All 952 rows link to current behavior, tested replacements or individually accepted gaps.
- [ ] No automatic exemption for organization rows.
- [ ] Require candidate-specific replay.
- [ ] Pass [the required checks](#verification-commands) **Core + V18 + V02 + V19**.

<a id="t106"></a>

##### T106 · Block publication until the exact candidate passes all release prerequisites

**CI** · fix · **M** · Depends on T002, T102, T104, T105<br>
F184 Broken · G18

- **Site** — Modify `site/app.js`
- **Scripts** — Modify `scripts/check-release-readiness.mts` · Create `scripts/publication.test.ts`
- **CI** — Modify `.github/workflows/release-desktop.yml`, `.github/workflows/deploy-site.yml`

1. Make publication and site promotion depend on a trusted preflight job. Resolve artifacts by immutable digest instead of rebuilding them for publication.
2. Verify platform signatures, readiness, approvals and candidate provenance together. Ensure a failed prerequisite cannot update release metadata or public links.

**Acceptance**

- [ ] A stale artifact, unsigned package, omitted readiness run or absent approval prevents publication and site promotion.
- [ ] Verify only the tested digest can be promoted Evaluate tagged tasks by release scope.
- [ ] Require prerequisites before publishing and separate post-release monitoring evidence from preflight.
- [ ] Pass [the required checks](#verification-commands) **Core + V14 + V20**.

#### Platform signing and provenance

<a id="t107"></a>

##### T107 · Sign, notarize, staple and verify macOS DMGs

**CI** · infra · **M** · Depends on T104<br>
F177 Partial · G11

- **Scripts** — Modify `scripts/verify-desktop-artifacts.mts` · Modify after T102 `scripts/installer-matrix.test.ts`
- **CI** — Modify `.github/workflows/release-desktop.yml`
- **Docs** — Modify `docs/runbooks/macos-signing.md`

1. Sign the packaged application and DMG using protected release credentials. Submit for notarization and staple the returned ticket.
2. Verify signatures and Gatekeeper acceptance on an independent Mac, including offline validation. Bind results to the actual DMG digest.

**Acceptance**

- [ ] Gatekeeper accepts the exact distributed DMG on a clean Mac.
- [ ] Reject an unstapled or tampered sample and retain redacted proof.
- [ ] Pass [the required checks](#verification-commands) **Core + V16 + V17**.

<a id="t108"></a>

##### T108 · Require Authenticode on Windows NSIS and MSI packages

**CI** · infra · **M** · Depends on T104<br>
F178 Partial · G11

- **Scripts** — Modify `scripts/verify-desktop-artifacts.mts` · Modify after T102 `scripts/installer-matrix.test.ts`
- **CI** — Modify `.github/workflows/release-desktop.yml`
- **Docs** — Modify `docs/runbooks/windows-signing.md`

1. Apply timestamped Authenticode signatures to shipped executables and both Windows installer types in a protected job.
2. Validate certificate chains, timestamps and package identity on a clean Windows host. Keep this evidence separate from the updater signature.

**Acceptance**

- [ ] Verify trusted signatures and timestamps for both formats.
- [ ] Reject unsigned installers even when updater signatures exist.
- [ ] Pass [the required checks](#verification-commands) **Core + V16 + V17**.

<a id="t109"></a>

##### T109 · Verify DEB and AppImage identity, provenance and checksums

**CI** · infra · **M** · Depends on T104<br>
F179 Partial

- **Desktop** — Modify `crates/desktop/tauri.conf.json`
- **Scripts** — Modify `scripts/verify-desktop-artifacts.mts` · Modify after T102 `scripts/installer-matrix.test.ts`
- **CI** — Modify `.github/workflows/release-desktop.yml`

1. Validate DEB metadata, AppImage desktop integration and architecture. Produce checksums and signed build provenance for both outputs.
2. Verify the attestation before installing in clean supported environments. Check launch, link handling and removal against the packaged version.

**Acceptance**

- [ ] Confirm distribution metadata and signed digest against the build and install both packages on clean supported systems.
- [ ] Altered bytes fail.
- [ ] Pass [the required checks](#verification-commands) **Core + V11 + V16 + V17**.

#### Upgrade, rollback and distribution

<a id="t110"></a>

##### T110 · Rehearse signed previous-version upgrades with preflight backups

**Desktop** · test · **L** · Depends on T098, T106, T107, T108, T109<br>
F174 Partial

- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/components/AppUpdater.tsx`
- **Scripts** — Modify `scripts/desktop-smoke.mts`
- **Docs** — Modify `docs/status/evidence/installer-smoke.md`

1. Start from the previous signed version with an existing test workspace. Verify disk space, database and file backup before installing the approved update.
2. Interrupt download and installation on disposable hosts, then resume or restore. Record application identity, data counts and negative tamper tests.

**Acceptance**

- [ ] Run every supported upgrade path.
- [ ] Confirm backup precedes mutation, interrupted downloads recover and an invalid package leaves the old version usable.
- [ ] Pass [the required checks](#verification-commands) **Core + V11 + V17**.

<a id="t111"></a>

##### T111 · Rehearse offline binary and data rollback after new writes

**Desktop** · test · **L** · Depends on T061, T110<br>
F176 Partial · G12

- **Services** — Modify `crates/services/src/operations.rs`
- **Desktop** — Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`
- **UI** — Modify `ui/src/pages/SettingsHubPage.tsx`
- **Scripts** — Modify `scripts/desktop-smoke.mts`
- **Docs** — Modify `docs/runbooks/desktop-cutover.md`

1. Retain the exact prior binary with its compatible database and file snapshot. Preserve changes made since upgrade through a verified export before rollback.
2. Restore offline with the app stopped and reconcile files, sidecars and new writes. Stop downgrade safely if reconciliation cannot preserve changes.

**Acceptance**

- [ ] Restore the matched prior executable, compatible database, sidecars and files.
- [ ] Reconcile later changes or block downgrade with an export.
- [ ] Never open an incompatible database.
- [ ] Pass [the required checks](#verification-commands) **Core + V11 + V17**.

<a id="t112"></a>

##### T112 · Run the solo release decision, staged distribution and rollback monitoring

**CI** · infra · **L** · Depends on T096, T103, T106, T111<br>
F184 Broken · I6 inferred Observability

- **Scripts** — Modify `scripts/check-release-readiness.mts` · Modify after T106 `scripts/publication.test.ts`
- **CI** — Modify `.github/workflows/release-desktop.yml`
- **Docs** — Modify `docs/runbooks/desktop-cutover.md`, `docs/runbooks/incident-response.md`, `docs/status/RELEASE_READINESS.md`

1. Freeze a clean revision and collect all prerequisite attestations, migration rehearsals, signed package journeys, support guidance and named approval.
2. Promote only the tested artifacts in stages. Monitor startup, upgrade, data integrity and incident reports, stop on a critical failure and exercise the previous-version recovery procedure.

**Acceptance**

- [ ] Require a clean frozen revision, contractual and package evidence, owners and signed release decision.
- [ ] Prove a simulated bad update halts rollout and triggers rollback.
- [ ] Keep unapproved releases blocked Promote in stages only after preflight evidence for tasks 001–111 is available.
- [ ] Pass [the required checks](#verification-commands) **Core + V18 + V21 + V20 + V19 + V17 + V08 + V09 + V10 + V12 + V14 + V11 + V07**.

<a id="p8"></a>

### Phase 8 — Organizations and enterprise controls

Apply shared membership and identity controls across real organization boundaries. Repeat sensitive journeys after deprovisioning and restoration.

#### Private teams and workspace administration

<a id="t113"></a>

##### T113 · Enforce private-team policy, delegated roles and credential revocation across organizations

**Services** · feature · **L** · Depends on T044, T097, T112<br>
F216 Partial · F134 Partial

- **Services** — Modify `crates/services/src/teams.rs`, `crates/services/src/auth.rs`, `crates/services/src/identity_extra.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/teams_contract.rs`

1. Compute effective access for private and nested teams, including delegated administrators and scoped service identities. Protect the final owner and recovery route.
2. Withdraw sessions, grants and connected credentials when membership changes require it. Retest equivalent access over API, agent and browser transports.

**Acceptance**

- [ ] Check nesting, removal, ownership transfer and recovery.
- [ ] Membership changes revoke access on every transport without affecting another workspace.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t114"></a>

##### T114 · Add multi-workspace private-team policy, domain restrictions and delegated roles to workspace directory

**UI** · feature · **M** · Depends on T113<br>
F216 Partial

- **UI** — Modify `ui/src/components/WorkspaceDirectory.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/directory.spec.ts`

1. Extend the verified `WorkspaceDirectory.tsx` (`F062` Done) with allowed email domain restrictions, private-team policy controls and delegated role management.
2. Confirm policy updates refresh effective permissions and block non-admin actions in multi-workspace browser tests.

**Acceptance**

- [ ] Domain restrictions, private-team policy enforcement and delegated role changes persist across reload and deny non-admin callers.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t115"></a>

##### T115 · Expose organization sign-in, private-team policy and credential administration

**UI** · feature · **M** · Depends on T072, T091, T113, T114<br>
F216 Partial

- **UI** — Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/AccountPage.tsx`, `ui/e2e/admin-journeys.spec.ts`

1. Unify configured identity providers, provisioning status, private-team controls and credential revocation under workspace administration.
2. Preview the affected users and verify a recovery route before enforcing policy. Display audit results for a successful or denied change.

**Acceptance**

- [ ] An admin configures and tests a provider and deprovisions a user.
- [ ] Verify scope boundaries, audit history and local recovery.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Cross-workspace acceptance

<a id="t116"></a>

##### T116 · Qualify all eight open organization checks across two isolated workspaces

**QA** · test · **L** · Depends on T016, T017, T038, T072, T085, T089, T097, T115<br>
F016 Partial · F018 Partial · F099 Partial · F114 Partial · F131 Broken · F134 Partial · F136 Broken · F167 Partial · I1 inferred Auth

- **Server** — Modify `crates/server/tests/identity_integrations_contract.rs`, `crates/server/tests/authorization_matrix.rs`
- **UI** — Modify `ui/e2e/knowledge.spec.ts`, `ui/e2e/admin-journeys.spec.ts`
- **Docs** — Modify `docs/runbooks/desktop-cutover.md`

1. Exercise the ten open P8 rows with two workspaces, multiple roles and real provider sandboxes. Include role changes during editing and proposal approval.
2. Repeat after backup restoration and verify provider revocation, actor attribution and data separation. Attach the results to the organization candidate.

**Acceptance**

- [ ] Retain real provider, SCIM, passkey and Slack sandbox results.
- [ ] Revoke a collaborator during an edit, check approval separation and repeat the authorization matrix after restore.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V18 + V21 + V19 + V08 + V09 + V10 + V12 + V14 + V11**.

<a id="pL8"></a>

### L8 — Asks, Reviews and integrations

Extend the desktop architecture with permission-scoped portals, provider review workflows and manageable connectors.

#### Portal, connector and review storage

<a id="t117"></a>

##### T117 · Add migration `0010` for scoped requests, conversations, provider installations and review state

**DB** · feature · **M** · Depends on T116<br>
F219 Partial · F220 Pending · F221 Partial

- **DB** — Create `crates/db/migrations/0010_portals_reviews_extensions.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`

1. Register migration `0010_portals_reviews_extensions` for missing portal records, scoped conversation membership, provider installations and review revision state. Preserve existing Ask identities.
2. Define workspace uniqueness, event deduplication and revocation behavior. Validate a populated upgrade and rollback using the supported backup path.

**Acceptance**

- [ ] Migrate existing links and retain scope.
- [ ] Verify tenant keys, unique delivery IDs and revocation boundaries on fresh and upgraded databases.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Provider lifecycle

<a id="t118"></a>

##### T118 · Validate extension manifests, grant scopes, installation health and revocation

**Server** · feature · **L** · Depends on T117<br>
F221 Partial

- **Services** — Modify `crates/services/src/identity_extra.rs`, `crates/services/src/integrations.rs`, `crates/services/src/events.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs`

1. Validate manifest identity, requested scopes and callback ownership. Bind installation and consent to the workspace and encrypted credential store.
2. Track health and key rotation. Disable delivery immediately on revocation and reject callbacks for removed or over-scoped installations.

**Acceptance**

- [ ] Reject excessive grants and malformed manifests.
- [ ] Rotate or revoke access while queued callbacks are pending and verify health transitions.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t119"></a>

##### T119 · Implement Teams, Jira, design and calendar adapters with diagnostics and replay

**Services** · feature · **L** · Depends on T118<br>
F214 Partial

- **Services** — Modify `crates/services/src/integrations.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/jobs.rs`, `crates/services/src/lib.rs` · Create `crates/services/src/connectors.rs`
- **Server** — Modify `crates/server/src/rest_completion.rs`, `crates/server/tests/inbound_and_mcp.rs`

1. Implement Teams, Jira, design and calendar connectors behind the installation contract with provider-specific event parsing and mapping.
2. Route retries through the receipt store and expose redacted status. Use sandbox fixtures for consent, duplicate events, revocation and replay.

**Acceptance**

- [ ] For each provider exercise authorization, ingestion, duplicate handling, retry, revoked permissions and redacted health using a sandbox.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Requests and code review services

<a id="t120"></a>

##### T120 · Add scoped Ask forms, requester conversations, approvals and status

**Server** · feature · **L** · Depends on T071, T117<br>
F219 Partial

- **Services** — Modify `crates/services/src/webhooks_inbound.rs`, `crates/services/src/customers_inbox.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/tests/inbound_and_mcp.rs`

1. Bind form versions, requester identity, messages and approvals to a scoped request. Enforce requester access separately from staff visibility.
2. Create the linked issue exactly once after the required decision. Return only requester-visible messages and state changes to the portal.

**Acceptance**

- [ ] Only the verified requester can view a thread.
- [ ] Test approval before issue creation, rate limits, revoked access and status synchronization.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t121"></a>

##### T121 · Implement provider-authorized review inbox, diffs, threads, criteria and merge checks

**Server** · feature · **L** · Depends on T118<br>
F220 Pending

- **Services** — Create `crates/services/src/reviews.rs` · Modify `crates/services/src/lib.rs`, `crates/services/src/integrations.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` · Create `crates/server/tests/review_contract.rs`

1. Resolve repository permissions through the connected provider and retrieve review inbox, diff, criteria, checks and threads for a pinned head revision.
2. Recheck authority, head revision, unresolved feedback and required checks immediately before a human-confirmed merge. Persist the attributable result.

**Acceptance**

- [ ] Test denied repositories, changed head revisions, unresolved threads, failed checks and explicitly authorized merge.
- [ ] Never merge stale revisions.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Extension, requester and reviewer clients

<a id="t122"></a>

##### T122 · Expose extension discovery, consent, health, replay and removal

**UI** · feature · **M** · Depends on T119<br>
F214 Partial · F221 Partial

- **UI** — Modify `ui/src/App.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/admin-journeys.spec.ts` · Create `ui/src/pages/ExtensionsPage.tsx`

1. List installed and available extensions with publishers, capabilities and requested permissions. Present consent before activating an installation.
2. Expose delivery health, scoped replay and removal. Clear sensitive views and queued actions immediately after revocation.

**Acceptance**

- [ ] Install a scoped connector, inspect failed delivery, retry once, revoke and verify data isolation.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t123"></a>

##### T123 · Build portal designer, requester status and approver views

**UI** · feature · **L** · Depends on T120<br>
F219 Partial

- **UI** — Modify `ui/src/App.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx` · Create `ui/src/pages/RequestsPage.tsx`, `ui/e2e/requests.spec.ts`

1. Bind a versioned form designer to the portal service and preview the published fields. Support verified requester access to status and discussion.
2. Show internal approval separately from the public thread and test a second requester’s access before and after approval.

**Acceptance**

- [ ] Publish a form, submit, converse, approve and track.
- [ ] Verify another requester cannot access the thread.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="t124"></a>

##### T124 · Build the review inbox, diff, discussion and explicit merge workflow

**UI** · feature · **L** · Depends on T118, T121<br>
F220 Pending

- **UI** — Modify `ui/src/App.tsx` · Create `ui/src/pages/ReviewsPage.tsx`, `ui/e2e/reviews.spec.ts`

1. Show an authorized review queue with pinned diffs, criteria and inline discussion. Refresh checks after every head change.
2. Require a separate confirmation for merge and render the provider result. Invalidate stale local approval when new commits arrive.

**Acceptance**

- [ ] View a scoped diff, resolve comments, refresh changed checks and require confirmation before an authorized merge.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="pL9"></a>

### L9 — AI and agent workflows

Bound model access, spending and repository execution. Preserve evidence and a human decision before any shared change.

#### Run storage, retrieval and delegated access

<a id="t125"></a>

##### T125 · Persist delegated runs, budgets, evidence, findings and human decisions

**DB** · feature · **M** · Depends on T116, T117<br>
F222 Partial · F223 Partial · F224 Pending · F225 Partial

- **DB** — Create `crates/db/migrations/0011_agent_runs.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`

1. Register migration `0011_agent_runs` extending agent runs with workspace budgets, reservations, delegated permission scope, output evidence and decision history.
2. Make reservation and release atomic and bind findings to immutable run and revision IDs. Retain prior claims and test recovery after interruption.

**Acceptance**

- [ ] Concurrent budget reservations respect limits.
- [ ] Enforce workspace and actor scope, rollback compatibility and immutable decision history.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t126"></a>

##### T126 · Gate generation by permission, explicit provider selection and spending limits

**Services** · feature · **L** · Depends on T035, T113, T125<br>
F222 Partial

- **Services** — Create `crates/services/src/model_gateway.rs` · Modify `crates/services/src/lib.rs`, `crates/services/src/embeddings.rs`, `crates/services/src/views_search.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` · Create `crates/server/tests/ai_policy.rs`

1. Require explicit workspace opt-in and configured provider credentials. Resolve document access before retrieval, redact context and reserve budget before sending.
2. Generate cited drafts, suggestions and summaries outside write transactions. Account for actual usage, release unused reservations and refuse overspend.

**Acceptance**

- [ ] Feature defaults off.
- [ ] Denied context stays local, source links resolve to visible documents, and concurrent requests cannot exceed the limit.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t127"></a>

##### T127 · Version skill installation and bind delegated work to approvals and attributable results

**Services** · feature · **L** · Depends on T046, T125<br>
F225 Partial

- **Services** — Modify `crates/services/src/agents.rs`, `crates/services/src/governance.rs`, `crates/services/src/skill_bundle.rs`, `crates/services/tests/agents_contract.rs`
- **Server** — Modify `crates/server/src/mcp.rs`

1. Version the installed skill manifest and bind each assignment to an actor, limited grant, target, expiry and approval policy.
2. Provide cancellation, resumable claims and attributable results through the existing agent and tool interfaces. Recheck permission before any proposed effect.

**Acceptance**

- [ ] Test grant, expiration, cancel, scoped resumption, replay denial and human approval before changing shared state.
- [ ] Pass [the required checks](#verification-commands) **Core**.

#### Isolated execution and supervised review

<a id="t128"></a>

##### T128 · Validate proposed changes in isolated workspaces and prepare reviewed pull requests

**Services** · feature · **L** · Depends on T121, T126, T127<br>
F223 Partial

- **Services** — Modify `crates/services/src/agents.rs`, `crates/services/src/jobs.rs`, `crates/services/src/lib.rs`, `crates/services/tests/agents_contract.rs` · Create `crates/services/src/isolated_runs.rs`

1. Provision a disposable isolated checkout with bounded time, resources and approved commands. Keep host credentials unavailable and use an unprotected working branch.
2. Collect diffs and validation results. Require independent human approval before sharing a pull request and destroy the temporary execution environment afterward.

**Acceptance**

- [ ] An ephemeral worker cannot read host secrets, write protected branches or exceed time and resource limits.
- [ ] Failed tests block handoff and publication requires human approval.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t129"></a>

##### T129 · Run review criteria against a pinned diff and store attributable findings

**Services** · feature · **L** · Depends on T121, T126, T127<br>
F224 Pending

- **Services** — Modify after T121 `crates/services/src/reviews.rs` · Modify `crates/services/src/jobs.rs`
- **Server** — Modify `crates/server/src/mcp.rs` · Modify after T121 `crates/server/tests/review_contract.rs`

1. Evaluate explicitly selected criteria against the authorized pinned diff. Record the criterion, location, revision and reason for each finding.
2. Deduplicate findings on retry and invalidate changed lines. Preserve reviewer responses and dismissal history without granting automatic merge authority.

**Acceptance**

- [ ] Anchor findings to revision and line, invalidate stale results, deduplicate repeat runs and preserve dismissal rationale.
- [ ] No automatic merge.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t130"></a>

##### T130 · Expose drafts, suggestions, summaries, budgets and human review for agent output

**UI** · feature · **L** · Depends on T124, T128, T129<br>
F222 Partial · F223 Partial · F224 Pending · F225 Partial

- **UI** — Modify `ui/src/pages/McpHubPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/components/ProposalReview.tsx` · Modify after T124 `ui/src/pages/ReviewsPage.tsx` · Create `ui/e2e/agent-review.spec.ts`

1. Show permission-aware suggestions, citations, projected cost and remaining budget. Connect agent claims to progress, validation output and cancellation.
2. Require independent approval for shared changes and allow explicit resolution of review findings. Make failed or stale approvals visibly non-executable.

**Acceptance**

- [ ] Verify evidence links, cost display, cancellation, independent reviewer approval and dismissal.
- [ ] Unapproved output cannot publish or mutate records.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

<a id="pL10"></a>

### L10 — Platform qualification

Retest supported browser and desktop builds with the extended feature set and preserve the explicit mobile scope decision.

#### Platform scope and supported-client trials

<a id="t131"></a>

##### T131 · Record the explicit mobile exclusion and reopening requirements

**Docs** · chore · **S** · Depends on T116<br>
F227 Pending · G16

- **Scripts** — Modify after T001 `scripts/read-plan.test.ts`
- **Docs** — Modify `docs/desktop-plan.md`

1. Preserve the existing mobile exclusion. Document the separate decision required for connectivity, identity, data protection, offline sync and platform ownership.
2. Define reopening tests for iOS and Android covering touch, share, push, camera and background sync. Keep both platforms outside the current delivery claim.

**Acceptance**

- [ ] The scope test requires mobile.included to remain false and decision to remain accepted_gap.
- [ ] The documentation lists approved transport, touch, share, push, camera and background sync as prerequisites for reopening.
- [ ] No mobile delivery credit is awarded.
- [ ] Pass [the required checks](#verification-commands) **Core + V01**.

<a id="t132"></a>

##### T132 · Repeat desktop and browser certification on the extended product

**QA** · test · **M** · Depends on T122, T123, T125, T130, T131<br>
F226 Partial

- **UI** — Modify `ui/e2e/accessibility.spec.ts`, `ui/e2e/conformance.spec.ts`
- **Scripts** — Modify `scripts/desktop-smoke.mts`
- **Docs** — Modify `docs/status/evidence/installer-smoke.md`

1. Rebuild the supported desktop and browser matrix with portals, reviews, connectors and agent workflows enabled. Use the release package and current supported runtimes.
2. Retest upgrades, authentication, accessibility, offline recovery and reconnection. Record any unsupported environment without implying mobile qualification.

**Acceptance**

- [ ] Exercise final workflows on supported WebViews and browsers.
- [ ] Record accessibility, connectivity, upgrades and limitations.
- [ ] Do not claim mobile or remote PWA support.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V15 + V17**.

<a id="pL11"></a>

### L11 — Final enterprise certification

Deliver optional usage controls, localize the extended client and retest the entire integrated candidate before enterprise signoff.

#### Optional entitlements

<a id="t133"></a>

##### T133 · Implement optional organization entitlements and usage accounting

**Services** · feature · **L** · Depends on T113, T116, T125, T132<br>
F229 Pending

- **DB** — Create `crates/db/migrations/0012_entitlements.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`
- **Services** — Create `crates/services/src/entitlements.rs` · Modify `crates/services/src/lib.rs`
- **Server** — Modify `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` · Create `crates/server/tests/entitlements.rs`

1. Register migration `0012_entitlements` for optional entitlements, policy changes and deduplicated usage events. Default existing workspaces to unchanged local behavior.
2. Enforce scoped quotas at the service boundary and expose administrative totals by period. Reconcile concurrent events, reservations and reversals.

**Acceptance**

- [ ] Disabled mode preserves local use.
- [ ] Repeated events count once per organization.
- [ ] Enforce configured limits in services and prevent cross-tenant reporting.
- [ ] Pass [the required checks](#verification-commands) **Core**.

<a id="t134"></a>

##### T134 · Expose usage, allowances and policy changes to authorized administrators

**UI** · feature · **M** · Depends on T133<br>
F229 Pending

- **UI** — Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/App.tsx`, `ui/e2e/admin-journeys.spec.ts`

1. Display allowances, usage periods and disabled-state behavior only to permitted administrators. Bind changes to audited policy endpoints.
2. Preview the effect of adjustments, confirm the change and reload totals. Check denial and isolation using a separate organization.

**Acceptance**

- [ ] Show accurate period totals and audit each adjustment.
- [ ] Deny ordinary members and preserve local behavior when disabled.
- [ ] Pass [the required checks](#verification-commands) **Core + V07**.

#### Localization and enterprise release

<a id="t135"></a>

##### T135 · Localize desktop workflows and verify layout and accessible formatting

**UI** · feature · **L** · Depends on T132, T134<br>
F228 Partial

- **UI** — Modify `ui/src/main.tsx`, `ui/src/lib/appearance.ts`, `ui/e2e/accessibility.spec.ts`, `ui/src/pages/AccountPage.tsx`, `ui/src/pages/AuthPages.tsx`, `ui/src/pages/CustomersPage.tsx`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/src/pages/IssuesPage.tsx`, `ui/src/pages/McpHubPage.tsx`, `ui/src/pages/OAuthAuthorizePage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/pages/PublicSharePage.tsx`, `ui/src/pages/QuickCapturePage.tsx`, `ui/src/pages/RoadmapPage.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/TriageAndInboxPages.tsx`, `ui/src/pages/ViewsAndDeletedPage.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx` · Create `ui/src/lib/localization.ts`, `ui/e2e/localization.spec.ts`

1. Move user-visible strings to locale resources and use locale-aware date, number and plural formatting. Respect writing direction and saved user preferences.
2. Run pseudo-localized and right-to-left layouts through critical workflows, keyboard navigation and screen readers. Resolve clipping and missing translations.

**Acceptance**

- [ ] Run pseudo-localized, right-to-left and locale-sensitive number and date cases across supported workflows without clipped controls or untranslated critical errors.
- [ ] Pass [the required checks](#verification-commands) **Core + V07 + V15**.

<a id="t136"></a>

##### T136 · Certify enterprise scale, isolation, recovery and monitored cutover

**QA** · test · **L** · Depends on T112, T116, T132, T135<br>
F228 Partial

- **Server** — Modify `crates/server/tests/perf_budget.rs`, `crates/server/tests/authorization_matrix.rs`
- **Scripts** — Modify `scripts/desktop-smoke.mts`
- **CI** — Modify `.github/workflows/desktop.yml`
- **Docs** — Modify `docs/runbooks/desktop-cutover.md`, `docs/runbooks/incident-response.md`, `docs/status/RELEASE_READINESS.md`

1. Rebuild and requalify the final candidate with enterprise workloads, tenant separation, accessibility, localization, verified migration and recovery under fault injection.
2. Run the cutover and post-write rollback rehearsals, collect independent reviews and require named approval with a monitoring and incident response record.

**Acceptance**

- [ ] Rerun the full candidate, role, package and accessibility gates.
- [ ] Stress multi-workspace workloads and exercise outages, recovery and rollback after writes.
- [ ] Require independent evidence and named approval before final signoff.
- [ ] Pass [the required checks](#verification-commands) **Core + V15 + V18 + V21 + V19 + V17 + V08 + V09 + V10 + V12 + V14 + V11 + V07**.

## Master ordered task list

IDs give a valid execution order. Each row contains its prerequisite IDs, all file actions, the acceptance scenario and the applicable [command set](#verification-commands). Follow an ID to its step-by-step work.

| Order | Phase | App | Task | Size | Files | Prerequisites | Acceptance and checks |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [T001](#t001) | 1 | UI | Fix raw localhost fallback copy breaking Playwright auth and account journeys | S | Modify `ui/src/pages/AuthPages.tsx`, `ui/src/components/AccountPasskeys.tsx`, `ui/e2e/workspace.spec.ts` | None | Replace visible raw http://localhost URLs in passkey fallback links on /login and /account with descriptive product copy while keeping the localhost href. All 25 Playwright browser tests pass on installed Chrome. **Core + V07** |
| [T002](#t002) | 1 | CI | Bind contract, status and release evidence to an immutable candidate | L | Modify `scripts/read-plan.mts`, `scripts/read-plan.test.ts`, `scripts/check-status-plan-coverage.mts`, `scripts/generate-parity-ledger.mts`, `scripts/check-contract-drift.mts`, `scripts/check-release-readiness.mts`, `scripts/evidence.mts`, `scripts/evidence.test.ts`, `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml` | T001 | Resolve a signed CI artifact by source SHA and digest. Reject stale 774e04d catalog entries, missing, untrusted and mismatched results. Local checks never promote unverified rows. **Core + V02** |
| [T003](#t003) | 1 | CI | Audit tracked .data provenance and enforce clean package inputs on every build | S | Modify `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml`, `scripts/package-inputs.mts`, `scripts/package-inputs.test.ts`, `scripts/verify-desktop-artifacts.mts`, `docs/status/RELEASE_READINESS.md` | None | Record owner disposition for the 1,908 tracked .data paths. A synthetic database or secret in any extracted installer or resource bundle fails inspection without printing its content. **Core + V03** |
| [T004](#t004) | 1 | QA | Reproduce the tagged application in an isolated test environment | M | Modify `scripts/capture-reference-issue.mts`, `docs/status/DEVELOPMENT.md` · Create `scripts/reference-environment.mts`, `scripts/reference-environment.test.ts` | T003 | Resolve aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e. Two clean starts complete login and teardown without contacting production or seeding the desktop database. **Core + V04** |
| [T005](#t005) | 1 | CI | Extract and reconcile all 952 legacy contracts from the tag | L | Modify `scripts/generate-parity-ledger.mts`, `docs/parity.md`, `docs/status/parity-mapping.json`, `docs/status/parity-ledger.json` · Create `scripts/extract-reference.mts`, `scripts/extract-reference.test.ts` | T004 | Two runs yield identical row IDs and both schemas. Report additions and removals, preserve reviewed permissions and track 908 solo and 44 organization rows. **Core + V05** |
| [T006](#t006) | 1 | QA | Inventory authorized workspaces, clients and environment boundaries | M | Modify `docs/status/DEVELOPMENT.md`, `scripts/capture-reference-issue.mts` · Create `scripts/consumer-inventory.test.ts` | T004 | List every consenting consumer, credential scope and fixture owner. Deny production mutation and redact identifiers. Missing authorization blocks live capture. **Core + V06** |
| [T007](#t007) | 1 | QA | Run identical authenticated HTTP, GraphQL, MCP and browser journeys against both targets | L | Modify `crates/server/tests/surface_parity.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/mcp_contract.rs`, `ui/e2e/conformance.spec.ts`, `ui/playwright.config.ts` · Create `scripts/compare-targets.mts` | T002, T005, T006 | Separate adapters register test users, normalize only unstable values and flag a deliberately changed response, role denial or cursor. **Core + V07** |
| [T008](#t008) | 1 | QA | Record sanitized HTTP fixtures for all 307 reference routes | L | Modify `scripts/capture-reference-issue.mts`, `docs/status/reference/issue.json`, `crates/server/tests/surface_parity.rs` · Create `scripts/capture-http.mts` | T007 | Replay each applicable success, invalid input, denial and stale-write case. Preserve response shape, status and side effects. Fail if secrets survive. **Core** |
| [T009](#t009) | 1 | QA | Capture all 99 reference pages in both themes | L | Modify `ui/playwright.config.ts`, `ui/e2e/accessibility.spec.ts` · Create `ui/e2e/reference-pages.spec.ts` | T007 | Retain exactly 198 labeled images per viewport with fixed time, fonts and data. Reject missing pages, login redirects and unreviewed masks. **Core + V07** |
| [T010](#t010) | 1 | QA | Validate seven Linear source selections with read-only canaries | M | Modify `crates/services/src/import_export/issues.graphql`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/linear_contract.rs`, `sdk/linear-documents.test.ts` | T006, T007 | Validate each query against the pinned schema, then record paginated authorized results with no mutations. Reject malformed selections and scope loss. **Core + V08 + V09 + V10** |
| [T011](#t011) | 1 | CI | Enforce router, OpenAPI, DTO and protocol inventory drift checks | M | Modify `crates/server/src/openapi.rs`, `crates/server/tests/openapi_contract.rs`, `crates/server/tests/route_catalog.rs`, `crates/cli/tests/export_types.rs`, `scripts/check-contract-drift.mts`, `.github/workflows/desktop.yml` | T002, T005 | An omitted operation, changed DTO or snapshot difference breaks CI. Exported UI and SDK types agree with the CLI. **Core + V10** |
| [T012](#t012) | 1 | QA | Exercise real migrated databases and browser failure paths in CI | M | Modify `crates/server/tests/surface_parity.rs`, `ui/e2e/helpers.ts`, `ui/e2e/conformance.spec.ts`, `.github/workflows/desktop.yml` | T003, T007, T011 | The harness detects a deliberately missing column, denied mutation and injected transport error. No negative control fails silently. Retain redacted Vitest and Playwright results. **Core + V07** |
| [T013](#t013) | 2 | Services | Add one-use browser handoff tokens for WebView and non-localhost passkeys | M | Modify `crates/services/src/passkeys.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/route_catalog.rs`, `crates/server/tests/phase4_completion_contract.rs` | T012 | Issue and consume single-use AuthCeremony handoff tokens over loopback without leaking credentials or permitting replay. **Core** |
| [T014](#t014) | 2 | Desktop | Wire native WebView passkey handoff and physical authenticator verification | M | Modify `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`, `ui/src/lib/passkeys.ts` | T013 | Launch trusted loopback browser handoff from the installed Tauri WebView when WebAuthn is unsupported, return via verk:// callback, and retain physical authenticator evidence. **Core + V11** |
| [T015](#t015) | 2 | Services | Qualify interrupted collaborative writes, offline reconnect and mid-edit revocation | M | Modify `crates/services/src/knowledge.rs`, `crates/server/src/collab.rs`, `crates/db/src/triggers.rs`, `crates/server/tests/knowledge_contract.rs` | T013 | Prove interrupted binary writes, cross-process SQLite updates, search-index consistency and mid-session grant revocation deny further saves. **Core** |
| [T016](#t016) | 2 | UI | Verify passkey re-enrollment of retired version-0 records and fallback UX | M | Modify `ui/src/pages/AuthPages.tsx`, `ui/src/components/AccountPasskeys.tsx`, `ui/e2e/passkeys.spec.ts` | T014 | Exercise retired webauthnVersion=0 re-enrollment prompts, browser handoff completion and password fallback cancellation without exposing raw localhost URLs. **Core + V07 + V11** |
| [T017](#t017) | 2 | UI | Verify collaborative editor retry, conflict reconciliation and revocation states across reconnect | M | Modify `ui/src/lib/collaboration.ts`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/knowledge.spec.ts` | T015 | Prove disconnected edits stay visibly unsaved until acknowledged after reconnect, epoch replacements prompt conflict reconciliation and revoked sessions stop writing. **Core + V07** |
| [T018](#t018) | 2 | Services | Replace manual SAML XML and HMAC parsing with saml-rs X.509 XML-DSIG verification | L | Modify `crates/services/src/federated_auth.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/tests/phase4_completion_contract.rs` | T013 | Use declared saml-rs crate with per-workspace X.509 IdP metadata and AuthCeremony request correlation. Test IdP login succeeds; reject tampering, replay, expiration and wrong tenant, audience or destination. **Core** |
| [T019](#t019) | 2 | QA | Build an isolated 100k issue and 1M activity benchmark | M | Modify `crates/server/tests/perf_budget.rs` · Create `ui/e2e/large-workspace.spec.ts`, `scripts/measure-workspace.mts` | T012 | Assert fixture cardinality and retain cold and warm list, board and search p50, p95, p99 and peak memory with hardware metadata. Production starts empty. **Core + V07** |
| [T020](#t020) | 2 | Domain | Qualify ranked search and parser compatibility on Windows | M | Modify `crates/domain/src/search.rs`, `crates/services/src/views_search.rs`, `crates/server/tests/views_search_contract.rs`, `crates/server/tests/perf_budget.rs` | T019 | Compare parsed filters, typo handling and stable result order on reference cases across 100k issues. Save timings for the Phase 6 limit. **Core** |
| [T021](#t021) | 2 | UI | Compare the first Vite login page in both themes | S | Modify after T009 `ui/e2e/reference-pages.spec.ts` · Modify `ui/e2e/accessibility.spec.ts`, `ui/src/styles/globals.css` | T009 | Both deterministic snapshots pass with no unreviewed differences. A focus or contrast regression fails. **Core + V07** |
| [T022](#t022) | 3 | DB | Extend schema comparison to partial indexes, raw SQL constraints and runtime behavior | L | Modify `crates/db/tests/phase3_db.rs`, `crates/db/tests/migration_upgrade.rs`, `scripts/compare-schema.mts`, `scripts/compare-schema.test.ts` | T005, T013 | Detect omitted partial indexes, raw SQL constraints, defaults, foreign keys and cascades. Record intentional SQLite translations and fail on unresolved differences. **Core** |
| [T023](#t023) | 3 | QA | Qualify persistent OS keyring recovery on macOS Keychain and Linux Secret Service | M | Modify `crates/services/src/secrets.rs`, `.github/workflows/desktop.yml`, `docs/desktop-user-guide.md` | T013 | Run native_key_survives_a_cold_process on macOS and Linux (Windows passed at f1846d6). Locked vaults preserve ciphertext and .master-key-id without overwriting keys. **Core** |
| [T024](#t024) | 3 | Server | Verify release-build loopback port lock, WebSocket origin checks and packaged CSP | S | Modify `crates/server/tests/hardening.rs`, `crates/desktop/tests/native_contract.rs`, `.github/workflows/desktop.yml` | T007 | Release builds reject non-23817 ports and spoofed HTTP/WebSocket origins; packaged capabilities enforce least privilege. **Core** |
| [T025](#t025) | 3 | Server | Limit public intake and narrow desktop permissions | M | Modify `crates/server/src/rate_limit.rs`, `crates/server/src/middleware.rs`, `crates/server/src/rest_inbound.rs`, `crates/desktop/capabilities/default.json`, `crates/desktop/tauri.conf.json`, `crates/server/tests/hardening.rs` | T024 | Flooded Ask and authentication calls return 429 before writing. Test recovery and verify packaged CSP blocks unapproved resources. **Core + V11** |
| [T026](#t026) | 3 | DB | Add migration 0008 for durable effect receipts, delivery outbox and scoped external entity maps | L | Create `crates/db/migrations/0008_effects_and_source_map.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs` | T022 | Register migration 0008 after 0001-0007. Uniqueness prevents replay across restarts without merging tenants. Upgrade, rollback and integrity checks pass. **Core** |
| [T027](#t027) | 3 | Services | Recover startup failures and make recurring effects replay-safe | L | Modify `crates/services/src/lib.rs`, `crates/services/src/jobs.rs`, `crates/server/src/lib.rs`, `crates/services/src/integrations.rs`, `crates/services/tests/jobs_contract.rs` | T026 | Kill after each of 17 job effects before acknowledgement. Replay local effects once and reconcile ambiguous external deliveries without blind retries. Surface degraded startup health. **Core** |
| [T028](#t028) | 3 | Services | Qualify trusted HTTPS mail relay delivery, bounce handling and restart replay | M | Modify `crates/services/src/delivery.rs`, `crates/services/src/jobs.rs`, `crates/server/tests/oauth_and_roadmap.rs` | T023, T025, T027 | Extend MailAdapter with notification/digest envelopes, HTTPS relay TLS verification, idempotent restart replay and zero credential leakage in logs. **Core** |
| [T029](#t029) | 3 | UI | Verify account recovery error states, throttling and disabled-relay UX in browser | S | Modify `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/e2e/password-reset.spec.ts` | T028 | Extend password-reset.spec.ts to verify 429 rate-limit messages, expired-link UX and disabled-relay responses without exposing implementation terms or tokens. **Core + V07** |
| [T030](#t030) | 3 | DB | Map every source entity, relationship and unresolved reference | M | Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/import_export_contract.rs` | T026 | Import duplicate external IDs in separate workspaces without collision. Retry forward references and reconcile or explicitly report each orphan. **Core** |
| [T031](#t031) | 3 | Services | Add migration 0009 for nested teams, workspace labels, aliases and cross-team portfolios | L | Create `crates/db/migrations/0009_workspace_hierarchy.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`, `crates/services/src/teams.rs`, `crates/services/src/portfolio_and_templates.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/teams_contract.rs` | T030 | Preserve canonical identifiers and membership through rename and reparent. Reject cycles and private team leakage. **Core** |
| [T032](#t032) | 3 | Services | Preserve exact workflow states, duplicate links and intake decisions | M | Modify `crates/services/src/issues.rs`, `crates/services/src/workflow.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/import_export/linear.rs`, `crates/server/tests/workflow_contract.rs` | T031 | Round-trip equal-category states with distinct IDs. Reordering sends only status and order plus revision metadata. Duplicate resolution and stale updates preserve links. **Core** |
| [T033](#t033) | 3 | Services | Separate archive, tombstone, automatic close and recovery behavior | M | Modify `crates/services/src/issues.rs`, `crates/services/src/issues_extra.rs`, `crates/services/src/operations.rs`, `crates/services/src/jobs.rs`, `crates/server/tests/surface_parity.rs` | T027, T032 | Test scheduled close, cascading visibility, retention edges and repeated restoration across linked records. **Core** |
| [T034](#t034) | 3 | Services | Record actor and resource audit entries for every successful mutation | L | Modify `crates/services/src/teams.rs`, `crates/services/src/reporting.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest.rs`, `crates/server/tests/security_audit.rs` | T027, T031 | Cross-check the write inventory including SCIM rename. Every committed change has a filterable redacted record. Denials leave data unchanged. **Core** |
| [T035](#t035) | 4 | Services | Enforce document permissions on workspace list, search, export and sharing | L | Modify `crates/services/src/knowledge.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/knowledge_contract.rs` | T015, T031, T034 | Guests cannot discover titles, snippets, parents or bodies of restricted pages. Revoke a share and verify link denial, expected response and unaffected authorized access. **Core** |
| [T036](#t036) | 4 | Services | Complete portfolio detail, multi-initiative associations and release-stage APIs | M | Modify `crates/services/src/planning.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs` | T022, T031 | Build on repaired initiative PATCH to support parent/sub-initiatives, ProjectInitiative links, project-state transitions and release-stage queries with team isolation. **Core** |
| [T037](#t037) | 4 | Server | Add external requester verification, abuse throttling and status lookup for Ask intake | S | Modify `crates/services/src/webhooks_inbound.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/tests/inbound_and_mcp.rs` | T025, T034 | Build on verified Ask intake to enforce per-link and global 429 limits before DB writes, issue scoped requester status tokens and audit Ask link rotation. **Core** |
| [T038](#t038) | 4 | Services | Authenticate Slack commands, shortcuts and interactive events by mapped member and channel | L | Modify `crates/services/src/webhooks_inbound.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `docs/integrations/slack.md`, `crates/server/tests/inbound_and_mcp.rs`, `crates/server/src/rest_inbound.rs` | T023, T027, T031, T034 | Verify the signed raw body, resolve the exact member and team, process each event once, deny missing mappings and retain the actor. **Core** |
| [T039](#t039) | 4 | Services | Align email setup with signed intake and sender attribution | M | Modify `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `docs/integrations/email-intake.md`, `crates/server/tests/phase4_completion_contract.rs` | T023, T027, T034 | Exercise documented setup against signed mail. Reject invalid credentials, suppress loops and duplicates and attach the correct customer. **Core** |
| [T040](#t040) | 4 | Services | Replace custom SSO HMAC callbacks with openidconnect code exchange for GitHub, Google and OIDC | L | Modify `crates/services/src/federated_auth.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs` | T023, T024, T031 | Use declared openidconnect crate and workspace-scoped credentials with AuthCeremony state and PKCE outside SQLite write transactions. Enforce issuer, nonce and audience checks across sandboxes. **Core** |
| [T041](#t041) | 4 | Services | Prove crash-recovery and missed-interval catch-up for team-scoped scheduled automations | M | Modify `crates/services/src/workflow.rs`, `crates/services/src/jobs.rs`, `crates/services/src/events.rs`, `crates/services/tests/jobs_contract.rs`, `crates/server/tests/workflow_contract.rs` | T027, T034 | Prove crash-before-ack replay executes once per team slot via 0008 effect receipts and missed windows catch up without altering event-handler order. **Core** |
| [T042](#t042) | 4 | Services | Restore domain facts and outbound subscription payloads | L | Modify `crates/services/src/events.rs`, `crates/services/src/integrations.rs`, `crates/db/src/triggers.rs`, `crates/services/tests/event_inventory.rs` | T005, T027, T034 | Compare all 83 facts and 45 webhook names with captured payloads. Verify search, webhooks, notifications and synchronous automations run in order with handler isolation. **Core** |
| [T043](#t043) | 4 | Services | Deliver both webhook formats with filters and safe replay | M | Modify `crates/services/src/integrations.rs`, `crates/services/src/events.rs`, `crates/services/src/jobs.rs`, `crates/services/tests/event_inventory.rs`, `crates/services/tests/jobs_contract.rs` | T042 | Independent subscribers validate signatures, selected event types, stable delivery IDs and retry backoff. Revocation stops queued deliveries Revoke an active subscription during retry and verify isolation. **Core** |
| [T044](#t044) | 4 | Services | Align SCIM Groups with docs/integrations/saml-scim.md (scimGroupRoles, link-existing POST, empty-not-delete DELETE and audit) | L | Modify `crates/services/src/scim.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs` | T031, T034, T042 | Implement Team.scimGroupRoles mapping, link existing teams on POST /Groups, empty non-owner memberships on DELETE /Groups/{id} instead of deleting Team, and audit all SCIM group mutations. **Core** |
| [T045](#t045) | 4 | Services | Filter Sentry events and map severity with durable delivery IDs | M | Modify `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `docs/integrations/sentry.md`, `crates/server/tests/phase4_completion_contract.rs` | T027, T042 | Replay a signed event with changed text and verify one issue. Check ignored classes, priority mapping and invalid signatures. **Core** |
| [T046](#t046) | 4 | Services | Extend reviewed proposals to document and project changes | L | Modify `crates/services/src/governance.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/governance_contract.rs`, `crates/server/src/rest_extra.rs` | T034, T035, T036, T042 | Apply explicit target policies. Test self-approval denial, changed permissions, stale revisions, rejection, idempotent approval and traceable execution. **Core** |
| [T047](#t047) | 4 | Services | Dispatch email, digests and browser notifications according to preferences | L | Modify `crates/services/src/customers_inbox.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest_phase4_b.rs`, `crates/services/tests/customer_reporting_security.rs` · Modify after T028 `crates/services/src/delivery.rs` | T027, T028, T042 | Test quiet hours, channel opt-out, snooze, batching and retry across restart. A revoked recipient gets no payload. **Core** |
| [T048](#t048) | 4 | Services | Compute selectable snapshot ranges and drillable capacity and dependency risks | M | Modify `crates/services/src/reporting.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest.rs`, `crates/services/tests/reporting_contract.rs` | T031, T042 | Fixed history produces reproducible totals across boundaries and empty ranges. Every visible risk resolves to authorized records. **Core** |
| [T049](#t049) | 4 | Services | Implement triage rotations, mandatory properties, wake-up and SLA escalation | L | Modify `crates/services/src/workflow.rs`, `crates/services/src/phase4_areas1_4.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/workflow_contract.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/rest.rs` | T032, T041, T047 | Test missing properties, holidays, absent assignees, repeated wake-up and escalation cancellation after resolution. **Core** |
| [T050](#t050) | 4 | Services | Compute recurring cycles, exceptions, capacity and burndown | M | Modify `crates/services/src/planning_extra.rs`, `crates/services/src/schedules.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest.rs`, `crates/server/tests/planning_contract.rs`, `crates/server/src/rest_completion.rs`, `crates/server/src/rest_extra.rs` | T027, T042 | Verify skipped weeks, time-zone transitions, carryover and capacity against a known event timeline. **Core** |
| [T051](#t051) | 4 | Services | Aggregate customer demand and track authorized outbound updates | M | Modify `crates/services/src/customers_inbox.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4_b.rs`, `crates/services/tests/customer_reporting_security.rs`, `crates/server/src/rest.rs` | T037, T039, T047 | Deduplicate requests and reconcile filtered impact. Opt-out suppresses delivery while permitted messages retain history. **Core** |
| [T052](#t052) | 4 | Services | Attach commits and deployment events to release stages | L | Modify `crates/services/src/planning.rs`, `crates/services/src/phase4_areas5_12.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs` | T036, T043 | Replay out-of-order deployments, failed stages and rollback. History preserves commit, actor and team isolation. **Core** |
| [T053](#t053) | 4 | Services | Calculate metric dimensions and schedule scoped dashboard reports | L | Modify `crates/services/src/reporting.rs`, `crates/services/src/governance.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest_completion.rs`, `crates/services/tests/reporting_contract.rs`, `crates/services/src/phase4_completion.rs`, `crates/server/src/rest_extra.rs`, `crates/server/src/rest_phase4_b.rs` | T047, T048 | Compare grouped metrics with fixture totals. Recheck recipient access before scheduled delivery and suppress duplicate schedules. **Core** |
| [T054](#t054) | 4 | Services | Evaluate nested automation rules with priority and simulation | M | Modify `crates/services/src/workflow.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/workflow_contract.rs`, `crates/server/src/rest.rs` | T041, T042 | Dry runs cause no effects. Preview matches execution, deterministic priority resolves ties, and failed runs can resume once. **Core** |
| [T055](#t055) | 4 | Services | Persist source manifests, run state, checkpoints and reconciliation reports | L | Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/server/src/rest.rs`, `crates/services/tests/import_export_contract.rs` | T010, T027, T030 | Reject unsupported sources before enqueueing. Pause, resume and retry at each stage. Counts identify skipped, rejected and unresolved records. **Core** |
| [T056](#t056) | 4 | Services | Discover all authorized teams, identities and historical graph pages | L | Modify `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export/issues.graphql`, `crates/services/tests/linear_contract.rs` · Create `crates/services/src/import_export/discovery.graphql` | T031, T032, T033, T055 | Validate selections against the pinned schema, exhaust all cursors including archived items and flag missing scopes before cutover. **Core** |
| [T057](#t057) | 4 | Services | Import identities, workflows, identifiers, graph edges and history in dependency order | L | Modify `crates/services/src/import_export.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/tests/linear_contract.rs`, `crates/services/tests/import_export_contract.rs` | T023, T035, T042, T056 | Reconcile assignments, aliases, comments, dependencies and historical states against a multi-team source. Preserve original IDs without leaking permissions. **Core** |
| [T058](#t058) | 4 | Services | Reconcile attribution, tombstones and incremental changes | L | Modify `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export.rs`, `crates/services/tests/import_export_contract.rs` | T057 | Replaying overlapping pages and a crash boundary yields the same graph. New edits and deletions appear once under their original authors. **Core** |
| [T059](#t059) | 4 | Services | Transfer authenticated media and rewrite embedded references | L | Modify `crates/services/src/storage.rs`, `crates/services/src/import_export/linear.rs`, `crates/services/src/import_export.rs`, `crates/services/tests/import_export_contract.rs` | T057 | Stream outside write transactions. Verify checksum, URL scope, retry and local rendering after source disconnection. Reject unsafe or missing content. **Core** |
| [T060](#t060) | 4 | Services | Version complete portable archives with file checksums and private retrieval | L | Modify `crates/services/src/import_export/archive.rs`, `crates/services/src/import_export.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest_wave2.rs`, `crates/services/tests/import_export_contract.rs` | T058, T059 | Round-trip all mapped records, permissions, history and media. Reject traversal, corruption and expired or foreign downloads. Verify cleanup. **Core** |
| [T061](#t061) | 4 | Services | Rehearse independent restoration and post-write recovery twice | L | Modify `crates/services/src/operations.rs`, `crates/services/src/import_export/archive.rs`, `crates/services/tests/offline_recovery.rs`, `docs/runbooks/backup-restore.md` | T060 | Restore into an empty workspace without Linear. Reconcile counts, edges, permissions, checksums and subsequent edits twice. Failed restores leave prior data usable Include RUP-1 with unchanged identity, workflow, media and history on repeat import. **Core** |
| [T062](#t062) | 4 | Server | Implement workspace Relay connections, filters and compatible mutations | L | Modify `crates/server/src/graphql.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/snapshots/current_graphql_schema.graphql` | T031, T032, T035, T042 | Check cursor stability, page boundaries, invalid filters, stale revisions and hidden resources using a workspace with two teams. **Core** |
| [T063](#t063) | 4 | Server | Qualify Team and Linear GraphQL profiles separately | L | Modify `crates/server/src/graphql.rs`, `crates/server/tests/graphql_contract.rs`, `crates/server/tests/snapshots/current_graphql_schema.graphql`, `crates/server/src/route_catalog.rs` | T007, T062 | Replay all 51 Team and 116 Linear roots including nested selections and error shapes. Exact diffs have a reviewed disposition Verify both profile SDL snapshots independently. **Core** |
| [T064](#t064) | 4 | Server | Restore both tool catalogs, caller restrictions and replay behavior | L | Modify `crates/server/src/mcp.rs`, `crates/server/tests/mcp_contract.rs`, `crates/server/tests/snapshots/mcp_contract.json` | T007, T035, T046, T060 | Exercise 81 Verk and 45 Linear tool contracts including destructive, personal-only and guest cases. Replayed writes have no duplicate effects. **Core** |
| [T065](#t065) | 4 | Server | Restore resources, prompts, shared identifiers and access semantics | M | Modify `crates/server/src/mcp.rs`, `crates/server/tests/mcp_contract.rs`, `crates/server/tests/snapshots/mcp_contract.json` | T064 | Snapshot listings and read prompts and resources using aliases. Restricted and revoked links disclose nothing across profiles. **Core** |
| [T066](#t066) | 4 | Server | Exercise existing phase-template lifecycle and portfolio contract | M | Modify `crates/services/src/phase_templates.rs`, `crates/server/src/rest_wave2.rs`, `crates/server/tests/planning_contract.rs`, `crates/server/tests/surface_parity.rs` | T031, T036, T052 | Create, update, apply, then delete a template. Applied phases retain order and isolation. Unauthorized writes and repeat application are covered. **Core** |
| [T067](#t067) | 4 | Server | Close remaining HTTP and server-action differences through shared services | L | Modify `crates/server/src/route_catalog.rs`, `crates/server/src/openapi.rs`, `crates/server/src/rest.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/surface_parity.rs`, `crates/server/tests/openapi_contract.rs`, `crates/server/src/rest_wave2.rs`, `crates/server/src/rest_extra.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/src/rest_phase4_b.rs`, `crates/server/src/rest_inbound.rs` | T008, T038, T040, T043, T044, T045, T049, T050, T051, T053, T054, T060, T063, T065, T066 | Classify all 307 HTTP and 108 action rows. Replay preserved behavior and test approved replacements, denials and conflicts. No unexplained difference remains. **Core** |
| [T068](#t068) | 4 | CLI | Publish typed operation contracts for client work | M | Modify `crates/server/src/openapi.rs`, `crates/cli/src/main.rs`, `crates/cli/tests/export_types.rs`, `sdk/openapi-operations.json`, `sdk/generated-types.ts`, `ui/src/lib/generated-types.ts` | T067 | Check the manifest against the router and generate both DTO copies. Current operations have request, response and error types with no stale names. **Core + V08 + V09 + V10** |
| [T069](#t069) | 5 | Server | Resolve canonical workspace, team and nested object identifiers | M | Modify `crates/server/src/lib.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest.rs`, `crates/services/src/teams.rs`, `crates/server/tests/teams_contract.rs` | T031, T067 | Resolve aliases within the requested workspace only. Test duplicate team keys, changed slugs, denied membership and missing objects without first-team fallback. **Core** |
| [T070](#t070) | 5 | UI | Preserve browser and native destinations through redirects and login | M | Modify `ui/src/App.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx`, `crates/desktop/src/lib.rs`, `ui/e2e/workspace.spec.ts` | T069 | Open project, document, view and issue links with nested IDs, query and fragment preserved. Invalid links show an explicit error. **Core + V07 + V11** |
| [T071](#t071) | 5 | UI | Connect Ask rate-limit recovery, requester tracking link and revoked-link UX | S | Modify `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/e2e/conformance.spec.ts` | T037, T068 | Display requester tracking links, actionable 429 retry guidance and clear revoked-link states in browser tests. **Core + V07** |
| [T072](#t072) | 5 | UI | Connect workspace provider setup and real browser sign-in | M | Modify `ui/src/pages/AuthPages.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/admin-journeys.spec.ts` | T018, T040, T068 | Verify SAML, GitHub, Google and generic OIDC return to the correct workspace. Canceled logins and provider failures preserve local access. **Core + V07** |
| [T073](#t073) | 5 | SDK | Type all SDK operations and exercise them against a running server | L | Modify `sdk/verk.ts`, `sdk/operations.test.ts`, `sdk/verk.test.ts`, `ui/e2e/conformance.spec.ts` | T068 | Run at least the 39 audited methods including grants, reviews, templates, sharing and proposals. Assert success, schema errors, revoked access and conflicts. **Core + V07 + V08 + V09 + V10** |
| [T074](#t074) | 5 | SDK | Pin and run the upstream SDK against the compatibility profile | M | Modify `sdk/package.json`, `sdk/bun.lock`, `sdk/linear-documents.test.ts` · Create `sdk/upstream.test.ts` | T063, T073 | An unchanged caller traverses pages, writes and handles errors through local URLs with external access disabled. **Core + V08 + V09 + V10** |
| [T075](#t075) | 5 | UI | Connect issue templates and durable draft management | M | Modify `ui/src/pages/IssuesPage.tsx`, `ui/src/components/IssueSchedule.tsx`, `ui/e2e/workspace.spec.ts` | T068 | Save, reload, edit and publish a draft once. Templates populate fields without overwriting unsaved content. **Core + V07** |
| [T076](#t076) | 5 | UI | Autosave rich composer properties with retry and conflict handling | M | Modify `ui/src/pages/IssuesPage.tsx`, `ui/src/components/IssueSchedule.tsx`, `ui/e2e/workspace.spec.ts` | T075 | Reopen after interruption with formatting, labels and scheduling intact. A concurrent revision cannot be silently overwritten. **Core + V07** |
| [T077](#t077) | 5 | UI | Manage participants, watchers, links and presence in the issue drawer | M | Modify `ui/src/pages/IssuesPage.tsx`, `ui/e2e/workspace.spec.ts` | T068 | Two sessions see presence enter and expire. Subscriptions and link edits survive reload and respect permissions. **Core + V07** |
| [T078](#t078) | 5 | UI | Add rich detail editing, hierarchy conversion and adjacent navigation | L | Modify `ui/src/pages/IssuesPage.tsx`, `ui/e2e/workspace.spec.ts` | T070, T077 | Navigate filtered results in both directions, convert a subissue and restore an archived issue. Reject hierarchy loops and stale saves. **Core + V07** |
| [T079](#t079) | 5 | Server | Persist saved-view edits, favorite folders and personal tab defaults | M | Modify `crates/services/src/views_search.rs`, `crates/server/src/rest.rs`, `crates/server/src/route_catalog.rs`, `crates/server/tests/views_search_contract.rs`, `crates/server/src/rest_phase4.rs`, `crates/services/src/phase4_areas1_4.rs`, `crates/server/src/openapi.rs`, `ui/src/lib/generated-types.ts`, `sdk/generated-types.ts` | T031, T068 | Round-trip four independent tab layouts, filters and folder order. Deny access from another user and preserve existing default behavior. **Core + V08 + V09 + V10** |
| [T080](#t080) | 5 | UI | Edit personal views, folder order and per-tab preferences | M | Modify `ui/src/pages/ViewsAndDeletedPage.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/src/App.tsx`, `ui/e2e/workspace.spec.ts` | T079 | Edit and reload all four work tabs and move favorites between folders. Verify persistence and isolation after account change. **Core + V07** |
| [T081](#t081) | 5 | UI | Virtualize large issue collections and add swimlanes and nested filtering | L | Modify `ui/src/pages/IssuesPage.tsx`, `ui/package.json`, `ui/bun.lock` · Modify after T019 `ui/e2e/large-workspace.spec.ts` | T019, T076, T079 | At 100k issues verify bounded rendered nodes, keyboard focus, filtered drag and persisted defaults. Reordering preserves the workflow pairing. **Core + V07** |
| [T082](#t082) | 5 | UI | Centralize two selectable keyboard maps and palette commands | M | Modify `ui/src/components/CommandPalette.tsx`, `ui/src/pages/IssuesPage.tsx`, `ui/src/pages/AccountPage.tsx`, `ui/e2e/workspace.spec.ts` · Create `ui/src/lib/shortcuts.ts` | T078, T081 | Every registered command has a keyboard case. Changing maps persists. Text inputs, modal focus and disabled commands are protected. **Core + V07** |
| [T083](#t083) | 5 | UI | Build portfolio and release detail journeys | L | Modify `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/src/components/ProjectPhases.tsx`, `ui/e2e/planning.spec.ts`, `ui/src/App.tsx` | T052, T066, T070 | Edit an initiative, apply phases and view stage, deployment and rollback history. Confirm reload and access denial. **Core + V07** |
| [T084](#t084) | 5 | UI | Support nested timelines, multi-team updates and Pulse distribution | L | Modify `ui/src/pages/RoadmapPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `crates/services/src/portfolio_and_templates.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/planning_contract.rs`, `ui/e2e/planning.spec.ts` | T047, T083 | Backend validates timeline edits before rendering. An update reaches authorized followers once. Private projects remain hidden. **Core + V07** |
| [T085](#t085) | 5 | UI | Complete nested knowledge navigation, rich embeds, templates, grants and export | L | Modify `crates/services/src/knowledge.rs`, `crates/server/src/rest_wave2.rs`, `crates/server/tests/knowledge_contract.rs`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/knowledge.spec.ts` | T017, T035, T068, T070 | Validate tree and embed access in the service first. Test two-window edits, revoked exports and round-trip of permitted embedded content. **Core + V07** |
| [T086](#t086) | 5 | UI | Expose priority inbox groups, reminders and delivery preferences | M | Modify `ui/src/pages/TriageAndInboxPages.tsx`, `ui/e2e/workspace.spec.ts` | T047, T068 | Verify priority order, bulk snooze and wake-up. Channel changes suppress the next digest and browser delivery. **Core + V07** |
| [T087](#t087) | 5 | UI | Add triage controls and cycle exception and capacity views | M | Modify `ui/src/pages/TriageAndInboxPages.tsx`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/e2e/planning.spec.ts` | T049, T050, T068 | Run required-property checks, rotation, wake-up and escalation. Compare burndown and rollover with service fixtures. **Core + V07** |
| [T088](#t088) | 5 | UI | Connect demand filters, customer updates, dashboards and scheduled reports | L | Modify `ui/src/pages/CustomersPage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/e2e/admin-journeys.spec.ts` | T051, T053, T068 | Verify filtered totals, saved widgets, shared access and opt-out using an operator and restricted viewer. **Core + V07** |
| [T089](#t089) | 5 | UI | Build nested rule simulation, approval and recovery controls | L | Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/components/ProposalReview.tsx`, `ui/e2e/proposals.spec.ts` | T046, T054, T068 | Preview priority order, recover a failure and review project, document and issue proposals with both allowed and denied actors. **Core + V07** |
| [T090](#t090) | 5 | UI | Display import source scope, reconciliation, checkpoints and restore | M | Modify `ui/src/components/DataTransfer.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/data-transfer.spec.ts` | T061, T068 | Exercise pause, restart, retry and archive restore. Surface missing references or checksum failures before cutover. **Core + V07** |
| [T091](#t091) | 5 | UI | Unify audit filters, dashboard editing, provider health, policy and queue recovery | M | Modify `ui/src/App.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/e2e/admin-journeys.spec.ts` | T034, T072, T088, T089, T090 | An admin traces a failed import to a retry and audit entry. A restricted actor cannot see or invoke privileged actions. **Core + V07** |
| [T092](#t092) | 5 | Desktop | Deliver authorized inbox events through native notifications | M | Modify `ui/src/components/NativeMenuBridge.tsx`, `ui/src/pages/TriageAndInboxPages.tsx`, `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs` | T047, T086 | A permitted notification opens the intended issue once. Denied OS permission, snooze and a revoked session suppress content. **Core + V11** |
| [T093](#t093) | 5 | Desktop | Connect native file selection and drops to issue attachments | M | Modify `crates/desktop/src/lib.rs`, `crates/desktop/capabilities/default.json`, `ui/src/components/NativeMenuBridge.tsx`, `ui/src/pages/IssuesPage.tsx`, `crates/desktop/tests/native_contract.rs`, `ui/e2e/workspace.spec.ts` | T059, T078 | Choose, drop and cancel files. Reject invalid size, path and unauthorized issue. Reopen the uploaded file after restart. **Core + V07 + V11** |
| [T094](#t094) | 5 | CLI | Align host-specific MCP setup for Cursor, Claude, Codex, VS Code and Windsurf | M | Modify `crates/cli/src/main.rs`, `crates/desktop/src/lib.rs`, `crates/desktop/tests/native_contract.rs`, `ui/src/pages/McpHubPage.tsx` | T065, T068 | Each actual host discovers an authorized tool after two installations. Preserve unrelated settings and support rollback on malformed configuration. **Core + V11** |
| [T095](#t095) | 5 | Extension | Test editor secret migration, revocation and real issue links | M | Modify `extensions/vscode/extension.js`, `extensions/vscode/extension.test.js`, `extensions/vscode/README.md` | T070, T073, T094 | A VS Code host migrates ordinary settings into SecretStorage once, creates and opens the correct issue, then denies access after revocation. **Core + V12** |
| [T096](#t096) | 5 | Docs | Synchronize installed guidance, CLI commands and SDK examples | M | Modify `.agents/skills/verk/references/development.md`, `crates/services/src/skill_bundle.rs`, `docs/desktop-user-guide.md`, `sdk/README.md`, `docs/status/DEVELOPMENT.md` · Create `scripts/operator-examples.test.ts` | T073, T074, T091, T095 | Run all documented examples against the current binary. No installed skill recommends the retired web stack or an unsupported client. **Core + V08 + V09 + V10 + V13 + V12 + V14 + V11 + V07** |
| [T097](#t097) | 6 | QA | Generate the credential, role, resource and transport authorization matrix | L | Modify `crates/server/tests/authorization_matrix.rs`, `crates/services/tests/phase3_core.rs`, `crates/server/tests/teams_contract.rs`, `crates/server/tests/security_audit.rs` | T016, T029, T035, T044, T067, T071, T073, T084, T085, T091, T092, T093, T095, T096 | Run HTTP, socket, GraphQL, MCP and SDK cases including OAuth, guest, service accounts and revoked access. Denied cases disclose nothing and leave no changes. **Core** |
| [T098](#t098) | 6 | QA | Inject abrupt termination, storage failures and host power interruption | L | Modify `crates/db/tests/crash_recovery.rs`, `crates/db/src/pool.rs`, `crates/services/tests/offline_recovery.rs` · Create `scripts/crash-matrix.mts` | T027, T061, T090, T093 | Interrupt commits, outbox dispatch, file replacement and restore. Verify integrity, sidecars, checksums and replay after restart on isolated hosts. **Core** |
| [T099](#t099) | 6 | Services | Redact logs, diagnostics and recovery evidence and expose job health | M | Modify `crates/services/src/operations.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest.rs`, `crates/server/tests/security_audit.rs`, `crates/server/tests/governance_contract.rs`, `docs/runbooks/incident-response.md` | T027, T097 | Inject canaries for every credential type. Inspect JSON, ZIP and logs. Stale queue and retry alerts name recovery steps without exposing secrets. Require independent review. **Core** |
| [T100](#t100) | 6 | QA | Gate sustained large-workspace performance on reference hardware | L | Modify `crates/server/tests/perf_budget.rs`, `.github/workflows/desktop.yml` · Modify after T019 `ui/e2e/large-workspace.spec.ts`, `scripts/measure-workspace.mts` | T019, T020, T081, T085, T087 | Freeze reviewed Phase 2 time and memory limits. Retain raw p50, p95 and p99 traces for all views and reject an injected regression Also check provisional cached interactions ≤100ms, API p95 list ≤500ms, search and writes ≤750ms, live propagation ≤2s. **Core + V07** |
| [T101](#t101) | 6 | QA | Extend inclusive review across authenticated screens and all interaction states | L | Modify `ui/e2e/accessibility.spec.ts`, `ui/lighthouse.config.cjs`, `ui/src/styles/globals.css`, `docs/status/evidence/accessibility.md` · Modify after T009 `ui/e2e/reference-pages.spec.ts` | T009, T016, T021, T029, T070, T071, T072, T080, T082, T083, T084, T085, T086, T087, T088, T089, T090, T091, T095 | Cover keyboard, focus, zoom, motion, screen readers, empty, loading and error states in both themes. Verify 4.5 to 1 text contrast, axe and Lighthouse results Require Lighthouse accessibility ≥95. **Core + V07 + V15** |
| [T102](#t102) | 6 | CI | Replace matrix printouts with executable package qualification jobs | L | Modify `.github/workflows/desktop.yml`, `.github/workflows/release-desktop.yml`, `scripts/desktop-smoke.mts`, `scripts/verify-desktop-artifacts.mts`, `scripts/installer-matrix.test.ts` | T002, T003, T092, T093, T094, T097, T098, T099, T100, T101 | Run disposable OS images for five formats and five journeys. Reject missing logs, skipped cells and package hash mismatches. Keep publication disabled until signed trials pass. **Core + V16 + V17** |
| [T103](#t103) | 6 | QA | Qualify supported browsers and native shells on the OS matrix | M | Modify `ui/e2e/conformance.spec.ts`, `crates/desktop/tests/native_contract.rs`, `scripts/desktop-smoke.mts`, `docs/status/evidence/installer-smoke.md` | T092, T093, T094, T101, T102 | Record versions and outcomes for deep links, permission denial, reconnect, file dialogs, screen readers and browser fallback. Exclude retired remote PWA behavior. **Core + V07 + V11 + V17** |
| [T104](#t104) | 7 | Desktop | Require verified updater manifests and installers on every path | L | Modify `crates/desktop/src/lib.rs`, `crates/desktop/tauri.conf.json`, `ui/src/components/AppUpdater.tsx`, `scripts/verify-desktop-artifacts.mts`, `.github/workflows/release-desktop.yml`, `crates/desktop/tests/native_contract.rs` | T002, T102, T103 | Remove unverified fallback. Test missing signature, wrong platform, altered download and invalid metadata. No failed check starts installation. **Core + V11** |
| [T105](#t105) | 7 | CI | Reconcile every legacy row with executable evidence or reviewed disposition | L | Modify `scripts/generate-parity-ledger.mts`, `scripts/check-contract-drift.mts`, `docs/status/parity-mapping.json`, `docs/status/parity-ledger.json`, `docs/status/evidence/catalog.json`, `docs/parity.md`, `scripts/check-release-readiness.mts` · Modify after T002 `scripts/evidence.test.ts` | T005, T008, T043, T063, T065, T067, T074, T096, T097, T099, T100, T101, T103, T104 | All 952 rows link to current behavior, tested replacements or individually accepted gaps. No automatic exemption for organization rows. Require candidate-specific replay. **Core + V18 + V02 + V19** |
| [T106](#t106) | 7 | CI | Block publication until the exact candidate passes all release prerequisites | M | Modify `scripts/check-release-readiness.mts`, `.github/workflows/release-desktop.yml`, `.github/workflows/deploy-site.yml`, `site/app.js` · Create `scripts/publication.test.ts` | T002, T102, T104, T105 | A stale artifact, unsigned package, omitted readiness run or absent approval prevents publication and site promotion. Verify only the tested digest can be promoted Evaluate tagged tasks by release scope. Require prerequisites before publishing and separate post-release monitoring evidence from preflight. **Core + V14 + V20** |
| [T107](#t107) | 7 | CI | Sign, notarize, staple and verify macOS DMGs | M | Modify `.github/workflows/release-desktop.yml`, `scripts/verify-desktop-artifacts.mts`, `docs/runbooks/macos-signing.md` · Modify after T102 `scripts/installer-matrix.test.ts` | T104 | Gatekeeper accepts the exact distributed DMG on a clean Mac. Reject an unstapled or tampered sample and retain redacted proof. **Core + V16 + V17** |
| [T108](#t108) | 7 | CI | Require Authenticode on Windows NSIS and MSI packages | M | Modify `.github/workflows/release-desktop.yml`, `scripts/verify-desktop-artifacts.mts`, `docs/runbooks/windows-signing.md` · Modify after T102 `scripts/installer-matrix.test.ts` | T104 | Verify trusted signatures and timestamps for both formats. Reject unsigned installers even when updater signatures exist. **Core + V16 + V17** |
| [T109](#t109) | 7 | CI | Verify DEB and AppImage identity, provenance and checksums | M | Modify `.github/workflows/release-desktop.yml`, `scripts/verify-desktop-artifacts.mts`, `crates/desktop/tauri.conf.json` · Modify after T102 `scripts/installer-matrix.test.ts` | T104 | Confirm distribution metadata and signed digest against the build and install both packages on clean supported systems. Altered bytes fail. **Core + V11 + V16 + V17** |
| [T110](#t110) | 7 | Desktop | Rehearse signed previous-version upgrades with preflight backups | L | Modify `crates/desktop/src/lib.rs`, `ui/src/components/AppUpdater.tsx`, `scripts/desktop-smoke.mts`, `docs/status/evidence/installer-smoke.md`, `crates/desktop/tests/native_contract.rs` | T098, T106, T107, T108, T109 | Run every supported upgrade path. Confirm backup precedes mutation, interrupted downloads recover and an invalid package leaves the old version usable. **Core + V11 + V17** |
| [T111](#t111) | 7 | Desktop | Rehearse offline binary and data rollback after new writes | L | Modify `crates/desktop/src/lib.rs`, `crates/services/src/operations.rs`, `ui/src/pages/SettingsHubPage.tsx`, `docs/runbooks/desktop-cutover.md`, `scripts/desktop-smoke.mts`, `crates/desktop/tests/native_contract.rs` | T061, T110 | Restore the matched prior executable, compatible database, sidecars and files. Reconcile later changes or block downgrade with an export. Never open an incompatible database. **Core + V11 + V17** |
| [T112](#t112) | 7 | CI | Run the solo release decision, staged distribution and rollback monitoring | L | Modify `docs/runbooks/desktop-cutover.md`, `docs/runbooks/incident-response.md`, `docs/status/RELEASE_READINESS.md`, `.github/workflows/release-desktop.yml`, `scripts/check-release-readiness.mts` · Modify after T106 `scripts/publication.test.ts` | T096, T103, T106, T111 | Require a clean frozen revision, contractual and package evidence, owners and signed release decision. Prove a simulated bad update halts rollout and triggers rollback. Keep unapproved releases blocked Promote in stages only after preflight evidence for tasks 001–111 is available. **Core + V18 + V21 + V20 + V19 + V17 + V08 + V09 + V10 + V12 + V14 + V11 + V07** |
| [T113](#t113) | 8 | Services | Enforce private-team policy, delegated roles and credential revocation across organizations | L | Modify `crates/services/src/teams.rs`, `crates/services/src/auth.rs`, `crates/services/src/identity_extra.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_phase4.rs`, `crates/server/tests/teams_contract.rs` | T044, T097, T112 | Check nesting, removal, ownership transfer and recovery. Membership changes revoke access on every transport without affecting another workspace. **Core** |
| [T114](#t114) | 8 | UI | Add multi-workspace private-team policy, domain restrictions and delegated roles to workspace directory | M | Modify `ui/src/components/WorkspaceDirectory.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/directory.spec.ts` | T113 | Extend WorkspaceDirectory with allowed email domains, private-team policy enforcement and delegated role controls verified across multi-workspace browser tests. **Core + V07** |
| [T115](#t115) | 8 | UI | Expose organization sign-in, private-team policy and credential administration | M | Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/AccountPage.tsx`, `ui/e2e/admin-journeys.spec.ts` | T072, T091, T113, T114 | An admin configures and tests a provider and deprovisions a user. Verify scope boundaries, audit history and local recovery. **Core + V07** |
| [T116](#t116) | 8 | QA | Qualify all eight open organization checks across two isolated workspaces | L | Modify `crates/server/tests/identity_integrations_contract.rs`, `crates/server/tests/authorization_matrix.rs`, `ui/e2e/knowledge.spec.ts`, `ui/e2e/admin-journeys.spec.ts`, `docs/runbooks/desktop-cutover.md` | T016, T017, T038, T072, T085, T089, T097, T115 | Retain real provider, SCIM, passkey and Slack sandbox results across two isolated workspaces. Revoke a collaborator during an edit, check approval separation and repeat the authorization matrix after restore. **Core + V07 + V18 + V21 + V19 + V08 + V09 + V10 + V12 + V14 + V11** |
| [T117](#t117) | L8 | DB | Add migration 0010 for scoped requests, conversations, provider installations and review state | M | Create `crates/db/migrations/0010_portals_reviews_extensions.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs` | T116 | Migrate existing links and retain scope. Verify tenant keys, unique delivery IDs and revocation boundaries on fresh and upgraded databases. **Core** |
| [T118](#t118) | L8 | Server | Validate extension manifests, grant scopes, installation health and revocation | L | Modify `crates/services/src/identity_extra.rs`, `crates/services/src/integrations.rs`, `crates/services/src/events.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/identity_integrations_contract.rs` | T117 | Reject excessive grants and malformed manifests. Rotate or revoke access while queued callbacks are pending and verify health transitions. **Core** |
| [T119](#t119) | L8 | Services | Implement Teams, Jira, design and calendar adapters with diagnostics and replay | L | Modify `crates/services/src/integrations.rs`, `crates/services/src/webhooks_inbound.rs`, `crates/services/src/jobs.rs`, `crates/server/src/rest_completion.rs`, `crates/services/src/lib.rs`, `crates/server/tests/inbound_and_mcp.rs` · Create `crates/services/src/connectors.rs` | T118 | For each provider exercise authorization, ingestion, duplicate handling, retry, revoked permissions and redacted health using a sandbox. **Core** |
| [T120](#t120) | L8 | Server | Add scoped Ask forms, requester conversations, approvals and status | L | Modify `crates/services/src/webhooks_inbound.rs`, `crates/services/src/customers_inbox.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_inbound.rs`, `crates/server/tests/inbound_and_mcp.rs` | T071, T117 | Only the verified requester can view a thread. Test approval before issue creation, rate limits, revoked access and status synchronization. **Core** |
| [T121](#t121) | L8 | Server | Implement provider-authorized review inbox, diffs, threads, criteria and merge checks | L | Create `crates/services/src/reviews.rs`, `crates/server/tests/review_contract.rs` · Modify `crates/services/src/lib.rs`, `crates/services/src/integrations.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` | T118 | Test denied repositories, changed head revisions, unresolved threads, failed checks and explicitly authorized merge. Never merge stale revisions. **Core** |
| [T122](#t122) | L8 | UI | Expose extension discovery, consent, health, replay and removal | M | Modify `ui/src/App.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/e2e/admin-journeys.spec.ts` · Create `ui/src/pages/ExtensionsPage.tsx` | T119 | Install a scoped connector, inspect failed delivery, retry once, revoke and verify data isolation. **Core + V07** |
| [T123](#t123) | L8 | UI | Build portal designer, requester status and approver views | L | Modify `ui/src/App.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx` · Create `ui/src/pages/RequestsPage.tsx`, `ui/e2e/requests.spec.ts` | T120 | Publish a form, submit, converse, approve and track. Verify another requester cannot access the thread. **Core + V07** |
| [T124](#t124) | L8 | UI | Build the review inbox, diff, discussion and explicit merge workflow | L | Modify `ui/src/App.tsx` · Create `ui/src/pages/ReviewsPage.tsx`, `ui/e2e/reviews.spec.ts` | T118, T121 | View a scoped diff, resolve comments, refresh changed checks and require confirmation before an authorized merge. **Core + V07** |
| [T125](#t125) | L9 | DB | Persist delegated runs, budgets, evidence, findings and human decisions | M | Create `crates/db/migrations/0011_agent_runs.sql` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs` | T116, T117 | Concurrent budget reservations respect limits. Enforce workspace and actor scope, rollback compatibility and immutable decision history. **Core** |
| [T126](#t126) | L9 | Services | Gate generation by permission, explicit provider selection and spending limits | L | Create `crates/services/src/model_gateway.rs`, `crates/server/tests/ai_policy.rs` · Modify `crates/services/src/lib.rs`, `crates/services/src/embeddings.rs`, `crates/services/src/views_search.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` | T035, T113, T125 | Feature defaults off. Denied context stays local, source links resolve to visible documents, and concurrent requests cannot exceed the limit. **Core** |
| [T127](#t127) | L9 | Services | Version skill installation and bind delegated work to approvals and attributable results | L | Modify `crates/services/src/agents.rs`, `crates/services/src/governance.rs`, `crates/services/src/skill_bundle.rs`, `crates/server/src/mcp.rs`, `crates/services/tests/agents_contract.rs` | T046, T125 | Test grant, expiration, cancel, scoped resumption, replay denial and human approval before changing shared state. **Core** |
| [T128](#t128) | L9 | Services | Validate proposed changes in isolated workspaces and prepare reviewed pull requests | L | Modify `crates/services/src/agents.rs`, `crates/services/src/jobs.rs`, `crates/services/src/lib.rs`, `crates/services/tests/agents_contract.rs` · Create `crates/services/src/isolated_runs.rs` | T121, T126, T127 | An ephemeral worker cannot read host secrets, write protected branches or exceed time and resource limits. Failed tests block handoff and publication requires human approval. **Core** |
| [T129](#t129) | L9 | Services | Run review criteria against a pinned diff and store attributable findings | L | Modify after T121 `crates/services/src/reviews.rs`, `crates/server/tests/review_contract.rs` · Modify `crates/services/src/jobs.rs`, `crates/server/src/mcp.rs` | T121, T126, T127 | Anchor findings to revision and line, invalidate stale results, deduplicate repeat runs and preserve dismissal rationale. No automatic merge. **Core** |
| [T130](#t130) | L9 | UI | Expose drafts, suggestions, summaries, budgets and human review for agent output | L | Modify `ui/src/pages/McpHubPage.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/components/ProposalReview.tsx` · Modify after T124 `ui/src/pages/ReviewsPage.tsx` · Create `ui/e2e/agent-review.spec.ts` | T124, T128, T129 | Verify evidence links, cost display, cancellation, independent reviewer approval and dismissal. Unapproved output cannot publish or mutate records. **Core + V07** |
| [T131](#t131) | L10 | Docs | Record the explicit mobile exclusion and reopening requirements | S | Modify `docs/desktop-plan.md` · Modify after T001 `scripts/read-plan.test.ts` | T116 | The scope test requires mobile.included to remain false and decision to remain accepted_gap. The documentation lists approved transport, touch, share, push, camera and background sync as prerequisites for reopening. No mobile delivery credit is awarded. **Core + V01** |
| [T132](#t132) | L10 | QA | Repeat desktop and browser certification on the extended product | M | Modify `scripts/desktop-smoke.mts`, `ui/e2e/accessibility.spec.ts`, `ui/e2e/conformance.spec.ts`, `docs/status/evidence/installer-smoke.md` | T122, T123, T125, T130, T131 | Exercise final workflows on supported WebViews and browsers. Record accessibility, connectivity, upgrades and limitations. Do not claim mobile or remote PWA support. **Core + V07 + V15 + V17** |
| [T133](#t133) | L11 | Services | Implement optional organization entitlements and usage accounting | L | Create `crates/db/migrations/0012_entitlements.sql`, `crates/services/src/entitlements.rs`, `crates/server/tests/entitlements.rs` · Modify `crates/db/src/pool.rs`, `crates/db/tests/migration_upgrade.rs`, `crates/services/src/lib.rs`, `crates/server/src/route_catalog.rs`, `crates/server/src/rest_completion.rs` | T113, T116, T125, T132 | Disabled mode preserves local use. Repeated events count once per organization. Enforce configured limits in services and prevent cross-tenant reporting. **Core** |
| [T134](#t134) | L11 | UI | Expose usage, allowances and policy changes to authorized administrators | M | Modify `ui/src/pages/SettingsHubPage.tsx`, `ui/src/App.tsx`, `ui/e2e/admin-journeys.spec.ts` | T133 | Show accurate period totals and audit each adjustment. Deny ordinary members and preserve local behavior when disabled. **Core + V07** |
| [T135](#t135) | L11 | UI | Localize desktop workflows and verify layout and accessible formatting | L | Modify `ui/src/main.tsx`, `ui/src/lib/appearance.ts`, `ui/e2e/accessibility.spec.ts`, `ui/src/pages/AccountPage.tsx`, `ui/src/pages/AuthPages.tsx`, `ui/src/pages/CustomersPage.tsx`, `ui/src/pages/DocsAndCyclesPages.tsx`, `ui/src/pages/IssuesPage.tsx`, `ui/src/pages/McpHubPage.tsx`, `ui/src/pages/OAuthAuthorizePage.tsx`, `ui/src/pages/PlanningAndOpsPages.tsx`, `ui/src/pages/ProjectsAndAgentsPages.tsx`, `ui/src/pages/PublicSharePage.tsx`, `ui/src/pages/QuickCapturePage.tsx`, `ui/src/pages/RoadmapPage.tsx`, `ui/src/pages/SettingsHubPage.tsx`, `ui/src/pages/TriageAndInboxPages.tsx`, `ui/src/pages/ViewsAndDeletedPage.tsx`, `ui/src/pages/WorkspaceExtrasPages.tsx` · Create `ui/src/lib/localization.ts`, `ui/e2e/localization.spec.ts` | T132, T134 | Run pseudo-localized, right-to-left and locale-sensitive number and date cases across supported workflows without clipped controls or untranslated critical errors. **Core + V07 + V15** |
| [T136](#t136) | L11 | QA | Certify enterprise scale, isolation, recovery and monitored cutover | L | Modify `.github/workflows/desktop.yml`, `crates/server/tests/perf_budget.rs`, `crates/server/tests/authorization_matrix.rs`, `scripts/desktop-smoke.mts`, `docs/runbooks/desktop-cutover.md`, `docs/runbooks/incident-response.md`, `docs/status/RELEASE_READINESS.md` | T112, T116, T132, T135 | Rerun the full candidate, role, package and accessibility gates. Stress multi-workspace workloads and exercise outages, recovery and rollback after writes. Require independent evidence and named approval before final signoff. **Core + V15 + V18 + V21 + V19 + V17 + V08 + V09 + V10 + V12 + V14 + V11 + V07** |

## Parallel tracks

Use the prerequisite column as the scheduling rule. An earlier task ID breaks ties within a phase. An owner can begin a later independent task once its prerequisites pass. Where two tracks share a migration registry, route catalog, workflow or generated output, agree on the interface first and serialize edits to that file. Keep trial work isolated from production data.

| After | Concurrent work | Join condition |
| --- | --- | --- |
| Start | T001 plan readers and T003 package provenance. T002 follows the readers while T004 prepares the tagged runtime. | T005 and T006 can run together after T004. T007 waits for both and T002. |
| T007 | T008 HTTP cases, T009 visuals and T010 source selections. T011 can run after T002 and T005. | T012 needs the comparison harness and drift tests. T021 consumes T009. |
| T013 | T014 and T018 share identity code. T015 collaboration, T022 schema comparison and T023 key persistence can run independently. | Merge identity changes in order and test both ceremonies. T016 and T017 depend on their respective services. |
| T026 | T027 job receipts and T030 mapping. T028 needs both the secret and delivery foundations. | Join at T034 for mutation audit coverage after T027 and T031. |
| T034 and T042 | Authorization, integration intake, operations, import and GraphQL work can proceed by their individual edges. Split provider fixtures by connector. | T058 and T059 converge on T060. T067 waits for the validated backend surfaces and T068 publishes types. |
| T068 | SDK, sign-in, issue composition, inbox, reports, transfer and MCP host setup can proceed with their listed API prerequisites. | T091 integrates operator controls. T096 aligns examples. T097 and T101 retest the combined product. |
| Client prerequisites | T097 access checks, T098 interruptions, T100 performance and T101 accessibility can use isolated machines. T099 follows T097. | T102 collects the required results. T103 runs supported clients. |
| T104 | T105 evidence reconciliation and T107–T109 platform signing can run concurrently. Give each platform a separate signing environment. | T110 needs all three platform results, storage recovery and T106 publication controls. T111 and T112 follow in order. |
| T116 and T117 | T118 provider lifecycle, T120 portals and T125 agent storage can proceed independently. T131 records platform scope after T116. | T128 and T129 require T121, T126 and T127. T132 takes portal, review, agent and scope evidence. |
| T132 | Finish metering and its UI, then run localization against the integrated client. | T136 repeats all applicable gates on the final revision. |

## Coverage

### Inferred cross-cutting gaps

| ID | Area | Required outcome | Tasks |
| --- | --- | --- | --- |
| I1 | Auth | Real provider sessions and credential recovery after restart. | [T013](#t013), [T014](#t014), [T023](#t023), [T116](#t116) |
| I2 | Authorization and security | Equivalent actor and resource checks at every entry point. | [T015](#t015), [T035](#t035), [T038](#t038), [T097](#t097) |
| I3 | Error handling | Visible failed saves and recoverable startup failures. | [T017](#t017), [T027](#t027) |
| I4 | Testing | Migrated databases, negative controls and browser evidence. | [T012](#t012) |
| I5 | CI/CD | Independent evidence tied to the exact distributed revision. | [T001](#t001), [T002](#t002) |
| I6 | Observability | Redacted job health and accountable incident review. | [T034](#t034), [T099](#t099), [T112](#t112) |
| I7 | Docs and maintenance | Instructions and installed examples that match the binary. | [T096](#t096) |
| I8 | Repository hygiene | A provenance review and distribution filters for local data. | [T003](#t003) |

### Earlier scope catalog

These are the dispositions of the older annotations in [audit-scope.json](audit-scope.json). Their original diagnostic wording can predate the code. A regression task preserves a working capability without reopening a Done audit feature.

| Scope ID | Disposition | Tasks |
| --- | --- | --- |
| G01 | Use the authoritative audit filenames and migrate the two plan readers. | [T001](#t001) |
| G02 | Compare OpenAPI with the registered router. | [T011](#t011), [T068](#t068) |
| G03 | Extend DTO coverage and keep the existing drift checks. | [T011](#t011), [T068](#t068) |
| G04 | Compare full GraphQL and MCP profiles. | [T011](#t011), [T063](#t063), [T064](#t064) |
| G05 | Prove durable effects for every registered job. | [T027](#t027) |
| G06 | Extend the installed browser and unit suites. | [T012](#t012) |
| G07 | Test each SDK operation against the server. | [T068](#t068), [T073](#t073) |
| G08 | Verify SecretStorage migration in an editor host. | [T095](#t095) |
| G09 | Exercise packaged native paths. | [T102](#t102) |
| G10 | Reject unsigned updates on every path. | [T104](#t104) |
| G11 | Verify platform signing and notarization. | [T107](#t107), [T108](#t108) |
| G12 | Retain actual installer and recovery evidence. | [T102](#t102), [T111](#t111) |
| G13 | Prove document access and share revocation. | [T035](#t035) |
| G14 | Test registered phase-template operations. | [T066](#t066) |
| G15 | Exercise real provider identity and authentication. | [T018](#t018), [T040](#t040) |
| G16 | Retain the recorded mobile exclusion. | [T131](#t131) |
| G17 | Regenerate the inventory and substantiate every row. | [T005](#t005), [T105](#t105) |
| G18 | Enforce trusted candidate checks before publication. | [T002](#t002), [T102](#t102), [T106](#t106) |

### Feature-to-task index

The [audit table](PROJECT_STATUS_REPORT.md#5-master-feature-status-table) contains the originating requirement, evidence and observed defect. The audit phase stays visible here even when a shared dependency moves to an earlier delivery phase. The ten open organization checks also converge at T116. Each ID below points to an implementation checklist.

| Audit ID | Audit phase | Finding | Feature | Tasks |
| --- | --- | --- | --- | --- |
| F002 | 0 | Partial | Freeze a runnable tagged comparison baseline | [T004](#t004) |
| F004 | 1 | Partial | Inventory pages, handlers, actions, tools, jobs, events and both schemas | [T005](#t005), [T067](#t067) |
| F009 | 1 | Partial | Dual-target HTTP, GraphQL, MCP and browser conformance harness | [T007](#t007), [T067](#t067) |
| F010 | 1 | Partial | Record fixed legacy HTTP requests and responses | [T008](#t008) |
| F011 | 1 | Pending | Capture every reference page in both themes | [T009](#t009) |
| F015 | 2 | Partial | Windows parser and ranked 100k-issue search | [T020](#t020) |
| F016 | 2 | Partial | WebView and browser passkey registration and login | [T013](#t013), [T014](#t014), [T016](#t016), [T116](#t116) |
| F018 | 2 | Partial | SAML test IdP login and tamper rejection | [T018](#t018), [T072](#t072), [T116](#t116) |
| F020 | 2 | Pending | First Vite page visual equivalence | [T021](#t021) |
| F021 | 2 | Partial | Large list, board and activity stress trial | [T019](#t019) |
| F024 | 3 | Partial | Full equivalence with the old schema | [T022](#t022) |
| F044 | 3 | Partial | Restart catch-up, recurring scheduling and exactly-once effects | [T026](#t026), [T027](#t027), [T041](#t041) |
| F054 | 3 | Partial | CSP, native permissions and request throttling | [T024](#t024), [T025](#t025), [T029](#t029), [T037](#t037) |
| F071 | 4 | Partial | 2 · Reusable issue templates and drafts | [T075](#t075) |
| F074 | 4 | Partial | 2 · Watchers, link management and live presence | [T077](#t077) |
| F075 | 4 | Partial | 2 · Large collections, keyboard commands and composer depth | [T081](#t081), [T082](#t082) |
| F084 | 4 | Partial | 4 · Personal navigation and view editing | [T079](#t079), [T080](#t080) |
| F094 | 4 | Partial | 5 · Full portfolio detail and release workflows | [T036](#t036), [T066](#t066), [T083](#t083) |
| F099 | 4 | Partial | 6 · Knowledge library, templates, grants and export | [T035](#t035), [T085](#t085), [T116](#t116) |
| F105 | 4 | Partial | 7 · Snooze, bulk inbox actions, channel preferences and delivery | [T028](#t028), [T047](#t047), [T086](#t086) |
| F107 | 4 | Partial | 8 · Historical snapshots, selectable windows and risk analysis | [T048](#t048) |
| F110 | 4 | Partial | 8 · Filterable audit evidence for every mutation | [T034](#t034), [T044](#t044) |
| F114 | 4 | Partial | 9 · Broader proposal targets, approvals and operator UX | [T046](#t046), [T089](#t089), [T116](#t116) |
| F116 | 4 | Partial | 9 · Preserve Team and Linear GraphQL contracts | [T063](#t063) |
| F120 | 4 | Partial | 9 · Preserve full legacy tool schemas, authorization and idempotency | [T064](#t064) |
| F121 | 4 | Partial | 9 · Preserve every domain fact, subscription and payload contract | [T042](#t042) |
| F123 | 4 | Partial | 10 · Persist, inspect, resume and reconcile import runs | [T055](#t055), [T090](#t090) |
| F124 | 4 | Partial | 10 · Live Linear migration of identities, identifiers, graph, history and files | [T057](#t057), [T090](#t090) |
| F125 | 4 | Partial | 10 · Portable Linear export, retrieval and cleanup | [T060](#t060), [T090](#t090) |
| F131 | 4 | Broken | 11 · Slack integration | [T038](#t038), [T116](#t116) |
| F132 | 4 | Broken | 11 · Authenticated email-to-issue intake | [T039](#t039) |
| F133 | 4 | Partial | 11 · Sentry event intake | [T045](#t045) |
| F134 | 4 | Partial | 11 · SCIM discovery, user lifecycle and groups | [T044](#t044), [T113](#t113), [T116](#t116) |
| F136 | 4 | Broken | 11 · Workspace-configured GitHub, Google and generic OIDC sign-in | [T040](#t040), [T072](#t072), [T116](#t116) |
| F143 | 4 | Partial | 12 · Administration across reporting, imports, automation and governance | [T091](#t091) |
| F146 | 5 | Partial | Legacy canonical links and replacement routes | [T069](#t069), [T070](#t070) |
| F150 | 5 | Partial | Native notifications | [T092](#t092) |
| F154 | 5 | Partial | Native file dialogs and OS file drops | [T093](#t093) |
| F155 | 5 | Partial | Configure Cursor, Claude, Codex, VS Code and Windsurf MCP | [T094](#t094), [T095](#t095) |
| F159 | 5 | Partial | Fully typed SDK operation contracts and live integration suite | [T068](#t068), [T073](#t073) |
| F161 | 6 | Partial | Crash and power-loss durability | [T098](#t098) |
| F166 | 6 | Partial | Enforce measured release performance budgets | [T100](#t100) |
| F167 | 6 | Partial | Authorization matrix across all credential, role, resource and transport combinations | [T097](#t097), [T116](#t116) |
| F169 | 6 | Partial | Team diagnostics JSON, ZIP, logs and final security review | [T023](#t023), [T099](#t099) |
| F170 | 6 | Partial | Both themes, keyboard, zoom, motion, contrast and assistive technology | [T101](#t101) |
| F171 | 6 | Partial | CI matrices and retained evidence | [T102](#t102) |
| F173 | 7 | Partial | Signed updater discovery, platform manifest and authenticity checks | [T104](#t104) |
| F174 | 7 | Partial | Back up, download and install an available update | [T110](#t110) |
| F176 | 7 | Partial | Offline rollback, sidecar preservation and binary recovery | [T111](#t111) |
| F177 | 7 | Partial | macOS signing, notarization and DMG qualification | [T107](#t107) |
| F178 | 7 | Partial | Windows NSIS and MSI Authenticode signing | [T108](#t108) |
| F179 | 7 | Partial | DEB and AppImage metadata, checksums and provenance | [T109](#t109) |
| F182 | 7 | Partial | Keep CLI, SDK and operator procedures synchronized | [T096](#t096) |
| F184 | 7 | Broken | Freeze, approve, distribute and monitor a releasable candidate | [T106](#t106), [T112](#t112) |
| F185 | 7 | Broken | Close every legacy contract by test, reviewed replacement or accepted gap | [T002](#t002), [T011](#t011), [T067](#t067), [T105](#t105) |
| F186 | L0 | Partial | Reference capture, consumer inventory and environment separation | [T006](#t006) |
| F187 | L0 | Partial | Importer corrections and read-only canaries | [T010](#t010) |
| F188 | L1 | Partial | Workspace identity, nested teams, common labels and cross-team portfolio | [T031](#t031) |
| F189 | L1 | Partial | Exact workflow identity, duplicate and intake semantics | [T032](#t032) |
| F190 | L1 | Partial | Distinct archive, deletion, automated closing and recovery semantics | [T033](#t033) |
| F191 | L1 | Partial | Compatibility schema and operational source mapping | [T026](#t026), [T030](#t030) |
| F192 | L2 | Partial | Source discovery, manifest, graph import and cutover | [T056](#t056) |
| F193 | L2 | Partial | Source attribution, idempotency, checkpoints and deltas | [T058](#t058) |
| F194 | L2 | Pending | Migrate embedded media and rewrite references with checksums | [T059](#t059) |
| F195 | L2 | Partial | Interoperable export and complete workspace recovery | [T061](#t061) |
| F196 | L3 | Partial | Workspace GraphQL, Relay filters and compatible mutations | [T062](#t062) |
| F197 | L3 | Pending | Pinned upstream SDK drop-in acceptance | [T074](#t074) |
| F198 | L3 | Partial | Tool, resource, identifier and sharing compatibility | [T065](#t065) |
| F199 | L3 | Partial | Dual-format webhook contracts and replay reliability | [T043](#t043) |
| F200 | L4 | Partial | Rich multi-property composer, templates and automatic drafts | [T076](#t076) |
| F201 | L4 | Partial | Full issue detail navigation, rich editing, hierarchy and lifecycle | [T078](#t078) |
| F202 | L4 | Partial | Virtualized tables, swimlanes, nested filtering and display defaults | [T081](#t081) |
| F203 | L4 | Partial | Two keyboard maps and complete shortcut registry | [T082](#t082) |
| F204 | L5 | Partial | Priority inbox, reminders, grouping and multi-channel notifications | [T086](#t086) |
| F205 | L5 | Partial | Four personal work tabs and independent display preferences | [T079](#t079), [T080](#t080) |
| F206 | L5 | Partial | Assignment, wake-up, required properties and SLA triage | [T049](#t049), [T087](#t087) |
| F207 | L5 | Partial | Automatic cycles, exceptions, capacity and burndown | [T050](#t050), [T087](#t087) |
| F208 | L5 | Partial | Nested portfolio, timelines, status updates and Pulse | [T036](#t036), [T084](#t084) |
| F209 | L5 | Partial | Nested knowledge, real-time editing, embeds and export | [T015](#t015), [T017](#t017), [T085](#t085) |
| F210 | L6 | Partial | Customer demand aggregation and communication | [T051](#t051), [T088](#t088) |
| F211 | L6 | Partial | Release stages, commit attribution and deployment history | [T052](#t052), [T083](#t083) |
| F212 | L6 | Partial | Interactive metrics, shared dashboards and scheduled reports | [T053](#t053), [T088](#t088) |
| F213 | L6 | Partial | Nested automation designer, dry runs, priority and recovery | [T041](#t041), [T054](#t054), [T089](#t089) |
| F214 | L6 | Partial | Connector ecosystem, diagnostics and replay | [T119](#t119), [T122](#t122) |
| F215 | L7 | Partial | Canonical workspace URLs, alias preservation and migration redirects | [T069](#t069) |
| F216 | L7 | Partial | Administrative policies, identity, credentials and operator console | [T113](#t113), [T114](#t114), [T115](#t115) |
| F217 | L7 | Broken | Visual consistency and inclusive states | [T001](#t001), [T016](#t016), [T029](#t029), [T071](#t071), [T101](#t101) |
| F219 | L8 | Partial | Asks portals, request discussions and approvals | [T037](#t037), [T071](#t071), [T117](#t117), [T120](#t120), [T123](#t123) |
| F220 | L8 | Pending | Provider-authorized code reviews | [T117](#t117), [T121](#t121), [T124](#t124) |
| F221 | L8 | Partial | Integration manifests, extension catalog, health and revocation | [T117](#t117), [T118](#t118), [T122](#t122) |
| F222 | L9 | Partial | AI gateway, retrieval, drafting, suggestions, summaries and spending controls | [T125](#t125), [T126](#t126), [T130](#t130) |
| F223 | L9 | Partial | Isolated coding jobs, validation and human-reviewed PR delivery | [T125](#t125), [T128](#t128), [T130](#t130) |
| F224 | L9 | Pending | Review agent, criteria, findings and human resolution | [T125](#t125), [T129](#t129), [T130](#t130) |
| F225 | L9 | Partial | Installable agent skills, delegation, approvals and results | [T125](#t125), [T127](#t127), [T130](#t130) |
| F226 | L10 | Partial | Desktop and browser platform qualification | [T103](#t103), [T132](#t132) |
| F227 | L10 | Pending | Android and iOS, touch, share, push, camera and background sync | [T131](#t131) |
| F228 | L11 | Partial | Enterprise performance, isolation, resilience and final certification | [T135](#t135), [T136](#t136) |
| F229 | L11 | Pending | Optional entitlements and organizational usage administration | [T133](#t133), [T134](#t134) |

## Assumptions and risks

### Scope and import

- The desktop architecture in ADR 0028 and the scope file govern the work. Desktop phase 0 and historical L0–L7 requirements are scheduled where their dependencies are implemented. L8–L11 are separately retained extensions. P7 is the solo milestone. Organization use and enterprise certification require their own later acceptance.
- F227 is a Pending historical commitment. T131 records the accepted exclusion and its reopening conditions. It does not deliver a mobile client. The retired remote PWA hosting model remains outside this plan.
- F013, F019, F156, F180 and F218 are Unknown. There are no standalone implementation tasks for these ratings. Native trials can supply evidence for the first four. Former web deployment remains a historical question.
- The import file is a top-level array. Preserve T001–T136 as stable keys, integer desktop phases and string extension phases. The app field is the primary owner. Each files member has an action and a repository-relative path. Each depends_on member is an earlier task ID. The first acceptance_criteria entry is the scenario, followed by literal commands. The source_feature string uses vertical bars to separate audit IDs with exact names, scope IDs and inferred areas.
- The old plan is available from Git. T001 must map previous task identifiers for both the coverage file and the 952-row ledger. Historical completion labels cannot serve as completion evidence for this array. A downstream importer requiring a different schema needs its own adapter. No import or modification to a live workspace is part of this planning change.

### Engineering constraints

- Follow the one-way Rust dependency graph. Add checksummed migrations through the embedded registry. Keep existing migrations immutable and a fresh application database empty. Use disposable fixtures for all measurements.
- Keep writes serialized with BEGIN IMMEDIATE, foreign keys, WAL and the configured timeout. Do network work outside write transactions. Keep all six trigger functions and ordered domain handlers consistent with changes to their inputs.
- Keep production traffic on 127.0.0.1:23817 and reserve native commands for OS capabilities. Keep issue and document revision checks, conflict responses and the narrow reorder payload. Require equivalent resource authority for browser, desktop, SDK and agent access.
- Use semantic UI tokens and existing component radii. Check both themes, keyboard navigation and text contrast of at least 4.5 to 1. Treat the historical performance budgets as provisional until benchmarked on recorded hardware.

### Release controls and open risks

- Missing provider accounts, authorization, signing credentials, OS images or independent reviewers block the affected qualification. Use isolated fixtures during development and label the real trial outstanding. Never infer a successful provider exchange or installation from a mock.
- A lost encryption key may leave earlier ciphertext unrecoverable. Preserve the data, identify recovery options and prevent silent overwrite. For imports, report unmatched identities and unavailable files. Any unexplained loss, duplicate or permission mismatch blocks cutover.
- Keep all 952 contract rows accountable, including 44 organization rows. Before the solo decision, obtain valid evidence or a reviewed scope disposition for each. Keep P8 qualification separate. An unapproved exclusion blocks readiness.
- Recollect evidence for each frozen candidate after the last source change. The reader must verify the clean commit and signed result artifacts independently. Separate preflight approval from post-release monitoring so the release task never needs to declare itself complete to begin.
- Stop promotion on unauthorized access, corruption, failed signatures or a failed upgrade. Retain the last trusted installer and compatible snapshot, preserve later writes and exercise the incident and recovery runbooks before resuming.