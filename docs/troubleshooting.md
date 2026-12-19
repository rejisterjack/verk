# Troubleshooting

Answers to the questions that reach support most often. For production
failures, start with the
[incident-response runbook](runbooks/incident-response.md).

## A change I made is not showing up in the browser

Two well-known dev traps, in order of likelihood:

1. **Zombie service worker.** In dev, check `navigator.serviceWorker.controller`
   in the console — if a service worker controls the page, it is serving
   precached chunks. `PwaProvider` self-heals this on mount (unregister +
   clear caches); a hard reload (⌘⇧R) also clears it.
2. **Stale Turbopack chunks.** Verify with a cache-disabled reload (DevTools
   "Disable cache" or an ignore-cache reload) before concluding the code is
   broken.
3. When verifying CSS, measure `getComputedStyle` — never trust "it looks
   right" across reloads.

## The first load after a while is slow

Neon's free tier sleeps after inactivity; the first request pays the compute
wake-up. Expected, documented, not an incident.

## I am being rate-limited (429)

Check which budget: MCP is 240/min per key and 600/min per IP; sign-in routes
30/min per IP; most other surfaces 20/min per IP; knowledge page saves 60/min
per user. The counters live in Postgres and are shared by every serverless
instance. If a key is making noise you did not start, revoke it (Settings →
API keys). Full table: [reference/rate-limits.md](reference/rate-limits.md).

## A passkey stopped working

Passkeys are bound to the site they were made for — the relying-party id is the
host of `AUTH_URL`. A passkey created on one host never works on another;
register a new one on the current host. Up to 10 per person.

## Two-factor: locked out or new phone

Recovery codes were shown once at enrollment and keep working regardless of
server secret rotation. Sign in with one, then re-enroll the authenticator.
Turning 2FA off requires your password, and enrollment requires a confirming
code — there is deliberately no admin backdoor.

## Nothing is syncing offline

The outbox flushes only while online and signed in; open the board online once
after reconnecting. `NEXT_PUBLIC_PWA_OFFLINE=false` disables the outbox
entirely. A parked conflict needs a human decision — look for the
keep-mine/keep-server dialog. If a stale cached row 404s on hydrate, that is the
self-heal working, not a bug.

## MCP refuses my calls

`401` — missing or invalid key or OAuth token (expired, revoked, or the person
behind it left the team), or the key's creator was demoted or removed (a key
can never out-rank its creator). `403` — the key's role, or the service
account's scopes, are not enough. `429` — a budget (see above). `404` on a
known issue — list again; ids may have changed. Codes and remedies:
[reference/error-codes.md](reference/error-codes.md).

## An MCP host asks me to sign in again

A connection's access token lasts a week and its refresh credential thirty
days, restarted each time the host refreshes. A host that has been idle for a
month, was revoked (Account → Connected apps), or lost its stored credentials
asks again: that is the sign-in doing its job. If it asks every time, check
that the URL you gave it matches `AUTH_URL` exactly — another host or scheme is
another deployment to the client — and that `GET
/.well-known/oauth-authorization-server` answers on that URL. Setup per host:
[mcp.md](mcp.md).

## Import from Linear stopped

The API import pages results and stops at **2,000 issues** by design. The CSV
import has no such cap but maps only the columns you select.


## Still stuck

`bun run doctor` checks the environment, the database, migrations, the
generated client, the dev server and the MCP endpoint, and says what to do.
For bug reports, quote the `x-request-id` response header — it matches the
server logs.
