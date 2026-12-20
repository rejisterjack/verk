# Linear parity matrix

Working tracker for [linear-dropin-plan.md](linear-dropin-plan.md). One row per feature or behaviour.

**Columns.** *Linear* is the behaviour to match. Until milestone M0 captures a real Linear workspace, entries are from memory and marked `(unverified)`. *Verk* is today's state, checked in code or live (localhost:23817, empty team, one issue). *Decision*: `match`, `flag` (hide behind a feature flag), `remove` (from the Linear-facing UI), `keep` (Verk strength, not part of the Linear surface), `won't do`, or `open`. *Milestone*: where the work lands (M0 to M8 in the plan). *Test*: the Playwright, vitest or contract test that proves it; empty until written.

Status key: ✅ matches · 🟡 partial · ❌ missing or different · ➖ not applicable.

## 1. Terminology and vocabulary

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Terminal state spelling | "Canceled" (unverified) | The UI says "Canceled" everywhere (11 strings). REST writes accept `Canceled` and `In Progress` (`parseIssueStatus`); the stored enum value stays `CANCELLED` and is still what reads return (ADR 0018) | 🟡 | match | M1 | `tests/unit/workflow-linear-spelling.test.ts`; live check 2026-12-17 (PATCH `status: "Canceled"` gives CANCELLED) |
| Default workflow states | Backlog, Todo, In Progress, Done, Canceled, Duplicate (unverified) | New teams get six: Backlog, Todo, In Progress, Done, Canceled, Duplicate (Duplicate is a second `canceled`-type state). Marking a duplicate moves the issue to it. Existing teams keep five and can add one in workflow settings | 🟡 | match | M1 | `tests/unit/relations-duplicates.test.ts` |
| State type in API | `state.type` | REST issue reads, GraphQL `Issue.stateType` and the MCP `get_issue` / `list_issues` tools add `stateType` (backlog, unstarted, started, completed, canceled) | 🟡 | match | M1 | `tests/unit/workflow-linear-spelling.test.ts`; live check 2026-12-17 (REST and GraphQL) |
| Triage state and queue | Triage as a state and per-team inbox (unverified) | `triageAt` plus Triage page; mapped to Backlog on import | 🟡 | match | M1 | |
| Priority | Integer 0 to 4: No priority, Urgent, High, Medium, Low (unverified) | The database keeps the `NONE/URGENT/HIGH/MEDIUM/LOW` enum. REST writes (create, update, bulk) accept the name, the integer or the label; REST reads add `priorityValue` (0 to 4) and `priorityLabel`. UI labels already match. GraphQL `Issue` and the MCP `get_issue` / `list_issues` tools return the same fields too. GraphQL `createIssue` / `updateIssue` also take the integers as `priorityValue` (0 to 4) and `estimateValue` (0 or null clears), because `priority` is already the enum there; sending both `priority` and `priorityValue` is an error. The MCP write tools (`create_issue`, `update_issue`, `create_sub_issue`, `bulk_create_issues`, and the `patch` of `bulk_update_issues`) take `priority` as the stored name or 0 to 4, and `estimate` as the stored name or a number (0 clears it); single-issue previews and diffs show the stored name, while a bulk dry run echoes the patch as sent | 🟡 | match | M1 | `tests/unit/priority-estimate.test.ts`, `tests/unit/graphql-linear-writes.test.ts`, `tests/unit/mcp-round-trips.test.ts`; live check 2026-12-17 (PATCH `priority: 2` gives HIGH, `9` gives 400; GraphQL query returns the fields) |
| Estimate | Numeric, per-team scale | Per-team scale already exists (not used, linear, exponential, Fibonacci, t-shirt). REST writes accept a name or a number (null or 0 clears); reads add `estimateValue` (number or null). Storage stays the enum | 🟡 | match | M1 | same as above |
| Issue identifier | Team key plus number, editable team key | Stored `Team.key` (1 to 7 letters/digits, unique per workspace), editable under team settings as "Identifier". The old key becomes a `TeamKeyAlias`, so old keys still resolve in search, PR/commit mentions and Slack. Backfilled from the slug (`ACM`) | ✅ | match | M1 | `tests/unit/team-key.test.ts`; live check 2026-12-17 (ACM to ACMENG to ENG, all three resolve in search) |
| Issue "kind" | None | Removed from the issue page. The column and the REST/MCP field stay, so stored values and agents keep working | ✅ | remove | M1 | live check 2026-12-17 (issue page) |
| Per-issue visibility | Private teams instead | "Visibility" and "Extra readers" removed from the issue page. The column, ACL checks and MCP stay; a save no longer touches them because the form does not send them | ✅ | remove | M1 | live check 2026-12-17 (issue page) |
| Parent / child | Parent issue, sub-issues | `parentId` up to 8 levels, plus `PARENT`/`CHILD` relation types | 🟡 | match | M1 | |
| Relations | Blocks, blocked by, related, duplicate | Same plus `PARENT`/`CHILD`/`DUPLICATED_BY` | 🟡 | match | M1 | |
| "Phase", "Agent brief", "Schedule upcoming" copy | Not present | "Agent brief" is gone from the issue page. Phases and the knowledge workspace are off unless `VERK_PHASES=1` / `VERK_KNOWLEDGE_WORKSPACE=1`. The "Agent brief" link on phase pages stays while phases are opted in | 🟡 | remove | M3 | `tests/unit/staged-surfaces.test.ts` |
| Palette item case | Sentence case | Sentence case: the `uppercase` class sat on the cmdk group wrapper and leaked to every item; removed | ✅ | match | M3 | live check 2026-12-17 (computed `text-transform: none`) |

## 2. Navigation and URLs

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Workspace menu | Top-left: workspace, settings, invite, help, log out (unverified) | Team switcher; footer with Workspace, Account, Shortcuts, Sign out | ❌ | match | M3 | |
| Sidebar top | Search, New issue | Search `⌘K`, New issue | ✅ | match | M3 | |
| Personal section | Inbox, My issues | Inbox, My issues | ✅ | match | M3 | |
| Workspace section | Initiatives, Projects, Views, Roadmap, Pulse (unverified) | Under "Planning"/"More" or per-team | ❌ | match | M3 | |
| Team section | Issues, Cycles, Projects, Views, Triage | Issues, Cycles, Current, Upcoming, Projects, Triage, Drafts | 🟡 | match | M3 | |
| Favorites | Sections, folders | Favorites with folders and drag order | ✅ | match | M3 | |
| URL scheme | `/{workspace}/team/{KEY}/…`, `/{workspace}/issue/{KEY-123}/{slug}` (unverified) | Both Linear shapes now answer and redirect to the canonical `/t/{team}/…` pages: `/{workspace}/issue/ENG-1[/slug]` and `/{workspace}/team/ENG[/all\|active\|backlog\|board\|triage\|cycles\|projects\|views]`. The key may be a current or an old one. A signed-out visitor goes to login first; an unknown workspace or key, or a team the user is not in, is a 404. The canonical routes did not move, and the redirects are temporary (307), not 301. Also mapped: `/{workspace}/project/{name-slug-id}[/tab]`, `/{workspace}/cycle/{name-slug-id}`, `/{workspace}/inbox` and `/{workspace}/my-issues[/tab]` (the last two open the user's first team, and every my-issues tab shows the assigned list). Initiative, view, document and settings routes are mapped too (`lib/linear-urls.ts`, code-checked 2026-12-18; `settings/{account,profile,security,preferences}` open `/account`). `active` still opens the whole list and `backlog` uses `?status=BACKLOG` rather than the tabs; Verk project/cycle ids are not Linear's `slug-id` form | 🟡 | match | M3 | `tests/unit/linear-urls.test.ts`; live check 2026-12-17 (21 URLs) |
| "Install Verk" in sidebar | Not present | Removed from the sidebar footer. The component and the PWA install flow stay | ✅ | remove | M3 | live check 2026-12-17 |
| Calendar page | Not present | Removed from the sidebar. The page still answers at `/t/{team}/calendar` | 🟡 | remove | M3 | live check 2026-12-17 |
| Intake / Ask form | Triage and integrations | Removed from the sidebar. The page and settings stay, so existing intake links keep working | 🟡 | remove | M3 | live check 2026-12-17 |
| Pulse | Separate item | Inbox tab | ❌ | match | M3 | |

## 3. Issue list and board

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| View tabs | All issues / Active / Backlog plus custom views | "All issues / Active / Backlog" tabs on the list, in the URL as `?tab=active\|backlog` and combined with every other filter. Active is To do plus In progress (the status types `unstarted` and `started`); Backlog is the backlog status. The board and the archive have no tabs. Saved views still work as before and are not shown as tabs | 🟡 | match | M4 | `tests/unit/issue-tabs.test.ts`; live check 2026-12-17 (counts per tab, bogus tab falls back to All) |
| List columns | Priority, id, state, title, labels, project, estimate, due, assignee, age | P, ID, Status, Issue, Due, Cycle, Assignee | 🟡 | match | M4 | |
| Display options (list) | One popover | One "Display" popover, the same button and panel as the board's: group (6), sort (5). URL params `listGroup` and `listSort` are unchanged. Since 2026-12-18 (code-checked): sub-grouping (`listSub`) and nine display properties (`listHide`), in `components/issues-display-menu.tsx` and `lib/list-display.ts`. Still missing: sub-issues, completed window, empty groups, set as default | 🟡 | match | M4 | `tests/unit/list-display.test.ts`; live check 2026-12-17 (`?listGroup=status` groups the list; button 28px, 6px radius, 12px text) |
| Display options (board) | Same popover | Popover: group columns (4), sort cards (5), empty columns, card properties. Same button as the list's, but the panels still differ in content | 🟡 | match (unify) | M4 | live check 2026-12-17 |
| Sub-grouping / swimlanes | Yes | No | ❌ | match | M4 | |
| Layouts | List, Board, Timeline, Spreadsheet (unverified) | List, Board, Table and Timeline on one URL-driven switcher (`?layout=board\|table\|timeline`), `components/issues-layout-toggle.tsx`; no `⌘B` toggle yet | 🟡 | match | M4 | |
| Filters | Chip bar, all fields, and/or | A chip bar (removable chips plus a "Filter" add button) for Status, Priority, Cycle, Labels (by group), Assignee and Project: one value and "is" only. The filter-tree backend and the `advancedFilter` URL parameter exist. No operators, several values, AND/OR screen or single labels yet (`components/issue-filter-chips.tsx`, code-checked 2026-12-18) | 🟡 | match | M4 | |
| Bulk actions | Selection bar and context menu | Select, then `S`/`P`/`A`, or the bulk bar (status, priority, assignee, cycle, project, estimate, add and remove label) in `components/issues-list-client.tsx` (code-checked 2026-12-18); no context menu | 🟡 | match | M4 | |
| Peek | Hover or `Space` | `Space` peek exists | ✅ | match | M4 | |
| Virtualization | Large lists | Load more | ❌ | match | M4 | |
| Board drag and drop, keyboard drag | Yes | Yes (`M` pick up); guards in `AGENTS.md` | ✅ | keep | M4 | existing |
| Archive and export | Settings and views | Archive link, Export CSV | ✅ | match | M4 | |

## 4. Issue page and composer

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Layout | Content plus property sidebar | Full page: content plus stacked selects | 🟡 | match | M4 | |
| Property controls | Pills / popovers | Native-style selects | ❌ | match | M4 | |
| Description editor | Rich, slash menu, mentions, image paste | Plain textarea with Bold/List/Link/Code | ❌ | match | M4 | |
| Labels on issue | Property pill | Not in the property list (seen above the fold) | ❌ | match | M4 | |
| Activity and comments | One feed, threads, reactions | Separate components (`issue-activity`, `issue-comments`); below the fold, not inspected | 🟡 | match | M4 | |
| Toolbar | Breadcrumb, prev/next, favorite, `…` menu | Title, Agent brief, Saved, star, Archive, red Delete | ❌ | match | M4 | |
| Composer layout | Modal with chips, Create more, `⌘Enter` | Modal with two-column select grid, Cancel / Save draft / Create | 🟡 | match | M4 | |
| Composer fields | Includes labels, parent, templates | Labels, parent (by identifier), templates, Create more and popover date pickers are in (`components/create-issue-form.tsx`, code-checked 2026-12-18). Still missing: attachments, a sub-issue from a parent, `⌘⇧↩` save and start another | 🟡 | match | M4 | |
| Drafts | Auto-draft | Save draft button, Drafts page | 🟡 | match | M4 | |
| Required asterisks on Status / Priority | None | Only the title is required (code-checked 2026-12-18) | ✅ | match | M4 | |

## 5. Keyboard and command menu

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Command menu `⌘K` | Context-aware, actions on selection | Exists, navigation and status/priority/assignee actions | 🟡 | match | M4 | |
| `C`, `J/K`, `X`, `S/P/A`, `?` | Present | Present | ✅ | match | M4 | |
| `G` then letter navigation | Linear's own chord set (unverified) | Verk's set (`G I/E/B/C/P/N/M/T/R/D/L/H/U/S`) | 🟡 | match after capture | M0, M4 | |
| Label, estimate, project, cycle, due date, copy ID/branch, favorite, subscribe | Present (unverified) | Not in registry | ❌ | match | M4 | |
| Escape closes palette | Yes | Did not close in one automation run (may be an artifact) | 🟡 | verify manually | M4 | |

## 6. Planning surfaces

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Cycles | Auto-generated from team cadence, numbered | The manual form and the two shortcuts stay; a daily cron rolls a finished cycle over (open work carries), keeps one upcoming cycle queued for a team that runs cycles, and waits out the cooldown (`lib/services/cycles.ts`, code-checked 2026-12-18). Not numbered, no `completedAt`, one queued cycle | 🟡 | match | M2 | |
| Projects | Workspace-level, multi-team, modal create | Team-owned, `ProjectTeam` side table, always-open form | ❌ | match | M2 | |
| Project health and updates | On track / At risk / Off track | `ProjectUpdate` exists; initiative health enum | 🟡 | match | M2 | |
| Initiatives | Workspace-level, statuses, sub-initiatives | `teamId` required, optional `workspaceId`, nesting exists | 🟡 | match | M2 | |
| Roadmap / Timeline | Roadmap page, Timeline layout | Separate Roadmap, Timeline, Calendar pages | 🟡 | match | M3 | |
| Inbox | Two-pane with keyboard triage | Flat list with snooze/delete, Pulse tab | 🟡 | match | M7 | |
| Docs | Lightweight, attached | Knowledge workspace (spaces, reviews, grants, share links) | ❌ | flag + build Linear-style docs | M7 | |
| Phases and gates | Not present | Present | ❌ | flag | M3 | |
| Customers | Customer requests | Customers, demand page | 🟡 | match | M7 | |
| Releases | Present on some plans | Pipelines and stages | 🟡 | open | M7 | |

## 7. API, webhooks, import

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| GraphQL schema | Public schema, relay connections, `identifier`, `state`, `team`, `parent`, `children`, int priority | Own schema, with some of Linear's fields on `Issue`: `identifier` (and `issue(id: "ENG-123")` finds an issue by a current or old key of the endpoint's team), `priorityValue`, `priorityLabel`, `estimateValue`, `stateType`. Since 2026-12-18 (code-checked, `lib/graphql/schema.ts`): `state`, `team`, `parent` and `children` objects, and a Relay-style `IssuePage` on `issues` (`nodes`, `edges`, `pageInfo`, `first`/`after`). Still Verk's shape: `number`, `status` enum, enum priority, the other lists as plain arrays, no `viewer`, `organization` or `teams`, and write inputs take stored names | 🟡 | match | M5 | `tests/unit/graphql-identifier.test.ts`; live check 2026-12-17 (current key, old key, foreign key, missing) |
| Mutations | `issueCreate`, `commentCreate`, … returning `{ success, … }` | `issueCreate`, `issueUpdate`, `issueArchive`, `issueUnarchive` and `commentCreate` answer `{ success, … }` next to `createIssue`, `updateIssue`, `addComment` (code-checked 2026-12-18). Missing: the rest of Linear's names, `lastSyncId`, and Linear's input fields (`teamId`, `stateId`, `parentId`, integer `priority`) | 🟡 | match | M5 | `tests/unit/graphql-linear-writes.test.ts` |
| Auth | Personal key (raw header), OAuth 2 with PKCE, dynamic client registration | Team-scoped `verk_` keys with Bearer. OAuth 2.1 with PKCE: a client registers itself (RFC 7591), the person picks the team and read or read-write on the consent screen, tokens expire and refresh, and connections revoke (ADR 0019). Still team-scoped, not workspace-level | 🟡 | match | M5 | `tests/unit/oauth-*.test.ts` |
| Endpoint scope | Workspace-level | `/api/graphql` resolves the team from a `Bearer verk_` key, or a session's `x-verk-team`, and runs the same schema (`app/api/graphql/route.ts`, code-checked 2026-12-18). Still one team per key and no raw-key header | 🟡 | match | M5 | |
| Webhook envelope | `{ action, type, data, url, createdAt, … }` | Each webhook picks a payload format when it is created: "Verk" (the original `{ event, payload, teamId }`, still the default) or "Linear-compatible": `{ action, type, data, url, createdAt, organizationId, webhookTimestamp, webhookId }`. Issue `data` also carries `identifier`, integer `priority`, `priorityLabel`, numeric `estimate` and `state.type`; the stored values are kept (`verkPriority`, `status`). Events Linear has no twin for (knowledge, phases, agent) are sent in the Verk body even to a Linear-compatible hook. A Linear-compatible hook also gets `Linear-Delivery`, `Linear-Event` and `Linear-Signature` (bare hex HMAC-SHA256 of the raw body) next to the `X-Verk-*` headers. `issue.updated` also carries `updatedFrom` (previous values of the changed fields, in Verk's stored form); updates through other paths (parent, labels) do not | 🟡 | match + legacy mode | M5 | `tests/unit/webhook-linear-format.test.ts`; live check 2026-12-17 (stored bodies of both formats, `updatedFrom` on a change and none on a no-op) |
| Webhook logs and retries | Basic | Delivery log, retry, 14-day retention | ✅ | keep | M5 | existing |
| Linear CSV import | Full export | Reads the whole file as CSV, so a quoted description may hold commas, quotes and line breaks. Maps ID, Title, Description, Status, Priority (name or 0 to 4), Estimate (numeric; dropped and reported if off the team's scale), Due Date, Assignee (by email), Labels, Project, Parent issue (linked after every row exists, so a child may come first) and Cycle (matched by name; unknown ones are reported). `Duplicate` maps to canceled and `In Review` to in progress. Still missing: comments, attachments, relations, documents, views, cycles and projects as records of their own, users who are not already in the team, and a resumable job | 🟡 | match | M6 | `tests/unit/linear-csv.test.ts`, `tests/unit/linear-import-service.test.ts`; live upload 2026-12-17 (multi-line description, parent before child, estimate, due date, label) |
| Linear API import | Full | A background run with no cap ([`lib/services/import-run.ts`](../lib/services/import-run.ts); steps with a lease; dry run, cancel, retry): it creates the team's workflow states first, then pages the issues with a team filter, keeping the source's number, creator and dates when the identifier carries the team's key ([ADR 0022](decisions/0022-imports-keep-source-identifiers.md)); comments arrive threaded and dated, links as links, parents and relations once every issue exists; an identifier an earlier run imported is skipped, so a re-run is a no-op. Still missing: users who are not members (invites), labels' colours and groups, cycles and projects as records, files, archived issues, and a run against a real Linear workspace | 🟡 | match | M6 | `tests/unit/import-run.test.ts`, `tests/unit/import-states.test.ts`, `tests/unit/linear-pages.test.ts`; not run live: needs a Linear key |
| GitHub / GitLab / Slack | Branch names, magic words, unfurls | Present, key derived from slug | 🟡 | match | M6 | |
| MCP | Official MCP server | Own MCP server (78 tools). Connects the way Linear's does: the URL alone, OAuth 2.1 with self-registration, a consent screen with team and access choice, `/api/mcp/readonly`, refresh and revoke (`docs/mcp.md`). Tool names stay Verk's until M6 aligns them with the pinned reference | 🟡 | match at pinned date | M6 | `tests/unit/oauth-*.test.ts`, `tests/unit/mcp-http.test.ts` |
| SCIM / SAML / audit log | Higher plans | Present | ✅ | keep | | existing |

## 8. Settings

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Grouping | Account / Workspace / Team | Six groups (Preferences, Workspace, Team, Data, Integrations, Governance) in `components/settings-nav.tsx`, all under `/t/{team}/settings`; the account pages live at `/account`. Not Linear's three levels | 🟡 | match | M7 | |
| Team settings | Cycles, triage, estimates, auto-close/archive, templates | Spread across several pages | 🟡 | match | M7 | |
| Diagnostics (`system`) | Not user-facing | Admin page | ✅ | keep (admin only) | M7 | |

## 9. Look

| Item | Linear | Verk today | Status | Decision | M | Test |
| --- | --- | --- | --- | --- | --- | --- |
| Palette | Neutral | Warm cream and forest green (HeroUI) | ❌ | match via tokens | M8 | |
| Density | Compact | List is compact; forms and filter row are large | 🟡 | match | M8 | |
| Chips in rows | Avatars, labels, project, estimate | `—` placeholders when empty | 🟡 | match | M4 | |
| Empty states | Brief, illustrated | Dashed box, title and copy | 🟡 | match with own art | M8 | |
| Marketing claims | n/a | "Linear UX", "free forever", "no Gantt" while a Timeline page exists | ❌ | align to what ships | M8 | |

## 10. Won't do (explicit)

| Item | Reason |
| --- | --- |
| Linear logo, icons, illustrations, marketing copy | Brand and trade-dress risk; use own assets |
| Linear's hosted-only features (Linear Asks hosting, native desktop and mobile apps) | In scope as Verk's own self-hosted equivalents since the master plan — Asks and Reviews by [ADR 0027](decisions/0027-asks-reviews-and-agents-in-scope.md), installed clients by [ADR 0026](decisions/0026-installed-clients-beside-the-pwa.md) |
| Anything Linear ships after the pinned reference date | Re-diff quarterly instead |

## Update rules

- Change a row's *Status* only after the Test column links a passing test or a recorded manual check.
- Replace every `(unverified)` marker once the M0 capture confirms or corrects it.
- A feature with no row here is not in scope.
