# ADR 0014 — Container packaging is optional and lives beside the Vercel deploy

- **Status**: accepted for the old application — amended by [0016](0016-the-database-is-never-seeded.md) as to seeding; superseded by [0028](0028-rust-desktop-rewrite.md) as to packaging
- **Date**: 2026-12

## Context

ADR 0001 chose Vercel + Neon so that nobody has to operate anything, and the
product still ships that way. But "no Docker" was never a property of the code:
Verk is one Next.js server against Postgres with three extensions, and some
people want to run it on their own machine or VM without an account on two
platforms. One detail stood in the way — `lib/prisma-adapter.ts` spoke TCP only
to `localhost`, so a Postgres on a container network (or any other host) got
the Neon driver and could not connect.

## Decision

The Vercel + Neon deploy stays the install story, unchanged. Beside it the
repository ships an **optional** container stack:

- [`docker/Dockerfile`](../../docker/Dockerfile) builds two images from the
  commands CI runs (`bun install --frozen-lockfile`,
  `next build --webpack`, `prisma migrate deploy`) — there is no second build
  path:
  - **`runtime`** is Next.js's standalone output — `server.js` plus only what
    the server traces — with the static assets and the service worker, as an
    unprivileged user. `VERK_OUTPUT=standalone` turns the output on for that
    build alone ([`next.config.mjs`](../../next.config.mjs)); builds without
    the flag are unchanged.
  - **`tools`** is a production-only install with the sources, for what the
    server does not carry: the Prisma CLI, the seed, the doctor, the
    collaboration server.
- [`compose.yaml`](../../compose.yaml) adds Postgres with pgvector, RustFS
  object storage (ADR 0015), a one-shot **`init`** that migrates, seeds an
  empty database and creates the bucket, and a cron sidecar
  ([`docker/cron-runner.mjs`](../../docker/cron-runner.mjs)) with the schedules
  [deployment.md](../deployment.md) already describes. `/api/cron/demo-reset`
  is deliberately not scheduled.
- [`docker/init.mjs`](../../docker/init.mjs) seeds the demo **only on an empty
  database** — the seed resets the demo team — and `app` starts only after
  `init` succeeded.
- `usesDirectPostgres` means what the ship report always said it should: the
  Neon driver for `neon.tech` hosts, the `pg` adapter for every other Postgres
  ([`tests/unit/prisma-adapter.test.ts`](../../tests/unit/prisma-adapter.test.ts)).

The guide is [docs/docker.md](../docker.md).

## Consequences

- Nothing changes for the Vercel deploy or the one-click promise. "No Docker"
  in the README keeps meaning *you do not need Docker*.
- Any reachable Postgres now works — a compose network, a VM, a managed
  database — not only `localhost`.
- The serving image is about a fifth of a full checkout and holds no package
  manager, CLI or source; the large, slow-to-build parts live in `tools`,
  which runs for seconds per start.
- ADR 0001's "no Dockerfile" is amended in this one respect; its reasoning —
  every moving part works against a five-minute install — is why the packaging
  stays optional and nothing in the product depends on it.
- Realtime collaboration stays a separate, optional process (ADR 0006): a
  Compose profile, off by default.