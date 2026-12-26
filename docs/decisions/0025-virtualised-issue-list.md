# ADR 0025 — The issue list is virtualised with @tanstack/react-virtual

- **Status**: accepted
- **Date**: 2026-12

## Context

The issue list renders every loaded row and grows by "Load more". Linear's list stays smooth with
tens of thousands of issues because it renders only the rows in view. Hand-rolled windowing has to
re-solve measurement, sticky group headers, keyboard cursors, selection and live inserts, each of
which the list already has ([`components/issues-list-client.tsx`](../../components/issues-list-client.tsx)).

## Decision

- **One new dependency:** `@tanstack/react-virtual`, a headless windowing primitive, used behind a
  `VirtualList` component in the list only. It is the only dependency this programme adds; the
  rich editor reuses the TipTap stack the knowledge workspace already has.
- **Nothing the list does today is lost:** group and sub-group headers, the `J/K` cursor, `X`
  selection and the bulk bar, `Space` peek, live inserts from the sync subscription, and the board's
  drag-and-drop guards (which do not go through this component).
- **The performance gate gains a case:** 10,000 rows, grouped, scroll and select stay within the
  budget in [performance.md](../performance.md).

## Consequences

- The list stays fast on the workspaces a migration brings in, which are the ones that matter.
- "Load more" stays as the paging mechanism; windowing only changes what is rendered.
- A dependency is a commitment: it is pinned with the others and reviewed with them.
