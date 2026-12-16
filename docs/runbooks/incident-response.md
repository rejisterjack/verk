# Runbook: incident response

A triage path for a production Verk deployment. Data-loss scenarios start with
[backup-restore.md](backup-restore.md) instead.

## First five minutes

1. **Blast radius**: one user, one team, everyone? Check `GET /api/health` —
   it separates "app up, database down" (503) from a hard failure.
2. **Look at the recent change**: a deploy (`main` ref), an env change, a
   feature flag, or a migration. Additive migrations cannot break the running
   app, but a failed migration step blocks the deploy — the *previous*
   deployment keeps serving in that case.
3. **Gather evidence**: the `x-request-id` from a failing request, the JSON
   log lines carrying it, Sentry issues, and the admin diagnostics page
   (`/t/{team}/settings/system` or `GET /api/teams/{id}/diagnostics`).

## Symptom → likely cause → action

| Symptom | Likely cause | Action |
| --- | --- | --- |
| First load after idle is slow | Neon free tier computes asleep | Expected; not an incident. See README caveats. |
| Writes fail with 409/412 storms | two clients racing (or an offline outbox replaying old ops) | Expected conflict behavior; check one issue's activity to confirm both writers. |
| 429s across many routes | rate limiter buckets exhausted or a hot client | Identify the key/IP from logs; MCP budgets are per key (240/min) and per IP (600/min); rotate the offending key if leaked. |
| Jobs/webhook retries not running | `/api/cron/jobs` unscheduled (Hobby) or `CRON_SECRET` wrong (routes 404) | Check `vercel.json` + env; schedule the route or fix the bearer. |
| MCP refusing all calls | invalid/expired key, demoted creator, disabled SCIM user, or feature flag off | Check key role and creator role; `429` vs `401` distinguishes budget from auth. |
| Sign-in broken for everyone | `AUTH_SECRET` changed (sessions invalid) or provider outage | If `AUTH_SECRET` was rotated, that is the cause — see the rotation runbook; otherwise check the provider. |
| 2FA users locked out | `AUTH_SECRET` rotated without re-enrolling TOTP | Recovery codes still work; have users sign in with one and re-enroll. |
| Search returns nothing / stale | search index lagging or embeddings off | Lexical fallback should still return; check `search.reindex_team` jobs in diagnostics; run a reindex. |
| Attachments fail | no object storage configured, or it is unreachable: `BLOB_READ_WRITE_TOKEN` missing/expired, or `S3_*` wrong or the store is down | Fix the token, or the S3 settings / the store; uploads refuse cleanly without storage. |
| A deploy is stuck/failing in migrations | a bad migration (build stops before go-live) | Fix forward with a new migration; never edit an applied one. Previous deployment keeps serving. |
| Demo host acting strangely | expected — it resets daily | Not an incident; do not put real data there. |

## Escalation paths

- **Suspected data leak**: rotate affected secrets per
  [secret-rotation.md](secret-rotation.md), audit the audit log
  (`GET /api/teams/{id}/audit`), and report per [SECURITY.md](../../SECURITY.md)
  if it is a product vulnerability.
- **Suspected corruption**: stop writes if feasible, take a logical backup
  (`bun run db:backup`), then Neon point-in-time restore — see
  [backup-restore.md](backup-restore.md).
- **Feature-surface incident** (knowledge, phases, agent context, sharing):
  set the surface's `VERK_<FLAG>` off in production. Flags are read at request
  time — no rollback or migration needed.

## Communication

- Quote the `x-request-id` of the failing request in any bug report or GitHub
  issue — it matches server logs and Sentry events.
- For the shared demo host, state that data resets daily before debugging
  "missing" data.

## Post-incident

Record: symptom, start/end (UTC), affected surface, root cause, the fix, and
one follow-up that would have caught it earlier (a test, an alert, a docs
note). If the fix changed behavior, add the entry to `CHANGELOG.md`.
