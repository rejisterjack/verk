# Performance

How Verk stays fast, and how to prove it.

## The gate

`bun run perf:gate` measures hot endpoints against a running server and fails
when any p95 crosses its threshold:

| Input | Default | Meaning |
| --- | --- | --- |
| `PERF_BASE_URL` | `http://localhost:23817` | the server under test |
| `PERF_TEAM_ID`, `PERF_API_KEY` | required | a team and a key (MEMBER or above) |
| `PERF_SAMPLES` | 50 | requests per case (minimum 10) |
| `PERF_CONCURRENCY` | 5 | parallel requests |
| `PERF_P95_MS` | 750 | the failing threshold, in ms |
| `PERF_WORKSPACE_ID`, `PERF_PAGE_ID`, `PERF_PHASE_ID` | optional | unlock the knowledge and phase cases |
| `PERF_SERVICE_ACCOUNT_TOKEN` | optional | for service-account-authenticated cases |

Cases: the issue list (`?take=100`), team search, and analytics — and, when
the optional ids are set, knowledge page read, knowledge search, and phase
detail (target < 500 ms each) plus context generation (target < 2 s; that
route is throttled 10/min per caller, so the gate samples it lightly). A
context pack over budget fails with `CONTEXT_BUDGET_EXCEEDED` rather than
being trimmed — budget pressure is a correctness feature, not a slowdown.

`scripts/knowledge-load.mts` is the concurrent-load rehearsal for the knowledge
surfaces, run with a real browser session.

## What keeps the hot paths fast

- **Composite indexes on the issue queries** — `teamId + status`,
  `teamId + assigneeId + status`, `teamId + projectId + status`,
  `teamId + order`, `teamId + updatedAt`, `teamId + cycleId` — so boards,
  lists, and cycle queries never seq-scan.
- **Search**: the permission ACL is applied in SQL *before* ranking; word
  search pages key on `(score, id)`; lexical `pg_trgm` covers queries when no
  embeddings are configured.
- **Cursor pagination everywhere** (`nextCursor`), never offset paging.
- **Serverless hygiene**: the Prisma client is a lazy singleton behind a Proxy
  so builds without a database still succeed (`lib/db.ts`); the SSE stream
  closes cleanly after 4 minutes instead of being cut mid-request.
- **Known slow spot, accepted**: the first load after Neon free-tier idle
  (compute cold start) — documented in the README caveats, not a regression.

## When you change a hot path

Run the gate before and after; if a case sits within 20% of its threshold, say
so in the PR. A new endpoint family that reads on every keystroke or every
board load belongs in `scripts/performance-gate.mts`.
