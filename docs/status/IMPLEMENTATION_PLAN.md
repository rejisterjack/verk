# Verk Monorepo Implementation Plan

> Generated from the inputs governed by `docs/status/audit-scope.json`; `docs/status/parity-ledger.json` is the deterministic row-status companion to `docs/parity.md`.

## Scope and corrections

- Covers all **21 Partial**, **2 Pending**, and **0 Broken** audited capabilities, plus 18 inferred gaps.
- `docs/status/audit-scope.json` is authoritative for G01-G18 and the accepted mobile exclusion.
- The requested `MONOREPO_STATUS_REPORT.md` and `monorepo-status.json` files do not exist; the `PROJECT_STATUS_REPORT.md` pair is authoritative.
- This is an implementation plan only. It intentionally changes no product source code.
- Mobile is explicitly out of scope because the repository contains no mobile application.

## Phase summary

| Phase | Name | Tasks | Estimate (person-days) |
|---:|---|---:|---:|
| 1 | Contract foundations and migration control | 10 | 30.5 |
| 2 | Public surface parity and contract verification | 5 | 22 |
| 3 | Background jobs and maintenance | 7 | 22 |
| 4 | Feature-area backend closure | 14 | 77 |
| 5 | Client surfaces and product journeys | 8 | 51 |
| 6 | Cross-cutting hardening and CI | 5 | 21 |
| 7 | Distribution, updater, and cutover | 6 | 25 |

## Dependency-ordered task graph

### Phase 1 — Contract foundations and migration control

#### 1. `FND-001` — Record authoritative audit inputs and accepted scope

- **Status:** Completed
- **Estimate:** 0.5 person-days
- **Depends on:** None
- **Audit coverage:** P1-C1
- **Inferred gaps:** G01, G16
- **Files:**
  - `modify` `docs/status/PROJECT_STATUS_REPORT.md`
  - `modify` `docs/status/project-status.json`
  - `create` `docs/status/audit-scope.json`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `python3 -m json.tool docs/status/audit-scope.json`

#### 2. `FND-002` — Generate the current Axum route inventory

- **Status:** Completed
- **Estimate:** 2 person-days
- **Depends on:** FND-001
- **Audit coverage:** P1-C2
- **Inferred gaps:** G02
- **Files:**
  - `modify` `crates/server/src/lib.rs`
  - `create` `crates/server/src/route_catalog.rs`
  - `create` `crates/server/tests/route_catalog.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test route_catalog`

#### 3. `FND-003` — Generate the row-level parity ledger

- **Status:** Completed
- **Estimate:** 4 person-days
- **Depends on:** FND-001, FND-002
- **Audit coverage:** P1-C1
- **Inferred gaps:** G17
- **Files:**
  - `modify` `docs/parity.md`
  - `create` `scripts/generate-parity-ledger.mts`
  - `create` `docs/status/parity-ledger.json`
  - `create` `docs/status/parity-mapping.json`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/generate-parity-ledger.mts --check`

#### 4. `FND-004` — Make OpenAPI exhaustive and route-backed

- **Status:** Completed
- **Estimate:** 5 person-days
- **Depends on:** FND-002
- **Audit coverage:** P1-C2
- **Inferred gaps:** G02
- **Files:**
  - `modify` `crates/server/src/openapi.rs`
  - `create` `crates/server/tests/openapi_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test openapi_contract`

#### 5. `FND-005` — Generate shared TypeScript contracts from canonical schemas

- **Status:** Completed
- **Estimate:** 4 person-days
- **Depends on:** FND-004
- **Audit coverage:** P1-C3, P5-C3
- **Inferred gaps:** G03
- **Files:**
  - `modify` `crates/cli/src/main.rs`
  - `modify` `ui/src/lib/generated-types.ts`
  - `create` `sdk/generated-types.ts`
  - `create` `crates/cli/tests/export_types.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-cli --test export_types && bun --cwd ui typecheck`

#### 6. `FND-006` — Add contract drift and generated-file checks

- **Status:** Completed
- **Estimate:** 3 person-days
- **Depends on:** FND-003, FND-004, FND-005
- **Audit coverage:** P1-C1, P1-C2, P1-C3
- **Inferred gaps:** G02, G03, G18
- **Files:**
  - `modify` `package.json`
  - `modify` `.github/workflows/desktop.yml`
  - `create` `scripts/check-contract-drift.mts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-contract-drift.mts`

#### 7. `FND-007` — Restore pinned Linear contract fixtures

- **Status:** Completed
- **Estimate:** 3 person-days
- **Depends on:** FND-001
- **Audit coverage:** P1-C4, P4-A10
- **Inferred gaps:** None
- **Files:**
  - `create` `crates/services/tests/fixtures/linear/schema.graphql`
  - `create` `crates/services/tests/fixtures/linear/README.md`
  - `create` `crates/services/tests/fixtures/linear/LICENSE`
  - `create` `crates/services/tests/linear_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test linear_contract`

#### 8. `FND-008` — Establish UI unit and component test infrastructure

- **Status:** Completed
- **Estimate:** 3 person-days
- **Depends on:** FND-005
- **Audit coverage:** P0-C3, P5-C1
- **Inferred gaps:** G06
- **Files:**
  - `modify` `ui/package.json`
  - `create` `ui/vitest.config.ts`
  - `create` `ui/src/test/setup.ts`
  - `create` `ui/src/App.test.tsx`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test && bun --cwd ui build`

#### 9. `FND-009` — Establish deterministic browser journey infrastructure

- **Status:** Completed
- **Estimate:** 4 person-days
- **Depends on:** FND-008
- **Audit coverage:** P0-C3, P5-C1
- **Inferred gaps:** G06
- **Files:**
  - `modify` `ui/package.json`
  - `create` `ui/playwright.config.ts`
  - `create` `ui/e2e/global.setup.ts`
  - `create` `ui/e2e/global.teardown.ts`
  - `create` `ui/e2e/smoke.spec.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test:e2e`

#### 10. `FND-010` — Pin status-to-plan coverage validation

- **Status:** Completed
- **Estimate:** 2 person-days
- **Depends on:** FND-003, FND-006
- **Audit coverage:** P1-C1
- **Inferred gaps:** G01, G17
- **Files:**
  - `create` `scripts/check-status-plan-coverage.mts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [x] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [x] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [x] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-status-plan-coverage.mts`

### Phase 2 — Public surface parity and contract verification

#### 11. `SUR-001` — Snapshot and test the full GraphQL schema

- **Estimate:** 4 person-days
- **Depends on:** FND-004
- **Audit coverage:** P2-C4, P4-A9
- **Inferred gaps:** G04
- **Files:**
  - `modify` `crates/server/src/graphql.rs`
  - `create` `crates/server/tests/graphql_contract.rs`
  - `create` `crates/server/tests/snapshots/graphql-schema.graphql`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test graphql_contract`

#### 12. `SUR-002` — Snapshot MCP tools, schemas, annotations, and toolsets

- **Estimate:** 5 person-days
- **Depends on:** FND-004
- **Audit coverage:** P2-C4, P4-A9
- **Inferred gaps:** G04
- **Files:**
  - `modify` `crates/server/src/mcp.rs`
  - `modify` `crates/server/tests/inbound_and_mcp.rs`
  - `create` `crates/server/tests/mcp_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test mcp_contract`

#### 13. `SUR-003` — Complete MCP resources, prompts, and discovery

- **Estimate:** 5 person-days
- **Depends on:** SUR-002
- **Audit coverage:** P2-C4, P4-A9
- **Inferred gaps:** G04
- **Files:**
  - `modify` `crates/server/src/mcp.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `docs/agent-quickstart.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test mcp_contract`

#### 14. `SUR-004` — Add cross-surface service parity tests

- **Estimate:** 5 person-days
- **Depends on:** SUR-001, SUR-002
- **Audit coverage:** P2-C4, P4-A9
- **Inferred gaps:** G04
- **Files:**
  - `create` `crates/server/tests/surface_parity.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test surface_parity`

#### 15. `SUR-005` — Verify webhook and domain-event inventories

- **Estimate:** 3 person-days
- **Depends on:** FND-003
- **Audit coverage:** P3-C4, P4-A11
- **Inferred gaps:** G18
- **Files:**
  - `modify` `crates/services/src/events.rs`
  - `modify` `crates/services/src/integrations.rs`
  - `create` `crates/services/tests/event_inventory.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test event_inventory`

### Phase 3 — Background jobs and maintenance

#### 16. `JOB-001` — Define job payloads, outcomes, and disabled-provider semantics

- **Estimate:** 2 person-days
- **Depends on:** FND-005
- **Audit coverage:** P3-C4
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/config.rs`
  - `create` `crates/services/tests/jobs_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract`

#### 17. `JOB-002` — Implement search document repair

- **Estimate:** 3 person-days
- **Depends on:** JOB-001
- **Audit coverage:** P3-C4, P4-A4
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/views_search.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract search_repair`

#### 18. `JOB-003` — Implement document embedding with explicit provider configuration

- **Estimate:** 4 person-days
- **Depends on:** JOB-001
- **Audit coverage:** P3-C4, P4-A4
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/config.rs`
  - `create` `crates/services/src/embeddings.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract embed_document`

#### 19. `JOB-004` — Implement team embedding fan-out and deduplication

- **Estimate:** 3 person-days
- **Depends on:** JOB-003
- **Audit coverage:** P3-C4, P4-A4
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract embed_team`

#### 20. `JOB-005` — Implement knowledge review reminders

- **Estimate:** 3 person-days
- **Depends on:** JOB-001
- **Audit coverage:** P3-C4, P4-A6
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/knowledge_extra.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract review_reminders`

#### 21. `JOB-006` — Implement stale knowledge detection

- **Estimate:** 3 person-days
- **Depends on:** JOB-001
- **Audit coverage:** P3-C4, P4-A6
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/knowledge.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract stale_detect`

#### 22. `JOB-007` — Implement safe revision compaction

- **Estimate:** 4 person-days
- **Depends on:** JOB-001
- **Audit coverage:** P3-C4, P4-A6
- **Inferred gaps:** G05
- **Files:**
  - `modify` `crates/services/src/jobs.rs`
  - `modify` `crates/services/src/knowledge_extra.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-services --test jobs_contract compact_revisions`

### Phase 4 — Feature-area backend closure

#### 23. `BE-001` — Close team, workspace, invite, membership, and control contracts

- **Estimate:** 5 person-days
- **Depends on:** FND-004
- **Audit coverage:** P4-A1
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/teams.rs`
  - `modify` `crates/services/src/phase4_areas1_4.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_phase4.rs`
  - `create` `crates/server/tests/teams_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test teams_contract`

#### 24. `BE-002` — Complete workflow, triage-rule, and automation behavior

- **Estimate:** 5 person-days
- **Depends on:** SUR-005
- **Audit coverage:** P4-A3
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/workflow.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_phase4.rs`
  - `create` `crates/server/tests/workflow_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test workflow_contract`

#### 25. `BE-003` — Complete saved-view filters, favorites, and personal issue views

- **Estimate:** 5 person-days
- **Depends on:** JOB-002
- **Audit coverage:** P4-A4
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/views_search.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_phase4.rs`
  - `create` `crates/server/tests/views_search_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test views_search_contract`

#### 26. `BE-004` — Complete planning detail and portfolio operations

- **Estimate:** 6 person-days
- **Depends on:** FND-004
- **Audit coverage:** P4-A5
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/planning.rs`
  - `modify` `crates/services/src/planning_extra.rs`
  - `modify` `crates/services/src/portfolio_and_templates.rs`
  - `modify` `crates/server/src/rest_wave2.rs`
  - `create` `crates/server/tests/planning_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test planning_contract`

#### 27. `BE-005` — Implement phase-template CRUD and instantiation

- **Estimate:** 5 person-days
- **Depends on:** BE-004
- **Audit coverage:** P4-A5, P5-C3
- **Inferred gaps:** G14
- **Files:**
  - `modify` `crates/db/migrations/0001_initial.sql`
  - `modify` `crates/services/src/portfolio_and_templates.rs`
  - `modify` `crates/server/src/lib.rs`
  - `modify` `crates/server/src/rest_wave2.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test planning_contract phase_template`

#### 28. `BE-006` — Complete knowledge ACLs, search, page, review, and export contracts

- **Estimate:** 7 person-days
- **Depends on:** JOB-005, JOB-006, JOB-007
- **Audit coverage:** P4-A6
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/knowledge.rs`
  - `modify` `crates/services/src/knowledge_extra.rs`
  - `modify` `crates/server/src/lib.rs`
  - `create` `crates/server/tests/knowledge_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test knowledge_contract`

#### 29. `BE-007` — Fix knowledge share-link creation and revocation

- **Estimate:** 3 person-days
- **Depends on:** BE-006
- **Audit coverage:** P4-A6, P5-C3
- **Inferred gaps:** G13
- **Files:**
  - `modify` `crates/services/src/knowledge.rs`
  - `modify` `crates/services/src/knowledge_extra.rs`
  - `modify` `crates/server/src/lib.rs`
  - `modify` `sdk/verk.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test knowledge_contract share_link`

#### 30. `BE-008` — Complete customer, contact, request, intake, progress, and inbox contracts

- **Estimate:** 5 person-days
- **Depends on:** FND-004
- **Audit coverage:** P4-A7
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/customers_inbox.rs`
  - `modify` `crates/services/src/phase4_areas5_12.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_phase4_b.rs`
  - `create` `crates/server/tests/customers_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test customers_contract`

#### 31. `BE-009` — Complete analytics, flow, dashboard, report, export, and audit contracts

- **Estimate:** 5 person-days
- **Depends on:** FND-004
- **Audit coverage:** P4-A8
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/reporting.rs`
  - `modify` `crates/services/src/governance.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_extra.rs`
  - `create` `crates/server/tests/reporting_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test reporting_contract`

#### 32. `BE-010` — Complete agent context snapshots, proposals, and public API contracts

- **Estimate:** 6 person-days
- **Depends on:** SUR-004
- **Audit coverage:** P4-A9
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/agents.rs`
  - `modify` `crates/services/src/governance.rs`
  - `modify` `crates/server/src/lib.rs`
  - `modify` `crates/server/src/rest.rs`
  - `create` `crates/server/tests/agents_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test agents_contract`

#### 33. `BE-011` — Complete CSV and Linear import/export workflows

- **Estimate:** 5 person-days
- **Depends on:** FND-007, JOB-001
- **Audit coverage:** P1-C4, P4-A10
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/import_export.rs`
  - `modify` `crates/server/src/rest.rs`
  - `modify` `crates/server/src/rest_wave2.rs`
  - `create` `crates/server/tests/import_export_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test import_export_contract`

#### 34. `BE-012` — Complete SCIM and integration administration contracts

- **Estimate:** 5 person-days
- **Depends on:** SUR-005
- **Audit coverage:** P4-A11
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/integrations.rs`
  - `modify` `crates/services/src/webhooks_inbound.rs`
  - `modify` `crates/server/src/rest_inbound.rs`
  - `create` `crates/server/tests/identity_integrations_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test identity_integrations_contract scim`

#### 35. `BE-013` — Implement SAML login, passkeys, and social/OIDC sign-in

- **Estimate:** 10 person-days
- **Depends on:** BE-012
- **Audit coverage:** P4-A11
- **Inferred gaps:** G15
- **Files:**
  - `modify` `crates/db/migrations/0001_initial.sql`
  - `modify` `crates/services/src/auth.rs`
  - `modify` `crates/services/src/identity_extra.rs`
  - `modify` `crates/services/src/config.rs`
  - `modify` `crates/server/src/lib.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test identity_integrations_contract identity`

#### 36. `BE-014` — Complete privacy, governance, controls, and diagnostics contracts

- **Estimate:** 5 person-days
- **Depends on:** BE-001, BE-010
- **Audit coverage:** P4-A12
- **Inferred gaps:** None
- **Files:**
  - `modify` `crates/services/src/oauth_and_privacy.rs`
  - `modify` `crates/services/src/governance.rs`
  - `modify` `crates/services/src/operations.rs`
  - `modify` `crates/server/src/rest_extra.rs`
  - `create` `crates/server/tests/governance_contract.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test governance_contract`

### Phase 5 — Client surfaces and product journeys

#### 37. `CLI-001` — Synchronize the TypeScript SDK with canonical OpenAPI

- **Estimate:** 6 person-days
- **Depends on:** BE-005, BE-007, BE-010, BE-011, FND-005
- **Audit coverage:** P5-C3
- **Inferred gaps:** G07
- **Files:**
  - `modify` `sdk/verk.ts`
  - `modify` `sdk/README.md`
  - `create` `sdk/verk.test.ts`
  - `create` `sdk/package.json`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd sdk test && bun scripts/check-contract-drift.mts`

#### 38. `CLI-002` — Secure and test the VS Code extension

- **Estimate:** 4 person-days
- **Depends on:** CLI-001
- **Audit coverage:** P5-C3
- **Inferred gaps:** G08
- **Files:**
  - `modify` `extensions/vscode/extension.js`
  - `modify` `extensions/vscode/package.json`
  - `modify` `extensions/vscode/README.md`
  - `create` `extensions/vscode/extension.test.js`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd extensions/vscode test && node --check extensions/vscode/extension.js`

#### 39. `CLI-003` — Build team, workflow, view, and settings SPA journeys

- **Estimate:** 7 person-days
- **Depends on:** BE-001, BE-002, BE-003, FND-009
- **Audit coverage:** P0-C3, P4-A1, P4-A3, P4-A4, P5-C1
- **Inferred gaps:** G06
- **Files:**
  - `modify` `ui/src/App.tsx`
  - `modify` `ui/src/pages/SettingsHubPage.tsx`
  - `modify` `ui/src/pages/ViewsAndDeletedPage.tsx`
  - `create` `ui/e2e/team-settings.spec.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test && bun --cwd ui test:e2e`

#### 40. `CLI-004` — Build planning, phase-template, and release SPA journeys

- **Estimate:** 7 person-days
- **Depends on:** BE-004, BE-005, FND-009
- **Audit coverage:** P4-A5, P5-C1
- **Inferred gaps:** None
- **Files:**
  - `modify` `ui/src/App.tsx`
  - `modify` `ui/src/pages/ProjectsAndAgentsPages.tsx`
  - `modify` `ui/src/pages/RoadmapPage.tsx`
  - `create` `ui/e2e/planning.spec.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test:e2e planning.spec.ts`

#### 41. `CLI-005` — Build knowledge and public-sharing SPA journeys

- **Estimate:** 8 person-days
- **Depends on:** BE-006, BE-007, FND-009
- **Audit coverage:** P4-A6, P5-C1
- **Inferred gaps:** G13
- **Files:**
  - `modify` `ui/src/App.tsx`
  - `modify` `ui/src/pages/DocsAndCyclesPages.tsx`
  - `create` `ui/src/pages/PublicSharePage.tsx`
  - `create` `ui/e2e/knowledge.spec.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test:e2e knowledge.spec.ts`

#### 42. `CLI-006` — Build customer, reporting, agent, import, and governance SPA journeys

- **Estimate:** 9 person-days
- **Depends on:** BE-008, BE-009, BE-010, BE-011, BE-014, FND-009
- **Audit coverage:** P4-A7, P4-A8, P4-A9, P4-A10, P4-A12, P5-C1
- **Inferred gaps:** None
- **Files:**
  - `modify` `ui/src/App.tsx`
  - `modify` `ui/src/pages/CustomersPage.tsx`
  - `modify` `ui/src/pages/PlanningAndOpsPages.tsx`
  - `modify` `ui/src/pages/ProjectsAndAgentsPages.tsx`
  - `create` `ui/e2e/admin-journeys.spec.ts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui test:e2e admin-journeys.spec.ts`

#### 43. `CLI-007` — Add SPA accessibility and Lighthouse evidence

- **Estimate:** 4 person-days
- **Depends on:** CLI-003, CLI-004, CLI-005, CLI-006
- **Audit coverage:** P5-C1
- **Inferred gaps:** G06
- **Files:**
  - `modify` `ui/package.json`
  - `create` `ui/lighthouse.config.cjs`
  - `create` `docs/status/evidence/accessibility.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun --cwd ui build && bun --cwd ui test:a11y`

#### 44. `CLI-008` — Add desktop native unit seams and packaged smoke tests

- **Estimate:** 6 person-days
- **Depends on:** CLI-003
- **Audit coverage:** P0-C4, P5-C2
- **Inferred gaps:** G09
- **Files:**
  - `modify` `crates/desktop/src/lib.rs`
  - `modify` `crates/desktop/Cargo.toml`
  - `create` `crates/desktop/tests/native_contract.rs`
  - `create` `scripts/desktop-smoke.mts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-desktop && bun scripts/desktop-smoke.mts --help`

### Phase 6 — Cross-cutting hardening and CI

#### 45. `QA-001` — Enforce the complete CI verification matrix

- **Estimate:** 4 person-days
- **Depends on:** FND-006, SUR-004, JOB-007, CLI-002, CLI-007, CLI-008
- **Audit coverage:** P0-C3, P0-C4, P2-C4, P3-C4, P5-C1, P5-C2, P5-C3
- **Inferred gaps:** G18
- **Files:**
  - `modify` `.github/workflows/desktop.yml`
  - `modify` `package.json`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo fmt --all -- --check && cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings && cargo test --workspace --exclude verk-desktop && bun --cwd ui build`

#### 46. `QA-002` — Add cross-surface authorization matrices

- **Estimate:** 6 person-days
- **Depends on:** BE-013, BE-014, CLI-001
- **Audit coverage:** P2-C4, P4-A9, P4-A11, P4-A12
- **Inferred gaps:** None
- **Files:**
  - `create` `crates/server/tests/authorization_matrix.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test authorization_matrix`

#### 47. `QA-003` — Add representative migration-upgrade fixtures

- **Estimate:** 5 person-days
- **Depends on:** BE-005, BE-013
- **Audit coverage:** P1-C1, P7-C1
- **Inferred gaps:** None
- **Files:**
  - `create` `crates/db/tests/fixtures/v0_1_reference.db`
  - `create` `crates/db/tests/migration_upgrade.rs`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-db --test migration_upgrade`

#### 48. `QA-004` — Retain security, redaction, backup, recovery, and performance evidence

- **Estimate:** 3 person-days
- **Depends on:** QA-001, QA-002, QA-003
- **Audit coverage:** P4-A12, P7-C1
- **Inferred gaps:** G12, G18
- **Files:**
  - `modify` `crates/server/tests/security_audit.rs`
  - `modify` `crates/server/tests/hardening.rs`
  - `modify` `crates/server/tests/perf_budget.rs`
  - `create` `docs/status/evidence/hardening.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo test -p verk-server --test security_audit --test hardening --test perf_budget`

#### 49. `QA-005` — Gate release readiness on a zero-unexplained-gap ledger

- **Estimate:** 3 person-days
- **Depends on:** FND-010, QA-004
- **Audit coverage:** P1-C1, P7-C1
- **Inferred gaps:** G17, G18
- **Files:**
  - `create` `scripts/check-release-readiness.mts`
  - `modify` `.github/workflows/release-desktop.yml`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-release-readiness.mts`

### Phase 7 — Distribution, updater, and cutover

#### 50. `REL-001` — Configure the Tauri updater and signed manifests

- **Estimate:** 5 person-days
- **Depends on:** CLI-008, QA-005
- **Audit coverage:** P7-C1
- **Inferred gaps:** G10
- **Files:**
  - `modify` `crates/desktop/Cargo.toml`
  - `modify` `crates/desktop/src/lib.rs`
  - `modify` `crates/desktop/tauri.conf.json`
  - `modify` `.github/workflows/release-desktop.yml`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `cargo check -p verk-desktop`

#### 51. `REL-002` — Configure macOS signing and notarization

- **Estimate:** 4 person-days
- **Depends on:** REL-001
- **Audit coverage:** P7-C1
- **Inferred gaps:** G11
- **Files:**
  - `modify` `.github/workflows/release-desktop.yml`
  - `create` `docs/runbooks/macos-signing.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-release-readiness.mts`

#### 52. `REL-003` — Configure Windows Authenticode signing

- **Estimate:** 4 person-days
- **Depends on:** REL-001
- **Audit coverage:** P7-C1
- **Inferred gaps:** G11
- **Files:**
  - `modify` `.github/workflows/release-desktop.yml`
  - `create` `docs/runbooks/windows-signing.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-release-readiness.mts`

#### 53. `REL-004` — Verify Linux packages, metadata, and checksums

- **Estimate:** 3 person-days
- **Depends on:** REL-001
- **Audit coverage:** P7-C1
- **Inferred gaps:** G12
- **Files:**
  - `modify` `.github/workflows/release-desktop.yml`
  - `create` `scripts/verify-desktop-artifacts.mts`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/verify-desktop-artifacts.mts --help`

#### 54. `REL-005` — Run fresh-install, upgrade, rollback, deep-link, and uninstall smoke tests

- **Estimate:** 7 person-days
- **Depends on:** REL-002, REL-003, REL-004, QA-003
- **Audit coverage:** P0-C4, P5-C2, P7-C1
- **Inferred gaps:** G09, G12
- **Files:**
  - `modify` `.github/workflows/release-desktop.yml`
  - `create` `docs/status/evidence/installer-smoke.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/desktop-smoke.mts --matrix`

#### 55. `REL-006` — Document release cutover and rollback decision

- **Estimate:** 2 person-days
- **Depends on:** REL-005
- **Audit coverage:** P1-C1, P7-C1
- **Inferred gaps:** G12, G17
- **Files:**
  - `create` `docs/runbooks/desktop-cutover.md`
  - `create` `docs/status/RELEASE_READINESS.md`
- **Implementation:**
  1. Confirm the canonical service and authorization boundary before adding surface-specific behavior.
  1. Implement the listed contract and keep REST, GraphQL, MCP, SDK, UI, and desktop callers aligned where applicable.
  1. Add focused automated evidence and update generated inventories without weakening existing invariants.
- **Acceptance:**
  - [ ] Every listed modify path remains the implementation seam and every create path is added with deterministic coverage.
  - [ ] Authorization, optimistic concurrency, loopback-only networking, transaction, trigger, and secret-redaction invariants remain intact.
  - [ ] The focused verification command passes and the parity ledger links the task evidence to its source capabilities.
- **Verification:**
  - `bun scripts/check-release-readiness.mts`

## Final repository gates

```sh
cargo fmt --all -- --check
cargo clippy --workspace --exclude verk-desktop --all-targets -- -D warnings
cargo test --workspace --exclude verk-desktop
bun --cwd ui build
cargo check -p verk-desktop
```
