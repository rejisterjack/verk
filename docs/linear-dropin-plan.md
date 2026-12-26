# Verk as a Linear drop-in: implementation plan

> **Sequencing superseded on 2026-12-18** by [linear-replacement-plan.md](linear-replacement-plan.md),
> the final implementation plan built on a code-verified gap analysis. The decisions below (every
> extra, the workstreams, the risks) remain in force.

Status: **accepted** — see [ADR 0017](decisions/0017-linear-drop-in-parity.md). Scope is **full parity (option A)**; every extras decision in section 1 is confirmed; existing Verk data is disposable, but migrations stay additive (ADR 0003). Still open: a real Linear reference workspace for the M0 capture (until then rows stay `(unverified)`), API depth, brand/look and team capacity. Companion files: [linear-parity-report.md](linear-parity-report.md) (what differs today) and [linear-parity-matrix.md](linear-parity-matrix.md) (the working tracker).

## Honest framing

- Linear changes weekly, so "exactly like Linear" has no finish line. The workable target is **parity against a pinned reference snapshot** (a date and a captured workspace). Everything labelled "Linear does X" below is from memory until Step M0 captures a real workspace.
- Four layers, with different targets:

| Layer | Meaning | Target |
| --- | --- | --- |
| Vocabulary | Same words, states, priorities, estimates, key format | 100% |
| Flows | Same screens, shortcuts, navigation and URLs for daily work | ~95% of core journeys |
| API and data | `@linear/sdk`, GraphQL clients, webhooks and OAuth apps work by changing the base URL; import is lossless | Core surface complete, long tail stubbed |
| Look | Density, hierarchy, interactions | Same feel, own icons, own palette tokens, own copy |

- Do not copy Linear's logo, icon set, illustrations or marketing copy. Copying behaviour, terminology and a compatible API is ordinary practice; pixel-copying brand assets risks trade-dress problems (not legal advice).
- Assessment: Linear is the better product today (polish, one clear state model, ecosystem). Verk is better where ownership, agents, offline and no per-seat fees matter. A full clone is a treadmill; the recommended scope is in "Scope options".

## Scope options

| Option | Contents | Rough size |
| --- | --- | --- |
| **A. Full parity** | Everything in this plan, M0 to M8 | 5 to 8 months, 1 to 2 engineers |
| **B. Switchable (recommended)** | M0 to M3 plus the issue list, issue page, composer and command menu from M4, a Linear-shaped API/webhooks subset (M5 core) and the lossless importer (M6) | ~3 to 4 months |
| **C. Terminology and UX only** | M0, M3, parts of M4; no API or model change | ~6 to 8 weeks |

## 1. Decisions on every extra or confusing thing

Proposals (to be confirmed):

| Verk today | Problem | Proposal |
| --- | --- | --- |
| `Issue.kind` Task / Feature | Linear has parent issues and projects, not a second type | Remove; convert Feature to a parent issue (no data loss) |
| `Issue.visibility` Team / Restricted, "Extra readers" | Linear scopes privacy with private teams | Remove from UI; map to private teams |
| Phases, gates, requirements, approvals, baselines | Overlap project milestones | Flag off by default (`VERK_PHASES=0`); one-time "phases to milestones" conversion |
| Knowledge workspace (spaces, page trees, review workflow, grants, share links, Word export, Yjs collab) | Much heavier than Linear Docs | Flag off by default (`VERK_KNOWLEDGE_WORKSPACE=0`); build Linear-style Docs attached to team, project or initiative |
| Agent claims, context packs, proposals, service accounts, "Agent brief" | Not in Linear's UI | Keep MCP and API; remove "Agent brief" from the issue page; rename claim to "delegate" |
| Calendar, Timeline, Roadmap pages | Linear has Roadmap plus a Timeline layout | Merge into Roadmap plus a Timeline layout; remove Calendar |
| Intake, Ask form | Linear folds into Triage and Asks | Fold into Triage plus Settings > Integrations |
| Pulse tab in Inbox | Linear's Pulse is separate | Move to a sidebar item |
| "Install Verk" in sidebar | Not Linear UI | Move to account preferences |
| Footer (Workspace, Account, Shortcuts, Sign out) | Linear uses a workspace menu | Restructure into the workspace menu |
| Always-open New project / New cycle forms | Linear uses modals and automatic cycles | Modals; automatic cycles from team settings |
| Red Delete in issue toolbar | Too prominent | Move into the `...` menu |
| `status` plus `workflowStatusId` | Two state concepts, cause of column drift | Single workflow state (2.1) |
| "Cancelled" and default states | Spelling and defaults differ | "Canceled"; defaults Backlog, Todo, In Progress, Done, Canceled, Duplicate (plus Triage) |
| Team key = first 3 characters of slug | Can't choose `ENG` | Real editable team key (2.2) |
| URLs `/t/{slug}/issues/1` | Differ from Linear's | Linear-style URLs plus 301 redirects (section 4) |
| Per-team labels and projects | Linear has workspace labels and multi-team projects | Workspace entities (2.5) |
| ALL-CAPS palette items, native selects and date inputs | Not Linear's feel | Sentence case, popover pickers, date popover |
| Warm-green HeroUI palette | Not Linear's neutral palette | New neutral tokens in `styles/globals.css`; never per-component overrides |

Keep as Verk strengths (no change to the Linear-facing surface): offline outbox and sync engine, MCP and REST, SCIM and SAML, webhook delivery logs, audit log, self-hosting. Hidden features stay in the database behind flags; nothing is deleted.

## 2. Workstream A: domain model

Migrations follow `docs/migrations.md`: expand, backfill, dual-write, flip reads; never drop columns; never retype big tables in place. `AGENTS.md` constraints that must survive: offline ops carry `baseRevision` (`If-Match`); reorder PATCH payloads stay at two keys; `columnKey` persists through sync acks; board drag-and-drop guards stay.

### 2.1 One workflow state
- `WorkflowStatus` becomes the only source of truth, with a type: triage, backlog, unstarted, started, completed, canceled.
- `Issue.status` stays as a derived, read-only column written by one function. The `reorderIssue` / `updateIssue` split collapses into one path.
- New teams get Backlog, Todo, In Progress, Done, Canceled, Duplicate; add the `triage` type and a team toggle.
- Duplicate handling moves the issue to the Duplicate state and moves watchers.

### 2.2 Team key and identifiers
- `Team.key`: short uppercase key, unique per workspace, editable. Verify Linear's length limit during M0.
- `TeamKeyAlias` keeps old keys resolving after a rename.
- Replace every `teamKeyPrefix(teamSlug)` call site (GitHub, Slack, search, export, favorites, privacy, branch names).
- Match Linear's branch-name format and magic words (`Fixes ENG-123`).

### 2.3 Priority and estimates
- Priority becomes integer 0 to 4 with labels (No priority, Urgent, High, Medium, Low); the API exposes int and label.
- Estimate becomes numeric with a per-team scale (not used, exponential, Fibonacci, linear, t-shirt), replacing the `XS…XXL / ONE…THIRTEEN` enum.

### 2.4 Relations and structure
- Relations: blocks, blocked by, related, duplicate. Parent/child is structural (`parentId`).
- Sub-issue behaviour: optional auto-close of parent; child inherits project and cycle per team setting.

### 2.5 Workspace-level entities
- Labels: workspace and team labels, with groups.
- Projects: many-to-many with teams (today `Project.teamId` is required with `ProjectTeam` as a side table).
- Initiatives: workspace-level; statuses Planned, Active, Completed; owner; sub-initiatives.
- Views, templates, customers, users: workspace-level.

### 2.6 Cycles
- Per-team cadence: duration, start weekday, cooldown, number of upcoming cycles, auto-rollover.
- Numbered cycles generated by the existing cron runner; remove manual naming and "Schedule upcoming / Start next cycle".
- Burn-up and scope charts from `CycleSnapshot`.

### 2.7 Projects and initiatives
- Project status: Backlog, Planned, In Progress, Completed, Canceled; health from updates (On track, At risk, Off track).
- Project priority, labels, members, resources and links. Milestones and dependencies stay. Initiative updates and health.

### 2.8 Triage, notifications, comments, activity
- Triage inbox per team: accept, decline, mark duplicate, snooze; responsibility owner.
- Notification types expand beyond the current five; channels: in-app, email, Slack, push.
- Comments: threads, reactions, edit, delete, resolve. One activity feed from `IssueActivity`.

### 2.9 Roles
- Keep Owner, Admin, Member, Guest; verify Linear's roles during M0. Guests see only the teams or projects they were invited to.

## 3. Workstream B: API and integration compatibility

This is the real drop-in surface and the largest risk: the Linear SDK requests large field fragments, so one missing field fails the whole query.

### 3.1 Approach
1. Start from Linear's published `schema.graphql` (check its license first).
2. Implement resolvers for core types; for unsupported types return correct nulls, empty connections or defaults so queries validate.
3. Expose a global `/graphql` endpoint with the workspace inferred from the API key. The per-team endpoint stays.
4. Point the Linear SDK's base URL at Verk.

### 3.2 Compatibility contract (tier 1)
- **Auth:** personal API keys (raw key header), OAuth 2 with PKCE, scopes, refresh tokens, `actor=app`; keys are workspace-level.
- **Queries:** `viewer`, `organization`, `teams`, `team`, `users`, `issue` (by id or identifier like `ENG-123`), `issues`, `issueSearch`, `workflowStates`, `issueLabels`, `cycles`, `projects`, `projectMilestones`, `initiatives`, `documents`, `comments`, `attachments`, `webhooks`, `customers`.
- **Mutations:** `issueCreate/Update/Archive/Unarchive/Delete/BatchUpdate`, `commentCreate/Update/Delete`, `issueLabelCreate`, `issueRelationCreate`, `projectCreate/Update`, `cycleCreate`, `workflowStateCreate`, `attachmentCreate`, `issueSubscribe`, `webhookCreate`, each returning `{ success, <entity>, lastSyncId }`.
- **Conventions:** Relay connections (`nodes`, `edges`, `pageInfo`, `first/after/last/before`), `orderBy`, `includeArchived`, filter comparators (`eq, neq, in, nin, null, lt, gt, contains, containsIgnoreCase`, `and`/`or`), error shape with `extensions.type`, rate-limit headers.
- **Entity fields:** `identifier`, `priorityLabel`, `state`, `team`, `parent`, `children`, `labels`, `branchName`, `url`, `sortOrder`, lifecycle timestamps.
- Ids stay cuid strings; `issue(id: "ENG-123")` must resolve.

### 3.3 Webhooks
- Envelope: `{ action, type, data, url, createdAt, organizationId, webhookTimestamp, webhookId, updatedFrom }`, HMAC-SHA256 signature over the raw body.
- Entity types: Issue, Comment, IssueLabel, Project, ProjectUpdate, Cycle, Reaction, Document, Initiative, Customer.
- Keep delivery logs and retries; keep the old `{ event, payload, teamId }` envelope behind a per-webhook setting.

### 3.4 Lossless migration from Linear
Replace the current importer (title, description, status, priority, assignee, labels, project only; 2,000-issue cap) with a resumable job pipeline:
- Order: workspace, users (by email), teams (same keys), workflow states, labels, cycles, projects, milestones, initiatives, issues, relations, comments, attachments, documents, views, customers.
- Issues keep their original number and identifier; internal links are rewritten with a redirect map.
- Preserve timestamps, creators and completion dates.
- Cursor paging with no cap, idempotent re-runs, a dry run and a mapping report.
- Fix the CSV parser (quoted multi-line fields) and import all CSV columns.

### 3.5 Integrations
- GitHub and GitLab: identifier and branch linking, PR events move states, magic words, linked PRs on the issue.
- Slack: Linear-style unfurls, issue from message, per-team routing.
- Sentry, Figma, support desks: attachments and links.
- MCP: align tool names and arguments with Linear's published MCP server at the pinned date.

## 4. Workstream C: navigation, URLs, terminology

**Sidebar target:** workspace menu (switcher, Settings, Invite, Help/Shortcuts, Install, Log out); Search and New issue; Inbox and My issues; workspace section (Initiatives, Projects, Views, Roadmap, Pulse, Customers); Favorites with folders; each team with Issues, Cycles, Projects, Views, Triage.

**URLs** (301 redirects from `/t/...`):
- `/{workspace}/team/{KEY}/active|all|backlog|board|triage|cycles|projects|views`
- `/{workspace}/issue/{KEY-123}/{slug}`
- `/{workspace}/project/{slug-id}/overview|issues|updates`, plus cycle, initiative, view, document and settings routes
- `/{workspace}/inbox`, `/{workspace}/my-issues/assigned|created|subscribed|activity`

**Terminology** (one glossary drives the i18n keys): Canceled, Triage, Cycle, Project, Initiative, Milestone, Sub-issue, Parent issue, Relations, Attachments, Labels, Estimate, Priority, Assignee, Subscribers, Views, Roadmap, Pulse, Customer requests, Documents. Sentence case everywhere. Remove "Kind", "Phase", "Agent brief", "Extra readers", "Schedule upcoming".

## 5. Workstream D: UX parity, screen by screen

Exit criterion per screen: side-by-side check against the reference capture plus a Playwright journey.

1. **Issues list:** tabs All / Active / Backlog plus custom views; rows with priority, identifier, state, title, labels, project, estimate, due, assignee, age; collapsible groups with counts; one Display popover shared with the board (grouping, sub-grouping, ordering, display properties, sub-issues, completed window, empty groups, triage); context menu, bulk bar, hover and `Space` peek; virtualized for 10k+ rows.
2. **Board:** swimlanes, card properties, collapsed columns, shared Display popover; keep existing drag-and-drop guards.
3. **Layouts:** List, Board, Timeline, Spreadsheet on one view engine.
4. **Filters:** `F` menu with all fields, chips with operators, and/or groups, "Save as view"; reuse the filter-tree backend.
5. **Issue page:** breadcrumb, previous/next, favorite, `...` menu (copy ID/link/branch, duplicate, move to team, convert to project, archive, delete); rich editor with slash menu, mentions, image paste; sub-issues with progress; attachments; one activity and comments feed with threads and reactions; property pills (status, priority, assignee, labels, estimate, cycle, project, milestone, parent, due date, relations, customer requests, subscribers, linked PRs).
6. **Composer:** team breadcrumb, title, rich description, property chips, attach, Create more, `⌘Enter`, templates, drafts, create sub-issue from a parent.
7. **Command menu:** sentence case, context-aware (acts on selection or open issue), "Change status…", "Assign to…", "Add label…", inline issue search, shortcut hints.
8. **Inbox:** two-pane, grouped by issue, keyboard triage (read, snooze, delete), filters, subscribe or unsubscribe, preferences by type and channel.
9. **My issues:** Assigned, Created, Subscribed, Activity.
10. **Triage:** accept, decline, duplicate, snooze with shortcuts.
11. **Cycles:** current, upcoming, previous; scope charts and breakdowns.
12. **Projects and initiatives:** list, board and timeline layouts; project page with Overview, Updates, Issues, property sidebar, milestones, resources, health updates.
13. **Roadmap:** timeline of initiatives and projects with dependencies.
14. **Docs:** Linear-style documents.
15. **Settings:** regroup the flat pages (`agents, api, api-keys, appearance, ask, audit, automations, export, import, labels, members, notifications, oauth, system, templates, views, webhooks, workflow`) into Account (Preferences, Profile, Notifications, Security, Connected accounts, API), Workspace (General, Teams, Members, Labels, Templates, Integrations, SLAs, Customers, Import/Export, Security, Administration) and Team (General, Members, Workflow, Labels, Templates, Cycles, Triage, Estimates, Auto-close/archive, Slack, GitHub). `system` becomes admin-only diagnostics.
16. **Shortcuts:** replace our list with Linear's (captured from its `?` dialog); add label, estimate, project, cycle, due date, copy ID, copy branch, favorite, subscribe.
17. **Appearance:** Light, Dark, System; custom accent and contrast; neutral tokens. Keep `AGENTS.md` rules: semantic tokens only, text/background pairs at least 4.5:1 in both themes.
18. **Onboarding:** create workspace, invite, connect GitHub or Slack, import from Linear, create first team.

## 6. Workstream E: quality gates

- **M0 reference capture:** one session in a real Linear workspace for screens, flows, shortcuts and terminology. Keep captures local and git-ignored.
- **Parity matrix:** [linear-parity-matrix.md](linear-parity-matrix.md), with explicit "won't do" rows.
- **SDK contract tests:** the most-used `@linear/sdk` calls against Verk in CI.
- **Shape diff harness:** same operations against Linear and Verk; diff field presence and types, not values.
- **Importer golden test:** import a real Linear workspace; compare counts, identifiers, relations, comments.
- **Playwright:** about 30 core journeys (create, move, filter, display, triage, cycle, project update, import, webhook).
- **Visual regression** against local reference captures.
- **Every change:** `bunx tsc --noEmit && bunx eslint <changed files> && bunx vitest run`, plus a Chrome DevTools pass (computed styles, Lighthouse for a11y-relevant work).

## 7. Milestones

| # | Milestone | Contents | Size |
| --- | --- | --- | --- |
| M0 | Reference and decisions | Linear capture, glossary, parity matrix, ADRs, answers to open decisions | 1 to 2 weeks |
| M1 | Model foundation | 2.1 to 2.4 | 4 to 6 weeks |
| M2 | Workspace entities and cycles | 2.5 to 2.9 | 4 to 6 weeks |
| M3 | Navigation, URLs, terminology | Section 4; extras hidden behind flags | 2 to 3 weeks |
| M4 | Daily-driver UX | List, board, Display, filters, issue page, composer, command menu, shortcuts | 8 to 12 weeks |
| M5 | API compatibility | 3.1 to 3.3, SDK contract tests | 8 to 12 weeks |
| M6 | Lossless import and integrations | 3.4, 3.5 | 4 to 6 weeks |
| M7 | Planning surfaces | Inbox, triage, cycles, projects, initiatives, roadmap, docs, settings | 8 to 10 weeks |
| M8 | Visual pass and hardening | Tokens, performance, a11y, visual regression, docs | 3 to 4 weeks |

M3 can run alongside M1; M5 can start once M1 lands; visual tokens can start any time.

## 8. Risks

| Risk | Mitigation |
| --- | --- |
| SDK queries fail on any missing field | Build from the published schema, stub unsupported fields, contract tests |
| Linear changes during the project | Pin a reference date; re-diff quarterly |
| State unification breaks offline sync and board drag | Dual-write phase, sync-engine tests, keep the two-key reorder wire shape |
| Additive-only migration rule | Expand, backfill, flip reads; `status` stays as derived |
| Trade dress and trademark | Own icons, tokens and copy; use "Linear-compatible" factually only |
| Scope creep from "everything exactly" | Parity matrix with explicit "won't do" rows; re-check each milestone |
| Losing Verk's differentiators | Features stay behind flags, never deleted |

## 9. Open decisions

1. **Scope:** option A (full parity), B (switchable, recommended) or C (terminology and UX only)?
2. **Extras:** confirm remove / flag / keep for each row in section 1. In particular: phases and the knowledge workspace, hidden or fully removed?
3. **Reference access:** is there a real Linear workspace (and which plan tier) to capture screens and test import and shape-diff against?
4. **API depth:** "the Linear SDK works unchanged" or "common REST/GraphQL calls and webhooks work"?
5. **Brand and look:** keep the Verk name with neutral tokens and own icons?
6. **Existing data:** must current Verk data survive these migrations, or can fresh databases be assumed?
7. **Capacity:** how many engineers, and is the timeline acceptable?
