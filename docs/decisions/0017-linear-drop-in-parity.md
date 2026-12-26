# ADR 0017 — Verk targets Linear drop-in parity

- **Status**: accepted
- **Date**: 2026-12

## Context

Verk's vocabulary, state model and API differ from Linear's, and it carries surfaces Linear
does not have (phases, a knowledge workspace, per-issue visibility, issue kinds). That makes
switching from Linear lossy and confusing. The owner chose **full parity** as the goal, with
Linear's terms, flows and API shape, and confirmed that existing Verk data can be discarded.
The working documents are [linear-dropin-plan.md](../linear-dropin-plan.md) and
[linear-parity-matrix.md](../linear-parity-matrix.md).

## Decision

- Verk matches Linear at four layers: vocabulary (100%), daily flows and URLs, the API and
  webhooks (the Linear SDK works by changing the base URL; import is lossless), and feel
  (own icons, tokens and copy — never Linear's brand assets).
- Parity is measured against a **pinned reference** captured in milestone M0. Entries in the
  matrix stay `(unverified)` until then.
- Extras that Linear lacks are **hidden behind flags or removed from the Linear-facing UI**,
  never deleted from the database: `Issue.kind` and `Issue.visibility` (removed from the UI),
  phases and the knowledge workspace (flag off by default), Calendar, Intake and the
  "Agent brief" button (removed). MCP, the API, offline sync, webhook logs, SCIM, SAML and the
  audit log stay.
- Migrations stay **additive** (ADR 0003) even though current data is disposable: other
  installs may exist, and expand-then-flip costs little. Nothing in this program drops a
  column; removals follow the three-release rule.
- `WorkflowStatus` becomes the only source of state. `Issue.status` stays as a derived,
  read-only column written by one function. Narrowed by [ADR 0018](0018-workflow-state-at-the-boundary.md):
  both stored fields stay and ADR 0005 and its two-key reorder wire shape remain in force;
  Linear's vocabulary is accepted and returned at the API boundary instead.

## Consequences

- Large, staged change: nine milestones (M0 to M8), roughly 5 to 8 months with one to two
  engineers. Each milestone ends with the `AGENTS.md` gates and a Chrome DevTools pass.
- Every Linear-facing claim needs a real reference capture; until it exists the plan is a
  best guess.
- Linear changes weekly, so the reference is re-diffed periodically rather than chased live.
- Marketing copy ("Linear UX", "free forever", "no Gantt") must be aligned with what ships.
