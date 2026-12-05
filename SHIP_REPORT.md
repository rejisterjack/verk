# Verk — Ship Readiness Report

> Report-only pass, derived entirely from static code reading. Nothing was executed, tested, or changed. All items start as **NOT STARTED**; result fields are filled in later. This file replaces the Canvas (per instruction) — the Feature Table below is the single source of truth.

## Product Summary

Verk is a self-hostable, Linear-style issue tracker built on Next.js 16, HeroUI v3, Prisma 7 on Neon Postgres, and Auth.js v5, installable as a PWA with an offline outbox.
Its users are team owners, admins, members, and project-scoped guests, plus machine clients: API keys, MCP agents, GraphQL, SCIM, Slack, GitHub/GitLab, Sentry, inbound email, and coding agents.
The core journey: a person registers or SSOs in, creates or joins a team, then works issues on a keyboard-driven list or drag-and-drop board through workflow statuses, cycles, projects, and releases.
Around that core sit planning (roadmap, timeline, calendar, initiatives, dashboards, insights), a triage queue with rules and AI suggestions, an inbox, documents with version history, and customer demand tracking.
Integrations, the MCP/agent surface, and email/SAML/Slack features stay off until their environment variables are set; there is no billing system and no Docker target (Vercel + Neon only).

## Feature Table

Every feature, dependency-ordered. BUILD gaps (GAP-01, GAP-02) are included as rows per the report rules.

| ID | Feature | Priority | Status | Bugs Found | Bugs Fixed | UI Issues Fixed | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- |

| DATA-01 | Database schema and migrations | P0 | NOT STARTED |  |  |  | 43 migrations, 45+ models, prisma.config.ts |
| DATA-02 | Prisma + Neon runtime client | P0 | NOT STARTED |  |  |  | lib/db.ts, lib/prisma-adapter.ts, pooled/direct split |
| DATA-03 | Seed and demo dataset | P1 | NOT STARTED |  |  |  | prisma/seed.ts, demo@verk.dev / demo1234 |
| DEVOPS-01 | Environment configuration | P0 | NOT STARTED |  |  |  | .env.example, instrumentation.ts startup check |
| DEVOPS-02 | Production build and Vercel deploy | P0 | NOT STARTED |  |  |  | scripts/vercel-build.mjs, migrate then build --webpack |
| DEVOPS-03 | GitHub Actions CI | P1 | NOT STARTED |  |  |  | .github/workflows/ci.yml, main-only |
| DEVOPS-04 | Cron schedules | P1 | NOT STARTED |  |  |  | vercel.json: cycles 06:00, demo-reset 12:00 daily |
| SEC-01 | Security headers and CSP | P0 | NOT STARTED |  |  |  | lib/security-headers.mjs, applied to all routes |
| SEC-02 | Shared rate limiting | P0 | NOT STARTED |  |  |  | lib/rate-limit.ts, Postgres buckets, fail-open |
| AUTH-01 | Email and password registration | P0 | NOT STARTED |  |  |  | register page, bcrypt, demo/private-host lock |
| AUTH-02 | Password login and sessions | P0 | NOT STARTED |  |  |  | Auth.js JWT, login page, disabled-user block |
| AUTH-03 | Logout | P0 | NOT STARTED |  |  |  | sidebar + account sign-out to / |
| AUTH-04 | Route protection and membership gate | P0 | NOT STARTED |  |  |  | proxy.ts matcher, team layout 404 for non-members |
| AUTH-05 | GitHub OAuth | P1 | NOT STARTED |  |  |  | needs AUTH_GITHUB_ID/SECRET |
| AUTH-06 | Google OAuth | P1 | NOT STARTED |  |  |  | needs AUTH_GOOGLE_ID/SECRET |
| AUTH-07 | OIDC single sign-on | P2 | NOT STARTED |  |  |  | needs AUTH_OIDC_* vars |
| AUTH-08 | SAML single sign-on | P1 | NOT STARTED |  |  |  | 4 routes, node-saml, replay guard |
| AUTH-09 | Private host and GitHub allowlist | P1 | NOT STARTED |  |  |  | AUTH_ALLOWED_GITHUB closes password/SAML/OIDC |
| AUTH-10 | Two-factor authentication (TOTP) | P1 | NOT STARTED |  |  |  | RFC 6238, AES-GCM secret, recovery codes |
| AUTH-11 | Passkeys | P1 | NOT STARTED |  |  |  | WebAuthn via simplewebauthn, 10 max |
| AUTH-12 | Forgot and reset password | P0 | NOT STARTED |  |  |  | one-time token link, expiry, Resend optional |
| AUTH-13 | Change password | P1 | NOT STARTED |  |  |  | account page, current-password check |
| AUTH-14 | Email verification | P1 | NOT STARTED |  |  |  | blocks sign-in until confirmed |
| AUTH-15 | Demo mode lock and banner | P1 | NOT STARTED |  |  |  | DEMO_MODE locks register/delete/erase; banner |

| ACC-01 | Account page and profile edit | P1 | NOT STARTED |  |  |  | name/email edit, teams list |
| ACC-02 | Account data export | P1 | NOT STARTED |  |  |  | /api/account/export JSON download |
| ACC-03 | Account erasure | P1 | NOT STARTED |  |  |  | password-confirmed, anonymizes content |
| GAP-02 | Manage active sessions | P2 | SHIPPED (M2) |  |  |  | Tracked JWT sessions: device metadata, current-session marker, per-session revoke, "sign out everywhere"; legacy JWTs accepted until natural expiry |
| TEAM-01 | Onboarding and first team | P0 | NOT STARTED |  |  |  | /onboarding creates first team |
| TEAM-02 | Team list, switcher, and go-links | P0 | NOT STARTED |  |  |  | /t redirects, sidebar switcher, /t/go |
| TEAM-03 | Roles and membership gate | P0 | NOT STARTED |  |  |  | OWNER/ADMIN/MEMBER/GUEST everywhere |
| TEAM-04 | Team settings | P1 | NOT STARTED |  |  |  | name, slug, cycles, estimates, SLA, git, Slack |
| TEAM-05 | Delete team | P1 | NOT STARTED |  |  |  | owner-only, slug confirmation, demo lock |
| TEAM-06 | Team invites | P0 | NOT STARTED |  |  |  | email link or copyable link, revoke |
| TEAM-07 | Workspaces and workspace invites | P1 | NOT STARTED |  |  |  | /w/[slug], groups teams, own invites |
| TEAM-08 | Members management and guest scope | P0 | NOT STARTED |  |  |  | role change, remove, guest project limits |
| TEAM-09 | Leave team | P1 | NOT STARTED |  |  |  | member leaves; last owner cannot |
| API-01 | Health check | P0 | NOT STARTED |  |  |  | GET /api/health, 200/503 + latency |
| API-02 | API keys and key roles | P0 | NOT STARTED |  |  |  | verk_ keys, GUEST/MEMBER/ADMIN, capped |
| API-03 | REST API surface | P0 | NOT STARTED |  |  |  | ~70 team routes, bearer auth, role checks |
| ISSUE-01 | Create issue | P0 | NOT STARTED |  |  |  | dialog, templates, similar hints, offline |
| ISSUE-02 | Issue detail and inline edit | P0 | NOT STARTED |  |  |  | full field editing, description markdown |
| ISSUE-03 | Issue list and display options | P0 | NOT STARTED |  |  |  | group/sort in URL, J/K/X/S/P/A keys |
| ISSUE-04 | Board drag and drop | P0 | NOT STARTED |  |  |  | dnd-kit, bounded collisions, Escape cancel |
| ISSUE-05 | Comments, threads, reactions | P1 | NOT STARTED |  |  |  | markdown, replies, emoji reactions |
| ISSUE-06 | Sub-issues and parent | P1 | NOT STARTED |  |  |  | 8 levels, progress bar, inherit, auto-close |
| ISSUE-07 | Relations and duplicates | P1 | NOT STARTED |  |  |  | BLOCKS/BLOCKED_BY/RELATED, loops refused |
| ISSUE-08 | Archive, restore, and purge | P1 | NOT STARTED |  |  |  | hidden after archive; 30-day cron purge |
| ISSUE-09 | Bulk edit | P1 | NOT STARTED |  |  |  | up to 200: status, priority, assignee, delete |
| ISSUE-10 | Labels | P1 | NOT STARTED |  |  |  | names, colors, groups, per-issue checklist |
| ISSUE-11 | Attachments | P1 | NOT STARTED |  |  |  | Vercel Blob, 10 MB, type sniffing, 25/issue |
| ISSUE-12 | External issue links | P2 | NOT STARTED |  |  |  | URL links separate from git automation |
| ISSUE-13 | Activity history | P1 | NOT STARTED |  |  |  | field changes with from/to values |
| ISSUE-14 | Issue subscriptions | P2 | NOT STARTED |  |  |  | watch/unwatch drives notifications |
| ISSUE-15 | Similar issues | P2 | NOT STARTED |  |  |  | hint while typing new title |
| ISSUE-16 | Advanced filters | P1 | NOT STARTED |  |  |  | nested all/any over 20 fields, URL + API |

| ISSUE-17 | Saved views | P1 | NOT STARTED |  |  |  | create/edit/delete/pin, private or shared |
| ISSUE-18 | Drafts | P1 | NOT STARTED |  |  |  | private, 50/user/team, resume, offline queue |
| ISSUE-19 | Issue templates | P2 | NOT STARTED |  |  |  | prefill title/description/priority/estimate |
| ISSUE-20 | Visibility and restricted readers | P1 | NOT STARTED |  |  |  | TEAM/RESTRICTED + extra readers |
| ISSUE-21 | Required fields per status | P2 | NOT STARTED |  |  |  | blocks status change until fields set |
| ISSUE-22 | Presence | P2 | NOT STARTED |  |  |  | who is viewing, 60s heartbeat |
| ISSUE-23 | Command palette and shortcuts | P1 | NOT STARTED |  |  |  | ⌘K search, go-to, theme, ? help |
| ISSUE-24 | Favorites | P2 | NOT STARTED |  |  |  | star issues/projects/cycles/views, folders |
| ISSUE-25 | Global search | P1 | NOT STARTED |  |  |  | issues/docs/people, operators, ENG-12 jump |
| ISSUE-26 | Live updates (SSE) | P1 | NOT STARTED |  |  |  | events route, resume, guest scope, pause |
| ISSUE-27 | Triage queue | P1 | NOT STARTED |  |  |  | unassigned backlog, snooze, accept |
| ISSUE-28 | Triage rules and AI suggestions | P1 | NOT STARTED |  |  |  | title/label rules; AI or keyword suggest |
| ISSUE-29 | SLA targets | P2 | NOT STARTED |  |  |  | per-priority hours, business hours window |
| ISSUE-30 | Git branch and PR status | P2 | NOT STARTED |  |  |  | branch name, open PRs when repo+token set |
| ISSUE-31 | Status-change rules | P1 | NOT STARTED |  |  |  | on entering status: assignee/label/etc |
| INBOX-01 | Inbox | P1 | NOT STARTED |  |  |  | unread badge, mark read, snooze |
| INBOX-02 | Notification preferences | P1 | NOT STARTED |  |  |  | mute types per user, never created |
| INBOX-03 | Email notifications | P2 | NOT STARTED |  |  |  | Resend alerts for comment/assignment |
| SET-01 | Workflow status editor | P1 | NOT STARTED |  |  |  | add/rename/recolor/reorder/delete statuses |
| SET-02 | Automations | P1 | NOT STARTED |  |  |  | trigger+conditions+actions, 50/team |
| SET-03 | Audit log, export, retention | P1 | NOT STARTED |  |  |  | admin view, CSV export, retention policy |
| SET-04 | Appearance settings | P1 | NOT STARTED |  |  |  | theme, 7 accents, density, contrast |
| SET-05 | Locales and i18n | P2 | NOT STARTED |  |  |  | EN/DE/FR/ES shared vocabulary, cookie |
| SET-06 | In-app API reference | P2 | NOT STARTED |  |  |  | Settings → API docs page |

| PLAN-01 | Cycles | P1 | NOT STARTED |  |  |  | duration, start-next, cooldown, auto-advance |
| PLAN-02 | Cycle analytics and capacity | P1 | NOT STARTED |  |  |  | burndown, velocity, per-person capacity |
| PLAN-03 | Projects and milestones | P1 | NOT STARTED |  |  |  | status, lead, dates, milestones |
| PLAN-04 | Project updates and contributing teams | P2 | NOT STARTED |  |  |  | health updates, extra teams on project |
| PLAN-05 | Project dependencies | P1 | NOT STARTED |  |  |  | depends-on/blocks, loops refused |
| PLAN-06 | Initiatives and key results | P1 | NOT STARTED |  |  |  | health, nesting, key results, docs |
| PLAN-07 | Roadmap and rescheduling | P1 | NOT STARTED |  |  |  | rolled-up progress, week nudge buttons |
| PLAN-08 | Timeline | P1 | NOT STARTED |  |  |  | Gantt, today marker, zoom in URL |
| PLAN-09 | Calendar | P2 | NOT STARTED |  |  |  | month grid of start/due dates |
| PLAN-10 | Releases and pipelines | P1 | NOT STARTED |  |  |  | pipelines, stages, issue assignment |
| GAP-01 | Release deletion from the UI | P1 | SHIPPED (M2) |  |  |  | Delete control on the Releases page + `DELETE /api/teams/{id}/releases/{releaseId}` (204); service covered by tests |
| PLAN-11 | Documents with history | P1 | NOT STARTED |  |  |  | markdown docs, revisions, line merge |
| PLAN-12 | Customers | P2 | NOT STARTED |  |  |  | name, domain, tier, ARR |
| PLAN-13 | Customer demand | P2 | NOT STARTED |  |  |  | open issues ranked by requests/revenue |
| PLAN-14 | Dashboards | P2 | NOT STARTED |  |  |  | personal dashboards with widgets |
| PLAN-15 | Insights | P1 | NOT STARTED |  |  |  | counts by dimension, flow chart |
| PLAN-16 | Insight builder and saved reports | P1 | NOT STARTED |  |  |  | builder query, private/shared reports |
| PLAN-17 | Public Ask link and forms | P2 | NOT STARTED |  |  |  | /ask/{token} → triage issue; honeypot |
| PLAN-18 | Intake form and API | P2 | NOT STARTED |  |  |  | signed-in intake + INTAKE_TOKEN route |
| OFFLINE-01 | PWA manifest, install, share target | P1 | NOT STARTED |  |  |  | standalone, shortcuts, share-to-Verk |
| OFFLINE-02 | Service worker and offline page | P1 | NOT STARTED |  |  |  | Serwist caching, /~offline fallback |
| OFFLINE-03 | Offline outbox and sync engine | P1 | NOT STARTED |  |  |  | IndexedDB queue, If-Match revisions |
| OFFLINE-04 | Revision conflicts and keep-mine dialog | P1 | NOT STARTED |  |  |  | 409 rebase once, then manual choice |
| API-04 | GraphQL API | P1 | NOT STARTED |  |  |  | per-team endpoint, queries + mutations |
| API-05 | MCP server | P1 | NOT STARTED |  |  |  | 47 tools + 2 resources at /api/mcp |
| API-06 | Issue prompt agent | P1 | NOT STARTED |  |  |  | POST /api/agent, 15s timeout, PR refused |
| API-07 | Coding-agent claims and next issue | P1 | NOT STARTED |  |  |  | lease, heartbeat, report, next-unblocked |
| API-08 | Agent discovery document | P2 | NOT STARTED |  |  |  | /.well-known/verk-agent.json |
| API-09 | VS Code extension | P2 | NOT STARTED |  |  |  | sign in with key, create issue |
| AI-01 | Issue summaries | P2 | NOT STARTED |  |  |  | AI or keyword-extractive fallback |
| AI-02 | Triage suggestions | P2 | NOT STARTED |  |  |  | status/priority/labels/assignee suggest |

| INT-01 | GitHub webhook and PR automation | P1 | NOT STARTED |  |  |  | HMAC, mention/open/merge rules |
| INT-02 | GitLab webhook | P1 | NOT STARTED |  |  |  | MR events, same rules as GitHub |
| INT-03 | Slack command, mention, shortcut | P1 | NOT STARTED |  |  |  | /verk, @Verk, message shortcut |
| INT-04 | Slack unfurls and notifications | P2 | NOT STARTED |  |  |  | link previews, one channel post |
| INT-05 | Email intake | P2 | NOT STARTED |  |  |  | inbound mail → triage issue, idempotent |
| INT-06 | Sentry intake | P2 | NOT STARTED |  |  |  | signed issue → one triage issue |
| INT-07 | Linear import | P1 | NOT STARTED |  |  |  | CSV or API, capped at 2,000 |
| INT-08 | Generic CSV import | P1 | NOT STARTED |  |  |  | map columns, preview, import |
| INT-09 | Issue export | P1 | NOT STARTED |  |  |  | CSV/JSON, 20k rows, formula-safe |
| INT-10 | Outbound webhooks and delivery log | P1 | NOT STARTED |  |  |  | signed, retries, SSRF guard, manual retry |
| INT-11 | REST hooks | P2 | NOT STARTED |  |  |  | Zapier-style subscribe/unsubscribe |
| INT-12 | SCIM provisioning | P1 | NOT STARTED |  |  |  | Users + Groups, owners protected |
| INT-13 | OAuth apps | P1 | NOT STARTED |  |  |  | code+PKCE, tokens are API keys |
| JOB-01 | Daily maintenance cron | P1 | NOT STARTED |  |  |  | cycles, purge, snapshots, prunes, retries |
| JOB-02 | Demo reset | P2 | NOT STARTED |  |  |  | cron + POST /api/demo/reset, secret |
| MKT-01 | Landing page | P2 | NOT STARTED |  |  |  | hero, features, comparison, CTA |
| MKT-02 | Docs page | P2 | NOT STARTED |  |  |  | public /docs feature guide |
| MKT-03 | About page | P2 | NOT STARTED |  |  |  | public /about |
| OBS-01 | Error pages | P1 | NOT STARTED |  |  |  | error.tsx reset + global-error.tsx |
| OBS-02 | Not-found page | P1 | NOT STARTED |  |  |  | signed-in-aware 404 |
| OBS-03 | Loading states | P2 | NOT STARTED |  |  |  | team segment loading.tsx + Suspense |
| OBS-04 | Empty states | P1 | NOT STARTED |  |  |  | shared EmptyState with next action |
| A11Y-01 | Accessibility | P1 | NOT STARTED |  |  |  | react-aria, WCAG AA palette, audit |
| RESP-01 | Responsive layout | P1 | NOT STARTED |  |  |  | sidebar shell at phone→desktop |
| SEO-01 | Metadata, robots, sitemap | P2 | NOT STARTED |  |  |  | metadata API, robots.ts, sitemap.ts |
| LEGAL-01 | Privacy policy and terms | P1 | NOT STARTED |  |  |  | /privacy, /terms content pages |
| ANALYTICS-01 | Microsoft Clarity | P2 | NOT STARTED |  |  |  | production-only session recording |
| LOG-01 | Logging and error reporting | P2 | NOT STARTED |  |  |  | instrumentation onRequestError, no pipeline |

## Gaps

Things a real user would expect that are missing or half-built. BUILD items appear in the feature table and get their own per-feature section; DEFER items do not.

| Gap | Decision | Reason |
| --- | --- | --- |
| GAP-01 Release deletion from the UI | SHIPPED (Month 2) | The Releases page now has a delete control and `DELETE /api/teams/{id}/releases/{releaseId}` returns 204; `lib/services/releases.ts` emits `release.deleted`. |
| GAP-02 Manage active sessions | SHIPPED (Month 2) | Sign-ins write a `TrackedSession` row (device, browser, OS, IP, last seen); the account page lists them with per-session revoke and "sign out everywhere"; the JWT callback refuses revoked or deleted rows. |
| Payments and billing | DEFER | No billing exists by design; the privacy page states it. Customer ARR is a typed number, not an integration. |
| Docker | DEFER | Product ships Vercel + Neon only; README says "no Docker" and no Dockerfile exists. |
| Native desktop/mobile shells | DEFER | PWA-only by documented product decision (one release channel, no store accounts). |
| Redis or a separate queue | DEFER | Rate limits use Postgres buckets; offline queue lives in the browser. Documented decision. |
| SCIM bulk operations | DEFER | ServiceProviderConfig advertises bulk as unsupported; single-resource routes cover the IdP flow. |
| Merging pull requests from Verk | DEFER | GitHub/GitLab webhooks link, start and complete issues; Verk deliberately never merges. |
| Drawn dependency graph and auto-rescheduling | DEFER | Dependencies, roadmap warning banner and manual nudge exist; the drawn graph is out of scope per README. |
| Full i18n of long-form screens | DEFER | EN/DE/FR/ES cover shared vocabulary, settings nav and list controls; long-form screens stay English per README. |
| Full-fidelity team export (comments, attachments, activity) | DEFER | Export covers issue fields by documented scope; comments/attachments/activity are excluded on purpose. |

## Per-Feature Sections

### DATA-01 · Database schema and migrations

**Priority:** P0 · **Status:** NOT STARTED
**Files:** prisma/schema.prisma, prisma/migrations/ (43 folders), prisma.config.ts, package.json (db:* scripts)
**Expected behavior:** Postgres schema managed by Prisma 7 (`prisma-client` generator into lib/generated/prisma). `prisma migrate deploy` applies all 43 migrations in order on deploy; `db:push`/`db:studio` exist for local work. 45+ models cover users, teams, issues, planning, automation, agents, and dashboards.
**Acceptance criteria:**
- [ ] Fresh database applies all 43 migrations cleanly; `_prisma_migrations` has 43 rows
- [ ] Second `migrate deploy` run is a no-op
- [ ] `prisma generate` (postinstall) emits the client used by lib/db.ts
- [ ] No schema/migration drift (migrate dev reports no pending changes)
**Test cases (later):**
- Normal: migrate deploy on empty DB → success, app boots, seeded rows readable
- Empty/missing/long: empty DATABASE_URL → vercel-build skips migrate with a warning; 63+ char identifiers still valid
- Wrong types/emoji/non-English: N/A for schema; verify label/emoji-capable text columns are `@db.Text` where expected
- SQLi/XSS/path traversal: migrations are static SQL — confirm no interpolated input anywhere in prisma/
- Auth/role/cross-user: read-only DB role fails migrate with a clear permission error, not a silent skip
- Double-submit/parallel: two concurrent `migrate deploy` runs → one applies, other no-ops (advisory lock)
- External failure/timeout: unreachable DB host → exit code 1; sleeping Neon → slow but successful migrate
- New user vs lots of data: seed on fresh DB; re-seed is idempotent (upserts); seed with 10k issues doesn't hit unique clashes
- Refresh/back/two tabs: N/A
**UI checks:** Not UI-facing — verify through build/deploy logs and `prisma migrate status` only; no console errors on app boot.
**Depends on:** none
**Suspected bugs:** Three migration pairs share a timestamp prefix (20261114150000_favorites vs _perf_indexes, 20261114170000_passkeys vs _workflow_status_backfill, 20261114180000_agent_claims vs _estimate_scales) — application order relies on name tiebreak; fragile if folders are renamed. `Estimate` enum lists THIRTEEN after SIXTEEN (prisma/schema.prisma:39-55) — cosmetic ordering only.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DATA-02 · Prisma + Neon runtime client

**Priority:** P0 · **Status:** NOT STARTED
**Files:** lib/db.ts, lib/prisma-adapter.ts, .env.example (DATABASE_URL pooled, DIRECT_URL direct)
**Expected behavior:** Runtime client picks the Neon serverless adapter for `neon.tech` hosts (pooled connection string) and the TCP `pg` adapter for localhost/other Postgres. All queries flow through the exported `prisma` singleton; seed and scripts build their own client via `createPrismaAdapter`.
**Acceptance criteria:**
- [ ] Neon URL → adapter-neon driver used; localhost → adapter-pg used
- [ ] Health check `SELECT 1` succeeds on both drivers
- [ ] No connection exhaustion under list+board+sidebar parallel loads
**Test cases (later):**
- Normal: seeded Neon DB lists issues; localhost Postgres does the same
- Empty/missing/long: missing DATABASE_URL → startup error names the variable (instrumentation.ts)
- Wrong types: URL with wrong scheme (`mysql://`) → clear adapter error, no crash loop
- SQLi: raw query surface (`$queryRaw` in health) is parameterless; verify no string-built raw SQL in lib/
- Auth/role: DB role without SELECT → 503 from health, logged
- Parallel: 20 concurrent issue-list requests → all 200, pool stable
- External failure: Neon cold start (>2s) → page still renders; DB down → 503 health, error boundary on pages
- Data scale: 20k-issue team list query uses composite indexes (EXPLAIN shows index scan)
- Refresh: N/A
**UI checks:** Not UI-facing; confirm pages render without driver-related console errors.
**Depends on:** DATA-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DATA-03 · Seed and demo dataset

**Priority:** P1 · **Status:** NOT STARTED
**Files:** prisma/seed.ts, package.json (db:seed), README demo section
**Expected behavior:** `npm run db:seed` upserts demo users (demo@verk.dev / demo1234, alex@verk.dev), the `acme-engineering` team with workflow statuses, issues, cycles, projects, labels, and demo content. Idempotent re-runs update rather than duplicate.
**Acceptance criteria:**
- [ ] Seed on fresh DB produces sign-in-able demo user and a populated team
- [ ] Re-running seed leaves row counts stable
- [ ] Demo credentials in README match the seed
**Test cases (later):**
- Normal: fresh DB → seed → login works, ACM issues visible with numbers 1..N
- Empty/long: seed with truncated password env or missing DATABASE_URL → clear error, partial state? (verify transaction behavior)
- Wrong types/emoji: seeded content includes emoji/long titles? (verify rendering paths tolerate them)
- SQLi: seed uses Prisma create — no raw SQL
- Auth: seeded demo user must not be admin of unrelated teams; Alex role as documented
- Parallel: two seeds racing → unique constraints prevent duplicates (upsert keys)
- External failure: DB drop mid-seed → rerun completes cleanly
- Data scale: N/A (fixed dataset)
- Refresh: N/A
**UI checks:** Seeded screens (board, cycles, roadmap) render with the dataset; no empty-state flicker where data exists.
**Depends on:** DATA-01, DATA-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DEVOPS-01 · Environment configuration

**Priority:** P0 · **Status:** NOT STARTED
**Files:** .env.example, instrumentation.ts, README (env table)
**Expected behavior:** Four required vars (DATABASE_URL, DIRECT_URL, AUTH_SECRET, AUTH_URL); ~30 optional integration vars, each feature off until its vars are set. Production startup logs a CRITICAL CONFIG error naming missing required vars. `.env.example` documents every variable the code reads.
**Acceptance criteria:**
- [ ] Missing required var in production → console names it at boot
- [ ] Unset integration vars → that feature 404s/skips without breaking others (Slack, SCIM, cron, agent)
- [ ] `.env.example` covers every `process.env` read in the codebase
**Test cases (later):**
- Normal: full env → all features available; health 200
- Empty/whitespace: `AUTH_SECRET=""` treated as missing; whitespace-only values trimmed or rejected
- Wrong types: `NEXT_PUBLIC_PWA_OFFLINE="false"` disables outbox; `"true"`/absent enables
- SQLi/path traversal: values with shell metacharacters don't leak into commands (build script only reads URLs)
- Auth/role: DEMO_MODE=true locks register/delete/erase even for owners
- Parallel: N/A
- External failure: bad Resend key → invite still created, email error surfaced softly
- Data scale: N/A
- Refresh: N/A
**UI checks:** Not UI-facing; verify via boot logs and feature toggles (banner shows in demo mode).
**Depends on:** DATA-01
**Suspected bugs:** instrumentation.ts:10-15 logs missing config but does not fail the boot — intentional for serverless, but a typo'd AUTH_SECRET would surface only at first sign-in.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DEVOPS-02 · Production build and Vercel deploy

**Priority:** P0 · **Status:** NOT STARTED
**Files:** scripts/vercel-build.mjs, next.config.mjs, vercel.json, package.json (build/vercel-build/start)
**Expected behavior:** `npm run build` runs `prisma migrate deploy` (skipped when no reachable prod DB URL) then `next build --webpack`. Serwist compiles the service worker to public/sw.js. `poweredByHeader` off; security headers injected; agent-upgrade security flag on.
**Acceptance criteria:**
- [ ] Production build succeeds with dummy env (CI proves it)
- [ ] public/sw.js + manifest artifacts exist post-build
- [ ] Localhost/empty DB URL skips migrate with warning, exit 0
- [ ] Migrate failure exits with the migrate exit code (no silent deploy)
**Test cases (later):**
- Normal: build on Vercel main → migrate runs, app serves, health 200
- Empty/long: very long AUTH_URL builds fine; missing AUTH_URL uses fallbacks where coded
- Wrong types: invalid DATABASE_URL scheme → migrate fails loudly pre-build
- Path traversal: n/a; verify build doesn't embed .env values into client bundles (grep .next for secrets)
- Auth/role: n/a
- Parallel: concurrent deploys → migrate advisory lock serializes safely
- External failure: Neon unreachable during build → build fails (by design) — confirm error is actionable
- Data scale: build time stable with 43 migrations
- Refresh: n/a
**UI checks:** Built app serves with correct fonts/theme; service worker registers in production only.
**Depends on:** DATA-01, DEVOPS-01
**Suspected bugs:** next.config.mjs:7-9 falls back to `crypto.randomUUID()` for the SW revision when git is unavailable — cache busting still works, but revisions become non-deterministic across builds without git.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DEVOPS-03 · GitHub Actions CI

**Priority:** P1 · **Status:** NOT STARTED
**Files:** .github/workflows/ci.yml
**Expected behavior:** Push to `main` only: npm ci → prisma generate → lint (with --fix) → tsc --noEmit → vitest → production build (webpack, dummy DB) → PWA artifact checks → optional migrate+seed+Playwright when repository secrets hold a throwaway DB; report uploaded on failure.
**Acceptance criteria:**
- [ ] Green pipeline on main with lint/types/663 unit tests/build
- [ ] E2E runs only with DATABASE_URL secret; loud skip summary otherwise
- [ ] PRs/branches/tags trigger nothing (documented behavior)
**Test cases (later):**
- Normal: push to main → all steps green
- Empty/missing: no DB secrets → E2E skipped warning visible in step summary
- Wrong types: Node 22 enforced; engines mismatch fails setup
- SQLi: n/a
- Auth/role: secrets never echoed in logs (verify masking)
- Parallel: two pushes queue; no cross-run DB collision (throwaway branch per docs)
- External failure: Vercel/Neon outage → job fails visibly, not silently green
- Data scale: unit suite runtime acceptable (~663 tests)
- Refresh: n/a
**UI checks:** Not UI-facing.
**Depends on:** DEVOPS-01, DEVOPS-02
**Suspected bugs:** ci.yml:21 runs `npm run lint` which is `eslint --fix` — CI mutating files can mask lint failures (a fixable error becomes a pass).
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### DEVOPS-04 · Cron schedules

**Priority:** P1 · **Status:** NOT STARTED
**Files:** vercel.json (crons), app/api/cron/cycles/route.ts, app/api/cron/demo-reset/route.ts
**Expected behavior:** Vercel Cron hits `/api/cron/cycles` daily 06:00 UTC and `/api/cron/demo-reset` daily 12:00 UTC. Both 404 without `CRON_SECRET`, 401 with a wrong bearer, 200 with the right one.
**Acceptance criteria:**
- [ ] Both routes 404 when CRON_SECRET unset
- [ ] 401 on wrong/missing bearer when set; 200 on correct
- [ ] Schedules match vercel.json and fire on the deployed host
**Test cases (later):**
- Normal: authorized GET → JSON with counts; demo reset resets demo data
- Empty/missing: no secret → 404 both routes; app otherwise unaffected
- Wrong types: bearer with extra spaces/case variants → 401
- SQLi: n/a (no user input)
- Auth/role: demo reset in DEMO_MODE=false refused; verify guard order
- Parallel: two simultaneous cron hits → maintenance idempotent (purge/snapshot safe)
- External failure: DB down mid-run → 500 logged, next run recovers
- Data scale: 10k archived issues purge completes within cron timeout
- Refresh: n/a
**UI checks:** Not UI-facing; effects visible in data (cycle advanced, inbox counts).
**Depends on:** DEVOPS-02, JOB-01, JOB-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SEC-01 · Security headers and CSP

**Priority:** P0 · **Status:** NOT STARTED
**Files:** lib/security-headers.mjs, next.config.mjs (headers()), tests/unit/security-headers.test.ts
**Expected behavior:** Every route sends CSP, HSTS (production only), X-Frame-Options/referrerPolicy/content-type options, and permissions policy built by `buildSecurityHeaders(isDev)`. Dev omits HSTS so localhost HTTP isn't pinned.
**Acceptance criteria:**
- [ ] All app/API responses carry the header set
- [ ] Production includes one-year HSTS preload; dev does not
- [ ] CSP allows the app's own scripts/styles and blocks foreign script hosts
**Test cases (later):**
- Normal: curl any page → headers present and match policy
- Empty/missing: n/a
- Wrong types: header values with odd casing still parsed by browsers
- SQLi/XSS: inject `<script src="https://evil.example">` via any user field → CSP blocks execution; inline handlers blocked
- Auth/role: headers identical signed-in/out
- Parallel: n/a
- External failure: third-party embed (Clarity) allowed only when its host is in CSP — verify with and without NEXT_PUBLIC_CLARITY_PROJECT_ID
- Data scale: n/a
- Refresh: back-button cache keeps headers (no bfcache surprises)
**UI checks:** Verify in DevTools Network on light/dark and mobile widths; console shows no CSP violation for legitimate origins.
**Depends on:** DEVOPS-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SEC-02 · Shared rate limiting

**Priority:** P0 · **Status:** NOT STARTED
**Files:** lib/rate-limit.ts, prisma/schema.prisma (RateLimitBucket), tests/unit/rate-limit.test.ts, tests/unit/rate-limit-shared.test.ts
**Expected behavior:** `rateLimitShared(key, limit, windowMs)` keeps counters in Postgres so limits hold across serverless instances (sign-in 30/min/IP, other sensitive routes 20/min/IP, 2FA 8/5min/account, passkey 10/5min). 21st request → 429. If the DB is briefly unreachable the limiter falls back to a per-instance counter instead of failing requests.
**Acceptance criteria:**
- [ ] 429 with correct headers/body after limit; counter resets after window
- [ ] Two instances share one bucket (same Postgres row)
- [ ] DB outage fails open (per-instance memory), never 500s from the limiter itself
**Test cases (later):**
- Normal: 20 requests OK, 21st 429 on a limited route
- Empty/missing: missing IP headers → sane key fallback; no crash
- Wrong types: IPv6, X-Forwarded-For chains → one consistent key (no bypass by header spoofing where vercel normalizes)
- SQLi: key strings with quotes handled via Prisma params
- Auth/role: per-account 2FA limit independent of per-IP limit; attacker can't reset someone else's bucket
- Parallel: 50 concurrent requests → exactly `limit` successes
- External failure: DB down → fail-open path exercised, requests succeed
- Data scale: expired buckets pruned; table doesn't grow unbounded
- Refresh: n/a
**UI checks:** 429 surfaces as a readable message (not a raw stack) on forms that can hit limits.
**Depends on:** DATA-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-01 · Email and password registration

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/(auth)/register/page.tsx, components/auth-form.tsx, lib/actions/auth.ts, lib/validators/index.ts, lib/auth.ts (Credentials)
**Expected behavior:** Name + email + password creates a user (bcrypt), signs them in, and sends them to onboarding to create a first team. Registration is refused in DEMO_MODE and on private hosts (GitHub allowlist mode); email verification (when enabled) gates sign-in until confirmed.
**Acceptance criteria:**
- [ ] Valid input → user created, session cookie set, redirect to /onboarding
- [ ] Duplicate email refused with a generic message (no account enumeration)
- [ ] DEMO_MODE/private host → redirect to login, nothing created
- [ ] Weak/short passwords refused by validator
**Test cases (later):**
- Normal: register → onboarding → first team created
- Empty/whitespace/long: blank name/email/password rejected; whitespace-only email trimmed or rejected; 300-char email and 1k-char password handled
- Wrong types/emoji/non-English: emoji + CJK name saved; invalid email format rejected
- SQLi/XSS: `'; DROP TABLE users;--` as email rejected safely; `<script>` in name renders escaped everywhere it's shown
- Auth/role: second registration with same email lowercased collides cleanly
- Double-submit/parallel: double-click submit → one user; two tabs same email → one wins, other sees duplicate error
- External failure: Resend down → registration still completes; verification email error surfaced softly
- Data scale: existing user with 10 teams unaffected
- Refresh/back/two tabs: refresh mid-form clears it (acceptable); back after submit doesn't re-create
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, loading/empty/error/success/disabled/hover/focus, password toggle, keyboard nav (Enter submits), console errors.
**Depends on:** DATA-01, AUTH-14, TEAM-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-02 · Password login and sessions

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/(auth)/login/page.tsx, components/auth-form.tsx, lib/auth.ts, lib/auth.config.ts, app/api/auth/[...nextauth]/route.ts, lib/user-status.ts
**Expected behavior:** Email+password (lowercased) checked against bcrypt hash; JWT session via Auth.js; disabled users and unverified emails refused; wrong password never reveals which part failed (CredentialsSignin). Callback URLs restricted to same-site. Rate-limited 30/min/IP.
**Acceptance criteria:**
- [ ] Correct credentials → session cookie, redirect to callbackUrl or /t
- [ ] Wrong/empty/disabled → stays on login with generic error
- [ ] External callbackUrl ignored (open-redirect safe)
- [ ] 31st attempt in a minute → 429/lockout behavior
**Test cases (later):**
- Normal: login lands on /t with sidebar teams
- Empty/whitespace/long: empty fields rejected; 1k-char password handled without hang; uppercase email signs in
- Wrong types/emoji: unicode password chars accepted if they match the hash
- SQLi: `' OR '1'='1` password → generic failure, no 500
- Auth/role: disabled user blocked with a clear message; stale session cookie doesn't crash error overlay (prior fix — verify)
- Double-submit/parallel: parallel logins from two tabs → both sessions valid
- External failure: DB blip → error page, not a broken redirect loop
- Data scale: user with many memberships → /t redirect still fast
- Refresh/back/two tabs: back after login doesn't show the form again; logout in one tab invalidates both (JWT caveat — verify behavior)
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, all button states, keyboard nav, error live region announced, console errors.
**Depends on:** AUTH-01, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-03 · Logout

**Priority:** P0 · **Status:** NOT STARTED
**Files:** components/app-sidebar.tsx, components/profile-form.tsx (account sign-out), lib/actions/auth.ts
**Expected behavior:** Sidebar and account sign-out clear the session and land on `/`. The next visit to a team URL redirects to login. Marketing pages show no sign-out control.
**Acceptance criteria:**
- [ ] Sign-out from sidebar → `/`, session cookie cleared
- [ ] Team URL after logout → login redirect with return path
- [ ] Works with 2FA/passkey sessions identically
**Test cases (later):**
- Normal: sign out → marketing page; back button doesn't reveal team data
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: n/a (no input)
- Auth/role: already-signed-out user hits sign-out → no error
- Parallel: sign out in tab A → tab B's next request redirects to login
- External failure: sign-out with DB down still clears the cookie (verify JWT path)
- Data scale: n/a
- Refresh/back/two tabs: covered above
**UI checks:** menu item placement, hover/focus states, light/dark, keyboard activation, console errors.
**Depends on:** AUTH-02
**Suspected bugs:** JWT strategy means other tabs may keep a valid cookie until expiry — verify server-side revocation expectations.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-04 · Route protection and membership gate

**Priority:** P0 · **Status:** NOT STARTED
**Files:** proxy.ts, lib/auth.config.ts (authorized callback), app/t/[teamSlug]/layout.tsx, app/account/page.tsx, app/onboarding/page.tsx
**Expected behavior:** Middleware protects /t, /w, /onboarding, /account, /login, /register. Team layouts additionally 404 non-members (team existence is not leaked). Private hosts re-check the GitHub allowlist on every request.
**Acceptance criteria:**
- [ ] Signed-out access to /t/* → login with return URL
- [ ] Non-member access to a team slug → 404 that doesn't name the team
- [ ] Private host: allowlisted GitHub identity passes, others blocked
**Test cases (later):**
- Normal: member browses team; signed-out user redirected then returned after login
- Empty/missing: unknown slug → 404; empty slug path → 404
- Wrong types: slug with URL-encoded chars → 404, no crash
- SQLi/path traversal: `../../etc` style slug → 404; encoded slashes handled
- Auth/role: guest hits admin settings → blocked; member of team A opens team B URL → 404
- Parallel: n/a
- External failure: auth DB check fails → fail closed (redirect to login), not open
- Data scale: user with 20 teams → switcher lists all, gating still per-team
- Refresh/back/two tabs: revoked membership takes effect on next request (JWT delay — verify)
**UI checks:** login redirect preserves intended destination; 404 page styling in light/dark and mobile widths; console errors.
**Depends on:** AUTH-02
**Suspected bugs:** Membership lives only in DB while the session is a JWT — role changes may not apply until token refresh; verify gating reads DB per request (team layout does).
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-05 · GitHub OAuth

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/auth.ts (GitHub provider), lib/auth.config.ts (allowlist callbacks), .env.example (AUTH_GITHUB_ID/SECRET, AUTH_ALLOWED_GITHUB)
**Expected behavior:** With credentials set, the login page shows Continue with GitHub; callback creates/links the account and lands on onboarding or /t. On private hosts only allowlisted logins pass, and non-GitHub sign-ins are refused.
**Acceptance criteria:**
- [ ] OAuth round-trip signs in and upserts the user
- [ ] Allowlist blocks unlisted GitHub accounts on private hosts
- [ ] Unset credentials → no button, no errors
**Test cases (later):**
- Normal: sign in with GitHub → /t; first time → onboarding
- Empty/missing: missing env → feature hidden cleanly
- Wrong types: provider returns unusual profile shapes (no email) → handled without crash
- SQLi/XSS: profile name with HTML rendered escaped
- Auth/role: allowlisted vs non-allowlisted behavior; disabled user still blocked
- Double-submit/parallel: callback replay doesn't create duplicate accounts (provider+accountId unique)
- External failure: GitHub outage → error page with retry; clock skew tolerated
- Data scale: existing password user links GitHub identity without conflict
- Refresh/back/two tabs: back button after callback doesn't re-post
**UI checks:** button placement, loading state during redirect, light/dark, keyboard focus, console errors.
**Depends on:** AUTH-02, AUTH-09
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-06 · Google OAuth

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/auth.ts (Google provider), .env.example (AUTH_GOOGLE_ID/SECRET)
**Expected behavior:** With AUTH_GOOGLE_ID/SECRET set, the login page offers Google sign-in; account upsert matches by email. Unset → feature absent.
**Acceptance criteria:**
- [ ] Google sign-in completes and upserts the user
- [ ] Unset env → no button
- [ ] Private-host rules apply (Google refused when allowlist is authoritative)
**Test cases (later):**
- Normal: sign in → /t or onboarding
- Empty/missing: unset env hidden
- Wrong types: profile without verified email → handled
- SQLi/XSS: name/photo URL escaped; image URL validated as https
- Auth/role: pre-existing password account with same email links without takeover (verify account-linking rules)
- Parallel: double callback → one account
- External failure: Google 500 → readable error
- Data scale: n/a
- Refresh/back/two tabs: back after callback safe
**UI checks:** button states, light/dark, mobile widths, console errors.
**Depends on:** AUTH-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-07 · OIDC single sign-on

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/auth.ts (OIDC provider wiring), .env.example (AUTH_OIDC_ISSUER/CLIENT_ID/CLIENT_SECRET)
**Expected behavior:** With the three AUTH_OIDC_* vars set, the login page offers the corporate OIDC provider; discovery-driven sign-in upserts the user by email and lands on onboarding or /t. Unset → hidden. Refused on private hosts (allowlist stays authoritative).
**Acceptance criteria:**
- [ ] OIDC round-trip signs in and upserts the user
- [ ] Unset vars → no button, no errors
- [ ] Private host blocks it
**Test cases (later):**
- Normal: sign in → /t; first time → onboarding
- Empty/missing: partially set vars (issuer without secret) → feature hidden or clear error, no half-button
- Wrong types: IdP returns JWT with unexpected claims → handled
- SQLi/XSS: claims with HTML escaped in UI
- Auth/role: disabled user blocked post-SSO
- Parallel: callback replay → one account
- External failure: IdP discovery URL down → readable error, login page still usable
- Data scale: n/a
- Refresh/back/two tabs: back after callback safe
**UI checks:** button states, light/dark, mobile widths, console errors.
**Depends on:** AUTH-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-08 · SAML single sign-on

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/auth/saml/login/route.ts, .../acs/route.ts, .../complete/route.ts, .../metadata/route.ts, lib/saml.ts, lib/services/saml-login.ts, prisma/schema.prisma (SamlSeen), tests/unit/saml.test.ts
**Expected behavior:** With SAML_IDP_SSO_URL and SAML_IDP_CERT set, login shows Continue with SAML. Verk validates the IdP response itself (signature, audience, validity window, InResponseTo, replay via SamlSeen), then hands a 60-second signed ticket to a `saml` credentials provider. Metadata is served at /api/auth/saml/metadata. Optional SAML_ALLOWED_DOMAINS pins email domains; SCIM-deactivated users are refused.
**Acceptance criteria:**
- [ ] Full SP-initiated flow signs in and creates first-time users
- [ ] Replay of a captured response is rejected (SamlSeen)
- [ ] Metadata endpoint serves valid SP metadata
- [ ] Unset vars → no button, routes inert
**Test cases (later):**
- Normal: Google Workspace SAML app sign-in → /t
- Empty/missing: only one of the two required vars set → feature stays off
- Wrong types: malformed base64 certificate → clear error, no crash
- SQLi/XSS: assertion attributes with HTML escaped; NameID weird formats handled
- Auth/role: wrong audience/issuer rejected; deactivated user refused; disallowed domain refused
- Double-submit/parallel: same assertion twice → second rejected
- External failure: IdP clock skew beyond window → refused with clear message
- Data scale: many SAML users → SamlSeen pruned by expiresAt
- Refresh/back/two tabs: back after ACS doesn't repost the assertion
**UI checks:** button states, error messages, light/dark, mobile, console errors.
**Depends on:** AUTH-02, DATA-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-09 · Private host and GitHub allowlist

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/auth-allowlist.ts, lib/auth.ts, lib/auth.config.ts, .env.example (AUTH_ALLOWED_GITHUB)
**Expected behavior:** When AUTH_ALLOWED_GITHUB is set the host is "private": password, SAML, Google and OIDC sign-ins are closed; only listed GitHub usernames/ids pass, enforced at sign-in and on every authorized request.
**Acceptance criteria:**
- [ ] Listed GitHub account passes; unlisted fails
- [ ] Password/SAML/OIDC login attempts are refused while private
- [ ] Empty allowlist → open sign-up (self-host default)
**Test cases (later):**
- Normal: allowlisted login works end to end
- Empty/whitespace: allowlist with spaces/empty segments parsed leniently, no lockout by typo formatting
- Wrong types: numeric ids vs usernames both match; case sensitivity verified
- SQLi: n/a (server-side list)
- Auth/role: existing session of a removed allowlisted account fails next request
- Parallel: n/a
- External failure: n/a
- Data scale: 500-entry allowlist parsed without perf issue
- Refresh/back/two tabs: revocation applies on next navigation
**UI checks:** login page shows only permitted buttons in private mode; console errors.
**Depends on:** AUTH-02, AUTH-05
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-10 · Two-factor authentication (TOTP)

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/two-factor-settings.tsx, lib/actions/two-factor.ts, lib/services/two-factor.ts, lib/totp.ts, lib/auth.ts (2FA gate), tests/unit/totp.test.ts
**Expected behavior:** Account → Two-factor sign-in: setup shows an RFC 6238 secret + authenticator link, confirmed by a valid code, then ten one-time recovery codes shown once. At login the password step runs first (wrong password never reveals 2FA status), then a code is required. Codes can't be reused within a 30-second step; 8 guesses per 5 minutes per account; secret stored AES-GCM under AUTH_SECRET, recovery codes only as hashes. Disable needs the password. Enable/disable/recovery sign-in are audited on every team the person belongs to.
**Acceptance criteria:**
- [ ] Setup → confirm → recovery codes shown once
- [ ] Login requires password + valid code; wrong password shows the same failure whether or not 2FA is on
- [ ] Recovery code works once and is removed
- [ ] 9th guess in 5 minutes refused
**Test cases (later):**
- Normal: enable, sign out, sign in with code
- Empty/missing: blank code rejected; whitespace code trimmed or rejected
- Wrong types/emoji: non-numeric code rejected; very long code rejected without hang
- SQLi/XSS: n/a (typed input, no reflection)
- Auth/role: user without password (OAuth-only) can't enable; recovery path works after losing the authenticator
- Double-submit/parallel: same code twice in one step → second refused
- External failure: clock drift within one step tolerated (verify window)
- Data scale: n/a
- Refresh/back/two tabs: refresh on the code step keeps the flow (verify); two logins same code in different tabs → one wins
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, states, copyable secret/recovery feedback, keyboard nav, console errors.
**Depends on:** AUTH-02, AUTH-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-11 · Passkeys

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/passkey-settings.tsx, components/passkey-sign-in.tsx, lib/actions/passkeys.ts, lib/services/passkeys.ts, lib/auth.ts (passkey provider), prisma/schema.prisma (Passkey)
**Expected behavior:** Account → Passkeys: register up to 10 WebAuthn credentials (device + local unlock). Sign-in verifies signature, site (AUTH_URL host), a single-use 5-minute challenge, and a forward-moving counter; a passkey replaces the TOTP step. Add/remove are audited. Relying-party id is the AUTH_URL host, so passkeys are site-bound.
**Acceptance criteria:**
- [ ] Register a passkey; sign in with it (no password)
- [ ] Wrong-site assertion rejected; replayed challenge rejected
- [ ] 11th passkey refused; remove works
**Test cases (later):**
- Normal: add passkey → sign out → passkey sign-in
- Empty/missing: cancelled browser prompt → clean return to form
- Wrong types: malformed assertion JSON → rejected without crash
- SQLi/XSS: n/a (binary credentials)
- Auth/role: another user's passkey can't sign in here; disabled user refused post-verification
- Double-submit/parallel: two registrations racing → both valid distinct credentials
- External failure: authenticator unavailable/timeout → readable message
- Data scale: 10 passkeys listed cleanly
- Refresh/back/two tabs: refresh mid-ceremony restarts cleanly
**UI checks:** alignment, spacing, states, light/dark, mobile widths, focus during the browser prompt, console errors.
**Depends on:** AUTH-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-12 · Forgot and reset password

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/(auth)/forgot/page.tsx, app/(auth)/reset/[token]/page.tsx, components/password-reset-form.tsx, lib/actions/password-reset.ts, lib/services/password-reset.ts, lib/email.ts, tests/unit/password-reset.test.ts
**Expected behavior:** Forgot-password accepts an email and sends a one-time link (via Resend when configured; without it the page says email could not be sent and never shows the token). The reset page accepts a new password, invalidates the token, and refuses reuse or expired tokens.
**Acceptance criteria:**
- [ ] Link resets the password; old password stops working
- [ ] Token expires and cannot be reused
- [ ] Unknown email gives the same success message (no enumeration)
- [ ] Without Resend: no token leak, clear "email not configured" message
**Test cases (later):**
- Normal: request → link → new password → sign in
- Empty/whitespace/long: blank email rejected; weak new password rejected; very long email handled
- Wrong types/emoji: unicode email local-part handled per validator
- SQLi/XSS: token with quotes/slashes → rejected safely; error messages escaped
- Auth/role: reset for a disabled user doesn't re-enable sign-in; OAuth-only account behavior defined
- Double-submit/parallel: two resets with the same token → first wins, second rejected
- External failure: Resend down → soft failure message; rate limit on requests
- Data scale: n/a
- Refresh/back/two tabs: refresh on reset page after success → clear "already used"
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, states, keyboard nav, console errors.
**Depends on:** AUTH-02, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-13 · Change password

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/change-password-form.tsx, lib/actions/password.ts, app/api/auth/password/route.ts, lib/user-status.ts (passwordChangedAt)
**Expected behavior:** Account page replaces the current password after verifying it. A wrong current password changes nothing. An account with no password shows that there is nothing to change. passwordChangedAt is stamped.
**Acceptance criteria:**
- [ ] Correct current + valid new → password changed, stamp updated
- [ ] Wrong current → refused, nothing changes
- [ ] OAuth-only account → informative message
**Test cases (later):**
- Normal: change → sign out → new password works, old fails
- Empty/whitespace/long: blank fields rejected; 1k-char new password handled
- Wrong types/emoji: unicode passwords round-trip
- SQLi: n/a (bcrypt compare)
- Auth/role: another user's password cannot be changed from this session; expired session → login redirect
- Double-submit/parallel: two rapid submits → one change, second fails on old password
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: change in tab A → tab B's next privileged action prompts re-auth (verify)
**UI checks:** alignment, spacing, states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** AUTH-02, ACC-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-14 · Email verification

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/(auth)/verify/[token]/page.tsx, lib/actions/email-verification.ts, lib/services/email-verification.ts, lib/auth.ts (hasPendingEmailVerification gate)
**Expected behavior:** A new password account can't sign in until the confirmation link is opened. The page says email is not configured when Resend is unset. Opening the link confirms the address; a second open says the link was already used.
**Acceptance criteria:**
- [ ] Unverified account cannot sign in
- [ ] Link confirms; second open shows already-used
- [ ] No Resend → clear message, no token leak
**Test cases (later):**
- Normal: register → blocked sign-in → open link → sign in works
- Empty/missing: blank token → 404-ish page; malformed token handled
- Wrong types/emoji: token with unusual chars rejected safely
- SQLi/XSS: token injection escaped
- Auth/role: verifying someone else's token (guessed) fails; OAuth accounts unaffected
- Double-submit/parallel: double-open → one success, one already-used
- External failure: Resend down at send time → soft error
- Data scale: many pending verifications pruned by expiry
- Refresh/back/two tabs: refresh after verify → already-used message
**UI checks:** alignment, spacing, states, light/dark, mobile widths, console errors.
**Depends on:** AUTH-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AUTH-15 · Demo mode lock and banner

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/demo-banner.tsx, lib/privacy.ts / actions guards, app/api/demo/reset/route.ts, instrumentation.ts (DEMO_MODE warning)
**Expected behavior:** DEMO_MODE=true turns the host into a shared playground: open registration, team deletion and account erasure are locked; a banner marks the host as demo; data resets daily via cron. Erasure/privacy actions refuse in demo mode.
**Acceptance criteria:**
- [ ] Banner shows only when DEMO_MODE=true
- [ ] Register/delete/erase are locked in demo mode, with clear messages
- [ ] Normal hosts (DEMO_MODE unset) unaffected
**Test cases (later):**
- Normal: demo banner visible; locks enforced
- Empty/missing: DEMO_MODE unset/false → no banner, no locks
- Wrong types: DEMO_MODE="TRUE" (case) — verify normalization
- SQLi/XSS: n/a
- Auth/role: even an owner can't delete the team on the demo host
- Parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: banner persistent across navigation
**UI checks:** banner alignment/spacing/wrapping at 360/768/1024/1440, light/dark contrast, dismiss behavior if any, console errors.
**Depends on:** DEVOPS-01, JOB-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ACC-01 · Account page and profile edit

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/account/page.tsx, components/profile-form.tsx, lib/actions/profile.ts
**Expected behavior:** /account shows profile (name, email, avatar), password section, 2FA, passkeys, data download, appearance, language, and the user's teams. Name/email editable; email change requires the current password; duplicate email refused.
**Acceptance criteria:**
- [ ] Name/email edits persist and reflect in the sidebar
- [ ] Duplicate email refused with a clear message
- [ ] Email change requires current password
**Test cases (later):**
- Normal: edit name → sidebar shows it after reload
- Empty/whitespace/long: blank name refused; whitespace-only refused; 300-char name handled
- Wrong types/emoji/non-English: emoji + Japanese name saved verbatim; invalid email rejected
- SQLi/XSS: `<script>` name escaped everywhere; `' OR 1=1` email safely rejected
- Auth/role: cannot edit another user's profile; expired session → login
- Double-submit/parallel: two tabs edit name → last write wins cleanly
- External failure: n/a
- Data scale: user with many teams lists them all
- Refresh/back/two tabs: changes persist across reload
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, states, keyboard nav, console errors.
**Depends on:** AUTH-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ACC-02 · Account data export

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/account/export/route.ts, components/privacy-settings.tsx, lib/services/privacy.ts
**Expected behavior:** "Download my data" returns a JSON file of everything Verk holds about the signed-in user — profile and sign-in methods, no secrets (no password hashes, key hashes, or 2FA secrets).
**Acceptance criteria:**
- [ ] JSON downloads with profile + sign-in methods
- [ ] No secret material in the payload
- [ ] Only own data (no other users' rows)
**Test cases (later):**
- Normal: download → valid JSON, matches schema
- Empty/missing: fresh user with no teams → minimal but valid JSON
- Wrong types: n/a
- SQLi/XSS: JSON served with correct content-type + no-store; filename safe
- Auth/role: signed-out → 401; cannot fetch another user's export
- Parallel: two downloads → both fine
- External failure: DB down → 500 with JSON error
- Data scale: user with 5k comments → export completes (streaming?)
- Refresh/back/two tabs: n/a
**UI checks:** download button states, light/dark, console errors.
**Depends on:** ACC-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ACC-03 · Account erasure

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/privacy-settings.tsx, lib/actions/privacy.ts, lib/services/privacy.ts, lib/privacy.ts
**Expected behavior:** Erase opens a password confirmation and stays disabled until a password is typed. Erasure removes identity: issues/comments stay as "Deleted user"; a sole owner must hand over or delete the team first. Refused in demo mode.
**Acceptance criteria:**
- [ ] Wrong password refused; correct password erases
- [ ] Content remains anonymized ("Deleted user")
- [ ] Sole-owner case blocked with a clear path (hand over or delete team)
**Test cases (later):**
- Normal: erase → account gone, old content shows Deleted user
- Empty/missing: empty password → button disabled/refused
- Wrong types/emoji: unicode password verified against hash
- SQLi/XSS: n/a
- Auth/role: OAuth-only account (no password) — verify defined behavior; demo mode refuses
- Double-submit/parallel: double-click → one erasure; two tabs → second gets signed-out redirect
- External failure: DB failure mid-erase → clear error, no partial identity loss (verify transaction)
- Data scale: user with 10k activities erases in acceptable time
- Refresh/back/two tabs: after erase, back button shows signed-out state
**UI checks:** confirmation dialog states, disabled until password, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ACC-01, AUTH-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### GAP-02 · Manage active sessions

**Priority:** P2 · **Status:** NOT STARTED** (BUILD gap — no implementation yet)**
**Files:** none yet (would touch app/account/page.tsx, a new component, lib/actions/profile.ts, prisma Session model)
**Expected behavior (to build):** The account page lists active sessions (device/browser hints, created/last-used, current one marked) with a per-session sign-out and a "sign out everywhere" action. Since sessions are JWT-based, this needs a server-side session table or a token-version check to actually revoke.
**Acceptance criteria:**
- [ ] Sessions listed with current session marked
- [ ] Revoke one session → that browser is signed out on next request
- [ ] Sign out everywhere → all other sessions dead, current stays
**Test cases (later):**
- Normal: two browsers → both listed; revoke one
- Empty/missing: single session → list shows only current
- Wrong types: user-agent strings with weird chars rendered safely
- SQLi/XSS: UA/user-agent HTML escaped
- Auth/role: cannot see or revoke another user's sessions
- Double-submit/parallel: revoke same session twice → idempotent
- External failure: DB down during revoke → clear error
- Data scale: 50 sessions listed cleanly
- Refresh/back/two tabs: revoked tab redirects to login on next action
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, states, keyboard nav, console errors.
**Depends on:** ACC-01, AUTH-02
**Suspected bugs:** N/A (unbuilt).
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-01 · Onboarding and first team

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/onboarding/page.tsx, components/onboarding-form.tsx, lib/actions/teams.ts, lib/services/teams.ts
**Expected behavior:** After registration a user lands on Create your team; submitting a name (and slug) creates the team with the creator as OWNER, seeds the five default workflow statuses, ensures a workspace, and redirects to the team's issues. Users who already belong to a team are sent straight to their issues list.
**Acceptance criteria:**
- [ ] New user → onboarding → team created → /t/[slug]/issues
- [ ] Creator is OWNER; default statuses exist
- [ ] Existing member visiting /onboarding is redirected
**Test cases (later):**
- Normal: create team "Acme" → slug acme, OWNER role, board usable
- Empty/whitespace/long: blank name rejected; whitespace-only rejected; 200-char name handled; slug collision gets a suffix or clear error
- Wrong types/emoji/non-English: emoji team name saved; CJK name slugified safely
- SQLi/XSS: `<script>` team name escaped app-wide; slug with `../` rejected
- Auth/role: signed-out /onboarding → login; DEMO_MODE doesn't block team creation by the demo user (verify intended)
- Double-submit/parallel: double-click → one team; two tabs same slug → one wins
- External failure: ensureWorkspaceForTeam failure is caught (layout catches) — verify onboarding path
- Data scale: user creating 10th team still works
- Refresh/back/two tabs: refresh after submit → redirected to issues (no duplicate)
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, states, keyboard nav, console errors.
**Depends on:** AUTH-01, DATA-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-02 · Team list, switcher, and go-links

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/t/page.tsx, app/t/go/page.tsx, components/app-sidebar.tsx (switcher), lib/rbac.ts (listUserTeams)
**Expected behavior:** /t redirects to the user's first team; the sidebar switcher lists every membership and switches teams. /t/go?to=new|mine|inbox|settings routes installed-app shortcuts and deep links to the right screen in the current team.
**Acceptance criteria:**
- [ ] /t → first team's issues; switcher changes team and persists
- [ ] Each go-link target lands on the right page
- [ ] User with zero teams → onboarding (not a crash)
**Test cases (later):**
- Normal: switch between two teams; URLs update
- Empty/missing: unknown ?to= value → sane fallback; user with no team → onboarding
- Wrong types: ?to= with URL-encoded junk → fallback, no crash
- SQLi/path traversal: `?to=../../admin` → ignored/fallback
- Auth/role: guest switcher lists only their teams; non-member slug → 404
- Parallel: rapid switching → no stale team data in the view
- External failure: DB blip → error boundary, retry works
- Data scale: 20 teams listed, searchable/scrollable
- Refresh/back/two tabs: back button returns to previous team; two tabs on different teams stay independent
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, switcher dropdown states, keyboard nav, console errors.
**Depends on:** AUTH-04, TEAM-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-03 · Roles and membership gate

**Priority:** P0 · **Status:** NOT STARTED
**Files:** lib/rbac.ts, lib/roles.ts, prisma/schema.prisma (Role enum), tests/unit/rbac.test.ts, all API routes (role checks)
**Expected behavior:** Four roles: OWNER (everything incl. delete), ADMIN (settings, members, keys, webhooks, automations), MEMBER (work issues), GUEST (read-only; writes refused everywhere; issue reads scoped to allowed projects). Role enforced server-side on every route and action, not just hidden in UI.
**Acceptance criteria:**
- [ ] Each role gets exactly its allowed actions; writes by GUEST → 403
- [ ] Role change applies on the next request
- [ ] Last-owner protections hold (can't demote/remove the last owner)
**Test cases (later):**
- Normal: member creates issue; guest reads list; admin opens settings
- Empty/missing: role missing on a membership → safe default, no crash
- Wrong types: crafted role strings in API bodies rejected by validators
- SQLi: role filter params safely parameterized
- Auth/role: cross-team role use refused (admin of team A ≠ admin of B); guest project-scope bypass attempts
- Parallel: role change while user acts → next request honors new role
- External failure: n/a
- Data scale: 100-member team role checks stay fast
- Refresh/back/two tabs: demoted user's open tab loses admin actions on next nav
**UI checks:** role badges, disabled controls per role, light/dark, keyboard nav, console errors.
**Depends on:** AUTH-04, DATA-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-04 · Team settings

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/page.tsx, components/team-settings-form.tsx, lib/actions/teams.ts, lib/services/teams.ts
**Expected behavior:** Admins edit name, slug, cycle duration/enable, estimate scale, GitHub repo + merge-completes, GitLab project, Slack workspace/channel, triage owner, privacy, parent team (sub-teams, auto-close parent, sub-issue inherit), SLA targets with business hours, timezone, audit retention, SCIM group roles.
**Acceptance criteria:**
- [ ] Each field saves and persists across reload
- [ ] Slug change redirects everywhere and doesn't break links (verify redirects)
- [ ] Non-admin sees read-only or no access
**Test cases (later):**
- Normal: change name+slug → URLs update, old bookmarks handled
- Empty/whitespace/long: blank name rejected; whitespace slug rejected; 200-char name handled; invalid slug chars rejected
- Wrong types/emoji/non-English: emoji name saved; CJK name OK; SLA hours negative/huge rejected
- SQLi/XSS: `<script>` in name escaped app-wide; settings reflected safely
- Auth/role: member cannot save; guest cannot open; cross-team refused
- Double-submit/parallel: two admins save different values → last write wins cleanly, both see result after reload
- External failure: Slack/GitLab validation endpoints down → save still succeeds for other fields
- Data scale: team with 10 sub-teams renders settings fine
- Refresh/back/two tabs: settings persist across refresh; slug change in tab A → tab B 404s then redirects
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, all field states, validation errors, keyboard nav, console errors.
**Depends on:** TEAM-03, SET-01, SET-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-05 · Delete team

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/team-settings-form.tsx (delete section), lib/actions/teams.ts, lib/services/teams.ts
**Expected behavior:** Owner-only deletion behind slug confirmation; cascades team data; blocked on demo hosts. The user returns to another team or onboarding afterward.
**Acceptance criteria:**
- [ ] Correct slug deletes; wrong slug refuses
- [ ] Non-owner refused; demo mode refuses
- [ ] After delete: sane redirect, no dangling sidebar entries
**Test cases (later):**
- Normal: create throwaway team → delete → gone
- Empty/missing: empty confirmation refused
- Wrong types: slug with case/whitespace variants — verify normalization intent
- SQLi/XSS: n/a (typed confirmation)
- Auth/role: admin cannot delete; another team unaffected
- Double-submit/parallel: double-click → one deletion, second no-ops
- External failure: DB error mid-cascade → clear error (verify transactionality)
- Data scale: team with 5k issues deletes in acceptable time
- Refresh/back/two tabs: back button after delete → 404/onboarding, no crash
**UI checks:** dangerous-action dialog states, confirmation input, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** TEAM-04, AUTH-15
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-06 · Team invites

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/(auth)/invite/[token]/page.tsx, lib/actions/teams.ts (invite create/revoke/accept), lib/email.ts, app/api/teams/[teamId]/members/route.ts
**Expected behavior:** Admins invite by email + role; Resend sends the link when configured, otherwise a copyable link is shown. Token hashed at rest, expires, single-use; revoke removes a pending invite; accept creates the membership and lands in the team.
**Acceptance criteria:**
- [ ] Invite → accept → member with the chosen role
- [ ] Expired/revoked/reused token refused with clear message
- [ ] No email configured → copyable link still works
**Test cases (later):**
- Normal: invite, open link, land in team as MEMBER
- Empty/whitespace/long: blank email rejected; 300-char email handled; whitespace trimmed
- Wrong types/emoji/non-English: invalid email rejected; role enum validated
- SQLi/XSS: token tampering refused; email with HTML escaped in the list
- Auth/role: already-a-member accept path defined; guest inviter refused; wrong-role escalation via tampered token refused
- Double-submit/parallel: accept twice → second says already used; invite same email twice → duplicate handling defined
- External failure: Resend down → invite persists, link shown
- Data scale: 100 pending invites listed
- Refresh/back/two tabs: refresh on accept page after success → sane message
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, pending list states, revoke confirm, keyboard nav, console errors.
**Depends on:** TEAM-03, TEAM-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-07 · Workspaces and workspace invites

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/w/[workspaceSlug]/page.tsx, app/(auth)/invite/workspace/[token]/page.tsx, components/workspace-forms.tsx, components/workspace-members.tsx, lib/actions/workspaces.ts, lib/services/workspaces.ts
**Expected behavior:** A workspace groups teams (auto-created for a team when missing). /w/[slug] lists teams and members; workspace invites are separate from team invites, with their own token flow, role, revoke, and copyable-link fallback.
**Acceptance criteria:**
- [ ] Workspace page lists teams + members
- [ ] Workspace invite accept adds the membership
- [ ] Team removal from workspace doesn't delete the team
**Test cases (later):**
- Normal: view workspace, invite, accept
- Empty/missing: user with no workspace → auto-ensure path; empty slug → 404
- Wrong types/emoji: workspace name with emoji/CJK saved
- SQLi/XSS: names escaped; slug traversal rejected
- Auth/role: non-member can't view; invite role tampering refused
- Double-submit/parallel: double accept → one membership
- External failure: n/a
- Data scale: workspace with 15 teams renders
- Refresh/back/two tabs: rename reflected after reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, invite list states, keyboard nav, console errors.
**Depends on:** TEAM-06, TEAM-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-08 · Members management and guest scope

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/members/page.tsx, components/members-settings.tsx, components/guest-access-settings.tsx, lib/actions/members.ts, lib/services/members.ts, lib/services/guest-scope.ts, app/api/teams/[teamId]/members/route.ts
**Expected behavior:** Admins list members, change roles, remove members, and scope guests to specific projects (Membership.guestProjectIds). Guest scoping is enforced on every issue read path (lists, search, SSE, export, demand). Removing a member revokes their API keys. The owner row stays owner; last-owner protection applies.
**Acceptance criteria:**
- [ ] Role change persists and applies on next request
- [ ] Guest with project scope sees only those projects' issues everywhere
- [ ] Remove member → access gone, keys revoked
**Test cases (later):**
- Normal: promote member to admin; scope a guest to one project
- Empty/missing: guest with empty scope sees the whole team (legacy behavior) — verify
- Wrong types: invalid role/project ids rejected by validators
- SQLi/XSS: member emails/names escaped; project id list parameterized
- Auth/role: member can't change roles; guest can't open settings; cross-team project id refused
- Double-submit/parallel: two role changes racing → deterministic final state
- External failure: n/a
- Data scale: 100-member team page renders; guest scope with 20 projects enforced in queries
- Refresh/back/two tabs: removed user's tab → 404 on next nav
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, role select states, remove confirm, guest scope picker, keyboard nav, console errors.
**Depends on:** TEAM-03, TEAM-06
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### TEAM-09 · Leave team

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/members-settings.tsx (leave control), lib/actions/members.ts, lib/services/members.ts
**Expected behavior:** A member can leave a team (slug-confirmed); their API keys for that team are revoked; the team URL becomes not-found for them; other members are unaffected. The last owner cannot leave (must hand over or delete).
**Acceptance criteria:**
- [ ] Member leaves → access gone, keys revoked
- [ ] Last owner blocked with a clear message
- [ ] Other members unaffected
**Test cases (later):**
- Normal: member leaves → redirected, team URL 404s
- Empty/missing: empty confirmation refused
- Wrong types: wrong slug refused
- SQLi/XSS: n/a
- Auth/role: sole owner blocked; admin who is sole owner blocked
- Double-submit/parallel: double-click → one leave
- External failure: DB error → clear message, membership intact (verify)
- Data scale: n/a
- Refresh/back/two tabs: back button after leave → 404/login, no crash
**UI checks:** leave control placement, confirmation dialog, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** TEAM-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-01 · Health check

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/api/health/route.ts
**Expected behavior:** GET /api/health runs `SELECT 1`; 200 with {ok, status, demo, latencyMs} when up; 503 with the error shape when down. Force-dynamic; ignores query strings; unauthenticated by design.
**Acceptance criteria:**
- [ ] 200 when DB up, 503 when down, recovers to 200
- [ ] Response shape matches; no auth required
- [ ] Works on both Neon and localhost drivers
**Test cases (later):**
- Normal: curl → 200 JSON
- Empty/missing: query string junk ignored
- Wrong types: n/a
- SQLi: none (parameterless)
- Auth/role: n/a (public)
- Parallel: 50 concurrent health checks → all fast, no pool exhaustion
- External failure: DB stopped → 503; restarted → 200 again
- Data scale: latencyMs meaningful under load
- Refresh: n/a
**UI checks:** Not UI-facing; verify monitoring integration if any.
**Depends on:** DATA-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-02 · API keys and key roles

**Priority:** P0 · **Status:** NOT STARTED
**Files:** components/api-keys-settings.tsx, app/t/[teamSlug]/settings/api-keys/page.tsx, lib/actions/api-keys.ts, lib/services/api-keys.ts, lib/api-auth.ts, tests/unit/api-key-roles.test.ts
**Expected behavior:** Admins create named keys (`verk_…`, shown once, stored hashed with a prefix); each key has a role (GUEST read-only, MEMBER default, ADMIN) that is capped by the creator's current role and dies with their membership. Last-used timestamp, revoke, audit entries.
**Acceptance criteria:**
- [ ] Key shown once; prefix listed afterward; revoke works
- [ ] Key role enforced; demoted creator's keys weaken instantly
- [ ] Creator removed → keys stop working
**Test cases (later):**
- Normal: create MEMBER key → call API → 200; revoke → 401
- Empty/whitespace/long: blank name rejected; long name handled; whitespace name trimmed
- Wrong types: invalid role rejected; key with wrong format refused
- SQLi/XSS: key name escaped; bearer parsing safe
- Auth/role: guest-created keys? (guest can't create); member can't create ADMIN keys; OAuth-app tokens inherit app role
- Double-submit/parallel: two creates → two distinct keys; revoke twice → idempotent
- External failure: n/a
- Data scale: 50 keys listed with prefixes
- Refresh/back/two tabs: created key visible after reload (masked)
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, show-once state, copy button, revoke confirm, keyboard nav, console errors.
**Depends on:** TEAM-03, SET-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-03 · REST API surface

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/** (~55 route files), lib/api-auth.ts, lib/rbac.ts, lib/validators/index.ts, tests/unit/api-auth-shape.test.ts, tests/unit/json-error.test.ts
**Expected behavior:** Bearer `verk_…` auth on every route; role checks per endpoint; JSON errors with correct status codes (400 validation, 401/403 auth, 404 missing, 409 conflict, 429 limited). Covers issues (CRUD, bulk, archive, comments, labels, relations, sub-issues, attachments, activity, presence, reactions, summary, similar, sync, subscription, links), cycles, projects (+updates), initiatives, labels, members, notifications, releases, statuses, views, webhooks, automations, drafts, search, pulls, insights, intake, email, sentry, export, graphql, audit, hooks, agent.
**Acceptance criteria:**
- [ ] Every route authenticates and authorizes before acting
- [ ] Validation errors return 400 with a JSON body; conflicts 409 with revision info
- [ ] Guests read-only everywhere; cross-team ids refused
**Test cases (later):**
- Normal: CRUD an issue end-to-end with a MEMBER key
- Empty/whitespace/long: blank/whitespace bodies rejected per route; oversized payloads rejected
- Wrong types/emoji/non-English: wrong field types rejected; unicode content accepted
- SQLi/XSS/path traversal: filter params parameterized; ids with quotes handled; file names sanitized
- Auth/role: no key → 401; GUEST key write → 403; team B's issue id under team A → 404
- Double-submit/parallel: clientMutationId replays return the original result; parallel updates → revision conflicts
- External failure: Blob/GitHub/Resend failures mapped to sane codes (502/503), never hang
- Data scale: list pagination stable at 10k issues
- Refresh: n/a
**UI checks:** Not UI-facing; Settings → API reference page renders the docs (see SET-06).
**Depends on:** API-02, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-01 · Create issue

**Priority:** P0 · **Status:** NOT STARTED
**Files:** components/create-issue-form.tsx, components/global-create-issue.tsx, components/similar-issues-hint.tsx, lib/actions/issues.ts, app/api/teams/[teamId]/issues/route.ts, lib/validators/index.ts, lib/offline/* (queue path)
**Expected behavior:** New issue (C key, sidebar, palette) opens a dialog with title, description, status, priority, estimate, assignee, labels, cycle, project, milestone, due date, attachments. Save assigns the next team number, records activity, notifies subscribers, and queues offline through the outbox. Similar-issue hints appear while typing; templates prefill the form.
**Acceptance criteria:**
- [ ] Title required; whitespace-only rejected
- [ ] Numbers are sequential per team; clientMutationId makes retries idempotent
- [ ] Guest cannot open the dialog; cross-team ids rejected
- [ ] Works offline and syncs on reconnect
**Test cases (later):**
- Normal: create with full fields → detail page opens with ACM-n
- Empty/whitespace/long: empty title blocked; 10k-char title; 200KB description handled
- Wrong types/emoji/non-English: emoji + Arabic title stored verbatim; estimate outside team scale rejected
- SQLi/XSS: `<img onerror>` in title renders escaped; `' OR 1=1` stored as text
- Auth/role: logged out → login; guest → no dialog; project/cycle from another team refused
- Double-submit/parallel: double-click Create → one issue; parallel creates → unique numbers
- External failure: attachment upload fails → issue still created; similar-issues timeout non-blocking
- New user vs lots of data: first issue in a new team; team at ACM-9999 keeps counting correctly
- Refresh/back/two tabs: refresh mid-dialog loses draft (verify acceptable); two tabs create → distinct numbers
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, dialog states, label/assignee pickers, estimate picker hidden when scale off, keyboard nav, console errors.
**Depends on:** ISSUE-10, ISSUE-16, ISSUE-19, OFFLINE-03, TEAM-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-02 · Issue detail and inline edit

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/issues/[issueNumber]/page.tsx, components/issue-editor.tsx, components/markdown-body.tsx, lib/actions/issues.ts, app/api/teams/[teamId]/issues/[issueId]/route.ts (PATCH)
**Expected behavior:** The issue page shows all fields with inline editing (title, description, status, priority, estimate, assignee, dates, cycle, project, labels), markdown-rendered description, and records activity for each change. PATCH routes {status, order} (≤2 keys) to reorderIssue; any other key set goes through generic updateIssue (which does not re-pair workflowStatusId — see AGENTS.md wire-shape note).
**Acceptance criteria:**
- [ ] Every field editable and persisted; activity rows written
- [ ] Revision conflicts (409) open the keep-mine dialog
- [ ] Restricted issue visible only to allowed viewers
**Test cases (later):**
- Normal: edit title/priority → saved, activity shows from → to
- Empty/whitespace/long: blank title refused; huge description renders without layout break
- Wrong types/emoji/non-English: markdown with CJK/emoji renders; invalid status transitions per workflow type
- SQLi/XSS: `<script>` in description sanitized by the markdown renderer; javascript: links stripped
- Auth/role: guest read-only; non-reader of a RESTRICTED issue → 404
- Double-submit/parallel: two tabs edit same field → 409 + conflict dialog on the loser
- External failure: save fails offline → queued in outbox
- New user vs lots of data: issue with 500 comments stays usable
- Refresh/back/two tabs: unsaved edit + refresh → lost (verify warning); back preserves list scroll
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, inline-edit states, save indicator, keyboard nav, console errors.
**Depends on:** ISSUE-01, ISSUE-13, ISSUE-20, OFFLINE-04
**Suspected bugs:** AGENTS.md documents the PATCH wire-shape trap: sending extra keys with a reorder payload routes to updateIssue and causes column drift — verify no client code adds keys to reorder bodies.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-03 · Issue list and display options

**Priority:** P0 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/issues/page.tsx, components/issues-list-client.tsx, components/issues-display-menu.tsx, components/issues-layout-toggle.tsx, lib/issue-query.ts, lib/list-display.ts, lib/board-prefs.ts
**Expected behavior:** Keyboard-driven list (J/K move, X select, S/P/A pickers, Enter open, Space peek). Display options — group by status/priority/assignee/project/cycle, sort by priority/newest/oldest/title — live in the URL and persist with saved views. Layout toggle switches list/board. Server result is kept for filtered views (offline cache no longer replaces filtered lists — prior fix).
**Acceptance criteria:**
- [ ] Grouping/sorting applies and survives URL share/reload
- [ ] Keyboard focus and range-select follow what's on screen
- [ ] Filters + grouping compose correctly
**Test cases (later):**
- Normal: group by assignee, sort by priority → correct buckets
- Empty/whitespace/long: unknown listGroup/listSort values fall back; very long titles truncate with tooltip
- Wrong types/emoji/non-English: emoji titles sort/group; CJK grouping headers render
- SQLi/XSS: URL params validated; titles escaped
- Auth/role: guest sees scoped list; logged out → login
- Double-submit/parallel: rapid grouping toggles → final state correct, no flicker loops
- External failure: API error → error state with retry
- New user vs lots of data: empty team shows the shared empty state; 10k issues paginate/virtualize acceptably
- Refresh/back/two tabs: back restores previous grouping; two tabs keep independent display prefs
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, hover/focus/selected states, sticky headers, keyboard nav, console errors.
**Depends on:** ISSUE-01, ISSUE-16, ISSUE-23
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-04 · Board drag and drop

**Priority:** P0 · **Status:** NOT STARTED
**Files:** components/board-view.tsx, components/board-display-menu.tsx, app/t/[teamSlug]/board/page.tsx, lib/board-columns.ts, lib/actions/issues.ts (reorderIssueLocal path)
**Expected behavior:** Columns come from workflow statuses (workflow-keyed identity via resolveIssueColumnKey). Drag moves issues within/across columns with bounded collision detection (off-board drops cancel), Escape-to-cancel (dragCancelledRef), self-drop no-op, KeyboardSensor (M pick up, arrows move, Enter/Space drop). Column key persists through sync acks via the op's top-level columnKey, never the payload.
**Acceptance criteria:**
- [ ] Drag within column reorders; across columns changes status
- [ ] Escape cancels; off-board drop cancels; self-drop no-op
- [ ] Offline drag queues and syncs with correct column
**Test cases (later):**
- Normal: drag issue Backlog → In Progress → status + position updated everywhere
- Empty/whitespace/long: empty column renders drop target; 100-issue column drags smoothly
- Wrong types: dropping an issue from another (filtered-out) set → refused/no-op
- SQLi/XSS: n/a (ids only)
- Auth/role: guest cannot drag (read-only board); cross-team drag impossible
- Double-submit/parallel: two users drag the same issue → last write wins with revision handling; no lost columns
- External failure: offline drag → outbox; sync conflict → parked for keep-mine dialog
- New user vs lots of data: new team board shows 5 default columns; 500-issue board stays performant
- Refresh/back/two tabs: refresh mid-drag → clean state; two tabs show converged positions after sync
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, drag handles, drop indicators, focus rings, keyboard DnD, console errors.
**Depends on:** ISSUE-01, SET-01, OFFLINE-03, ISSUE-03
**Suspected bugs:** Board DnD guards are documented in AGENTS.md and must survive refactors; the related wire-shape risk is listed under ISSUE-02.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-05 · Comments, threads, reactions

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-comments.tsx, components/reaction-bar.tsx, lib/services/comments.ts, app/api/teams/[teamId]/issues/[issueId]/comments/route.ts, app/api/teams/[teamId]/issues/[issueId]/reactions/route.ts, lib/comment-depth.ts
**Expected behavior:** Markdown comments on an issue with threaded replies (bounded depth), edit/delete by author (or admin), and emoji reactions (picker or pasted emoji, up to 20 distinct per comment). Comments notify subscribers and land in the inbox; they queue offline.
**Acceptance criteria:**
- [ ] Post/edit/delete persist; threads nest correctly within depth limit
- [ ] Reactions toggle per user; picker and paste-your-own both work
- [ ] Guest cannot comment; non-reader of restricted issue cannot see comments
**Test cases (later):**
- Normal: post comment → reply → react thumbs-up → counts update live
- Empty/whitespace/long: empty comment blocked; whitespace-only blocked; 50k-char comment renders; 100-reply thread hits depth cap with a clear continue-at path
- Wrong types/emoji/non-English: CJK + emoji + zalgo text render; invalid emoji refused gracefully
- SQLi/XSS: `<script>` and `[x](javascript:...)` in markdown sanitized; quotes handled
- Auth/role: guest write → 403; another user can't edit/delete your comment (admin can — verify intended)
- Double-submit/parallel: double-click Post → one comment (verify clientMutationId); two users react simultaneously → both counted
- External failure: offline comment → outbox queue with indicator; SSE down → appears on refresh
- New user vs lots of data: first comment on new issue; 500-comment issue paginates
- Refresh/back/two tabs: comment from tab A appears in tab B via SSE; delete in A removes in B
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, composer states, reaction bar, thread indentation, keyboard nav, console errors.
**Depends on:** ISSUE-02, INBOX-01, OFFLINE-03, ISSUE-26
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-06 · Sub-issues and parent

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-sub-issues.tsx, lib/sub-issues.ts, app/api/teams/[teamId]/issues/[issueId]/sub-issues/route.ts, lib/actions/issues.ts, prisma/schema.prisma (Issue.parentId)
**Expected behavior:** An issue has one parent, up to 8 levels deep; the parent shows a progress bar. Team settings can copy the parent's project, cycle and labels onto new sub-issues (subIssueInherit) and finish the parent when its last sub-issue is done (autoCloseParent). Create-sub-issue and set-parent both work from UI and API.
**Acceptance criteria:**
- [ ] Add/remove/reparent sub-issues; progress bar reflects done children
- [ ] 9th nesting level refused; loop (parenting an ancestor) refused
- [ ] Inherit and auto-close behave per team settings
**Test cases (later):**
- Normal: create child under ACM-1 → progress 0%; complete child → 100% and parent auto-closes when enabled
- Empty/missing: remove parent → child becomes top-level; empty list shows empty state
- Wrong types: non-issue id → 404; self as parent refused
- SQLi/XSS: n/a (ids); titles escaped
- Auth/role: guest cannot add children; cross-team child refused
- Double-submit/parallel: two users reparent simultaneously → one valid tree results
- External failure: offline sub-issue create → queued
- Data scale: parent with 50 children renders; deep tree at level 8 navigable
- Refresh/back/two tabs: reparent in A reflects in B after SSE
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, progress bar states, add-child form, keyboard nav, console errors.
**Depends on:** ISSUE-01, ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-07 · Relations and duplicates

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-relations.tsx, lib/relation-pairs.ts, app/api/teams/[teamId]/issues/[issueId]/relations/route.ts, .../relations/[relationId]/route.ts, tests/unit/relations-duplicates.test.ts
**Expected behavior:** Link issues with BLOCKS, BLOCKED_BY, RELATED, DUPLICATE. Blocking loops are rejected. Marking a duplicate cancels the duplicate and moves its watchers to the original. Both directions render on each issue.
**Acceptance criteria:**
- [ ] Add/remove relations; mirrored display on both issues
- [ ] Blocking loop refused; duplicate moves watchers and cancels the dupe
- [ ] Guest read-only
**Test cases (later):**
- Normal: ACM-2 BLOCKS ACM-1 → both pages show the link; remove works
- Empty/missing: relating to a nonexistent issue → 404; self-relation refused
- Wrong types: invalid relation type rejected by enum validation
- SQLi/XSS: n/a (ids)
- Auth/role: guest write refused; cross-team relation refused
- Double-submit/parallel: A blocks B while B blocks A → one succeeds, loop refused for the other
- External failure: offline relation → queued (verify coverage)
- Data scale: issue with 30 relations renders grouped
- Refresh/back/two tabs: duplicate marked in A → watcher moves visible in B
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, relation pickers, remove controls, keyboard nav, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-08 · Archive, restore, and purge

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/issues/[issueId]/archive/route.ts, lib/actions/issues.ts, lib/services/issues.ts (purgeArchivedIssues), JOB-01 (cron)
**Expected behavior:** Archive hides an issue from default views (visible under Issues → Archive with archived=true in API/MCP). Restore returns it. The daily cron permanently deletes issues archived more than 30 days ago and records IssueDeletion for sync reconciliation.
**Acceptance criteria:**
- [ ] Archive hides; archive filter shows it; restore returns it
- [ ] 30-day purge only touches archived issues past the window
- [ ] Offline clients learn about purges (IssueDeletion)
**Test cases (later):**
- Normal: archive ACM-16 → gone from list, visible in Archive; restore → back
- Empty/missing: archiving an already-archived issue → idempotent; restore a non-archived one → no-op or clear error
- Wrong types: invalid ids → 404
- SQLi/XSS: n/a
- Auth/role: guest cannot archive; member can (verify); cross-team refused
- Double-submit/parallel: archive+restore racing → deterministic final state
- External failure: purge cron with DB hiccup → next run recovers
- Data scale: archiving 500 issues in bulk; purge of 10k rows within cron budget
- Refresh/back/two tabs: archived issue's open tab shows archived state after SSE
**UI checks:** archive filter/menu entry, archived badge, restore control, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-02, ISSUE-09, JOB-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-09 · Bulk edit

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/issues/bulk/route.ts, components/issues-list-client.tsx (selection bar), tests/unit/archive-bulk.test.ts
**Expected behavior:** Tick rows (shift-click a range, `x` on the focused row) and apply status, priority, assignee, archive, restore, or delete to up to 200 issues at once. Selection bar shows the count; each result is reported.
**Acceptance criteria:**
- [ ] Selection with click/shift/x; bar shows count
- [ ] Bulk apply updates all selected; failures reported per item
- [ ] 201-issue selection refused with a clear message
**Test cases (later):**
- Normal: select 5 → set priority Low → all updated
- Empty/missing: zero selection → actions disabled; select-all on empty list no-op
- Wrong types: mixed valid/invalid ids → partial success reported precisely
- SQLi/XSS: n/a (ids); titles escaped in the bar
- Auth/role: guest cannot bulk edit; cross-team ids refused
- Double-submit/parallel: apply twice quickly → idempotent result; parallel bulk + single edit → revision conflicts surface
- External failure: mid-bulk DB error → partial results clearly reported (verify transaction scope)
- New user vs lots of data: 200-issue bulk on a 10k list completes; UI stays responsive
- Refresh/back/two tabs: selection cleared on refresh (verify); another user's changes arrive via SSE
**UI checks:** selection bar placement, checkboxes, sticky behavior, light/dark, 360/768/1024/1440, hover/selected states, keyboard selection, console errors.
**Depends on:** ISSUE-03, ISSUE-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-10 · Labels

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/labels-settings-forms.tsx, components/label-checklist.tsx, app/api/teams/[teamId]/labels/route.ts, app/api/teams/[teamId]/issues/[issueId]/labels/route.ts, lib/labels.ts, tests/unit/label-groups.test.ts
**Expected behavior:** Team labels have a name, color, and optional group; unique per team. The issue label checklist toggles labels; label changes queue offline and show in activity. Groups sort/filter the picker.
**Acceptance criteria:**
- [ ] CRUD labels; color and group persist
- [ ] Toggle labels on an issue; offline changes queue
- [ ] Duplicate name refused
**Test cases (later):**
- Normal: add "bug" (red), group "type" → assign to issue → activity row
- Empty/whitespace/long: blank name refused; whitespace trimmed; 100-char name handled; invalid color rejected
- Wrong types/emoji/non-English: emoji label name saved; CJK group name renders
- SQLi/XSS: `<script>` label name escaped in chips and pickers
- Auth/role: who can create labels (admin? verify intent); guest cannot toggle; cross-team label id refused
- Double-submit/parallel: create same label twice racing → one wins (unique), clear error for the other
- External failure: offline label toggle → queued; sync applies
- Data scale: 100 labels grouped render in picker; issue with 30 labels renders chips
- Refresh/back/two tabs: label added in A appears in B via SSE
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, color picker states, chip truncation, keyboard nav, console errors.
**Depends on:** ISSUE-02, OFFLINE-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-11 · Attachments

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-attachments.tsx, lib/services/attachments.ts, lib/attachment-files.ts, app/api/teams/[teamId]/issues/[issueId]/attachments/route.ts, tests/unit/attachments.test.ts
**Expected behavior:** Upload several files at once or drag them onto the issue; image thumbnails; per-file errors. Server checks 10 MB size, allowed types (png/jpeg/gif/webp/pdf/text/markdown/zip), that real bytes match the declared type (a script renamed .png is refused), 25 files per issue, and cleans file names; same-named files don't overwrite. Stored on Vercel Blob (BLOB_READ_WRITE_TOKEN). Guests can view but not upload; only the uploader or an admin can delete.
**Acceptance criteria:**
- [ ] Multi-upload with thumbnails and per-file errors
- [ ] Size/type/magic-byte/25-cap/SSRF-safe checks enforced server-side
- [ ] Guest view-only; delete only by uploader or admin
**Test cases (later):**
- Normal: upload 3 files → thumbnails, download links work
- Empty/missing: 0-byte file handled; missing token → config error message (not a crash)
- Wrong types: exe renamed .png refused by magic bytes; unsupported type refused; 26th file refused
- SQLi/XSS/path traversal: `../../etc/passwd` filename sanitized; HTML in filename escaped
- Auth/role: guest upload → 403; another user's attachment delete → 403 (member), allowed for admin
- Double-submit/parallel: same file twice → both stored distinctly; two uploads racing → distinct keys
- External failure: Blob down → clear per-file error, other files unaffected; upload timeout surfaced
- Data scale: 25 attachments render; large PDF downloads stream
- Refresh/back/two tabs: attachments list live-updates via SSE (verify)
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, drag-over states, progress, per-file error display, keyboard nav, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-12 · External issue links

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/issue-links.tsx, app/api/teams/[teamId]/issues/[issueId]/links/route.ts, prisma/schema.prisma (IssueLink)
**Expected behavior:** Attach URL links to an issue (kind, url, title, description), separate from git automation. Shown with favicon/title on the issue page; removable.
**Acceptance criteria:**
- [ ] Add/remove links; only http(s) URLs accepted
- [ ] Title auto/manual; escaped rendering
- [ ] Guest read-only
**Test cases (later):**
- Normal: add https://example.com → shows on issue; remove works
- Empty/whitespace/long: blank URL refused; 2k-char URL handled; whitespace trimmed
- Wrong types: `javascript:` / `data:` URLs refused; ftp refused
- SQLi/XSS: HTML in title escaped; url field validated
- Auth/role: guest write refused; cross-team issue refused
- Double-submit/parallel: add same link twice → duplicates allowed or refused (verify intent)
- External failure: n/a (no fetch on add — verify no server-side fetch)
- Data scale: 50 links render
- Refresh/back/two tabs: link added in A appears in B via SSE
**UI checks:** alignment, spacing, overflow (long URLs), light/dark, 360/768/1024/1440, link rows, remove control, keyboard nav, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-13 · Activity history

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-activity.tsx, app/api/teams/[teamId]/issues/[issueId]/activity/route.ts, lib/timeline.ts, prisma/schema.prisma (IssueActivity)
**Expected behavior:** Every field change writes an activity row (actor, field, from, to, timestamp). The issue page shows a merged timeline of activity and comments, newest/oldest per display.
**Acceptance criteria:**
- [ ] Each edit produces one activity row with from → to
- [ ] Timeline merges with comments in chronological order
- [ ] Guest can view activity
**Test cases (later):**
- Normal: change status → "Demo User changed status Todo → In Progress"
- Empty/missing: issue with no changes shows comments only
- Wrong types: value rendering for every field type (user ids → names, dates localized)
- SQLi/XSS: HTML in from/to values escaped
- Auth/role: deleted user shows "Deleted user" snapshot labels
- Double-submit/parallel: rapid edits → ordered rows, no duplicates
- External failure: activity write failure never blocks the edit itself
- Data scale: issue with 1k activity rows paginates
- Refresh/back/two tabs: new activity appears via SSE
**UI checks:** alignment, spacing, overflow (long values), light/dark, 360/768/1024/1440, timeline density, keyboard nav, console errors.
**Depends on:** ISSUE-02, ISSUE-05
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-14 · Issue subscriptions

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/issues/[issueId]/subscription/route.ts, lib/services/notifications.ts, components/issue-editor.tsx (subscribe switch)
**Expected behavior:** Watch/unwatch an issue; subscribers get inbox notifications (and emails when Resend is on) for comments, status changes, and mentions. Creator/assignee auto-subscribe (verify defaults).
**Acceptance criteria:**
- [ ] Toggle persists; badge/switch reflects state
- [ ] Notifications go to subscribers only
- [ ] Muted notification types are never created (see INBOX-02)
**Test cases (later):**
- Normal: subscribe → comment by another user → inbox row
- Empty/missing: unsubscribed user gets nothing; resubscribe works
- Wrong types: n/a
- SQLi/XSS: n/a
- Auth/role: guest cannot subscribe (verify); cross-team refused
- Double-submit/parallel: toggle twice fast → final state consistent
- External failure: notification write fails → subscription still saved
- Data scale: issue with 100 subscribers — fan-out sane
- Refresh/back/two tabs: state persists across tabs
**UI checks:** subscribe switch states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-02, INBOX-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-15 · Similar issues

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/similar-issues-hint.tsx, app/api/teams/[teamId]/issues/similar/route.ts, lib/similar-issues.ts
**Expected behavior:** While typing a new title, the form shows similar existing issues (token/keyword similarity) with links, to prevent duplicates. Also exposed via API (`GET /api/teams/{id}/issues/similar?title=`) and MCP `find_similar_issues`.
**Acceptance criteria:**
- [ ] Hints appear while typing; clicking opens the existing issue
- [ ] No hints for empty titles; debounce prevents spam
- [ ] API returns ranked results
**Test cases (later):**
- Normal: type an existing title → suggestion with link
- Empty/whitespace/long: whitespace-only → no hints; 2k-char title → no crash, sane results
- Wrong types/emoji/non-English: CJK/emoji titles match reasonably; transliteration not promised
- SQLi/XSS: title param parameterized; results escaped
- Auth/role: guest sees hints within their scope; cross-team results never leak
- Double-submit/parallel: rapid typing → debounced, no request storm
- External failure: similar endpoint slow → form still usable, hints silently skipped
- Data scale: 10k issues — similarity query uses index, responds fast
- Refresh/back/two tabs: n/a
**UI checks:** hint placement in dialog, overflow with long titles, light/dark, mobile widths, keyboard access, console errors.
**Depends on:** ISSUE-01, ISSUE-25
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-16 · Advanced filters

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/filter-builder.tsx, components/issue-filters-form.tsx, lib/issue-filter.ts, lib/issue-filter-edit.ts, tests/unit/issue-filter.test.ts, tests/unit/issue-filter-edit.test.ts
**Expected behavior:** Builder with nested all/any groups over 20 fields (status, priority, assignee, labels, dates like "due in the next 7 days", blocked, has sub-issues, etc.). Apply puts the filter in the URL; the same filter JSON works in the API (`?filter=`) and MCP `list_issues`. Editing a filter from a view updates it in place.
**Acceptance criteria:**
- [ ] Nested groups evaluate correctly (all vs any)
- [ ] URL round-trips; API accepts the same JSON
- [ ] Invalid filters rejected with readable errors
**Test cases (later):**
- Normal: status=Done AND priority=High → only matching issues
- Empty/whitespace/long: empty filter → all issues; deeply nested (20 levels) handled; huge filter JSON refused
- Wrong types: filter with wrong value types → 400 with a clear message
- SQLi/XSS: filter values parameterized; operator strings whitelisted
- Auth/role: guest filters still respect project scope
- Double-submit/parallel: rapid apply clicks → last filter wins, no dup requests
- External failure: n/a
- Data scale: filter on 10k issues uses indexes; result pagination stable
- Refresh/back/two tabs: back restores previous filter; shared URL applies same view
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, builder rows, group nesting, select states, keyboard nav, console errors.
**Depends on:** ISSUE-03, ISSUE-25
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-17 · Saved views

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/views-settings-forms.tsx, app/api/teams/[teamId]/views/route.ts, .../views/[viewId]/route.ts, lib/actions/views.ts, lib/services/views.ts, app/t/[teamSlug]/settings/views/page.tsx
**Expected behavior:** Save the current filter+layout as a named view; pin to the sidebar; private (only owner) or shared (whole team). Edit, delete, pin/unpin from Settings → Views.
**Acceptance criteria:**
- [ ] Create/edit/delete/pin work; private views hidden from others
- [ ] View applies filter+layout when opened
- [ ] Guest sees shared views only (verify scope enforcement)
**Test cases (later):**
- Normal: save filtered list as "My bugs" → appears pinned → applies on open
- Empty/whitespace/long: blank name refused; 200-char name handled
- Wrong types: invalid filterJson in API → 400
- SQLi/XSS: view name escaped; filter JSON validated
- Auth/role: private view of another user invisible; guest access per shared flag
- Double-submit/parallel: two creates with the same name → both allowed (verify uniqueness policy)
- External failure: n/a
- Data scale: 50 views in settings; sidebar shows pinned subset
- Refresh/back/two tabs: pin in A reflects in B after nav
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, pin toggles, empty state, keyboard nav, console errors.
**Depends on:** ISSUE-16, ISSUE-24
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-18 · Drafts

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/drafts-list.tsx, app/t/[teamSlug]/drafts/page.tsx, app/api/teams/[teamId]/drafts/route.ts, lib/actions/drafts.ts, lib/drafts.ts
**Expected behavior:** "Save draft" in the New issue form keeps an unfinished issue (all create-form fields) in Drafts (sidebar). Resume reopens the form prefilled; "Create issue" publishes through normal validation and removes the draft. Private to the author, max 50 per user per team. Offline, Save draft queues and syncs on reconnect.
**Acceptance criteria:**
- [ ] Save/resume/delete/publish work; published draft removed
- [ ] Drafts private per author; 51st refused
- [ ] Offline save queues
**Test cases (later):**
- Normal: save draft → listed → resume → prefilled → publish → issue created
- Empty/whitespace/long: draft with empty title saved (allowed? verify) or refused consistently; huge fields stored
- Wrong types/emoji/non-English: emoji/CJK in draft fields round-trip through JSON
- SQLi/XSS: draft content escaped when listed; fields re-validated on publish
- Auth/role: another user cannot see or resume your drafts; guest has no drafts (verify)
- Double-submit/parallel: save twice quickly → one draft updated, not duplicated (upsert per form session — verify)
- External failure: offline save → queued, appears after reconnect
- Data scale: 50 drafts listed; publish the oldest fine
- Refresh/back/two tabs: draft saved in A visible in B after reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, drafts list rows, resume/publish/delete controls, empty state, keyboard nav, console errors.
**Depends on:** ISSUE-01, OFFLINE-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-19 · Issue templates

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/templates-settings-forms.tsx, app/t/[teamSlug]/settings/templates/page.tsx, prisma/schema.prisma (IssueTemplate)
**Expected behavior:** Admins define templates (name, title, description, priority, estimate, label). The New issue form offers templates and prefills those fields.
**Acceptance criteria:**
- [ ] CRUD templates; offered in the create form
- [ ] Prefill applies all template fields
- [ ] Deleting a template doesn't affect created issues
**Test cases (later):**
- Normal: create "Bug report" template → new issue prefilled
- Empty/whitespace/long: blank name/title validation consistent; long description prefilled
- Wrong types: invalid priority/estimate rejected
- SQLi/XSS: template description rendered safely in the form
- Auth/role: only admins manage templates (verify); members can use them
- Double-submit/parallel: double-save → one template (verify id update path)
- External failure: n/a
- Data scale: 30 templates in the picker
- Refresh/back/two tabs: template list refreshes for another admin
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, template picker in dialog, empty state, keyboard nav, console errors.
**Depends on:** ISSUE-01, TEAM-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-20 · Visibility and restricted readers

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/issue-viewers.tsx, lib/privacy.ts, lib/services/guest-scope.ts, prisma/schema.prisma (IssueVisibility, IssueReader), tests/unit/rbac.test.ts
**Expected behavior:** An issue is TEAM (default) or RESTRICTED; restricted issues are visible only to the creator, assignee, explicit readers, and admins. Extra readers are managed on the issue page. Guest project scoping composes with this.
**Acceptance criteria:**
- [ ] Toggle TEAM/RESTRICTED persists; readers can be added/removed
- [ ] Non-readers get 404 on direct URL and never see it in lists/search/export
- [ ] Admin sees everything
**Test cases (later):**
- Normal: restrict ACM-1, add Alex as reader → Alex sees it, others don't
- Empty/missing: RESTRICTED with zero readers → creator/assignee/admin still see it
- Wrong types: invalid reader ids → 404
- SQLi/XSS: n/a (ids)
- Auth/role: guest never sees restricted unless a reader; cross-team reader refused; demoted admin loses visibility
- Double-submit/parallel: toggle + reader add racing → consistent state
- External failure: n/a
- Data scale: 100 restricted issues among 10k — list queries stay fast (index use)
- Refresh/back/two tabs: restriction applied in A → B's open issue page 404s on next nav
**UI checks:** visibility toggle, readers picker, locked badge, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** ISSUE-02, TEAM-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-21 · Required fields per status

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/required-fields.ts, components/workflow-settings-forms.tsx, lib/services/workflow.ts, prisma/schema.prisma (WorkflowStatus.requiredFields)
**Expected behavior:** A workflow status can require field keys (e.g. assignee) before an issue may enter it; blocked moves show "Required before this status: assignee" and the status stays unchanged.
**Acceptance criteria:**
- [ ] Configured requirement blocks the transition with a readable message
- [ ] Only the entering status's requirements apply
- [ ] Applies from UI, API, and MCP alike
**Test cases (later):**
- Normal: require assignee on Done → unassigned issue blocked; assign → allowed
- Empty/missing: empty requiredFields → no blocking; clearing a requirement unblocks
- Wrong types: unknown field key in config → ignored or clear error (verify)
- SQLi/XSS: message includes field names only, escaped
- Auth/role: automation bypass? (verify automations respect or bypass intentionally)
- Double-submit/parallel: two moves racing → one blocked message, one success max
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: requirement added in A → B's move attempt blocked
**UI checks:** settings checkboxes per status, blocked-move error toast, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** SET-01, ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-22 · Presence

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/issues/[issueId]/presence/route.ts, lib/services/presence.ts, components/issue-viewers.tsx, prisma/schema.prisma (IssuePresence), tests/unit/presence.test.ts
**Expected behavior:** The issue page heartbeats presence (IssuePresence seenAt); "Also viewing" avatars show other current viewers, excluding yourself, expiring after a window.
**Acceptance criteria:**
- [ ] Two users on the same issue see each other's avatar
- [ ] Self is hidden; stale viewers expire
- [ ] Restricted-issue readers only
**Test cases (later):**
- Normal: two browsers → both see "also viewing"
- Empty/missing: solo viewer → nothing shown; closed tab → expires after window
- Wrong types: n/a
- SQLi/XSS: n/a (user ids); names escaped in tooltips
- Auth/role: guest presence shown? (verify); non-reader never appears on a restricted issue
- Double-submit/parallel: many tabs same user → one avatar
- External failure: presence write fails → page unaffected
- Data scale: 20 viewers → avatar stack caps with +N
- Refresh/back/two tabs: covered above
**UI checks:** avatar stack, tooltip names, light/dark contrast, mobile widths, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-23 · Command palette and shortcuts

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/app/command-palette.tsx, components/app/keyboard-shell.tsx, components/app/shortcut-help.tsx, components/app/quick-picker.tsx, components/app/issue-peek.tsx, lib/shortcuts/registry.ts, tests/unit/shortcuts.test.ts, tests/e2e/keyboard.spec.ts
**Expected behavior:** ⌘K opens the palette: search, go-to commands, create issue, theme actions. G-then-letter navigation (G then S = Settings), `?` lists every shortcut. J/K list focus, X select, S/P/A pickers, Space peek, Enter open. Shortcuts are suppressed inside inputs.
**Acceptance criteria:**
- [ ] Palette opens/closes with keyboard; every command works
- [ ] Shortcuts don't fire while typing in fields
- [ ] Help overlay lists all shortcuts accurately
**Test cases (later):**
- Normal: ⌘K → type → jump to issue; G then I → inbox
- Empty/whitespace/long: empty palette query shows defaults; very long query → no crash
- Wrong types/emoji/non-English: IME composition doesn't trigger shortcuts (verify); CJK search works
- SQLi/XSS: query echoed escaped in results
- Auth/role: palette hides admin-only commands for members/guests
- Double-submit/parallel: rapid Escape/⌘K toggling → no stuck overlay
- External failure: search backend slow → palette shows loading, not blank
- New user vs lots of data: new team palette works; 10k-issue search results capped
- Refresh/back/two tabs: Escape closes; state not persisted (verify expected)
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, overlay + modal states, focus trap, keyboard nav, console errors.
**Depends on:** ISSUE-25, ISSUE-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-24 · Favorites

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/favorite-button.tsx, lib/actions/favorites.ts, lib/services/favorites.ts, components/app-sidebar.tsx, prisma/schema.prisma (Favorite)
**Expected behavior:** Star an issue, project, cycle, doc, view, or initiative; it appears in the sidebar Favorites where items can be reordered and grouped into folders. Per user per team.
**Acceptance criteria:**
- [ ] Star/unstar from the item and sidebar; ordering persists
- [ ] Folders group favorites; rename/delete folder works (verify UI)
- [ ] Favorites are private per user
**Test cases (later):**
- Normal: star ACM-1 → sidebar entry → drag to reorder → persists
- Empty/missing: no favorites → section hidden or empty state; unstar removes
- Wrong types/emoji/non-English: emoji folder name saved; CJK labels render
- SQLi/XSS: folder name escaped
- Auth/role: another user's favorites invisible; deleted target's favorite pruned or shown gracefully (verify)
- Double-submit/parallel: star twice → one row (unique constraint)
- External failure: n/a
- Data scale: 50 favorites + 10 folders render; reorder smooth
- Refresh/back/two tabs: reorder in A → B reflects after nav (verify SSE or reload)
**UI checks:** star button states, sidebar section, drag handles, folder rows, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** TEAM-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-25 · Global search

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/search.ts, app/api/teams/[teamId]/search/route.ts, components/app/command-palette.tsx
**Expected behavior:** Search finds issues (title, description, comments), projects, initiatives, docs, customers, cycles, and people. Every word must match; "quotes" match a phrase; -word excludes; ENG-12 or #12 jumps to an issue. Operators narrow: assignee:me, creator:, status:, priority:, label:, project:, cycle:current, type:doc. Results rank by title match, then body, then recency.
**Acceptance criteria:**
- [ ] All operators behave as documented
- [ ] Guest scope respected in results
- [ ] Issue-number jump works with team key
**Test cases (later):**
- Normal: `Neon` → matching issues; `ACM-12` → jump; `assignee:me status:todo`
- Empty/whitespace/long: empty query → defaults; whitespace-only → treated as empty; 500-char query handled
- Wrong types/emoji/non-English: CJK/emoji search works; diacritics behavior verified
- SQLi/XSS: query parameterized; results escaped; `type:` whitelisted
- Auth/role: guest never sees out-of-scope items; private views/docs excluded
- Double-submit/parallel: debounced typing → no stale results overwrite newer
- External failure: DB slow → loading state, no crash
- Data scale: 10k issues search with indexes stays fast
- Refresh/back/two tabs: n/a
**UI checks:** result grouping, highlight, overflow of long titles, light/dark, mobile widths, keyboard results nav, console errors.
**Depends on:** TEAM-03, ISSUE-23
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-26 · Live updates (SSE)

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/events/route.ts, components/live-issue-refresh.tsx, lib/services/surface.ts
**Expected behavior:** Server-sent events stream issue changes to open tabs with heartbeat, resume via Last-Event-ID, guest scoping, and pausing when the tab is hidden. Reconnects are automatic.
**Acceptance criteria:**
- [ ] Edits appear in other open tabs without reload
- [ ] Hidden tab pauses; visible resumes; missed events replayed via Last-Event-ID
- [ ] Guest receives only in-scope events
**Test cases (later):**
- Normal: two tabs, edit in one → other updates
- Empty/missing: tab hidden long → resumes without duplication; zero events → heartbeat keeps connection
- Wrong types: malformed Last-Event-ID → safe restart
- SQLi/XSS: event payloads escaped by React rendering; ids validated
- Auth/role: revoked membership → stream closes; guest sees only scoped events (verify filter server-side)
- Double-submit/parallel: many tabs → one stream each, DB load sane
- External failure: proxy times out → auto-reconnect with backoff; DB down → stream errors, client retries
- Data scale: 50 concurrent listeners fine; event for 10k-issue team is targeted
- Refresh/back/two tabs: covered
**UI checks:** subtle update indicators, no flicker on refresh, console shows no repeated error spam.
**Depends on:** ISSUE-02, TEAM-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-27 · Triage queue

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/triage/page.tsx, lib/triage.ts, components/triage-suggest.tsx
**Expected behavior:** Triage lists unassigned backlog issues (triageAt scheduling); accept assigns to you and starts; snooze hides for a period then returns. Intake sources (email, ask link, Sentry, Slack) land here.
**Acceptance criteria:**
- [ ] Queue lists unassigned backlog issues in order; accept/snooze work
- [ ] Snoozed issues return after their window
- [ ] Guest read-only
**Test cases (later):**
- Normal: accept ACM-14 → assigned + In Progress; snooze 1h → hidden → returns
- Empty/missing: empty queue → empty state with guidance
- Wrong types: invalid snooze values refused
- SQLi/XSS: titles escaped
- Auth/role: guest cannot accept; cross-team invisible
- Double-submit/parallel: two users accept same issue → one wins (verify compare-and-set), other sees updated state
- External failure: SSE down → manual refresh still correct
- Data scale: 500-item queue paginates
- Refresh/back/two tabs: accepted in A disappears from B via SSE
**UI checks:** queue list, accept/snooze buttons, empty state, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** ISSUE-02, ISSUE-28
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-28 · Triage rules and AI suggestions

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/triage-rules-form.tsx, components/triage-suggest.tsx, lib/triage.ts, lib/ai.ts, app/t/[teamSlug]/triage/page.tsx, prisma/schema.prisma (TriageRule)
**Expected behavior:** Ordered rules (title contains, priority, label match) set status, priority, assignee, or add a label; auto-apply when triageAutoApply is on. The Suggest button offers status/priority/labels/assignee from AI (AI_API_KEY) or a keyword fallback. Rules apply on intake/creation paths.
**Acceptance criteria:**
- [ ] Rules CRUD + ordering; matches apply the configured actions
- [ ] Suggest returns values without applying them until accepted
- [ ] Fallback works without AI_API_KEY
**Test cases (later):**
- Normal: rule "title contains shipcheck → priority High" → new matching issue gets High (auto-apply on)
- Empty/whitespace/long: blank titleContains matches nothing (verify); 1k-char rule value handled
- Wrong types/emoji/non-English: CJK/emoji in rules match correctly; invalid enum values rejected
- SQLi/XSS: rule values parameterized; suggestions escaped
- Auth/role: only admins manage rules; suggest available to members
- Double-submit/parallel: two matching rules → documented precedence (position order)
- External failure: AI timeout → fallback suggestion, UI not blocked; rate-limited → message
- Data scale: 50 rules evaluated per intake efficiently
- Refresh/back/two tabs: rule added in A applies to B's next intake
**UI checks:** rules form, ordering controls, suggest popover, apply states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-27, TEAM-04, AI-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-29 · SLA targets

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/sla.ts, components/team-settings-form.tsx (SLA section), tests/unit/sla.test.ts, prisma/schema.prisma (Team.sla*)
**Expected behavior:** Per-priority hour targets with business-hours window (timezone, start/end hour, weekdays). SLA state is computed from issue timestamps (triageAt/startedAt) and surfaces on issues (breach indicators) per the configured policy.
**Acceptance criteria:**
- [ ] Targets persist per priority; business hours respected in computation
- [ ] Clearing a target removes the SLA for that priority
- [ ] Computation handles edge hours (0-24, DST)
**Test cases (later):**
- Normal: HIGH 8h → high-priority issue shows due-by/breach state accordingly
- Empty/missing: no targets → no SLA UI; clearing works
- Wrong types: negative/huge hours rejected; endHour < startHour handled or refused
- SQLi/XSS: n/a (numeric config)
- Auth/role: only admins edit; all members see indicators
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: SLA computed across 10k issues in list without N+1
- Refresh/back/two tabs: settings persist; indicators update via SSE
**UI checks:** settings inputs, SLA badges on issues, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** TEAM-04, ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-30 · Git branch and PR status

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/issue-branch.tsx, lib/github.ts, lib/github-pulls.ts, lib/services/git-status.ts, app/api/teams/[teamId]/pulls/route.ts, tests/unit/github-pulls.test.ts
**Expected behavior:** With a team GitHub repo set, the issue page shows the branch name (copyable) and, with GITHUB_TOKEN, the open pull requests for that branch; links recorded via the webhook render as PR links with check/deploy metadata when present.
**Acceptance criteria:**
- [ ] Branch name derives from the team key + number
- [ ] PR list appears only with token configured
- [ ] No repo configured → section hidden
**Test cases (later):**
- Normal: repo set → branch `acme/ACM-12-…` shown; open PRs listed
- Empty/missing: no repo → hidden; no token → branch only
- Wrong types: repo string with odd characters sanitized for API calls
- SQLi/XSS: PR titles escaped; URLs validated https
- Auth/role: guests see? (verify); token never exposed client-side
- Double-submit/parallel: n/a
- External failure: GitHub API down/rate-limited → section degrades silently
- Data scale: branch with 10 PRs renders
- Refresh/back/two tabs: PR status refreshes on navigation
**UI checks:** branch row, copy button, PR list, link styling, light/dark, mobile widths, console errors.
**Depends on:** TEAM-04, INT-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ISSUE-31 · Status-change rules

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/services/status-rules.ts, app/t/[teamSlug]/triage/page.tsx (rules UI), prisma/schema.prisma (StatusRule)
**Expected behavior:** When an issue enters a status, rules can set assignee, add a label, set priority, set cycle, and post a comment. Rules are ordered and scoped to fromStatus. Applied on transitions from UI, API, and automations (verify interplay).
**Acceptance criteria:**
- [ ] Entering a status applies its rules exactly once
- [ ] Rule CRUD works with a remove control per row
- [ ] Failures in one rule don't block the transition
**Test cases (later):**
- Normal: rule on Todo → set assignee Alex + add label; move issue to Todo → applied
- Empty/missing: no rules → no-op; removing a rule stops application
- Wrong types: invalid label/assignee ids → rule skipped with log
- SQLi/XSS: comment body escaped; ids parameterized
- Auth/role: admins manage rules; applied regardless of who moves (verify intent)
- Double-submit/parallel: rapid transitions → rules fire once per entry (no duplicates)
- External failure: rule application error logged, transition succeeds
- Data scale: 20 rules on one status evaluated in order
- Refresh/back/two tabs: rule visible/auditable after change
**UI checks:** rules rows on triage, remove controls, form states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-27, SET-01
**Suspected bugs:** Prior report noted the status-rule row lacked a remove control and one was added — verify it still exists after later refactors.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INBOX-01 · Inbox

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/inbox/page.tsx, app/api/teams/[teamId]/notifications/route.ts, .../notifications/[notificationId]/route.ts, lib/actions/notifications.ts, lib/services/notifications.ts, components/app-sidebar.tsx (badge)
**Expected behavior:** The inbox lists notifications (assigned, commented, status changed, mentioned, subscribed) with unread badge; mark read (single or all), snooze with a return time; snoozed items reappear when due.
**Acceptance criteria:**
- [ ] Badge count matches unread, unsnoozed notifications
- [ ] Mark read/snooze persist and update the badge
- [ ] Muted types never create rows
**Test cases (later):**
- Normal: mention → inbox row → mark read → badge decrements; snooze 1h → hidden → returns
- Empty/missing: empty inbox → empty state; all read → badge gone
- Wrong types: invalid notification id → 404; snooze past date handled
- SQLi/XSS: notification titles/bodies escaped
- Auth/role: only your own notifications; guest inbox works for what they receive
- Double-submit/parallel: mark-read twice → idempotent; two tabs → counts converge
- External failure: notification write fails → the triggering action still succeeds
- Data scale: 1k notifications paginate; badge count query indexed
- Refresh/back/two tabs: read in A → badge updates in B via SSE/reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, unread styling, snooze menu, keyboard nav, console errors.
**Depends on:** ISSUE-14, ISSUE-26
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INBOX-02 · Notification preferences

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/notification-settings.tsx, app/t/[teamSlug]/settings/notifications/page.tsx, lib/notification-prefs.ts, prisma/schema.prisma (NotificationPreference)
**Expected behavior:** Per-user mute toggles per notification type. Muted types are never created, on any team (one row per user).
**Acceptance criteria:**
- [ ] Toggles persist; muted types stop arriving everywhere
- [ ] Defaults: nothing muted without a row
- [ ] Changes apply to future events immediately
**Test cases (later):**
- Normal: mute "assigned" → next assignment creates no row
- Empty/missing: fresh user → all types on; unmuting resumes
- Wrong types: API accepts only known NotificationType values
- SQLi/XSS: n/a
- Auth/role: only your own prefs editable
- Double-submit/parallel: rapid toggles → final state correct
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: persists across devices after reload
**UI checks:** toggle rows, labels, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** INBOX-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INBOX-03 · Email notifications

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/email.ts, lib/actions/notifications.ts, tests/unit/email.test.ts, .env.example (RESEND_API_KEY, EMAIL_FROM)
**Expected behavior:** Comment and assignment notices send email via Resend when configured; skipped silently when the key is unset. Inbox rows are created regardless.
**Acceptance criteria:**
- [ ] With Resend: email arrives for comment/assignment events
- [ ] Without key: no errors, inbox unaffected
- [ ] Muted types send no email either
**Test cases (later):**
- Normal: comment → inbox row + email
- Empty/missing: unset key → skip, zero errors in logs
- Wrong types/emoji/non-English: email subjects with emoji/CJK encode correctly (RFC 2047)
- SQLi/XSS: email bodies escaped/plain-text safe; names with HTML don't inject
- Auth/role: emails only to the intended recipient
- Double-submit/parallel: one event → one email (no dupes on retries)
- External failure: Resend 500/timeouts → soft fail, inbox still written; rate limits respected
- Data scale: mention in a 100-subscriber thread → batched/sane volume
- Refresh/back/two tabs: n/a
**UI checks:** Not UI-facing; verify via mailbox and logs.
**Depends on:** INBOX-01, INBOX-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-01 · Workflow status editor

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/workflow-editor.tsx, components/workflow-settings-forms.tsx, app/t/[teamSlug]/settings/workflow/page.tsx, lib/workflow.ts, lib/services/workflow.ts, app/api/teams/[teamId]/statuses/route.ts, .../statuses/[statusId]/route.ts, tests/unit/board-columns.test.ts
**Expected behavior:** Add custom statuses (e.g. "In review"), recolor, rename, reorder within a type, and delete one by moving its issues to another status of the same type. Every issue always has a workflow status; coarse status follows the status's type. Board columns derive from these statuses.
**Acceptance criteria:**
- [ ] CRUD + reorder statuses; colors persist
- [ ] Delete moves issues to a chosen same-type status; counts shown per status
- [ ] Board reflects the new columns immediately
**Test cases (later):**
- Normal: add "In review" (started type) → appears as board column → drag issue in
- Empty/whitespace/long: blank name refused; duplicate key auto-suffixed or refused; long name truncates in column header
- Wrong types/emoji/non-English: emoji/CJK status names render; invalid color rejected
- SQLi/XSS: status names escaped everywhere (board, chips, API)
- Auth/role: admins only; member/guest refused; cross-team refused
- Double-submit/parallel: two admins reorder simultaneously → consistent final order (verify positions)
- External failure: n/a
- Data scale: 20 statuses render on board and settings
- Refresh/back/two tabs: new status appears in other tabs via SSE/reload
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, color picker, drag reorder, delete dialog with move target, counts, keyboard nav, console errors.
**Depends on:** TEAM-03, ISSUE-04
**Suspected bugs:** Prior report fixed status counts reading 0 for seeded issues — verify counts still read correctly after the workflow backfill migrations.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-02 · Automations

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/automations-settings.tsx, app/t/[teamSlug]/settings/automations/page.tsx, app/api/teams/[teamId]/automations/route.ts, .../automations/[automationId]/route.ts, lib/automations.ts, lib/actions/automations.ts, lib/services/automations.ts, tests/unit/automations.test.ts, MCP list_automations
**Expected behavior:** "When trigger and conditions, do up to five actions." Triggers: issue created, status changed, assigned, priority changed, label added. Conditions use the saved-view filter engine. Actions: set status/priority/assignee/cycle/project, add/remove label, comment, notify. Actions apply straight to the DB so an automation never triggers another; a failing rule is skipped and logged, never blocking the edit; max 50 per team; create/toggle/delete audited.
**Acceptance criteria:**
- [ ] Rules CRUD + enable toggle; trigger fires and actions apply
- [ ] No recursion (automation never triggers another)
- [ ] Failures isolated; audit entries written
**Test cases (later):**
- Normal: "created + label bug → set priority High" → new issue with bug label becomes High
- Empty/whitespace/long: rule with no actions refused; 50-rule cap enforced on 51st
- Wrong types: invalid trigger/action enums → 400; conditions filter validated
- SQLi/XSS: comment action body escaped; conditions parameterized
- Auth/role: admins only for manage; runCount/lastRunAt visible
- Double-submit/parallel: two matching rules → both apply in position order, deterministically
- External failure: notify action with Slack down → skipped+logged, other actions apply
- Data scale: 50 rules on a busy team — evaluation stays fast (indexed trigger lookup)
- Refresh/back/two tabs: toggle in A applies to B's next matching event
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, rule builder rows, enable switch, run stats, empty state, keyboard nav, console errors.
**Depends on:** ISSUE-16, SET-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-03 · Audit log, export, retention

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/audit/page.tsx, app/api/teams/[teamId]/audit/route.ts, .../audit/export/route.ts, lib/audit.ts, lib/services/audit.ts, lib/actions/retention.ts, prisma/schema.prisma (AuditLog)
**Expected behavior:** Records who changed a member's role, removed a member, sent/revoked an invite, created/revoked an API key, created/deleted/toggled a webhook, changed team settings, or downloaded an export. Filter by action and date; page back in time. Entries keep the actor's name snapshot, never store secrets (key prefix only). Retention configurable per team (30 days–2 years or forever); daily cron prunes. CSV export for admins. Writing the log never blocks the action.
**Acceptance criteria:**
- [ ] Every listed action writes an entry with actor label
- [ ] Filters + paging work; CSV exports the filtered set
- [ ] Retention prunes old entries per policy; exports themselves are audited
**Test cases (later):**
- Normal: create key → entry appears with "Demo User"; export CSV opens in Excel
- Empty/missing: empty log → empty state; retention 0 = forever honored
- Wrong types: invalid action filter → ignored or 400
- SQLi/XSS: actor labels escaped; CSV formula injection neutralized (= + - @)
- Auth/role: admins only; members/guests blocked; the export itself is audited
- Double-submit/parallel: two admins export simultaneously → both fine
- External failure: audit write fails → primary action still succeeds (verify)
- Data scale: 10k entries page efficiently (index on teamId+createdAt)
- Refresh/back/two tabs: new entries appear on refresh
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, filters, pager, export button, keyboard nav, console errors.
**Depends on:** TEAM-03, API-02, INT-10
**Suspected bugs:** Prior report fixed "actor stored as Unknown when only an id was passed" — verify actor labels resolve on all current write paths.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-04 · Appearance settings

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/appearance.ts (APPEARANCE_SCRIPT), components/appearance-settings.tsx, components/theme-switch.tsx, app/t/[teamSlug]/settings/appearance/page.tsx, app/account/page.tsx (appearance section), app/layout.tsx (pre-paint script)
**Expected behavior:** Light/dark/system theme, seven accent colors, comfortable/compact density, higher-contrast option. Personal, saved in the browser (not server), applied before first paint so nothing flashes; the ⌘K palette can switch themes.
**Acceptance criteria:**
- [ ] All options apply instantly and persist across reloads
- [ ] No flash of wrong theme on load (pre-paint script)
- [ ] Palette theme commands work
**Test cases (later):**
- Normal: dark + teal accent + compact → persists after reload
- Empty/missing: cleared storage → defaults (light, default accent)
- Wrong types: corrupted localStorage values → fall back safely
- SQLi/XSS: n/a (no user text)
- Auth/role: personal, no roles involved
- Double-submit/parallel: rapid toggles → final state correct, no flicker loop
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: two tabs converge (storage event — verify)
**UI checks:** alignment, spacing, sizing, overflow, light/dark (meta), 360/768/1024/1440, swatches, density difference, contrast mode, keyboard nav, console errors.
**Depends on:** none (cross-cutting)
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-05 · Locales and i18n

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/i18n.ts, components/locale-provider.tsx, lib/server-locale.ts, app/layout.tsx (lang + cookie), components/appearance-settings.tsx (language picker), package.json (intl-messageformat)
**Expected behavior:** English, German, French, Spanish for shared vocabulary, settings navigation and list controls. Choice stored in a cookie; server picks from cookie or Accept-Language; `lang` attribute set on `<html>`. Long-form screens remain English (documented).
**Acceptance criteria:**
- [ ] Switching language updates shared vocabulary immediately
- [ ] Cookie persists; Accept-Language fallback works
- [ ] `lang` attribute matches the chosen locale
**Test cases (later):**
- Normal: switch to Deutsch → sidebar/settings nav German after reload
- Empty/missing: no cookie + odd Accept-Language → English fallback
- Wrong types: invalid cookie value → fallback; unsupported locale requested → fallback
- SQLi/XSS: translations are static — verify no user input in messages; escaped rendering
- Auth/role: n/a
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: language consistent across tabs
**UI checks:** alignment/spacing with longer German words, text overflow, light/dark, 360/768/1024/1440, language picker states, keyboard nav, console errors.
**Depends on:** none (cross-cutting)
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SET-06 · In-app API reference

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/api/page.tsx
**Expected behavior:** Settings → API documents the REST groups, Bearer verk_ keys, POST /api/agent, and webhook events. No key secret is ever rendered on the page.
**Acceptance criteria:**
- [ ] Page lists the documented route groups accurately
- [ ] No secrets in the DOM
- [ ] Readable at all widths
**Test cases (later):**
- Normal: open Settings → API → content matches README surface
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static content — escaped code samples
- Auth/role: members can view (verify); guests blocked from settings
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** alignment, spacing, overflow of code blocks, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** TEAM-03, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-01 · Cycles

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/cycles/page.tsx, app/t/[teamSlug]/cycles/[cycleId]/page.tsx, components/cycle-forms.tsx, lib/actions/cycles.ts, lib/services/cycles.ts, app/api/teams/[teamId]/cycles/route.ts, prisma/schema.prisma (Cycle)
**Expected behavior:** Cycles with team-configured duration, start/end dates, active flag, capacity points. Create/schedule/start-next controls; completed cycles stay readable; cooldown days between cycles; the daily cron auto-advances due cycles.
**Acceptance criteria:**
- [ ] Create/edit/start/complete a cycle; issues assignable
- [ ] Auto-advance on due date (cron); cooldown respected
- [ ] Cycles disabled per team hides the feature
**Test cases (later):**
- Normal: create 2-week cycle → start → assign issues → complete → next starts after cooldown
- Empty/whitespace/long: blank name refused; end before start refused; long name truncates
- Wrong types: invalid dates → 400; capacity negative refused
- SQLi/XSS: cycle names escaped
- Auth/role: members assign issues; admins manage cycles (verify); guest read-only
- Double-submit/parallel: two starts racing → one active cycle (verify constraint)
- External failure: cron missed → manual advance works next run
- Data scale: 50 past cycles listed; active cycle with 200 issues
- Refresh/back/two tabs: cycle started in A visible in B
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, forms, progress header, states, keyboard nav, console errors.
**Depends on:** TEAM-04, JOB-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-02 · Cycle analytics and capacity

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/cycle-charts.tsx, lib/services/cycle-analytics.ts, lib/cycle-stats.ts, lib/capacity.ts, prisma/schema.prisma (CycleSnapshot, CycleCapacity)
**Expected behavior:** Burndown chart with ideal line from daily snapshots (scope vs done), scope-creep numbers, per-assignee split, velocity chart (planned vs completed + average) on the Cycles page, per-person capacity (points + days off). Issues record started/completed/cancelled timestamps.
**Acceptance criteria:**
- [ ] Burndown renders from snapshots; today included
- [ ] Velocity chart shows planned vs completed with average
- [ ] Capacity per person editable on the cycle
**Test cases (later):**
- Normal: active cycle with completed issues → burndown line + velocity bars
- Empty/missing: new cycle, no snapshots → empty/placeholder chart; zero estimates → zeros with guidance
- Wrong types: negative capacity refused
- SQLi/XSS: assignee names escaped in charts
- Auth/role: guest sees analytics? (verify scope)
- Double-submit/parallel: capacity saved twice → idempotent
- External failure: cron missed days → gaps rendered honestly (no fake data)
- Data scale: cycle with 500 issues charts fine
- Refresh/back/two tabs: new snapshot appears next day
**UI checks:** chart sizing/responsiveness at 360/768/1024/1440, tooltips, legends, light/dark contrast, empty states, console errors.
**Depends on:** PLAN-01, JOB-01
**Suspected bugs:** Prior report fixed the flow chart ending "the day before issues existed" — verify the range still includes today.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-03 · Projects and milestones

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/projects/page.tsx, app/t/[teamSlug]/projects/[projectId]/page.tsx, components/projects-page-forms.tsx, components/project-detail-forms.tsx, lib/services/projects.ts, app/api/teams/[teamId]/projects/route.ts, prisma/schema.prisma (Project, Milestone)
**Expected behavior:** Projects with name, summary, status, lead, start date, target date (start after target rejected), initiative link; milestones with target dates and ordering. Project page shows rolled-up progress and issue list.
**Acceptance criteria:**
- [ ] CRUD projects + milestones; date validation enforced
- [ ] Progress computes from issues
- [ ] Lead assignment works
**Test cases (later):**
- Normal: create project with dates + milestone → progress reflects issues
- Empty/whitespace/long: blank name refused; start>target refused; long summary handled
- Wrong types: invalid date strings → 400; invalid lead id → 404
- SQLi/XSS: names/summaries escaped
- Auth/role: members create projects (verify); guest read-only; cross-team refused
- Double-submit/parallel: two creates same name → both exist (no uniqueness — verify intent)
- External failure: n/a
- Data scale: project with 500 issues; 50 projects listed
- Refresh/back/two tabs: edits reflect via SSE/reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, forms, progress bars, milestone rows, states, keyboard nav, console errors.
**Depends on:** TEAM-03, PLAN-06
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-04 · Project updates and contributing teams

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/project-detail-forms.tsx (updates + teams), app/api/teams/[teamId]/projects/[projectId]/updates/route.ts, prisma/schema.prisma (ProjectUpdate, ProjectTeam)
**Expected behavior:** Post health updates (body + ON_TRACK/AT_RISK/OFF_TRACK) on a project timeline; add other teams as contributors allowed to put issues on the project.
**Acceptance criteria:**
- [ ] Updates post/delete and render on the project timeline with health chips
- [ ] Contributing teams can attach their issues
- [ ] Health field required and displayed
**Test cases (later):**
- Normal: post "Ship check update" AT_RISK → appears; delete removes
- Empty/whitespace/long: blank body refused; 20k-char update renders
- Wrong types: invalid health enum → 400
- SQLi/XSS: update body (markdown) sanitized
- Auth/role: who can post (verify); contributing team's members can link issues
- Double-submit/parallel: double-post → two rows or dedupe (verify intent)
- External failure: n/a
- Data scale: 100 updates on a project paginate
- Refresh/back/two tabs: update in A appears in B via SSE/reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, health chips, update composer, team picker, keyboard nav, console errors.
**Depends on:** PLAN-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-05 · Project dependencies

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/project-dependencies.ts, lib/services/project-dependencies.ts, components/project-detail-forms.tsx, app/api/teams/[teamId]/projects/route.ts, tests/unit/project-dependencies.test.ts, MCP add/remove_project_dependency, GraphQL projectDependencies
**Expected behavior:** "Depends on" lists projects that should finish first; "Blocks" lists waiting ones. Loops, duplicates, self-dependencies refused (checked before the row is written). Roadmap shows a banner for scheduling conflicts (starts/due before a dependency is due, or waits on a cancelled one). API and MCP parity.
**Acceptance criteria:**
- [ ] Add/remove both directions; mirrored display
- [ ] Loops/dupes/self refused with clear errors
- [ ] Roadmap conflict banner appears for violations
**Test cases (later):**
- Normal: Ship depends on Launch → both pages show the link; remove works
- Empty/missing: no deps → sections hidden or empty state
- Wrong types: non-project id → 404
- SQLi/XSS: n/a (ids); project names escaped in banners
- Auth/role: members manage deps (verify); guest read-only; cross-team project refused
- Double-submit/parallel: A→B and B→A racing → one refused (cycle detection)
- External failure: n/a
- Data scale: 30-dep chain renders; conflict detection fast
- Refresh/back/two tabs: dep added in A shows on B's roadmap banner
**UI checks:** depends-on/blocks lists, conflict banner, forms, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** PLAN-03, PLAN-07
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-06 · Initiatives and key results

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/initiatives/page.tsx, components/initiative-forms.tsx, lib/actions/planning.ts, lib/key-results.ts, app/api/teams/[teamId]/initiatives/route.ts, prisma/schema.prisma (Initiative, KeyResult)
**Expected behavior:** Initiatives with health (ON_TRACK/AT_RISK/OFF_TRACK), target date, nesting (parent/children), linked projects and documents, key results (name, target, current, unit). CRUD from the page and API/MCP/GraphQL.
**Acceptance criteria:**
- [ ] CRUD initiatives + key results; nesting works without loops
- [ ] Health and target date display
- [ ] Projects/docs link to initiatives
**Test cases (later):**
- Normal: create initiative with key result → progress shows current/target
- Empty/whitespace/long: blank name refused; target 0 handled; deep nesting fine (no loop)
- Wrong types: current > target allowed? (verify); invalid date → 400
- SQLi/XSS: names escaped; unit strings escaped
- Auth/role: members manage (verify); guest read-only
- Double-submit/parallel: parent loop racing → refused for one
- External failure: n/a
- Data scale: 50 initiatives listed; tree renders
- Refresh/back/two tabs: health change reflects after nav
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, health chips, KR rows, nesting indent, forms, keyboard nav, console errors.
**Depends on:** TEAM-03, PLAN-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-07 · Roadmap and rescheduling

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/roadmap/page.tsx, components/roadmap-reschedule.tsx, lib/roadmap.ts, lib/services/roadmap.ts, lib/reschedule.ts, tests/unit/roadmap.test.ts
**Expected behavior:** Roadmap shows projects with rolled-up progress and computed health, plus dependency-conflict banners. Projects can be moved a week earlier/later or have dates edited inline.
**Acceptance criteria:**
- [ ] Progress + health per project correct
- [ ] Week nudge ±7 days updates dates and persists
- [ ] Conflict banners for dependency violations
**Test cases (later):**
- Normal: nudge project a week later → dates update, banner clears if conflict resolved
- Empty/missing: project without dates shows guidance; empty roadmap → empty state
- Wrong types: nudge past cycle boundaries fine; invalid dates refused
- SQLi/XSS: project names escaped
- Auth/role: who can reschedule (verify); guest read-only
- Double-submit/parallel: double nudge → exactly +14 days (verify) or debounced +7
- External failure: n/a
- Data scale: 40 projects on the roadmap scroll smoothly
- Refresh/back/two tabs: nudge in A reflects in B
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, bars, nudge buttons, banners, keyboard nav, console errors.
**Depends on:** PLAN-03, PLAN-05
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-08 · Timeline

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/timeline/page.tsx, components/timeline-chart.tsx
**Expected behavior:** Gantt-style chart of projects (start → target), cycles, releases, and initiative targets with a today marker; month/quarter/year zoom and earlier/later paging stored in the URL (`?zoom=quarter&from=2026-01-01`).
**Acceptance criteria:**
- [ ] Bars render per entity type with distinct styling; today marker correct
- [ ] Zoom + paging persist in URL (shareable)
- [ ] Entities without dates are noted, not silently dropped
**Test cases (later):**
- Normal: zoom quarter → cycles and projects align to dates
- Empty/missing: no dated entities → explanatory empty state
- Wrong types: invalid ?zoom/?from values → fallback defaults
- SQLi/XSS: names escaped; URL params validated
- Auth/role: guest sees scoped entities only
- Double-submit/parallel: rapid zoom clicks → final URL consistent
- External failure: n/a
- Data scale: 100 bars render; year zoom performant
- Refresh/back/two tabs: back restores previous zoom/window
**UI checks:** chart sizing at 360/768/1024/1440, scroll/pan, tooltips, today line contrast in light/dark, keyboard nav, console errors.
**Depends on:** PLAN-03, PLAN-01, PLAN-10, PLAN-06
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-09 · Calendar

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/calendar/page.tsx
**Expected behavior:** Month grid (Sunday–Saturday) of issue start/due dates with previous/next month navigation.
**Acceptance criteria:**
- [ ] Issues appear on their start/due dates
- [ ] Month navigation works; empty months render cleanly
- [ ] Items link to issues
**Test cases (later):**
- Normal: issue due Nov 15 → appears that day; click → issue page
- Empty/missing: no dated issues → empty grid with guidance
- Wrong types: invalid month params → fallback to current
- SQLi/XSS: titles escaped in cells
- Auth/role: guest sees scoped issues only
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: month with 200 due issues — cells cap with +N (verify)
- Refresh/back/two tabs: nav back/forward consistent
**UI checks:** grid alignment at 360/768/1024/1440, cell overflow, today highlight, light/dark, keyboard nav, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-10 · Releases and pipelines

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/releases/page.tsx, lib/services/releases.ts, app/api/teams/[teamId]/releases/route.ts, prisma/schema.prisma (Pipeline, PipelineStage, Release, IssueRelease), tests/unit/releases.test.ts, tests/e2e/releases.spec.ts
**Expected behavior:** Pipelines hold ordered stages; releases belong to a pipeline and sit in a stage. Issues attach to releases (with an optional stage). Stages can be renamed, reordered, deleted (issues move to the first remaining stage). Create via UI, API, MCP, GraphQL.
**Acceptance criteria:**
- [ ] Pipelines/stages/releases CRUD; issue assignment works
- [ ] Stage delete moves issues to the first remaining stage
- [ ] Board shows releases per stage
**Test cases (later):**
- Normal: create release "Ship check" in Default pipeline → assign an issue → appears under its stage
- Empty/whitespace/long: blank release/stage names refused; long names truncate
- Wrong types: invalid pipeline/stage ids → 404; issue not in team → refused
- SQLi/XSS: names escaped
- Auth/role: who manages releases (verify); guest read-only
- Double-submit/parallel: stage delete + issue assign racing → defined outcome, no orphan rows
- External failure: n/a
- Data scale: pipeline with 30 releases; issue on 5 releases
- Refresh/back/two tabs: assignment reflects via SSE/reload
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, pipeline columns, stage headers, drag/assign controls, keyboard nav, console errors.
**Depends on:** TEAM-03, ISSUE-02
**Suspected bugs:** Prior report noted the Releases page had no release delete (removed rows directly in testing) — tracked as GAP-01.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### GAP-01 · Release deletion from the UI

**Priority:** P1 · **Status:** NOT STARTED** (BUILD gap — control missing today)**
**Files:** would touch app/t/[teamSlug]/releases/page.tsx and lib/services/releases.ts (+ a DELETE route or server action)
**Expected behavior (to build):** A delete control per release (and per pipeline/stage where missing) with confirmation; deleting a release detaches its issues without deleting them; audit entry optional. The prior test report removed an unwanted release directly in the DB because no control existed.
**Acceptance criteria:**
- [ ] Delete release from the page → gone, issues detached and intact
- [ ] Confirmation required; last-stage protections consistent with existing rules
- [ ] Works within role rules (admin/owner per current release permissions)
**Test cases (later):**
- Normal: create release → delete → list updates, issues keep existing status
- Empty/missing: deleting a release with 0 issues fine; cancel dialog no-ops
- Wrong types: deleting an id from another team → 404
- SQLi/XSS: n/a (ids)
- Auth/role: member/guest cannot delete (verify intended role)
- Double-submit/parallel: double-delete → second no-ops
- External failure: DB error mid-detach → clear error, release intact (verify transaction)
- Data scale: release with 200 issues detaches quickly
- Refresh/back/two tabs: deletion reflects in other tabs
**UI checks:** delete button placement, confirm dialog, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** PLAN-10
**Suspected bugs:** N/A (unbuilt).
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-11 · Documents with history

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/docs/page.tsx, app/t/[teamSlug]/docs/[docId]/history/page.tsx, components/docs-forms.tsx, components/markdown-body.tsx, lib/actions/documents.ts, lib/line-diff.ts, lib/three-way-merge.ts, tests/unit/document-actions.test.ts, tests/unit/three-way-merge.test.ts, prisma/schema.prisma (Document, DocumentRevision, DocumentComment)
**Expected behavior:** Team documents (markdown) attachable to projects/initiatives, with comments. Every save snapshots a revision (max 50 kept); history shows a line diff per revision and supports restore. Concurrent saves merge by line when they touch different places and refuse with a clear message when they touch the same lines — never silently overwritten.
**Acceptance criteria:**
- [ ] Create/edit docs; revisions recorded; diff + restore work
- [ ] Concurrent different-place edits merge; same-place edits refused with message
- [ ] Comments on docs work
**Test cases (later):**
- Normal: edit → save → History shows revision with diff → restore older revision
- Empty/whitespace/long: blank title refused; empty body saved? (verify); 100KB doc renders
- Wrong types/emoji/non-English: CJK/emoji markdown renders; diff handles unicode
- SQLi/XSS: markdown sanitized; diff output escaped
- Auth/role: who edits (verify member+); guest read-only; restricted docs if any (verify model)
- Double-submit/parallel: two users save disjoint edits → merged; overlapping edits → one refused
- External failure: n/a
- Data scale: 50 revisions listed; long docs diff quickly
- Refresh/back/two tabs: concurrent edit from two tabs exercises merge dialog
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, editor states, diff coloring both themes, history list, keyboard nav, console errors.
**Depends on:** TEAM-03, PLAN-06
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-12 · Customers

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/customers/page.tsx, components/customers-forms.tsx, lib/actions/planning.ts, prisma/schema.prisma (Customer, CustomerRequest), MCP set_customer_value
**Expected behavior:** Customers with name, domain, tier (free-text plan/segment), ARR (whole currency units). Add requests (optionally linked to an issue by number). Delete customer removes it. Manageable via UI, MCP, GraphQL.
**Acceptance criteria:**
- [ ] CRUD customers; tier and ARR persist
- [ ] Requests record against a customer and can link issues
- [ ] Delete works
**Test cases (later):**
- Normal: add "Acme" tier Enterprise ARR 50000 → request on ACM-20
- Empty/whitespace/long: blank name refused; negative ARR refused; long names handled
- Wrong types/emoji/non-English: emoji/CJK customer names saved; domain format validated lightly
- SQLi/XSS: names/tier escaped; domain reflected safely
- Auth/role: who manages (verify); guest visibility scoped
- Double-submit/parallel: two customers same name → both exist (no uniqueness — verify intent)
- External failure: n/a
- Data scale: 500 customers listed; search/paging fine
- Refresh/back/two tabs: edits persist
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, forms, ARR formatting, request rows, keyboard nav, console errors.
**Depends on:** TEAM-03, PLAN-13
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-13 · Customer demand

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/customers/demand/page.tsx, lib/demand.ts, tests/unit/demand.test.ts
**Expected behavior:** "See demand by issue" ranks open issues by how many different customers requested them (each customer counts once per issue), or by revenue (ARR) when chosen. Guest scope applies.
**Acceptance criteria:**
- [ ] Ranking by breadth and by revenue both correct
- [ ] Each customer counted once per issue
- [ ] Guest sees only in-scope issues
**Test cases (later):**
- Normal: request from 2 customers on ACM-20 → ranks first by breadth; with ARR set, revenue ranking reorders
- Empty/missing: no requests → empty state
- Wrong types: ARR 0 treated as unknown (documented)
- SQLi/XSS: customer names escaped
- Auth/role: guest scope enforced
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: 10k issues with 5k requests — aggregation query fast
- Refresh/back/two tabs: new request reorders after refresh
**UI checks:** table alignment, rank column, revenue formatting, light/dark, 360/768/1024/1440, empty state, keyboard nav, console errors.
**Depends on:** PLAN-12, ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-14 · Dashboards

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/dashboards/page.tsx, lib/services/dashboards.ts, prisma/schema.prisma (Dashboard, DashboardWidget)
**Expected behavior:** Personal (or shared) dashboards composed of widgets (saved insight reports or text blocks) with ordering. Create/delete dashboards; add/remove widgets.
**Acceptance criteria:**
- [ ] Dashboard CRUD; widgets render their insight report or text
- [ ] Personal dashboards private; shared visible to team
- [ ] Widget ordering persists
**Test cases (later):**
- Normal: create "Ship check board" → add insight widget → renders; delete removes
- Empty/missing: no dashboards → empty state; widget without report shows text block
- Wrong types: invalid widget kind → refused
- SQLi/XSS: titles and text bodies escaped
- Auth/role: private dashboard of another user invisible; guest blocked (verify)
- Double-submit/parallel: create twice quickly → two dashboards (verify intent) or dedupe
- External failure: insight query slow → widget shows loading then data
- Data scale: dashboard with 20 widgets renders
- Refresh/back/two tabs: create now refreshes the list (prior fix — verify)
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, widget grid, drag order (verify), empty state, keyboard nav, console errors.
**Depends on:** PLAN-16
**Suspected bugs:** Prior report fixed "creating a dashboard saved but the list stayed blank until reload" — verify the invalidation still works.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-15 · Insights

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/insights/page.tsx, lib/insights.ts, app/api/teams/[teamId]/insights/route.ts
**Expected behavior:** Insights page shows counts by dimension over issues matching an optional filter, plus a flow chart (created/started/completed per bucket). Read tool surfaces the same numbers.
**Acceptance criteria:**
- [ ] Counts correct vs the issue list for the same filter
- [ ] Flow chart includes today and uses real buckets
- [ ] Guest scope respected
**Test cases (later):**
- Normal: group by status → counts match list; flow chart shows today
- Empty/missing: empty team → zeros with guidance
- Wrong types: invalid dimension → 400; invalid filter → 400
- SQLi/XSS: dimension whitelisted; labels escaped
- Auth/role: guest scoped
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: 10k issues aggregate fast
- Refresh/back/two tabs: new data reflects after refresh
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, charts, tables, empty state, keyboard nav, console errors.
**Depends on:** ISSUE-16
**Suspected bugs:** Prior report fixed the flow-chart date range — verify it still includes today.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-16 · Insight builder and saved reports

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/insights/builder/page.tsx, components/insight-reports.tsx, lib/actions/insight-reports.ts, lib/services/insight-reports.ts, prisma/schema.prisma (InsightReport)
**Expected behavior:** The builder picks a measure and a dimension over an optional filter; the query can be saved as a named report, private or shared with the team. Saved reports list with delete.
**Acceptance criteria:**
- [ ] Builder query runs and renders
- [ ] Save/list/delete reports; private stays private
- [ ] Shared reports feed dashboard widgets
**Test cases (later):**
- Normal: group 20 issues by status → save "Ship check report" → listed → delete
- Empty/whitespace/long: blank name refused; long filter handled
- Wrong types: invalid measure/dimension → 400
- SQLi/XSS: names escaped; filter validated
- Auth/role: private reports only for owner; guest blocked from builder (verify)
- Double-submit/parallel: save twice → two reports (verify intent)
- External failure: n/a
- Data scale: 50 saved reports listed
- Refresh/back/two tabs: saved report visible after reload
**UI checks:** alignment, spacing, sizing, overflow, light/dark, 360/768/1024/1440, builder selects, report list, shared badge, keyboard nav, console errors.
**Depends on:** PLAN-15
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-17 · Public Ask link and forms

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/ask/[token]/page.tsx, components/ask-settings.tsx, app/t/[teamSlug]/settings/ask/page.tsx, lib/actions/asks.ts, lib/asks.ts, lib/services/asks.ts, prisma/schema.prisma (AskLink, AskForm), tests/unit/asks tests if present
**Expected behavior:** Settings → Ask creates a public link at /ask/{token} (token hashed, shown once, rotatable, can be switched off). Anyone with the token submits title/details (+ optional name/email) and it lands in triage. Extra public AskForms with custom fields and showIf logic. Honeypot, link rate limits, per-visitor and per-team limits guard it. Disabled link → 404.
**Acceptance criteria:**
- [ ] Create/rotate/disable link; submissions create triage issues
- [ ] Honeypot + rate limits block bots/abuse
- [ ] Disabled or bad token → 404
**Test cases (later):**
- Normal: create link → submit → ACM-n in triage; turn off → same URL 404
- Empty/whitespace/long: blank title refused; huge details handled; whitespace trimmed
- Wrong types/emoji/non-English: emoji/CJK submissions stored; invalid email format handled
- SQLi/XSS: `<script>` in submission escaped in the issue; token tampering → 404
- Auth/role: public (no auth) — rate limited per visitor; per-team cap
- Double-submit/parallel: double-click submit → one issue (verify); bot bursts → 429
- External failure: n/a
- Data scale: 1k submissions fine
- Refresh/back/two tabs: rotate invalidates old URL immediately
**UI checks:** public form at 360/768/1024/1440, honeypot hidden from view but accessible-safe, error states, success state, settings page controls, light/dark, keyboard nav, console errors.
**Depends on:** ISSUE-27, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### PLAN-18 · Intake form and API

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/intake/page.tsx, components/intake-form.tsx, app/api/teams/[teamId]/intake/route.ts, .env.example (INTAKE_TOKEN)
**Expected behavior:** Signed-in users file an intake issue from the Intake page. Externally, `POST /api/teams/{teamId}/intake` with the INTAKE_TOKEN bearer creates an issue from an outside form. Off (404) while the token is unset.
**Acceptance criteria:**
- [ ] In-app intake creates an issue and opens it
- [ ] Token route works without a session; 404 when unset; 401 wrong token
- [ ] Validation on title/details
**Test cases (later):**
- Normal: intake "Ship check intake" → ACM-n created and opened
- Empty/whitespace/long: blank title refused; long details handled
- Wrong types/emoji/non-English: unicode payloads accepted; wrong JSON shape → 400
- SQLi/XSS: payload escaped in the created issue
- Auth/role: signed-out on the page → login; wrong bearer → 401; guest on page (verify allowed — intake is typically member+)
- Double-submit/parallel: double POST → two issues (verify intent; document if no idempotency)
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: after submit, refresh doesn't duplicate (verify redirect pattern)
**UI checks:** form alignment, spacing, states, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** ISSUE-01, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OFFLINE-01 · PWA manifest, install, share target

**Priority:** P1 · **Status:** NOT STARTED
**Files:** public/manifest.webmanifest, components/pwa/install-prompt.tsx, components/pwa/pwa-provider.tsx, app/t/go/page.tsx (share target + shortcuts), public/icons/*
**Expected behavior:** Verk installs from the browser as a standalone app (start_url /t, scope /). Manifest declares installed-app shortcuts (New issue, My issues, Inbox) via /t/go?to=…, and a share_target so "Share to Verk" prefills a new issue with title/text/url. Maskable icons included.
**Acceptance criteria:**
- [ ] Install prompt works; app opens standalone
- [ ] Shortcuts land on the right screens
- [ ] Share target creates a prefilled issue draft
**Test cases (later):**
- Normal: install → launch → standalone window; shortcut "New issue" opens the dialog
- Empty/missing: share with only a URL, only text, or neither → form handles gracefully
- Wrong types: share payload with huge text → truncated/handled
- SQLi/XSS: shared text prefilled but escaped in the form; URL param validated
- Auth/role: shortcuts respect auth (login redirect when signed out)
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** install prompt timing/placement, icon quality, standalone chrome at phone widths, light/dark theme-color, console errors.
**Depends on:** OFFLINE-02, ISSUE-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OFFLINE-02 · Service worker and offline page

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/sw.ts, next.config.mjs (Serwist), public/sw.js (build output), app/~offline/page.tsx, components/pwa/offline-banner.tsx, components/pwa/pwa-provider.tsx
**Expected behavior:** Production builds register a Serwist service worker: cache-first for /_next/static and assets, stale-while-revalidate for images, network-first with /~offline fallback for navigations, plus an offline banner in-app. In dev the worker is disabled; PwaProvider self-heals a stale controller on mount (unregister + clear caches).
**Acceptance criteria:**
- [ ] Offline navigation shows the /~offline page with retry
- [ ] Assets cache; repeat loads work offline
- [ ] Dev mode registers no worker; prod registers after load
**Test cases (later):**
- Normal: load app, go offline, reload → offline page; reconnect → retry works
- Empty/missing: first-ever visit offline → browser's own error (nothing cached) — acceptable, verify message
- Wrong types: malformed SW manifest → build fails loudly
- SQLi/XSS: n/a
- Auth/role: offline page public-safe (no data leak)
- Double-submit/parallel: n/a
- External failure: SW update mid-session → skipWaiting+clientsClaim applies safely (verify no stale-chunk trap; hard reload fixes per AGENTS.md)
- Data scale: cache caps (128/64 entries) respected
- Refresh/back/two tabs: multiple tabs converge on the new SW
**UI checks:** offline banner styling both themes, offline page at 360/768/1024/1440, console cleanliness (the known dev PressResponder warning is filtered), no SW errors.
**Depends on:** DEVOPS-02
**Suspected bugs:** AGENTS.md documents the stale-chunk/zombie-SW dev trap; verify PwaProvider self-heal still unregisters in dev.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OFFLINE-03 · Offline outbox and sync engine

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/offline/db.ts, lib/offline/feature.ts, lib/offline/ids.ts, lib/offline/issue-repository.ts, lib/offline/outbox-payload.ts, lib/offline/reconcile.ts, lib/offline/sync-engine.ts, lib/offline/sync-logic.ts, app/api/teams/[teamId]/issues/sync/route.ts, app/t/[teamSlug]/issues/tmp/[tmpId]/page.tsx, tests/unit/offline/
**Expected behavior:** All issue writes flow through the IndexedDB outbox (reorderIssueLocal / updateIssueLocal + sync-engine). Ops carry baseRevision, sent as If-Match for optimistic concurrency. Move/edit ops are last-write-wins (a new drag supersedes queued update/reorder ops for that issue); comments/labels/drafts are additive and never superseded. Retries use nextAttemptAt scheduling — never inline sleeps (one failing op must not block others). The cache self-heals stale seed rows on hydrate (reconcile.ts evicts rows the server serves under a different id). Temp issue pages (/issues/tmp/[tmpId]) show not-yet-synced creations.
**Acceptance criteria:**
- [ ] Offline edits queue and apply on reconnect in order
- [ ] Superseding works per rules; additive ops never dropped
- [ ] Retry scheduling doesn't block other ops; reconcile evicts stale rows
**Test cases (later):**
- Normal: offline create + edit + label → reconnect → all applied
- Empty/missing: empty outbox → sync no-op; rejected op (validation) → surfaced, not silently retried forever
- Wrong types: malformed cached payload → op dropped with log, queue continues
- SQLi/XSS: payloads validated server-side like any API call
- Auth/role: signed-out reconnect → ops park until login (verify); guest writes never queued
- Double-submit/parallel: two offline edits same issue → last-write-wins, one op remains; 50 queued ops flush in order
- External failure: server 5xx → nextAttemptAt backoff; 409 → rebase once, then park for the dialog
- New user vs lots of data: fresh install hydrates cache; 10k-issue cache hydrates without freezing
- Refresh/back/two tabs: refresh mid-flush → queue resumes; two tabs don't double-flush (verify locking)
**UI checks:** outbox indicators (pending count), temp issue page states, light/dark, mobile widths, console errors.
**Depends on:** OFFLINE-02, API-03
**Suspected bugs:** AGENTS.md warns: don't "fix" 404s by deleting the 404-drop logic in reconcile — verify intact.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OFFLINE-04 · Revision conflicts and keep-mine dialog

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/pwa/conflict-modal.tsx, lib/offline/sync-engine.ts, lib/offline/sync-logic.ts, app/api/teams/[teamId]/issues/[issueId]/route.ts (If-Match / 409)
**Expected behavior:** On 409 for a move op the engine rebases once onto the server revision and retries; only a second conflict parks the issue for the manual keep-mine/keep-server dialog. Conflict-parked ops never re-enter the queue automatically. Issue edits use revision checks with the same dialog.
**Acceptance criteria:**
- [ ] First 409 rebases and retries transparently
- [ ] Second 409 opens the dialog with both versions
- [ ] Parked ops stay parked until the user chooses
**Test cases (later):**
- Normal: offline edit + online edit by another user → reconnect → rebase succeeds (disjoint) or dialog (same field)
- Empty/missing: dialog dismissed → op stays parked; keep-server discards local op
- Wrong types: malformed conflict payload → safe fallback (keep server)
- SQLi/XSS: both versions' text escaped in the dialog
- Auth/role: conflict against a revoked membership → op dropped, user informed
- Double-submit/parallel: choosing keep-mine twice → one apply; two tabs conflict → both see parked state
- External failure: apply after choose fails → error shown, op still parked (verify)
- Data scale: n/a
- Refresh/back/two tabs: dialog survives refresh (parked op persists)
**UI checks:** modal alignment, diff readability, destructive-choice styling, light/dark, 360/768/1024/1440, focus trap, keyboard nav, console errors.
**Depends on:** OFFLINE-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-04 · GraphQL API

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/graphql/route.ts, lib/graphql/schema.ts, tests/unit/graphql-schema.test.ts
**Expected behavior:** POST /api/teams/{id}/graphql with the same API-key auth and role checks as REST. Queries: issue, issues, projects, cycles, labels, members, workflowStatuses, plus initiatives, releases, views, documents, customers, projectDependencies (MEMBER key needed for the latter). Mutations: createIssue, updateIssue, addComment, createInitiative, updateInitiative, createRelease, setIssueRelease, setCustomerValue, addProjectDependency, removeProjectDependency. Query depth and size limited. Automations and audit are REST/MCP only.
**Acceptance criteria:**
- [ ] All listed queries/mutations work with a MEMBER key
- [ ] Depth/size limits reject abusive queries
- [ ] Role checks mirror REST (guest read-only, scoped)
**Test cases (later):**
- Normal: `{ projects { name } }` → data
- Empty/whitespace/long: empty query → 400; huge query → limit error
- Wrong types: wrong argument types → GraphQL validation errors
- SQLi/XSS: variables parameterized through Prisma; strings escaped by consumers
- Auth/role: no key → 401; GUEST key on member-only query → 403; cross-team ids → null/404 semantics
- Double-submit/parallel: mutations idempotent via clientMutationId where supported (verify)
- External failure: n/a
- Data scale: deep nested query limited by depth cap
- Refresh: n/a
**UI checks:** Not UI-facing.
**Depends on:** API-02, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-05 · MCP server

**Priority:** P1 · **Status:** NOT STARTED
**Files:** lib/mcp/server.ts, app/api/mcp/route.ts, scripts/mcp-smoke.ts, tests/unit/mcp-tools.test.ts, README (MCP section)
**Expected behavior:** Streamable-HTTP MCP at /api/mcp with `Authorization: Bearer verk_…`. 47 tools: issue read/write (list, get, comments, search, similar, create/update/archive/restore/bulk, relations, sub-issues), team/planning read+write (cycles, members, projects, labels, statuses, initiatives, dependencies, customer value), releases/documents/customers/views (MEMBER key+), admin-only (automations, audit log), AI (summarize_issue, suggest_triage), coding-agent delegation (claim_issue, agent_heartbeat, report_result, release_issue). Resources verk://backlog and verk://cycles. Key roles enforced per tool.
**Acceptance criteria:**
- [ ] Member key lists 47 tools; GUEST key limited to read tools
- [ ] Each tool maps to its REST-equivalent behavior and validation
- [ ] Smoke script passes against a live server
**Test cases (later):**
- Normal: list_issues → create_issue → get_issue round-trip
- Empty/whitespace/long: tool args validated like REST (blank titles refused)
- Wrong types: wrong arg shapes → MCP tool errors, not crashes
- SQLi/XSS: filters parameterized; outputs escaped by consumers
- Auth/role: no key → 401; GUEST write tool refused; creator demotion weakens tools instantly
- Double-submit/parallel: concurrent tool calls → consistent (clientMutationId honored where supported)
- External failure: AI tools without AI_API_KEY → documented fallback
- Data scale: list_issues with big teams paginates per tool contract
- Refresh: n/a
**UI checks:** Not UI-facing; verify via MCP client and smoke script.
**Depends on:** API-02, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-06 · Issue prompt agent

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/agent/route.ts, lib/ai.ts, lib/agent-json.ts, lib/agent-work.ts, tests/unit/agent-route.test.ts
**Expected behavior:** POST /api/agent with Bearer verk_… and JSON {teamId, prompt} creates or updates issues from natural language using an OpenAI-compatible model (AI_API_KEY/AI_API_URL/AI_MODEL). Acts with the key's own role; GUEST keys refused. Prompts asking to open or merge a pull request are refused. 400 on bad input, 502 on unusable model reply, 504 when the model exceeds 15 seconds.
**Acceptance criteria:**
- [ ] Prompt creates/updates issues as specified
- [ ] PR-related prompts refused; guest keys refused
- [ ] Timeout/error codes as documented
**Test cases (later):**
- Normal: "Create a bug about login" → issue created, JSON response
- Empty/whitespace/long: blank prompt → 400; 10k-char prompt handled or refused cleanly
- Wrong types: non-JSON body → 400; model returns junk → 502
- SQLi/XSS: model output validated through the normal issue validators before writing
- Auth/role: no key → 401; GUEST → 403; cross-team teamId refused
- Double-submit/parallel: two identical prompts → two issues (document) or idempotency (verify)
- External failure: model timeout → 504; provider 429 → sane error; no AI key → 404 "Agent is not configured"
- Data scale: prompt touching many issues bounded
- Refresh: n/a
**UI checks:** Not UI-facing.
**Depends on:** API-02, AI-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-07 · Coding-agent claims and next issue

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/agent/claims/route.ts, .../agent/next/route.ts, lib/agent-claims.ts, lib/services/agent-claims.ts, prisma/schema.prisma (AgentClaim), tests/unit/agent-claims.test.ts
**Expected behavior:** An agent takes a 30-minute lease (up to 4h) on an issue via claim_issue: becomes assignee, moves to In progress, keeps the lease alive with agent_heartbeat, reports back with report_result (completed posts the note as a comment + optional Done; failed returns the issue to Todo unassigned) or release_issue. Compare-and-set prevents two agents on one issue; an agent holds max 5; expired leases free the issue. Admins can take an issue back (audited). agent/next hands the next unblocked issue.
**Acceptance criteria:**
- [ ] Claim/heartbeat/report/release lifecycle works with lease expiry
- [ ] One issue, one agent; max 5 per agent
- [ ] next returns an unclaimed, unblocked issue
**Test cases (later):**
- Normal: claim ACM-20 → 201; heartbeat extends; report completed → comment + Done; release → Todo unassigned
- Empty/missing: claim with invalid issue id → 404; heartbeat on expired claim → error
- Wrong types: malformed bodies → 400
- SQLi/XSS: resultUrl validated (https); note escaped
- Auth/role: GUEST key refused; second agent claim → 409; admin revoke works and is audited
- Double-submit/parallel: two agents claim simultaneously → one 201, one 409 (CAS)
- External failure: n/a
- Data scale: agent with 5 claims; next skips blocked ones
- Refresh: n/a
**UI checks:** Not UI-facing; the issue page reflects assignee/status changes.
**Depends on:** API-02, SET-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-08 · Agent discovery document

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/.well-known/verk-agent.json/route.ts
**Expected behavior:** GET /.well-known/verk-agent.json describes the agent surface: bearer keys, OAuth, REST, GraphQL, and MCP endpoints, so coding agents can self-configure.
**Acceptance criteria:**
- [ ] Valid JSON served at the well-known path
- [ ] No secrets; describes endpoints accurately
- [ ] Publicly reachable (no auth) by design
**Test cases (later):**
- Normal: GET → 200 JSON with expected keys
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static document; content-type correct
- Auth/role: n/a (public metadata only)
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh: n/a
**UI checks:** Not UI-facing.
**Depends on:** API-02, API-05, INT-13
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### API-09 · VS Code extension

**Priority:** P2 · **Status:** NOT STARTED
**Files:** extensions/vscode/extension.js, extensions/vscode/package.json
**Expected behavior:** VS Code extension with two commands: "Verk: Sign in with API key" (stores the key via secrets) and "Verk: Create issue" (prompts title, calls the API, opens the issue). Engine ^1.90.0.
**Acceptance criteria:**
- [ ] Sign-in stores the key securely; create issue works end-to-end
- [ ] Errors surfaced when the key/base URL is wrong
- [ ] No key leaked into settings.json plaintext (verify secret storage)
**Test cases (later):**
- Normal: sign in → create issue → issue URL opened
- Empty/whitespace/long: blank key/title → prompt error; long title handled
- Wrong types: invalid key → 401 surfaced readably
- SQLi/XSS: title sent through normal API validation
- Auth/role: key role respected (guest cannot create)
- Double-submit/parallel: double command run → two issues (document)
- External failure: API unreachable → error toast; timeout handled
- Data scale: n/a
- Refresh: n/a
**UI checks:** VS Code notifications/prompts (not the web UI); no unhandled promise rejections in the extension host console.
**Depends on:** API-02, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AI-01 · Issue summaries

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/issue-summary.tsx, app/api/teams/[teamId]/issues/[issueId]/summary/route.ts, lib/ai.ts, prisma/schema.prisma (Issue.summaryText/summaryHash)
**Expected behavior:** The issue page offers a summary generated by the AI model (AI_API_KEY) or a keyword/extractive fallback without it. Summary cached via summaryHash so unchanged descriptions don't regenerate. Also in MCP `summarize_issue`.
**Acceptance criteria:**
- [ ] Summary generated and cached; regenerates when the description changes
- [ ] Fallback works without AI key
- [ ] Guest access per read scope
**Test cases (later):**
- Normal: long description → summary appears; edit description → new summary
- Empty/whitespace/long: empty description → no summary / message; huge description bounded
- Wrong types/emoji/non-English: CJK/emoji description summarized; fallback extracts readable text
- SQLi/XSS: summary output escaped (rendered as text)
- Auth/role: guest on restricted issue → 404
- Double-submit/parallel: double-click summarize → one generation (verify caching)
- External failure: AI timeout → fallback used, no error page
- Data scale: summary of a 100KB description bounded
- Refresh/back/two tabs: cached summary consistent
**UI checks:** summary block placement, collapsed/expanded states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### AI-02 · Triage suggestions

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/triage-suggest.tsx, lib/ai.ts, lib/triage.ts, app/t/[teamSlug]/triage/page.tsx, MCP suggest_triage
**Expected behavior:** The Suggest control offers status, priority, labels and assignee for an issue — from the AI model when configured, otherwise a keyword heuristic. Suggestions apply only when accepted.
**Acceptance criteria:**
- [ ] Suggestions relevant and applied on accept
- [ ] Fallback heuristic works without AI key
- [ ] MCP suggest_triage parity
**Test cases (later):**
- Normal: "Fix login crash" → suggests bug label + High; accept applies
- Empty/whitespace/long: empty title → no suggestion; very long text bounded
- Wrong types/emoji/non-English: CJK/emoji titles → sane suggestion or none
- SQLi/XSS: suggestions escaped; label names matched against existing labels only
- Auth/role: members can suggest+apply; guest read-only
- Double-submit/parallel: double-click suggest → one request (debounce)
- External failure: AI timeout → fallback; rate-limited → message
- Data scale: n/a
- Refresh/back/two tabs: applied suggestion persists
**UI checks:** suggestion popover, accept/dismiss controls, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-28, ISSUE-27
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-01 · GitHub webhook and PR automation

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/github/webhook/route.ts, lib/github.ts, lib/github-events.ts, lib/github-pulls.ts, tests/unit/github-webhook.test.ts, .env.example (GITHUB_WEBHOOK_SECRET, GITHUB_TOKEN)
**Expected behavior:** HMAC-verified webhook: a PR mentioning the team key (`ACM-123`) is stored as a GitHub link on that issue; opening the PR starts the issue; merging completes it ("fixes ACM-123" or the team's githubMergeCompletes switch). With GITHUB_TOKEN set, issue status changes post a comment on the linked PR linking back. Verk never merges PRs.
**Acceptance criteria:**
- [ ] Valid signature required; invalid rejected
- [ ] Mention/open/merge rules apply correctly
- [ ] Status-change comments posted when token set
**Test cases (later):**
- Normal: PR event mentioning ACM-12 → link appears; merge → issue Done
- Empty/missing: unset secret → 404; payload without mention → ignored 200
- Wrong types: malformed JSON → 400; non-PR event types ignored gracefully
- SQLi/XSS: PR titles escaped; branch names sanitized
- Auth/role: signature is the auth; team repo must match settings
- Double-submit/parallel: GitHub retry of same delivery → no duplicate links (idempotency — verify)
- External failure: GITHUB_TOKEN API failure commenting → soft fail, webhook still 200
- Data scale: repo with 100 PRs/day fine
- Refresh: n/a
**UI checks:** PR link rows on the issue page, status badges, light/dark, console errors.
**Depends on:** TEAM-04, ISSUE-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-02 · GitLab webhook

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/gitlab/webhook/route.ts, lib/gitlab-events.ts, tests/unit/gitlab-events.test.ts, .env.example (GITLAB_WEBHOOK_SECRET), prisma/schema.prisma (Team.gitlabProject)
**Expected behavior:** POST /api/gitlab/webhook with "Merge request events" and GITLAB_WEBHOOK_SECRET as the token. MRs mentioning `ENG-12` link to the issue; opening starts it; merging finishes it ("fixes ENG-12" or merge-completes) — same rules as GitHub. The team's gitlabProject must match the project path.
**Acceptance criteria:**
- [ ] Secret-verified; project matched; mention/open/merge rules apply
- [ ] Unset secret → 404
**Test cases (later):**
- Normal: MR event mentioning ACM-12 → link; merge → Done
- Empty/missing: wrong secret → 401; non-MR event → ignored
- Wrong types: malformed payload → 400
- SQLi/XSS: MR titles escaped
- Auth/role: token is the auth; team project match required
- Double-submit/parallel: GitLab retry → idempotent (verify)
- External failure: n/a
- Data scale: n/a
- Refresh: n/a
**UI checks:** MR link rows on the issue page, light/dark, console errors.
**Depends on:** TEAM-04, INT-01 (shared rules)
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-03 · Slack command, mention, shortcut

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/slack/command/route.ts, app/api/slack/events/route.ts, app/api/slack/interactivity/route.ts, lib/slack.ts, lib/services/slack-events.ts, lib/services/slack-intake.ts, docs/slack-app-manifest.json, tests/unit/slack-command.test.ts, tests/unit/slack-intake.test.ts, tests/unit/slack-routes.test.ts
**Expected behavior:** Slack app (manifest in docs): `/verk <title>`, `/verk customer:Acme <title>`, `/verk assign <n> <email>`, `/verk status <n> <status>`; @Verk mention creates an issue and replies in-thread; the "Create Verk issue" message shortcut turns any message into an issue with a link back. Users act as the Verk member with the same email, with that member's role (never owner); non-members and guests can't create. Workspace/channel mapped in Team settings, SLACK_TEAM_SLUG fallback. 5-minute replay window; Slack's 3-second retries ignored (nothing created twice).
**Acceptance criteria:**
- [ ] All four commands + mention + shortcut work
- [ ] Signature + replay window enforced; retries idempotent
- [ ] Non-members/guests refused
**Test cases (later):**
- Normal: /verk Fix login → issue created, Slack reply with link
- Empty/whitespace/long: /verk with no title → usage message; 2k-char title handled
- Wrong types: invalid assign/status arguments → error reply
- SQLi/XSS: Slack text escaped in the created issue; replies safely formatted
- Auth/role: non-member email → refused; guest role → refused; signature required
- Double-submit/parallel: Slack retry within 5 min → one issue
- External failure: Verk→Slack reply failure → issue still created (verify)
- Data scale: n/a
- Refresh: n/a
**UI checks:** Slack-side messages (not web UI); the issue page shows the Slack link.
**Depends on:** TEAM-04, ISSUE-01, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-04 · Slack unfurls and notifications

**Priority:** P2 · **Status:** NOT STARTED
**Files:** lib/slack-unfurl.ts, lib/services/slack-unfurl.ts, app/api/slack/events/route.ts (link_shared), docs/slack-app-manifest.json (links:read/write scopes), tests/unit/slack-notify.test.ts
**Expected behavior:** With links:read/links:write scopes, pasted Verk issue links unfurl in Slack with title/status. Creation, assignment, status changes and comments post once to the team's channel (or SLACK_CHANNEL) through the bot — or the team's incoming webhook when no bot; never both.
**Acceptance criteria:**
- [ ] Issue links unfurl with correct data
- [ ] One channel post per event (bot or webhook, never both)
- [ ] Disabled/empty config → no attempts, no errors
**Test cases (later):**
- Normal: paste ACM-1 link in Slack → unfurl shows title; comment → one channel post
- Empty/missing: no channel id + no SLACK_CHANNEL → post skipped silently
- Wrong types: malformed unfurl payload → ignored
- SQLi/XSS: issue titles escaped in Slack messages (mrkdwn-safe)
- Auth/role: unfurls respect nothing sensitive (titles only — verify restricted issues don't unfurl for non-members)
- Double-submit/parallel: Slack event retries → one post (idempotency — verify)
- External failure: Slack API down → soft fail, no retries storm
- Data scale: n/a
- Refresh: n/a
**UI checks:** Slack-side rendering; console errors on the events route.
**Depends on:** INT-03, TEAM-04
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-05 · Email intake

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/email/route.ts, lib/email-intake.ts, tests/unit/email-intake.test.ts, .env.example (EMAIL_INTAKE_TOKEN)
**Expected behavior:** A mail provider's inbound webhook posts JSON to /api/teams/{teamId}/email with the bearer. A message becomes a backlog (triage) issue: subject (Re:/Fwd: stripped) as title, quoted replies/signatures cut, sender noted on top; sender domain matched to a customer (new customer created otherwise; free webmail never matches). Auto-replies, bounces, no-reply and mailing-list traffic dropped with 200. Provider retries with the same message id return the same issue. 60 req/min/IP. Plain text only; attachments not imported. Off (404) while the token is unset.
**Acceptance criteria:**
- [ ] Message → triage issue with cleaned body + customer link
- [ ] Idempotent per message id; robots dropped
- [ ] 404 without token; 401 wrong token
**Test cases (later):**
- Normal: inbound mail → ACM-n in triage, sender noted, customer matched by domain
- Empty/missing: empty subject/body → handled (title fallback); missing message id → processed once (verify)
- Wrong types/emoji/non-English: HTML mail reduced to text; CJK/emoji subjects stored
- SQLi/XSS: body shown through the Markdown renderer (no HTML execution); headers escaped
- Auth/role: bearer is the auth; team must exist
- Double-submit/parallel: provider retry → same issue, no duplicate
- External failure: malformed provider schema → 400, provider sees non-200 and retries per contract
- Data scale: 60/min limit enforced; bursts → 429
- Refresh: n/a
**UI checks:** Not UI-facing; the created issue renders the cleaned text.
**Depends on:** ISSUE-27, PLAN-12, SEC-02
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-06 · Sentry intake

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/sentry/route.ts, lib/sentry.ts, tests/unit/sentry.test.ts, .env.example (SENTRY_WEBHOOK_SECRET)
**Expected behavior:** A Sentry internal integration posts to /api/teams/{teamId}/sentry; trusted only if Sentry-Hook-Signature is the HMAC-SHA256 of the raw body. Only issue→created and event_alert handled (others ignored with 200). fatal→Urgent, error→High, warning→Medium, else Low; the Sentry link attached. Sentry issue id is the idempotency key — one Verk issue per Sentry issue. Off (404) while the secret is unset.
**Acceptance criteria:**
- [ ] Signed issue → one triage issue with correct priority + link
- [ ] Repeats/retries map to the same issue
- [ ] 404 without secret; signature required
**Test cases (later):**
- Normal: signed created event → ACM-n Urgent with Sentry link
- Empty/missing: unassigned/resolved events → 200 ignored
- Wrong types: malformed body → 400; wrong signature → 401
- SQLi/XSS: Sentry titles escaped
- Auth/role: signature is the auth
- Double-submit/parallel: duplicate alerts → one issue (idempotency key)
- External failure: n/a
- Data scale: n/a
- Refresh: n/a
**UI checks:** Not UI-facing; the created issue shows the Sentry link.
**Depends on:** ISSUE-27
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-07 · Linear import

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/import/page.tsx, components/csv-import.tsx, components/import-settings-forms.tsx, lib/import/linear-csv.ts, lib/import/linear-pages.ts, lib/services/import.ts, lib/actions/import.ts
**Expected behavior:** Import from Linear via CSV upload or a Linear API key (paged, capped at 2,000 issues). Maps titles, descriptions, states, priorities, labels, assignees, cycles into the team's data with a preview before commit.
**Acceptance criteria:**
- [ ] CSV path imports with field mapping and preview
- [ ] API path pages results and stops at 2,000
- [ ] Re-import doesn't duplicate (verify strategy: skip by id/title)
**Test cases (later):**
- Normal: small CSV → issues created with labels/priorities mapped
- Empty/whitespace/long: empty CSV → clear error; CSV with 2,001 rows → truncated with notice
- Wrong types/emoji/non-English: malformed CSV columns → mapping errors; CJK/emoji content imported
- SQLi/XSS: CSV content escaped on render; file parsed safely (no formula eval)
- Auth/role: admins only (verify); guest blocked
- Double-submit/parallel: double import click → one import (disable/lock — verify)
- External failure: Linear API timeout mid-page → resumable or clear error
- Data scale: 2,000-issue import completes without hanging the UI
- Refresh/back/two tabs: refresh mid-import → clear state message (verify)
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, mapping selects, preview table, progress, keyboard nav, console errors.
**Depends on:** TEAM-03, ISSUE-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-08 · Generic CSV import

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/settings/import/csv/page.tsx, lib/import/generic-csv.ts, lib/services/import-generic.ts
**Expected behavior:** Upload any CSV, map columns to Verk fields, preview, then import. Validation shows per-row errors before commit.
**Acceptance criteria:**
- [ ] Column mapping + preview + import round-trip
- [ ] Row errors surfaced pre-commit
- [ ] Large files bounded
**Test cases (later):**
- Normal: 50-row CSV with title/priority columns → imported
- Empty/whitespace/long: header-only CSV → nothing to import message; huge file → size limit error
- Wrong types/emoji/non-English: unmapped columns ignored; unicode content imported
- SQLi/XSS: cell content escaped; formula-looking cells neutralized on export paths
- Auth/role: admins only (verify)
- Double-submit/parallel: double import → blocked or deduped (verify)
- External failure: n/a
- Data scale: 5k-row import with progress
- Refresh/back/two tabs: refresh loses unmapped state (acceptable — verify messaging)
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, mapping UI, preview, error rows, keyboard nav, console errors.
**Depends on:** INT-07
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-09 · Issue export

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/export/route.ts, app/t/[teamSlug]/settings/export/page.tsx, lib/export.ts, lib/services/export.ts
**Expected behavior:** GET /api/teams/{id}/export?format=csv|json&archived=1 downloads every issue with status, estimate, people, project, cycle, labels, parent, due date and timestamps. Members and above; capped at 20,000 rows; spreadsheet-formula titles neutralized; CSV opens cleanly in Excel. Excludes comments, attachments, activity (documented). Exports are audited.
**Acceptance criteria:**
- [ ] CSV and JSON shapes correct; archived flag works
- [ ] Formula-neutralized titles; Excel-clean CSV
- [ ] 20k cap enforced; guest refused; export audited
**Test cases (later):**
- Normal: export → 200 CSV with header row; JSON parses
- Empty/whitespace/long: team with 0 issues → header-only CSV; team over cap → truncated/notice (verify)
- Wrong types/emoji/non-English: unicode titles round-trip in both formats
- SQLi/XSS: `=cmd|...` titles neutralized; JSON served with no-store headers
- Auth/role: guest → 403; cross-team → 404; audit entry written
- Double-submit/parallel: two exports → both fine
- External failure: DB timeout → 500 JSON error
- Data scale: 20k rows streams without memory blowup (verify)
- Refresh: n/a
**UI checks:** export page controls, format/archived toggles, download states, light/dark, mobile widths, keyboard nav, console errors.
**Depends on:** ISSUE-02, SET-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-10 · Outbound webhooks and delivery log

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/webhooks-form.tsx, app/t/[teamSlug]/settings/webhooks/page.tsx, app/api/teams/[teamId]/webhooks/route.ts, .../webhooks/[webhookId]/route.ts, lib/webhook-delivery.ts, lib/webhook-sign.ts, lib/services/webhooks.ts, tests/unit/webhook-delivery.test.ts, prisma/schema.prisma (Webhook, WebhookDelivery)
**Expected behavior:** Admins register HTTPS endpoints with selected events and a secret (shown once). Deliveries are HMAC-signed, logged per attempt with status/response, retried with backoff (a team's overdue retries run when it fires another event; the daily cron sweeps the rest), and manually retryable from Settings. SSRF guard refuses private addresses (WEBHOOK_ALLOW_PRIVATE=1 only for local dev). Delivery log pruned after 14 days.
**Acceptance criteria:**
- [ ] Create webhooks (secret shown once); deliveries signed and logged
- [ ] Retries with backoff; manual retry works; log pruned at 14 days
- [ ] SSRF guard blocks private URLs by default
**Test cases (later):**
- Normal: register endpoint → fire event → delivery logged delivered with 2xx
- Empty/whitespace/long: invalid URL → readable error (prior fix: localhost URLs no longer crash the page); secret rotation handling
- Wrong types: non-HTTPS refused; huge payload bounded
- SQLi/XSS: URL validated; log bodies escaped when rendered
- Auth/role: admins only; guest blocked; signature secret never re-displayed
- Double-submit/parallel: event storm → deliveries queued, ordered; endpoint receiving duplicates on retry is documented behavior
- External failure: endpoint 500/timeout → retries with backoff, eventually failed; endpoint down entirely → failed status with lastError
- Data scale: 1k deliveries listed/paged; prune keeps table bounded
- Refresh/back/two tabs: manual retry updates the row
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, delivery table, status chips, retry buttons, keyboard nav, console errors.
**Depends on:** TEAM-03, SET-03, JOB-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-11 · REST hooks

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/teams/[teamId]/hooks/route.ts
**Expected behavior:** Zapier-style hook management: subscribe (POST) and unsubscribe (DELETE) REST hooks with sample payloads documented; hooks fire on the same events as webhooks.
**Acceptance criteria:**
- [ ] Subscribe returns 201; unsubscribe 204; sample payloads accurate
- [ ] Auth + role required (admin)
**Test cases (later):**
- Normal: subscribe → 201 → event fires → hook receives POST → unsubscribe → 204
- Empty/whitespace/long: missing URL → 400; long URL handled
- Wrong types: wrong body shape → 400
- SQLi/XSS: URL validated (SSRF guard applies — verify)
- Auth/role: member/guest → 403; no key → 401
- Double-submit/parallel: double subscribe → one hook or two (verify dedupe)
- External failure: hook endpoint failing → same retry semantics as webhooks (verify shared engine)
- Data scale: n/a
- Refresh: n/a
**UI checks:** Not UI-facing (API-only).
**Depends on:** API-02, INT-10
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-12 · SCIM provisioning

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/scim/Users/route.ts, .../Users/[id]/route.ts, .../Groups/route.ts, .../Groups/[id]/route.ts, .../ServiceProviderConfig/route.ts, .../ResourceTypes/route.ts, lib/scim.ts, lib/scim-page.ts, lib/services/scim-groups.ts, scripts/scim-smoke.ts, tests/unit/scim-users.test.ts, tests/unit/scim-groups.test.ts, .env.example (SCIM_TOKEN)
**Expected behavior:** RFC 7644 endpoints with `Authorization: Bearer $SCIM_TOKEN`, application/scim+json bodies including errors. Users: list/create (userName only; optional teamId for membership), get/put/patch/delete; active:false or DELETE deactivates (sessions, password, OAuth, SAML and API keys all stop). Groups map to teams; PATCH supports add/remove/replace on members (owners never removed or demoted); POST /Groups links to an existing team by displayName/externalId, never creates. Unknown users skipped, not created. Discovery: ServiceProviderConfig (bulk unsupported) + ResourceTypes.
**Acceptance criteria:**
- [ ] Full user lifecycle works; deactivation blocks every sign-in path
- [ ] Group membership sync with owner protections
- [ ] Discovery endpoints valid; errors are scim+json
**Test cases (later):**
- Normal: create user with teamId → member; PATCH active:false → sign-in refused everywhere; group PATCH add/remove → membership updates
- Empty/missing: create without userName → 400 scim+json; unknown group → 404
- Wrong types: malformed PATCH ops → 400; wrong filter syntax → 400
- SQLi/XSS: filters parsed safely; names escaped in outputs
- Auth/role: bearer required (401 without); owners never demoted/removed whatever the IdP sends
- Double-submit/parallel: two group PATCHes racing → deterministic membership
- External failure: n/a
- Data scale: 1k-user list paginated (startIndex/count per RFC — verify)
- Refresh: n/a
**UI checks:** Not UI-facing; smoke script validates a live server.
**Depends on:** AUTH-02, TEAM-08
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### INT-13 · OAuth apps

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/oauth-settings.tsx, app/t/[teamSlug]/settings/oauth/page.tsx, app/oauth/authorize/page.tsx, app/api/oauth/token/route.ts, lib/oauth.ts, lib/actions/oauth.ts, lib/services/oauth.ts, prisma/schema.prisma (OAuthApp, OAuthCode), tests/unit/oauth-pkce.test.ts
**Expected behavior:** Team admins register OAuth apps (name, redirect URIs; public clients allowed with PKCE only). Authorization-code flow at /oauth/authorize (consent screen) and POST /api/oauth/token; codes are one-time, 10-minute, stored hashed. Issued tokens are ordinary scoped API keys linked to the app — revoking the app revokes them. Pruned by the daily cron.
**Acceptance criteria:**
- [ ] Register app → consent → code → token (with PKCE verification)
- [ ] Public client (no secret) works with PKCE; confidential requires secret
- [ ] Revoking the app kills its tokens; codes expire and are single-use
**Test cases (later):**
- Normal: register app → authorize → code → exchange → call API with the token
- Empty/missing: blank name/redirect → refused; expired code → error; reused code → error
- Wrong types: mismatched redirect_uri → refused; wrong code_challenge → refused
- SQLi/XSS: app names escaped on the consent screen; redirect URIs validated exactly
- Auth/role: only admins register; consent requires the signed-in user; tokens capped by the app + user role
- Double-submit/parallel: double code exchange → one success; parallel authorize → distinct codes
- External failure: n/a
- Data scale: many apps listed; expired codes pruned
- Refresh/back/two tabs: refresh on consent → restart cleanly
**UI checks:** consent screen at 360/768/1024/1440, allow/deny states, app list, secret shown once, light/dark, keyboard nav, console errors.
**Depends on:** API-02, TEAM-03, JOB-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### JOB-01 · Daily maintenance cron

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/api/cron/cycles/route.ts, lib/services/cycles.ts (advanceDueCycles), lib/services/issues.ts (purgeArchivedIssues), lib/services/cycle-analytics.ts (snapshotActiveCycles), lib/services/audit.ts (pruneAuditLog), lib/services/oauth.ts (pruneOAuthCodes), lib/services/webhooks.ts (retryDueDeliveries, pruneDeliveries), vercel.json
**Expected behavior:** One authorized daily run (CRON_SECRET) that: advances due cycles, purges issues archived >30 days, snapshots running cycles for burndown, prunes the audit log to retention, drops unredeemed OAuth codes, retries due webhook deliveries, and prunes the 14-day delivery log. Returns counts.
**Acceptance criteria:**
- [ ] All seven maintenance tasks run and report counts
- [ ] Idempotent re-runs within a day (snapshot upsert per cycle+day)
- [ ] 404 without secret; 401 wrong bearer
**Test cases (later):**
- Normal: authorized GET → JSON counts; verify each effect in data
- Empty/missing: nothing to do → zero counts, 200
- Wrong types: n/a
- SQLi: n/a
- Auth/role: secret gates the route
- Double-submit/parallel: two runs same day → snapshot not duplicated (composite id), purge idempotent
- External failure: DB blip mid-run → 500, next run recovers; partial task failures isolated per task (verify ordering tolerance)
- Data scale: 10k archived purges, 500 cycles snapshotted within the cron budget
- Refresh: n/a
**UI checks:** Not UI-facing; effects visible in cycle analytics and archive.
**Depends on:** DEVOPS-04
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### JOB-02 · Demo reset

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/api/cron/demo-reset/route.ts, app/api/demo/reset/route.ts, prisma/seed.ts, .env.example (DEMO_RESET_SECRET)
**Expected behavior:** The demo host resets daily at 12:00 UTC via cron (CRON_SECRET) or on demand via POST /api/demo/reset with the x-demo-reset-secret header — restoring the seeded demo dataset. Guarded to DEMO_MODE hosts.
**Acceptance criteria:**
- [ ] Cron + manual reset both restore seed data
- [ ] Refused on non-demo hosts; secrets required
- [ ] Reset leaves demo login working
**Test cases (later):**
- Normal: reset → demo data restored, demo@verk.dev signs in
- Empty/missing: missing secret → 404/401; non-demo host → refused
- Wrong types: wrong header name → refused
- SQLi: n/a
- Auth/role: secret is the auth; DEMO_MODE gate
- Double-submit/parallel: two resets racing → one coherent dataset (verify locking/truncation order)
- External failure: reset mid-way → re-run completes (seed upserts are idempotent)
- Data scale: full reseed within cron budget
- Refresh: n/a
**UI checks:** Not UI-facing; demo banner remains accurate after reset.
**Depends on:** DEVOPS-04, DATA-03, AUTH-15
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### MKT-01 · Landing page

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/(marketing)/page.tsx, app/(marketing)/layout.tsx, components/landing/hero-showcase.tsx, product-board-visual.tsx, feature-tabs.tsx, comparison-matrix.tsx, mcp-showcase.tsx, deploy-walkthrough.tsx, tradeoffs-card.tsx, components/marketing-navbar.tsx
**Expected behavior:** Public marketing home: hero with product board visual, feature tabs, Linear comparison matrix, MCP showcase, deploy walkthrough, tradeoffs, navbar with docs/about/login. Serves as the signed-out destination.
**Acceptance criteria:**
- [ ] All sections render with accurate content
- [ ] Navbar links work; login CTA present
- [ ] Responsive and theme-aware
**Test cases (later):**
- Normal: visit / → sections in order; CTA → /login
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static content; no injection surface
- Auth/role: public; signed-in users may still view (verify header state)
- Double-submit/parallel: n/a
- External failure: image/asset failure → graceful
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, 360/768/1024/1440, hover/focus states, mobile menu, keyboard nav, console errors.
**Depends on:** SEO-01, RESP-01, SET-04
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### MKT-02 · Docs page

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/(marketing)/docs/page.tsx
**Expected behavior:** Public /docs feature guide covering offline/PWA, MCP, deploy steps, and the product surface (anchors used by README links like /docs#offline).
**Acceptance criteria:**
- [ ] Content renders with working anchors
- [ ] Publicly accessible; in sitemap
**Test cases (later):**
- Normal: open /docs → sections; anchor #offline scrolls
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static content
- Auth/role: public
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: anchor navigation via back button works
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, code blocks, keyboard nav, console errors.
**Depends on:** SEO-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### MKT-03 · About page

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/(marketing)/about/page.tsx
**Expected behavior:** Public /about page describing the project (MIT, self-host, Vercel+Neon).
**Acceptance criteria:**
- [ ] Renders; linked from the navbar; in sitemap behavior consistent (verify inclusion)
**Test cases (later):**
- Normal: open /about → content
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static
- Auth/role: public
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** SEO-01
**Suspected bugs:** sitemap.ts lists /, /docs, /login, /onboarding but not /about — verify whether that's intentional.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OBS-01 · Error pages

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/error.tsx, app/global-error.tsx, components/dev-warning-filters.tsx
**Expected behavior:** Route errors show "Something went wrong" with an error digest and Try again / Go to teams; root-layout errors show the global fallback with Reload. Errors are logged (console + instrumentation onRequestError). The known dev-only HeroUI PressResponder warning is filtered, not chased.
**Acceptance criteria:**
- [ ] Throwing view → error boundary with working reset
- [ ] Digest shown; no raw stack to users
- [ ] Global fallback renders for layout-level failures
**Test cases (later):**
- Normal: force a throw → boundary appears → Try again recovers
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: error messages don't reflect user input unsafely
- Auth/role: signed-out on error page → links route to login
- Double-submit/parallel: double reset click → single recovery
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: refresh after error → clean load
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, button states, keyboard nav, console errors (expected one logged error).
**Depends on:** LOG-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OBS-02 · Not-found page

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/not-found.tsx
**Expected behavior:** Unknown addresses render a styled 404 ("This page isn't here") with a signed-in-aware CTA (Go to your teams vs Log in) and Home; title "Page Not Found". Team slugs that don't exist 404 without naming the team.
**Acceptance criteria:**
- [ ] 404 renders with correct CTA per auth state
- [ ] Title/metadata correct
**Test cases (later):**
- Normal: unknown URL → 404 page; signed-in → teams CTA
- Empty/missing: root-level odd paths → 404
- Wrong types: encoded/odd URLs → 404, no crash
- SQLi/XSS: the URL is never reflected unescaped
- Auth/role: CTA differs by session
- Double-submit/parallel: n/a
- External failure: auth check failure inside not-found → defaults to signed-out (verify)
- Data scale: n/a
- Refresh/back/two tabs: back returns to the previous page
**UI checks:** alignment, spacing, overflow, light/dark, 360/768/1024/1440, focus states, keyboard nav, console errors.
**Depends on:** AUTH-04
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OBS-03 · Loading states

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/t/[teamSlug]/loading.tsx, app/t/[teamSlug]/layout.tsx (Suspense fallbacks), components/submit-button.tsx
**Expected behavior:** The team segment shows a loading UI during navigation; the sidebar renders a skeleton fallback via Suspense; submit buttons show pending states during server actions.
**Acceptance criteria:**
- [ ] Slow navigation shows the loading UI, then content
- [ ] No layout shift between skeleton and content (verify sizing)
**Test cases (later):**
- Normal: throttle network → navigate → skeleton → content
- Empty/missing: instant loads skip the skeleton gracefully
- Wrong types: n/a
- SQLi/XSS: n/a
- Auth/role: n/a
- Double-submit/parallel: rapid navigation → no stuck skeleton
- External failure: errored load → error boundary, not infinite skeleton
- Data scale: slow query page → skeleton persists appropriately
- Refresh/back/two tabs: refresh keeps skeleton → content flow
**UI checks:** skeleton alignment vs final content, light/dark, 360/768/1024/1440, pending button states, console errors.
**Depends on:** RESP-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### OBS-04 · Empty states

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/empty-state.tsx (shared), used across lists (drafts, docs, triage, inbox, releases, views, templates, customers)
**Expected behavior:** Every list view renders a shared empty state with a clear next action (e.g., Drafts: "No drafts — save one from New issue"). My Issues for a user with nothing assigned says so correctly rather than showing the create-first-issue pitch.
**Acceptance criteria:**
- [ ] Each list has a tailored empty state with guidance
- [ ] Distinguish "nothing assigned to you" from "team has no issues"
**Test cases (later):**
- Normal: new team → issues empty state; drafts → no-drafts state
- Empty/missing: all covered views enumerated and verified
- Wrong types: n/a
- SQLi/XSS: static copy
- Auth/role: guest sees appropriate empty states (scoped)
- Double-submit/parallel: n/a
- External failure: errored list → error state, not a false empty state (verify)
- Data scale: n/a
- Refresh/back/two tabs: after creating the first item, the empty state disappears
**UI checks:** alignment, spacing, iconography, light/dark, 360/768/1024/1440, CTA focus, keyboard nav, console errors.
**Depends on:** ISSUE-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### A11Y-01 · Accessibility

**Priority:** P1 · **Status:** NOT STARTED
**Files:** styles/globals.css (WCAG AA palette), components/ui/* (react-aria controls), lib/appearance.ts (contrast mode), app/layout.tsx (lang), eslint-plugin-jsx-a11y config
**Expected behavior:** React Aria components everywhere (labels, focus management, keyboard); palette kept ≥4.5:1 in both themes with dark-specific semantic overrides; higher-contrast option; `lang` set per locale; design-system audit at zero violations (per AGENTS.md).
**Acceptance criteria:**
- [ ] Lighthouse a11y ≥ 95 on core screens (list, board, issue, settings)
- [ ] Keyboard-only pass over the core journey
- [ ] No color-only meaning (badges have text/icons)
**Test cases (later):**
- Normal: keyboard walk sign-in → issues → create → board drag (keyboard sensor)
- Empty/missing: screen-reader names on icon-only buttons
- Wrong types: n/a
- SQLi/XSS: n/a
- Auth/role: n/a
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: long lists announce counts
- Refresh/back/two tabs: focus restored after dialogs close
**UI checks:** focus rings visible both themes, contrast measured via computed styles, 360/768/1024/1440, screen-reader spot checks, console errors.
**Depends on:** SET-04, RESP-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### RESP-01 · Responsive layout

**Priority:** P1 · **Status:** NOT STARTED
**Files:** components/app-sidebar.tsx, components/app/keyboard-shell.tsx, app/t/[teamSlug]/layout.tsx, styles/globals.css
**Expected behavior:** The app shell (sidebar + main) works from phone to desktop: collapsible sidebar on small screens, no horizontal overflow on the issues list at 390/768/1440 (prior verification), touch targets adequate, board scrolls horizontally on small screens.
**Acceptance criteria:**
- [ ] No horizontal overflow at 360/768/1024/1440 on core screens
- [ ] Sidebar usable on mobile (hamburger/overlay)
- [ ] Touch drag works on the board (verify)
**Test cases (later):**
- Normal: walk core screens at each width
- Empty/missing: tiny content and huge content both fit
- Wrong types: very long words/URLs wrap or truncate
- SQLi/XSS: n/a
- Auth/role: n/a
- Double-submit/parallel: rotate device mid-session → layout adapts
- External failure: n/a
- Data scale: 10k-issue list on mobile
- Refresh/back/two tabs: resize keeps scroll position reasonably
**UI checks:** alignment, spacing, sizing, text overflow, light/dark, all four widths, hover/focus/disabled states, modals on mobile, keyboard nav, console errors.
**Depends on:** none (cross-cutting)
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### SEO-01 · Metadata, robots, sitemap

**Priority:** P2 · **Status:** NOT STARTED
**Files:** app/layout.tsx (metadata/viewport), app/robots.ts, app/sitemap.ts, app/icon.svg, public/manifest.webmanifest, config/site.ts
**Expected behavior:** Metadata API sets title template ("%s - Verk"), description, manifest link, icons, apple web app tags. robots.txt allows /, /login, /onboarding, /docs and disallows /api/, /t/, /w/, /~offline, with sitemap pointer. Sitemap lists public pages only. Locale-aware `lang`.
**Acceptance criteria:**
- [ ] Titles correct across pages (Privacy - Verk, no doubling — prior fix)
- [ ] robots/sitemap valid and reference AUTH_URL
- [ ] Icons/manifest wired
**Test cases (later):**
- Normal: view-source on /, /docs, /privacy → correct meta
- Empty/missing: AUTH_URL unset → fallback base used (verify)
- Wrong types: n/a
- SQLi/XSS: static metadata
- Auth/role: private pages carry noindex? (they're disallowed in robots — verify meta too)
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: title updates on navigation
**UI checks:** favicon quality, theme-color meta both schemes, no console errors.
**Depends on:** DEVOPS-01
**Suspected bugs:** sitemap.ts omits /about while robots allows it — verify intentional.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### LEGAL-01 · Privacy policy and terms

**Priority:** P1 · **Status:** NOT STARTED
**Files:** app/(marketing)/privacy/page.tsx, app/(marketing)/terms/page.tsx
**Expected behavior:** Public /privacy and /terms content pages. The privacy page states there is no billing, covers data handling (Neon storage, Clarity on production, account export/erasure). Titles follow the metadata template ("Privacy - Verk" — prior doubling fix).
**Acceptance criteria:**
- [ ] Both pages render with accurate, current content
- [ ] Titles correct (no doubling)
**Test cases (later):**
- Normal: open /privacy and /terms → content, correct titles
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: static content
- Auth/role: public
- Double-submit/parallel: n/a
- External failure: n/a
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** alignment, spacing, overflow (long legal text), light/dark, 360/768/1024/1440, keyboard nav, console errors.
**Depends on:** SEO-01
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### ANALYTICS-01 · Microsoft Clarity

**Priority:** P2 · **Status:** NOT STARTED
**Files:** components/clarity-script.tsx, components/clarity-identify.tsx, lib/clarity.ts, .env.example (NEXT_PUBLIC_CLARITY_PROJECT_ID), tests/unit/clarity.test.ts
**Expected behavior:** Clarity session recording loads only on production deploys with NEXT_PUBLIC_CLARITY_PROJECT_ID set (build-time read; no script in dev/preview or when unset). Identified users are tagged via ClarityIdentify inside the team shell.
**Acceptance criteria:**
- [ ] Script absent when the project id is unset or in dev
- [ ] Script present on production with the id; sessions record
- [ ] User identification fires only signed-in
**Test cases (later):**
- Normal: production build with id → script loads; dev → absent
- Empty/missing: empty id → absent
- Wrong types: malformed id → script errors contained (verify)
- SQLi/XSS: id injected into the script tag safely
- Auth/role: anonymous pages record without identify; team pages identify
- Double-submit/parallel: n/a
- External failure: Clarity blocked by CSP/adblock → app unaffected
- Data scale: n/a
- Refresh/back/two tabs: n/a
**UI checks:** no layout shift from the script, console clean when blocked, light/dark unaffected.
**Depends on:** SEC-01, DEVOPS-01
**Suspected bugs:** CSP must allow Clarity's hosts — verify the allowance is conditional/consistent with the script being production-only.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

### LOG-01 · Logging and error reporting

**Priority:** P2 · **Status:** NOT STARTED
**Files:** instrumentation.ts (onRequestError + config check), console usage across routes, lib/errors.ts, lib/http-error.ts
**Expected behavior:** Unhandled request errors are logged by instrumentation's onRequestError with message, digest, route path/type. Startup config problems are logged loudly. There is no third-party error pipeline (no Sentry SDK for the app itself — lib/sentry.ts is the inbound webhook); HTTP errors return JSON shapes consistently.
**Acceptance criteria:**
- [ ] Request errors logged with digest + route; no PII/secrets in logs
- [ ] JSON error responses consistent across the API
**Test cases (later):**
- Normal: throw in a route → server log entry; client sees the JSON/boundary shape
- Empty/missing: n/a
- Wrong types: n/a
- SQLi/XSS: user input in error messages not logged verbatim where sensitive (verify)
- Auth/role: n/a
- Double-submit/parallel: error storms don't flood unboundedly (verify)
- External failure: n/a
- Data scale: n/a
- Refresh: n/a
**UI checks:** Not UI-facing; verify in server logs and network responses.
**Depends on:** DEVOPS-01, API-03
**Suspected bugs:** None noticed in static reading.
**Results (fill later):** Bugs Found: · Bugs Fixed: · UI Issues Fixed: · Files Changed: · Notes:

## Assumptions

1. **Existing SHIP_REPORT.md replaced.** The repo's previous `SHIP_REPORT.md` (a ~433KB PASSED/BLOCKED test-and-fix report) was overwritten by this report, per the mission's "only create SHIP_REPORT.md" rule. Its findings are preserved where relevant as "prior fix — verify" notes inside per-feature Suspected bugs. `SHIP_PLAN.md` was left untouched.
2. **Canvas replaced by the MD file.** Per instruction, no Cursor Canvas was created; the Feature Table at the top of this file is the single source of truth and carries the exact canvas columns (ID, Feature, Priority, Status, Bugs Found, Bugs Fixed, UI Issues Fixed, Notes).
3. **Report-only pass.** Nothing was executed, tested, built, or changed. Every status is NOT STARTED; priorities, dependencies, and suspected bugs are judgment calls from static code reading.
4. **Feature granularity.** "Every user-facing capability is its own item" was interpreted at the level of a distinct user goal or a distinct machine surface (e.g., Slack commands vs. Slack unfurls are separate; the four SSO methods are separate). This yields 139 items.
5. **"Verify" markers.** Where behavior depends on code paths not fully read (role thresholds on secondary screens, dedupe policies), the acceptance criteria say "verify" instead of asserting — these are the first things to confirm when testing starts.
6. **GAP-01 and GAP-02 are BUILD gaps** and intentionally have no real file lists yet (they don't exist in the code); their per-feature sections describe what to build.
7. **Environment-gated features** (Slack, SAML, SCIM, AI, GitHub/GitLab webhooks, email intake, Sentry, Clarity) are treated as shipped-but-off: their sections test the enabled path and the disabled path.
8. **Test cases are written for a later test phase.** They intentionally include cases that may be N/A per feature and are phrased as instructions, not results.

## Risks

1. **Breadth vs. depth.** 139 features on one codebase means each feature got a compact section; deep edge cases (offline sync interleavings, SCIM PATCH op combos, SAML signature edge cases) will surface only in the test phase.
2. **Environment-dependent verification.** ~15 features need external accounts/secrets (GitHub/GitLab/Slack/SAML IdP/SCIM IdP/Sentry/Resend/Clarity/AI provider/Blob). Without them those sections can only verify the disabled path — the same BLOCKED pattern as the prior report.
3. **Offline/PWA features require a production build.** OFFLINE-02..04 cannot be meaningfully tested on the dev server (SW disabled) — plan a `next build && next start` (or preview) environment for them.
4. **Two-role and two-user flows.** Many sections (presence, claims CAS, invite accept, guest scoping, conflict dialog) need at least two browser sessions with different users; single-session testing will false-pass them.
5. **Known fragile areas called out in AGENTS.md** must be re-verified after any refactor during the fix phase: board DnD guards, PATCH wire shapes (reorder payloads must stay ≤2 keys), offline supersession/404-drop logic, workflow-status pairing.
6. **The prior report's fixes are assumed present but unverified here** (status counts, flow-chart range, dashboard list refresh, audit actor labels, webhook URL crash, status-rule remove control). Each is flagged in the relevant section's Suspected bugs.
7. **Schema oddities** (three migration folders sharing timestamp prefixes; Estimate enum ordering) are low risk today but worth cleaning up before the migration history grows further.