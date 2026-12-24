# Verk

[![Deploy with Vercel](https://vercel.com/button)](<https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Frejisterjack%2Fverk&env=DATABASE_URL,DIRECT_URL,AUTH_SECRET,AUTH_URL&envDescription=Required%3A%20DATABASE_URL%20(Neon%20pooled)%2C%20DIRECT_URL%20(Neon%20direct)%2C%20AUTH_SECRET%2C%20AUTH_URL&project-name=verk&repository-name=verk>)
[![License: MIT](https://img.shields.io/badge/License-MIT-0d9488.svg)](LICENSE)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000.svg)](https://nextjs.org)
[![HeroUI](https://img.shields.io/badge/HeroUI-v3-0d9488.svg)](https://heroui.com)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-0d9488.svg)](CONTRIBUTING.md)

**Open-source issue tracking with a built-in MCP server. Deploy to Vercel with Neon, or run locally.**

Minimal project management for solo developers and small teams — issues, cycles, board & list views, team RBAC, and a built-in MCP server so AI agents can work your backlog natively.


## Screenshots

| Issues — keyboard-driven list                    | Board — drag and drop                     |
| ------------------------------------------------ | ----------------------------------------- |
| ![Issues list](docs/screenshots/issues-list.png) | ![Board view](docs/screenshots/board.png) |

| Issue detail                                       | Bulk actions (select rows, shift-click a range)    |
| -------------------------------------------------- | -------------------------------------------------- |
| ![Issue detail](docs/screenshots/issue-detail.png) | ![Bulk actions](docs/screenshots/bulk-actions.png) |

| ⌘K command menu                                          | Advanced filter builder                                |
| -------------------------------------------------------- | ------------------------------------------------------ |
| ![Command palette](docs/screenshots/command-palette.png) | ![Filter builder](docs/screenshots/filter-builder.png) |

| Insights                                   | Sprint cycles                          |
| ------------------------------------------ | -------------------------------------- |
| ![Insights](docs/screenshots/insights.png) | ![Cycles](docs/screenshots/cycles.png) |

| Dark mode                                              | Appearance settings                                              |
| ------------------------------------------------------ | ---------------------------------------------------------------- |
| ![Board in dark mode](docs/screenshots/board-dark.png) | ![Appearance settings](docs/screenshots/settings-appearance.png) |

| Landing page                                  | Mobile                                                                     |
| --------------------------------------------- | -------------------------------------------------------------------------- |
| ![Landing page](docs/screenshots/landing.png) | <img src="docs/screenshots/mobile-menu.png" alt="Mobile menu" width="300"> |

## Features

- Issues with status, priority, assignee, cycle, project, labels, estimate, and due date
- Cycles with configurable duration; board columns from workflow statuses
- Teams, members, and role-based access (`OWNER` / `ADMIN` / `MEMBER`)
- Board (drag-and-drop) and list views with J/K focus, Space peek, Enter open
- ⌘K command menu with issue search and status/priority/assignee actions
- Inbox (read + snooze), Triage, Projects, milestones, comments, relations, attachments
- Archive and restore issues (Issues → Archive). An archived issue stays until somebody deletes it; a deleted issue can be brought back as it was for 30 days (`GET /api/teams/{id}/issues/deleted`), after which the daily cron drops what is needed to restore it
- Bulk edit: tick rows (shift-click for a range, `x` on the focused row) to set status, priority or assignee, archive, restore or delete up to 200 issues at once
- Sub-issues: an issue has one parent (`Issue.parentId`), up to 8 levels deep, with a progress bar on the parent. Team settings can copy the parent's project, cycle and labels onto new sub-issues, and finish the parent when its last sub-issue is done
- Duplicates: mark an issue as a duplicate of another (it is cancelled and its watchers move to the original); "Similar issues" shows while you type a new title; blocking loops are rejected
- Emoji reactions on comments: any single emoji (picker plus paste-your-own), up to 20 different ones per comment
- Advanced filters: a builder (Issues → Filters) with nested all/any groups over 20 fields (status, priority, assignee, labels, dates such as "due in the next 7 days", blocked, has sub-issues, and more). Apply puts the filter in the URL, "Save as view" stores it. The same filter works in the API (`?filter=<json>`) and in the MCP `list_issues` tool
- Favorites: star an issue, project or cycle (or a saved view) and it appears in your sidebar, where you can reorder items and group them into folders
- Cycle analytics: a burndown chart with an ideal line, scope-creep numbers, a per-assignee split on each cycle, and a velocity chart (planned vs completed, with the average) on the Cycles page. Issues now record when they started, finished or were cancelled, and the daily cron snapshots each running cycle
- Custom workflow statuses (Settings → Workflow): add your own (for example "In review"), recolor, rename, reorder within a type, and delete one by moving its issues to another status of the same type. Every issue always has a workflow status, and its coarse status (backlog, todo, in progress, done, cancelled) follows from the status's type. Also in the API (`/api/teams/{id}/statuses`) and MCP (`list_statuses`, `create_status`, `workflowStatusId` on issues)
- Estimate scales per team (Settings → General): linear (1–5), exponential (1, 2, 4, 8, 16), Fibonacci (1–13), t-shirt (XS–XXL), or off. The new-issue form, the issue page and templates offer that scale, the API rejects values outside it, and issues estimated under an older scale keep their value
- Global search (⌘K palette, `GET /api/teams/{id}/search?q=`, MCP `search`): finds issues (title, description and comments), projects, initiatives, docs, customers, cycles and people. Every word must match; `"quotes"` match a phrase, `-word` excludes, `ENG-12` or `#12` jumps to an issue, and operators narrow issues: `assignee:me`, `creator:`, `status:todo`, `priority:high`, `label:bug`, `project:`, `cycle:current`, and `type:doc` limits the kinds searched. Results rank by title match, then body, then recency
- Keyboard-first editing on the issue list: `J`/`K` move, `X` selects, and `S` (status), `P` (priority) and `A` (assignee) open a type-to-filter picker that applies to the selected issues, or to the focused one when nothing is selected. `G` then a letter still navigates (`G then S` is Settings), and `?` lists every shortcut
- Appearance (Settings → Appearance): light, dark or match-system theme, seven accent colors, comfortable or compact density, and a higher-contrast option. They are personal and saved in the browser, applied before first paint so nothing flashes, and the ⌘K palette can switch the theme
- Timeline (`G then L`, More → Timeline): a Gantt-style chart of projects (start → target date), cycles, releases and initiative targets, with a today marker, month/quarter/year zoom, and earlier/later paging in the URL (`?zoom=quarter&from=2026-01-01`). Projects now have an optional start date, and a start after the target is rejected
- Export (Settings → Export, `GET /api/teams/{id}/export?format=csv|json&archived=1`): every issue with its status, estimate, people, project, cycle, labels, parent and timestamps. Members and above; capped at 20,000 rows; spreadsheet-formula titles are neutralized and the CSV opens cleanly in Excel. A Linear-shaped ZIP (`GET /api/teams/{id}/export/linear?archived=1`, linked from Settings → Import) adds project documents as Markdown, attached files and `attachments.csv`
- Audit log (Settings → Audit log, admins only; `GET /api/teams/{id}/audit`): records who changed a member's role, removed a member, sent or revoked an invite, created or revoked an API key, created, deleted or toggled a webhook, changed team settings, or downloaded an export. Filter by action and date, page back in time. Entries keep the person's name as it was, never store secrets (only a key's prefix), and the daily cron deletes entries older than a year. Writing the log never blocks the action itself
- Notification preferences (Settings → Notifications): turn off assigned, mentions, comments, status changes or subscription notifications for yourself. Muted types are never created, on any team
- Issue drafts: "Save draft" in the New issue form keeps an unfinished issue (title, description, status, priority, estimate, due date, assignee, cycle, project, milestone, labels) in Drafts, in the sidebar. Resume reopens the form pre-filled, Create issue publishes it through the normal validation, and a published draft is removed. Drafts are private to their author, up to 50 per person per team. Offline, "Save draft" is queued and saved when you reconnect (`GET`/`POST /api/teams/{id}/drafts`). Projects can be created with a start and target date in the form, the API (`startDate`, `targetDate`) and MCP `create_project`
- Attachments: upload several files at once or drag them onto the issue, with image thumbnails and per-file errors. The server checks size (10 MB), allowed type, that the file's real bytes match its type (a script renamed `.png` is refused), 25 files per issue, and cleans the file name; same-named files no longer overwrite each other. Guests can view but not upload, and only the uploader or an admin can delete
- Automations (Settings → Automations, admins only; `GET`/`POST /api/teams/{id}/automations`): "when an issue is created, changes status, is assigned, changes priority or gets a label, and it matches your conditions (status, priority, assignee, label, project, title), do up to five actions": set status, priority, assignee, cycle or project, add or remove a label, add a comment, or notify someone. Conditions use the same filter engine as saved views. Actions are applied straight to the issue, so an automation never triggers another one; a rule that fails is skipped and logged, never blocks the edit; at most 50 rules per team; creating, toggling and deleting are in the audit log
- Two-factor sign-in (Account → Two-factor sign-in): TOTP codes from any authenticator app (RFC 6238, no extra dependency). Setup is a secret plus a confirming code, then ten one-time recovery codes shown once. The password step runs first, so a wrong password never reveals whether an account has 2FA; codes can't be reused within their 30-second step; guesses are limited to 8 per 5 minutes per account; secrets are stored AES-GCM encrypted under `AUTH_SECRET` and recovery codes only as hashes. Turning it off needs your password. Turning 2FA on or off, making new recovery codes, and signing in with a recovery code are written to the audit log of every team the person belongs to. GitHub, Google, SSO and SAML sign-ins rely on their provider's own 2FA
- Passkeys (Account → Passkeys): sign in with a fingerprint, face or device PIN and no password or code (WebAuthn via `@simplewebauthn`). A passkey needs the device plus a local unlock, so it replaces the TOTP step; sign-in checks the signature, the site (`AUTH_URL`), a single-use five-minute challenge and a forward-moving counter. Up to 10 per person; adding and removing are in the audit log. The relying-party id is the host of `AUTH_URL`, so a passkey only works on the site it was made for
- Coding-agent delegation (Settings → Agents; `GET`/`POST /api/teams/{id}/agent/claims`; MCP `claim_issue`, `agent_heartbeat`, `report_result`, `release_issue`): an agent takes a 30-minute lease on an issue (up to 4 hours), becomes the assignee and moves it to In progress, keeps the lease alive with heartbeats and reports back. Two agents can't hold one issue (the take is a compare-and-set), an agent holds at most 5 at once, and if it goes quiet the lease runs out and the issue is free again. A finished claim posts the agent's note as a comment; a failed or released one returns the issue to Todo, unassigned. Admins can take an issue back (audited)
- GitLab: merge requests that mention `ENG-12` link to the issue, opening one starts it, and merging finishes it ("fixes ENG-12", or the team's merge-completes switch) — the same rules as GitHub. Set the team's GitLab project, `GITLAB_WEBHOOK_SECRET`, and add `/api/gitlab/webhook` with the "Merge request events" trigger and that secret as the token
- Privacy and compliance: Account → Your data downloads everything Verk holds about you as JSON (no secrets) and can erase your account (password-confirmed; identity is removed, issues and comments stay as "Deleted user", and a sole owner must hand over or delete the team first). Teams choose how long to keep audit entries (30 days to 2 years, or forever), and admins can download the audit log as CSV. This is tooling, not a certification: SOC 2 and similar are audits of your own processes
- Concurrent document edits: if someone saves a document while you edit it, the two changes are merged by line when they touch different places, and refused with a clear message when they touch the same lines, never silently overwritten. Issues use revision checks with a keep-mine/keep-theirs dialog
- Installed-app shortcuts (New issue, My issues, Inbox) and "Share to Verk": share a link or text from another app to start a pre-filled issue. Verk is PWA-only — install it from the browser instead of maintaining separate desktop or mobile shells
- Issue list display options: group by
  status, priority, assignee, project or cycle, and sort by priority, newest, oldest or title. The choice lives in the URL (`?listGroup=assignee&listSort=priority`) and is saved with a view. Keyboard focus and range-select follow what is on screen
- Roadmap rescheduling: move a project a week earlier or later, or edit its dates, right on the Roadmap page. Saved insight reports: name a builder query, keep it private or share it with the team
- **Workspaces** (`/w/{slug}`): a workspace groups your teams under one membership — one invite list, cross-team initiatives with key results, a portfolio rollup (WIP, throughput, cycle time, SLA and capacity per team), workspace service accounts with scoped `vksa_…` credentials, approval policies for agent change proposals, the integration credential vault, and the knowledge workspace. Every team belongs to exactly one workspace; team roles and project-scoped guests work unchanged inside it
- **More views and rules**: a Calendar (issues and key dates on a month grid, `More → Calendar`), Dashboards (saved insight cards on one page), Inbox **Pulse** (a digest of recent activity, updates and comments), Triage rules (match a title, priority or label to route an issue automatically), Status rules (when an issue enters a status: set assignee, label, priority or cycle, or post a comment), Issue templates (Settings → Templates; applied from the new-issue form), and label groups (a `group` keeps long label lists readable)
- GraphQL API (`POST /api/teams/{id}/graphql`) with the same API-key auth and role checks as REST. Queries: `issue`, `issues`, `projects`, `cycles`, `labels`, `members`, `workflowStatuses`, plus `initiatives`, `releases`, `views`, `documents`, `customers` and `projectDependencies`, the phase and knowledge fields (`projectPhases`, `evaluatePhase`, `knowledgeSpaces`, `knowledgePage`, `pageTree`, `documentRevisions`, `documentReviews`) and the agent fields (`contextSnapshot`, `changeProposals`) (these need a `MEMBER` key). Mutations: `createIssue`, `updateIssue`, `addComment`, `archiveIssue`, `restoreIssue`, `createProject`, `createCycle`, `createLabel`, `createInitiative`, `updateInitiative`, `createRelease`, `setIssueRelease`, `setCustomerValue`, `addProjectDependency`, `removeProjectDependency`, and the phase (`createPhase`, `deletePhase`, `addPhaseRequirement`, `recordPhaseApproval`, `transitionPhase`) and knowledge-page mutations (`createKnowledgePage`, `updateKnowledgePage`, `requestPageReview`, `decidePageReview`). Automations and the audit log are REST and MCP only;
  query depth and size are limited
- OAuth apps and MCP hosts: authorization-code flow with PKCE (`/oauth/authorize`, `POST /api/oauth/token`). MCP hosts such as Cline, Claude Code and Cursor register themselves (`POST /api/oauth/register`, RFC 7591); the person chooses the team and read-only or read-write access on the consent screen, and tokens expire, refresh and revoke (`POST /api/oauth/revoke`). People manage their connections under Account → Connected apps. Admins can still pre-register their own apps (Settings → OAuth apps); issued tokens are scoped API keys tied to the app, so revoking the app revokes them
- Guest access: a guest can be limited to specific projects (Settings → Members). Every issue read path (lists, search, live updates, export, demand) is filtered by that scope
- Generic CSV import (Settings → Import → CSV): upload any CSV, map columns to fields, preview, then import
- AI assist: summaries on issues and triage suggestions (status, priority, labels, assignee). Set `AI_API_KEY` (and optionally `AI_API_URL`, `AI_MODEL`) for an OpenAI-compatible model; without it a keyword/extractive fallback is used. Also in MCP (`summarize_issue`, `suggest_triage`)
- Webhook delivery log (Settings → Webhooks): every delivery with status and response, automatic retries with backoff through the durable background-job queue (a team's overdue retries also run whenever it fires another event, and the daily cron drains anything still waiting), manual retry,
- System health (Settings → System health, admins only; `GET /api/teams/{id}/diagnostics`): the background-job queue, recent domain events with per-handler outcomes, webhook deliveries waiting or failed, database latency with the last applied migration, and which integrations have credentials — names and counts only, never a value. Logs are structured JSON (`LOG_LEVEL=debug` traces every event handler); page and health responses carry an `x-request-id` you can quote in a bug report
  and an SSRF guard that refuses private addresses (set `WEBHOOK_ALLOW_PRIVATE=1` only for local development). Zapier-style REST hooks: `/api/teams/{id}/hooks` (subscribe/unsubscribe, sample payloads)
- Slack link unfurls (needs scopes `links:read`, `links:write`; see `docs/slack-app-manifest.json`) and GitHub PR automation: a PR that says "fixes ENG-12" links, starts and (on merge) closes the issue
- Agent platform: `GET /api/teams/{id}/agent/next` hands a coding agent the next unblocked issue, and `/.well-known/verk-agent.json` describes the endpoints
- Live updates over server-sent events with heartbeat, resume (`Last-Event-ID`), guest scoping and pausing when the tab is hidden
- Languages: English, German, French, Spanish for shared vocabulary, the settings navigation and the list controls (Settings → Appearance); the choice is a cookie. Long-form screens are still English
- Roadmap with rolled-up project progress and computed health; Insights builder (`/t/{slug}/insights/builder`, `GET /api/teams/{id}/insights`) to group and count issues by any dimension
- Document history: every save is a revision with a line diff and restore (Docs → History)
- **A documentation editor a whole team can use**: paste or drop images straight into a page (they upload as page assets and render for anyone who may view the page), embed YouTube, Vimeo, Loom and Figma by pasting the link (watch URLs become privacy-friendly embeds), and everything round-trips through the canonical Markdown. Import Word documents (`.docx` → Markdown: headings, emphasis, lists and task boxes, quotes, code, tables, links) and export a page as Word or as a print-ready PDF with a table of contents. Save any page as a workspace template and start new pages from it, next to the built-in briefs, specs, RFCs, ADRs, runbooks and meeting notes. The editor — tabs, toolbar, slash menu, status messages, prompts, page sidebar — reads in English, German, French and Spanish
- Ask link (Settings → Ask): a public form at `/ask/{token}` that creates triage issues. Honeypot, link limits and per-visitor and per-team rate limits guard it
- Customer demand (Customers → See demand by issue): open issues ranked by how many different customers asked for them
- Performance: composite indexes on the hot issue queries (team + assignee/project + status), and comment and activity timelines
- Saved views (create/edit/delete/pin) and webhooks (secret shown once)
- Installable PWA with offline issue CRUD plus queued comments and label updates
- Import from Linear under Settings → Import: CSV, or the API as a background run with no issue cap (a dry run first; cancel and retry from the same page; it keeps identifiers, workflow states, labels, cycles, projects and threaded comments)
- Built-in MCP server at `/api/mcp`
- Historical flow analytics with daily snapshots, business-hour SLA reporting and NDJSON/CSV export
- Workspace portfolio rollups with cross-team initiatives, project risk, capacity and forecasts
- Encrypted integration credentials, scoped service accounts, approval policies and agent change proposals
- Permission-aware semantic search and similar-issue discovery with pgvector, with lexical fallback when embeddings are off
- Public OpenAPI at `/api/openapi`, a typed zero-dependency TypeScript SDK in `sdk/verk.ts`, and endpoint performance gates
- Sentry application telemetry, admin deployment diagnostics, logical backup/restore commands and a recovery runbook
- Vercel + Neon deployment does not require Docker; [Compose](docs/docker.md) is optional and configured for local use

## Walkthrough

Product clip: [docs/demo.gif](docs/demo.gif) — command palette search, issue creation, board drag, inbox snooze and import. This is not a timed deployment. New databases are empty; register your own account to create the first team and issue. There is no seeded demo login.

## Quick start (local)

```bash
cp .env.example .env
# Required: DATABASE_URL, DIRECT_URL, AUTH_SECRET, AUTH_URL
bun install
bun run db:migrate
bun run dev
```

If something is off, `bun run doctor` checks the environment, the database, its migrations, the generated Prisma client, the dev server and the MCP endpoint, and says what to do. To work against a local database instead of a remote one, see [docs/local-database.md](docs/local-database.md).

The database is never seeded: it starts empty, and the first account you register at `/register` creates its own team.

## Run with Docker (optional)

Prefer a container? `docker compose up -d` builds the images, starts Postgres with pgvector and RustFS object storage, applies the migrations, and serves Verk at <http://localhost:23817> — the same port as `bun run dev` — with an empty database: register your own account. Nothing else needs to be installed. Configuration, backup and troubleshooting: [docs/docker.md](docs/docker.md).

## Deploy checklist

1. Create a Neon project; copy pooled `DATABASE_URL` and direct `DIRECT_URL`.
2. Deploy to Vercel. The button asks for the four required variables: `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, and `AUTH_URL`. Add GitHub, Resend, or Blob from `.env.example` only for those features.
3. `vercel-build` runs `prisma migrate deploy` then `next build --webpack`.
4. Register your account, create a team, confirm issues/board, point your domain.
5. `GET /api/health` should return 200 once the app and database are up.
6. `vercel.json` schedules `/api/cron/cycles` daily at 06:00 UTC. Both it and the unscheduled `/api/cron/jobs` require `Authorization: Bearer $CRON_SECRET`; without the secret they return 404. Supported API writes trigger a short queue drain, not a schedule on quiet deployments. For more frequent draining, use an eligible Vercel plan or an external scheduler. See the [operator guide](docs/deployment.md#cron-topology).
7. A private host is a normal deployment: sign-in is required and data stays in your database.
8. Turn on Slack with `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN`, SCIM with `SCIM_TOKEN`, AI summaries and triage with `AI_API_KEY`, and git status with `GITHUB_WEBHOOK_SECRET` plus `GITLAB_WEBHOOK_SECRET`. Missing `AI_API_KEY` is a supported setup: summaries fall back to a keyword extract.
9. Microsoft Clarity records sessions only when `NEXT_PUBLIC_CLARITY_PROJECT_ID` is set on the production environment. Leave it empty for a private self-host. The value is read at build time, so a new production deployment is required after setting it. There is no preview deployment.

## Environment variables

Copy [`.env.example`](.env.example). The four required variables run the hosted baseline. Mail, scheduled maintenance, storage, and other providers use separate settings. Free hosting is not guaranteed: consult [Vercel's plans](https://vercel.com/pricing) and [Neon's plans](https://neon.com/pricing) for current eligibility, quotas and charges.

| Variable                                   | Notes                                                                                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                             | Required. Neon pooled connection (app runtime)                                                                           |
| `DIRECT_URL`                               | Required. Neon direct connection (Prisma migrate)                                                                        |
| `AUTH_SECRET`                              | Required. `openssl rand -base64 32`                                                                                      |
| `AUTH_URL`                                 | Required. App origin; OAuth callback base and invite links                                                               |
| `AUTH_GITHUB_ID` / `AUTH_GITHUB_SECRET`    | GitHub OAuth sign-in (callback: `{AUTH_URL}/api/auth/callback/github`)                                                   |
| `RESEND_API_KEY` / `EMAIL_FROM`            | Send team invite emails                                                                                                  |
| `BLOB_READ_WRITE_TOKEN`                    | Issue attachments, document images and large exports on Vercel Blob                                                       |
| `S3_ENDPOINT` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | The same files on any S3-compatible store (RustFS, MinIO) instead of Vercel Blob; optional `S3_REGION`, `S3_BUCKET`. Private — the app streams each file after authorizing the request |
| `NEXT_PUBLIC_PWA_OFFLINE`                  | Offline outbox (`true` default; set `false` to disable)                                                                  |
| `GITHUB_WEBHOOK_SECRET`                    | HMAC secret for `POST /api/github/webhook`                                                                               |
| `GITHUB_TOKEN`                             | Comments on linked pull requests when issue status changes, and lists open pull requests for an issue's branch           |
| `CRON_SECRET`                              | Bearer for `/api/cron/cycles` (scheduled) and `/api/cron/jobs` (unscheduled). Without it they return 404                  |
| `LOG_LEVEL`                                | Optional. Structured log verbosity: `debug` (also traces every domain-event handler), `info` (default), `warn`, `error`  |
| `INTAKE_TOKEN`                             | Bearer for `POST /api/teams/{teamId}/intake` (create an issue from an outside form)                                      |
| `EMAIL_INTAKE_TOKEN`                       | Bearer for `POST /api/teams/{teamId}/email`. Turns inbound email into a triage issue. See [docs/integrations/email-intake.md](docs/integrations/email-intake.md)  |
| `SENTRY_WEBHOOK_SECRET`                    | Client secret of a Sentry internal integration. Turns on `POST /api/teams/{teamId}/sentry`. See [docs/integrations/sentry.md](docs/integrations/sentry.md)        |
| `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN`    | Optional server/browser application error tracking                                                                       |
| `SCIM_TOKEN`                               | Bearer for `/api/scim/*`. Without it SCIM is off                                                                         |
| `SAML_IDP_SSO_URL` / `SAML_IDP_CERT`       | Turn on SAML single sign-on. See [docs/integrations/saml-scim.md](docs/integrations/saml-scim.md)                                                            |
| `SLACK_SIGNING_SECRET` / `SLACK_BOT_TOKEN` | Turn on the Slack app. See [docs/integrations/slack.md](docs/integrations/slack.md)                                                                               |
| `AI_API_KEY`                               | Turns on the agent, AI suggestions and semantic embeddings; embedding endpoint/model are optional                        |
| `CREDENTIAL_ENCRYPTION_KEY`                | Optional 32-byte base64 key for the workspace integration credential vault                                               |
| `MCP_RATE_LIMIT_PER_KEY` / `MCP_RATE_LIMIT_PER_IP` | Optional. MCP request budgets per minute (defaults 240 per key, 600 per client IP) |
| `VERK_KNOWLEDGE_WORKSPACE` / `VERK_PHASES` | Optional. Opt-in surfaces that overlap Linear's Docs and project milestones (ADR 0017): **off** unless set to `"1"`. Off hides the surface's pages, REST routes, MCP tools and GraphQL fields |
| `VERK_AGENT_CONTEXT` / `VERK_PUBLIC_SHARING` | Optional. Kill switches for the staged surfaces (ADR 0011): on unless set to `"0"` |
| `VERK_COLLABORATION_URL` / `NEXT_PUBLIC_VERK_COLLABORATION_URL` / `VERK_COLLAB_PORT` | Optional. Realtime collaboration server; see [docs/knowledge-phases-agents.md](docs/knowledge-phases-agents.md) |

Every runtime variable the code reads is listed in [`.env.example`](.env.example). Build-time and script-only inputs are documented where they are used: `SENTRY_AUTH_TOKEN` (Sentry sourcemap upload at build) and the `PERF_*` variables for `bun run perf:gate` (`scripts/performance-gate.mts`).

The Vercel build script (`scripts/vercel-build.mjs`) runs `prisma migrate deploy` before `next build`. It skips the migration when `DIRECT_URL` and `DATABASE_URL` are both empty or point at localhost, so a build without a database still succeeds. Vercel builds only when the git ref is `main`, and that build is production. `postinstall` only runs `prisma generate`.

GitHub sign-in uses `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` (callback `{AUTH_URL}/api/auth/callback/github`); on a private host `AUTH_ALLOWED_GITHUB` allowlists accounts. A pull request that mentions the team key (`ACM-123` for slug `acme-engineering`) links to the issue, opening it starts the issue, and merging it can finish the issue — the same rules for GitLab merge requests. Verk never merges pull requests. The full setup (OAuth app, webhook, PR-linking rules, `GITHUB_TOKEN` comments, GitLab): [docs/integrations/github-gitlab.md](docs/integrations/github-gitlab.md). Outbound webhooks are configured in Settings → Webhooks and documented in [docs/webhooks.md](docs/webhooks.md).

### Offline / PWA

See [Docs → Offline](/docs#offline). Production builds register a Serwist service worker (`public/sw.js`). Core issue workflows sync via REST with revision-based conflict handling. Comments, labels, reactions, relations, subscriptions, sub-issues and document saves also queue in the outbox when offline.

## MCP

Point your agent at `{AUTH_URL}/api/mcp`. That is the whole setup: Cline, Claude
Code, Cursor, VS Code, Codex and Windsurf register themselves, open Verk for you
to sign in, and you choose the team and whether the agent may change anything.
`{AUTH_URL}/api/mcp/readonly` is the same server for a host that must never
write. Steps for each host: [docs/mcp.md](docs/mcp.md).

Example Cursor / Claude config — a URL, nothing else:

```json
{
  "mcpServers": {
    "verk": {
      "url": "https://your-app.vercel.app/api/mcp"
    }
  }
}
```

For an unattended agent or CI, create a key instead (**Settings → API keys**,
`verk_…`) and send it as `Authorization: Bearer verk_…`.

### Agent skill (Codex and Cursor)

Verk ships a portable Agent Skill at [`.agents/skills/verk`](.agents/skills/verk). Codex and Cursor discover it automatically when working in this repository. The skill teaches agents Verk's domain model, safe tool sequences, role boundaries, document merge behavior, and coding-agent claim lifecycle; MCP remains the authenticated connection to live team data.

To use the skill from any repository, copy the **whole** `verk` folder (including `references/` and `agents/`) to `~/.agents/skills/verk`. Codex users can instead ask:

```text
Use $skill-installer to install the verk skill from
https://github.com/rejisterjack/verk/tree/main/.agents/skills/verk
```

Connect Codex to a self-hosted Verk deployment without storing the key in project files:

```sh
export VERK_API_KEY="verk_..."
codex mcp add verk \
  --url "https://your-app.vercel.app/api/mcp" \
  --bearer-token-env-var VERK_API_KEY
```

The skill and MCP connection are complementary: installing the skill does not grant access, and connecting MCP does not install the workflow guidance. Create a separate team-scoped key for each agent or trust boundary.

A host with a small tool budget can take one part of the surface with `?tools=` on the MCP URL: `issues` (33 tools: issues, comments, search, bulk edits and the team's ids), `agent`, `planning`, `knowledge` or `admin`. Each part includes the issue tools, because the rest refer to them. Without it every tool is offered.

Tools (80):

- Personal member tools include `list_notifications`, `update_notifications`, `get_issue_schedule`, `update_issue_schedule` and `list_issue_state_history`. Service accounts cannot act on a person’s inbox or schedules.

- Issues, read: `list_issues` (typed filters, `cursor` from `nextCursor`, `updatedSince` to catch up, `withTotal` for a count, `archived: true` for the archive), `get_issue` (`include: ["comments", "subIssues", "relations"]`), `list_comments`, `list_sub_issues`, `search`, `find_similar_issues`
- Issues, write: `create_issue`, `bulk_create_issues` (up to 50 in one call), `update_issue` (`expectedRevision` to refuse overwriting a change, `dryRun` with a `previewToken`, and a `changes` list on every update), `archive_issue`, `restore_issue`, `bulk_update_issues` (`dryRun` with a `previewToken`), `add_comment`, `delete_comment`, `add_relation`, `create_sub_issue`, `set_parent_issue`
- Teams and planning, read: `get_team` (the workflow statuses, labels, members, projects and cycles in one call), `list_cycles`, `list_members`, `list_projects`, `list_project_statuses`, `list_labels`, `list_statuses`, `list_initiatives`
- Teams and planning, write: `create_project`, `update_project`, `create_status`, `create_initiative`, `update_initiative`, `add_project_dependency`, `remove_project_dependency`, `set_customer_value`
- Project dependencies, read: `list_project_dependencies` (also lists scheduling conflicts and the projects ready to start; needs a `MEMBER` key)
- A way back from a batch of changes: `begin_run`, `end_run`, `undo_run`. While a run is open, each write to an issue is recorded with how to put it back; `undo_run` reverses the latest run newest-first, skips anything a person changed since, and lists what can never be taken back
- Admin only (an `ADMIN` key, like the settings pages): `list_automations`, `create_automation`, `set_automation_enabled`, `delete_automation`, `list_webhooks`, `create_webhook` (returns the signing secret once), `set_webhook_enabled`, `delete_webhook`, `list_webhook_deliveries`, `retry_webhook_delivery`, `list_jobs`, `get_diagnostics`, `list_audit_log`
- Releases, documents, customers, views: `list_releases`, `create_release`, `set_issue_release`, `list_documents`, `save_document` (pass `baseBody` so a save made in between is merged, not overwritten), `list_customers`, `add_customer_request`, `list_views`. The read tools here need a `MEMBER` key or above, because they can show detail a project-scoped guest must not see
- AI: `summarize_issue`, `suggest_triage`
- Coding-agent delegation: `claim_issue`, `agent_heartbeat`, `report_result`, `release_issue`
- Knowledge and phase planning: `search_knowledge`, `get_knowledge_page`, `list_phases`, `evaluate_phase`, `request_context`, `context_delta`, `pin_context`, `manage_review`, `propose_change`, `proposal_status`

Resources: `verk://backlog`, `verk://cycles`, `verk://context/{snapshotId}`, `verk://workspace/{workspaceId}/knowledge`, `verk://knowledge/{pageId}`, `verk://issue/{issueId}`, `verk://phase/{phaseId}`, and the read-only latest-snapshot templates `verk://project/{projectId}/context`, `verk://phase/{phaseId}/context`, `verk://issue/{issueId}/context`.

**Webhooks.** Hooks subscribe per event: the issue-centric set (`issue.*`, `comment.created`, `attachment.*`, `project.updated`, `cycle.advanced`) plus opt-in knowledge (`knowledge.page.*`, `knowledge.review.*`, `knowledge.share.*`), phase (`phase.*`), and agent (`agent.claim.compensated`) events. New hooks default to the issue-centric set; knowledge/phase payloads carry ids and metadata only — never page bodies or tokens.

**Key roles.** Each API key has a role: `GUEST` (read-only), `MEMBER` (the default) or `ADMIN`. A key can never be more powerful than the person who created it, and its power is capped by that person's _current_ team role. Demote the creator and their keys weaken at once; remove them from the team, or have SCIM deactivate them, and their keys stop working. Write tools need `MEMBER` or higher. Keys created before roles existed were backfilled to `ADMIN`, so nothing broke. Rotate them to a lower role when you can.

Smoke test: `bun run mcp:smoke` (requires `VERK_API_KEY` and `VERK_BASE_URL`). Acceptance run: `bun run mcp:acceptance` (a first agent session, end to end, against a running server, as the first team and its first owner — or the ones `VERK_TEAM_SLUG` / `VERK_USER_EMAIL` name; it cleans up after itself).

`POST /api/agent` is a smaller issue-only agent. It needs `AI_API_KEY` (optional `AI_API_URL`, `AI_MODEL`) and `Authorization: Bearer verk_…` with JSON `{ "teamId", "prompt" }`. It creates or updates issues with the key's own role; `GUEST` keys are refused. Prompts that ask to open or merge a pull request are refused. Bad input returns 400, an unusable model reply 502, and a model that takes longer than 15 seconds 504. MCP remains the fuller tool surface.

## Launch QA (manual)

On your own team, after registering and creating it:

1. ⌘K search `1` → set status via palette
2. Create issue with project, labels, estimate, due date
3. Relations: link `#1` as BLOCKS from another issue; remove
4. Inbox: snooze 1h
5. Board columns match Settings → Workflow; DnD across columns
6. Offline: create with estimate → reconnect → verify
7. Settings → Import page loads
8. Attachments: without Blob token shows config error; with token uploads

## CI/CD

CI runs on a push to `main` and on pull requests targeting `main` or `dev`; a tag push, a schedule, or a manual run does not start it. CD has one target: Vercel builds and deploys only when the git ref is `main`. Lint, typecheck, unit tests, a production build, migrations and the Playwright suite run on every CI run. CI provisions an isolated PostgreSQL 16 service for the browser tests, so it never needs a shared database secret and never skips E2E silently.

## SCIM and SAML

- **SCIM** (`/api/scim/*`, bearer `SCIM_TOKEN`): RFC 7644 users and groups — a group is a Verk team; deactivating a user stops every sign-in path and their API keys; owners are never demoted; unknown users are skipped, not created. Check a live server with `SCIM_TOKEN=... SCIM_TEAM_NAME="Acme" bun run scim:smoke`.
- **SAML 2.0** (built for Google Workspace; any signing IdP works): set `SAML_IDP_SSO_URL` and `SAML_IDP_CERT`, give the IdP the ACS URL `{AUTH_URL}/api/auth/saml/acs` and Entity ID `{AUTH_URL}/api/auth/saml/metadata`, Name ID format `EMAIL`. Responses are checked for signature, audience, validity window and replay; SAML is refused on a private host (`AUTH_ALLOWED_GITHUB`).

Step-by-step setup, filter forms, group-mapping rules and the private-host interaction: [docs/integrations/saml-scim.md](docs/integrations/saml-scim.md).

## Slack

Off until `SLACK_SIGNING_SECRET` and `SLACK_BOT_TOKEN` are set. Create the app from [`docs/slack-app-manifest.json`](docs/slack-app-manifest.json), map the Slack workspace (and optionally a channel) to a team in Team settings, and Slack users act as the Verk member with the same email, with that member's role. `/verk <title>` creates an issue, `@Verk …` creates one from a mention, **⋯ → Create Verk issue** turns any message into an issue, and creation, assignment, status changes and comments post to the team's channel. Requests older than 5 minutes are rejected, so a captured signed request cannot be replayed. Commands, scopes and notification rules: [docs/integrations/slack.md](docs/integrations/slack.md).

## Email intake

Point a mail provider's inbound webhook (Postmark, Resend, SendGrid, Mailgun) at `POST {AUTH_URL}/api/teams/{teamId}/email` with `Authorization: Bearer $EMAIL_INTAKE_TOKEN` and each message becomes a triage issue — subject as title, quoted replies cut, the sender's company matched to a customer. Automated mail is dropped and provider retries dedupe by message id, so two robots cannot loop. Off (404) until the token is set. Payload details and limits: [docs/integrations/email-intake.md](docs/integrations/email-intake.md).

## Sentry

Create a Sentry **internal integration**, point its webhook at `{AUTH_URL}/api/teams/{teamId}/sentry`, subscribe it to **Issue** (and optionally **Event alerts**), and set `SENTRY_WEBHOOK_SECRET` to its client secret. Requests are trusted only with a valid `Sentry-Hook-Signature`; each Sentry issue becomes at most one Verk triage issue (its id is the idempotency key). Off (404) until the secret is set. Severity mapping and event handling: [docs/integrations/sentry.md](docs/integrations/sentry.md).

## Project dependencies and customer revenue

- **Dependencies.** On a project page, "Depends on" lists the projects that should finish first and "Blocks" lists the ones waiting on it. Loops, duplicates and self-dependencies are refused. The Roadmap shows a banner when a project starts, or is due, before a project it waits on is due, or waits on a cancelled one. API: MCP `list_project_dependencies`, `add_project_dependency`, `remove_project_dependency`; GraphQL `projectDependencies`, `addProjectDependency`, `removeProjectDependency`. There is no drawn dependency graph and no automatic rescheduling.
- **Customer revenue.** Give a customer a tier and annual revenue on the Customers page (or MCP `set_customer_value`, GraphQL `setCustomerValue`). Customer demand can be ranked by breadth (default) or by revenue; each customer counts once per issue however often they asked. Revenue is a number you enter; there is no billing integration.

## Install as an app (PWA only)

Verk has no Electron, iOS, or Android shell to build, sign, and publish separately. Install it from your browser — on desktop or mobile — and it runs in its own app window with the offline outbox and installed-app shortcuts. This keeps one release channel and avoids native store accounts and certificates.

## Honest caveats

- Neon free tier sleeps after inactivity — the first load after a quiet period is slow.
- Vercel Hobby does not allow commercial use; upgrade if you charge customers.
- Workflow settings can add statuses beyond the five defaults. Extra keys map onto the nearest built-in status type.
- The Linear API import does not bring files attached to a project (a project has no files in Verk yet), or custom views, templates and automations yet; archived projects and cycles arrive active, and a parent or duplicate across teams is reported, not linked.
- Offline outbox covers issue CRUD, comments, labels, reactions, relations, subscriptions,
  sub-issues and document saves. State-changing operations supersede older queued state for
  the same target, while additive activity remains ordered.
- Initiatives, SLA hour targets, and GitHub pull-request links are included. Status changes comment on linked pull requests when `GITHUB_TOKEN` is set. Verk does not merge pull requests.
- MCP has its own request budget: 240 requests per minute per key and 600 per client IP by default (`MCP_RATE_LIMIT_PER_KEY`, `MCP_RATE_LIMIT_PER_IP`), answered with 429 and a `Retry-After` header. SCIM, SAML, Linear import, the GitHub webhook, Slack, the issue agent and sign-in are limited to 20 requests per minute per client IP (30 for sign-in routes). The counter lives in Postgres, so it is shared by every serverless instance, and the 21st request returns 429. If the database is briefly unreachable the limiter falls back to a per-instance counter instead of failing requests. Knowledge surfaces throttle independently: page saves 60/min per user, comments 20/min, share-link views 30/min per IP, exports/imports 10/hour, agent context generation 10/min.
- `GET /api/teams/{teamId}/export` downloads the team's issues as CSV or JSON (number, title, description, status, priority, estimate, people, project, cycle, labels, parent, due date and timestamps). It does not include comments, attachments or activity history.
- Releases belong to a pipeline, and each pipeline has its own ordered stages (rename, reorder and delete them on the Releases page). Deleting a stage moves its issues to the first remaining stage.

## Stack

Next.js App Router · HeroUI · Heroicons · Neon Postgres · Prisma · Auth.js · node-saml · MCP SDK · Vercel Blob · Serwist

## Security

Report vulnerabilities privately through GitHub Security Advisories — see [SECURITY.md](SECURITY.md). Please do not open a public issue for a security problem.

## Accessibility

WCAG 2.1 AA is the target, in both themes — how it is enforced and how to report a problem: [docs/accessibility.md](docs/accessibility.md).

## License

MIT
