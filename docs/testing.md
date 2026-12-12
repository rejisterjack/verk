# Testing

How Verk is verified, and how to run each layer while iterating. The required
gate before any source change is done: `bunx tsc --noEmit && bunx eslint
<changed files> && bunx vitest run`.

## The layers

| Layer | Runner | What it proves | Where |
| --- | --- | --- | --- |
| Unit | vitest (114 files, ~1,070 tests) | Services, pure logic, route contracts, MCP tool surface, migrations | `tests/unit/` |
| Browser (e2e) | Playwright, chromium | Sign-in, board, keyboard, offline, releases, phases, system health | `tests/e2e/` |
| MCP smoke / acceptance | `bun run mcp:smoke`, `bun run mcp:acceptance` | The live MCP endpoint speaks the protocol end to end | `scripts/mcp-*.ts` |
| SCIM smoke | `bun run scim:smoke` | A live SCIM deployment answers RFC 7644 | `scripts/scim-smoke.ts` |
| Performance gate | `bun run perf:gate` | Hot endpoints stay under p95 thresholds | `scripts/performance-gate.mts` |

CI runs lint, typecheck, the full unit suite, a production build, migrations,
the drift check, seed, and Playwright — on pushes to `main` and PRs targeting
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
- `openapi-sdk.test.ts` — the OpenAPI document has unique operation ids and the
  SDK sends bearer auth and `If-Match` revisions.
- `openapi-coverage.test.ts` — every public `app/api/**/route.ts` appears in
  the OpenAPI document or sits on the justified internal allowlist.
- `mcp-tools.test.ts` / `mcp-tool-contract.test.ts` — pin the MCP tool surface
  (73 tools), annotations, error shape, and role boundaries. Update these when
  the surface changes, together with the README inventory and the skill
  reference (see the docs policy in [CONTRIBUTING](../CONTRIBUTING.md)).

## Running browser tests

```bash
bun run test:e2e                        # whole suite (auto-starts the dev server)
bunx playwright test tests/e2e/keyboard.spec.ts   # one spec
bunx playwright test --debug            # headed, with the inspector
```

Playwright reuses an already-running dev server on `:3000`
(`reuseExistingServer`), or starts one; point it elsewhere with
`PLAYWRIGHT_BASE_URL`. The database must be migrated and seeded first
(`bun run db:migrate && bun run db:seed`). Specs sign in through
`tests/e2e/helpers/auth.ts` (`loginAsDemo` — the seeded `demo@verk.dev`), and
everything they create is name-prefixed `E2E`; against the demo workspace, clean
up with:

```bash
bun scripts/cleanup-e2e-artifacts.mts
```

Install the browser once with `bunx playwright install chromium` (CI uses
`--with-deps`).

## Live checks against a running server

```bash
VERK_BASE_URL=http://localhost:3000 VERK_API_KEY=verk_... bun run mcp:smoke
VERK_BASE_URL=http://localhost:3000 bun run mcp:acceptance   # first agent session, end to end; self-cleaning
SCIM_TOKEN=... SCIM_TEAM_NAME="Acme" bun run scim:smoke
PERF_TEAM_ID=... PERF_API_KEY=... bun run perf:gate
```

The acceptance run makes a temporary admin key, walks a complete agent session
(connect, orient, file, change safely, read back, remove), deletes everything
it created, and exits non-zero if any check fails.

## Where a new test goes

- A rule in `lib/services/*` or pure logic in `lib/*` → a unit test next to the
  existing one for that module.
- A new MCP tool → extend `mcp-tools.test.ts` and the role/contract tests; the
  count assertion must change in the same PR as the tool.
- A new REST route → add it to `lib/openapi` (the coverage test fails
  otherwise).
- A user-visible flow (sign-in, board, keyboard, offline) → a Playwright spec;
  keep it deterministic against the seed.
- A migration-sensitive behavior → `migrations.test.ts` plus the drift check.
