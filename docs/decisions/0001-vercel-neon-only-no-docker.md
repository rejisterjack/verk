# ADR 0001 — Vercel + Neon only, no Docker

- **Status**: accepted for the old application — amended by [0014](0014-optional-container-packaging.md) as to container packaging; superseded by [0028](0028-rust-desktop-rewrite.md) as to where the server runs and what it is built with
- **Date**: 2026-10 (founding decision; recorded 2026-12)

## Context

The product promise is a working private tracker in under five minutes, for
free. Linear costs money; Plane is open source but self-hosting it means Docker,
a server, and ongoing maintenance. Every moving part added to the deploy story
works against that promise.

## Decision

Verk is one Next.js App Router application deployed on Vercel with Postgres on
Neon. There is no Dockerfile, no Redis, no separate backend, and no queue
service:

- `DATABASE_URL` (pooled) serves the app runtime; `DIRECT_URL` serves
  migrations (`lib/prisma-adapter.ts` picks the adapter).
- `scripts/vercel-build.mjs` runs `prisma migrate deploy` before
  `next build --webpack`, so the deploy button is the whole install story.
- Cross-instance state lives in Postgres, not in memory or a cache service:
  rate-limit buckets (`lib/rate-limit.ts`), the job queue
  (`lib/services/jobs.ts`), domain events, and the search index.

## Consequences

- The one-click deploy is real, and there is nothing to operate besides the two
  platforms.
- Serverless realities shape the design: request ids for tracing, a
  four-minute SSE lifetime, Postgres-backed counters, leases on jobs.
- The Neon free tier sleeps after idle — documented, accepted.
- Running Verk elsewhere (a VM, another host) is technically possible — it is a
  plain Next.js app against Postgres with `pg_trgm`, `pgcrypto`, and
  `pgvector` — but unsupported and untested.