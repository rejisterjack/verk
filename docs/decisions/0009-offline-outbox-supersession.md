# ADR 0009 — The offline outbox: supersession, rebase-once, parked conflicts

- **Status**: accepted
- **Date**: 2026-11

## Context

An offline-first PWA (ADR 0002) queues writes in IndexedDB and flushes them
later. Naive replay creates three failures: a stale queued edit overwriting a
newer intent from the same user, a comment lost because a superseded edit
failed, and an endless conflict loop when the server moved on.

## Decision

The outbox (`lib/offline/`) follows rules that must survive refactors:

- Ops carry `baseRevision`, sent as `If-Match` — optimistic concurrency.
- Move/edit ops are **last-write-wins**: a new drag or quick-edit supersedes
  the issue's queued update/reorder ops. Additive ops — comments, labels,
  drafts, reactions, relations, subscriptions — are never superseded.
- On 409 for a move op the engine **rebases once** onto the server revision
  and retries; only a second conflict parks the issue for the manual
  keep-mine/keep-server dialog. Conflict-parked ops never re-enter the queue.
- Retries use `nextAttemptAt` scheduling — never an inline sleep in the queue
  loop, so one failing op cannot block the rest.
- The cache self-heals stale seed rows on hydrate (`lib/offline/reconcile.ts`):
  rows whose number the server now serves under a different id are evicted —
  do not "fix" the 404-drop logic.

## Consequences

- The latest intent always wins offline; additive work is never lost to a
  superseded edit.
- Conflicts are bounded (one rebase, then a human decision) and visible.
- Board identity survives sync acks via the op's top-level `columnKey` — a
  documented invariant in [AGENTS.md](../../AGENTS.md).
