# ADR 0016 — The database is never seeded

- **Status**: accepted
- **Date**: 2026-12

## Context

Until this decision Verk shipped a seed script, `prisma/seed.ts`: a demo
account, a demo team with sample issues, and a search index to match. It ran
through `bun run db:seed`, through the Prisma `seed` hook, from the container
stack's `init` on an empty database (that step is part of
[ADR 0014](0014-optional-container-packaging.md)), and again from two reset
routes — `/api/cron/demo-reset` and `/api/demo/reset` — behind a `DEMO_MODE`
flag that turned the public host into a shared playground that restored its
fake data every day.

One fixture sat under all of it. Every start-up path had to decide whether a
database was "empty enough" to overwrite, the browser suite could only run
against a database that already held the demo rows, the MCP acceptance run
needed the demo user, and a private install began life with data nobody asked
for.

## Decision

The database is **never seeded**.

- `prisma/seed.ts`, the `db:seed` script, the Prisma `seed` hook and the
  `SEED_DEMO` switch are gone. [`docker/init.mjs`](../../docker/init.mjs)
  migrates and creates the storage bucket, nothing more.
- A new database stays empty until someone registers at `/register` and
  creates a team. No migration, start-up hook or service writes sample rows.
- The demo-reset routes, the `vercel.json` schedule that called one of them,
  `DEMO_MODE` and `DEMO_RESET_SECRET` are gone with the data they existed to
  protect.
- Tests create what they need through the product. The Playwright suite's
  global setup ([`tests/e2e/global-setup.ts`](../../tests/e2e/global-setup.ts))
  registers its own account and builds its fixture through the real sign-up,
  onboarding and issue forms; `bun run mcp:acceptance` runs as a team that
  already exists and removes what it made.
- [ADR 0014](0014-optional-container-packaging.md) is amended as to its
  `init` step: it no longer seeds.

## Consequences

- Every install — container, Vercel, a laptop — starts from the same state:
  an empty database with the schema. The first account to register owns the
  first team.
- `docker compose down -v` followed by `docker compose up -d` is a true reset:
  the database that comes back holds no rows.
- There is no demo login. To try the product, register an account.
- A check that needs data — a manual pass, a performance run, a screenshot —
  creates it deliberately through the UI, the API or MCP, and says so.
- The offline cache's stale-row reconciliation (`lib/offline/reconcile.ts`)
  stays as it is. It was written for a reseeded database, but any cached row
  whose number the server serves under another id is still evicted.
