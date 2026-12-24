# Testing

How Verk is verified, and how to run each layer while iterating. The required
gate before any source change is done: `bunx tsc --noEmit && bunx eslint
<changed files> && bunx vitest run`.

## The layers

| Layer | Runner | What it proves | Where |
| --- | --- | --- | --- |
| Unit | vitest (122 files) | Services, pure logic, route contracts, MCP tool surface, migrations | `tests/unit/` |
| Contract | vitest (`linear-contract.test.ts`) | Every GraphQL document the Linear importer sends validates against Linear's published schema, pinned by digest, and none is written where the check cannot see it | `tests/unit/`, `tests/fixtures/linear/` |
| Browser (e2e) | Playwright, chromium | Sign-in, board, keyboard, offline, releases, phases, system health, an MCP host signing in over OAuth end to end | `tests/e2e/` |
| MCP smoke / acceptance | `bun run mcp:smoke`, `bun run mcp:acceptance` | The live MCP endpoint speaks the protocol end to end | `scripts/mcp-*.ts` |
| SCIM smoke | `bun run scim:smoke` | A live SCIM deployment answers RFC 7644 | `scripts/scim-smoke.ts` |
| Performance gate | `bun run perf:gate` | Hot endpoints stay under p95 thresholds | `scripts/performance-gate.mts` |

CI runs lint, typecheck, the full unit suite, a production build, migrations,
the drift check and Playwright — on pushes to `main` and PRs targeting
`main` and `dev` (`.github/workflows/ci.yml`), with an isolated Postgres
service so e2e never needs a shared database.

## Running unit tests

```bash
bun run test                                  # the whole suite
bunx vitest run tests/unit/issue-filter.test.ts   # one file
bun run test:watch                            # watch mode while iterating
```

The default vitest environment is `node`; a test that needs a DOM opts in per
file with `// @vitest-environment happy-dom` (the `select-field-form` and form
tests do). The `@/` alias resolves to the repo root. The logger is quiet under
vitest unless `LOG_LEVEL` is set — set `LOG_LEVEL=debug` to see handler traces
in a failing run.

Suites with a special job:

- `migrations.test.ts` — fails on any non-additive migration (DROP, RENAME,
  TRUNCATE) after the platform-kernel baseline, and checks folder structure.
  The rules: [migrations.md](migrations.md).
- `migrations` drift (`bun run db:drift`) — the applied migrations must
  reproduce `schema.prisma` (one documented exception: the pgvector HNSW index).
- `workflow-history-sql.test.ts` — runs four additive migrations on a real
  PostgreSQL and checks the history, archive and cascade behaviour they create.
  It needs a throwaway database with `pg_trgm`, `pgcrypto` and `vector`, given
  as `TEST_DATABASE_URL`, and is skipped without it.
- `openapi-sdk.test.ts` — the OpenAPI document has unique operation ids and the
  SDK sends bearer auth and `If-Match` revisions.
- `openapi-coverage.test.ts` — every public `app/api/**/route.ts` appears in
  the OpenAPI document or sits on the justified internal allowlist.
- `linear-contract.test.ts` — Linear's published schema is pinned under
  `tests/fixtures/linear/` (its README has the revision, the SHA-256 and the way to
  re-pin). The suite checks that digest and validates every document in
  `lib/import/linear-documents.ts` against the schema. That proves names and types
  only: the deployed API can differ from the published schema, so a read-only run
  against the real workspace is still needed before a migration.
- `mcp-tools.test.ts` / `mcp-tool-contract.test.ts` — pin the MCP tool surface
  (78 tools), annotations, error shape, and role boundaries. Update these when
  the surface changes, together with the README inventory and the skill
  reference (see the docs policy in [CONTRIBUTING](../CONTRIBUTING.md)).

## Running browser tests

```bash
bun run test:e2e                        # whole suite (auto-starts the dev server)
bunx playwright test tests/e2e/keyboard.spec.ts   # one spec
bunx playwright test --debug            # headed, with the inspector
```

Playwright reuses an already-running dev server on `:23817`
(`reuseExistingServer`), or starts one; point it elsewhere with
`PLAYWRIGHT_BASE_URL`. The database must be migrated first
(`bun run db:migrate`) and nothing is seeded: `tests/e2e/global-setup.ts`
registers the suite''s own account (`e2e@verk.dev` by default — `E2E_EMAIL` and
`E2E_PASSWORD` override it), creates its team `acme-engineering` through
onboarding, and adds the few rows some specs open by number. On a database that
already has them it only signs in, so it needs a host with open registration and
no email provider — CI''s. Specs sign in through `tests/e2e/helpers/auth.ts`
(`signIn`), and everything they create is name-prefixed `E2E`; to clean that up:

```bash
bun scripts/cleanup-e2e-artifacts.mts
```

Run against a fast server — the container stack, for instance — with one
worker, `bunx playwright test --workers=1`: every spec signs in and the app
allows 30 sign-ins a minute per address, and a few specs write to the same
fixture issue. CI's dev server is slow enough on its own.

Install the browser once with `bunx playwright install chromium` (CI uses
`--with-deps`).

## Live checks against a running server

```bash
VERK_BASE_URL=http://localhost:23817 VERK_API_KEY=verk_... bun run mcp:smoke
VERK_BASE_URL=http://localhost:23817 bun run mcp:acceptance   # first agent session, end to end; self-cleaning
SCIM_TOKEN=... SCIM_TEAM_NAME="Acme" bun run scim:smoke
PERF_TEAM_ID=... PERF_API_KEY=... bun run perf:gate
```

The acceptance run needs a team to run as — the first team and its first owner,
or the ones `VERK_TEAM_SLUG` and `VERK_USER_EMAIL` name — makes a temporary
admin key, walks a complete agent session (connect, orient, file, change safely,
read back, remove), deletes everything it created, and exits non-zero if any
check fails.

## Where a new test goes

- A rule in `lib/services/*` or pure logic in `lib/*` → a unit test next to the
  existing one for that module.
- A new MCP tool → extend `mcp-tools.test.ts` and the role/contract tests; the
  count assertion must change in the same PR as the tool.
- A new REST route → add it to `lib/openapi` (the coverage test fails
  otherwise).
- A GraphQL document sent to Linear → `lib/import/linear-documents.ts`, never
  inline in a caller: the contract test validates it there and fails on one
  written anywhere else.
- A user-visible flow (sign-in, board, keyboard, offline) → a Playwright spec;
  keep it deterministic: create what it needs, or rely on the rows
  `global-setup.ts` already made.
- A migration-sensitive behavior → `migrations.test.ts` plus the drift check.