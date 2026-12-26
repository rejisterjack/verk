# ADR 0003 — Migrations are additive-only

- **Status**: accepted
- **Date**: 2026-12

## Context

Every Verk deployment runs `prisma migrate deploy` during its own build, with
no operator standing by. A destructive migration — a dropped column, a retype
that rewrites a large table — can take a healthy installation down at deploy
time, with the previous app version still live against the new schema.

## Decision

From `20261205160000_platform_kernel` on, migrations only **add**: tables,
columns, indexes, constraints. Never `DROP`, `RENAME`, or `TRUNCATE`.
Removing something takes three releases — stop reading it, stop writing it
after a documented window, then drop it in a later release, moving the test's
baseline forward in the same change. Backfills over a few thousand rows get
their own restart-safe migration. All of this is mechanical:
`tests/unit/migrations.test.ts` fails on any violation, and CI's drift check
proves the migrations reproduce `schema.prisma`. The full workflow is in
[docs/migrations.md](../migrations.md).

## Consequences

- Every existing installation is upgradable, and the previous app version
  keeps working against the newer schema — which is also what makes rollbacks
  safe ([docs/deployment.md](../deployment.md)).
- A failed migration stops the deploy *before* go-live, never after.
- The schema accretes until removal windows run; that cost is accepted over
  the risk of destructive deploys.
