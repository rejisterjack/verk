# Remaining Linear replacement work: the execution task list

Generated from [linear-remaining-work.csv](linear-remaining-work.csv) by `bun scripts/remaining-tasks.mts render`. Do not edit it by hand: change the register with

```sh
bun scripts/remaining-tasks.mts set <ID>[,<ID>...] --state <state> [--changeset <text>] [--evidence <text>]
```

and the task list is rewritten with it. The register keeps the tracker's original status, owner, proof and constraints; only the execution state, the changeset and the evidence reference change here. A row is **Implemented** when its persistence, authorization, service logic, callers, recovery paths and deployment configuration exist. The tracker row becomes `done` only when its named proof is recorded in the final phase, so nothing on this list is closed by being implemented.

The [execution plan](linear-remaining-development.md) explains each package; the [change register](linear-change-register.md) records each change's owner, consumers, migration, feature control and rollback.

## Where it stands

| Rows | Total | Implemented | Partially implemented | In progress | Unassessed | Dependency recorded | Deferred to final verification | Awaiting authorization |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Development (D01 to D45) | 407 | 58 | 24 | 68 | 252 | 5 | 0 | 0 |
| Final verification (V01 to V05) | 85 | 0 | 0 | 0 | 0 | 5 | 80 | 0 |
| Production transition (R01) | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |

Development rows implemented: **58 of 407**, partially implemented: 24.

## Execution order

A package is listed after everything it depends on. Work within a package starts from its first unfinished row; a row's own `do:` note replaces the package's work where they differ.

1. **D01** · Working tree and decisions · P0 · lead A+B · 5 rows
2. **D02** · Reference and consumer inventory · P0 · lead A+B · 8 rows · after D01
3. **D03** · Deployable environments and controls · P0 · lead A · 4 rows · after D01
4. **D04** · Effective access and workspace identity · P0 · lead A · 7 rows · after D01
5. **D05** · Workflow and recovery semantics · P0 · lead A · 10 rows · after D04
6. **D06** · Project statuses and interrupted schema work · P0 · lead A+B · 1 row · after D01, D04
7. **D07** · Identity resolution and migration state · P0 · lead A · 13 rows · after D03, D04, D05
8. **D08** · Object graph, history and child recovery · P0 · lead A · 14 rows · after D06, D07
9. **D09** · Files, rich content and links · P0 · lead B · 8 rows · after D04, D07
10. **D10** · Incremental migration and reconciliation · P0 · lead A · 3 rows · after D08, D09
11. **D11** · Export, backup and restore tooling · P0 · lead A · 9 rows · after D03, D07, D09
12. **D12** · Canonical navigation and workspace preferences · P0 · lead B · 10 rows · after D04
13. **D13** · Credentials and API foundations · P0 · lead A · 7 rows · after D02, D04
14. **D14** · Issue composer and offline writes · P0 · lead B · 12 rows · after D04, D05, D09
15. **D15** · Issue detail and lifecycle actions · P0 · lead B · 14 rows · after D05, D12, D14
16. **D16** · Filters, saved views and search · P0 · lead A+B · 12 rows · after D04, D05, D12
17. **D17** · Large collections, keyboard and accessibility · P0 · lead B · 17 rows · after D12, D14, D15, D16
18. **D18** · Personal work, inbox and delivery · P0 · lead B · 9 rows · after D04, D12, D14
19. **D19** · Triage and service levels · P0 · lead A+B · 7 rows · after D05, D18
20. **D20** · Cycle planning and history · P0 · lead A · 9 rows · after D05, D18
21. **D21** · Portfolio and progress · P0 · lead A+B · 10 rows · after D04, D06, D12, D16
22. **D22** · Update reminders and Pulse · P0 · lead B · 2 rows · after D18, D21
23. **D23** · Documents and collaborative knowledge · P0 · lead B · 10 rows · after D04, D09, D12, D14
24. **D24** · Customer accounts, demand and communication · P1 · lead A+B · 7 rows · after D04, D09, D16, D21
25. **D25** · Release lifecycle and deployment events · P1 · lead A+B · 8 rows · after D04, D05, D09, D21
26. **D26** · Metric definitions and dashboards · P1 · lead A+B · 13 rows · after D16, D19, D20, D21, D24
27. **D27** · Automation execution · P1 · lead A · 10 rows · after D05, D18, D19, D20, D21
28. **D28** · GraphQL and client operation coverage · P0 · lead A · 7 rows · after D13, D15, D16, D18, D20, D21, D23, D24, D25
29. **D29** · MCP compatibility profile · P0 · lead A · 18 rows · after D13, D15, D16, D18, D21, D23, D24, D25
30. **D30** · Reliable outbound events · P0 · lead A · 6 rows · after D03, D04, D13, D27
31. **D31** · Administration and operations UI · P0 · lead B · 9 rows · after D03, D04, D11, D13, D30
32. **D32** · Integration platform and catalog · P0 · lead A+B · 8 rows · after D13, D27, D30, D31
33. **D33** · Active integrations and remaining connectors · P0 · lead A+B · 4 rows · after D19, D25, D30, D32
34. **D34** · Asks and requester portal · P1 · lead B · 11 rows · after D19, D23, D24, D27, D33
35. **D35** · Reviews and provider authority · P1 · lead A+B · 14 rows · after D13, D29, D32, D33
36. **D36** · Optional AI and retrieval · P2 · lead A · 12 rows · after D04, D13, D16, D21, D23, D27
37. **D37** · Duplicate and triage suggestions · P2 · lead B · 3 rows · after D19, D36
38. **D38** · Isolated coding jobs · P2 · lead A · 11 rows · after D03, D04, D32, D35, D36
39. **D39** · Review agent and agent client operations · P2 · lead A+B · 6 rows · after D29, D35, D38
40. **D40** · Shared native interfaces · P2 · lead A+B · 1 row · after D01, D12, D14, D18
41. **D41** · Desktop clients · P2 · lead B · 12 rows · after D40
42. **D42** · Mobile clients · P2 · lead B · 11 rows · after D40
43. **D43** · Scale, observability and upgrades · P0 · lead A · 16 rows · after D03, D04, D10, D11, D16, D17, D27
44. **D44** · Cutover controls and write journal · P0 · lead A · 7 rows · after D03, D10, D11, D13, D27, D30, D33, D40
45. **D45** · Cross-surface completion and handoff · P0 · lead A+B · 12 rows · after D01, D02, D03, D04, D05, D06, D07, D08, D09, D10, D11, D12, D13, D14, D15, D16, D17, D18, D19, D20, D21, D22, D23, D24, D25, D26, D27, D28, D29, D30, D31, D32, D33, D34, D35, D36, D37, D38, D39, D40, D41, D42, D43, D44
46. **V01** · Reference and contract qualification · P0 · lead A+B · 14 rows · after D45
47. **V02** · Migration and restoration evidence · P0 · lead A+B · 11 rows · after V01
48. **V03** · Daily journeys and integrations · P0 · lead A+B · 21 rows · after V01
49. **V04** · Security, accessibility, capacity and native certification · P0 · lead A+B · 16 rows · after V01
50. **V05** · Operational rehearsal and acceptance dossier · P0 · lead A+B · 23 rows · after V02, V03, V04
51. **R01** · Authorized production transition and stabilization · P0 · lead A+B · 3 rows · after V05

---

## 01 · Foundation and immediate gaps

### D01 · Working tree and decisions

**P0 · lead A+B · 5 rows · 3 implemented · evidence at V01**

Outcome: Each change has an owner, dependent consumers, forward migration, feature control and compatible rollback version. Record unimplemented cases explicitly.

Work: Preserve local work. Separate the shared schema, service, adapter and client changes by dependency. Write the decisions superseding PWA-only and the old scope exclusions. Assign the service contracts and implementation boundaries to A and B. Keep existing deployment behavior until enabled.

- [ ] **Q.01** Contracts approved before backend and frontend run in parallel — `open` · owner A+B · **In progress** · proof review at V01 · artifact: docs/linear-change-register.md: D06 and D04 contracts written; every later package writes its contract there before its consumers
- [ ] **Q.02** Two-week iterations, each a testable increment and an updated parity inventory — `open` · owner A+B · **In progress** · proof review at V01 · do: Use fortnightly implementation checkpoints, record paths and unresolved behavior, and defer all test execution to the final phase. · artifact: docs/linear-change-register.md: iteration log, iteration 1 recorded
- [x] **G.04** An ADR superseding PWA-only ([0002](decisions/0002-pwa-only-no-native-shells.md)) — `open` · owner A+B · **Implemented** · artifact: docs/decisions/0026-installed-clients-beside-the-pwa.md; ADR 0002 marked superseded; decisions index, docs/README.md, architecture.md
- [x] **G.05** An ADR superseding the exclusions of Asks, Reviews, native apps and coding agents — `open` · owner A+B · **Implemented** · artifact: docs/decisions/0027-asks-reviews-and-agents-in-scope.md; linear-parity-matrix.md section 10; linear-replacement-plan.md D8
- [x] **G.07** Uncommitted work preserved and brought in through reviewed changes — `partial` · owner A+B · **Implemented** · do: Preserve existing local edits and track the intended change groups now. Record review outcomes only at final qualification. · artifact: docs/linear-change-register.md; prisma/migrations/20261220100000_project_states replaces the in-place edit of the committed delivery_customers migration; lib/reactions.ts type fix

### D02 · Reference and consumer inventory

**P0 · lead A+B · 8 rows · 0 implemented · evidence at V01**

Outcome: Every observed operation has a version, calling client, owning work package and compatibility decision. Missing access leaves an explicit unknown. It need not stop work against pinned inputs.

Work: Collect the named prerequisite and record the remaining dependency. Use the existing schema pin.

- [ ] **0.01** Restore live MCP connectivity and verify the target workspace (D00) — `blocked: Linear and workspace access` · owner A · **Dependency recorded** · proof review at V01 · do: Record the authorized source organization, target workspace and actor scopes. Leave connection proof for V01.
- [ ] **0.02** Capture workspace configuration, settings, workflows, shortcuts, permission boundaries — `blocked: Linear access` · owner A+B · **Dependency recorded** · proof capture at V03
- [ ] **0.03** Capture light and dark screenshots, desktop and mobile — `blocked: Linear access` · owner B · **Dependency recorded** · proof capture at V03
- [ ] **0.04** Pin the Linear SDK at a recorded version — `open` · owner A · **Unassessed** · proof review at V01 · do: Pin the actual client dependency and lockfile and record the version in the consumer inventory.
- [ ] **0.06** Pin the Linear MCP tool definitions — `blocked: Linear MCP access` · owner A · **Dependency recorded** · proof review at V01 · do: Obtain a sanitized tool-discovery response with scopes, annotations and structured output. Treat 81 as the tracker baseline until captured.
- [ ] **0.07** Inventory integrations and client operations (D00) — `blocked: workspace admin access` · owner A · **Dependency recorded** · proof review at V01 · do: Name an owner and direction for every installed provider and consuming automation. Elevate active clients to cutover blockers.
- [ ] **0.08** Versioned feature and contract comparison framework — `partial` · owner A · **Unassessed** · proof review at V01 · do: Use the existing schema pin. Record the SDK version, MCP names and exact input/output shapes, roles, settings, keymaps, themes, active clients and provider operations. Collect authorized reference inputs only. Track terms, user intent, expected result, errors and side effects. Redact the RUP fixture and store private artifacts outside Git.
- [ ] **0.11** RUP as the first acceptance case, with sanitized fixtures — `partial` · owner A · **Unassessed** · proof review at V01 · do: Prepare a redacted fixture description and expected source identifiers without adding user content to the repo.

### D03 · Deployable environments and controls

**P0 · lead A · 4 rows · 4 implemented · evidence at V04**

Outcome: An operator can isolate a shadow import, pause a worker class, disable deliveries and return to a compatible binary without deleting new columns or records.

Work: Separate dev, integration, staging and production secrets, storage, queues, OAuth callbacks and provider endpoints. Add per-workspace release flags and a switch to stop outbound effects. Record schema and configuration revisions. Implement the baseline counters now and collect measurements in V04.

- [x] **0.09** Separate development, integration-test and rehearsal environments — `open` · owner A · **Implemented** · artifact: lib/environment.ts names the four environments (VERK_ENV) and logs environment.not_isolated when an origin or database built for a laptop is served elsewhere; docs/environments.md records what separates secrets, database, object storage, queues, OAuth callbacks and provider endpoints
- [x] **0.10** Record schema, deployment configuration and performance baseline — `open` · owner A · **Implemented** · artifact: DeploymentRevision (prisma/migrations/20261220130000_workspace_controls, lib/services/deployment-revision.ts): each instance records environment, release, commit, newest migration and a digest of configured capabilities, with no secret value; lib/services/metrics.ts keeps baseline job, handler and dispatch counters per instance, served by the diagnostics route. Measurements against the Q budgets wait for V04
- [x] **R.01** Four environments: development, integration, staging, production — `partial` · owner A · **Implemented** · artifact: lib/environment.ts names the four environments (VERK_ENV) and logs environment.not_isolated when an origin or database built for a laptop is served elsewhere; docs/environments.md records what separates secrets, database, object storage, queues, OAuth callbacks and provider endpoints
- [x] **R.02** Reversible controls, additive changes, rollback to the previous release — `partial` · owner A · **Implemented** · artifact: WorkspaceControl (same migration, lib/services/workspace-controls.ts): per-workspace paused worker classes, an outbound-effects switch and per-workspace release flags; the event dispatcher and the job runner hold work by class and refund a held job's attempt; VERK_OUTBOUND_EFFECTS=0 stops every workspace; runWithoutEffects holds every effect for a replay. System health page shows and changes them; audit entry workspace.controls_changed

### D04 · Effective access and workspace identity

**P0 · lead A · 7 rows · 7 implemented · evidence at V04**

Outcome: One policy resolves the actor and readable resource set for every entry point. Membership removal invalidates credentials and cached grants. Neither a contributor nor a guest inherits the owner's broader scope.

Work: Centralize the intersection of workspace, team and private or nested team membership, guest projects, restricted readers, credential ceiling and service-account scopes. Reconcile owner and contributor access. Apply it to search, counts, files, exports, cached objects, notifications, subscriptions and background work. Model workspace and team label visibility.

- [x] **1.01** Workspace-wide identity and membership — `partial` · owner A · **Implemented** · artifact: lib/services/effective-access.ts is the one policy; guest-scope, workspace-access, labels, teams, workspaces, roadmap, portfolio, timeline, analytics, search and MCP delegate to it. Findings 1 to 10 of the D04 inventory closed: MCP resources and write tools scoped, issue writes take their actor, activity/subscription/presence/links check the reader, the request's credential caps every scope it resolves, a service account is its own principal while its creator is a member, a workspace guest's key is a guest key, nesting and private discovery are enforced, guest surfaces are scoped, cross-team counts use the caller's grant per team, an OAuth refresh ends with its membership. Unit tests for the policy are not written
- [x] **1.02** Public, private and nested teams — `open` · owner A · **Implemented** · do: Model parentage separately from visibility. Prevent cyclic nesting, private team discovery and inherited access beyond policy. · artifact: lib/services/effective-access.ts (discoverableTeamScope); lib/services/teams.ts assertNestable: a parent must be in the same workspace, is never the team or one of its descendants, and grants no access; visibleWorkspaceTeams and siblingTeams hide private teams from non-members and scrub a private parent
- [x] **1.04** Guest and project-specific permissions — `partial` · owner A · **Implemented** · artifact: lib/services/effective-access.ts is the one policy; guest-scope, workspace-access, labels, teams, workspaces, roadmap, portfolio, timeline, analytics, search and MCP delegate to it. Findings 1 to 10 of the D04 inventory closed: MCP resources and write tools scoped, issue writes take their actor, activity/subscription/presence/links check the reader, the request's credential caps every scope it resolves, a service account is its own principal while its creator is a member, a workspace guest's key is a guest key, nesting and private discovery are enforced, guest surfaces are scoped, cross-team counts use the caller's grant per team, an OAuth refresh ends with its membership. Unit tests for the policy are not written
- [x] **1.05** Workspace and team labels — `open` · owner A · **Implemented** · do: Persist workspace and team ownership for labels and groups. Resolve collisions, moves and shared label references consistently. · artifact: prisma/migrations/20261220110000_effective_access: Label.workspaceId, nullable teamId (null = workspace label); lib/services/labels.ts: create, rename, retire, delete and moveLabel across team and workspace scope, name collisions checked under a workspace lock, issue references kept by label id; settings/labels screen and label REST routes
- [x] **1.06** Cross-team projects — `partial` · owner A · **Implemented** · do: Consolidate contributor project visibility in project lists, issue pickers, recurring issues, search and workspace API reads. · artifact: lib/services/effective-access.ts is the one policy; guest-scope, workspace-access, labels, teams, workspaces, roadmap, portfolio, timeline, analytics, search and MCP delegate to it. Findings 1 to 10 of the D04 inventory closed: MCP resources and write tools scoped, issue writes take their actor, activity/subscription/presence/links check the reader, the request's credential caps every scope it resolves, a service account is its own principal while its creator is a member, a workspace guest's key is a guest key, nesting and private discovery are enforced, guest surfaces are scoped, cross-team counts use the caller's grant per team, an OAuth refresh ends with its membership. Unit tests for the policy are not written
- [x] **7.11** Private-team management — `open` · owner A · **Implemented** · do: Bind team visibility and enrollment to the D04 membership policy with admin-only management. · artifact: Team visibility changes stay ADMIN-only in updateTeam; enrollment only through an ADMIN-issued invite, which now also seats the user in the workspace; private teams are discoverable by members only (discoverableTeamScope)
- [x] **7.12** Guest permissions (AT-13) — `partial` · owner A · **Implemented** · artifact: lib/services/effective-access.ts is the one policy; guest-scope, workspace-access, labels, teams, workspaces, roadmap, portfolio, timeline, analytics, search and MCP delegate to it. Findings 1 to 10 of the D04 inventory closed: MCP resources and write tools scoped, issue writes take their actor, activity/subscription/presence/links check the reader, the request's credential caps every scope it resolves, a service account is its own principal while its creator is a member, a workspace guest's key is a guest key, nesting and private discovery are enforced, guest surfaces are scoped, cross-team counts use the caller's grant per team, an OAuth refresh ends with its membership. Unit tests for the policy are not written

### D05 · Workflow and recovery semantics

**P0 · lead A · 10 rows · 9 implemented · evidence at V02**

Outcome: A transition has one canonical state, history interval and revision. Restore preserves relationships still valid today, reports conflicts and never reinstates revoked sharing or resets newer edits.

Work: Keep workflow identity separate from coarse status. Carry the default state, Triage enablement, ordered custom columns, Duplicate target and completion/reopen history through edit, move, import and sync. Finish restore semantics for missing users, files, children, reminders, releases and detached customer requests.

- [ ] **1.08** Team-specific workflow and estimation settings — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Team-specific workflow states and estimation scales exist per team; what remains unverified is listed for V03
- [x] **1.10** Triage as an enabled, team-specific intake state — `partial` · owner A · **Implemented** · artifact: Triage is a state: reserved WorkflowStatus key triage, type triage (coarse backlog), kept in step with the triage queue by lib/services/issue-state.ts settleTriage on every issue write; syncTriageState creates it when Triage is turned on and moves its issues to the first backlog state when it is turned off; the board shows it first
- [x] **1.11** Backlog stays out of Triage when Triage is off — `partial` · owner A · **Implemented** · artifact: Triage is a state: reserved WorkflowStatus key triage, type triage (coarse backlog), kept in step with the triage queue by lib/services/issue-state.ts settleTriage on every issue write; syncTriageState creates it when Triage is turned on and moves its issues to the first backlog state when it is turned off; the board shows it first
- [x] **1.12** Todo: unstarted, with the team's default state read separately — `partial` · owner A · **Implemented** · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written
- [x] **1.13** In Progress: custom started columns keep order, color and start time — `partial` · owner A · **Implemented** · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written
- [x] **1.14** Done: completion history, reporting and reopen transitions — `partial` · owner A · **Implemented** · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written
- [x] **1.15** Canceled: UI spelling and the Linear type at the boundary (ADR 0018) — `partial` · owner A · **Implemented** · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written
- [x] **1.16** Duplicate: reserved system state linked to its canonical issue — `partial` · owner A · **Implemented** · do: Keep Duplicate identity and canonical target through moves, imports and repeated external writes. · artifact: Duplicate is a state type of its own (reserved key duplicate, coarse cancelled): prisma/migrations/20261220120000_workflow_state_types and 20261220120100_workflow_state_types_backfill, lib/workflow.ts, the Linear-shaped state filter, the importer and markIssueAsDuplicate
- [x] **1.17** The importer preserves state IDs, names, colors, order, defaults, transitions — `partial` · owner A · **Implemented** · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written
- [x] **1.21** Recently deleted: restore inside the recovery window (AT-05) — `partial` · owner A · **Implemented** · do: Extend restoration to retained customer history and revoked links. Preserve current permissions and reject incompatible children. · artifact: lib/services/issue-state.ts: every native transition now records a history interval (recordStateTransition) beside the imported ones; the importer maps Triage and Duplicate onto the reserved states and keeps the default state; restoreDeletedIssue reattaches only what still exists and is still permitted and reports what it left out. Unit tests for the new behaviour are not written

### D06 · Project statuses and interrupted schema work

**P0 · lead A+B · 1 row · 0 implemented · evidence at V03**

Outcome: Project create, edit, list, directory filter, roadmap, analytics, REST, GraphQL and MCP expose the same status. Older category-only clients cannot silently drop a custom state. Archive requires a replacement for active assignments.

Work: Start with ProjectState and Project.statusId already in Prisma. Implement mapping, lifecycle services, selection, administration, import and adapters.

- [ ] **5.31** Project lifecycle and custom statuses — `partial` · owner A · **Partially implemented** · proof unit at V03 · artifact: lib/project-states.ts, lib/services/project-states.ts (category map, transactional resolver, create/update/archive-with-replacement/restore/reorder), saveProject wired, list/get carry customStatus, REST project-states routes + OpenAPI, Linear import maps status ids durably, 41 unit tests. Remaining: directory filter, roadmap and analytics exposure, GraphQL Project.status, MCP, status picker and administration screen, workspace-level status collection import (D08)

## 02 · Migration, recovery and URLs

### D07 · Identity resolution and migration state

**P0 · lead A · 13 rows · 8 implemented · evidence at V02**

Outcome: An unresolved identity can remain attributed without an invitation, account or grant. Every import stage reports counts, cursor, exceptions, ownership and next operation. Approval cannot be inferred from job completion.

Work: Extend preflight to every collection, capability and permission. Produce one versioned manifest per source workspace, target, team and type. Finish the unmapped author UI and exception actions. Persist alias history, map by source system, workspace, type and immutable ID. Distinguish imported, reconciled and approved states.

- [x] **1.28** `ExternalIdentity` — `partial` · owner A · **Implemented** · do: Finish admin matching of unmapped authors and history. Identity attribution alone must never grant membership. · artifact: ExternalIdentity.userId, matchedAt, matchedById (prisma/migrations/20261220140000_import_identity_aliases): matchImportedAuthor links a person the import named to an account that already holds a workspace seat and never seats, invites or grants anything; listMatchableAccounts and the match control on the import page; audit entry import.author_matched
- [x] **1.29** `SourceMapping` — `partial` · owner A · **Implemented** · artifact: lib/import/crosswalk.ts: a crosswalk is keyed by source system, workspace, resource type and source id; when the former destination is gone the mapping is re-pointed and SourceMappingAlias keeps where it used to point (same migration), readable through crosswalkAliases
- [ ] **1.30** `ImportCheckpoint` — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: ImportCheckpoint, the users stage, the settings and states stages, preserved identifiers and source attribution exist and are unchanged by D07; their remaining gaps are checked in V02
- [x] **1.31** `ImportException` — `partial` · owner A · **Implemented** · do: Extend the existing review actions to produce durable resolution, reason, actor and replay eligibility for each exception. · artifact: listImportExceptions says for each exception whether it can be replayed; reviewImportException takes a replay request and stores it on the exception (replayRequestedAt) and in the review note; the import page offers the checkbox
- [x] **2.02** Discover the workspace and its capabilities — `partial` · owner A · **Implemented** · artifact: lib/services/import-preflight.ts: before any member or setting is brought over, one small read of each collection the import takes; a required collection the key cannot read stops the plan, an optional one is recorded as limited; the manifest carries capabilities per collection. The read-only canaries against the live source belong to V01
- [x] **2.03** Validate source queries and permissions; the plan fails on any miss — `partial` · owner A · **Implemented** · do: Implement capability and permission checks during preflight. Run external read-only canaries only in V01. · artifact: lib/services/import-preflight.ts: before any member or setting is brought over, one small read of each collection the import takes; a required collection the key cannot read stops the plan, an optional one is recorded as limited; the manifest carries capabilities per collection. The read-only canaries against the live source belong to V01
- [x] **2.04** Generate the migration manifest — `partial` · owner A · **Implemented** · artifact: The plan carries a versioned manifest of the source workspace and target team with capabilities per collection; when an import ends with a clean check, writeManifests writes an ImportManifest row for the import as a whole and one per kind of record, one version higher than the last for the same source workspace, target team and kind (prisma/migrations/20261220140000_import_identity_aliases), readable through listImportManifests
- [ ] **2.05** Map identities and access before any content — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: ImportCheckpoint, the users stage, the settings and states stages, preserved identifiers and source attribution exist and are unchanged by D07; their remaining gaps are checked in V02
- [ ] **2.06** Import teams, settings and workflow states — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: ImportCheckpoint, the users stage, the settings and states stages, preserved identifiers and source attribution exist and are unchanged by D07; their remaining gaps are checked in V02
- [ ] **2.16** Identifiers, source UUID mappings and timestamps preserved — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: ImportCheckpoint, the users stage, the settings and states stages, preserved identifiers and source attribution exist and are unchanged by D07; their remaining gaps are checked in V02
- [ ] **2.17** Source attribution kept; no invented author, invite or grant (G04) — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: ImportCheckpoint, the users stage, the settings and states stages, preserved identifiers and source attribution exist and are unchanged by D07; their remaining gaps are checked in V02
- [x] **2.30** Crosswalk key: source system, workspace, resource type, source ID — `partial` · owner A · **Implemented** · artifact: lib/import/crosswalk.ts: a crosswalk is keyed by source system, workspace, resource type and source id; when the former destination is gone the mapping is re-pointed and SourceMappingAlias keeps where it used to point (same migration), readable through crosswalkAliases
- [x] **2.31** Outcomes planned, running, paused, partial, failed, cancelled, imported, verified — `partial` · owner A · **Implemented** · artifact: importRunView reports a phase beyond the status: planned, running, paused, imported (completed before the source check), reconciled, verified (clean check) and approved (a decision on a checkpoint, never inferred from completion), each with the next operation, the requesting owner and the stage cursor

### D08 · Object graph, history and child recovery

**P0 · lead A · 14 rows · 5 implemented · evidence at V02**

Outcome: A committed child and its mapping advance together. Resume starts at the uncommitted child. Unsupported edges, authors and emoji remain individually recoverable. Replay suppresses notification, integration and automation effects.

Work: Import settings, cycles, states, initiatives, projects, views, templates and automations where available. Preserve archived records, threads, reactions, subscribers, state history and dependencies. Resolve edges after both endpoints exist. Extend independent child cursors, complexity budgets, scheduled retry and cancellation to all collections.

- [ ] **2.07** Import labels, cycles and planning objects — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [ ] **2.08** Import issues and their historical properties — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [ ] **2.09** Import comments, reactions and subscribers — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [x] **2.10** Resolve relationships and dependencies — `partial` · owner A · **Implemented** · do: Separate deferred cross-team edges from unsupported parent or duplicate relationships. Retain source and target IDs for remediation. · artifact: lib/services/import-run.ts linksStage: an edge whose other team is not imported yet is parked as a DeferredEdge (prisma/migrations/20261220160000_deferred_edges) and retried after every import of the workspace ends; a parent or duplicate across teams is reported as unsupported with both source ids. Every exception now carries a structured detail (ImportException.detail)
- [ ] **2.19** Archived work imported safely — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [ ] **2.20** Nested comments and reactions preserved — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [x] **2.21** Cross-team issue relationships preserved — `partial` · owner A · **Implemented** · artifact: lib/services/import-run.ts linksStage: an edge whose other team is not imported yet is parked as a DeferredEdge (prisma/migrations/20261220160000_deferred_edges) and retried after every import of the workspace ends; a parent or duplicate across teams is reported as unsupported with both source ids. Every exception now carries a structured detail (ImportException.detail)
- [ ] **2.22** Project documents, attachments and embedded assets imported — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [x] **2.23** Custom views, templates, settings and automations imported where exposed — `open` · owner A · **Implemented** · do: Version source adapters for settings, templates, saved filters and rules. Emit an exception per unmappable operation. · artifact: lib/services/import-adapters.ts: versioned adapters for settings, templates, views and rules; each operation no adapter carries is written on the run as an open exception, and a cutover cannot be approved over an open exception
- [ ] **2.24** Every collection paged independently, children included (G02) — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [x] **2.25** Rate and complexity limits: `Retry-After`, scheduled retries — `partial` · owner A · **Implemented** · do: Account for complexity per selection and schedule retries with provider delay and jitter. Preserve the current clean cursor. · artifact: Complexity and request counts are kept per step (counts.complexity, counts.sourceRequests), a wait Linear names is honored with a little jitter that never precedes it, other failures back off exponentially with jitter
- [ ] **2.26** Cancel, pause, retry and restart — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [ ] **2.27** Child imports resume without skipping partial records (AT-03) — `partial` · owner A · **Partially implemented** · proof unit at V02 · artifact: Labels, cycles, planning objects, issues with their history, threads, reactions, subscribers, archived work, project documents and assets, independent child cursors, and cancel, pause, retry and restart exist; what each still lacks is measured against the source in V02
- [x] **2.28** No notification, webhook or automation fires during replay — `partial` · owner A · **Implemented** · do: Make replay context mandatory across normal services and queued jobs. Persist suppressed effect counts by run. · artifact: Every import step runs inside runWithoutEffects: whatever it dispatches holds every handler and counts it; the count is kept on the run as counts.suppressedEffects. The database trigger flag verk.replaying_history stays as the second guard

### D09 · Files, rich content and links

**P0 · lead B · 8 rows · 8 implemented · evidence at V02**

Outcome: Each source occurrence maps to an authorized durable object or an explicit retryable exception. A host change never broadens access or silently discards content.

Work: Cover issue, comment, project and document attachments, inline assets and source-only links. Resolve URLs only through proven mappings. Bound downloads and retries, store type, bytes, digest, provenance and owning record. Keep HTML or Markdown fragments and third-party links intact.

- [x] **2.11** Transfer attachments and embedded media — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run
- [x] **2.12** Rewrite verified internal references — `partial` · owner A · **Implemented** · artifact: lib/import/rewrite.ts rewriteSourceLinks: a Linear record link in imported text is rewritten only when the crosswalk proves the record is here (issue by UUID through its identifier, project, document, cycle or view by the id at the end of its slug); everything else is left as it was
- [x] **2.32** Inline media processed apart from attachment rows (AT-01) — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run
- [x] **2.33** Authorized assets downloaded through `lib/object-storage` — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run
- [x] **2.34** Size, MIME type and content digest recorded — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run
- [x] **2.35** Embedded references rewritten to authorized Verk routes — `partial` · owner A · **Implemented** · artifact: lib/import/rewrite.ts rewriteSourceLinks: a Linear record link in imported text is rewritten only when the crosswalk proves the record is here (issue by UUID through its identifier, project, document, cycle or view by the id at the end of its slug); everything else is left as it was
- [x] **2.36** External links to third parties retained — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run
- [x] **2.37** Inaccessible, missing and oversized files reported one by one — `partial` · owner A · **Implemented** · artifact: lib/import/linear-files.ts and importFile: only files Linear stores are downloaded, over HTTPS with size limit and per-file errors, stored through lib/object-storage with size, MIME type and digest, an orphaned object removed on failure, and (new) provenance: Attachment.sourceId and sourceUrl (prisma/migrations/20261220161000_attachment_provenance). Third-party links are kept as links. Established by reading the code, not by a run

### D10 · Incremental migration and reconciliation

**P0 · lead A · 3 rows · 2 implemented · evidence at V02**

Outcome: Checkpoints advance only after durable child work. Each changed item has a disposition. A blind spot, missing page or unresolved critical mismatch blocks approval. Reconciliation is production functionality, its execution belongs to V02.

Work: Replace whole-team delta scans where supported with overlapping per-stream watermarks, stable tie-breakers, duplicate suppression and tombstone or inventory reconciliation. Compare every object, edge, permission and blob with the manifest. Distinguish deletion, loss of visibility, move, archive and conflict. Provide admin decisions for divergent local edits.

- [x] **2.13** Reconcile all records and permissions — `partial` · owner A · **Implemented** · artifact: judgeDivergences in lib/services/import-run.ts: missing, changed, conflict (changed upstream and edited here), moved, deleted or gone, each as a ReconciliationItem (prisma/migrations/20261220170000_reconciliation_items); decideReconciliationItem lets an admin take the source's version (the local row is snapshotted, the next import overwrites it once) or keep the local one (the next check counts it acknowledged); the import page lists the decisions
- [x] **2.14** Apply the final delta — `partial` · owner A · **Implemented** · do: Introduce overlapping watermarks by resource kind, bounded pagination and an independent reconciliation pass with delete visibility. · artifact: A delta starts a little before the issue stream's own watermark kept on the checkpoint (ImportCheckpoint.streams), read with the source's updatedAt filter, stable paging cursors and the crosswalk's duplicate suppression; the check records each divergence as a ReconciliationItem and tells moved (looked up by id) from deleted
- [ ] **2.29** Changed, moved and deleted source records reconciled before cutover — `partial` · owner A · **Partially implemented** · proof unit at V02 · do: Extend issue reconciliation to members, grants, project links, cycles, assets and deletion or movement signals. · artifact: Issue reconciliation is extended as above and the inventory check still compares the team's records by kind; members, grants, project links and assets have no disposition of their own yet

### D11 · Export, backup and restore tooling

**P0 · lead A · 9 rows · 5 implemented · evidence at V02**

Outcome: Operators can request, cancel, resume, download and expire an export and restore a consistent point in time to an isolated target. Retention respects recovery holds and active references.

Work: Finish existing export jobs with bounded parts, resume, project and document assets, manifest checksums, expiry and private delivery. Keep interoperable CSV and Markdown separate from complete database, blob, mappings, configuration and secret-reference backups. Build ordered restore and integrity reporting.

- [ ] **2.38** Interoperable export: Linear-shaped CSV, Markdown, attachments, manifest — `partial` · owner A · **Partially implemented** · proof unit at V02 · do: Finish project and document asset inclusion and map exported identifiers back to the crosswalk. · artifact: Export runs already write bounded parts with checksums and document and project ids, and cancel, resume, download and cleanup exist. Exported identifiers mapped back to the crosswalk, and partial-job recovery and access, were not re-read in D11; they are checked in V02
- [x] **2.39** Complete Verk backup: database, object storage, configuration, mappings — `open` · owner A · **Implemented** · do: Capture point-in-time database and object references, mappings, configuration versions and protected secret references in one restore manifest. · artifact: scripts/backup-database.mts writes a version 2 manifest beside the dump: digest and size, newest migration, rows by table, every storage key the database pointed at, the release and configuration digest that served, and secret references by name only; lib/services/backup-integrity.ts holds the same facts and records each backup (BackupRecord, prisma/migrations/20261220180000_backup_records)
- [ ] **2.40** Large exports run as jobs, with manifests and integrity checks — `partial` · owner A · **Partially implemented** · proof unit at V02 · do: Use existing export part, cancellation, download and cleanup services. Close partial-job recovery, access and manifest gaps. · artifact: Export runs already write bounded parts with checksums and document and project ids, and cancel, resume, download and cleanup exist. Exported identifiers mapped back to the crosswalk, and partial-job recovery and access, were not re-read in D11; they are checked in V02
- [x] **7.20** Data retention — `open` · owner A · **Implemented** · artifact: lib/services/retention.ts: a daily sweep keeps finished import runs nothing refers to for 180 days (a run with a checkpoint, manifest, parked edge or reconciliation item is kept whatever its age), deployment revisions for 180 days keeping the newest twenty, and backup records for 730 days; a workspace sets its own days or a recovery hold through its controls (WorkspaceControl.retention, recoveryHoldUntil) and the system health page
- [x] **7.21** Backup and restore — `partial` · owner A · **Implemented** · artifact: POST /api/workspaces/{id}/backups/verify reads a restored target back against the manifest before anything writes to it: counts by table, a schema older than the backup's, stored objects that are gone, secrets not given. docs/runbooks/backup-restore.md carries the steps. The rehearsal itself (AT-19) belongs to V02
- [x] **7.22** Migration history — `partial` · owner B · **Implemented** · artifact: The import page has a migration history: checkpoints with their decisions, import manifests by kind and version, relationships parked until another team is imported (listParkedEdges), and earlier runs
- [ ] **11.06** Storage lifecycle management — `open` · owner A · **Partially implemented** · proof review at V02 · artifact: GET /api/workspaces/{id}/storage?storage=1 and the system health page compare object storage with the keys the database points at and list unreferenced and missing objects (lib/services/storage-lifecycle.ts). Nothing is moved or deleted by lifecycle rule yet
- [ ] **11.07** Backup automation — `partial` · owner A · **Partially implemented** · proof rehearsal at V02 · artifact: backup-database.mts --scheduled records a backup as scheduled, every backup leaves a BackupRecord, the daily maintenance warns backup.stale when none is recent, and --prune --keep-days removes old files. The schedule itself is the host's scheduler; the container stack has no backup service yet
- [x] **11.08** Disaster recovery — `open` · owner A · **Implemented** · artifact: POST /api/workspaces/{id}/backups/verify reads a restored target back against the manifest before anything writes to it: counts by table, a schema older than the backup's, stored objects that are gone, secrets not given. docs/runbooks/backup-restore.md carries the steps. The rehearsal itself (AT-19) belongs to V02

### D12 · Canonical navigation and workspace preferences

**P0 · lead B · 10 rows · 7 implemented · evidence at V03**

Outcome: A permitted user reaches the same resource from search, notification, deep link or old alias. Unauthorized and missing destinations do not reveal titles. Uncontrolled external URLs have an explicit owner and transition path.

Work: Use shared builders and resolvers for issue, team queue, inbox, personal tabs, project, cycle, view, document and settings URLs. Resolve old keys, source UUIDs and slug IDs. Preserve fragments, query, navigation state and legacy Verk links. Rewrite controlled references to Linear-owned domains. Inventory external links that cannot redirect.

- [x] **1.09** Workspace-level views and preferences — `open` · owner A · **Implemented** · do: Persist workspace defaults and individual overrides, including migration from browser preferences. · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.01** `/{workspace}/issue/{identifier}/{slug}` — `partial` · owner B · **Implemented** · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.02** `/{workspace}/team/{key}/all`, `/active`, `/backlog`, `/triage` — `partial` · owner B · **Implemented** · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.03** `/{workspace}/inbox`, `/{workspace}/my-issues/{tab}` — `partial` · owner B · **Implemented** · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.04** `/{workspace}/project/{slug-id}`, `/cycle/{id}`, `/view/{slug-id}`, `/document/{slug-id}` — `partial` · owner B · **Implemented** · do: Resolve source slugs, IDs and aliases through the workspace crosswalk. Retain fragments and query parameters on redirects. · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.05** `/{workspace}/settings` — `partial` · owner B · **Implemented** · do: Send settings links to workspace or team settings with a reachable return path and current role checks. · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [x] **7.06** Identifiers, aliases, fragments and query parameters preserved (AT-06) — `partial` · owner B · **Implemented** · artifact: D12 2026-12-20: shared builders/resolvers lib/canonical-urls.ts + lib/services/canonical-urls.ts (access via effective-access, crosswalkTarget for source ids, no titles); all app/[workspaceSlug] pages answer via lib/linear-url-pages.ts with query carried and fragment kept by the browser; settings go to account/team/workspace pages with role checks and a ?team= return path; workspace preferences: WorkspacePreference + WorkspaceMemberPreference (20261220150000), lib/preferences.ts, lib/services/preferences.ts, lib/actions/preferences.ts, appearance page + WorkspaceDefaultsForm + AppearanceSync, default layout/group/sort applied in the issues page, browser appearance adopted once (cookie verk-appearance read first by the pre-paint script). Unverified: gates deferred to the final phase
- [ ] **7.07** Verk routes keep working through the transition, then redirect — `open` · owner B · **In progress** · proof journey at V03 · do: Keep legacy Verk routes resolvable during transition and enable canonical redirects only after old link handling is available. · artifact: claimed 2026-12-20 by the D12 agent; in progress
- [ ] **7.08** Links on Linear's own domain: rewriting, managed handling or temporary access — `open` · owner A+B · **In progress** · proof review at V03 · do: Classify URLs controlled by Verk, editable external links and untouched Linear-domain links. Assign a mitigation for each class. · artifact: claimed 2026-12-20 by the D12 agent; in progress
- [ ] **7.25** Navigation and sidebar behavior — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D12 agent; in progress

## 03 · API foundation and daily work

### D13 · Credentials and API foundations

**P0 · lead A · 7 rows · 0 implemented · evidence at V01**

Outcome: A supported consumer can target the interface with an endpoint and credential change. An unsupported operation is distinguishable from an empty result. Authorization is recomputed on every request.

Work: Preserve native Verk APIs alongside the compatibility endpoint. Finish workspace OAuth grants, rotation, revocation, actor attribution, user and organization discovery. Standardize pagination, nulls, dates, filters, ordering, rate limits and typed errors. Reject unsupported operations explicitly.

- [ ] **3.01** `/api/graphql`: the Linear-compatible schema (ADR 0020) — `partial` · owner A · **Partially implemented** · proof contract at V01 · artifact: D13 2026-12-20: POST /api/graphql serves the Linear-shaped subset with typed errors (lib/graphql/linear/errors.ts, support.ts), per-credential and per-address budgets (lib/rate-limit.ts linearLimits), vksa_ service-account bearers and scoped vwk_ keys (app/api/graphql/route.ts, lib/services/workspace-access.ts WorkspacePrincipal.teamIds/serviceAccountId); native schema and x-verk-schema untouched. Remains: Linear operations outside the subset answer UNSUPPORTED_OPERATION (manifest lib/graphql/linear/unsupported.ts, regenerate with bun scripts/linear-unsupported.mts --check); full field coverage is D21/D24/D25/D28
- [ ] **3.04** Workspace credentials, raw keys, OAuth bearers, revocation, rotation, team scope — `partial` · owner A · **Partially implemented** · proof unit at V01 · artifact: D13 2026-12-20: workspace keys gain a team scope (WorkspaceApiKey.allowedTeamIds, migration 20261220151000_workspace_key_scope; lib/services/workspace-api-keys.ts create/rotate/revoke with audit, authenticate passes teamIds to the access policy); admins list and revoke every workspace key and OAuth grant (listWorkspaceKeys, listWorkspaceOAuthGrants) on /w/{slug}; OAuth rotation and every revocation are attributed (lib/services/oauth.ts oauth_token.rotated, revokedBy metadata). Remains: an OAuth grant is still per team (ADR 0019); a workspace-wide grant is not built
- [ ] **3.05** `viewer`, `organization`, `teams`, `users` — `partial` · owner A · **Partially implemented** · proof contract at V01 · artifact: D13 2026-12-20: viewer/user gain admin, owner, guest, organization, initials, isAssignable, isMentionable, createdIssueCount, assignedIssues, createdIssues, teams(filter, orderBy); organization gains users(includeDisabled, orderBy), gitBranchFormat, logoUrl and teams(filter, orderBy); team gains displayName, description, private, timezone, organization, parent, issueCount, includeSubTeams on issues (lib/graphql/linear/schema.ts, lib/services/linear-api.ts). Remains: Linear's profile fields (timezone, title, status, url, teamMemberships) answer UNSUPPORTED_OPERATION
- [ ] **3.13** Connections, filters, ordering, nullability, dates, scalars, errors all match — `partial` · owner A · **In progress** · proof contract at V01 · artifact: claimed 2026-12-20 by the D13 agent; in progress
- [ ] **3.14** Unsupported operations identifiable; empty means genuinely empty — `partial` · owner A · **In progress** · proof contract at V01 · artifact: claimed 2026-12-20 by the D13 agent; in progress
- [ ] **7.15** OAuth applications — `partial` · owner A · **In progress** · proof unit at V01 · artifact: claimed 2026-12-20 by the D13 agent; in progress
- [ ] **7.16** Personal, workspace and service-account credentials — `partial` · owner A · **In progress** · proof unit at V01 · artifact: claimed 2026-12-20 by the D13 agent; in progress

### D14 · Issue composer and offline writes

**P0 · lead B · 12 rows · 0 implemented · evidence at V03**

Outcome: Create, close, resume, submit and create-more preserve the intended fields. Reconnect resolves temporary IDs once. Tracked writes retain baseRevision, additive actions and queued retry behavior.

Work: Use one composer for team and template selection, inherited fields, label groups, parent, project, cycle, milestone, rich description, paste, attachments and create-more. Persist per-context drafts. Queue dependent parent, attachment and schedule operations with local-ID resolution, resumable upload and visible failures.

- [ ] **4.01** Team and template selection — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.02** Rich descriptions — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.03** Property popovers — `open` · owner B · **In progress** · proof capture at V03 · do: Share one searchable property selector with keyboard acceptance, Escape, focus return, multi-select and permission-aware options. · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.04** Labels and label groups — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.05** Parent issues and sub-issues — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.06** Cycles, projects and milestones — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.07** Attachments and image paste — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.08** Automatic drafts — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.09** Create more — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.10** Keyboard submission — `partial` · owner B · **In progress** · proof journey at V03 · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.12** Offline creation and recovery — `partial` · owner B · **In progress** · proof journey at V03 · do: Extend the existing outbox to dependency-ordered uploads, parent links, local IDs and deferred schedules. · artifact: claimed 2026-12-20 by the D14 agent; in progress
- [ ] **4.27** TipTap capabilities extracted from the knowledge editor; Markdown and offline kept — `open` · owner B · **In progress** · proof unit at V03 · do: Extract reusable rich editing, Markdown conversion and attachment handling from the existing editor. Retain draft recovery. · artifact: claimed 2026-12-20 by the D14 agent; in progress

### D15 · Issue detail and lifecycle actions

**P0 · lead B · 14 rows · 0 implemented · evidence at V03**

Outcome: A move remaps team-specific fields or asks for a resolution, preserves source aliases and invalidates old access. Back, forward, selection and focus return to the originating list.

Work: Unify discussion and activity in ordered pages with threads, reactions, mentions, subscribers, revisions and safe previews. Keep previous and next aligned with the originating view. Complete cross-team moves, conversion, duplicate and restore actions, parentage, dependencies, Git links and copy formats.

- [ ] **4.13** Breadcrumb navigation — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.14** Previous and next issue — `partial` · owner B · **Unassessed** · proof capture at V03 · do: Pass the source view cursor, sort and authorized scope through detail navigation. Preserve focus when returning.
- [ ] **4.15** Editable issue properties — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.16** Rich description editing — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.17** One activity and discussion feed — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.18** Threaded comments and reactions — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.19** File previews — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.20** Subscriber management — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.21** Related and blocking issues — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.22** Parent and sub-issue hierarchy — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.23** Linked pull requests and commits — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.24** Move between teams — `open` · owner A+B · **Unassessed** · proof unit at V03 · do: Preview unmapped fields and target access before an atomic move, then update references and retain historical aliases.
- [ ] **4.25** Duplicate, convert, archive, delete, restore — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **4.26** Copy identifier, URL, branch, Markdown reference — `partial` · owner B · **Unassessed** · proof capture at V03

### D16 · Filters, saved views and search

**P0 · lead A+B · 12 rows · 0 implemented · evidence at V03**

Outcome: Shared links, imported filters, API queries, tables, timelines and boards act on the same authorized set. Personal overrides do not mutate team defaults. Updating a view preserves unrelated preferences.

Work: Version the filter tree and display settings. Use one evaluator for nested conditions, operators, dates, customer impact, grouping, subgroups, swimlanes, completed windows, hidden properties, empty groups and defaults. Persist per-tab personal choices and team or shared views. Make source view conversion report every unsupported predicate.

- [ ] **1.36** `SavedView` extensions — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.31** Nested filter groups — `partial` · owner B · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.32** Several filter values and operators — `partial` · owner B · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.33** Saved filters and shared views (AT-15) — `partial` · owner B · **In progress** · proof journey at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.34** Grouping and subgrouping — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.35** Board swimlanes — `open` · owner B · **In progress** · proof capture at V03 · do: Derive lanes from the same grouping rules as list views. Map drop coordinates to authorized status and property changes. · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.36** Column and property visibility — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.37** Completed-issue windows — `open` · owner B · **In progress** · proof capture at V03 · do: Store a relative completion window and apply it to current completion intervals across client and server. · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.38** Empty-group preferences — `open` · owner B · **In progress** · proof capture at V03 · do: Persist empty-group visibility independently from missing data, filtering and access restrictions. · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.39** Personal and team defaults — `open` · owner B · **In progress** · proof capture at V03 · do: Resolve priorities among saved-view defaults, team settings and personal overrides. Add reset controls. · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **4.40** Table and timeline layouts — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress
- [ ] **5.12** Each tab keeps its own filters, layout and display settings — `partial` · owner B · **In progress** · proof journey at V03 · artifact: claimed 2026-12-20 by the D16 agent; in progress

### D17 · Large collections, keyboard and accessibility

**P0 · lead B · 17 rows · 0 implemented · evidence at V03**

Outcome: Commands work from one registry with context and editable-field guards. Keep Classic M, Escape, bounded drops, no-op self-drop, workflow-keyed columns, columnKey outside the reorder payload and focus after virtualization.

Work: Finish virtualized ranges, stable selection, bulk action outcomes, contextual menus, keyboard pickup and movement. Reconcile Classic and Linear maps, chords, shortcut help and focus traps. Apply compact density, accessible popovers, themes, mobile layouts and loading, permission, offline and error states across every new screen.

- [ ] **4.28** Virtualized rendering (ADR 0025) — `open` · owner B · **Unassessed** · proof journey at V03 · do: Keep the virtualized row implementation. Carry selection, focus, scroll anchors, measured row sizes and keyboard actions across range boundaries.
- [ ] **4.29** Multi-selection and range selection — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **4.30** Bulk actions and contextual menus — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **4.41** Keyboard navigation and movement (AT-16) — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **4.42** Board cancellation, off-board drops, conflict recovery, queued updates kept — `partial` · owner B · **Unassessed** · proof unit at V03 · do: Preserve the existing move payload and rebase behavior. Implement only missing conflict or cancellation paths.
- [ ] **4.43** One shortcut registry, two keymaps (ADR 0023) — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **4.44** `Ctrl/Cmd+K`, `C`, `F`, `J`/`K`, `X`, `Space`, `S`/`P`/`A` — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **4.45** `G I`, `G M`, `G B`, `G R` (Reviews), `G X` (Archives) — `partial` · owner B · **Unassessed** · proof journey at V03 · do: Resolve Reviews and Archives destinations against the selected keymap and focus context.
- [ ] **4.46** `Shift+S`, `Alt+C`, `Alt+V` — `open` · owner B · **Unassessed** · proof journey at V03 · do: Resolve each chord from the captured keymap, handle platform modifiers, menu scope and editable controls.
- [ ] **4.47** Classic `M` board pickup kept; an accessible equivalent in the Linear map — `open` · owner B · **Unassessed** · proof journey at V03 · do: Map keyboard pickup and drop in both keymaps. Preserve cancellation, focus and live announcements.
- [ ] **7.26** Compact issue rows — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **7.27** Predictable popovers — `open` · owner B · **Unassessed** · proof capture at V03
- [ ] **7.28** Consistent typography — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **7.29** Accessible focus indicators — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **7.30** Responsive properties and dialogs — `open` · owner B · **Unassessed** · proof journey at V03
- [ ] **7.31** Light and dark themes — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **7.32** Loading, empty, offline, permission and error states — `partial` · owner B · **Unassessed** · proof capture at V03

### D18 · Personal work, inbox and delivery

**P0 · lead B · 9 rows · 0 implemented · evidence at V03**

Outcome: Unread totals, groups, tabs, keyboard actions and destinations agree across surfaces. Delayed work rechecks recipient permissions, mute state and deduplication before delivery.

Work: Finish priority criteria, grouping across page boundaries, snooze wake jobs, read and archive state, mentions, assignment and subscriptions. Extend contextual issue edits through the outbox. Respect per-user email, browser and device preferences and access changes.

- [ ] **5.01** Priority and standard inbox — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.02** Read and unread management — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.03** Snooze and automatic resurfacing — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.05** Notification grouping — `partial` · owner B · **In progress** · proof capture at V03 · do: Page notification groups by stable group key and timestamp, instead of grouping after page slicing. · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.06** Assignment and subscription triggers — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.07** Mention notifications — `partial` · owner A+B · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.08** Inbox keyboard actions — `partial` · owner B · **In progress** · proof journey at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.09** Contextual issue editing from the inbox — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress
- [ ] **5.10** Email, browser and device preferences — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D18 agent; in progress

### D19 · Triage and service levels

**P0 · lead A+B · 7 rows · 0 implemented · evidence at V03**

Outcome: A request enters exactly one permitted queue. Turning Triage off leaves Backlog intact. Wake and escalation are idempotent, auditable and independent of the optional AI adapter.

Work: Implement ownership rotation and overrides, rule order, routing, accept, decline, duplicate, snooze, required fields, activity-based reactivation and SLA escalation. Specify clock, timezone, pauses, cancellation and reopening. Feed all intake channels through the same transition service.

- [ ] **5.13** Team-level enablement — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.14** Triage ownership and responsibility schedules — `open` · owner A · **In progress** · proof unit at V03 · do: Add time-zone-aware triage rotation, overrides, fallback owners and audit records for manual handoffs. · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.15** Assignment and routing rules — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.16** Accept, decline, duplicate, snooze — `partial` · owner B · **In progress** · proof capture at V03 · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.17** Wake-up after relevant new activity — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.18** Required-property rules — `open` · owner A · **In progress** · proof unit at V03 · do: Validate required fields on transition through one service and return actionable per-field errors in every client. · artifact: claimed 2026-12-20 by the D19 agent; in progress
- [ ] **5.19** SLA-based prioritization — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D19 agent; in progress

### D20 · Cycle planning and history

**P0 · lead A · 9 rows · 0 implemented · evidence at V03**

Outcome: A retried or delayed advance carries each eligible issue at most once. Burndown and workload reconcile to the historical scope, even after later issue edits.

Work: Complete timezone and weekday scheduling, upcoming cycles, cooldown, pauses, exceptional dates, capacity and automatic assignment. Preserve historical scope additions, removals, estimates and completion intervals. Record rollover decisions at the source cycle boundary.

- [ ] **5.21** Configurable schedules: start weekday, timezone — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.22** Upcoming cycle generation — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.23** Cooldown periods — `open` · owner A · **In progress** · proof unit at V03 · do: Separate cooldown from active scheduling and carryover. Retain timezone and exceptional date overrides. · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.24** Automatic assignment rules — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.25** Carryover and rollover (AT-14) — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.26** Capacity planning — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.27** Historical scope changes — `open` · owner A · **In progress** · proof unit at V03 · do: Record scope entry, exit, estimate and state changes at event time for reproducible historical charts. · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.28** Burndown and completion analysis — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the D20 agent; in progress
- [ ] **5.29** Paused cycles and exceptional dates — `open` · owner A · **In progress** · proof unit at V03 · do: Support pausing, resuming and special cycle dates without duplicate cycle creation or missed carryover. · artifact: claimed 2026-12-20 by the D20 agent; in progress

## 04 · Planning and business features

### D21 · Portfolio and progress

**P0 · lead A+B · 10 rows · 0 implemented · evidence at V03**

Outcome: One project contributes once per rollup, including shared descendants. Primary and secondary links survive old clients. Archiving an update restores the preceding health without exposing a hidden project or snapshot.

Work: Finish the multi-initiative picker and directory across all links. Reconcile legacy primary links, team unlink rules and private projects. Complete milestone editing, dependency cycles, timeline moves, nested rollups and snapshot diffs. Define issue-count versus estimate progress, exclusions, empty denominators and health precedence.

- [ ] **1.07** `ProjectInitiative`: several initiatives per project — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Use the existing multi-select and link table. Finish secondary initiative filtering, legacy primary reconciliation and unlink semantics.
- [ ] **5.30** Multi-team projects under several initiatives — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Build on the new team and initiative links. Close contributor permission and directory aggregation differences.
- [ ] **5.32** Milestones and target dates — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **5.33** Project dependencies — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **5.34** Project health — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **5.35** Progress calculations — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **5.36** Project and initiative updates — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Extend current snapshots and history. Restrict diff entries by fresh read scope and handle archive and baseline restoration.
- [ ] **5.37** Nested initiatives — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Keep cycle-safe parent moves. Add subtree navigation, inherited rollups, delete semantics and workspace boundaries.
- [ ] **5.38** Portfolio views — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **5.39** Roadmap and timeline editing — `partial` · owner B · **Unassessed** · proof capture at V03

### D22 · Update reminders and Pulse

**P0 · lead B · 2 rows · 0 implemented · evidence at V03**

Outcome: Unsubscribe and role changes take effect on delayed work. A missed maintenance interval cannot cause a burst. Feed and recap delivery use one event identity per recipient.

Work: Complete the existing PlanningSubscription, reminder worker and preferences with timezone handling, deduplication and alert destinations.

- [ ] **5.40** Update reminders — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **5.41** Subscription and Pulse distribution — `partial` · owner A+B · **Unassessed** · proof unit at V03 · do: Extend in-app following to a permission-filtered Pulse feed and configurable digest.

### D23 · Documents and collaborative knowledge

**P0 · lead B · 10 rows · 0 implemented · evidence at V03**

Outcome: Rich text round-trips through the supported formats. Moving or restoring a page re-evaluates access. Revocation closes active sessions and file access. The standard editor remains usable without advanced knowledge features.

Work: Unify the standard document path with personal, team, workspace, project and initiative ownership. Add hierarchy moves, inherited grants, comments and anchors, collaborative reconnect, version restoration, templates, embeds, cross-references, export and print. Keep advanced governance behind controls.

- [ ] **5.42** Personal, team, workspace, project and initiative documents — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.43** Nested pages — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.44** Collaborative editing — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.45** Comments and inline discussions — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.46** Revisions and restoration — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.47** Sharing and access control — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.48** Document templates — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.49** Embeds, attachments and cross-references — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **5.50** Export and printing — `partial` · owner B · **Unassessed** · proof journey at V03
- [ ] **5.51** Verk-specific knowledge complexity kept out of standard documents — `open` · owner B · **Unassessed** · proof capture at V03 · do: Route simple documents directly to the shared editor. Gate governance, review and knowledge controls separately.

### D24 · Customer accounts, demand and communication

**P1 · lead A+B · 7 rows · 0 implemented · evidence at V03**

Outcome: A member sees only authorized demand. One account contributes revenue once per group. Existing links cannot reveal internal messages, unpublished changes or files. Deletion or archive revokes sharing and restoration needs explicit resharing.

Work: Complete multi-domain identity, contacts, external references, ownership, status and tier mapping across clients and intake. Reconcile request priority, history, issue and project links, grouped demand and ARR deduplication. Add explicit publish, correction, removal, expiry, rotation and audit controls. Keep private notes off public routes.

- [ ] **6.01** Customer organizations and contacts — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Extend customer account and contact services with source mappings and controlled merge or duplicate resolution.
- [ ] **6.02** Tier and revenue attributes — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.03** Customer links to issues and projects — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.04** Request history and priority — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Carry priority and actor identity through all intake channels. Make changes visible in the revisioned history.
- [ ] **6.05** Demand aggregation — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Use existing grouped issue and project demand. Add explicit attribution and distinct-customer rules for merged requests and shared projects.
- [ ] **6.06** Customer-impact filtering — `partial` · owner A+B · **Unassessed** · proof unit at V03 · do: Propagate account, tier, priority, status, ARR and demand filters into saved views and reports.
- [ ] **6.07** Customer-facing progress updates — `open` · owner A · **Unassessed** · proof unit at V03 · do: Build on the published-only portal. Add explicit unpublish, expiry, correction history and a durable admin audit trail.

### D25 · Release lifecycle and deployment events

**P1 · lead A+B · 8 rows · 0 implemented · evidence at V03**

Outcome: A provider delivery changes the intended environment only. Retries cannot multiply releases, issue links or notes. Completion never publishes restricted titles. A deployment event records an external result and cannot initiate a deployment.

Work: Complete typed stage configuration, owner defaults, dates, revisions and pipeline-specific release identity. Cover late, repeated and out-of-order deployments, commit association and attribution. Finish scheduled creation, continuous ranges, precise note edits, completion, reversal, history and rollover with no next release.

- [ ] **6.08** Continuous and scheduled pipelines — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Finish configuration and validation of schedule changes, timezone boundaries and missed runs across current pipelines.
- [ ] **6.09** Pipeline stages — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.10** Release ownership — `open` · owner A · **Unassessed** · proof unit at V03 · do: Carry owner and defaults through team membership changes, import, export, detail and integrations.
- [ ] **6.11** Commit and issue attribution — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.12** Issue-based release tracking — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.13** Release notes — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Complete note ranges, archive, revision protection and exact patch behavior on current UI and API paths.
- [ ] **6.14** Release history — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.15** Deployment integration — `open` · owner A · **Unassessed** · proof unit at V03 · do: Extend existing deployment handlers for provider provenance, environment matching, duplicate messages and late events.

### D26 · Metric definitions and dashboards

**P1 · lead A+B · 13 rows · 0 implemented · evidence at V03**

Outcome: Each number has a definition and a scoped underlying set. Historical snapshots remain reproducible. Recompute sharing permissions at delivery and expose stale or partial data.

Work: Create a versioned metric registry for lead and cycle time, throughput, workload, estimates, SLA, progress and demand. Define timezone, start and stop events, reopened intervals, exclusions and distinct keys. Support interactive drill-down, custom metrics, saved reports, sharing, snapshots and scheduled delivery.

- [ ] **6.16** Interactive charts — `partial` · owner B · **Unassessed** · proof capture at V03
- [ ] **6.17** Custom metrics — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.18** Saved reports — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.19** Shared dashboards — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.20** Historical snapshots — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.21** Cycle time and lead time — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.22** Throughput — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.23** Workload and estimate distribution — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.24** SLA compliance — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.25** Project and initiative progress — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.26** Customer demand — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **6.27** Scheduled report delivery — `open` · owner A · **Unassessed** · proof unit at V03 · do: Schedule report snapshots with recipient checks, timezone rules, dispatch deduplication and failure history.
- [ ] **6.28** Every metric defined by time boundaries, exclusions, transitions and aggregation, and verified independently — `open` · owner A · **Unassessed** · proof unit at V03 · do: Record units, lifecycle boundaries, timezone, exclusions, distinct counts and drill-down queries for every metric.

### D27 · Automation execution

**P1 · lead A · 10 rows · 0 implemented · evidence at V03**

Outcome: Synchronous issue automations still run last and callers receive their final row. Duplicate delivery cannot repeat a business action. Failed external actions retry independently with redacted diagnostics.

Work: Unify manual, scheduled and event triggers, nested predicates, priorities, transition actions, notification actions, integration actions and execution history. Store rule versions, causal IDs, dedupe keys and retry state. Provide a side-effect-free dry-run mode and loop bounds.

- [ ] **6.29** Trigger, condition and action configuration — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.30** Nested conditions — `open` · owner A · **In progress** · proof unit at V03 · do: Use a versioned predicate tree with nested all, any and exclusion groups and a bounded evaluation depth. · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.31** Scheduled execution — `open` · owner A · **In progress** · proof unit at V03 · do: Schedule rule executions by timezone and logical time slot. Use durable deduplication on retries. · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.32** Issue, project and cycle transitions — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.33** Notification and integration actions — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.34** Rule priorities — `open` · owner A · **In progress** · proof unit at V03 · do: Resolve competing rules using explicit priority and a stable tie-breaker. Record skipped and superseded actions. · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.35** Execution history — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.36** Dry runs — `open` · owner A · **In progress** · proof unit at V03 · do: Run the same condition and action planner against a read-only snapshot and return a proposed change set without side effects. · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.37** Loop prevention — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress
- [ ] **6.38** Idempotency and failure recovery — `partial` · owner A · **In progress** · proof unit at V03 · artifact: claimed 2026-12-20 by the second writer (the session that wrote lib/services/effective-access.ts); in progress

## 05 · Consumers and integrations

### D28 · GraphQL and client operation coverage

**P0 · lead A · 7 rows · 0 implemented · evidence at V01**

Outcome: Each supported document has its selections, input mapping, service operation, authorization and payload implemented. Each unsupported field or behavior is explicitly tracked and blocks any consumer that needs it.

Work: Finish the operation inventory by consumer, including joins, filters, archived state, batch writes, mutation results, subscriptions and sync identifiers. Complete document, issue, notification, project, customer, release and view operations. Use actual durable IDs and client-visible errors. Keep schemas separate when a field name has different query and mutation meanings.

- [ ] **3.06** `issues`, `workflowStates`, `issueLabels`, searchable connections — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.07** Comments, attachments, reactions — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.08** Projects, `projectMilestones`, updates, dependencies — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Extend existing project and update resolvers with custom status, correctly scoped contributor links, dependency writes and consumer filters.
- [ ] **3.09** Initiatives, cycles, documents — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Retain portfolio and update resolvers. Fill remaining document, initiative relation and cycle operations in the consumer inventory.
- [ ] **3.10** Customers, releases, custom views — `open` · owner A · **Unassessed** · proof contract at V01 · do: Extend existing customer and release resolvers. Resolve tier and status IDs, source priority semantics, note ranges, view mutation coverage and errors.
- [ ] **3.11** Notifications, subscriptions, webhooks — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Complete non-issue inbox resources, notification destinations and workspace subscriptions. Apply role changes at delivery.
- [ ] **3.12** Mutations: create, update, delete, batch, with Linear's payloads — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Implement captured missing mutation and batch branches. Replace any placeholder sync markers with durable change identifiers.

### D29 · MCP compatibility profile

**P0 · lead A · 18 rows · 0 implemented · evidence at V01**

Outcome: A client can discover and invoke the supported names with equivalent structured results and errors. Read-only callers cannot mutate. Unknown or ambiguous references never select the first candidate. Closure requires D35 and D39.

Work: Map each tool in the recorded catalog to its exact schema, annotations, scope and service call. Complete human identifiers, ambiguity handling, additive versus replacement labels, threaded edits, uploads, content patches, templates, views and sharing. Reserve review and agent bindings for D35 and D39. Keep native Verk tools available.

- [ ] **3.19** `/api/mcp?tools=linear`: the Linear-compatible profile — `open` · owner A · **Unassessed** · proof unit at V01 · do: Complete the existing compatibility profile and route it through scoped domain services while preserving native Verk tools.
- [ ] **3.21** The suite tracks the pinned 81-tool catalog — `open` · owner A · **Unassessed** · proof contract at V01 · do: Produce one disposition for each tool in the captured catalog, with schema version, name, role and handler.
- [ ] **3.22** Issue discovery, creation and modification — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Start from the Linear profile and linear-tools service. Fill consumer-specific edit, identifier and filtering gaps.
- [ ] **3.23** Human-readable identifiers everywhere — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.24** Additive and replacement label operations — `open` · owner A · **Unassessed** · proof contract at V01 · do: Distinguish add, remove and replace operations, resolve groups atomically and retain unrelated labels during retries.
- [ ] **3.25** Comment editing and threaded discussions — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.26** Team and workspace discovery — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.27** Statuses, cycles and milestones — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.28** Documents and content patches — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.29** Attachments and uploads — `open` · owner A · **Unassessed** · proof contract at V01 · do: Bind uploads and attachment metadata to authorized private objects. Handle filename collisions, missing bytes, retries and orphan cleanup.
- [ ] **3.30** Templates and saved views — `partial` · owner A · **Unassessed** · proof contract at V01
- [ ] **3.31** Notifications — `open` · owner A · **Unassessed** · proof contract at V01 · do: Expose the captured notification actions with grouping, unread counts, snooze, subscription and role filtering.
- [ ] **3.32** Status updates — `open` · owner A · **Unassessed** · proof contract at V01 · do: Keep existing project and initiative status operations. Finish archive, restoration, paging and permission semantics.
- [ ] **3.33** Releases — `partial` · owner A · **Unassessed** · proof contract at V01 · do: Use existing release and note tools. Align pipeline references, revision conflict handling and note patch behavior.
- [ ] **3.34** Reviews and review criteria — `open` · owner A · **Unassessed** · proof contract at V03 · do: Bind the catalog entries to D35 provider-authorized review and criteria services.
- [ ] **3.35** Agent skills and documentation — `partial` · owner A · **Unassessed** · proof contract at V03 · do: Expose D39 skill discovery, lifecycle and documentation through the recorded tool contracts.
- [ ] **3.36** Permission-sensitive sharing — `open` · owner A · **Unassessed** · proof contract at V01 · do: Require the same grant and expiry checks on sharing tools as the corresponding UI and REST operations.
- [ ] **3.37** Every tool goes through the shared services — `partial` · owner A · **Unassessed** · proof unit at V01

### D30 · Reliable outbound events

**P0 · lead A · 6 rows · 0 implemented · evidence at V01**

Outcome: An authorized consumer can deduplicate one logical event across retries. Filter recipients before serialization. No guest-invisible body, token, storage address or privileged snapshot leaks through payloads or logs.

Work: Cover resource-specific event names, native and Linear formats, actors, organization and webhook metadata, previous values, signatures, replay identities, secret rotation, retry schedules and redelivery diagnostics. Reconcile automatic and manual release notes, customer and portfolio events. Preserve opt-in subscriptions.

- [ ] **3.38** Two payload formats, `verk` and `linear` — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **3.40** Actor identity — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **3.41** Resource-specific payloads with previous values — `partial` · owner A · **Unassessed** · proof unit at V01 · do: Define safe before and after fields for projects, releases, notes, updates and customers. Exclude share digests and hidden snapshots.
- [ ] **3.42** Organization and webhook identifiers — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **3.44** Signed delivery and replay protection — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **3.45** Retry schedule and delivery diagnostics (AT-12) — `partial` · owner A · **Unassessed** · proof unit at V01

### D31 · Administration and operations UI

**P0 · lead B · 9 rows · 0 implemented · evidence at V04**

Outcome: Admin actions use fresh roles and generate audit events. Deprovisioning closes outstanding grants, sessions and scheduled access. A scoped operator can diagnose and retry a failed action.

Work: Complete organization and team settings, invites, approval, domains, session and device controls, SAML, SCIM, audit export and security policies. Surface job lag, import failures, delivery failures, integration diagnostics and credential health without secret values.

- [ ] **7.09** Workspace and team administration — `partial` · owner B · **Unassessed** · proof journey at V04
- [ ] **7.10** Invitations and membership approval — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **7.13** Domain restrictions — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **7.14** Sessions and device management — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **7.17** SAML and SCIM — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **7.18** Audit logs — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **7.19** Security settings — `partial` · owner B · **Unassessed** · proof journey at V04
- [ ] **7.23** Integration diagnostics — `partial` · owner B · **Unassessed** · proof journey at V04
- [ ] **7.24** System health and background jobs — `partial` · owner B · **Unassessed** · proof journey at V04

### D32 · Integration platform and catalog

**P0 · lead A+B · 8 rows · 0 implemented · evidence at V01**

Outcome: Installations are bound to a workspace and granted resources. Disconnect stops jobs and outbound actions. Reconnection resumes with existing external mappings. A new connector uses the common lifecycle.

Work: Implement application registration and consent, manifests, restricted extension points, an installable local catalog, scope changes, lifecycle hooks, developer-facing examples, revocation and health. Provide a shared connector contract for provider identity, receipt deduplication, cursor, retry, reauthorization and disconnect.

- [ ] **8.26** OAuth application registration (ADR 0019) — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **8.27** Scoped permissions — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **8.28** Integration manifests — `open` · owner A · **Unassessed** · proof unit at V01
- [ ] **8.29** Outbound events — `partial` · owner A · **Unassessed** · proof unit at V01
- [ ] **8.30** Supported extension points — `open` · owner A · **Unassessed** · proof unit at V01
- [ ] **8.31** Developer documentation — `partial` · owner A · **Unassessed** · proof review at V01
- [ ] **8.32** Locally managed integration catalog — `open` · owner B · **Unassessed** · proof journey at V01
- [ ] **8.33** Health monitoring and revocation — `partial` · owner A · **Unassessed** · proof unit at V01

### D33 · Active integrations and remaining connectors

**P0 · lead A+B · 4 rows · 0 implemented · evidence at V03**

Outcome: Each captured operation has an equivalent route and owner. Provider retries create one attributable outcome. A missing integration remains visible even if its provider has no sandbox. The full connector list stays in scope.

Work: Complete every active provider path, including reconnect, credential refresh, failed delivery recovery and disabling old destinations.

- [ ] **6.40** P0 where used: GitHub, GitLab, Slack, email, webhooks (AT-17) — `partial` · owner A · **Unassessed** · proof rehearsal at V03
- [ ] **6.41** P1: Sentry, Jira, Microsoft Teams, support systems — `partial` · owner A · **Unassessed** · proof rehearsal at V03 · do: Deliver GitHub, GitLab, Slack, email and webhooks first. Promote any actually used connector to the same priority. Complete Sentry, Jira, Teams and support systems, then calendar, design, document and marketplace adapters. Record provider-specific mapping, direction, token lifecycle, limits, conflict policy, recovery and disable action.
- [ ] **6.42** P2: calendar, design tools, document services, marketplace — `open` · owner A · **Unassessed** · proof rehearsal at V03 · do: Create an adapter inventory for calendars, designs, document services and marketplace installs. Assign each a supported action set.
- [ ] **6.43** Every connector: configuration, auth lifecycle, permission changes, diagnostics, retries, disconnect, recovery — `open` · owner A · **Unassessed** · proof rehearsal at V03 · do: Share authorization, token lifecycle, permission refresh, job deduplication, diagnostics, disconnect and recovery across provider adapters.

## 06 · Asks, Reviews and AI

### D34 · Asks and requester portal

**P1 · lead B · 11 rows · 0 implemented · evidence at V03**

Outcome: A requester can submit, follow, reply and see permitted changes without gaining team access. Admins can rotate entry links, close intake, audit routing and redact external content.

Work: Extend the current public form into authenticated and public request portals with templates, requester identity, verification, attachments, intake deduplication, assignment, SLA, approvals, threaded replies and progress notifications. Share publication logic with customer requests and keep internal discussion separate.

- [ ] **8.01** Request forms and templates — `partial` · owner B · **Unassessed** · proof unit at V03 · do: Extend existing Ask intake forms with versioned fields, templates and validation.
- [ ] **8.02** Public and authenticated submission portals — `partial` · owner A+B · **Unassessed** · proof journey at V03 · do: Extend existing public Ask submission with verified requester access, authenticated portals and submission receipts.
- [ ] **8.03** Slack and email submission — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Normalize channel message and thread IDs into one idempotent intake record. Preserve requester identity across replies.
- [ ] **8.04** Customer and internal requester identities — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.05** Configurable routing — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.06** Triage and SLA rules — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.07** Request discussions — `partial` · owner B · **Unassessed** · proof unit at V03
- [ ] **8.08** Progress notifications — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.09** Approval flows — `open` · owner A · **Unassessed** · proof unit at V03 · do: Model pending, approved, declined and canceled states with actor, reason and revision. Route only authorized decisions.
- [ ] **8.10** Requester-accessible status pages — `open` · owner B · **Unassessed** · proof journey at V03
- [ ] **8.11** Administrative controls and audit history — `partial` · owner A · **Unassessed** · proof unit at V03

### D35 · Reviews and provider authority

**P1 · lead A+B · 14 rows · 0 implemented · evidence at V03**

Outcome: Every action is tied to the current repository grant and head revision. Stale approvals cannot authorize a later revision. Provider permissions, checks and merge policy remain authoritative.

Work: Build provider-backed PR discovery and inbox, revision-aware diff and file navigation, threaded and outdated comments, checks, reviewers, criteria, issue links, decisions, history and merge eligibility. Handle force-push, revoked access and large binary files. Bind Reviews shortcuts, API and MCP operations.

- [ ] **8.12** Pull request discovery — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.13** Repository authorization — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.14** Review inbox — `open` · owner B · **Unassessed** · proof journey at V03
- [ ] **8.15** Diff visualization — `open` · owner B · **Unassessed** · proof journey at V03
- [ ] **8.16** File navigation — `open` · owner B · **Unassessed** · proof journey at V03
- [ ] **8.17** Threaded review comments — `open` · owner B · **Unassessed** · proof unit at V03
- [ ] **8.18** CI status — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.19** Reviewer assignment — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.20** Review criteria — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.21** Approval and change-request workflows — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.22** Issue linking — `partial` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.23** Merge eligibility — `open` · owner A · **Unassessed** · proof unit at V03 · do: Display current provider requirements for checks, review decisions, branch restrictions and head changes before a merge action.
- [ ] **8.24** Review history — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **8.25** The Git provider stays authoritative for access and merges — `open` · owner A · **Unassessed** · proof unit at V03

### D36 · Optional AI and retrieval

**P2 · lead A · 12 rows · 0 implemented · evidence at V03**

Outcome: Model output is a proposal. Structured writes require authorization and explicit acceptance. Revoked content leaves the retrieval scope. Core tracking runs without model credentials.

Work: Add cloud and local adapters, per-workspace capability controls, usage accounting, quotas, cancellation and redacted diagnostics. Retrieve with current grants and cite source records. Implement natural-language search and filters, summaries, drafting, project updates, document assistance, workspace answers and proposed automation changes.

- [ ] **9.01** Provider-independent gateway for cloud and local models — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.02** Natural-language issue search — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.03** Natural-language filters — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.04** Summaries — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.07** Issue drafting — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.08** Project updates — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.09** Document assistance — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.10** Workspace question answering — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.11** Permission-aware retrieval — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.12** Suggested automations — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.13** Spending and usage limits — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.14** Each capability configurable; tracking and planning work with no AI credentials — `open` · owner A · **Unassessed** · proof unit at V03

### D37 · Duplicate and triage suggestions

**P2 · lead B · 3 rows · 0 implemented · evidence at V03**

Outcome: No suggestion changes assignment, closes a request or marks a duplicate without user acceptance. Disabling AI leaves all manual triage actions available.

Work: Return ranked visible duplicate candidates, suggested labels, team, assignee and rationale. Show the source issue and impact before applying. Provide reject, dismiss and undo paths. Use normal transition services for accepted proposals.

- [ ] **5.20** Optional AI suggestions — `open` · owner A · **Unassessed** · proof unit at V03 · do: Implement only after D36. Use D19 manual action services and require explicit acceptance.
- [ ] **9.05** Duplicate suggestions — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.06** Triage recommendations — `open` · owner A · **Unassessed** · proof unit at V03

### D38 · Isolated coding jobs

**P2 · lead A · 11 rows · 0 implemented · evidence at V03**

Outcome: A canceled or expired task loses credentials and execution rights. The runner cannot merge or deploy. A human controls approval, and a retry cannot publish a duplicate result.

Work: Extend claim, heartbeat and result into disposable workspaces with allowlisted repositories, short-lived task credentials, restricted egress, resource and spend limits, cancellation, lease expiry, emergency disablement, redacted logs and durable audit. Limit output to a patch or reviewable pull request.

- [ ] **9.15** Delegation to result on the claim, heartbeat and result lifecycle — `partial` · owner A · **Unassessed** · proof unit at V03 · do: Bind the existing claim, lease, heartbeat and structured result lifecycle to the isolated worker and human approval flow.
- [ ] **9.16** Disposable execution environments — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.17** Repository allowlists — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.18** Per-task credentials with least privilege — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.19** Restricted network access — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.20** Time, resource and spending limits — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.21** Execution cancellation — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.22** Redacted logs — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.23** Human review required; an agent never merges or deploys (AT-18) — `open` · owner A · **Unassessed** · proof unit at V03 · do: Provision a runner identity without merge or deployment rights. Require an independent human decision on every proposed change.
- [ ] **9.24** Complete audit history — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.25** Administrator emergency disablement — `open` · owner A · **Unassessed** · proof unit at V03 · do: Provide a workspace kill switch that rejects new jobs, revokes task grants and signals cancellation to leased workers.

### D39 · Review agent and agent client operations

**P2 · lead A+B · 6 rows · 0 implemented · evidence at V03**

Outcome: Stale findings are labeled. Agent activity is distinct from a human review. A suggestion cannot approve a pull request. Complete the remaining MCP bindings from D29.

Work: Bind installation, skill discovery, delegation, progress, results, approvals and cancellation to API and MCP. Evaluate eligible revisions against admin criteria and linked requirements. Attach findings to revision and file with suggested improvements, dismissal, resolution and attribution.

- [ ] **9.26** Eligible pull requests analyzed against administrator-defined criteria — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.27** Actionable findings that reference the issue's requirements — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.28** Suggested tests and improvements — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.29** Human dismissal and resolution — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.30** Review history and attribution kept — `open` · owner A · **Unassessed** · proof unit at V03
- [ ] **9.31** Installation, skills, delegation, progress, results, approvals and lifecycle over API and MCP — `partial` · owner A · **Unassessed** · proof contract at V03

## 07 · Installed clients, operations and handoff

### D40 · Shared native interfaces

**P2 · lead A+B · 1 row · 0 implemented · evidence at V04**

Outcome: Unsupported native capabilities degrade explicitly. Workspace switches isolate sessions, cached files, pending writes and push destinations.

Work: Define one contract for server selection, authenticated handoff, secure sessions, app links, file picker, notifications, background work, offline storage, version negotiation and logout cleanup. Use the shared web domain implementation.

- [ ] **10.25** Native adapters kept apart from the shared web app; one domain implementation — `open` · owner A+B · **Unassessed** · proof review at V04

### D41 · Desktop clients

**P2 · lead B · 12 rows · 0 implemented · evidence at V04**

Outcome: Opening a link or file resolves the correct workspace. Multiple windows cannot dispatch one write twice. Offline changes survive restart. Signing and packaging code is present before final distribution.

Work: Implement Windows, macOS and Linux hosts, trusted server configuration, protected authentication, app menus, native keyboard integration, multiple windows, file handling, notifications, deep links, crash diagnostics and signed update channels. Coordinate the outbox across windows.

- [ ] **10.01** Tauri desktop for Windows, macOS and Linux; supersedes ADR 0002 — `open` · owner B · **Unassessed** · proof journey at V04 · do: Create a Tauri host using the shared client contract after recording the superseding decision.
- [ ] **10.04** Workspace server selection — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.05** Secure authentication — `open` · owner B · **Unassessed** · proof unit at V04
- [ ] **10.06** Native notifications — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.07** Deep links — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.08** Keyboard integration — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.09** Application menus — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.10** Multiple windows — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.11** File handling — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.12** Offline caching and synchronization — `open` · owner B · **Unassessed** · proof unit at V04
- [ ] **10.13** Signed updates — `open` · owner B · **Unassessed** · proof review at V04
- [ ] **10.14** Crash diagnostics — `open` · owner B · **Unassessed** · proof review at V04

### D42 · Mobile clients

**P2 · lead B · 11 rows · 0 implemented · evidence at V04**

Outcome: Drafts and queued operations resume after process termination. Notification destinations reauthorize. Revocation unbinds devices. Distribution remains gated on platform accounts and signing.

Work: Implement iOS and Android navigation, touch editing, quick create, camera and file access, share targets, deep links, secure sessions, push registration, notification actions and background sync with a foreground fallback. Handle permission denial and interrupted upload.

- [ ] **10.02** Capacitor for Android and iOS — `open` · owner B · **Unassessed** · proof journey at V04 · do: Create Capacitor hosts for Android and iOS, sharing navigation, sync and authentication contracts.
- [ ] **10.15** Responsive navigation — `partial` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.16** Touch-optimized issue editing — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.17** Quick issue creation — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.18** Camera and file attachments — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.19** Share to Verk — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.20** Push notifications — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.21** Deep links — `open` · owner B · **Unassessed** · proof journey at V04
- [ ] **10.22** Offline drafts and queued edits — `partial` · owner B · **Unassessed** · proof unit at V04 · do: Reuse the web outbox with secure device persistence, interrupted attachment recovery and safe account switching.
- [ ] **10.23** Secure session storage — `open` · owner B · **Unassessed** · proof unit at V04
- [ ] **10.24** Background synchronization within platform limits — `open` · owner B · **Unassessed** · proof unit at V04

### D43 · Scale, observability and upgrades

**P0 · lead A · 16 rows · 0 implemented · evidence at V04**

Outcome: Retries and restarts preserve committed work. Old and new versions coexist through additive changes. Long-running work yields capacity. Performance measurements and heavy datasets wait for V04.

Work: Add tenant-aware indexes, bounded queries, queue leases, fairness, worker backpressure, horizontal invalidation, sync catch-up, tracing and redacted alerts. Supply upgrade and restore controls, locale-safe strings and date formatting, optional entitlements and metering. Build measurement hooks for the Q budgets.

- [ ] **11.01** Multi-workspace isolation — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **11.02** Large-workspace performance — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **11.03** High-volume job processing — `partial` · owner A · **Unassessed** · proof unit at V04
- [ ] **11.04** Indexing and query optimization — `partial` · owner A · **Unassessed** · proof review at V04
- [ ] **11.05** Horizontal application scaling — `open` · owner A · **Unassessed** · proof review at V04
- [ ] **11.09** Monitoring and alerting — `partial` · owner A · **Unassessed** · proof review at V04
- [ ] **11.12** Internationalization readiness — `partial` · owner B · **Unassessed** · proof review at V04
- [ ] **11.13** Version upgrades — `partial` · owner A · **Unassessed** · proof rehearsal at V04
- [ ] **11.16** Optional entitlement, usage accounting and administration interfaces — `open` · owner A · **Unassessed** · proof unit at V04 · do: Keep optional entitlements outside core tracking and authorization. Add versioned usage events and an administrative ledger.
- [ ] **Q.36** Cached interaction response ≤ 100 ms — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **Q.37** Issue-list API p95 ≤ 500 ms — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **Q.38** Search API p95 ≤ 750 ms — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **Q.39** Standard write API p95 ≤ 750 ms — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **Q.40** Real-time update propagation p95 ≤ 2 s — `open` · owner A · **Unassessed** · proof unit at V04
- [ ] **Q.41** A 10,000-issue virtualized list — `open` · owner B · **Unassessed** · proof unit at V04
- [ ] **Q.42** A 100,000-issue rehearsal workspace — `open` · owner A · **Unassessed** · proof rehearsal at V04

### D44 · Cutover controls and write journal

**P0 · lead A · 7 rows · 0 implemented · evidence at V05**

Outcome: No accepted write can fall between switching destinations and enabling the journal. Unreplayable writes remain recoverable and assigned. Running the switch or replay is reserved for V05 and R01.

Work: Implement source-only, shadow, frozen, target-only and rollback states. Fence API, UI, offline replay, workers and provider writes by cutover generation. Persist replayable mutation receipts, principal, versions, dependencies, blob references, delivery keys and outcomes in the write transaction. Add reconciliation, replay, operator exception and timed abort controls.

- [ ] **R.05** Before the freeze: a cutover lead, snapshot time and high-water mark, counts by type, mappings, hashes; target backup with a proven restore; a shadow copy with outbound effects off — `open` · owner A+B · **Unassessed** · proof rehearsal at V05
- [ ] **R.06** Final synchronization: Linear the only writer, offline work drained, an overlapping delta, an independent second read — `open` · owner A · **Unassessed** · proof rehearsal at V05
- [ ] **R.07** The switch: read-only validation, each client and integration repointed once, every accepted write journaled — `open` · owner A+B · **Unassessed** · proof rehearsal at V05
- [ ] **R.08** A write freeze of 30 minutes or less, or the switch is aborted — `open` · owner A · **Unassessed** · proof rehearsal at V05
- [ ] **R.09** Rollback before Verk accepts writes: destinations restored, work continues in Linear — `open` · owner A · **Unassessed** · proof rehearsal at V05
- [ ] **R.10** Rollback after Verk accepts writes: freeze, outbound effects off, snapshots, the cutover journal replayed, both sides verified (AT-20) — `open` · owner A · **Unassessed** · proof rehearsal at V05
- [ ] **R.11** Documented recovery for a change that cannot be replayed — `open` · owner A · **Unassessed** · proof review at V05

### D45 · Cross-surface completion and handoff

**P0 · lead A+B · 12 rows · 0 implemented · evidence at V05**

Outcome: For every required behavior, record a source path and consumer entry point or an explicit unresolved gap. All required code and configuration must exist before the verification phase. An unsupported required flow blocks this handoff.

Work: Fold late domain additions back into discovery, import, delta, export, retention, admin actions, permissions, links, search, SDK, MCP, webhook and native flows. Publish contract inventories, operator commands, support paths, migration guide and known limitations. Resolve missing code in any earlier package before moving on.

- [ ] **11.14** Compatibility migration documentation — `open` · owner A · **Unassessed** · proof review at V05
- [ ] **11.15** Operator and developer manuals — `partial` · owner A+B · **Unassessed** · proof review at V05
- [ ] **Q.54** Architecture decision records — `partial` · owner A+B · **Unassessed** · proof review at V05
- [ ] **Q.55** Migration and reconciliation specification — `open` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.56** API compatibility inventory — `open` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.57** MCP tool compatibility matrix — `open` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.59** Integration configuration guides — `partial` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.60** Security and permission matrix — `partial` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.62** Backup and disaster recovery runbook — `partial` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.63** Operator deployment guide — `partial` · owner A · **Unassessed** · proof review at V05
- [ ] **Q.64** End-user migration guide — `open` · owner B · **Unassessed** · proof review at V05
- [ ] **Q.65** Release notes and known limitations — `partial` · owner A+B · **Unassessed** · proof review at V05

## 08 · Final verification and rehearsals

### V01 · Reference and contract qualification

**P0 · lead A+B · 14 rows · 0 implemented · evidence at V01**

Outcome: Evidence includes consumer version, principal, operation, shape, side effects, unsupported entries and redacted differences. No required operation is classified as supported on name alone.

Work: Collect the named prerequisite and record the remaining dependency. Start the deferred verification work.

- [ ] **0.18** Run a read-only canary for every importer document — `blocked: Linear key` · owner A · **Dependency recorded** · proof rehearsal at V01
- [ ] **0.19** Exit gate: gates clean, seven selections, canaries, inventory — `blocked: 0.07 and 0.18` · owner A+B · **Dependency recorded** · proof review at V01
- [ ] **1.38** Exit gate: the invariants on every surface — `open` · owner A+B · **Deferred to final verification** · proof unit at V01 · do: Record the specified proof. Exit gate: the invariants on every surface
- [ ] **3.15** Contract tests on a pinned `@linear/sdk` — `open` · owner A · **Deferred to final verification** · proof contract at V01 · do: Record the specified proof. Contract tests on a pinned `@linear/sdk`
- [ ] **3.16** Supported consumers move by changing endpoint and credential only — `open` · owner A · **Deferred to final verification** · proof contract at V01 · do: Record the specified proof. Supported consumers move by changing endpoint and credential only
- [ ] **3.17** Compared: validation, response shape, pagination, mutation effects, errors, access, rate limits, nesting — `open` · owner A · **Deferred to final verification** · proof contract at V01 · do: Record the specified proof. Compared: validation, response shape, pagination, mutation effects, errors, access, rate limits, nesting
- [ ] **3.46** Exit gate: captured workflows, denials and replays pass — `open` · owner A · **Deferred to final verification** · proof contract at V01 · do: Record the specified proof. Exit gate: captured workflows, denials and replays pass
- [ ] **Q.05** Integration: services, persistence, permissions, events, storage — `partial` · owner A · **Deferred to final verification** · proof unit at V01 · do: Record the specified proof. Integration: services, persistence, permissions, events, storage
- [ ] **Q.06** Contract: GraphQL SDK, MCP, REST, OAuth, webhooks — `partial` · owner A · **Deferred to final verification** · proof contract at V01 · do: Record the specified proof. Contract: GraphQL SDK, MCP, REST, OAuth, webhooks
- [ ] **Q.24** The Linear SDK against Verk: captured operations succeed — `open` · owner A · **Deferred to final verification** · proof AT-10 at V01 · do: Record the specified proof. The Linear SDK against Verk: captured operations succeed
- [ ] **Q.25** A Linear MCP-compatible client: equivalent behavior — `open` · owner A · **Deferred to final verification** · proof AT-11 at V01 · do: Record the specified proof. A Linear MCP-compatible client: equivalent behavior
- [ ] **Q.26** Retry a webhook delivery: one business effect downstream — `open` · owner A · **Deferred to final verification** · proof AT-12 at V01 · do: Record the specified proof. Retry a webhook delivery: one business effect downstream
- [ ] **Q.49** CI runs every gate and the contract, migration and Playwright suites — `partial` · owner A · **Deferred to final verification** · proof review at V01 · do: Record the specified proof. CI runs every gate and the contract, migration and Playwright suites
- [ ] **G.03** The parity matrix updated with independently verified evidence — `blocked: 0.02` · owner B · **Dependency recorded** · proof review at V05 · do: Use the authorized captures and final independent results before promoting any comparison to a match.

### V02 · Migration and restoration evidence

**P0 · lead A+B · 11 rows · 0 implemented · evidence at V02**

Outcome: Zero duplicate source objects or unresolved differences. Store signed counts, exception resolutions and restore timings. Record rehearsal approval here and final production approval at R01.

Work: Record the specified proof. Verify and approve the cutover

- [ ] **2.15** Verify and approve the cutover — `open` · owner A+B · **Deferred to final verification** · proof review at V02
- [ ] **2.41** A repeat import is a no-op (AT-02) — `open` · owner A · **Deferred to final verification** · proof unit at V02 · do: Record the specified proof. A repeat import is a no-op (AT-02)
- [ ] **2.42** Exit gate: restoration demonstrated (AT-19) — `open` · owner A · **Deferred to final verification** · proof rehearsal at V02 · do: Record the specified proof. Exit gate: restoration demonstrated (AT-19)
- [ ] **Q.07** Migration: object graph, historical fidelity, reconciliation — `partial` · owner A · **Deferred to final verification** · proof unit at V02 · do: Record the specified proof. Migration: object graph, historical fidelity, reconciliation
- [ ] **Q.15** Import RUP-1: identifier, body, timestamps, state and inline image retained — `open` · owner A · **Deferred to final verification** · proof AT-01 at V02 · do: Record the specified proof. Import RUP-1: identifier, body, timestamps, state and inline image retained
- [ ] **Q.16** Import the same workspace twice: zero duplicate records — `open` · owner A · **Deferred to final verification** · proof AT-02 at V02 · do: Record the specified proof. Import the same workspace twice: zero duplicate records
- [ ] **Q.17** Interrupt a migration during child processing: complete recovery — `open` · owner A · **Deferred to final verification** · proof AT-03 at V02 · do: Record the specified proof. Interrupt a migration during child processing: complete recovery
- [ ] **Q.18** Import an archived issue older than 30 days: it stays archived — `open` · owner A · **Deferred to final verification** · proof AT-04 at V02 · do: Record the specified proof. Import an archived issue older than 30 days: it stays archived
- [ ] **Q.19** Delete and restore an issue: content and relationships recovered — `partial` · owner A · **Deferred to final verification** · proof AT-05 at V02 · do: Record the specified proof. Delete and restore an issue: content and relationships recovered
- [ ] **Q.33** Restore an infrastructure backup: reconciled database and storage — `open` · owner A · **Deferred to final verification** · proof AT-19 at V02 · do: Record the specified proof. Restore an infrastructure backup: reconciled database and storage
- [ ] **R.03** Rehearsal one, data integrity: capture, manifest, import, reconcile, repeat, recover from interruption — `open` · owner A · **Deferred to final verification** · proof rehearsal at V02 · do: Record the specified proof. Rehearsal one, data integrity: capture, manifest, import, reconcile, repeat, recover from interruption

### V03 · Daily journeys and integrations

**P0 · lead A+B · 21 rows · 0 implemented · evidence at V03**

Outcome: A recorded end-to-end result supports each approved flow. Capture web qualification separately, keeping the full replacement decision for R01.

Work: Record the specified proof. Exit gate

- [ ] **4.48** Every shortcut checked against the capture, Windows and macOS — `blocked: 0.02` · owner B · **Dependency recorded** · proof capture at V03 · do: Collect the named prerequisite and record the remaining dependency. Exercise keyboard, visual, link, cycle, view, offline conflict, intake, review and human agent workflows.
- [ ] **4.49** Exit gate: the daily journeys, unaided — `open` · owner B · **Deferred to final verification** · proof capture at V03 · do: Record the specified proof. Exit gate: the daily journeys, unaided
- [ ] **5.52** Exit gate: results match the reference — `open` · owner A+B · **Deferred to final verification** · proof capture at V03 · do: Record the specified proof. Exit gate: results match the reference
- [ ] **6.44** Exit gate: active integrations run without Linear — `open` · owner A · **Deferred to final verification** · proof rehearsal at V03 · do: Record the specified proof. Exit gate: active integrations run without Linear
- [ ] **7.34** Qualified: P0 blockers closed, required workflows pass, integrations verified, no permission discrepancy, budgets met, backup and rollback shown, out-of-scope work documented — `open` · owner A+B · **Deferred to final verification** · proof review at V03 · do: Record the specified proof. Qualified: P0 blockers closed, required workflows pass, integrations verified, no permission discrepancy, budgets met, backup and rollback shown, out-of-scope work documented
- [ ] **7.35** Exit gate: a web-first production replacement — `open` · owner A+B · **Deferred to final verification** · proof review at V03 · do: Record the specified proof. Exit gate: a web-first production replacement
- [ ] **8.34** Exit gate — `open` · owner A+B · **Deferred to final verification** · proof review at V03
- [ ] **9.32** Exit gate — `open` · owner A+B · **Deferred to final verification** · proof review at V03
- [ ] **Q.08** Browser: journeys, keyboard, responsive — `partial` · owner B · **Deferred to final verification** · proof journey at V03 · do: Record the specified proof. Browser: journeys, keyboard, responsive
- [ ] **Q.09** Visual: reference screenshots, themes, dialogs, layout — `open` · owner B · **Deferred to final verification** · proof capture at V03 · do: Record the specified proof. Visual: reference screenshots, themes, dialogs, layout
- [ ] **Q.10** Offline: queued operations, retries, conflicts, recovery — `partial` · owner B · **Deferred to final verification** · proof unit at V03 · do: Record the specified proof. Offline: queued operations, retries, conflicts, recovery
- [ ] **Q.20** Rename a team identifier: historical links still open — `partial` · owner A · **Deferred to final verification** · proof AT-06 at V03 · do: Record the specified proof. Rename a team identifier: historical links still open
- [ ] **Q.21** Move an issue between custom columns: the state survives sync — `open` · owner A+B · **Deferred to final verification** · proof AT-07 at V03 · do: Record the specified proof. Move an issue between custom columns: the state survives sync
- [ ] **Q.22** Edit an issue offline: it syncs after reconnecting — `partial` · owner B · **Deferred to final verification** · proof AT-08 at V03 · do: Record the specified proof. Edit an issue offline: it syncs after reconnecting
- [ ] **Q.23** Concurrent conflicting edits: controlled resolution — `partial` · owner B · **Deferred to final verification** · proof AT-09 at V03 · do: Record the specified proof. Concurrent conflicting edits: controlled resolution
- [ ] **Q.28** A complete cycle rollover: eligible issues move once — `open` · owner A · **Deferred to final verification** · proof AT-14 at V03 · do: Record the specified proof. A complete cycle rollover: eligible issues move once
- [ ] **Q.29** Save and reopen an advanced view: identical — `open` · owner B · **Deferred to final verification** · proof AT-15 at V03 · do: Record the specified proof. Save and reopen an advanced view: identical
- [ ] **Q.30** A complete keyboard journey: right actions, focus restored — `open` · owner B · **Deferred to final verification** · proof AT-16 at V03 · do: Record the specified proof. A complete keyboard journey: right actions, focus restored
- [ ] **Q.31** An issue through Slack or email: one, correctly attributed — `open` · owner A · **Deferred to final verification** · proof AT-17 at V03 · do: Record the specified proof. An issue through Slack or email: one, correctly attributed
- [ ] **Q.32** Delegate coding work: a reviewed pull request, a recorded result — `open` · owner A · **Deferred to final verification** · proof AT-18 at V03 · do: Record the specified proof. Delegate coding work: a reviewed pull request, a recorded result
- [ ] **Q.50** Chrome DevTools verifies everything visible; no milestone on mocked tests alone — `partial` · owner B · **Deferred to final verification** · proof review at V03 · do: Record the specified proof. Chrome DevTools verifies everything visible; no milestone on mocked tests alone

### V04 · Security, accessibility, capacity and native certification

**P0 · lead A+B · 16 rows · 0 implemented · evidence at V04**

Outcome: Record per-platform results, denial cases, load and latency distributions, accessibility evidence, upgrade and recovery results. A missing platform credential blocks native certification.

Work: Prepare platform accounts externally. Build signing configuration in D41 and D42, then sign and certify in V04.

- [ ] **10.26** Signing and distribution: accounts, certificates, approvals — `blocked: platform accounts` · owner B · **Dependency recorded** · proof review at V04
- [ ] **10.27** Exit gate — `open` · owner B · **Deferred to final verification** · proof journey at V04 · do: Record the specified proof. Exit gate
- [ ] **11.10** Security review — `open` · owner A+B · **Deferred to final verification** · proof review at V04 · do: Record the specified proof. Security review
- [ ] **11.11** Accessibility validation — `partial` · owner B · **Deferred to final verification** · proof journey at V04 · do: Record the specified proof. Accessibility validation
- [ ] **Q.11** Performance: large datasets, latency, background processing — `partial` · owner A · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Performance: large datasets, latency, background processing
- [ ] **Q.12** Security: permission boundaries, revocation, tenant isolation, files — `partial` · owner A · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Security: permission boundaries, revocation, tenant isolation, files
- [ ] **Q.13** Native: device integration, authentication, signed updates — `open` · owner B · **Deferred to final verification** · proof journey at V04 · do: Record the specified proof. Native: device integration, authentication, signed updates
- [ ] **Q.27** A guest reaches for private content: denied everywhere — `open` · owner A · **Deferred to final verification** · proof AT-13 at V04 · do: Record the specified proof. A guest reaches for private content: denied everywhere
- [ ] **Q.35** Budgets ratified against measured hardware — `open` · owner A · **Deferred to final verification** · proof review at V04 · do: Record the specified proof. Budgets ratified against measured hardware
- [ ] **Q.43** Lighthouse accessibility ≥ 95 — `partial` · owner B · **Deferred to final verification** · proof journey at V04 · do: Record the specified proof. Lighthouse accessibility ≥ 95
- [ ] **Q.44** Text contrast ≥ 4.5:1 in both themes — `partial` · owner B · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Text contrast ≥ 4.5:1 in both themes
- [ ] **Q.45** Zero unresolved migration discrepancies — `open` · owner A · **Deferred to final verification** · proof rehearsal at V04 · do: Record the specified proof. Zero unresolved migration discrepancies
- [ ] **Q.46** Zero unauthorized data exposure — `open` · owner A · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Zero unauthorized data exposure
- [ ] **Q.47** Zero duplicate migration records — `open` · owner A · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Zero duplicate migration records
- [ ] **Q.48** Zero critical workflow regressions — `open` · owner A+B · **Deferred to final verification** · proof unit at V04 · do: Record the specified proof. Zero critical workflow regressions
- [ ] **Q.61** Performance benchmark report — `partial` · owner A · **Deferred to final verification** · proof review at V04 · do: Record the specified proof. Performance benchmark report

### V05 · Operational rehearsal and acceptance dossier

**P0 · lead A+B · 23 rows · 0 implemented · evidence at V05**

Outcome: Two successful, distinct rehearsals. Every accepted change has a recorded outcome. Administrators, business owners and operators can decide whether to proceed using the release dossier.

Work: Record the specified proof. Exit gate

- [ ] **11.18** Exit gate — `open` · owner A+B · **Deferred to final verification** · proof review at V05
- [ ] **Q.14** Disaster recovery: restoration, rollback, upgrade recovery — `partial` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Disaster recovery: restoration, rollback, upgrade recovery
- [ ] **Q.34** Roll back after production edits: every accepted change accounted for — `open` · owner A · **Deferred to final verification** · proof AT-20 at V05 · do: Record the specified proof. Roll back after production edits: every accepted change accounted for
- [ ] **Q.53** Feature parity matrix — `partial` · owner B · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. Feature parity matrix
- [ ] **Q.58** Acceptance-test catalog — `partial` · owner A+B · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. Acceptance-test catalog
- [ ] **R.04** Rehearsal two, operational transition: ongoing changes, freeze, delta, switch destinations, workflows, rollback, recovery time — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Rehearsal two, operational transition: ongoing changes, freeze, delta, switch destinations, workflows, rollback, recovery time
- [ ] **R.13** All approved parity requirements implemented — `open` · owner A+B · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. All approved parity requirements implemented
- [ ] **R.14** All 22 audit gaps resolved or explicitly accounted for — `partial` · owner A+B · **Deferred to final verification** · proof review at V05 · do: Retrieve the external audit checklist by authorized access. Map each original finding to a disposition and evidence without inventing missing IDs.
- [ ] **R.15** All supported Linear GraphQL operations verified — `open` · owner A · **Deferred to final verification** · proof contract at V05 · do: Record the specified proof. All supported Linear GraphQL operations verified
- [ ] **R.16** All supported MCP tool contracts verified — `open` · owner A · **Deferred to final verification** · proof contract at V05 · do: Record the specified proof. All supported MCP tool contracts verified
- [ ] **R.17** All required webhooks and integrations verified — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. All required webhooks and integrations verified
- [ ] **R.18** The complete historical migration reconciled — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. The complete historical migration reconciled
- [ ] **R.19** Files accessible without Linear — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Files accessible without Linear
- [ ] **R.20** No unresolved identity or permission discrepancy — `open` · owner A · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. No unresolved identity or permission discrepancy
- [ ] **R.21** Keyboard shortcuts and daily workflows verified — `open` · owner B · **Deferred to final verification** · proof capture at V05 · do: Record the specified proof. Keyboard shortcuts and daily workflows verified
- [ ] **R.22** Desktop and mobile applications certified — `open` · owner B · **Deferred to final verification** · proof journey at V05 · do: Record the specified proof. Desktop and mobile applications certified
- [ ] **R.23** AI and coding-agent controls verified — `open` · owner A · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. AI and coding-agent controls verified
- [ ] **R.24** Accessibility and performance gates passed — `open` · owner A+B · **Deferred to final verification** · proof journey at V05 · do: Record the specified proof. Accessibility and performance gates passed
- [ ] **R.25** Security review completed — `open` · owner A+B · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. Security review completed
- [ ] **R.26** Database and object-storage restoration demonstrated — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Database and object-storage restoration demonstrated
- [ ] **R.27** Two successful migration rehearsals — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Two successful migration rehearsals
- [ ] **R.28** Rollback after new writes demonstrated — `open` · owner A · **Deferred to final verification** · proof rehearsal at V05 · do: Record the specified proof. Rollback after new writes demonstrated
- [ ] **R.29** Administrator and user documentation complete — `open` · owner A+B · **Deferred to final verification** · proof review at V05 · do: Record the specified proof. Administrator and user documentation complete

## 09 · Production transition

### R01 · Authorized production transition and stabilization

**P0 · lead A+B · 3 rows · 0 implemented · evidence at R01**

Outcome: No unresolved blocker or unaccounted accepted write. Final acceptance records independent operation, support ownership and an explicit source retention or retirement decision.

Work: Execute under release approval. The source workspace kept through stabilization, 30 days

- [ ] **R.12** The source workspace kept through stabilization, 30 days — `open` · owner A+B · **Awaiting authorization** · proof review at R01
- [ ] **R.30** No required production dependency on Linear remains — `open` · owner A+B · **Awaiting authorization** · proof review at R01 · do: Execute under release approval. No required production dependency on Linear remains
- [ ] **R.31** Final operational acceptance recorded — `open` · owner A+B · **Awaiting authorization** · proof review at R01 · do: Execute under release approval. Final operational acceptance recorded
