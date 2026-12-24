# Deployment and operations

Running a private Verk: first deploy, upgrades, rollback, cron topology, and
what to watch. Recovery from data loss is covered by the
[backup and restore runbook](runbooks/backup-restore.md). To run the same
application locally in containers instead, see [docker.md](docker.md). The stock
Compose configuration is not a public-VM deployment: do not expose its example
credentials or backing services. A public deployment needs an HTTPS origin,
restricted network access, rotated secrets, and a tested recovery procedure.

## First deploy

1. Create a Neon project; copy the pooled connection as `DATABASE_URL` and the
   direct connection as `DIRECT_URL`.
2. Deploy to Vercel (the README's Deploy button asks for the four required
   variables). `vercel-build` runs `prisma migrate deploy` and then
   `next build --webpack`; a failing migration stops the deploy before it
   reaches the running app.
3. Register your account, create a team, confirm issues/board on your domain.
4. `GET /api/health` answers 200 once the app and database are up.
5. Add optional integrations from [`.env.example`](../.env.example) only for the
   features you want; each stays off until its variables are set. The full
   variable reference is the README env table.

The database is never seeded and there is no demo login. The four variables above
cover a baseline install. Resend enables outbound mail; without it, register
without provider verification and share copyable invite links manually. Configure
storage separately for file features, and `CRON_SECRET` for scheduled maintenance.

The checked-in Git policy builds `main` only (it also permits builds with no Git
ref). Rehearse a release in a separate Vercel project and isolated Neon database;
do not change the production project's branch policy just to test a candidate.

## Cron topology

Cron routes answer 404 unless sent `Authorization: Bearer $CRON_SECRET`.

| Route | Default schedule | Drains |
| --- | --- | --- |
| `/api/cron/cycles` | daily 06:00 (`vercel.json`) | cycle rollover, daily snapshots, due background jobs |
| `/api/cron/jobs` | **unscheduled by default** | due background jobs, webhook retries, inbox wake-ups, triage wake-ups and SLA escalations |

Personal reminders and recurring issue creation use the durable job queue. Run `/api/cron/jobs` with the cron bearer credential every minute for minute-level delivery. The local Docker scheduler checks every five minutes. When processing resumes after downtime, a repeating series creates one overdue issue and schedules the next future date in its original time zone. Restored series stay paused until the owner or an admin resumes them.

`vercel.json` schedules only `/api/cron/cycles`, daily at 06:00 UTC. Set
`CRON_SECRET` on the deployment for Vercel to authenticate this schedule. An
unscheduled or unauthenticated deployment does not have a timed backstop. A
separate fast drain runs **right after supported writes**: the proxy runs the queue for a
few seconds after any request under `/api/teams`, `/api/workspaces` or
`/api/mcp` that may have queued work, and a team's webhook retries also run when
it fires another event. The daily cron (inside the cycles route) is the backstop
for whatever nothing triggers — maintenance, snapshots, retries whose write
happened while the queue was busy. To run the queue on a schedule as well:

- add a schedule for `/api/cron/jobs` if your Vercel plan permits the chosen
  frequency, or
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

- **Application**: roll back to the known-good deployment in Vercel after proving
  that exact version still works against the migrated schema. App rollback does
  not restore database or object-storage contents.
- **Data**: Neon point-in-time restore is the primary mechanism; the logical
  archive from `bun run db:backup` is the portable fallback when the project
  itself is unavailable. Procedure and the quarterly drill:
  [runbooks/backup-restore.md](runbooks/backup-restore.md).
- **Feature containment**: set the applicable `VERK_<FLAG>` to `0` and verify the
  resulting deployment. Check UI, direct REST, MCP, GraphQL and generic proposal
  paths before relying on a flag to contain an incident.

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
