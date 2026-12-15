# Live QA log — production-readiness pass (15 December 2026)

What the final-phase pass changed and how each result was verified. Every "verified"
line below was exercised live: in Chrome through the DevTools MCP against a Dockerized
Postgres (`pgvector/pgvector:pg18`, container `verk-pg`), or over real HTTP against the
running server. No test suite was executed, by instruction; the unit tests named here
were written beside their fix and type-checked, not run.

Build on entry: `a13404d` (`dev`). Typecheck passed on the fresh clone only after
`bun install --frozen-lockfile` regenerated the stale Prisma client (95 type errors and
a crashing seed before).

## Findings and fixes

| ID | Severity | Area | What was wrong | Fix | Verified by |
| --- | --- | --- | --- | --- | --- |
| ENV-1 | high | repo | A Windows checkout wrote CRLF and prettier reported 106,346 warnings, hiding the two real ones | `.gitattributes` pins LF; the two real warnings fixed; generated `next-env.d.ts` ignored; `turbopack.root` pinned | `bun run lint` → 0 problems |
| F-1 | high | auth | A fresh deploy without a mail provider locked every self-registered account out for 24 hours; the resend action was unreachable | No token without a provider; reachable, non-enumerating *Resend confirmation email* | Registered `qa-verk-2026@example.com` on a provider-less host, signed in at once, completed onboarding |
| F-7 | low | auth | Registration revealed whether an email was registered | Same message either way; the owner of an existing address is mailed a notice where mail is configured | A duplicate submission showed the identical message |
| F-4 | medium | flags | Four staged surfaces were opt-in in production | Flags are opt-out kill switches (ADR 0011); pages, REST, MCP and GraphQL switch off whole | With three flags off: the knowledge page shows the 404 screen, `…/knowledge/spaces` → 404, MCP offers 63 tools, GraphQL `knowledgeSpaces` → `NOT_FOUND` |
| F-5 | medium | jobs | Jobs and webhook retries waited for the daily cron | The proxy drains the queue for a few seconds after any write that may have queued work | A queued job completed 2 s after a write (no cron ran); log line `jobs.run claimed 1` |
| F-6 | high | security | The CSP allowed `'unsafe-inline'` scripts and had no `frame-src` (knowledge embeds were blocked) | Per-request nonce with `'strict-dynamic'`; `frame-src` for the four embed hosts; `worker-src`, `object-src 'none'` | Production: 39/39 scripts carry the page nonce, fresh per request, zero CSP violations; DevTools `eval` is refused by the page |
| F-8 | low | deps | `next-auth` v5 is still a beta | No change: `5.0.0-beta.32` is the newest published v5 | `npm view next-auth dist-tags` |
| F-9 | low | migrations | Four pairs of migration folders share a timestamp | New migrations must have their own timestamp | `tests/unit/migrations.test.ts` |
| F-10 | low | docs | Counts and gap statuses lagged the code | 98 models, 122 unit files, the full GraphQL surface, both cron drains, GAP-01…03 closed | The docs pass in this change |
| QA-2 | low | issues | Issue keys read `QA--1` for a team whose slug starts with a short word | `teamKeyPrefix` derives the prefix once, used in 16 places | The issue page shows `QAT-1` |
| QA-3 | low | routing | `/t/{team}` was a 404 | Lands on the team's issue list | The browser lands on `/issues` |
| QA-4 | low | agent | The Agent brief heading showed a raw id | Shows the pack heading | `Issue #1: Set up Neon database` |

| QA-7 | low | routing | A streamed not-found (unknown issue, knowledge space, workspace) answers HTTP 200 with the correct 404 screen | Left as is: the lookup sits under a `loading.tsx` boundary, so the status is already sent | The user sees the 404 screen; no console errors |
| QA-9 | medium | issues | The list tracked keyboard focus by row position and every edit or live update reset it and cleared the selection | Focus is tracked by issue id; a refresh keeps the selected rows still on screen | Two keyboard status changes in a row hit the same issue (`ACM-2`); neighbours untouched |
| QA-10 | high | search | A partly built index went blind: a seeded team, or one whose first edited issue got indexed, missed everything else | The index is trusted only when it covers every live issue; the seed builds it; the daily sweep heals lagging teams | `vercel`, `launch`, `deploy`, `dark mode`, `ACM-20` all return hits; the palette lists `ACM-20 · Vercel migrate on deploy` |
| QA-11 | low | keyboard | A fast `G then S` roll was dropped | Chord state is read from the synchronous shared flag | A zero-delay `G then B` → Board |
| QA-12 | high | board | `M`, arrows, Enter never crossed a column (a 4 px nudge; the drop resolved off-board) | A board-specific getter (adjacent column, row above/below); collision detection measures the dragged card for keyboard drags | `M`, →, Enter moved `ACM-18` Todo → In Progress; Escape cancelled; the pointer drag still works |
| QA-13 | low | a11y | Screen-reader instructions said "press the space bar", which peeks on this board | The instructions name `M`, arrows, Enter/Space and Escape | The card's description text |
| QA-14 | low | mobile | The Group and Sort select values were clipped at 360 px | The selects size to their content within a range | No clipped text without a title at 360 px; values fully visible |
| QA-15 | low | a11y | Landing: one contrast failure (80 %-opacity muted text, a 10 px muted stamp, an `opacity-75` done card) | Full-strength ink; the stamp is `text-success` at 11 px; the opacity is gone | Lighthouse on the landing page (below) |
| ENV-2 | dev | dev | A burst of `proxy.ts` edits left Turbopack reloading every page every second | Not code: stop the server, delete `.next`, restart | Recorded in AGENTS.md |

## What was verified working (no change needed)

- **Routing**: 76 pages crawled with the real session — every team page, all 20 settings
  pages, workspace, knowledge, account, marketing, legal, error and offline pages render
  (200 and the expected heading); an unknown team, workspace or issue lands on the 404 screen.
- **Auth**: demo sign-in and sign-out; route guards (an unknown team and another user's team → 404).
- **Keyboard**: `J/K/X/S` on the list (a status change persisted with its workflow status),
  `?` help (47 key caps), the ⌘K palette, `G` chords.
- **Machine surfaces** (HTTP): REST with a key (200), without (401), wrong key (401);
  a stale `If-Match` → 409 `CONFLICT` carrying the current row; GraphQL (200 / 401);
  MCP: 73 tools, `initialize`, `list_issues`, `summarize_issue` (keyword extract),
  an unknown tool → error, no key → 401; OpenAPI 112 paths; health; the agent manifest.
- **Integrations** with locally generated secrets: GitHub webhook (valid → 200, bad → 401),
  GitLab (200 / 401), Sentry (SHA-256 → 200; SHA-1 → 401, as it should), email intake
  (201 / 401), the intake token (201), SCIM users and groups (200 / 401), the Slack command
  (200 / 401), cron routes (404 without a secret configured, 401 wrong, 200 right).
- **`bun run mcp:acceptance`**: 23/23 checks against the production server (idempotent
  replay, dry-run tokens, stale-revision refusal, runs with undo, full cleanup).
- **`bun run perf:gate`**: passed (analytics p95 39.6 ms of 750 ms).
- **`bun run doctor`**: 9 checks passed, 0 failed.
- **Backup/restore drill**: a 309 KB custom dump (SHA-256 `18a384e8…`) restored into an
  empty database (exit 0); row counts identical on both sides.
- **Production mode**: `next build --webpack` clean; the server was ready in 167 ms; the
  service worker is active and served the app with the network cut; every document carries
  the nonce CSP, HSTS, `X-Frame-Options: DENY`, `nosniff` and `x-request-id`.
- **Lighthouse** (production, desktop): the issues list scores Accessibility 100, Best
  Practices 100, SEO 100 (33 passed, 0 failed); the landing page — see QA-15. The landing
  performance trace: LCP 462 ms, CLS 0.00 (local, unthrottled).
- **UI audit** (`scripts/ui-audit.js`, production): the issues list, an issue detail and
  the workflow settings — zero overflow, unnamed controls, contrast failures, truncation
  or focus-ring issues; at 360 px — no horizontal overflow, the sidebar is a drawer and the
  mobile top bar is present.

## MCP coverage, precisely

- **73 tools** are offered over the stateless HTTP endpoint with an API key; the
  acceptance run (`bun run mcp:acceptance`) passes 23/23 against the production build.
- **A separate pass invoked every tool once.** All 23 id-free read tools answered with
  data (lists, search, triage suggestions, similar issues, diagnostics, jobs, audit log,
  webhook deliveries, phases, knowledge search); the other read tools need a fixture
  the demo lacks (knowledge page, phase, snapshot, proposal) and answered a clean
  `NOT_FOUND`; the issue-based reads (`list_sub_issues`, `list_comments`) and the
  dry-run writes (`bulk_update_issues` → preview token) were confirmed with correct
  arguments, and the dry runs left the issue untouched.
- **Write tools other than those in the acceptance run were verified for wiring and
  their error contract** (validation, `NOT_FOUND`, "a project cannot depend on itself",
  "pass customerId or customerName"), not for a successful end-to-end effect through
  MCP. They share the services behind the REST and UI paths.
- **QA-16 (open, low): `pin_context` creates a pending `context.pin` proposal for a page
  and document that do not exist.** Repro: `pin_context { pageId: <any id>, documentId:
  <any id>, canonicalPin: true }` → `{ proposalId, status: PENDING }`. It should check
  that the page exists and the caller may pin it first. Found by this pass; the two
  proposals it created were removed.
- **QA-17 (open, low): argument names are inconsistent across tools** — `get_issue`,
  `list_sub_issues` and `update_issue` take `id`; `list_comments`, `summarize_issue`
  and `add_comment` take `issueId`. An agent that reads each schema copes; one that
  assumes a convention does not. Renaming is a breaking change for existing agents, so
  it is recorded rather than done.

## Not walked end to end

Triage, releases, insights, roadmap, project documents and nested replies were verified
to render (crawl) and their APIs to answer, but not clicked through as a user would
(create a release and move a stage, accept or snooze in triage, save an insight card,
reschedule on the roadmap, write a project document, reply three levels deep). The 13 Nov
plan keeps its manual-walk box open for these.

## Not verifiable on this machine

Real Resend delivery, Vercel Blob uploads, live GitHub/GitLab/Slack APIs, a SAML IdP,
an AI provider, Clarity, the Vercel cron scheduler and the Neon driver (a Docker
database uses the `pg` adapter). Their disabled paths and local signature checks are
covered above.

## Demo data

Everything the pass created through the UI or the API was removed afterwards and the
seed re-run: 20 issues, counter 20, one team, two users, no API keys, 20/20 issues indexed.
