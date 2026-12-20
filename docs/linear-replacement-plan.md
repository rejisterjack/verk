# Linear → Verk: the final implementation plan

Status: **accepted and in progress** (2026-12-18). It supersedes the sequencing of
[linear-dropin-plan.md](linear-dropin-plan.md); that document's decisions on every extra stay in
force. Decisions locked here are ADRs [0020](decisions/0020-linear-shaped-graphql-schema.md) to
[0025](decisions/0025-virtualised-issue-list.md). The working tracker is
[linear-parity-matrix.md](linear-parity-matrix.md).

The plan is built on a code-verified gap analysis of the `dev` branch at `ca0c44a`. Its findings,
in one line each: vocabulary and the daily issue flow are close to Linear's, the API and data
layers are not; imported issues lost their identifiers and workflow states; the Linear SDK is
refused on the auth header before it reaches the schema; the tracker under-reported about fifteen
shipped items.

## 0. Goal, definition of done, assumptions

**Goal.** A team moves from Linear to Verk and nobody notices except the logo: the same words,
screens and keys, old links open the same issue, scripts, SDK and webhooks keep working after a
base-URL and secret change, and the import loses nothing.

**Definition of done.** Every row is a hard gate for the programme:

| # | Criterion | Proof |
| --- | --- | --- |
| DoD-1 | Every old `KEY-n` link opens the same issue with the same history | importer golden test and a 20-issue spot check on the captured workspace |
| DoD-2 | The team's workflow states appear as their columns, in order, with colours | golden test compares state names, types and positions |
| DoD-3 | The pinned `@linear/sdk` runs the tier-1 operations with `baseUrl` pointed at Verk | SDK contract suite in CI |
| DoD-4 | Linear-format webhooks are shape-compatible (`actor`, four headers, every resource type) | `webhook-linear-format` tests and a real consumer |
| DoD-5 | Linear's keymap works (`⌘K`, `C`, `G I`, `⇧V`, `F`, `J/K`, `X`, `S/P/A`, `1/2/3`) | Playwright keymap spec from the capture |
| DoD-6 | The daily screens pass a side-by-side check against the capture | visual regression and a sign-off sheet |
| DoD-7 | All gates green: `bunx tsc --noEmit && bunx eslint <changed files> && bunx vitest run`, the parity journeys, Lighthouse ≥ 95 a11y on touched pages | CI |
| DoD-8 | The cutover runbook is rehearsed once on a copy of the captured workspace | rehearsal record under `docs/process/` |

**Assumptions.** The scope is "full parity" as [ADR 0017](decisions/0017-linear-drop-in-parity.md)
accepted it. An import targets a fresh team: identifiers are only preservable where no numbering
exists yet. Every change is additive and ships under the staged-surface rules of
[ADR 0011](decisions/0011-staged-surfaces-ga-opt-out-flags.md), so existing installs keep working.
Two engineers are assumed, one on the API and import, one on the UX; the one-engineer timeline is
in section 8.

<!-- plan:next-2 -->
## 1. Decisions locked

| # | Decision | Record |
| --- | --- | --- |
| D1 | A second, Linear-shaped GraphQL schema at `POST /api/graphql`; Verk's schema stays on `/api/teams/{id}/graphql` | [ADR 0020](decisions/0020-linear-shaped-graphql-schema.md) |
| D2 | Workspace credentials that accept the raw `Authorization` header; team keys unchanged | [ADR 0021](decisions/0021-workspace-credentials.md) |
| D3 | Imports write through their own path and keep identifiers, creators and dates | [ADR 0022](decisions/0022-imports-keep-source-identifiers.md) |
| D4 | The Linear keymap is the default; the classic one is an account preference | [ADR 0023](decisions/0023-linear-keymap-default.md) |
| D5 | Linear-shaped URLs become canonical in the last phase; `/t/…` redirects | [ADR 0024](decisions/0024-canonical-linear-urls.md) |
| D6 | The rich editor is the knowledge workspace's TipTap stack, shared; storage stays Markdown | this plan, work package 3.1 |
| D7 | One new dependency, `@tanstack/react-virtual`, for the list | [ADR 0025](decisions/0025-virtualised-issue-list.md) |
| D8 | Out of scope: Linear's brand assets, anything shipped after the pinned reference date, billing. Asks, native apps, Review Agent, coding agent and the Agent platform were excluded here and are now in scope | Superseded as to those exclusions by [ADR 0027](decisions/0027-asks-reviews-and-agents-in-scope.md) and [ADR 0026](decisions/0026-installed-clients-beside-the-pwa.md); [linear-parity-matrix.md](linear-parity-matrix.md), section 10 |

Two choices inside D3 are worth naming because they protect people: an import invites the emails it
does not know instead of creating users (`User.email` is unique across every workspace), and it
does not import archived issues as archived yet: the 30-day archive purge is gone since 2026-12-18,
and the importer turns `includeArchived` on with work package 7.

## 2. Architecture

### 2.1 GraphQL (D1)

```
lib/graphql/linear/
  schema.graphql        pinned subset of Linear's published SDL (licence checked), tier-1 types
  index.ts              builds the schema, binds the resolvers, getLinearSchema()
  context.ts            workspace principal → role per team (Membership + WorkspaceMember)
  connection.ts         toConnection({ rows, nextCursor }) → nodes / edges / pageInfo
  filters.ts            IssueFilter (eq, neq, in, null, and, or…) → compileFilter() in lib/issue-filter.ts
  order.ts              IssueOrderBy and includeArchived → listIssues() parameters
  errors.ts             Linear's error shape: { errors: [{ message, extensions: { type, code }, path }] }
  stubs.ts              correct nulls and empty connections for fields Verk does not have
  resolvers/            one file per type; every resolver calls the services layer (ADR 0008)
```

`app/api/graphql/route.ts` dispatches on `x-verk-schema` (default `linear`), authenticates with
the workspace parser (D2), raises this endpoint's query limits (today depth 8 and 400 fields, below
what the SDK's fragments need) behind a complexity budget, enables introspection and returns
Linear-compatible `Complexity-*` headers. `VERK_LINEAR_GRAPHQL=0` is the kill switch.

### 2.2 Credentials (D2)

`lib/api-auth.ts` gains `authenticateWorkspaceRequest(request, minRole)`: a raw or `Bearer` token,
resolved to a `WorkspaceApiKey` or a team `ApiKey`, returning the user, the workspace and the
caller's role per team. Team routes keep `authenticateRequest` unchanged.

### 2.3 Import pipeline (D3)

- `ImportRun` (stage, cursor, counts, report, status) and `ImportMapping` (source record → created
  row, unique per run) exist since 2026-12-18 in [schema.prisma](../prisma/schema.prisma).
- One job kind, `import.run`, registered in `lib/services/jobs.ts`: each run of the handler is one
  step (a few seconds of work) that claims the run through a lease on `ImportRun`, advances one
  stage, saves its cursor and queues its continuation, so a run advances one job at a time and a
  step that dies releases the lease. Stages, in order: `plan` (a dry run stops here; a real run
  refuses a team that already has issues of its own), `states`, `issues`, `links`, `done`. The
  settings page drives the same step while somebody watches it. Object stages (users and invites,
  labels with colour and group, cycles, projects, milestones, initiatives, documents, views), file
  attachments, link rewriting and a verify stage are still to come.
- Issue rows are written by [`createImportedIssue`](../lib/services/import-write.ts), which bypasses
  `createIssue`'s counter, triage rules, estimate checks, notifications, events and automations and
  raises the team's counter past the highest imported number.

### 2.4 Webhooks and MCP

- `lib/webhook-envelope.ts` gains `actor` and the full resource and action map;
  `lib/webhook-sign.ts` adds `Linear-Timestamp`; `Webhook.resourceTypes` selects what a hook
  receives; a `linear`-format hook retries on Linear's schedule (1 minute, 1 hour, 6 hours).
- `lib/mcp/tools/linear-aliases.ts` exposes Linear's tool names as wrappers over the same handlers,
  as a new `linear` toolset, so a host that cannot hold ninety tools can connect to exactly
  Linear's set.

### 2.5 UI building blocks

- `components/rich-editor/`, extracted from `components/knowledge-tiptap.tsx`: slash menu,
  mentions, image paste, checklists, code blocks, a `⌘/Ctrl Enter` hook, Markdown in and out.
- `components/issue-properties/`: the pill row and popovers (react-aria and HeroUI primitives,
  semantic colour tokens only).
- `components/filter-bar/`, over `lib/issue-filter-edit.ts` and the existing `advancedFilter` URL
  parameter.
- `components/list/virtual-list.tsx` (D7) with group headers, selection and peek.
- `lib/shortcuts/keymap.ts` with the `linear` and `classic` maps, read by
  `components/app/keyboard-shell.tsx` and the list, board and inbox handlers.

## 3. Work packages by phase

Sizes are engineer-weeks (ew). Phases overlap where noted. Every work package ends with the
`AGENTS.md` gates, a Chrome DevTools pass for anything visible, and a tracker update.

| Phase | Weeks | Effort | Exit criterion |
| --- | --- | --- | --- |
| 0 Reference and decisions | 1 | 2 ew | no `(unverified)` row in the tracker; ADRs accepted |
| 1 Lossless migration | 2 to 5 | 6 ew | DoD-1, DoD-2; the captured workspace imports twice with identical results |
| 2 API compatibility | 4 to 11 | 10 ew | DoD-3, DoD-4; the kill switch is documented |
| 3 Daily UX | 8 to 15 | 12 ew | DoD-5, DoD-6 for list, board, issue, composer, inbox, my issues, triage |
| 4 Planning, navigation, settings | 12 to 18 | 8 ew | DoD-6 for cycles, projects, initiatives, docs, settings |
| 5 Canonical URLs and look | 17 to 21 | 6 ew | Linear-shaped links everywhere; palette and copy aligned |
| 6 Hardening and cutover | 20 to 24 | 5 ew | DoD-7, DoD-8 |

### Phase 0 — Reference and decisions (Week 1)

| WP | Tasks | Files |
| --- | --- | --- |
| 0.1 Capture | Connect Linear's MCP; record teams, states, labels, cycles, projects, sample issues, the webhook config and the `?` shortcuts dialog; keep captures local and git-ignored; pin the date (2026-12-18) | `docs/process/m0-capture.md` |
| 0.2 Decisions | Write ADRs 0020 to 0025. **Done 2026-12-18.** | `docs/decisions/` |
| 0.3 Tracker | Apply the corrections from the gap analysis and replace every `(unverified)` row with capture evidence. **Corrections applied 2026-12-18; the capture is still open.** | [linear-parity-matrix.md](linear-parity-matrix.md) |
| 0.4 Contract scaffolding | A recorded Linear fixture and a contract runner that executes operations against a base URL. **Pinned 2026-12-18:** Linear's published schema under `tests/fixtures/linear/`, and `tests/unit/linear-contract.test.ts` validates every importer document against it. The runner against a base URL is still open | `tests/contract/linear/`, `tests/fixtures/linear/` |

### Phase 1 — Lossless migration (Weeks 2 to 5, 6 ew)

| WP | Tasks | Key files | State |
| --- | --- | --- | --- |
| 1.1 Run model and jobs | `ImportRun` and `ImportMapping`; steps with a lease under the `import.run` job kind; dry run, cancel, retry and a progress panel on the import page | [`lib/services/import-run.ts`](../lib/services/import-run.ts), [`components/import-run-panel.tsx`](../components/import-run-panel.tsx) | **done 2026-12-18** (pause is not offered; cancel and retry are) |
| 1.2 Fidelity writes | `createImportedIssue`: the source's number, creator, dates and triage flag; counter raised past the import; a taken number is reported and the issue is left out | [`lib/services/import-write.ts`](../lib/services/import-write.ts), [`lib/services/import.ts`](../lib/services/import.ts) | **done 2026-12-18** |
| 1.3 Workflow states | Create the team's real states (name, type, colour, in Linear's order) before its issues; map issues by state; Triage to triage | [`lib/services/import-states.ts`](../lib/services/import-states.ts) | **done 2026-12-18** |
| 1.4 Objects | Users and invites, labels with colour and group, cycles (number, dates, completion), projects (status, lead, dates, summary, icon), milestones, initiatives, documents, views. Today labels and projects are created by name only and cycles are matched, not created | `lib/import/stages/` | open |
| 1.5 Relations, comments, files | `blockedBy` and `similar` handled; parents and relations linked once every issue exists; comments threaded and dated (**done 2026-12-18**). Still open: comment reactions, attachments downloaded through `lib/object-storage` (today they arrive as links) | `lib/services/import-run.ts` | mostly done |
| 1.6 Plan, report, links | The dry run (issue and state counts, creators who are not members), the fresh-team rule, a report of up to fifty notes and a server-side team filter (**done 2026-12-18**). Still open: rewriting of `linear.app` links through the mapping table | `lib/services/import-run.ts` | mostly done |
| 1.7 Linear-shaped export | Every issue in Linear's CSV columns, documents as Markdown, attachments as files, built by a job | `lib/services/export.ts`, `lib/export.ts` | open |
| 1.8 Golden test | The captured workspace round-trips: identifiers, states, relations, comment counts; a second run changes nothing | `tests/unit/import-golden.test.ts` | open |

### Phase 2 — API compatibility (Weeks 4 to 11, 10 ew, overlaps Phase 1 from Week 4)

| WP | Tasks | Key files |
| --- | --- | --- |
| 2.1 Auth | `authenticateWorkspaceRequest`; the `WorkspaceApiKey` model and its page; `viewer`, `organization` | `lib/api-auth.ts`, `app/api/graphql/route.ts`, `app/account/page.tsx` |
| 2.2 SDL and connections | The tier-1 SDL; `connection.ts`, `filters.ts`, `order.ts`, `errors.ts`, `stubs.ts`; Linear's errors and complexity headers | `lib/graphql/linear/` |
| 2.3 Queries | `viewer`, `organization`, `teams`, `team`, `users`, `user`, `workflowStates`, `issueLabels`, `issue`, `issues`, `issueSearch`, `comments`, `attachments`, `cycles`, `projects`, `projectMilestones`, `projectUpdates`, `initiatives`, `documents`, `webhooks`, `customers` | `lib/graphql/linear/resolvers/` |
| 2.4 Mutations | `issueCreate/Update/Archive/Unarchive/Delete/BatchUpdate`, subscribe, labels, relations, `commentCreate/Update/Delete`, attachments, projects and updates, cycles, states, documents, webhooks, reactions; every payload with `lastSyncId`; `IssueCreateInput` with `teamId`, `stateId`, `parentId`, integer `priority`, float `estimate` | `lib/graphql/linear/resolvers/mutations.ts` |
| 2.5 Contract suite | The pinned `@linear/sdk` against this server, and a shape diff against the recorded fixture | `tests/contract/linear/` |
| 2.6 Webhooks | `actor`, `Linear-Timestamp`, `resourceTypes`, the full resource map, Linear's retry schedule, a health check on create | `lib/webhook-envelope.ts`, `lib/webhook-sign.ts`, `lib/services/webhooks.ts` |
| 2.7 MCP | The `linear` toolset with Linear's argument names; `search_documentation` over the docs | `lib/mcp/tools/linear-aliases.ts`, [mcp.md](mcp.md) |

### Phase 3 — Daily UX (Weeks 8 to 15, 12 ew)

| WP | Tasks | Key files |
| --- | --- | --- |
| 3.1 Rich editor | Extract the TipTap stack; a Markdown round-trip; description edits still flow through `updateIssueLocal` offline | `components/rich-editor/`, `lib/knowledge/` |
| 3.2 Issue page | Property pills and popovers (status, priority, assignee, labels, estimate, cycle, project, milestone, parent, due, relations, subscribers, linked PRs); one activity and comments feed with inline threads and reactions; breadcrumb, previous and next; the `…` menu (copy ID, link, branch, Markdown; duplicate; move to team; convert to sub-issue or project; archive; delete) | `components/issue-editor.tsx` becomes `components/issue-detail/`, `components/issue-comments.tsx`, `components/issue-activity.tsx` |
| 3.3 Reminders | A `Reminder` model and a daily job that turns one into a notification | `lib/services/reminders.ts`, `lib/services/maintenance.ts` |
| 3.4 Filter bar | Operators per field, several values, AND and OR groups, every field (single labels, created by, dates, estimate, milestone, relations, links, subscriber, parent, added to cycle); the tree in the URL; `F` opens the menu | `components/filter-bar/`, `lib/issue-filter-edit.ts` |
| 3.5 Display | Groupings (label, parent, team, customer, release, SLA), sorts (status, updated, due, link count, reverse), show sub-issues, the completed window, empty groups, set as default and reset, the count and estimate toggle, `⇧V`, `⌘B`, board swimlanes | `lib/list-display.ts`, `components/issues-display-menu.tsx`, `components/board-display-menu.tsx`, `components/board-view.tsx` |
| 3.6 Virtualised list | Windowed rows with group headers, selection, peek and live inserts; age and link-count columns; avatar, label and estimate chips | `components/list/virtual-list.tsx`, `components/issues-list-client.tsx` |
| 3.7 Keymap | Both maps; `G B` and `M` remapped; `I`, `L`, `⇧E/D/P/C`, `⌘⇧M`, `⇧S`, `⌘⇧.`, `/`, `⌘F`, the `O` chords, `G X`, `⌘⇧O`, `⌘⇧↩`, `⌘↩`, the inbox and triage keys, the editor keys; the preference | `lib/shortcuts/keymap.ts`, `components/app/keyboard-shell.tsx`, `components/app/shortcut-help.tsx` |
| 3.8 Inbox | Two panes (list and issue), keyboard triage, typed snooze dates, the Priority tab, new notification types, `⇧S` unsubscribe | `app/t/[teamSlug]/inbox/page.tsx`, `lib/services/notifications.ts` |
| 3.9 My issues | Tabs for Assigned (with the Focus grouping), Created, Subscribed and Activity | `app/t/[teamSlug]/my-issues/` (new), `lib/linear-urls.ts` |
| 3.10 Triage | `1`, `2`, `3`; decline with a comment; a duplicate picker that merges attachments and requests; show snoozed; return on activity; automatic triage for integration and non-member creators | `app/t/[teamSlug]/triage/page.tsx`, `lib/services/triage.ts`, `lib/email-intake.ts`, `lib/slack-intake.ts` |
| 3.11 Composer | `⌘⇧↩` save and start another, `⌘⇧O` sub-issue, `⌘⇧P` parent, `⌥C` from a template, attachments, Esc asks about a draft | `components/create-issue-form.tsx` |

### Phase 4 — Planning, navigation, settings (Weeks 12 to 18, 8 ew)

| WP | Tasks | Key files |
| --- | --- | --- |
| 4.1 Cycles | `Cycle.number` and `completedAt`, `Issue.addedToCycleAt`; start weekday, number of queued cycles, the auto-close mode (carry, backlog, leave); numbering on create; carried-over tracking and scope warnings | `lib/services/cycles.ts`, `lib/services/maintenance.ts`, `components/team-settings-form.tsx` |
| 4.2 Workspace entities | `Label.workspaceId` (a workspace label when set); projects exposed with `teams` from `ProjectTeam` and the host team; initiatives at workspace level | `lib/services/labels.ts`, `lib/services/projects.ts`, `lib/services/planning.ts` |
| 4.3 Navigation | The workspace menu (switcher, Settings, Invite, Help and Shortcuts, Install, Log out) replaces the footer popovers; a workspace section (Initiatives, Projects, Views, Roadmap, Pulse, Customers); a team section (Issues, Cycles, Projects, Views, Triage); cycles as one page; the `O` pickers | `components/app-sidebar.tsx` |
| 4.4 Settings | Account, Workspace and Team levels with Linear's page set; `system` stays admin-only | `components/settings-nav.tsx`, `app/t/[teamSlug]/settings/`, `app/w/[workspaceSlug]/settings/` |
| 4.5 Documents | Linear-style project documents on the rich editor, without the lifecycle machinery; `create_document` and `get_document` | `app/t/[teamSlug]/docs/`, `components/docs-forms.tsx` |
| 4.6 Pulse | A sidebar item instead of an inbox tab | `components/app-sidebar.tsx` |

### Phase 5 — Canonical URLs and look (Weeks 17 to 21, 6 ew)

| WP | Tasks | Key files |
| --- | --- | --- |
| 5.1 Canonical URLs | Move the pages under `app/[workspaceSlug]/…`; `/t/{slug}/…` answers 200 for one release, then 301; `active` and `backlog` map to the tabs; project and cycle URLs in `slug-id` form | `app/[workspaceSlug]/`, `app/t/`, `lib/linear-urls.ts` |
| 5.2 Look | Neutral palette tokens (at least 4.5:1 in both themes, semantic utilities only) and compact density; HeroUI defaults stay global | `styles/globals.css` |
| 5.3 Empty states and copy | Own illustrations and calls to action; marketing claims aligned with what ships | `components/empty-state.tsx`, `app/(marketing)/` |
| 5.4 Accessibility | Lighthouse on every touched page; focus order for the new popovers | — |

### Phase 6 — Hardening and cutover (Weeks 20 to 24, 5 ew)

| WP | Tasks |
| --- | --- |
| 6.1 Parity journeys | About thirty Playwright journeys: create, move, filter, display, keymap chords, inbox triage, triage accept, decline and duplicate, cycle rollover, project update, import from the fixture, Linear URLs, Linear-format webhook delivery |
| 6.2 Visual regression | Screenshots against the capture (baselines git-ignored) for the nine daily screens |
| 6.3 Performance | The perf gate on the virtualised list at 10,000 rows, GraphQL complexity under the SDK fragments, import throughput |
| 6.4 Docs | [webhooks.md](webhooks.md) (Linear format), [mcp.md](mcp.md) (the Linear toolset), an import guide, a `linear-cutover` runbook, CHANGELOG entries with "Breaking default" callouts |
| 6.5 Rehearsal | The full runbook on a copy of the captured workspace; the record goes under `docs/process/` |
| 6.6 GA | Remove `VERK_LINEAR_GRAPHQL` after one release without incident (the three-release rule) |

## 4. Schema migrations

All additive ([migrations.md](migrations.md)); one migration per change, backfills separate.

| Model | Change | WP |
| --- | --- | --- |
| `ImportRun`, `ImportMapping` | new tables, with a step lease (`lockedAt`, `lockedBy`) on the run. **Landed 2026-12-18.** | 1.1 |
| `Reminder`, `WorkspaceApiKey` | new tables | 3.3, 2.1 |
| `Issue` | `sourceId` (unique), `addedToCycleAt` | 1.2, 4.1 |
| `Cycle` | `number`, `completedAt` | 4.1 |
| `Team` | `cycleStartWeekday`, `upcomingCyclesCount`, `cycleAutoCloseMode`, `triageEnabled` | 4.1, 3.10 |
| `Label` | `workspaceId` and its index | 4.2 |
| `Project` | `icon`, `color` | 1.4 |
| `Webhook` | `resourceTypes` | 2.6 |
| `NotificationType` | new values (`ISSUE_UNASSIGNED`, `RELATION_ADDED`, `PROJECT_UPDATE`, `REMINDER`, `CYCLE_ADDED`, `TRIAGE_ADDED`) | 3.8 |
| `SavedView`, `ViewLayout` | `displayJson` (sub-group, properties, completed window, empty groups); `TABLE` and `TIMELINE` layouts | 3.5 |
| Backfills | `Cycle.number` per team; `Team.issueCounter` after an import | 4.1, 1.2 |

Not changed on purpose: `Issue.status` ([ADR 0018](decisions/0018-workflow-state-at-the-boundary.md)),
`ApiKey.teamId`, and `Project.teamId` (the host team stays; membership rides on `ProjectTeam`).

## 5. Test and verification plan

- **Unit (vitest, the database and services mocked):** every mapping of every stage, the fields
  `createImportedIssue` writes, the connection helper, the filter compiler, the error shape, both
  keymaps, the display parsing.
- **Contract (`tests/contract/linear/`):** the pinned `@linear/sdk` against the running app, and a
  shape diff against the recorded fixture (presence and types, never values).
- **Golden:** the captured workspace round-trips through the importer and a second run is a no-op.
- **End to end (Playwright, the suite's own account, nothing seeded):** `linear-keymap`,
  `linear-urls`, `filter-bar`, `display-options`, `inbox-triage`, `triage-actions`,
  `import-linear`; the existing `keyboard`, `offline`, `workflows` and `smoke` specs stay green.
  They follow [testing.md](testing.md).
- **Live:** Chrome DevTools at `http://localhost:23817` after each visible package: computed
  styles, the service-worker check, a Lighthouse snapshot for accessibility-relevant work.
- **Gates per change:** `bunx tsc --noEmit && bunx eslint <changed files> && bunx vitest run`; the
  migrations test and the drift check in CI.

## 6. Cutover runbook (for each team that moves)

1. **The day before:** freeze Linear writes for the window (or accept a short delta), keep Linear's
   own export as a backup, create the workspace and the team with the same key in Verk.
2. **Dry run:** `import.plan` with the Linear key; read the counts, the state mapping, the unknown
   emails and the dropped relations.
3. **Import:** `import.run`; check the counts per entity and twenty issues by hand (identifier,
   state, relations, comments, attachments); rebuild the search index; confirm the counter.
4. **Re-point:** the GitHub and GitLab webhooks and PR automations, the Slack app, Sentry, each
   outbound webhook (URL and secret, format "Linear-compatible"), the SDK clients (base URL and a
   workspace key), the OAuth apps.
5. **People:** the invites go out; announce the keymap and the URL change; share the `?` help.
6. **Freeze Linear:** read-only, or kept as an archive for thirty days. There is no dual-write.
7. **The day after and the week after:** the diagnostics page, the webhook deliveries, the job
   queue, a sample of Linear-shaped links.

## 7. Risks

| Risk | Mitigation |
| --- | --- |
| SDK fragments drift or fail on a missing field | build from the pinned SDL, stub with correct nulls, the contract suite on every pull request, a quarterly re-diff |
| A large workspace times out the import or hits Linear's complexity limit | a cursor-checkpointed job with a time budget per run, pacing, a server-side team filter, resumable |
| Identifier collisions and counter drift | the fresh-team rule in the dry run; the counter raised to the maximum plus one; the golden test |
| A state maps to the wrong type | map by Linear's state id first and its name second; report every fallback |
| Offline sync and board drag regressions | keep the two-key reorder shape, `columnKey` and `baseRevision`; the existing offline and drag tests gate every 3.x package |
| The keymap change surprises current users | the classic keymap preference; both maps in the end-to-end spec |
| The additive-migration promise | every change in section 4 is additive; enums only gain values |
| The design-system audit | semantic tokens only; the neutral palette reuses the contrast audit from git history |
| Tracker and docs drift | new docs are linked from `docs/README.md`; the matrix is updated in every package's definition of done |

## 8. Timeline

About 24 calendar weeks with two engineers (49 engineer-weeks in total); about 30 to 32 weeks with
one. The first milestone a pilot team can use is the end of Phase 2 (week 11): a lossless import
and a working SDK and webhooks.

## 9. What is done, and what comes next

Done on 2026-12-18: this plan, ADRs 0020 to 0025, the tracker corrections, the `ImportRun` and
`ImportMapping` tables with their step lease, `createImportedIssue` with the CSV importer wired to
it, the job-based Linear import (plan, states, issues, links and done stages; dry run, cancel,
retry; the settings panel), the state import, threaded comments, links, the `blockedBy` mapping,
and their tests. The old synchronous API import, capped at 2,000 issues, is gone.

Also done on 2026-12-18, the first corrections from the technical audit: the four importer
documents Linear refused are repaired (seven of seven validate against the pinned schema),
the Linear-shaped ZIP export type-checks and is in the OpenAPI document, and the importer's
documents are a tested contract (`tests/unit/linear-contract.test.ts`).

Next, in order: the object importers (1.4), file attachments (1.5), link rewriting (1.6), the
Linear-shaped export (1.7), the golden test (1.8), then the API compatibility work (Phase 2).
The reference capture (0.1) needs a Linear connection.







