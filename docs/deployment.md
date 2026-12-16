# Deployment and operations

Running a private Verk: first deploy, upgrades, rollback, cron topology, and
what to watch. Recovery from data loss is covered by the
[backup and restore runbook](runbooks/backup-restore.md). To run the same
application as a container instead — a laptop or a single VM — see
[docker.md](docker.md); the notes below apply there too, with the cron sidecar
in place of Vercel Cron.

## First deploy

1. Create a Neon project; copy the pooled connection as `DATABASE_URL` and the
   direct connection as `DIRECT_URL`.
2. Deploy to Vercel (the README's Deploy button asks for the four required
   variables). `vercel-build` runs `prisma migrate deploy` and then
   `next build --webpack`; a failing migration stops the deploy before it
   reaches the running app.
3. Sign in or seed, confirm issues/board on your domain.
4. `GET /api/health` answers 200 once the app and database are up.
5. Add optional integrations from [`.env.example`](../.env.example) only for the
   features you want; each stays off until its variables are set. The full
   variable reference is the README env table.

`DEMO_MODE=true` is for the public demo only — it resets on the demo cron and
must not be set on a private host. There are no preview deployments; `main` is
the only build ref.

## Cron topology

Cron routes answer 404 unless sent `Authorization: Bearer $CRON_SECRET`.

| Route | Default schedule | Drains |
| --- | --- | --- |
| `/api/cron/cycles` | daily 06:00 (`vercel.json`) | cycle rollover, daily snapshots, due background jobs |
| `/api/cron/demo-reset` | daily 12:00 (`vercel.json`, demo host only) | demo data reset |
| `/api/cron/jobs` | **unscheduled by default** | due background jobs and webhook retries |

`vercel.json` deliberately schedules only two routes — the Vercel Hobby plan's
entire cron budget. Background jobs and webhook retries therefore have two
drains. The fast one is **right after a write**: the proxy runs the queue for a
few seconds after any request under `/api/teams`, `/api/workspaces` or
`/api/mcp` that may have queued work, and a team's webhook retries also run when
it fires another event. The daily cron (inside the cycles route) is the backstop
for whatever nothing triggers — maintenance, snapshots, retries whose write
happened while the queue was busy. To run the queue on a schedule as well:

- on Vercel Pro, add a schedule for `/api/cron/jobs` (for example every 5
  minutes), or
- call it from any external scheduler with the same bearer header.

## Upgrading

A self-hosted upgrade is a redeploy of `main`:

1. Push or merge; Vercel builds `main`.
2. `prisma migrate deploy` applies new migrations during the build. Migrations
   are additive-only ([migrations.md](migrations.md)), so the running app keeps
   working against the new schema while the deploy completes.
3. After the deploy: check `GET /api/health`, then
   `/t/{team}/settings/system` (or `GET /api/teams/{id}/diagnostics`): queue,
   handler, webhook, database latency and the last applied migration.
4. Optional sanity: `bunx prisma migrate status` against `DIRECT_URL`.

If the build's migration step fails, the deploy stops **before** the new app
goes live — the previous deployment keeps serving. Fix forward with a new
migration; never edit a migration that has been applied anywhere.

## Rolling back

- **Application**: roll back to the previous deployment in Vercel. Because
  migrations are additive, the previous app version keeps working against the
  newer schema (it ignores the added columns/tables).
- **Data**: Neon point-in-time restore is the primary mechanism; the logical
  archive from `bun run db:backup` is the portable fallback when the project
  itself is unavailable. Procedure and the quarterly drill:
  [runbooks/backup-restore.md](runbooks/backup-restore.md).
- **A staged surface** (knowledge, phases, agent context, public sharing) can
  be turned off without a rollback: its `VERK_<FLAG>` is read at request time —
  set it to `0` and the surface disappears whole (pages, REST routes, MCP tools,
  GraphQL fields) on the next request. No migration is ever required to back
  out.

## Observability

- `GET /api/health` — liveness plus a database round trip; echoes a
  well-formed `x-request-id`.
- `/t/{team}/settings/system` — admin diagnostics: job queue, recent domain
  events with per-handler outcomes, webhook deliveries waiting or failed,
  database latency, last applied migration, integration configuration (names
  and counts only — never a credential value).
- Structured JSON logs (`lib/logger.ts`); every line carries the `requestId`
  (or `workerId`/`jobId`/`eventId`) from `x-request-id`. `LOG_LEVEL=debug`
  traces every event handler.
- Sentry (`SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`) for server and browser
  errors; `NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE` is fixed at build time.

## Rotating secrets and incident response

[runbooks/secret-rotation.md](runbooks/secret-rotation.md) covers `AUTH_SECRET`,
the credential-vault key, and integration tokens.
[runbooks/incident-response.md](runbooks/incident-response.md) is the triage
path when something is wrong in production.
