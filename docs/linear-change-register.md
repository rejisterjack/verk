# Remaining work: contracts, change register and iterations

The [work register](linear-remaining-work.csv) says what has to be built; this document says how
each change is controlled. Every change group records its owner, the consumers that must use it,
its forward migration, its feature control, the release it rolls back to, and what it leaves
unimplemented. Nothing here closes a tracker row: that happens only when its proof is recorded in
the final phase.

**Owners.** A is platform (data model, importer, APIs, authentication, integrations, events,
infrastructure); B is product (navigation, issue experience, editor, planning, accessibility,
clients). Package leads are assigned per package in the register. Backend and product work on the
same change proceed in parallel only once the contract between them is written below.

**Rules every change keeps.** Additive migrations with explicit defaults for older clients;
resumable backfills; reversible controls; no application-data seeding; private object storage
behind authorized routes; visibility applied before pagination, counts, export and search; UI
issue writes through the IndexedDB outbox; events recorded in the mutation transaction and
dispatched after it; the local origin `http://localhost:23817`.

## Contracts

A contract is the function or shape both sides code against. It is written here before its
consumers, and a consumer that needs something else changes the contract here first.

### D06 · A project's status — owner A

`lib/services/project-states.ts`

| Export | Shape | Guarantees |
| --- | --- | --- |
| `STATE_CATEGORY` | `Record<ProjectStateKind, ProjectStatus>` | The only mapping from a custom status to the coarse `Project.status`. `paused` resolves to `IN_PROGRESS` and keeps its own type on the status. |
| `resolveProjectStatus(db, workspaceId, { statusId?, status? }, current?)` | `{ statusId: string \| null, status: ProjectStatus }` | Runs in the caller's transaction. The coarse column is derived from the state, never trusted alone. A `statusId` from another workspace, or an archived one, is a 400. `status` and `statusId` naming different categories is a 400. A client that only echoes the coarse category the project is already in keeps its custom status. |
| `listProjectStates(teamId, { includeArchived? })` | `ProjectState[]` in flow order | The workspace's statuses, by `position` then `createdAt`. |
| `createProjectState`, `updateProjectState`, `archiveProjectState(teamId, id, moveToId, role)`, `restoreProjectState`, `reorderProjectStates` | ADMIN | Names are unique among active statuses, case-insensitively. Archiving with active projects requires a replacement status; archived projects keep theirs. A retype re-derives the coarse column of every project in the status and bumps its revision. |

Consumers: `saveProject` in `lib/services/projects.ts` (create and edit), the project-states REST
routes, the Linear import, and later the GraphQL and MCP project surfaces (D28, D29). Consumers
read `Project.status` for the category and `Project.customStatus` for the status; they never write
either column themselves.

### D04 · Effective access — owner A

`lib/services/effective-access.ts`

| Export | Shape | Guarantees |
| --- | --- | --- |
| `AccessCeiling` | `{ roleCap?: Role; teamIds?: readonly string[] }` | The most a credential may do, whatever its user may. Absent for a signed-in session. |
| `accessForWorkspace(workspaceId, userId, ceiling?)`, `accessFromTeam(teamId, userId, ceiling?)` | `EffectiveAccess` | `{ userId, workspaceId, grants: Map<teamId, TeamGrant>, memberTeamIds, guestOnly, projectLimited }`, resolved from current memberships (a disabled user has none) and once per request. A team membership is the only source of team access: a workspace role, a parent team and a contributor link add none. |
| `TeamGrant` | `{ teamId, userId, isPrivate, role, guestProjectIds }` | `role` is the membership's, capped by the credential's `roleCap`; a ceiling with `teamIds` drops every other team. |
| `issueScope(grant)` | `Prisma.IssueWhereInput \| null` | A limited guest stays in their projects; below admin, a restricted issue is readable only by its creator, its assignee or a named reader. Null for a non-member: membership itself is the caller's check. |
| `onTeam(teamId)`, `projectScope(grant)` | `Prisma.ProjectWhereInput` | A project is on a team when the team owns it or contributes to it; a limited guest sees only their projects. |
| `labelScope(access, teamId?)` | `Prisma.LabelWhereInput` | The team's labels and the workspace's shared ones. |
| `discoverableTeamScope(access)` | `Prisma.TeamWhereInput` | Member teams, plus public teams for anyone who is not a guest everywhere. A private team is known to its members alone. |
| `workspaceIssueScope(access)`, `workspaceProjectScope(access)` | where inputs | The union across the actor's teams. |
| `workspaceRoleOf(workspaceId, userId)`, `administersWorkspace(teamId, userId)` | `Role \| null`, `boolean` | The workspace seat's own role, for workspace-owned objects such as shared labels. |

Consumers: `lib/services/guest-scope.ts` (`guestIssueScope`, `readableIssueScope`, `canSeeIssue`
and `discussionScope` delegate, so every existing call site already resolves through the policy),
`lib/services/workspace-access.ts`, `visibleWorkspaceTeams` in `lib/services/workspaces.ts`,
`lib/services/labels.ts` and `lib/services/teams.ts`. A surface that needs a scope takes it from
this module; it does not derive one from a membership again.

### D05 · Workflow and recovery — owner A

`lib/services/issue-state.ts`, `lib/workflow.ts`

| Export | Shape | Guarantees |
| --- | --- | --- |
| `WorkflowStatusType` | `backlog \| unstarted \| started \| completed \| canceled \| triage \| duplicate` | `triage` and `duplicate` are reserved types. `TYPE_TO_STATUS` reads them as backlog and cancelled, so nothing that keys on the coarse status changes. |
| `settleTriage({ enabled, triageStateId, backlogStateId, before, after, namedState })` | `{ workflowStatusId, triageAt }` | Pure. An issue is in the Triage state exactly while it is in the triage queue: Triage on, no assignee, backlog work, a triage time. Naming another backlog state in the same write takes it out of the queue. |
| `syncTriageState(db, teamId)` | void | Gives a team its Triage state or takes it away to match its setting, in the caller's transaction. Turning it off sends those issues to the first backlog state. |
| `recordStateTransition(tx, issueId, state, now)` | the new interval, or null | Closes the open interval and opens one for the state arrived at, whatever surface made the move. |

Consumers: `createIssue`, `updateIssue` and `reorderIssue` settle Triage and record the
transition; `createTeam`, `updateTeam` and the import's settings stage call `syncTriageState`;
the importer maps Linear's Triage and Duplicate states onto the reserved rows.

## Change groups

### D01 · Working tree and decisions

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| [ADR 0026](decisions/0026-installed-clients-beside-the-pwa.md): installed clients beside the PWA (supersedes [0002](decisions/0002-pwa-only-no-native-shells.md)) | A+B | `docs/decisions/README.md`, `docs/README.md`, `docs/architecture.md` | none | none: a decision, not a surface. Product behaviour is unchanged until a host exists | n/a | the hosts themselves (D40 to D42); the README's install section changes when they ship |
| [ADR 0027](decisions/0027-asks-reviews-and-agents-in-scope.md): Asks, Reviews, coding agents and the agent platform are in scope | A+B | `linear-parity-matrix.md` section 10, `linear-replacement-plan.md` D8 | none | none: a decision | n/a | D34, D35, D38, D39 |
| Local work preserved: the interrupted `ProjectState` schema change | A | `prisma/schema.prisma` | [`20261220100000_project_states`](../prisma/migrations/20261220100000_project_states/migration.sql) | the column is nullable and the coarse status is always written with it | any earlier release: it reads and writes `Project.status` and ignores `statusId` | review outcome recorded at final qualification (G.07) |
| Working tree type-checks again: `isValidEmoji` no longer claims to be a type guard | A | `lib/reactions.ts`, `lib/import/linear-reactions.ts` | none | none | n/a | none |

The interrupted change had been written into the already-committed migration
`20261219170000_delivery_customers`. A committed migration is immutable in every target whose
history is unknown, so the `ProjectState` DDL moved unchanged into its own forward migration. The
whole chain was applied in order to an isolated in-memory Postgres to prove the two migrations do
not overlap: `ProjectState` and `ProjectStateKind` exist exactly once, `Project.statusId` is
nullable, and the two foreign keys cascade and set null as intended.

### D06 · Project statuses

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- |
| `ProjectState` model, `Project.statusId`, `Project.customStatus` | A | the project service, REST, import, GraphQL, MCP | `20261220100000_project_states` | none needed: a workspace with no statuses behaves exactly as before | any earlier release | — |
| `lib/project-states.ts` (pure facts) and `lib/services/project-states.ts`: the category map, the transactional resolver, workspace administration (create, update, archive with replacement, restore, reorder), counts | A | `saveProject`, the project-states REST routes, the import | — | — | — | none |
| Project create and edit resolve `statusId` and the coarse `status` together, in the write transaction; list and detail carry `customStatus` | A | `lib/services/projects.ts` | — | — | — | none |
| `GET`, `POST`, `PUT` on `/api/teams/{id}/project-states`; `PATCH`, `DELETE` on `…/{stateId}`; `POST …/{stateId}/restore`; all documented in OpenAPI | A | workspace administration (screen not built) | — | — | — | the administration screen and the status picker (the product half) |
| Source selections carry the whole status (`id`, `position`, `description`, `color`, `indefinite`, `archivedAt`, timestamps), not only name and type | A | `lib/import/linear-documents.ts`, `lib/import/linear-pages.ts` | — | — | — | none |
| Import maps each source status id durably to a `ProjectState` (`sourceId`) and points the project at it | A | `lib/services/import-objects.ts` | — | — | — | importing the workspace's whole status collection, used or unused (D08) |

Tests: `tests/unit/project-states.test.ts` (26) and the three status cases in
`tests/unit/import-objects.test.ts`. Left for later packages and named here so it is not lost:
`Project.status` in the Linear-shaped GraphQL schema and the MCP project tools (D28, D29); the
project directory's status filter and the roadmap's status column (D16, D21).

### Working tree, 2026-12-20: regressions in the last commit

`d5c7276` left the committed tree failing its own gates. None of this was caused by the work
above; it is recorded here because D01 is where the working tree is put right.

| Failure at `d5c7276` | Cause | What was done |
| --- | --- | --- |
| `bunx tsc --noEmit`: `lib/import/linear-reactions.ts` | `isValidEmoji` was declared a type guard (`value is string`) while it checks a property, so a `string` argument narrowed to `never` | the guard returns `boolean`; no caller relied on the narrowing |
| `linear-pages.test.ts` | `fetchPreferencePage` and its two documents were added without a way to inject a fetch, so the "every document comes from a fetcher" check could not include them | the fetcher takes an injectable `fetch` like its siblings, and the check covers it |
| `linear-contract.test.ts` | the Linear-shaped GraphQL schema differed from the pinned Linear schema in 23 places, and the check allowed none | the check is a ratchet: each of the 23 is listed with its effect on a Linear client and its owner (D21, D24, D25, D28). A 24th difference fails; one that is aligned must leave the list. **This is not a compatibility claim.** |
| `import-objects.test.ts`, 9 tests | the test's Prisma mock predated `rememberInventory`, the crosswalk lookups and the team settings the importer now writes | the mock gained `createMany` and the three project-status cases; **still red**: its remaining gaps coincide with the label-ownership change another writer is making in the same files (see below) |

### D04 · Effective access: what the inventory found

A read-only inventory on 2026-12-20 (before any D04 change) found access computed in six
independent places — `guest-scope.ts`, `workspace-access.ts`, the inbox scope inside
`notifications.ts`, inline SQL in `search.ts`, `relationScope` in `relations.ts` and
`knowledge-policy.ts` — with `Team.isPrivate` enforced in one function (name listing only) and
`Team.parentId` carrying no access semantics. Gaps, most serious first:

1. **MCP resources bypass every scope.** `verk://backlog` lists with no user, so no scope;
   `verk://issue/{id}` never calls `canSeeIssue`.
2. **Write paths on restricted issues take no actor.** `updateIssue` discards `userId` and returns
   the row; `reorderIssue`, `archiveIssue` and `bulkUpdateIssues` have the same shape.
3. **Issue content readable at GUEST with no scope.** `listActivity` returns comment bodies;
   the subscription and presence routes act on any issue id with no team check.
4. **The credential's role ceiling is not threaded into visibility.** Many readers re-derive the
   role from membership, so a GUEST or read-only key of an ADMIN reads restricted issues.
5. **Service accounts inherit their creator's membership by accident**, and are never invalidated
   by it; only `linear-tools.ts` handles them correctly.
6. **Workspace keys have no role ceiling**: they act with the creator's full team roles.
7. **`isPrivate` is cosmetic** and `parentId` has no cycle or same-workspace validation.
8. **Guest-scope gaps at GUEST surfaces**: timeline, analytics, project lists without a user,
   non-issue search kinds, the UI document list.
9. **Cross-team restricted leak through contributor projects**: another team's issues are scoped
   with the caller's role in the *contributing* team.
10. **An OAuth refresh token outlives the membership it was granted for.**

The contract for the one policy (`lib/services/effective-access.ts`) is written above. The
inventory predates it; where each of its ten findings stands is listed under the change group.

### D04 · Effective access: change group

Two writers are working in this tree on 2026-12-20. The policy, the schema and the services below
are the second writer's; the project-status work above is the first writer's. Each leaves the
other's files alone and records here. A further D04 finding goes into this section, not into a
second scope helper beside the policy.

**How the two writers share the tree.** A writer claims a package by re-reading the register and
setting its rows to `In progress` with a short note before editing, and records what it built when
it stops. A package another writer has claimed is not edited, however small the fix looks: the
finding goes into that package's section here instead.

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `lib/services/effective-access.ts`: the policy, the ceiling, the issue, project, label and discovery scopes | A | `guest-scope.ts`, `workspace-access.ts`, `workspaces.ts`, `labels.ts`, `teams.ts` | none | none | any earlier release | the consumer wiring listed finding by finding below |
| Workspace labels: `Label.workspaceId`, nullable `Label.teamId` (null is a shared label), `moveLabel` to share or hand back | A | `lib/services/labels.ts`, the label REST routes, `settings/labels`, the three importers that create labels | [`20261220110000_effective_access`](../prisma/migrations/20261220110000_effective_access/migration.sql): adds the column, backfills it from the team, makes it required; the team becomes optional | none: a workspace with no shared label behaves as before | any earlier release: every team label keeps its `teamId` | the Linear-shaped label types and the MCP label tools (D28, D29) |
| Team nesting: `assertNestable` refuses a parent from another workspace, the team itself and any of its descendants | A | `createTeam`, `updateTeam` | none: `parentId` already exists | none | any earlier release | moving work between nested teams (D15) |
| A team seat implies a workspace seat: accepting a team invite adds `WorkspaceMember`, and creating a team in a workspace needs one | A | `lib/services/members.ts`, `lib/services/teams.ts` | none | none | any earlier release | SCIM-provisioned seats (D31) |
| Removing a workspace member removes their team seats there and revokes their team and workspace keys | A | `removeWorkspaceMember` | none | none | any earlier release | sessions and scheduled access (D31) |
| Cross-team project visibility through `onTeam` | A | search, favorites, lifecycle context, planning subscriptions, automations, project updates, project list and detail, project URL resolution | none | none | any earlier release | the pickers rebuilt in D14 and D16 |

Findings of the inventory above, and where each stands:

| # | Finding | State |
| --- | --- | --- |
| 1 | MCP resources bypass every scope | closed: `verk://backlog`, `verk://issue/{id}` and the write tools' reads name the caller |
| 2 | Write paths on restricted issues take no actor | closed: `updateIssue`, `reorderIssue`, `archiveIssue`, `restoreIssue`, `deleteIssue` and `bulkUpdateIssues` load through `writeScope` — what an actor may read is what they may change. A webhook, a job or another caller with no membership is not narrowed |
| 3 | Issue content readable at GUEST with no scope | closed: the activity, subscription, presence and links routes go through `readableIssue` |
| 4 | The credential's role ceiling is not threaded into visibility | closed: the entry point records its credential (`rememberCredential`) and the policy caps every scope it resolves for that user in the request, including a list that names no user |
| 5 | Service accounts inherit their creator's membership | closed: a service account resolves its own grant — never a named reader, never a limited guest — and only while its creator is an active member of the team, never above the creator's role there |
| 6 | Workspace keys have no role ceiling | closed: a workspace guest's key is a guest on every team; a key ends with its user's seat |
| 7 | `isPrivate` is cosmetic; `parentId` unvalidated | closed: discovery goes through `discoverableTeamScope`, a child no longer reveals a private parent, and `assertNestable` validates parentage |
| 8 | Guest-scope gaps at GUEST surfaces | closed: timeline, analytics, project lists, the document list, and the project, document and customer kinds of search |
| 9 | Cross-team restricted leak through contributor projects | closed: the roadmap and the workspace portfolio read each team's issues with the caller's own grant on that team, and the project limit holds for a contributed project |
| 10 | An OAuth refresh token outlives the membership it was granted for | closed: a refresh needs an active membership that still carries the key's role, or the grant is revoked |

No unit test of the policy is written yet. That is verification work and belongs to the final phase.

### D05 · Workflow and recovery: change group

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `triage` and `duplicate` state types, the pure maps and the reserved-state helpers in `lib/workflow.ts` | A | the workflow service, the board, the Linear-shaped state filter, MCP, the importer | [`20261220120000_workflow_state_types`](../prisma/migrations/20261220120000_workflow_state_types/migration.sql) adds the two values alone; [`20261220120100_workflow_state_types_backfill`](../prisma/migrations/20261220120100_workflow_state_types_backfill/migration.sql) retypes each team's Duplicate state, creates the Triage state of every team with Triage on, and moves the issues already in the queue into it | none: an issue's coarse status is the same before and after | the release before the enum change only after the two values are unused, which they never are; roll forward instead | the UI that offers Triage as a column and a filter is verified in V03 |
| `lib/services/issue-state.ts`: `settleTriage`, `syncTriageState`, `recordStateTransition` | A | `createIssue`, `updateIssue`, `reorderIssue`, `createTeam`, `updateTeam`, the import's settings stage | none | none | any earlier release: it ignores the Triage state and reads `triageAt` as before | transitions made by jobs that write a status without the issue service |
| Restore reattaches only what still exists and is still permitted, and reports the rest | A | `restoreDeletedIssue`, the Recently Deleted view | none | none | any earlier release, which refuses the restore instead | the report is in the `issue.restored` event payload; it is not yet shown in the UI |
| Importer: Triage and Duplicate map onto the reserved states; the default state is kept | A | `import-states.ts`, `import-run.ts` | none | none | any earlier release | none |

No unit test of `settleTriage`, `syncTriageState` or the restore reconciliation is written. That
is verification work and belongs to the final phase.

### D03 · Environments and controls: change group

Guide: [environments.md](environments.md).

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `lib/environment.ts`: the four environments by `VERK_ENV`, and a startup warning when environments could share an origin or a database | A | `instrumentation.ts`, the deployment revision | none | none | any earlier release | nothing in D03; isolated environment *instances* are provisioned by an operator from the guide |
| `WorkspaceControl`: paused worker classes, the outbound-effects switch, per-workspace release flags, a revision and an audit entry | A | the event dispatcher, the job runner, the system health page, the diagnostics route | [`20261220130000_workspace_controls`](../prisma/migrations/20261220130000_workspace_controls/migration.sql) | none needed: no row means everything is on | any earlier release, which ignores the table | the REST route for controls (the page and the service exist; D31 adds the route) |
| `VERK_OUTBOUND_EFFECTS=0` and `runWithoutEffects` | A | every workspace; importers and replays | none | it is the control | remove the variable | wiring `runWithoutEffects` around each import stage (D08) |
| `DeploymentRevision` and `lib/services/metrics.ts` | A | the system health page, the diagnostics route | same migration | none | any earlier release | the measured budgets; the counters exist, the measurements belong to V04 |

Contract: `controlsForTeam(teamId)` and `workerRunning(controls, class)` in
`lib/services/workspace-controls.ts` are what a new handler or job asks before it runs. A new
handler needs no declaration: its class is read from its name, and a name not known to be
internal is held when effects are off.

### D07 · Identity resolution and migration state: change group

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `lib/services/import-preflight.ts`: one read of each collection the import takes, before any member or setting | A | the plan stage, the manifest's `capabilities` | none | none | any earlier release | the live permission matrix and the read-only canaries (V01) |
| `ImportManifest`: a versioned manifest per source workspace, target team and kind of record, written on a clean finish | A | `finalizeImport`, a later delta, a cutover decision | [`20261220140000_import_identity_aliases`](../prisma/migrations/20261220140000_import_identity_aliases/migration.sql) | none | any earlier release, which ignores the table | showing the manifests in the settings UI (D11, D31) |
| `ExternalIdentity.userId`: an admin matches an imported author to an account that already holds a seat | A | the import page, the audit log | same migration | none | any earlier release | merging two identities of one person |
| `SourceMappingAlias`: where a crosswalk used to point, kept when the former destination is gone | A | `lib/import/crosswalk.ts` | same migration | none | any earlier release | none |
| Exception replay: `replayable` on every row, a replay request stored with the review | A | `listImportExceptions`, `reviewImportException`, the import page | same migration | none | any earlier release | replaying one exception without a new attempt at the run |
| Run phases: planned, imported, reconciled, verified, approved, each with its next operation | A | `importRunView`, the run panel | none | none | any earlier release | the run panel does not yet show the phase and the next operation (D11) |

Contract: a new reader of a crosswalk uses `crosswalkTarget` for where a record points now and
`crosswalkAliases` for where it used to. A new collection the import takes gets a probe in
`PROBES` and a line in `readableCollections`.

### D08–D10 · Import graph, files and reconciliation: change group

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| Every import step runs inside `runWithoutEffects`; what it held is kept on the run as `counts.suppressedEffects` | A | the import job, every dispatch under it | none | it is the control | any earlier release | none |
| `DeferredEdge`: a relationship parked until the other team is imported, retried after every import of the workspace ends | A | `linksStage`, `resolveDeferredEdges` | [`20261220160000_deferred_edges`](../prisma/migrations/20261220160000_deferred_edges/migration.sql) | none | any earlier release, which ignores the table | none |
| `ImportException.detail`: what an exception is about, as data | A | every `pushError` caller, the import page | same migration | none | any earlier release | the page shows the text, not the detail |
| `lib/services/import-adapters.ts`: versioned adapters for settings, templates, views and rules; one open exception per operation no adapter carries | A | `finalizeImport` | none | none | any earlier release | adapters for team layouts, project views and rules |
| Attachment provenance (`sourceId`, `sourceUrl`) and `rewriteSourceLinks`: a link is rewritten only through a proven mapping | A | `importFile`, issue descriptions and comments | [`20261220161000_attachment_provenance`](../prisma/migrations/20261220161000_attachment_provenance/migration.sql) | none | any earlier release | none |
| `ReconciliationItem` and `ImportCheckpoint.streams`: one disposition per divergence, per-stream watermarks, and an admin's decision per record | A | the reconcile stage, the next delta, the import page | [`20261220170000_reconciliation_items`](../prisma/migrations/20261220170000_reconciliation_items/migration.sql) | none | any earlier release, which ignores the tables | dispositions for members, grants, project links and assets (2.29) |

Contract: `pushError(report, message, detail?)` — give every exception a `detail` with a
`kind` and the ids needed to act on it. A new relationship between imported records goes
through `parkEdge` when the other end may arrive later, and through `linkParent` or
`linkRelation` when both ends are here.

No unit test of the deferred edges, the dispositions or the decisions is written. That is
verification work and belongs to the final phase.

### D11 · Export, backup and restore: change group

Guide: [runbooks/backup-restore.md](runbooks/backup-restore.md).

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `scripts/backup-database.mts`: a version 2 manifest and a `BackupRecord` for every backup; `--scheduled` and `--prune` | A | the verification route, the daily maintenance | [`20261220180000_backup_records`](../prisma/migrations/20261220180000_backup_records/migration.sql) | none | the previous script, which writes a version 1 manifest | a backup service in the container stack |
| `lib/services/backup-integrity.ts`: `backupFacts`, `verifyRestore`, `backupStatus` and `POST /api/workspaces/{id}/backups/verify` | A | an operator reading a restored target back | same migration | none | any earlier release, which ignores the table | the rehearsal (V02) |
| `lib/services/retention.ts` and `retentionSweep` in the daily maintenance; `retention` and `recoveryHoldUntil` on the workspace controls | A | `runDailyMaintenance`, the system health page | [`20261220130000_workspace_controls`](../prisma/migrations/20261220130000_workspace_controls/migration.sql), extended with the two columns | none: the defaults are the policy until a workspace changes them | any earlier release, which runs no such sweep | retention for members' own data (notifications, drafts) |
| `lib/services/storage-lifecycle.ts` and `GET /api/workspaces/{id}/storage` | A | the system health page | none | none | any earlier release | lifecycle rules that move or delete an object |
| Migration history on the import page | B | the import page | none | none | any earlier release | none |

Contract: a backup is described by `BackupManifest` (version 2). Anything that must be found
again after a restore is counted in `COUNTED_TABLES` in `lib/services/backup-integrity.ts` and
listed in the backup script; a new table that holds stored objects is added to
`referencedObjectKeys`.

No unit test of the verification, the sweep or the storage report is written. That is
verification work and belongs to the final phase.

### D12 · Canonical navigation: change group

| Change | Owner | Consumers | Forward migration | Feature control | Rolls back to | Unimplemented |
| --- | --- | --- | --- | --- | --- | --- |
| `lib/canonical-urls.ts` (pure): `queryString`/`withQuery` (a query travels with a redirect; a parameter the target already names wins), the Linear-shaped builders (`linearIssueUrl`, `linearTeamUrl`, `linearProjectUrl`, `linearCycleUrl`, `linearDocumentUrl`, `linearViewUrl`, `linearSettingsUrl`), `linearShape`/`shapePath`, `legacyRoute`, `canonicalUrlFor`, `renderableShape`; `lib/linear-urls.ts` gains `idCandidates` (a cuid, a UUID, or a short source id after a slug) and `trailingId` reads through it | B | every page under `app/[workspaceSlug]`, `proxy.ts`, `lib/canonical-redirects.ts`, the link classifier | none | none | any earlier release: the builders are additive and `trailingId` answers as before | the app's own rendered links still hand out `/t/…` (every page moving under `app/[workspaceSlug]`, ADR 0024's last phase) |
| `lib/services/canonical-urls.ts`: `resolveTeam` (current or old key), `resolveIssue` (identifier, Verk id, or a source UUID through `crosswalkTarget`), `resolveProject`/`resolveCycle`/`resolveDocument`/`resolveView` (Verk id or source id), `settingsDestination` (account, team, workspace and default pages, each with the page's own role check), `resolveLinearShape`, `canonicalUrlForLegacy`; access only through `effective-access.ts`, and no result carries a title | B | the redirect pages, the proxy's canonical handler | none | none | any earlier release | none |
| `app/[workspaceSlug]/**` answer through `answerLinearUrl` (`lib/linear-url-pages.ts`): a signed-out visitor goes to login and back to the same URL with its query; anything the actor may not open is a 404 that says none of which; a permitted one is a 307 with the query carried, and the browser keeps the fragment (RFC 9110 §15.4) | B | the eleven Linear-shaped routes | none | none | the previous handlers (they dropped the query and resolved local ids only) | a fragment survives an HTTP redirect only; an in-app client-side navigation to a Linear-shaped URL loses it |
| Legacy `/t/…` routes behind `VERK_CANONICAL_URLS=1` (`lib/canonical-redirects.ts`, `proxy.ts`): the five deep-link shapes (`/issues/{n}`, `/projects/{id}`, `/cycles/{id}`, `/docs/{id}`, `/issues?view={id}`) answer 307 to their canonical URL, and that URL renders under its own address through an internal rewrite to the `/t/…` page; everything else under `/t/…` answers 200 as before, and only reads are touched. Off by default (ADR 0017 opt-in). The gate's verdict is applied in the wrapped handler itself, because Auth.js runs a wrapped handler even when `authorized` answered `false` | B | the proxy; ADR 0024 | none | `VERK_CANONICAL_URLS` | remove the variable: handlers redirect to `/t/…` again and no `/t/…` route redirects | `/t/…` answering 301 after one release; team-view, inbox, my-issues and settings shapes rendering under their own address |
| `lib/services/link-classification.ts` (row 7.08): `classifyLink` puts a URL in one of six classes, each with its owner and mitigation (table below); `inventoryWorkspaceLinks` counts a workspace's issue descriptions, comments and documents by class, reading the Linear sources from its manifests' `organization.urlKey` and its teams' keys | B | a settings or diagnostics surface (not built); the import's own rewriting stays `lib/import/rewrite.ts` (owner A) | none | none | any earlier release | the inventory's route and page; marking `linear-foreign` links in rendered text; rewriting non-issue Linear links at import |
| Workspace preferences (row 1.09): `WorkspacePreference` (a workspace's defaults) and `WorkspaceMemberPreference` (a member's overrides); `lib/preferences.ts` (keys, validation, resolution), `lib/services/preferences.ts`, `lib/actions/preferences.ts`; the appearance page is the member's surface, `WorkspaceDefaultsForm` on the workspace page is the admins', `AppearanceSync` in the team layout keeps the document on the resolved value | B | `app/t/[teamSlug]/settings/appearance`, `app/w/[workspaceSlug]`, `app/t/[teamSlug]/layout.tsx`, `app/t/[teamSlug]/issues/page.tsx` (default layout, grouping and order where the URL names none and no saved view applies), `lib/appearance.ts` (the resolved value travels in the `verk-appearance` cookie, which the pre-paint script reads before the browser copy) | [`20261220150000_workspace_preferences`](../prisma/migrations/20261220150000_workspace_preferences/migration.sql) | none needed: no row means the product defaults, and a browser's own appearance is adopted once as the member's overrides (`adoptBrowserPreferences`, never over a choice made on the server) | any earlier release: it ignores both tables and reads the browser copy in localStorage, which is still written as a fallback | per-team preferences; `COUNTED_TABLES` in `lib/services/backup-integrity.ts` and the backup script should list the two tables (D11) |

Contract: a URL is built with `lib/canonical-urls.ts` and resolved with
`lib/services/canonical-urls.ts`, nowhere else. A builder takes a slug, key, number or id and an
optional query (`QueryInput`: a `searchParams` object, a `URLSearchParams` or a string), returns a
path with no fragment, and `withQuery(target, query)` is the only way a query is carried onto a
target that may name parameters of its own. A resolver takes `(workspaceSlug, segmentOrKey,
userId)` and answers a plain object or `null` — `resolveTeam` → `{ id, slug, key, workspaceId,
role }`, `resolveIssue` → `{ teamSlug, number }`, `resolveProject`/`resolveCycle`/`resolveDocument`/
`resolveView` → `{ teamSlug, id, name }` (the name only to write a canonical URL with),
`settingsDestination` → `{ status: "ok", href } | { status: "forbidden" }`, `resolveLinearShape`
→ `{ status: "ok", path } | { status: "forbidden" }`. `null` and `forbidden` cover an unknown
workspace, an unknown key or id, a source id nothing maps, a team the actor is not on and a
restricted issue alike, so a caller answers 404 without saying which. A segment is read with
`idCandidates`: the whole segment when it is an id, else the id that follows the slug's first
dash. A new Linear-shaped route is a page that builds its `LinearShape` and calls
`answerLinearUrl`; a legacy route may join `legacyRoute` only together with its shape in
`CANONICAL_RENDER_KINDS`, which is what keeps a deep link from looping.

Link classes (row 7.08) — what Verk does with a URL found in a workspace's text:

| Class | Recognised by | Controlled by Verk | Owner | Mitigation and transition |
| --- | --- | --- | --- | --- |
| `verk` | this origin, or a path starting `/` | yes | Verk | Served by the app. A Linear-shaped one is answered by the handlers under `app/[workspaceSlug]` — old keys, source ids, the query kept; a `/t/…` one keeps answering, and redirects to its canonical twin once `VERK_CANONICAL_URLS=1`. |
| `linear-source` | `linear.app/{source-workspace}/…` where the workspace is one this one imported from (its manifests' `urlKey`), or an issue identifier whose key is one of its teams' keys | yes | workspace admin | Rewritten in imported text by `lib/import/rewrite.ts`; a link that still says Linear is resolved by the same handlers through `TeamKeyAlias` and the crosswalk. One that does not resolve is a 404 that reveals nothing: re-import the record or edit the link. Transition: after cutover the admin re-runs a delta import, and stale links are listed by the inventory. |
| `linear-asset` | `uploads.linear.app`, `cdn.linear.app` | at import only | workspace admin | Only the import fetches it (API key, Linear's upload host alone) and serves the file through `/api/files/…`. A raw URL left in text is an attachment this workspace does not have: re-run the import's file step or re-upload. Transition: none — a signed Linear URL expires on its own. |
| `linear-foreign` | any other `linear.app` URL: another workspace, or Linear's own docs and changelog | no | the author | Left untouched; rendered as an external link in a new tab with `rel="noopener noreferrer"`, and to be marked as leaving this workspace (D-surface pending). Nothing here resolves it. Transition: an inventory count per workspace tells an admin how many remain; each is the author's to keep or replace. |
| `external` | any other absolute `http(s)` URL | no | the author | Rendered as external, never rewritten. The author maintains it. |
| `other` | `javascript:`, `data:`, `mailto:`, `tel:`, or not a URL | — | — | An unsafe scheme is not rendered as a link; mail and phone links are left to the reader's handler. |

No unit test of the builders, the resolvers, the proxy handler, the classifier or the
preference service is written. That is verification work and belongs to the final phase.

## Iterations

Each iteration is a testable increment with its paths and its unresolved behaviour. Test
*execution* against the reference, and every comparison and measurement, belongs to the final
phase; what an iteration records is what was built and what it could not settle.

### Iteration 1 — from 2026-12-20

**Scope.** D01 in full, the schema half of D06, and the start of D04 and the rest of D06.

- **Task list from the register.** `scripts/remaining-tasks.mts` renders
  [linear-remaining-tasks.md](linear-remaining-tasks.md) from the register and is the only way to
  change the register's execution columns; `tests/unit/remaining-tasks.test.ts` keeps the
  register, the tracker and the task list in agreement.
- **Decisions.** ADR 0026 and ADR 0027, and every document that stated the old ones.
- **Working tree.** The in-place edit of a committed migration became a forward migration; the one
  pre-existing type error (`lib/import/linear-reactions.ts`) is fixed at its cause.
- **Project statuses.** Schema, migration and the service contract above.

**Unresolved.** Everything listed as unimplemented above. No reference comparison, rehearsal or
measurement has been run; none is claimed.
