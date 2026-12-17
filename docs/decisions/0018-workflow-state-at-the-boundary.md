ADR 0018  Linear's workflow vocabulary at the boundary; the stored model stays

- **Status**: accepted
- **Date**: 2026-12
- **Refines**: [0005](0005-workflow-status-vs-coarse-status.md) (it does not supersede it) and
  narrows the last bullet of [0017](0017-linear-drop-in-parity.md)

## Context

[ADR 0017](0017-linear-drop-in-parity.md) asks for one workflow state, spelled the way Linear
spells it. Linear has a state per team with a type (backlog, unstarted, started, completed,
canceled), plus Triage and Duplicate. Verk stores two fields, `Issue.status` (a coarse enum with
the spelling `CANCELLED`) and `Issue.workflowStatusId` (the team's column), kept paired by
[ADR 0005](0005-workflow-status-vs-coarse-status.md).

Removing `Issue.status` outright was the first sketch. It would touch about 130 references,
every offline outbox op (`baseRevision`, `columnKey`), the `{status, order}` reorder payload
that AGENTS.md pins, the board drag guards, analytics, SLA, automations and the integrations.
Renaming the `CANCELLED` enum value is a `RENAME`, which the migration test forbids.

## Decision

Keep both stored fields and the one place that pairs them. Change only what a client sees and
sends:

- **Input.** A write (create, update, bulk) accepts Linear's spelling: `Canceled`, `In Progress`,
  `in-progress`. `parseIssueStatus` (`lib/workflow.ts`) maps it to the stored value before
  validation. The reorder payload and the filter enums are unchanged: reorder still takes the
  stored spelling and exactly `{status, order}`.
- **Output.** REST issue responses add `stateType` (`backlog`, `unstarted`, `started`,
  `completed`, `canceled`), next to `priorityValue`, `priorityLabel` and `estimateValue`
  (`withLinearFields`, `lib/priority.ts`). The stored `status` is still returned.
- **Duplicate.** A new team's default workflow has six states: Backlog, Todo, In Progress, Done,
  Canceled and Duplicate. Duplicate has type `canceled`, so every rule that keys on the coarse
  status still sees "canceled". Marking an issue as a duplicate moves it to the team's Duplicate
  state when it has one, else to its first canceled state. Existing teams are not changed: they
  can add the state in workflow settings.
- **One writer.** `resolveStatus` (`lib/services/workflow.ts`) stays the function that pairs a
  `workflowStatusId` with its coarse `status`. `updateIssue`, `reorderIssue`, `createIssue`,
  automations and bulk edits already go through it or through the same `TYPE_TO_STATUS` map.

## Not done, on purpose

- The `CANCELLED` enum value is not renamed. Doing it needs a new value added, data copied and
  the old value left in place, which is a larger, separate change. The UI says "Canceled" and the
  API accepts it.
- `Issue.status` is not removed, and Triage is not turned into a state. Triage stays the
  `triageAt` column plus the Triage page.
- GraphQL and MCP still return the stored names. They move with the GraphQL work (M5).

## Consequences

- A Linear client or importer can send and read Linear's words today, with no migration and no
  risk to the offline queue or the board.
- The two fields can still drift if a new write path forgets to pair them. The invariants in
  AGENTS.md and `resolveStatus` stay the guard; a live check on 2026-12-17 found zero issues whose
  status disagrees with their column type.
- If the stored enum is ever renamed, `parseIssueStatus` is the single place that maps spellings.
