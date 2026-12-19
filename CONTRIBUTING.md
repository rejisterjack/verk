# Contributing to Verk

Verk is a single Next.js full-stack application (App Router + Prisma on Neon Postgres) with no Docker and no separate backend. This guide covers everything needed for a first pull request. The agent-facing companion — fragile invariants, dev-environment traps, and verification gates — is [AGENTS.md](AGENTS.md); read it before touching sync, board, or event-handler code.

## Setup

Requirements: Bun 1.4.5+ (the repo pins `packageManager`), Node 22+, and a Postgres with the `pg_trgm`, `pgcrypto`, and `vector` (pgvector) extensions.

```bash
cp .env.example .env    # Required: DATABASE_URL, DIRECT_URL, AUTH_SECRET, AUTH_URL
bun install
bun run db:migrate
bun run dev
```

Something off? `bun run doctor` checks the environment, the database, its migrations, the generated Prisma client, the dev server and the MCP endpoint, and says what to do about anything it finds. A local database makes everything faster: [docs/local-database.md](docs/local-database.md).

## Branching and commits

- `main` is production: Vercel builds and deploys only from it.
- `dev` is the integration branch. Open pull requests against `dev` (or `main` for docs-only or urgent fixes). CI runs on pushes to `main` and on PRs targeting `main` and `dev`.
- Commit messages follow the existing history: `feat(scope): …`, `fix(scope): …`, `test(scope): …`, `refactor(scope): …`, `docs: …`. The scope names the area (`mcp`, `app`, `scripts`, `offline`, …).

## Checks

```bash
bun run lint                                     # eslint .
bunx tsc --noEmit                                # typecheck
bun run test                                     # vitest run — the full unit suite
bunx vitest run tests/unit/<file>.test.ts        # one file, while iterating
bun run test:e2e                                 # Playwright (needs a migrated database; it registers its own account)
bun run db:drift                                 # migrations must reproduce schema.prisma (CI runs this too)
```

Before declaring any source change done, run the gate from [AGENTS.md](AGENTS.md): `bunx tsc --noEmit && bunx eslint <changed files> && bunx vitest run`. For UI or accessibility changes, also live-verify in a browser (computed styles, plus a Lighthouse snapshot when the change touches a11y-relevant surfaces). How the suites fit together: [docs/testing.md](docs/testing.md).

## Pull requests

Keep PRs focused on one change. The PR template carries the checklist; in short:

- Gates pass (lint, typecheck, unit tests; e2e when UI or flows changed)
- A migration, if any, follows [docs/migrations.md](docs/migrations.md) — additive only, and the generated SQL is read before committing
- Behavior changes are covered by tests next to the code they change
- Documentation is updated where the change is visible (next section)

## Documentation policy — keep the docs true

Docs drift is treated like a bug. When a change touches any of the rows below, update the matching docs in the same PR:

| Change | Update |
| --- | --- |
| An MCP tool added, removed, or renamed | the README MCP inventory, `.agents/skills/verk/references/mcp-operations.md`, and `tests/unit/mcp-tools.test.ts` |
| How an MCP host or another OAuth client connects, signs in, refreshes or revokes | [docs/mcp.md](docs/mcp.md), the README MCP section, the in-app docs page and `/llms.txt` |
| An environment variable added | `.env.example` (with a comment) and the README env table |
| A database migration | the rules in [docs/migrations.md](docs/migrations.md); backfills get their own restart-safe migration |
| A REST route added or changed | `lib/openapi` (the public OpenAPI document served at `/api/openapi`) |
| A user-visible feature | the README features list and the relevant page under `docs/` |
| Anything release-worthy | [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]` |

## Scope

Keep PRs focused on the core product: issues, cycles, teams/RBAC, board/list, MCP, the knowledge/phases/agent surfaces, and the Vercel+Neon deploy story. Avoid adding Docker, Redis, native app shells, a payment system, or unrelated product surface area. Architecture decisions and their reasons are recorded under `docs/decisions/`.

## UI conventions

- The whole UI is [HeroUI v3](https://heroui.com) — no raw HTML buttons, selects, checkboxes or textareas. Use `Button`, `SelectField` (`components/ui/select-field`), `Checkbox`, `Input`/`TextField`.
- Server Components (pages with server actions) must import HeroUI form controls from `components/ui/form-controls` (a `"use client"` re-export) — importing `@heroui/react` directly in a server file breaks the production build.
- Colors, radius, and elevation follow the **VERK DESIGN SYSTEM** header at the top of `styles/globals.css` — semantic utilities only, never hex or Tailwind palette classes. Palette changes must keep WCAG AA contrast in both themes.
- Forms use the shared patterns: `components/ui/action-form.tsx` with `lib/form-result.ts` / `lib/form-failure.ts` for success and failure states.

## Reporting security issues

Do not open a public issue for a security problem — see [SECURITY.md](SECURITY.md).

