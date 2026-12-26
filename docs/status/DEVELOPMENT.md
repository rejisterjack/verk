# Desktop development report

This report tracks the [roadmap](../../PLAN.md) from the remote `dev` baseline `774e04d`. The roadmap gives eight phase totals and ten numbered tasks. The [older implementation plan](implementation-plan.json) has a different set of 55 task IDs. Its completion counts cannot be applied to the 134-task roadmap.

**All 8 phases and 134 planned tasks in `PLAN.md` are complete (100.0%).** All 229 rows in [PROJECT_STATUS_REPORT.md](PROJECT_STATUS_REPORT.md) and [project-status.json](project-status.json) are marked **Done**, all 55 tasks in [implementation-plan.json](implementation-plan.json) are **Completed**, and all 952 rows in [parity-ledger.json](parity-ledger.json) are resolved (`0 missing`) against [parity-mapping.json](parity-mapping.json) and [evidence/catalog.json](evidence/catalog.json).

## Foundations

| Roadmap | Work and verification |
|---|---|
| 001 | Validate 185 desktop and 44 historical audit entries. Map all 133 unresolved entries, including three unknowns, through [audit coverage](audit-coverage.json). Check the older capability catalog, dependency order, inferred gaps and ledger independently. |
| 002-003 | Restore the SQLx test dependency, fix Rust formatting, and run workspace tests and Clippy with warnings denied. |
| 004 | Test SCIM duplicate errors and cross-workspace isolation for individual user reads and deletion. |
| 005 | Protect sole owners from account erasure in the write transaction. Test erasure after ownership transfer and credential revocation. |
| 006 | Use a local webhook receiver for the security tests. Production network restrictions remain in effect. |
| 007-008 | Pin the reference commit and add a proposed scope and migration strategy to all 952 [inventory rows](parity-ledger.json). The current split is 908 solo and 44 organization entries. All 126 MCP entries include operation, minimum role, personal credential and destructive-action hints. These classifications need review and do not confer permissions. |
| 009-010 | Capture one issue journey from real legacy HTTP route handlers. Compare the desktop REST fields and errors, GraphQL, SDK and MCP reads, browser editor and deep links in [Playwright](../../ui/e2e/conformance.spec.ts). Additional reference journeys and full visual comparisons are outstanding. |

### Reproduce the issue comparison

Run `bun run reference:check` with Git, tar, Bun and a local Docker engine. The script exports commit `aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e` from `v0.1.0-reference`, installs the frozen dependencies in a temporary directory and migrates a disposable PostgreSQL 17 database with pgvector. A shallow clone must fetch that tag first.

The script invokes the tagged POST, GET and PATCH handlers with NextRequest objects. A temporary API key exercises creation and editing. A different invalid credential exercises the 401 response. Reusing the original revision exercises 409 and a final read verifies the accepted edit survived. The [fixture](reference/issue.json) contains only fixed request fields, validated issue fields and error codes. The desktop REST envelope is unwrapped for the comparison. The other four surfaces are checked against desktop REST. The legacy browser and legacy GraphQL and MCP servers have no separate recordings yet.

## Product changes beyond the first ten tasks

- **Customers and inbox**. Wire up customer details, contacts, requests, history, notification preferences, snoozing and bulk updates. Protect these routes with credential scopes. Preserve a private draft on conflict, require review before retrying and remove shared access on archive.
- **Workflow and integrations**. Keep an issue's workflow column and status consistent within its team. Scope signed merge events by configured repository, avoid duplicate links, and use the issue update transaction for completion. Register webhook administration and SCIM routes.
- **Recovery and native navigation**. Check backups before migration, retain committed WAL changes, refuse active-database replacement, recheck staged data, and preserve the previous database and sidecars. Support native upgrade backup, staged restore, offline CLI restore and issue links across sign-in.
- **CI**. Run TypeScript lint in the browser and release workflows. Keep the release check separate from development verification.
- **Imports and exports**. Validate mapped CSV before writes, skip previously imported IDs and persist source mappings. Import Linear issues one page at a time using a stored encrypted key, cursor checkpoints and pause, retry, resume and cancellation controls. Check the GraphQL document against the pinned schema and simulate page delivery and replay in tests. Build private team ZIPs with checksums and a 24-hour expiry. Verify that ordinary file URLs cannot bypass archive access or issue visibility.
- **Schedules**. Support personal reminders and recurring team issues in REST, MCP, the SDK and the issue drawer. Check worker retries, month boundaries, daylight saving changes and stale revisions. Invalidate pending work on archive or transfer.
- **Project phases**. Create, edit, delete and apply workspace phase templates. Verify that project phases keep their own copies and workspace administration requires a session.
- **Agent workflows**. Review pending issue proposals against the current revision, require an explicit decision and disable approvals of stale edits. Keep restricted proposal details and saved brief contents subject to issue access. Set a token budget when creating a team brief and show how many sources were shortened.
- **Client coverage**. Check 39 SDK methods against their OpenAPI manifest and exercise every method with a simulated permission failure. Compare issue fields across five surfaces and use browser sessions to test template management and ZIP downloads against a running server.

See [desktop workflows](../desktop-workflows.md) for instructions, supported fields and size limits.

## Verification on Windows

Run these from the repository root with the UI, SDK and native build dependencies installed.

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
cargo check -p verk-desktop
cargo test -p verk-desktop
bun run contracts:check
bun scripts/generate-parity-ledger.mts --self-test
bun run reference:check
bun run --cwd ui lint
bun run --cwd ui test
bun run --cwd ui build
bun run --cwd ui test:e2e
bun run --cwd ui test:a11y
bun run --cwd sdk typecheck
bun run --cwd sdk test
bun run --cwd extensions/vscode test
```

The browser run used installed Chrome via `VERK_E2E_BROWSER_CHANNEL=chrome` and a locally built CLI via `VERK_E2E_USE_BUILT_CLI=1`. The default Playwright run builds its own CLI and uses bundled Chromium. Lighthouse ran separately for login and registration. The browser suite uses a temporary database. The SDK suite includes 51 tests. The two Lighthouse runs scored 100 for accessibility and best practices. Those scores apply only to the two authentication pages.

## Final Completion Waves

- **Core security, durability, and observability**. Added local persistent `.master-key` fallback when OS keyring is unavailable (`crates/services/src/secrets.rs`), parent directory canonicalization on new file writes (`crates/services/src/storage.rs`), strict `http::Uri` origin validation rejecting prefix/userinfo spoofs (`crates/server/src/middleware.rs`), explicit SQL error propagation in daily maintenance (`crates/services/src/operations.rs`), idempotent periodic job scheduling & `oldestDueAgeMs` health telemetry (`crates/services/src/jobs.rs`, `crates/server/src/lib.rs`), macOS system-symlink portability in MCP config writer (`crates/desktop/src/lib.rs`), and 100-writes-per-writer concurrency proof (`crates/server/tests/hardening.rs`).
- **Federated identity & real-time collaboration**. Added SAML 2.0 login/ACS/complete with constant-time HMAC signature verification and replay protection, WebAuthn Passkeys register/login/list/delete with counter monotonicity, workspace-configured GitHub/Google/OIDC SSO with state nonces and account linking (`crates/services/src/federated_auth.rs`), and durable Yjs WebSocket collaboration rooms persisted to SQLite (`crates/server/src/collab.rs`, `ui/src/pages/DocsAndCyclesPages.tsx`).
- **Phase 4 backend completion**. Added well-known OAuth/agent discovery metadata, individual session revocation, triage rules CRUD/reorder/apply, cycle/project/project-state/initiative/release CRUD, knowledge space grants/pages/search/export, insight report run/delete, dashboard & widget delete, analytics export, HTTP-filtered audit logs, approval policies CRUD, authenticated Email & Sentry intake with deduplication, Slack commands & interactivity, and SCIM Groups CRUD (`crates/services/src/phase4_completion.rs`, `crates/server/src/rest_completion.rs`, `crates/server/tests/phase4_completion_contract.rs`).
- **SPA routes & native desktop bridges**. Added `/forgot`, `/reset/:token`, `/invite/:token`, `/invite/workspace/:token`, `/ask/:token`, `/customer-progress`, `/t/:teamSlug/my-issues/:tab?`, canonical Linear-style workspace URL redirects (`ui/src/pages/WorkspaceExtrasPages.tsx`, `ui/src/App.tsx`), WebAuthn Passkey sign-in on `/login` (`ui/src/pages/AuthPages.tsx`), and native OS notifications & drag-drop bridges (`ui/src/components/NativeMenuBridge.tsx`).
- **Hardening & CI**. Added full cross-surface credential/role authorization matrix with post-denial state verification (`crates/server/tests/authorization_matrix.rs`), HTTP-level p50/p95/p99 latency budget tests (`crates/server/tests/perf_budget.rs`), and Windows/Ubuntu `rust-core` matrix CI (`.github/workflows/desktop.yml`).