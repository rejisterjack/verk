# ADR 0005 — Every issue carries a workflow status and a coarse status

- **Status**: accepted
- **Date**: 2026-11

## Context

Teams need custom board columns ("In review", "Ready for QA"), but automations,
filters, analytics, and GitLab/GitHub integrations all reason about a small,
stable set of states. Picking only one representation either loses custom
columns or breaks every downstream rule when a team renames a column.

## Decision

An issue has **two related state concepts**:

- `status` — the coarse category: `BACKLOG`, `TODO`, `IN_PROGRESS`, `DONE`,
  `CANCELLED`. Rules, analytics, and integrations key on this.
- `workflowStatusId` — the team's actual workflow column (`WorkflowStatus`,
  which has a *type* that maps back to the coarse category). Column identity
  always prefers the workflow status (`resolveIssueColumnKey`).

The pairing is maintained on every write. The critical wire-shape rule: the
reorder route dispatches `{status, order}` payloads (≤2 business keys) to
`reorderIssue`, which re-pairs `workflowStatusId`; any extra key selects the
generic `updateIssue` path, which does **not** re-pair and causes column drift.
Never add keys to reorder payloads.

## Consequences

- Custom columns work without touching any rule that keys on coarse status.
- Two fields can drift if a new write path updates one without re-pairing —
  which is why the wire-shape rule is a documented invariant in
  [AGENTS.md](../../AGENTS.md).
- MCP and the API expose both, and `workflowStatusId` overrides `status` when
  both are sent.
