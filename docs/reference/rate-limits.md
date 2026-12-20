# Rate limits

Every limiter is Postgres-backed (`RateLimitBucket`), so the counter is shared
by all serverless instances; when the database is briefly unreachable the
limiter fails open to a per-instance counter instead of refusing traffic. A
budget overrun answers `429` (MCP adds a `Retry-After` header).

## Budgets

| Surface | Budget | Keyed by |
| --- | --- | --- |
| MCP | 240/min per key · 600/min per IP — defaults, tunable with `MCP_RATE_LIMIT_PER_KEY` / `MCP_RATE_LIMIT_PER_IP` | key id / IP |
| Linear-shaped GraphQL (`POST /api/graphql`, `vwk_` / `vksa_` / `verk_` credentials and sessions) | 600/min per credential · 1200/min per IP — defaults, tunable with `LINEAR_RATE_LIMIT_PER_CREDENTIAL` / `LINEAR_RATE_LIMIT_PER_IP`; answers 429 with `Retry-After` and a typed `RATE_LIMITED` error | credential id / IP |
| Sign-in routes | 30/min | IP |
| OAuth client registration | 20/min | IP |
| OAuth token, refresh and revocation | 30/min | IP |
| Shared surface (SCIM, SAML, Linear import, GitHub webhook, Slack, the issue agent, passkey sign-in) | 20/min | IP |
| Inbound email intake | 60/min | IP |
| Account data export | 5/hour | user |
| Knowledge page saves | 60/min | user |
| Knowledge comments | 20/min | user |
| Share-link page views | 30/min | IP + token |
| Knowledge exports/imports | 10/hour | workspace/user |
| Agent context generation | 10/min | caller |
| Collaboration tokens | 30/min | user |

The complete, current list is the set of `rateLimitShared(...)` /
`rateLimit(...)` call sites — `grep -rn "rateLimit" app lib` shows every budget
next to the route that enforces it.

## Behavior

- The request that crosses a budget answers 429; the window is fixed.
- Buckets are keyed so one noisy client never blocks another.
- Knowledge surfaces throttle independently of the shared surface.
- A disabled or unreachable database never turns the limiter into an outage
  (fail-open), at the cost of per-instance counting during that window.

## Changing a budget

MCP budgets are env-tunable. Everything else is a code constant next to its
call site — change it there, with the test that pins it if one exists
(`tests/unit/rate-limit.test.ts`, `rate-limit-shared.test.ts`), and update this
table in the same PR.
