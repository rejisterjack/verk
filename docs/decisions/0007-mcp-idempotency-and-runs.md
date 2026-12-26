# ADR 0007 — Every MCP write is idempotent; runs can be undone

- **Status**: accepted
- **Date**: 2026-12

## Context

Agents retry. A transport failure after a successful `create_issue` invites a
second, duplicate call; a batch of agent edits has no way back. REST's
`clientMutationId` covered one case — the MCP surface needed a uniform answer.

## Decision

- Every MCP **write** takes an `idempotencyKey`: a call repeated with the same
  key returns the first result instead of running again
  (`ToolIdempotencyKey` / `MutationReceipt`, `lib/mcp/idempotency.ts`).
  `create_issue` also accepts `clientMutationId`.
- Optimistic concurrency everywhere: `update_issue` takes `expectedRevision`
  and returns the conflict as data with the current issue; `update_issue` and
  `bulk_update_issues` support `dryRun` with a `previewToken`.
- `begin_run` / `end_run` / `undo_run` (`lib/mcp/runs.ts`): while a run is
  open, each issue write is recorded with how to put it back; `undo_run`
  reverses the latest run newest-first, skips anything a person changed since,
  and lists what can never be taken back.

## Consequences

- Agent retries are safe by construction; hosts can ask-before-write using the
  standard annotations.
- Agents can reverse their own batches — the "way back from a batch" the
  quickstart teaches.
- Receipt storage grows with write volume (bounded by team activity; rows are
  prunable).
