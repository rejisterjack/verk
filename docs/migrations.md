# Migrations

Rules that keep every existing installation upgradable. CI enforces the mechanical parts;
the rest is review.

## Compatibility promise

- From `20261205160000_platform_kernel` on, migrations are **additive**: add tables, columns,
  indexes and constraints. Never `DROP TABLE/COLUMN/TYPE`, `RENAME`, or `TRUNCATE`.
  `tests/unit/migrations.test.ts` fails on any of these.
- Removing something takes three releases: stop reading it, stop writing it after a documented
  window, then drop it in a later release, moving the test's `ADDITIVE_BASELINE` forward in
  the same change and noting it in the release notes.

## Workflow

1. Change `prisma/schema.prisma`, then run
   `bunx prisma migrate dev --name <snake_case_verb_noun>` against a local database that has
   every existing migration applied.
2. Read the generated SQL before committing it. Prisma rewrites a table for some type changes
   (`ALTER COLUMN` from `TEXT` to a bounded type, for instance). That is fine on small tables;
   for `Issue`, `Comment`, `IssueActivity`, `Notification` and `DomainEvent` add a new column
   instead of retyping an old one.
3. Never edit a migration that has been applied anywhere. Fix forward with a new migration.
4. Names are `YYYYMMDDHHMMSS_snake_case_name`; one `migration.sql` per folder and nothing else.
   `prisma migrate deploy` applies folders in name order, so the name is the contract.
5. A backfill that touches more than a few thousand rows gets its own migration and must be
   restart-safe: `UPDATE ... WHERE "newColumn" IS NULL`, batched if needed, so a crash midway
   leaves work that the next run simply continues. Schema change and backfill are two migrations.

## Indexes

Migrations run inside a transaction, so `CREATE INDEX CONCURRENTLY` is not available. For a
large table, add the index during low traffic and keep it targeted; partial indexes are fine.

## Gates

- `tests/unit/migrations.test.ts` checks folder structure, the Postgres lock file and additivity.
- CI runs `bunx prisma validate`, and after `prisma migrate deploy` on an ephemeral Postgres,
  `bun run db:drift` fails when the applied migrations do not reproduce `schema.prisma`.
  The checker permits exactly one externally managed difference: the pgvector HNSW
  embedding index, which Prisma cannot represent on an `Unsupported("vector(1536)")` field.
- `prisma/seed.ts` must run against the newest migration; CI seeds before Playwright.

## Deploys

`scripts/vercel-build.mjs` runs `prisma migrate deploy` before `next build`. A migration that
fails stops the deploy, so a bad migration never reaches the running app, but it also blocks
the release. Keep each migration small enough that a failure is easy to pinpoint.
