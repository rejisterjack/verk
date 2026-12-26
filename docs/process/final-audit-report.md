# Verk — Final-Phase Audit & Status Report

|                   |                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Report date**   | 15 December 2026                                                                                                             |
| **Commit**        | `a13404d` on branch `dev` (`origin/dev`). `main` is at `0b985c1`, 39 commits behind.                                        |
| **Repository**    | [github.com/rejisterjack/verk](https://github.com/rejisterjack/verk) — MIT                                                   |
| **Audited against** | [vision.md](vision.md) · [roadmap-completion.md](roadmap-completion.md) · the [13 Nov plan](plans/2026-11-13-verk-remaining-linear-features.md) · [ship-plan.md](ship-plan.md) (79 features) · [ship-report.md](ship-report.md) (138 rows) · README and `docs/` |
| **Method**        | Static code review only. **No test suite, build, dev server or deployment was executed.** "Implemented" means the code is present and wired as read — never "verified at runtime". |
| **Verdict**       | **Feature-complete, not yet release-certified.** One functional defect, one stale deploy branch, zero executed acceptance gates, four production rollout flags still opt-in. |

**Status legend** — ✅ Implemented (code present and wired) · 🟡 Partial / gated / needs follow-up · ⚜ Pending (not in code)

## Post-implementation status (15 December 2026)

The Tier 0 and Tier 1 roadmap below was executed the same day. Everything in §5 marked
as a fix or a decision is done and was verified live; the evidence, including what could
not be verified on this machine, is in [live-qa-log.md](live-qa-log.md).

| Roadmap item | State now |
| --- | --- |
| F-1 verification lockout | **Fixed and verified** — a provider-less deploy registers and signs in at once |
| F-2 `dev` ahead of `main` | Commits are on `dev` (now 11 ahead of the build audited above, 50 ahead of `main`); the merge itself is deliberately left to you (D1) |
| F-3 release tag | Deliberately left to you (D1) |
| F-4 rollout flags | **Decided and done** — GA, opt-out kill switches, whole-surface gating verified (ADR 0011) |
| Release gates | `tsc`, `eslint` (0 problems) and a clean production `next build` pass; `mcp:acceptance` 23/23, `perf:gate`, `doctor` 9/9, backup/restore drill. The unit and Playwright suites were **not run**, by instruction |
| F-5…F-7, F-9, F-10 | Fixed (F-8 needs no change) |
| Found live, fixed | Keyboard board moves never crossed a column; a partly built search index went blind; the list cursor and selection were reset by every refresh; a fast `G` chord was dropped; `QA--1` issue keys; a bare team URL 404; a contrast failure and clipped selects on mobile/landing |
| F-11, F-12 | Not changed: landing LCP 462 ms / CLS 0.00 gave no reason to split components; the extension stays minimal |
| Not interactively walked | Triage, releases, insights, roadmap, project documents and nested replies were verified to render and their APIs to answer, not clicked through end to end; the 13 Nov plan keeps its walk box open |
| MCP | Implemented and served: 73 tools, acceptance run 23/23, every tool invoked once. Most write tools were verified for wiring and error contract, not for a successful effect through MCP; two low findings are open (`pin_context` accepts a page that does not exist; `id` vs `issueId` argument names) — see the QA log |
| Remaining to release-certify | Run `bunx vitest run` and `bun run test:e2e` once, finish the interactive walk above, merge `dev → main`, tag |

## Contents

1. [Executive summary](#1-executive-summary)
2. [Feature & Functionality Gap Analysis](#2-feature--functionality-gap-analysis)
3. [Development Progress Tracking](#3-development-progress-tracking)
4. [Technical Audit](#4-technical-audit)
5. [Final Roadmap](#5-final-roadmap)
6. [Appendix A — Evidence and counts](#appendix-a--evidence-and-counts)
7. [Appendix B — Findings index](#appendix-b--findings-index)
8. [Appendix C — Method and limitations](#appendix-c--method-and-limitations)

---

## 1. Executive summary

| Dimension                 | Finding                                                                                                                                                                                                                                                                                                              |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codebase size             | ≈ 95,000 lines of TypeScript across 645 source files: 76 pages, 136 API route files, 97 server actions, 83 service modules, 133 components, 98 Prisma models / 23 enums, 67 migrations                                                                                                                              |
| Planned vs. built         | **Every** feature in the vision, the 12-month roadmap, the 13 Nov plan and all 138 rows of the feature inventory has code. There are **zero** `TODO` / `FIXME` / "coming soon" markers in source.                                                                                                                   |
| Overall code-completeness | **≈ 97 %** of the documented product surface. The remaining 3 % is partial i18n, the deliberately scoped export, and surfaces that stay dark in production until a rollout flag is set.                                                                                                                           |
| Release certification     | **0 % executed.** The ship-plan's 79 features and the ship-report's 138 rows are all still "Not started"; [roadmap-completion.md](roadmap-completion.md) itself says release verification "remains a separate activity".                                                                                            |
| Blocking items            | **F-1** a fresh four-variable deploy locks self-registered users out for 24 hours · **F-2** `dev` is 39 commits ahead of the deployable `main` · **F-3** no git tag exists · **F-4** four major surfaces are opt-in in production                                                                             |
| Recommendation            | Fix F-1, merge `dev → main`, run the gates, decide the rollout flags, tag a release. No new feature work is required to reach the final product.                                                                                                                                                                     |

---

## 2. Feature & Functionality Gap Analysis

### 2.1 Founding vision — "What done looks like"

| #   | Vision requirement                                                                              | Status  | Evidence                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Deploy-to-Vercel button completing with `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_URL` | ✅ / 🟡 | Button in `README.md` and `config/site.ts`; `scripts/vercel-build.mjs` runs `prisma migrate deploy` then `next build --webpack`; `vercel.json` builds only `main`. 🟡 **Step 3 of the journey ("invite teammates, create a team") breaks for a self-registered first user** — see F-1. |
| 2   | Issues, statuses, priorities, cycles, teams end to end                                          | ✅      | `lib/services/issues.ts`, `cycles.ts`, `workflow.ts`, `teams.ts`; revision checks (`ConflictError`), idempotent creates (`MutationReceipt`)                                                                                                                 |
| 3   | Board view and list view                                                                        | ✅      | `components/board-view.tsx` (dnd-kit) with all five AGENTS.md guards present: self-drop no-op (`board-view.tsx:1545`), bounded collision detection, Escape cancel via `dragCancelledRef`, `KeyboardSensor`. `components/issues-list-client.tsx`: J/K/X/S/P/A keys, group and sort in the URL. |
| 4   | A working MCP server an agent can connect to and use                                            | ✅      | `app/api/mcp/route.ts` + `lib/mcp/server.ts`: **73 tools** (counted from `registerTool` calls), `?tools=` toolsets, idempotency keys, runs with undo, per-IP and per-key budgets                                                                                  |
| 5   | Clean README with demo clip and the deploy button front and centre                              | ✅      | `docs/demo.gif`, 14 screenshots and `docs/slack-app-manifest.json` all exist                                                                                                                                                                                  |
| 6   | Open-source repo at github.com/rejisterjack/verk                                                 | ✅      | `git remote` confirmed; `LICENSE` (MIT), `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` present                                                                                                                                                    |

### 2.2 "Remaining Linear features" plan (13 Nov 2026)

| Phase | Item                                          | Status       | Evidence                                                                                                                                                 |
| ----- | --------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1     | Release pipelines (per-pipeline stages)       | ✅           | `Pipeline`, `PipelineStage`, `Release.stageId`; migration `20261114100000_release_pipelines`; `lib/services/releases.ts`                                |
| 1     | Saved insights / dashboards                   | ✅           | `SavedInsight`, `Dashboard`, `DashboardWidget`; `lib/services/dashboards.ts`; `/t/{slug}/dashboards`                                                      |
| 1     | Upcoming cycles from duration and cooldown    | ✅           | `scheduleNextCycle` (`lib/services/cycles.ts:263`), `scheduleNextCycleAction`, auto-creation inside `advanceDueCycles`                                   |
| 1     | Sub-initiatives and a dated roadmap           | ✅           | `Initiative.parentId` + `InitiativeTree` self-relation; `/t/{slug}/roadmap`                                                                              |
| 1     | Documents on a project or initiative          | ✅ (superset) | `Document.projectId` / `initiativeId` **and** the polymorphic `DocumentLink` (project, initiative, phase, issue, milestone)                               |
| 1     | Status automations                            | ✅           | `StatusRule` model; `lib/services/status-rules.ts`; applied in `updateIssue` (`issues.ts:667-672`)                                                       |
| 1     | Deeper replies (capped at three levels)       | ✅           | `lib/comment-depth.ts` → `MAX_COMMENT_DEPTH = 3`                                                                                                         |
| 1     | Intake form from a template                   | ✅           | `/t/{slug}/intake`, `components/intake-form.tsx`, `AskForm` model, `POST /api/teams/{id}/intake`                                                          |
| 1     | _"Walk triage, releases, insights … on localhost"_ | ⚜      | **The only unchecked box in the plan.** The manual QA walk was never recorded.                                                                           |
| 2     | Who-is-viewing presence                       | ✅           | `IssuePresence`, `components/issue-viewers.tsx`, `.../issues/{id}/presence/route.ts`                                                                     |
| 2     | Pull requests for the suggested branch        | ✅           | `lib/github-pulls.ts`, `components/issue-branch.tsx`, `GET /api/teams/{id}/pulls`                                                                        |
| 3     | Slack app (command, mention, shortcut, notify) | ✅          | `app/api/slack/{command,events,interactivity}/route.ts`, `lib/slack.ts`, `lib/services/slack-*.ts`                                                        |
| 3     | Asks → `CustomerRequest` linked to the issue  | ✅           | `addCustomerRequest` called from the intake route, the intake page and the email-intake route                                                            |
| 4     | Issue-only agent that refuses PR/code writes  | ✅           | `app/api/agent/route.ts`: `refusesCodeWrite()`, 404 without `AI_API_KEY`, 15 s timeout, key-role capped                                                  |
| 5     | SCIM Groups                                   | ✅           | `/api/scim/Groups`, `/api/scim/Groups/{id}`, `lib/services/scim-groups.ts`                                                                               |
| 5     | SAML                                          | ✅           | `lib/saml.ts` (`validateInResponseTo: "always"`, replay store `SamlSeen`, 60 s clock skew), four routes                                                  |

The plan's "Not in this plan" list is already outdated in Verk's favour: **GitLab merge requests** (`app/api/gitlab/webhook`), **inbound email intake** (`lib/email-intake.ts`) and an **insights builder** were all shipped anyway.

### 2.3 Twelve-month roadmap — code evidence per month

| Month | Outcome | Evidence in the code | Status |
| --- | --- | --- | --- |
| 1 | Platform kernel | App shell (`app/t/[teamSlug]/layout.tsx`), Auth.js + bcrypt, `Role` RBAC, `lib/services/issues.ts`, workflow statuses, migrations + `vercel-build.mjs` | ✅ |
| 2 | Correctness and parity | `domain-events.ts`, `event-handlers.ts`, `jobs.ts` (11 job kinds), `releases.ts`, documents + revisions, `sessions.ts`, `diagnostics.ts`, `logger.ts` | ✅ |
| 3 | Workspace tenancy | `Team.workspaceId` (required, delete-restricted), `WorkspaceMember`, `WorkspaceInvite`, workspace-enforce migrations | ✅ |
| 4 | Search and knowledge | `SearchDocument` (`tsvector` + `vector(1536)` + `pg_trgm`), `search-index.ts`, `search.ts`, the query language, GraphQL, hot-path indexes | ✅ |
| 5 | Offline and realtime | `lib/offline/*` (outbox, rebase-once, `nextAttemptAt`), `app/sw.ts` (Serwist), SSE route with `Last-Event-ID` resume, PWA components | ✅ |
| 6 | Analytics and portfolio | `AnalyticsSnapshot`, `CycleSnapshot`, `lib/analytics.ts`, SLA + business hours, `portfolio.ts`, `ChangeProposal` | ✅ |
| 7 | Secure integrations | `IntegrationCredential` (AES-256-GCM, key version, rotation), `integration-credentials.ts` | ✅ |
| 8 | Agent governance | `ServiceAccount`, `ApprovalPolicy`, `ChangeProposal`, `agent-claims.ts` (compare-and-set leases) | ✅ |
| 9 | Intelligence and observability | pgvector embeddings with lexical fallback, Sentry (`instrumentation.ts`, `sentry.*.config.ts`), `app/error.tsx`, `app/global-error.tsx` | ✅ |
| 10 | Platform ecosystem | OpenAPI 3.1 document (`lib/openapi/*`, 112 path entries), `sdk/verk.ts`, `scripts/performance-gate.mts` | ✅ |
| 11 | Operations and recovery | `scripts/backup-database.mts`, `scripts/restore-database.mts`, `scripts/verk-doctor.mts`, `scripts/check-migration-drift.mts`, runbooks | ✅ |
| 12 | GA hardening | Bun-native CI with a pgvector Postgres service, the additive-migration test, API-key include optimization, `CREDENTIAL_ENCRYPTION_KEY` | ✅ |

### 2.4 The 138-row feature inventory (`ship-report.md`) — by domain

| Domain | Rows | ✅ | 🟡 | ⚜ | Notes |
| --- | --- | --- | --- | --- | --- |
| DATA / DEVOPS / SEC | 9 | 9 | 0 | 0 | CI lint is now `eslint .` — the earlier "`--fix` can mask failures" bug is fixed |
| AUTH | 15 | 14 | 1 | 0 | 🟡 AUTH-14: email verification only works end to end when Resend is configured (F-1) |
| ACC / TEAM (+ GAP-02 sessions) | 13 | 13 | 0 | 0 | Tracked sessions, leave team, delete team, invites and workspaces are all present |
| API / ISSUE / INBOX | 37 | 37 | 0 | 0 | REST hooks and GraphQL are broader than documented; guest REST access is 403 by decision (GAP-07) |
| SET / OBS / RESP / SEO / LEGAL / MKT / ANALYTICS / LOG | 18 | 17 | 1 | 0 | 🟡 SET-05: i18n covers shared vocabulary and the knowledge editor only; the rest is English |
| PLAN (+ GAP-01 release deletion) | 19 | 19 | 0 | 0 | Dependencies are a list plus a roadmap banner; the drawn graph is a documented DEFER |
| OFFLINE / PWA | 4 | 4 | 0 | 0 | Needs a **production build** to verify — the service worker is disabled in dev |
| API-04…09 / AI | 8 | 8 | 0 | 0 | MCP has 73 tools (the inventory row still says 47); GraphQL has 24 mutations |
| INT (integrations) | 13 | 13 | 0 | 0 | All env-gated; only the "disabled" path is provable by static reading |
| JOB | 2 | 2 | 0 | 0 | `/api/cron/jobs` exists but is unscheduled on the Hobby plan (F-5) |
| **Total** | **138** | **136** | **2** | **0** | **No inventory row is unbuilt** |

**The seven gaps recorded in `ship-plan.md`, re-checked against the code:**

| Gap | Was | Now |
| --- | --- | --- |
| GAP-01 Password reset | BUILD | ✅ **Closed** — `lib/services/password-reset.ts` (30-minute one-time token), `/forgot`, `/reset/[token]`, `sendPasswordResetEmail` |
| GAP-02 Public privacy and terms | BUILD | ✅ **Closed** — `/privacy` and `/terms`, linked from the marketing footer and the register form (`components/auth-form.tsx:371-375`), listed in the sitemap |
| GAP-03 Content-Security-Policy | BUILD | ✅ **Closed** — `lib/security-headers.mjs` emits a CSP on every path. 🟡 It carries `'unsafe-inline'` for scripts (F-6) |
| GAP-04 Docker image | DEFER | Still absent by design — correct |
| GAP-05 Payments | DEFER | Still absent by design — correct |
| GAP-06 Redis | DEFER | Still absent by design — correct (`RateLimitBucket` in Postgres) |
| GAP-07 Guest access to member REST | DEFER | Unchanged: `authenticateRequest` defaults to `MEMBER`, so a guest gets 403 and uses the UI as the client. Acceptable, but a guest's offline client cannot call REST |

### 2.5 Explicitly out of scope (confirmed absent — no action unless the strategy changes)

Payments/billing · Redis or an external queue · Docker · native desktop/mobile shells · merging pull requests from Verk · live cursors and shared text editing (the optional Hocuspocus collaboration persists nothing) · SCIM bulk operations · full-fidelity team export (comments, attachments, activity).

---

## 3. Development Progress Tracking

"Code-complete" is the static estimate of implemented surface against the documented plan. "Runtime-verified" is 0 % throughout because nothing was executed for this audit.

| Layer | Scope (counted in the repository) | Code-complete | Runtime-verified | Status |
| --- | --- | --- | --- | --- |
| **Frontend (UI/UX, components, client logic)** | 76 pages · 5 layouts · 19 loading states · 133 components (123 client) | **≈ 96 %** | 0 % | 🟡 Implemented — verification pending |
| **API / Backend (routes, controllers, middleware)** | 136 API route files · 97 server actions in 30 modules · 83 services · GraphQL · 73 MCP tools · OpenAPI · 11 job kinds | **≈ 98 %** | 0 % | 🟡 Implemented — verification pending |
| **Database / Data layer** | 98 models · 23 enums · 67 migrations · seed · backup/restore · drift check | **≈ 99 %** | 0 % | 🟡 Implemented — verification pending |
| **Third-party integrations & authentication** | 6 sign-in methods · SCIM users + groups · 13 integrations | **≈ 97 %** | 0 % (needs secrets) | 🟡 Implemented, env-gated |

### 3.1 Frontend

**Completed (code present and wired)**

- _Core work surfaces:_ issues list (group, sort, filter in the URL), board (drag-and-drop, keyboard `M` + arrows), issue detail/peek/editor, comments with three-level threads and reactions, sub-issues, relations and duplicates, labels with groups, attachments, drafts, templates, archive/restore, bulk edit.
- _Planning:_ cycles with burndown/velocity/capacity analytics, projects with milestones and phases, initiatives, roadmap with rescheduling, timeline, calendar, releases and pipelines, customers and demand, dashboards, insights and the builder.
- _Navigation and UX:_ ⌘K palette, keyboard shell (`lib/shortcuts/registry.ts`), favorites with folders, global search, inbox and Pulse, triage, presence, live refresh, shortcut help.
- _Settings (20 pages):_ general, members, workflow, labels, templates, automations, webhooks, API keys, API docs, OAuth apps, agents, Ask, Linear/CSV import, export, audit, notifications, appearance, system health.
- _Workspace and knowledge:_ `/w/{slug}` home, portfolio and governance, knowledge spaces, page trees, the Tiptap editor, search, print view, anchored comments, access and sharing panels, the conflict modal.
- _Auth and account:_ login (password, passkey, 2FA step), register, forgot/reset, verify, team and workspace invites, onboarding, account (profile, password, sessions, 2FA, passkeys, privacy, appearance).
- _Platform:_ marketing pages (landing, about, docs, privacy, terms), PWA install prompt / offline banner / conflict modal, responsive shell (mobile top bar, sidebar drawer), error / global-error / not-found pages, pre-paint theme script, the design system in `styles/globals.css`.

**In progress / partial**

- i18n covers the shared vocabulary and the knowledge editor in EN/DE/FR/ES (`lib/i18n.ts`); long-form screens and marketing are English-only.
- Accessibility targets WCAG 2.1 AA, but `docs/accessibility.md` lists screen-reader coverage as "best-effort".
- Team export is issue fields only; project dependencies have a list and a banner but no drawn graph.

**Pending**

- The per-page UI audit (`scripts/ui-audit.js` exists; no run is recorded), the manual "walk" from the 13 Nov plan, and broader browser coverage (13 Playwright specs, ≈ 39 tests, for 138 features).

### 3.2 API / Backend

**Completed (code present and wired)**

- _REST:_ 136 route files; thin handlers that call services; the `{ error, code, details }` envelope; `If-Match` revisions; the PATCH wire-shape routing to `reorderIssue` verified in `app/api/teams/[teamId]/issues/[issueId]/route.ts`.
- _GraphQL:_ `type Query` (≈ 20 fields) and `type Mutation` (**24** mutations including phases and knowledge — the README documents only 11).
- _MCP:_ 73 tools in six toolsets, 10 resource templates, idempotency (`ToolIdempotencyKey`), the `AgentRun` undo journal, service-account scopes (`requireWrite`).
- _Platform:_ OAuth 2.0 apps with PKCE, outbound webhooks with a delivery log and SSRF guard, Zapier-style `/hooks`, domain events with isolated handlers (automations last), durable jobs (11 kinds), Postgres-backed rate limits that fail open, SSE with resume and a 4-minute lifetime, cron routes, diagnostics, health, `/.well-known/verk-agent.json`, `llms.txt`.
- _Agent surface:_ `/api/agent`, claims / heartbeat / report / release / next, context snapshots and deltas, change proposals.

**In progress / partial**

- `/api/cron/jobs` is unscheduled by default (the Hobby plan's two-cron budget), so background jobs and webhook retries drain once a day.
- The `VERK_KNOWLEDGE_WORKSPACE` flag gates pages but **not** the knowledge REST routes or the MCP knowledge tools (F-4).
- `next-auth` is still `5.0.0-beta.32` (F-8).

### 3.3 Database / Data layer

**Completed (code present and wired)**

- 98 models and 23 enums; 67 migrations, additive-only since `20261205160000_platform_kernel`, enforced by `tests/unit/migrations.test.ts` and the CI drift check (one documented allowlist: the pgvector HNSW index).
- Composite hot-path indexes on `Issue`; `tsvector` + `vector(1536)` + trigram on `SearchDocument`; an idempotent seed; logical backup/restore scripts and runbooks.

**In progress / partial**

- Four pairs of migration folders share a timestamp prefix (`…150000_favorites` / `_perf_indexes`, `…160000_cycle_analytics` / `_insight_reports`, `…170000_passkeys` / `_workflow_status_backfill`, `…180000_agent_claims` / `_estimate_scales`), so application order relies on the name tiebreak.
- The `Estimate` enum lists `THIRTEEN` after `SIXTEEN` (cosmetic).

### 3.4 Third-party integrations and authentication

| Authentication | Status | Integration | Status |
| --- | --- | --- | --- |
| Password (bcrypt) + TOTP two-factor + recovery codes | ✅ | Resend (invites, verification, inbox, reset) | ✅ env-gated |
| Passkeys (WebAuthn) | ✅ | Vercel Blob (attachments, page assets) | ✅ env-gated |
| GitHub, Google, generic OIDC | ✅ env-gated | Slack (command, mention, shortcut, unfurl, notify) | ✅ env-gated |
| SAML 2.0 (built for Google Workspace) | ✅ env-gated | GitHub webhook, PR comments, PR list | ✅ env-gated |
| SCIM users and groups | ✅ env-gated | GitLab webhook | ✅ env-gated |
| Tracked sessions, revoke, sign-out-everywhere | ✅ | Sentry intake and Sentry SDK | ✅ env-gated |
| Email verification, password reset/change, privacy export/erasure | ✅ | Inbound email intake | ✅ env-gated |
| Team and workspace invites (hashed tokens) | ✅ | OpenAI-compatible AI (summaries, triage, embeddings, agent) with keyword fallback | ✅ env-gated |
| Private-host allowlist, demo-mode locks | ✅ | Clarity (production only), Hocuspocus collaboration (optional) | ✅ env-gated |

**Defect:** email verification is mandatory while email delivery is optional — F-1.

---

## 4. Technical Audit

### 4.1 Strengths

- **One authorization model** across the UI, REST, GraphQL, MCP and the offline outbox (`lib/api-auth.ts`, `lib/rbac.ts`, `lib/services/guest-scope.ts`). An API key's role is capped by its creator's *current* role.
- **Secrets hygiene:** API keys, invite and share tokens, and OAuth codes are stored as hashes; two-factor secrets are AES-GCM encrypted; the credential vault carries rotation metadata. `.gitignore` excludes `.env`, the generated Prisma client, `sw.js` and `*.tsbuildinfo`. Working tree clean, 987 tracked files.
- **Input handling:** zod validators (`lib/validators/index.ts`), attachment magic-byte sniffing (10 MB, 25 per issue), HTML-escaped email bodies. The single `dangerouslySetInnerHTML` is the static pre-paint script in `app/layout.tsx:67` — no user input.
- **Resilience:** event handlers are isolated; jobs are leased and retryable; the rate limiter fails open to memory *and logs it*; `/api/health` returns a clean 503; a failing migration stops the build before it reaches the running app.
- **Observability:** structured JSON logs with request / worker / job / event ids, the admin diagnostics page, Sentry on server and browser, and `x-request-id` echoed on every page response.
- **Process:** CI runs validate → lint → typecheck → unit → webpack build → migrate → drift → seed → Playwright on a pgvector Postgres service; runbooks for backup, secret rotation and incidents; ten ADRs for the big decisions.

### 4.2 Findings — high and medium

| ID | Severity | Finding | Where | Suggested fix |
| --- | --- | --- | --- | --- |
| **F-1** | **High — functional** | **A fresh four-variable deploy locks self-registered users out for 24 hours.** `issueEmailVerification` always writes a 24-hour token row even when `RESEND_API_KEY` is unset (`sendVerificationEmail` returns `{ sent: false }`), and both sign-in paths refuse while `hasPendingEmailVerification` is true. The user is told email is not configured but has no way to confirm. This breaks vision step 3 ("invite teammates, create a team") for anyone who registers instead of seeding or using OAuth. | `lib/services/email-verification.ts:30-49`, `lib/auth.ts:63`, `lib/actions/auth.ts:109-113` | Skip issuing the token (or set `emailVerified` at registration) when `RESEND_API_KEY` is unset — the same degradation the invite flow already uses ("copy the link"). Add a unit test. |
| **F-2** | **High — release** | `dev` is **39 commits ahead of `main`** (knowledge images / embeds / Word / PDF / templates, MCP runs with undo, the docs overhaul, UI fixes). `vercel.json` builds only `main`, so the deployed product lags the audited code. `main` holds one merge commit (`0b985c1`) that is not on `dev`. | git | Merge `dev → main` through a PR so CI runs on the real candidate, then redeploy. |
| **F-3** | **High — release** | **No git tag exists.** `CHANGELOG.md` has a `[0.1.0] — 2026-12` section and `package.json` is `0.1.0`, but "until the first tagged release" is still the state. | git | Tag `v0.1.0` (or `v1.0.0`) on `main` once the gates pass and publish a GitHub release. |
| **F-4** | Medium | Four rollout flags are **opt-in in production**: `VERK_KNOWLEDGE_WORKSPACE`, `VERK_PHASES`, `VERK_AGENT_CONTEXT`, `VERK_PUBLIC_SHARING` (all commented out in `.env.example`). A default production deploy therefore hides the knowledge workspace, phases, the agent context plane and public sharing — a large share of the final product. The knowledge flag also does **not** gate the knowledge REST API or the MCP knowledge tools (only pages and share links). | `lib/feature-flags.ts`; `app/w/**`, `app/t/**/phases`, `app/t/**/agent`, `lib/services/knowledge-governance.ts` | Decide GA: default the flags to on and gate the REST/MCP knowledge surface consistently, or document opt-in as the permanent posture. |
| **F-5** | Medium | `/api/cron/jobs` is unscheduled on Vercel Hobby, so background jobs and webhook retries drain **once a day** (plus opportunistic drains) — retry latency can reach 24 hours. | `vercel.json`, `docs/deployment.md` | Schedule it on Pro or from an external scheduler, or ship a lower-latency drain path. |
| **F-6** | Medium — security | The CSP ships `'unsafe-inline'` in `script-src` (`'unsafe-eval'` as well in dev); `connect-src 'self' https: wss:` and `img-src … https:` are very broad, and the Clarity hosts are allowed unconditionally. The pre-paint inline script is the reason for `'unsafe-inline'`. | `lib/security-headers.mjs`, `app/layout.tsx:67` | Move to per-request nonces or an external script; narrow `connect-src` / `img-src` to the hosts actually used (Blob, Sentry, Clarity, collaboration). |

### 4.3 Findings — low and informational

| ID | Severity | Finding | Where | Suggested fix |
| --- | --- | --- | --- | --- |
| **F-7** | Low — security | Registration answers "An account with this email already exists". The ship-report's own acceptance criterion asks for a generic, non-enumerating message. | `lib/actions/auth.ts:60-62` | Align the message with the policy, or accept it and update the criterion. |
| **F-8** | Low | `next-auth@5.0.0-beta.32` is a pre-GA beta carrying the whole auth surface. | `package.json` | Track the v5 stable release and pin to it when it exists. |
| **F-9** | Low — hygiene | Four pairs of migrations share a timestamp prefix (order relies on the name tiebreak) and the `Estimate` enum ordering is cosmetic. Applied migrations cannot be renamed. | `prisma/migrations/*`, `prisma/schema.prisma:39-57` | Add a `migrations.test.ts` rule that rejects duplicate timestamps going forward. |
| **F-10** | Low — docs drift | Docs disagree with the code in several places: `docs/README.md` says a "97-model schema" (actual **98**); `docs/testing.md` says "114 files, ~1,070 tests" (counted **120** files, ≈ 990 `it(`/`test(` by grep); the README lists **11** GraphQL mutations (actual **24**); ship-plan GAP-01/02/03 are still marked BUILD although they are closed; the ship-report says "43 migrations / 47 MCP tools" (now 67 / 73); the 13 Nov plan's Phase-1 walk box is unchecked. | `docs/` | One docs pass, and update the process records — the ship-plan in particular is the live acceptance spec. |
| **F-11** | Low — performance and maintainability | Very large client components: `board-view.tsx` 62 KB, `issues-list-client.tsx` 48 KB, `issue-editor.tsx` 31 KB, `app-sidebar.tsx` 27 KB. The SSE route polls four queries every 2 seconds per open tab for 4 minutes. Fine for small teams; unmeasured at scale. | `components/`, `app/api/teams/[teamId]/events/route.ts` | Measure with a Lighthouse performance trace and `scripts/knowledge-load.mts`; split the two largest components. |
| **F-12** | Info | The VS Code extension (`extensions/vscode`) is minimal (sign in, create an issue), stores the API key in plain VS Code settings, is unpublished and is not mentioned in the README. | `extensions/vscode/extension.js` | Harden with `SecretStorage` and publish, or label it experimental. |

### 4.4 Readiness verdict

- **Code quality and architecture:** production-grade.
- **Functional completeness:** production-grade once F-1 is fixed.
- **Operational readiness:** **not yet demonstrated** — the project's own acceptance checklist is entirely unexecuted, the deployable branch is stale, and four major surfaces are dark in production until flags are set.

---

## 5. Final Roadmap

What remains to reach the ultimate final product. **No new feature work is on this list** — every item is a fix, a verification, or a decision.

### Tier 0 — Blockers (must land before calling it final)

1. **Fix F-1** (the verification lockout without Resend) with a unit test.
2. **Merge `dev → main`** through a PR so CI runs on the real candidate (F-2).
3. **Run the release gates** that this audit deliberately skipped: `bunx tsc --noEmit`, `bunx eslint .`, `bunx vitest run`, `bunx next build --webpack`, `bun run test:e2e` (a production build is needed for the PWA specs), `bun run db:drift`, `bun run perf:gate`, `bun run mcp:acceptance`, and the backup/restore drill in `docs/runbooks/backup-restore.md`. Record the results against the ship-plan's 79 features and the ship-report's 138 rows — this is the actual release-certification work and the single largest remaining item.
4. **Make the GA decision on F-4:** default `VERK_KNOWLEDGE_WORKSPACE`, `VERK_PHASES`, `VERK_AGENT_CONTEXT` and `VERK_PUBLIC_SHARING` to on in production (or document opt-in as final), and gate the knowledge REST/MCP surface consistently.
5. **Tag and publish the release** (F-3); move `CHANGELOG.md`'s `[Unreleased]` section under the tag.

### Tier 1 — Before public GA

6. **Schedule `/api/cron/jobs`** (or document the daily-drain limitation prominently) — F-5.
7. **Harden the CSP** (nonces, narrower `connect-src` / `img-src`) — F-6.
8. **Live-verify every env-gated integration** with real secrets — GitHub, GitLab, Slack, Google Workspace SAML, a SCIM IdP, Resend, Sentry, the AI provider, Blob, Clarity. Only the *disabled* path is provable statically; about 15 features are affected.
9. **Run the manual QA walk** (the unchecked plan item): triage, releases, insights, roadmap, a project document, a status change, a nested reply and the intake form — plus two-user flows (presence, invites, guest scoping, the conflict dialog) and offline behaviour in a production build.
10. **Non-enumerating registration message** (F-7) and a **migration-timestamp lint** (F-9).
11. **Docs truth pass** (F-10): model, test and tool counts, the GraphQL mutation list, close GAP-01/02/03 in the ship-plan, tick the plan box.

### Tier 2 — Polish (post-GA candidates)

12. Full i18n of long-form screens (today: shared vocabulary plus the knowledge editor in four languages).
13. Full-fidelity team export (comments, attachments, activity).
14. A drawn dependency graph and automatic rescheduling (today: a list and a roadmap banner).
15. SCIM bulk operations (currently advertised as unsupported).
16. Broaden Playwright from ≈ 39 tests to cover knowledge, phases, offline, agents and settings.
17. Split `board-view` and `issues-list-client`; measure bundle weight and SSE database load (F-11); run a Lighthouse accessibility pass per page with `scripts/ui-audit.js`.
18. Harden or retire the VS Code extension (F-12); track `next-auth` v5 stable (F-8).

### Explicitly not planned (confirmed by design)

Payments · Redis · Docker · native app shells · merging pull requests · live cursors and shared editing · a cloud coding agent · a hosted chart builder.

---

## Appendix A — Evidence and counts

All counts taken from the working tree at `a13404d` (generated Prisma client excluded).

| What | Count | How it was measured |
| --- | --- | --- |
| TypeScript source (app + components + lib) | 645 files · ≈ 95,150 lines · 3.4 MB | file enumeration |
| Pages / layouts / loading states | 76 / 5 / 19 | `page.tsx`, `layout.tsx`, `loading.tsx` |
| API route files | 136 | `route.ts` under `app/api` |
| Server actions | 97 exported functions in 30 modules | `lib/actions/*` |
| Service modules | 83 | `lib/services/*` |
| Components | 133 files, 123 marked `"use client"` | `components/**` |
| Prisma schema | 98 models · 23 enums | `^model` / `^enum` in `schema.prisma` |
| Migrations | 67 folders (none empty) | `prisma/migrations/*` |
| MCP tools | **73** — admin 2, agent 6, bulk 1, comments 3, discovery 4, issues 11, knowledge 8, operations 11, planning 15, runs 3, team 9 | `server.registerTool(` calls |
| GraphQL | ≈ 20 query fields · 24 mutations | `lib/graphql/schema.ts` |
| OpenAPI | 112 path entries across 6 modules | `lib/openapi/paths/*` |
| Job kinds | 11 | `registerJobHandler(` calls |
| Incomplete-work markers (`TODO`, `FIXME`, `HACK`) | **0** in source (all hits are the `TODO` status enum) | regex over app/components/lib/scripts |
| Tests on disk (not run) | 120 unit files (≈ 990 `it(`/`test(`), 13 e2e specs (≈ 39 tests) | `tests/**` |
| Git state | `dev` 39 ahead of `main`; `main` 1 commit not on `dev`; **no tags**; clean tree; 987 tracked files | `git log`, `git tag`, `git status` |

**Earlier static report's "suspected bugs", re-checked:** CI `lint --fix` masking failures — **fixed** (`eslint .`) · sitemap missing `/about` — **fixed** (also lists `/privacy`, `/terms`) · CSP must allow Clarity — **present** (unconditionally, see F-6) · duplicate migration timestamps and enum ordering — **still open** (F-9) · board guards and the PATCH wire shapes — **verified intact**.

## Appendix B — Findings index

| ID | Severity | Area | One line |
| --- | --- | --- | --- |
| F-1 | High | Auth / onboarding | Verification token is mandatory, email delivery is optional → 24 h lockout on a four-variable deploy |
| F-2 | High | Release | `dev` is 39 commits ahead of the deployable `main` |
| F-3 | High | Release | No git tag; changelog has `[0.1.0]` but nothing is tagged |
| F-4 | Medium | Rollout | Knowledge, phases, agent context and public sharing are opt-in in production; the knowledge flag does not cover REST/MCP |
| F-5 | Medium | Operations | `/api/cron/jobs` unscheduled on Hobby → daily drain of jobs and webhook retries |
| F-6 | Medium | Security | CSP allows `'unsafe-inline'` scripts and very broad `connect-src` / `img-src` |
| F-7 | Low | Security | Registration message reveals that an email is registered |
| F-8 | Low | Dependencies | `next-auth` is a beta (`5.0.0-beta.32`) |
| F-9 | Low | Data layer | Four migration pairs share a timestamp prefix; enum ordering cosmetic |
| F-10 | Low | Docs | Counts and gap statuses in docs lag the code |
| F-11 | Low | Performance | 60 KB-class client components; SSE polls four queries every 2 s per tab |
| F-12 | Info | Ecosystem | Minimal, unpublished VS Code extension storing its key in plain settings |

## Appendix C — Method and limitations

- **Static review only.** No unit, integration, browser, build, lint or type-check command was executed, and the application was not started. Nothing in this report is a runtime observation.
- **"Implemented" is a statement about code.** Each inventory row was confirmed by locating its route, page, component, service and model, and by reading the wiring for the core paths (auth, API auth, security headers, MCP composition, event and job dispatch, cycles, status rules, comment depth, the issue create/update path, password reset, email verification, and the board drag-and-drop handlers), plus targeted searches of the sync engine's scheduling and conflict paths. The remaining files were confirmed by presence, signature and cross-reference, not read line by line.
- **Env-gated integrations were not exercised.** About 15 features need third-party secrets; for those the report can only confirm that the *disabled* path is implemented and that the *enabled* path exists.
- **Counts are approximations of a moving target.** They describe commit `a13404d`; line and test counts in particular depend on the method used.
- **The percentages are estimates.** They are a judgement of implemented surface against the documented plan, weighted by the 138-row inventory, not a measured metric.
- **Process documents are treated as provenance, not truth.** Where a doc and the code disagreed, the code was believed and the drift is recorded as F-10.
