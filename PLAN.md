# Verk — Local-First Linear Replacement

**134 planned tasks across eight phases**, covering all 130 Partial, Pending and Broken audit entries, plus seven inferred cross-cutting gaps.

The first 116 tasks target a fully functional, local-only desktop application for a solo developer working with AI agents. The remaining 18 cover future organizational, collaboration, mobile and cloud capabilities.

The existing `PROJECT_STATUS` audit is the source of truth because the requested `MONOREPO_STATUS` files are absent. Both existing implementation plan files remain unchanged under the current Plan Mode restrictions.

## Task count per phase

| Phase | Objective | Tasks |
|---|---|---:|
| 1 | Fix broken foundations, CI and establish parity verification | 12 |
| 2 | Desktop feasibility, concurrency and performance trials | 7 |
| 3 | Local authentication, database, security and agent infrastructure | 16 |
| 4 | Complete Linear functionality, backend APIs and MCP tools | 36 |
| 5 | Complete desktop UX, native features, SDK and editor integration | 24 |
| 6 | Reliability, recovery, security, accessibility and testing | 11 |
| 7 | **Final solo desktop release and complete Linear independence** | 10 |
| | **Solo desktop subtotal** | **116** |
| 8 | Future teams, organizations, collaboration, mobile and cloud | 18 |
| | **Total** | **134** |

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
