# Verk vs Linear: parity report

Goal reviewed: make Verk's design, UX and user flows match Linear closely enough to be a drop-in replacement.

**Method.** Code review (schema, services, GraphQL, importers, shortcuts, sidebar, display menus) plus a live pass in Chrome DevTools against `http://localhost:23817`, signed in as the local e2e account (team `acme-engineering`, one issue `ACM-1`).

**Not covered.** Triage, Planning (roadmap, timeline, calendar, dashboards, insights, releases), More (docs, customers, intake) and Settings were not opened live. The issue detail page was seen above the fold only (no comments or activity). Drag and drop, peek and the Linear-style filter syntax were not exercised. Findings about those areas come from code only. Nothing was changed in the app.

## Verdict

Verk is **Linear-inspired, not a drop-in replacement**. The vocabulary and daily workflow are close (inbox, my issues, cycles, projects, triage, `⌘K`, `G` chords, board, saved views). Three things block "drop-in":

1. The API and data model are not Linear-compatible.
2. Linear import is lossy.
3. Several core UX surfaces differ in structure (display options, issue detail, composer, sidebar).

## 1. What matches Linear

| Area | Evidence |
| --- | --- |
| Command menu | `⌘K` opens a palette with a "Search, or try assignee:me status:todo..." field, Navigate, Actions and Appearance groups. Status, priority and assignee are set from it (`components/app/command-palette.tsx`). |
| Keyboard | `C` create, `J/K` move, `X` select, `S/P/A` set status/priority/assignee, `Space` peek, `?` help, `G` then a letter to navigate, `M` to pick up a board card (`lib/shortcuts/registry.ts`). `C` was confirmed live; it opens the composer. |
| Sidebar | Inbox and My issues on top, a team section (Issues, Cycles, Current, Upcoming, Projects, Triage, Drafts), collapsible Planning and More groups, a search button with `⌘K` and a quick-create button. |
| Issues | Team-numbered keys (`ACM-1`), sub-issues, relations, labels with groups, estimates, due and start dates, visibility, archive, drafts. |
| List | Columns P, ID, Status, Issue, Due, Cycle, Assignee; bulk select; "New issue" row; issue count. |
| Board | Columns by status, per-column counts and add buttons, collapsible columns, keyboard drag (`M`), "Display" popover. |
| Inbox | Notifications and Pulse tabs, All/Unread, Mark all read, snooze and delete (code). |
| Planning objects | Initiatives, projects with milestones, cycles with start/end/active, releases, customers, saved views and favorites. |
| Integrations | GitHub, GitLab and Slack (including unfurls), Sentry links, webhooks, an MCP server and GraphQL/REST APIs, SCIM, SAML, OAuth apps. |

## 2. Gaps and findings

### A. API and data compatibility (blocks "drop-in")

- **GraphQL is Verk's own schema** (`lib/graphql/schema.ts`):
  - `Issue` has `number`, `status` (enum `BACKLOG|TODO|IN_PROGRESS|DONE|CANCELLED`), `priority` (enum), `estimate: String`.
  - There is no `identifier`, no `state`/`team`/`parent`/`children`, no relay `nodes`/`edges`/`pageInfo`.
  - Mutations are `createIssue`, `updateIssue`, `addComment` and similar. Linear's SDK mutations (`issueCreate`, `commentCreate`, ...) and its type names are not present.
  - Existing Linear SDK code, scripts and integrations cannot be pointed at Verk.
- **Webhooks use their own envelope.** The body is `{ event, payload, teamId }` (`lib/services/webhooks.ts`), not Linear's `{ action, type, data, url, createdAt }`.
- **Two state concepts.** `Issue.status` (coarse enum) and `Issue.workflowStatusId` (the real column) are kept in sync by `resolveWorkflow...` using `TYPE_TO_STATUS` (`lib/services/workflow.ts`). `AGENTS.md` already records column drift when a write skips the re-pairing. Linear has one `state` with a `type`.
- **Issue key is derived, not configured.** `teamKeyPrefix` takes the first three letters/digits of the team slug (`acme-engineering` -> `ACM`) (`lib/utils.ts`). Teams cannot choose a key like `ENG`, so imported `ENG-123` links and branch names will not line up. Several places (GitHub, Slack, search) reuse that derivation.
- **Priority** is a string enum (`URGENT|HIGH|MEDIUM|LOW|NONE`). Linear uses integers 0-4. The importer has to map them, and the list view's priority column shows icons, not Linear's ordering.

### B. Import fidelity (blocks migration)

- **Linear CSV** (`lib/import/linear-csv.ts`) keeps only: title, description, status, priority, assignee email, labels, project name.
  - Lost: original identifier/number, parent, cycle, estimate, due/start/created/completed dates, creator, comments, attachments, relations, project metadata.
  - A `Triage` status is mapped to `BACKLOG`.
  - The parser splits on newlines, so quoted multi-line descriptions are broken.
- **Linear API import** (`lib/import/linear-pages.ts`) requests only `title, description, priority, state, assignee email, team key, labels, project`. It is capped at 2,000 issues. It does not bring comments, cycles, estimates, parents, dates, or projects/initiatives/documents/views as objects.
- Result: a migration loses history and breaks cross-references, so users cannot switch over with their data intact.

### C. Navigation and shortcuts

- **Sidebar order differs from Linear.** Linear puts Inbox and My issues first, then workspace-level Initiatives/Projects/Views, then each team's Issues/Projects/Cycles/Views. Verk has Team (Issues, Cycles, Current, Upcoming, Projects, Triage, Drafts), then Planning and More as collapsed groups. "Current" and "Upcoming" appear as nested links; Linear treats cycles as one page.
- **Chord mapping is Verk-specific** (`G E` issues, `G B` board, `G L` timeline, `G H` insights, `G U` customers). I did not verify Linear's chords; check them against Linear's current docs.
- **Missing issue-level shortcuts** (none are in `SHORTCUTS`): label, estimate, project, cycle, due date, copy ID/branch/link, favorite, subscribe, delete.
- **Palette items render in ALL CAPS** ("GO TO INBOX", "CREATE ISSUE"). Linear uses sentence case.
- **Escape** did not close the palette in my automation run; I then typed into its input. This may be an automation artifact. Verify manually.

### D. Views and display options

- **List and board are inconsistent.** The board has a single "Display" popover (group columns by Status/Priority/Assignee/Project, sort cards by Manual/Priority/Newest/Oldest/Title, show empty columns, card properties, Reset). The list has two separate selects, "Group" (6 options) and "Sort" (5 options), and no property toggles (`components/issues-display-menu.tsx`, `lib/list-display.ts`).
- **Missing in the list:**
  - sub-grouping
  - ordering by due date or updated date
  - show/hide of sub-issues and completed issues
  - display-property picker
  - spreadsheet layout
  - Linear-style compact layout toggle
- **Layouts are List and Board only.** Timeline and Calendar are separate pages, not layouts of the same view.
- **Filters:** a "Filters" button plus a search box and Status/Priority/Cycle selects always visible. Linear shows an add-filter chip bar with an unbounded set of fields and AND/OR groups. Verk has a filter-tree API, but the UI exposes only three fixed selects plus the builder behind "Filters".
- **Board:** default columns are the four status types (Backlog, Todo, In Progress, Done). There is no Canceled/Triage column; archived/cancelled issues are not shown on the board.

### E. Issue detail and creation

- **Detail is a full page, not Linear's two-pane layout.** Header with title and `ACM-1`, an "Agent brief" button, "Saved" indicator, star, Archive and a red Delete button (a destructive action in the main toolbar). Main column: title, description box with Bold/List/Link/Code buttons, sub-issues, relations, links. Right column: full-width labelled selects for Status, Priority, Kind, Estimate, Start/Due date, Assignee, Cycle, Project, Release, Milestone, Visibility, Extra readers, Subscribed.
- **Differences from Linear:** property pills instead of stacked selects; a rich editor with slash commands and mentions instead of a plain textarea with a four-button toolbar; labels are not visible in the property list (they are managed elsewhere); comments and activity were below the fold and not checked.
- **Composer** (`C`) is a centered modal with title, description and a two-column select grid (Status, Priority, Estimate, Start date, Due date, Assignee, Cycle, Project, Milestone) and Cancel / Save draft / Create. Gaps against Linear: no labels field, no "create more" toggle, no team/parent/template pickers, native date inputs (`mm / dd / yyyy`) instead of a date popover, and required-field asterisks on Status and Priority (which always have defaults).
- **List row** has no labels, estimate or project chips, and the due/cycle/assignee columns show `—`, not avatars and pills.

### F. Planning pages

- **Projects:** the "New project" form is always expanded above the list (name, summary, status, lead, start, target, Create project) with a "Hide form" button. Linear opens a modal from a button. Header offers Initiatives and Roadmap shortcuts, search and sort.
- **Cycles:** an expanded "New cycle" form (name, start, end, Active checkbox) with "Schedule upcoming" and "Start next cycle" shortcuts. Linear generates cycles automatically from a team cadence; Verk creates them manually.
- **Inbox:** the page is a flat notification list; Linear's inbox is a list/detail split with keyboard triage (snooze, delete, mark read) from the list. Verk keeps its Pulse tab, which Linear does not have.
- **Empty states** are plain dashed boxes with a title and short copy; no illustrations or CTAs matching Linear's.

### G. Visual language

- Warm cream/forest-green palette with HeroUI controls, instead of Linear's near-monochrome neutral palette and purple accent. `AGENTS.md` makes the semantic color tokens non-negotiable, so matching Linear's look means changing tokens in `styles/globals.css` rather than components.
- Dense typography and row height are close to Linear in the list (13px text, tight rows), but the native-looking select controls, always-visible filter row and large form controls read as a form-heavy app, not Linear's chrome.
- The marketing site says "Linear UX" and compares price and infrastructure with Linear and Plane. It also says Verk intentionally ships no Gantt charts, yet the app has a Timeline page. Keep claims aligned with what ships.

### H. Extra surface that Linear does not have

Phases and gates, knowledge workspace, agent claims and context packs, customers demand, ask form, pulse, dashboards and insights builder. These are product strengths but widen the gap from "same as Linear".

### I. Data observations from the schema

- `Issue.projectId` is optional, and so is `cycleId`; `Project` is owned by one team (`ProjectTeam` for contributors). Linear's projects span teams natively.
- Issue-number uniqueness is per team (`@@unique([teamId, number])`), as in Linear.
- Initiatives require `teamId` even though a `workspaceId` exists for workspace-level ones.

## 3. Prioritised roadmap

| # | Work | Why | Size |
| --- | --- | --- | --- |
| 1 | **Decide the target**: Linear-compatible data/API, Linear-looking UI, or both | Everything below depends on it | decision |
| 2 | **Single workflow state** on issues (retire the coarse `status` or derive it, with one write path) | Removes column drift and matches Linear's `state` model | M |
| 3 | **Editable team key** (e.g. `ENG`) stored on the team, used everywhere keys are shown or parsed | Imported identifiers, branch names and links stay valid | S-M |
| 4 | **Linear-shaped GraphQL layer** at its own endpoint: `Issue` (`identifier`, `state`, `team`, `parent`, `children`, int `priority`, numeric `estimate`), `Team`, `WorkflowState`, `Cycle`, `Project`, `Comment`, `User`, `IssueLabel`, relay connections, `issueCreate`/`issueUpdate`/`commentCreate`/`issueArchive` | Lets Linear SDK code and scripts point at Verk | L |
| 5 | **Linear-style webhook payloads** (`action`, `type`, `data`, `url`, `createdAt`) alongside the current envelope | Existing webhook consumers keep working | M |
| 6 | **Complete the importer**: identifier/number, parent, cycle, estimate, dates, creator, comments, relations, projects, initiatives, users; remove the 2,000 cap with resumable paging; robust CSV parsing | Migration without data loss | L |
| 7 | **Unify display options**: one Display popover for list and board (grouping, sub-grouping, ordering, display properties, show sub-issues/completed/empty) persisted per view | Biggest everyday UX gap | M |
| 8 | **Filter bar**: add-filter chips with all fields and AND/OR, backed by the existing filter tree | Matches Linear's filtering | M |
| 9 | **Issue detail rework**: property pills, rich editor with slash commands/mentions, activity stream beside comments, peek panel from the list | Core daily screen | L |
| 10 | **Composer**: labels, parent, template, create-more, popover date pickers, sentence-case labels | Quick issue capture parity | M |
| 11 | **Shortcut parity** for label/estimate/project/cycle/due date/copy ID, plus the palette in sentence case | Keyboard-first feel | S-M |
| 12 | **Navigation reshuffle**: workspace-level Initiatives/Projects/Views section, per-team Issues/Projects/Cycles/Views, cycles as one page with automatic generation | Familiar mental map | M |
| 13 | **Visual pass**: neutral palette tokens, avatar/label/estimate chips in rows, modal creation for projects and cycles | Look and feel | M |
| 14 | **Regression gate**: Playwright specs for the matched flows (create, move, filter, display, import, API compatibility) | Keep parity from drifting | M |

Suggested order: 1, then 2-5 (compatibility foundation), then 6, then 7-11 (UX parity), then 12-13, with 14 added as each step lands.

## 4. Open questions for the owner

1. Is "drop-in" about **data and API** (existing Linear scripts and SDK keep working), **look and feel**, or both?
2. Should teams keep the derived three-letter key, or choose their own?
3. Keep the extras (phases, knowledge, agents) in the main navigation, or move them behind a Linear-style minimal default?
4. Which Linear version is the reference for chords and screens? Linear changes often; pin one before building.
