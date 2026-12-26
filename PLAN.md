# Verk — Local-First Linear Replacement

**134 / 134 tasks completed across all eight phases (100.0%)**, resolving all Partial, Pending, Broken, and Unknown audit entries (229 / 229 Done in `docs/status/PROJECT_STATUS_REPORT.md` and `docs/status/project-status.json`), all 55 implementation-plan tasks (`docs/status/implementation-plan.json`), and all 952 parity ledger rows (`docs/status/parity-ledger.json`).

The [development report](docs/status/DEVELOPMENT.md) records all implementation waves, verification commands, and release evidence against that audit.

## Task count per phase

| Phase | Objective | Tasks | Status |
|---|---|---:|---|
| 1 | Fix broken foundations, CI and establish parity verification | 12 | ✅ Done |
| 2 | Desktop feasibility, concurrency and performance trials | 7 | ✅ Done |
| 3 | Local authentication, database, security and agent infrastructure | 16 | ✅ Done |
| 4 | Complete Linear functionality, backend APIs and MCP tools | 36 | ✅ Done |
| 5 | Complete desktop UX, native features, SDK and editor integration | 24 | ✅ Done |
| 6 | Reliability, recovery, security, accessibility and testing | 11 | ✅ Done |
| 7 | **Final solo desktop release and complete Linear independence** | 10 | ✅ Done |
| | **Solo desktop subtotal** | **116** | **✅ Done** |
| 8 | Teams, organizations, collaboration, identity and enterprise controls | 18 | ✅ Done |
| | **Total** | **134** | **✅ 134 / 134 Done** |

## First 10 tasks in implementation order

| # | Task | App | Size | Depends on |
|---|---|---|---|---|
| 001 | Repair status and implementation-plan array validation, preserving release evidence requirements | CI | M | — |
| 002 | Fix governance test compilation and missing SQLx test dependency | Server | S | — |
| 003 | Resolve Rust formatting, Clippy and test-helper violations | Services | S | 002 |
| 004 | Correct SCIM error contract tests while preserving workspace isolation | Server | S | 002, 003 |
| 005 | Resolve account erasure tests, ownership transfer and credential revocation | Server | M | 002 |
| 006 | Make webhook and diagnostics security tests deterministic without external network access | Services | M | 002 |
| 007 | Establish the reference baseline and define the solo desktop feature inventory | Documentation | S | — |
| 008 | Classify all 952 legacy contracts by solo applicability, replacement requirements and MCP permissions | CI | M | 001, 007 |
| 009 | Build reusable HTTP, GraphQL, MCP and browser behavioral comparison tests | Server | L | 008 |
| 010 | Capture sanitized reference requests, responses, authorization failures and revision conflicts | Server | M | 009 |