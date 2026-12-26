# Verk · Remaining Linear replacement work

20 December 2026 · Execution plan for the shared repository · Self-hosted first

**Start with D01, D04 and the unfinished custom project status path in D06.** Secure the data and authorization model before adding more consumers. Work through all development packages, including the native clients, before starting the final test and verification phase. Production stays on its current writer until the release decision.

[Filter the 495-row work register](linear-remaining-work.csv) · [Source checklist](linear-task-list.md) · [Product scope and decisions](linear-master-plan.md) · [Feature comparisons](linear-parity-matrix.md)

## What remains

The source checklist has **541 rows**. It records 46 done, 274 partial, 211 open and 10 blocked. The register assigns the **495 unresolved rows** exactly once. These are tracker entries, not 495 independent pieces of missing code. The counts measure recorded evidence. They cannot tell us a development percentage or a delivery date.

| Allocation | Rows | Effort in engineer-weeks | Main result |
|---|---:|---:|---|
| [D01–D06](#d01) · Foundation and immediate gaps | 35 | 13–24 | Safe identity, workflow and project status model |
| [D07–D12](#d07) · Migration, recovery and URLs | 57 | 19–35 | Resumable graph transfer, reconciliation and durable links |
| [D13–D20](#d13) · API foundation and daily work | 87 | 24–43 | Issue, view, keyboard, offline, inbox, triage and cycle flows |
| [D21–D27](#d21) · Planning and business features | 60 | 21–38 | Portfolio through automation execution |
| [D28–D33](#d28) · Consumers and integrations | 52 | 22–43 | Compatible APIs, administration, events and connectors |
| [D34–D39](#d34) · Asks, Reviews and AI | 57 | 21–39 | Requester and developer workflows with human controls |
| [D40–D45](#d40) · Installed clients, operations and handoff | 59 | 20–37 | Desktop, mobile, scale, recovery and complete interfaces |
| [V01–V05](#v01) · Final verification and rehearsals | 85 | 12–23 | Evidence across all 20 acceptance scenarios |
| [R01](#r01) · Production transition | 3 | 1–2 | Approved single-writer switch and stabilization |
| **Total** | **495** | **153–284** | **45 development packages, 5 verification packages, 1 transition** |

The development allocation includes contract and decision work, production controls and instrumentation. Some rows need work in two phases. For example, D44 builds the freeze and replay controls, V05 rehearses them and R01 operates them. Each row has one primary package plus a later evidence destination. The original checklist governs proof and its 46 completed rows remain protected constraints.

**Estimation assumptions.** These are preliminary planning allowances based on the scope of each package, with no measured team velocity. Development alone totals 140–259 engineer-weeks. Two fully available engineers would supply that capacity in roughly 70–130 weeks at perfect utilization. Sequencing, existing implementations, shared work, external access, fixes and release reviews change elapsed time. Do not promise a finish date from this division. The 30-day stabilization period is elapsed time outside the effort figures. Re-estimate every two iterations from the work actually retired and split any package over four engineer-weeks into smaller vertical changes.

## How to run the work

**A** owns platform, migration, data, provider and worker contracts. **B** owns interaction, accessibility, product workflows and installed clients. **A+B** means shared accountability with one named implementer per change. These roles follow the two-engineer assumption in the master plan. Work on one main change per person at a time. Keep shared edits to Prisma, the event registry and GraphQL root under a single integrator per change.

1. **First iteration, two weeks.** A inventories the interrupted schema and migrations, fixes the shared access contract and drafts the project status mapping. B inventories existing status consumers, records the status picker and archive flows and prepares approved reference inputs. Together close the two superseding decisions and assign ownership of local edits. Begin only the independent work if source access is pending.
2. **Second iteration.** A implements status and workflow state resolution, including legacy category fallback and source IDs. B connects admin, project editor, directory, import exceptions and accessible loading and error states against those contracts. Start D07 and D12 as the shared interfaces settle. Carry unfinished scope forward explicitly.
3. **Migration and daily work.** A follows D07 → D08 → D10 → D11. B follows D09 → D12 → D14 → D15. Start D13 as soon as the principal and consumer inventory are available. D16–D27 consume those services. A package number is a sorting key. Its dependencies determine when the work is ready.
4. **Finish every consumer.** Build the base profiles in D28–D30 and extend them again with D34–D39. D29 supplies the registration interface first. D35 and D39 supply late handlers. D45 closes the inventory, avoiding a circular dependency. Start D40 after the shared mobile and offline contracts settle. D43 and D44 can proceed alongside later UI work.
5. **Stop feature work at D45.** Only then start V01, run V02, V03 and V04 in their isolated environments, then V05. Correct failed behavior and repeat affected final gates. R01 requires explicit operational approval. There is no early web-only cutover in this plan.

### Priority and ownership rules

- **P0** covers integrity, migration, daily use, permissions, recovery, required contracts and every workflow or connector currently in use. Missing active use data is a blocker for claiming compatibility.
- **P1** covers remaining business, integration and extended product capabilities. **P2** covers the rest of the catalog, optional intelligence and installed-client expansion. Priority changes sequencing only. All remain in scope for full replacement.
- A user-facing capability is code-complete when persistence, authorization, service logic, all required callers, recovery paths and deployment configuration are implemented. Record the actual paths, unresolved decisions and changeset separately from the original status. A row becomes `done` only after its named proof is recorded in the last phase.
- Each fortnight report three separate figures with stable denominators. Report development rows implemented out of 407, source rows with accepted proof out of 541, and remaining release blockers by severity. Keep unassessed work explicit. Never award fractional credit to every partial row.
- The work register keeps the original status, owner, proof, row number, constraints and an editable execution state. Filter by package and then by dependency. Use the action with the source requirement and package result. The package effort is counted once, never once per row.

## Current code that changes the starting point

| Starting point | Remaining decision or change |
|---|---|
| [Delivery and customer migration](../prisma/migrations/20261219170000_delivery_customers/migration.sql) and [Prisma schema](../prisma/schema.prisma) | Treat the migration as unapplied until deployment history is known. If any target has applied a version, append a forward migration. Preserve old nullable references and make backfills repeatable. |
| [Project service](../lib/services/projects.ts) and [project picker](../components/project-initiative-picker.tsx) | Several initiative links and contributor editing now have code. Finish secondary-link filtering, derived counts and transition invariants. The custom status interruption left schema work ahead of the service and UI. |
| [Initiative updates](../lib/services/initiative-updates.ts) and [planning subscriptions](../lib/services/planning-subscriptions.ts) | Reuse update history, snapshot and reminder machinery. Complete permission-sensitive distribution, timing, feed and diff behavior. |
| [Customer requests](../lib/services/customer-requests.ts) and [demand](../lib/demand.ts) | Extend the current contact, request, progress-link and demand paths. Resolve external identity, correction and revocation semantics. |
| [Release service](../lib/services/releases.ts) and [delivery adapter](../lib/services/linear-delivery.ts) | Extend current ownership, pipeline, note, scheduling and provider code. Keep provider delivery mapping opt-in. |
| [Import runs](../lib/services/import-run.ts) and [export jobs](../lib/services/linear-export-jobs.ts) | Existing exception, checkpoint, resume and export-part code is a starting point. Focus on graph-wide deltas, permissions, manifest completeness and crash recovery. |
| [GraphQL](../lib/services/linear-api.ts), [MCP](../lib/services/linear-tools.ts) and [webhooks](../lib/webhook-envelope.ts) | Existing adapters cover parts of rows still marked open. Compare operations at field and effect level. Reserve compatibility claims for the final contract evidence. |
| [Asks](../lib/services/asks.ts) and [agent claims](../lib/services/agent-claims.ts) | Preserve the public intake and lease primitives. Requester portals, provider-backed reviews, isolated execution and native clients still require dedicated packages. |

These observations identify source entry points. They do not establish that the code compiles, runs, is deployed or meets the Linear reference. A private comparison against the live workspace has not been performed for this plan.

## External inputs and blocked work

| Recorded rows | Owner and required input | Work that remains possible |
|---|---|---|
| 0.01–0.03 | A+B · approved access to the exact source and target, sanitized settings and reference captures | Model permissions, use the pinned schema, and draft flows against clearly labeled assumptions. Avoid guessing the active workspace. |
| 0.06–0.07 | A · tool discovery and administrator inventory of real clients, active providers and operation traces | Implement adapters and a versioned inventory. Keep unsupported and unobserved operations visible. |
| 0.18–0.19 | A · read-only source credential and the approved inventory | Build permission-aware preflight and canary support. Execute in V01. |
| 4.48 and G.03 | B · shortcut, theme and device captures from 0.02–0.03 | Implement the keymap registry and capture metadata. Compare and update parity evidence in V03 and V05. |
| 10.26 | A+B · platform accounts, certificates, signing and distribution approval | Build native host and signing configuration. Keep private material outside source control. Sign and qualify in V04. |

The ten rows reflect recorded dependencies, not a claim that credentials are currently absent. The original external audit checklist also needs a named custodian for R.14. Keep its original IDs and protected content outside Git. The recorded 81-tool baseline must be reconciled with authorized discovery. Final browser inspection requires Chrome DevTools MCP. If still absent after configuration, restart Codex or start a new thread at that stage.

## Engineering rules for every development package

- Extend the self-hosted Verk app using shared services. Use the captured Linear terms, hotkeys, wire shapes and business rules. Keep familiar Verk tools available behind their existing controls. Record every behavior difference, its consumer impact and its owner.
- Apply additive schema changes, explicit old-client defaults, resumable data backfills and reversible feature controls. Never seed the application database. Use private object storage and authorized routes for every byte. The local origin remains `http://localhost:23817`.
- Resolve fresh membership and credential ceilings for every read and write. Apply visibility before pagination, grouping, counts, export and search. Reauthorize queued actions, cached results and delayed deliveries. Link previews and analytics must not reveal hidden records.
- Keep UI issue writes in the IndexedDB outbox. Retain optimistic revisions, one automatic move rebase, manual conflict parking and additive comments and labels. Never add business keys to a status-and-order reorder payload.
- Record events in the mutation transaction. Dispatch isolated handlers after commit, with synchronous issue automations last. Use idempotency keys, scheduled retries, cancellation and structured logs. A replay cannot trigger normal external effects.
- For each workflow specify actor, entry point, required fields, transitions, returned data, errors, focus, empty state, recovery and side effects. Keep keyboard, touch, both themes and accessibility in the implementation. Defer comparison, tests, drills and performance measurements to V01–V05.

## Development packages

Each package gives the existing starting points or proposed modules, changes to implement, and a concrete outcome. Tracker ranges below omit rows already recorded done. Dependencies refer to prerequisites for the dependent behavior, so work with available inputs can begin earlier.

## 01 · Foundation and immediate gaps

<a id="d01"></a>

### D01 · Working tree and decisions

**P0 · A+B · 1–2 engineer-weeks**

Starts immediately

[Tracker](linear-task-list.md#L786) Q.01–Q.02, G.04–G.05, G.07 (5 rows)

Preserve local work. Separate the shared schema, service, adapter and client changes by dependency. Write the decisions superseding PWA-only and the old scope exclusions. Assign the service contracts and implementation boundaries to A and B. Keep existing deployment behavior until enabled.

**Outcome** — Each change has an owner, dependent consumers, forward migration, feature control and compatible rollback version. Record unimplemented cases explicitly.

*Starting points* — `docs/decisions`, `prisma/migrations`, `lib/services`

<a id="d02"></a>

### D02 · Reference and consumer inventory

**P0 · A+B · 1–3 engineer-weeks**

Depends on [D01](#d01)

[Tracker](linear-task-list.md#L63) 0.01–0.04, 0.06–0.08, 0.11 (8 rows)

Use the existing schema pin. Record the SDK version, MCP names and exact input/output shapes, roles, settings, keymaps, themes, active clients and provider operations. Collect authorized reference inputs only. Track terms, user intent, expected result, errors and side effects. Redact the RUP fixture and store private artifacts outside Git.

**Outcome** — Every observed operation has a version, calling client, owning work package and compatibility decision. Missing access leaves an explicit unknown. It need not stop work against pinned inputs.

*Starting points* — `tests/fixtures/linear`, `lib/import/linear-documents.ts`, `lib/mcp`, `sdk`

<a id="d03"></a>

### D03 · Deployable environments and controls

**P0 · A · 2–3 engineer-weeks**

Depends on [D01](#d01)

[Tracker](linear-task-list.md#L71) 0.09–0.10, R.01–R.02 (4 rows)

Separate dev, integration, staging and production secrets, storage, queues, OAuth callbacks and provider endpoints. Add per-workspace release flags and a switch to stop outbound effects. Record schema and configuration revisions. Implement the baseline counters now and collect measurements in V04.

**Outcome** — An operator can isolate a shadow import, pause a worker class, disable deliveries and return to a compatible binary without deleting new columns or records.

*Starting points* — `compose.yaml`, `docker`, `prisma/migrations`, `lib/services/maintenance.ts`

<a id="d04"></a>

### D04 · Effective access and workspace identity

**P0 · A · 4–7 engineer-weeks**

Depends on [D01](#d01)

[Tracker](linear-task-list.md#L93) 1.01–1.02, 1.04–1.06, 7.11–7.12 (7 rows)

Centralize the intersection of workspace, team and private or nested team membership, guest projects, restricted readers, credential ceiling and service-account scopes. Reconcile owner and contributor access. Apply it to search, counts, files, exports, cached objects, notifications, subscriptions and background work. Model workspace and team label visibility.

**Outcome** — One policy resolves the actor and readable resource set for every entry point. Membership removal invalidates credentials and cached grants. Neither a contributor nor a guest inherits the owner's broader scope.

*Starting points* — `lib/services/workspace-access.ts`, `guest-scope.ts`, `lib/api-auth.ts`, `lib/mcp/context.ts`

<a id="d05"></a>

### D05 · Workflow and recovery semantics

**P0 · A · 3–5 engineer-weeks**

Depends on [D04](#d04)

[Tracker](linear-task-list.md#L100) 1.08, 1.10–1.17, 1.21 (10 rows)

Keep workflow identity separate from coarse status. Carry the default state, Triage enablement, ordered custom columns, Duplicate target and completion/reopen history through edit, move, import and sync. Finish restore semantics for missing users, files, children, reminders, releases and detached customer requests.

**Outcome** — A transition has one canonical state, history interval and revision. Restore preserves relationships still valid today, reports conflicts and never reinstates revoked sharing or resets newer edits.

*Starting points* — `lib/services/issues.ts`, `issue-lifecycle.ts`, `import-states.ts`, `lib/offline`

<a id="d06"></a>

### D06 · Project statuses and interrupted schema work

**P0 · A+B · 2–4 engineer-weeks**

Depends on [D01](#d01) [D04](#d04)

[Tracker](linear-task-list.md#L424) 5.31 (1 row)

Finish the existing ProjectState model. Add workspace administration, ordering, descriptions, archive and reassignment. Extend source selections beyond name and type. Map source status IDs durably. Resolve statusId transactionally into the coarse category. Preserve paused and indefinite states, handle legacy null IDs and reject cross-workspace references.

**Outcome** — Project create, edit, list, directory filter, roadmap, analytics, REST, GraphQL and MCP expose the same status. Older category-only clients cannot silently drop a custom state. Archive requires a replacement for active assignments.

*Starting points* — `prisma/schema.prisma`, `lib/services/projects.ts`, `lib/import/linear-pages.ts`, `lib/import/linear-documents.ts`, `lib/services/import-objects.ts`

## 02 · Migration, recovery and URLs

<a id="d07"></a>

### D07 · Identity resolution and migration state

**P0 · A · 3–6 engineer-weeks**

Depends on [D03](#d03) [D04](#d04) [D05](#d05)

[Tracker](linear-task-list.md#L137) 1.28–1.31, 2.02–2.06, 2.16–2.17, 2.30–2.31 (13 rows)

Extend preflight to every collection, capability and permission. Produce one versioned manifest per source workspace, target, team and type. Finish the unmapped author UI and exception actions. Persist alias history, map by source system, workspace, type and immutable ID. Distinguish imported, reconciled and approved states.

**Outcome** — An unresolved identity can remain attributed without an invitation, account or grant. Every import stage reports counts, cursor, exceptions, ownership and next operation. Approval cannot be inferred from job completion.

*Starting points* — `lib/services/import-run.ts`, `import-inventory.ts`, `import-states.ts`, `import-preferences.ts`

<a id="d08"></a>

### D08 · Object graph, history and child recovery

**P0 · A · 5–8 engineer-weeks**

Depends on [D06](#d06) [D07](#d07)

[Tracker](linear-task-list.md#L165) 2.07–2.10, 2.19–2.28 (14 rows)

Import settings, cycles, states, initiatives, projects, views, templates and automations where available. Preserve archived records, threads, reactions, subscribers, state history and dependencies. Resolve edges after both endpoints exist. Extend independent child cursors, complexity budgets, scheduled retry and cancellation to all collections.

**Outcome** — A committed child and its mapping advance together. Resume starts at the uncommitted child. Unsupported edges, authors and emoji remain individually recoverable. Replay suppresses notification, integration and automation effects.

*Starting points* — `lib/import/linear-pages.ts`, `lib/services/import-objects.ts`, `import-write.ts`, `import-run.ts`

<a id="d09"></a>

### D09 · Files, rich content and links

**P0 · B · 2–4 engineer-weeks**

Depends on [D04](#d04) [D07](#d07)

[Tracker](linear-task-list.md#L169) 2.11–2.12, 2.32–2.37 (8 rows)

Cover issue, comment, project and document attachments, inline assets and source-only links. Resolve URLs only through proven mappings. Bound downloads and retries, store type, bytes, digest, provenance and owning record. Keep HTML or Markdown fragments and third-party links intact.

**Outcome** — Each source occurrence maps to an authorized durable object or an explicit retryable exception. A host change never broadens access or silently discards content.

*Starting points* — `lib/import/linear-files.ts`, `lib/object-storage`, `app/api/files`, `lib/services/linear-urls.ts`

<a id="d10"></a>

### D10 · Incremental migration and reconciliation

**P0 · A · 4–7 engineer-weeks**

Depends on [D08](#d08) [D09](#d09)

[Tracker](linear-task-list.md#L171) 2.13–2.14, 2.29 (3 rows)

Replace whole-team delta scans where supported with overlapping per-stream watermarks, stable tie-breakers, duplicate suppression and tombstone or inventory reconciliation. Compare every object, edge, permission and blob with the manifest. Distinguish deletion, loss of visibility, move, archive and conflict. Provide admin decisions for divergent local edits.

**Outcome** — Checkpoints advance only after durable child work. Each changed item has a disposition. A blind spot, missing page or unresolved critical mismatch blocks approval. Reconciliation is production functionality, its execution belongs to V02.

*Starting points* — `lib/services/import-run.ts`, `import-inventory.ts`, `import-write.ts`

<a id="d11"></a>

### D11 · Export, backup and restore tooling

**P0 · A · 3–6 engineer-weeks**

Depends on [D03](#d03) [D07](#d07) [D09](#d09)

[Tracker](linear-task-list.md#L211) 2.38–2.40, 7.20–7.22, 11.06–11.08 (9 rows)

Finish existing export jobs with bounded parts, resume, project and document assets, manifest checksums, expiry and private delivery. Keep interoperable CSV and Markdown separate from complete database, blob, mappings, configuration and secret-reference backups. Build ordered restore and integrity reporting.

**Outcome** — Operators can request, cancel, resume, download and expire an export and restore a consistent point in time to an isolated target. Retention respects recovery holds and active references.

*Starting points* — `lib/services/linear-export.ts`, `linear-export-jobs.ts`, `scripts/backup-database.mts`, `lib/object-storage`

<a id="d12"></a>

### D12 · Canonical navigation and workspace preferences

**P0 · B · 2–4 engineer-weeks**

Depends on [D04](#d04)

[Tracker](linear-task-list.md#L101) 1.09, 7.01–7.08, 7.25 (10 rows)

Use shared builders and resolvers for issue, team queue, inbox, personal tabs, project, cycle, view, document and settings URLs. Resolve old keys, source UUIDs and slug IDs. Preserve fragments, query, navigation state and legacy Verk links. Rewrite controlled references to Linear-owned domains. Inventory external links that cannot redirect.

**Outcome** — A permitted user reaches the same resource from search, notification, deep link or old alias. Unauthorized and missing destinations do not reveal titles. Uncontrolled external URLs have an explicit owner and transition path.

*Starting points* — `lib/services/linear-urls.ts`, `proxy.ts`, `app/t`, `app/w`

## 03 · API foundation and daily work

<a id="d13"></a>

### D13 · Credentials and API foundations

**P0 · A · 3–5 engineer-weeks**

Depends on [D02](#d02) [D04](#d04)

[Tracker](linear-task-list.md#L227) 3.01, 3.04–3.05, 3.13–3.14, 7.15–7.16 (7 rows)

Preserve native Verk APIs alongside the compatibility endpoint. Finish workspace OAuth grants, rotation, revocation, actor attribution, user and organization discovery. Standardize pagination, nulls, dates, filters, ordering, rate limits and typed errors. Reject unsupported operations explicitly.

**Outcome** — A supported consumer can target the interface with an endpoint and credential change. An unsupported operation is distinguishable from an empty result. Authorization is recomputed on every request.

*Starting points* — `lib/graphql/linear`, `lib/graphql/schema.ts`, `lib/services/linear-api.ts`, `workspace-api-keys.ts`, `oauth.ts`

<a id="d14"></a>

### D14 · Issue composer and offline writes

**P0 · B · 4–7 engineer-weeks**

Depends on [D04](#d04) [D05](#d05) [D09](#d09)

[Tracker](linear-task-list.md#L299) 4.01–4.10, 4.12, 4.27 (12 rows)

Use one composer for team and template selection, inherited fields, label groups, parent, project, cycle, milestone, rich description, paste, attachments and create-more. Persist per-context drafts. Queue dependent parent, attachment and schedule operations with local-ID resolution, resumable upload and visible failures.

**Outcome** — Create, close, resume, submit and create-more preserve the intended fields. Reconnect resolves temporary IDs once. Tracked writes retain baseRevision, additive actions and queued retry behavior.

*Starting points* — `components`, `lib/offline`, `lib/services/issues.ts`, `issue-template-labels.ts`

<a id="d15"></a>

### D15 · Issue detail and lifecycle actions

**P0 · B · 3–6 engineer-weeks**

Depends on [D05](#d05) [D12](#d12) [D14](#d14)

[Tracker](linear-task-list.md#L316) 4.13–4.26 (14 rows)

Unify discussion and activity in ordered pages with threads, reactions, mentions, subscribers, revisions and safe previews. Keep previous and next aligned with the originating view. Complete cross-team moves, conversion, duplicate and restore actions, parentage, dependencies, Git links and copy formats.

**Outcome** — A move remaps team-specific fields or asks for a resolution, preserves source aliases and invalidates old access. Back, forward, selection and focus return to the originating list.

*Starting points* — `lib/services/issues.ts`, `comments.ts`, `relations.ts`, `sub-issues.ts`, `attachments.ts`, `components`

<a id="d16"></a>

### D16 · Filters, saved views and search

**P0 · A+B · 4–6 engineer-weeks**

Depends on [D04](#d04) [D05](#d05) [D12](#d12)

[Tracker](linear-task-list.md#L145) 1.36, 4.31–4.40, 5.12 (12 rows)

Version the filter tree and display settings. Use one evaluator for nested conditions, operators, dates, customer impact, grouping, subgroups, swimlanes, completed windows, hidden properties, empty groups and defaults. Persist per-tab personal choices and team or shared views. Make source view conversion report every unsupported predicate.

**Outcome** — Shared links, imported filters, API queries, tables, timelines and boards act on the same authorized set. Personal overrides do not mutate team defaults. Updating a view preserves unrelated preferences.

*Starting points* — `lib/services/views.ts`, `search.ts`, `search-index.ts`, `my-issues.ts`, `lib/import/linear-view.ts`

<a id="d17"></a>

### D17 · Large collections, keyboard and accessibility

**P0 · B · 4–7 engineer-weeks**

Depends on [D12](#d12) [D14](#d14) [D15](#d15) [D16](#d16)

[Tracker](linear-task-list.md#L336) 4.28–4.30, 4.41–4.47, 7.26–7.32 (17 rows)

Finish virtualized ranges, stable selection, bulk action outcomes, contextual menus, keyboard pickup and movement. Reconcile Classic and Linear maps, chords, shortcut help and focus traps. Apply compact density, accessible popovers, themes, mobile layouts and loading, permission, offline and error states across every new screen.

**Outcome** — Commands work from one registry with context and editable-field guards. Keep Classic M, Escape, bounded drops, no-op self-drop, workflow-keyed columns, columnKey outside the reorder payload and focus after virtualization.

*Starting points* — `components/board-view.tsx`, `lib/shortcuts`, `lib/offline`, `styles/globals.css`

<a id="d18"></a>

### D18 · Personal work, inbox and delivery

**P0 · B · 2–4 engineer-weeks**

Depends on [D04](#d04) [D12](#d12) [D14](#d14)

[Tracker](linear-task-list.md#L374) 5.01–5.03, 5.05–5.10 (9 rows)

Finish priority criteria, grouping across page boundaries, snooze wake jobs, read and archive state, mentions, assignment and subscriptions. Extend contextual issue edits through the outbox. Respect per-user email, browser and device preferences and access changes.

**Outcome** — Unread totals, groups, tabs, keyboard actions and destinations agree across surfaces. Delayed work rechecks recipient permissions, mute state and deduplication before delivery.

*Starting points* — `lib/services/notifications.ts`, `linear-notifications.ts`, `issue-schedules.ts`, `my-issues.ts`, `components/inbox-feed.tsx`

<a id="d19"></a>

### D19 · Triage and service levels

**P0 · A+B · 2–4 engineer-weeks**

Depends on [D05](#d05) [D18](#d18)

[Tracker](linear-task-list.md#L396) 5.13–5.19 (7 rows)

Implement ownership rotation and overrides, rule order, routing, accept, decline, duplicate, snooze, required fields, activity-based reactivation and SLA escalation. Specify clock, timezone, pauses, cancellation and reopening. Feed all intake channels through the same transition service.

**Outcome** — A request enters exactly one permitted queue. Turning Triage off leaves Backlog intact. Wake and escalation are idempotent, auditable and independent of the optional AI adapter.

*Starting points* — `lib/services/triage-rules.ts`, `status-rules.ts`, `issues.ts`, `issue-event-handlers.ts`

<a id="d20"></a>

### D20 · Cycle planning and history

**P0 · A · 2–4 engineer-weeks**

Depends on [D05](#d05) [D18](#d18)

[Tracker](linear-task-list.md#L409) 5.21–5.29 (9 rows)

Complete timezone and weekday scheduling, upcoming cycles, cooldown, pauses, exceptional dates, capacity and automatic assignment. Preserve historical scope additions, removals, estimates and completion intervals. Record rollover decisions at the source cycle boundary.

**Outcome** — A retried or delayed advance carries each eligible issue at most once. Burndown and workload reconcile to the historical scope, even after later issue edits.

*Starting points* — `lib/services/cycles.ts`, `cycle-analytics.ts`, `planning.ts`, `maintenance.ts`

## 04 · Planning and business features

<a id="d21"></a>

### D21 · Portfolio and progress

**P0 · A+B · 4–6 engineer-weeks**

Depends on [D04](#d04) [D06](#d06) [D12](#d12) [D16](#d16)

[Tracker](linear-task-list.md#L99) 1.07, 5.30, 5.32–5.39 (10 rows)

Finish the multi-initiative picker and directory across all links. Reconcile legacy primary links, team unlink rules and private projects. Complete milestone editing, dependency cycles, timeline moves, nested rollups and snapshot diffs. Define issue-count versus estimate progress, exclusions, empty denominators and health precedence.

**Outcome** — One project contributes once per rollup, including shared descendants. Primary and secondary links survive old clients. Archiving an update restores the preceding health without exposing a hidden project or snapshot.

*Starting points* — `lib/services/projects.ts`, `project-dependencies.ts`, `initiative-updates.ts`, `linear-portfolio.ts`, `timeline.ts`, `roadmap.ts`

<a id="d22"></a>

### D22 · Update reminders and Pulse

**P0 · B · 1–3 engineer-weeks**

Depends on [D18](#d18) [D21](#d21)

[Tracker](linear-task-list.md#L433) 5.40–5.41 (2 rows)

Finish inbox following and reminder controls, workspace time conventions, per-period suppression and actionable destinations. Add the subscription feed and digest with author, health change and authorized project summaries. Route edits, archive and restore without republishing old updates.

**Outcome** — Unsubscribe and role changes take effect on delayed work. A missed maintenance interval cannot cause a burst. Feed and recap delivery use one event identity per recipient.

*Starting points* — `lib/services/planning-subscriptions.ts`, `maintenance.ts`, `issue-event-handlers.ts`, `components/planning-update-preferences.tsx`

<a id="d23"></a>

### D23 · Documents and collaborative knowledge

**P0 · B · 5–8 engineer-weeks**

Depends on [D04](#d04) [D09](#d09) [D12](#d12) [D14](#d14)

[Tracker](linear-task-list.md#L440) 5.42–5.51 (10 rows)

Unify the standard document path with personal, team, workspace, project and initiative ownership. Add hierarchy moves, inherited grants, comments and anchors, collaborative reconnect, version restoration, templates, embeds, cross-references, export and print. Keep advanced governance behind controls.

**Outcome** — Rich text round-trips through the supported formats. Moving or restoring a page re-evaluates access. Revocation closes active sessions and file access. The standard editor remains usable without advanced knowledge features.

*Starting points* — `lib/knowledge`, `lib/services/knowledge-pages.ts`, `knowledge-grants.ts`, `knowledge-export.ts`, `surface.ts`, `app/t`

<a id="d24"></a>

### D24 · Customer accounts, demand and communication

**P1 · A+B · 2–4 engineer-weeks**

Depends on [D04](#d04) [D09](#d09) [D16](#d16) [D21](#d21)

[Tracker](linear-task-list.md#L462) 6.01–6.07 (7 rows)

Complete multi-domain identity, contacts, external references, ownership, status and tier mapping across clients and intake. Reconcile request priority, history, issue and project links, grouped demand and ARR deduplication. Add explicit publish, correction, removal, expiry, rotation and audit controls. Keep private notes off public routes.

**Outcome** — A member sees only authorized demand. One account contributes revenue once per group. Existing links cannot reveal internal messages, unpublished changes or files. Deletion or archive revokes sharing and restoration needs explicit resharing.

*Starting points* — `lib/services/customer-requests.ts`, `linear-customers.ts`, `lib/demand.ts`, `app/customer-progress`, `app/t/[teamSlug]/customers`

<a id="d25"></a>

### D25 · Release lifecycle and deployment events

**P1 · A+B · 2–5 engineer-weeks**

Depends on [D04](#d04) [D05](#d05) [D09](#d09) [D21](#d21)

[Tracker](linear-task-list.md#L474) 6.08–6.15 (8 rows)

Complete typed stage configuration, owner defaults, dates, revisions and pipeline-specific release identity. Cover late, repeated and out-of-order deployments, commit association and attribution. Finish scheduled creation, continuous ranges, precise note edits, completion, reversal, history and rollover with no next release.

**Outcome** — A provider delivery changes the intended environment only. Retries cannot multiply releases, issue links or notes. Completion never publishes restricted titles. A deployment event records an external result and cannot initiate a deployment.

*Starting points* — `lib/services/releases.ts`, `linear-delivery.ts`, `git-status.ts`, `maintenance.ts`, `app/api/github`, `app/api/gitlab`

<a id="d26"></a>

### D26 · Metric definitions and dashboards

**P1 · A+B · 4–7 engineer-weeks**

Depends on [D16](#d16) [D19](#d19) [D20](#d20) [D21](#d21) [D24](#d24)

[Tracker](linear-task-list.md#L487) 6.16–6.28 (13 rows)

Create a versioned metric registry for lead and cycle time, throughput, workload, estimates, SLA, progress and demand. Define timezone, start and stop events, reopened intervals, exclusions and distinct keys. Support interactive drill-down, custom metrics, saved reports, sharing, snapshots and scheduled delivery.

**Outcome** — Each number has a definition and a scoped underlying set. Historical snapshots remain reproducible. Recompute sharing permissions at delivery and expose stale or partial data.

*Starting points* — `lib/services/analytics.ts`, `dashboards.ts`, `insights.ts`, `insight-reports.ts`, `flow-report.ts`

<a id="d27"></a>

### D27 · Automation execution

**P1 · A · 3–5 engineer-weeks**

Depends on [D05](#d05) [D18](#d18) [D19](#d19) [D20](#d20) [D21](#d21)

[Tracker](linear-task-list.md#L505) 6.29–6.38 (10 rows)

Unify manual, scheduled and event triggers, nested predicates, priorities, transition actions, notification actions, integration actions and execution history. Store rule versions, causal IDs, dedupe keys and retry state. Provide a side-effect-free dry-run mode and loop bounds.

**Outcome** — Synchronous issue automations still run last and callers receive their final row. Duplicate delivery cannot repeat a business action. Failed external actions retry independently with redacted diagnostics.

*Starting points* — `lib/services/automations.ts`, `event-handlers.ts`, `issue-event-handlers.ts`, `jobs.ts`

## 05 · Consumers and integrations

<a id="d28"></a>

### D28 · GraphQL and client operation coverage

**P0 · A · 5–9 engineer-weeks**

Depends on [D13](#d13) [D15](#d15) [D16](#d16) [D18](#d18) [D20](#d20) [D21](#d21) [D23](#d23) [D24](#d24) [D25](#d25)

[Tracker](linear-task-list.md#L232) 3.06–3.12 (7 rows)

Finish the operation inventory by consumer, including joins, filters, archived state, batch writes, mutation results, subscriptions and sync identifiers. Complete document, issue, notification, project, customer, release and view operations. Use actual durable IDs and client-visible errors. Keep schemas separate when a field name has different query and mutation meanings.

**Outcome** — Each supported document has its selections, input mapping, service operation, authorization and payload implemented. Each unsupported field or behavior is explicitly tracked and blocks any consumer that needs it.

*Starting points* — `lib/graphql/linear/schema.ts`, `lib/graphql/linear/filters.ts`, `lib/services/linear-api.ts`, `linear-portfolio.ts`, `linear-customers.ts`, `linear-delivery.ts`

<a id="d29"></a>

### D29 · MCP compatibility profile

**P0 · A · 3–6 engineer-weeks**

Depends on [D13](#d13) [D15](#d15) [D16](#d16) [D18](#d18) [D21](#d21) [D23](#d23) [D24](#d24) [D25](#d25)

[Tracker](linear-task-list.md#L255) 3.19, 3.21–3.37 (18 rows)

Map each tool in the recorded catalog to its exact schema, annotations, scope and service call. Complete human identifiers, ambiguity handling, additive versus replacement labels, threaded edits, uploads, content patches, templates, views and sharing. Reserve review and agent bindings for D35 and D39. Keep native Verk tools available.

**Outcome** — A client can discover and invoke the supported names with equivalent structured results and errors. Read-only callers cannot mutate. Unknown or ambiguous references never select the first candidate. Closure requires D35 and D39.

*Starting points* — `lib/mcp/server.ts`, `lib/mcp/tools/linear.ts`, `lib/mcp/output-schemas.ts`, `lib/services/linear-tools.ts`

<a id="d30"></a>

### D30 · Reliable outbound events

**P0 · A · 2–4 engineer-weeks**

Depends on [D03](#d03) [D04](#d04) [D13](#d13) [D27](#d27)

[Tracker](linear-task-list.md#L279) 3.38, 3.40–3.42, 3.44–3.45 (6 rows)

Cover resource-specific event names, native and Linear formats, actors, organization and webhook metadata, previous values, signatures, replay identities, secret rotation, retry schedules and redelivery diagnostics. Reconcile automatic and manual release notes, customer and portfolio events. Preserve opt-in subscriptions.

**Outcome** — An authorized consumer can deduplicate one logical event across retries. Filter recipients before serialization. No guest-invisible body, token, storage address or privileged snapshot leaks through payloads or logs.

*Starting points* — `lib/webhook-envelope.ts`, `lib/services/webhooks.ts`, `webhook-body.ts`, `issue-event-handlers.ts`

<a id="d31"></a>

### D31 · Administration and operations UI

**P0 · B · 3–6 engineer-weeks**

Depends on [D03](#d03) [D04](#d04) [D11](#d11) [D13](#d13) [D30](#d30)

[Tracker](linear-task-list.md#L550) 7.09–7.10, 7.13–7.14, 7.17–7.19, 7.23–7.24 (9 rows)

Complete organization and team settings, invites, approval, domains, session and device controls, SAML, SCIM, audit export and security policies. Surface job lag, import failures, delivery failures, integration diagnostics and credential health without secret values.

**Outcome** — Admin actions use fresh roles and generate audit events. Deprovisioning closes outstanding grants, sessions and scheduled access. A scoped operator can diagnose and retry a failed action.

*Starting points* — `app/t/[teamSlug]/settings`, `lib/services/workspaces.ts`, `sessions.ts`, `saml-login.ts`, `scim-groups.ts`, `audit.ts`

<a id="d32"></a>

### D32 · Integration platform and catalog

**P0 · A+B · 3–6 engineer-weeks**

Depends on [D13](#d13) [D27](#d27) [D30](#d30) [D31](#d31)

[Tracker](linear-task-list.md#L633) 8.26–8.33 (8 rows)

Implement application registration and consent, manifests, restricted extension points, an installable local catalog, scope changes, lifecycle hooks, developer-facing examples, revocation and health. Provide a shared connector contract for provider identity, receipt deduplication, cursor, retry, reauthorization and disconnect.

**Outcome** — Installations are bound to a workspace and granted resources. Disconnect stops jobs and outbound actions. Reconnection resumes with existing external mappings. A new connector uses the common lifecycle.

*Starting points* — `lib/services/oauth.ts`, `webhooks.ts`, `jobs.ts`, `lib/openapi`, `extensions`

<a id="d33"></a>

### D33 · Active integrations and remaining connectors

**P0 · A+B · 6–12 engineer-weeks**

Depends on [D19](#d19) [D25](#d25) [D30](#d30) [D32](#d32)

[Tracker](linear-task-list.md#L521) 6.40–6.43 (4 rows)

Deliver GitHub, GitLab, Slack, email and webhooks first. Promote any actually used connector to the same priority. Complete Sentry, Jira, Teams and support systems, then calendar, design, document and marketplace adapters. Record provider-specific mapping, direction, token lifecycle, limits, conflict policy, recovery and disable action.

**Outcome** — Each captured operation has an equivalent route and owner. Provider retries create one attributable outcome. A missing integration remains visible even if its provider has no sandbox. The full connector list stays in scope.

*Starting points* — `app/api`, `lib/services/git-status.ts`, `slack-events.ts`, `slack-intake.ts`, `slack-unfurl.ts`

## 06 · Asks, Reviews and AI

<a id="d34"></a>

### D34 · Asks and requester portal

**P1 · B · 3–6 engineer-weeks**

Depends on [D19](#d19) [D23](#d23) [D24](#d24) [D27](#d27) [D33](#d33)

[Tracker](linear-task-list.md#L598) 8.01–8.11 (11 rows)

Extend the current public form into authenticated and public request portals with templates, requester identity, verification, attachments, intake deduplication, assignment, SLA, approvals, threaded replies and progress notifications. Share publication logic with customer requests and keep internal discussion separate.

**Outcome** — A requester can submit, follow, reply and see permitted changes without gaining team access. Admins can rotate entry links, close intake, audit routing and redact external content.

*Starting points* — `lib/services/asks.ts`, `app/ask`, `app/api/teams`, `lib/services/slack-intake.ts`, `customer-requests.ts`

<a id="d35"></a>

### D35 · Reviews and provider authority

**P1 · A+B · 5–9 engineer-weeks**

Depends on [D13](#d13) [D29](#d29) [D32](#d32) [D33](#d33)

[Tracker](linear-task-list.md#L614) 8.12–8.25 (14 rows)

Build provider-backed PR discovery and inbox, revision-aware diff and file navigation, threaded and outdated comments, checks, reviewers, criteria, issue links, decisions, history and merge eligibility. Handle force-push, revoked access and large binary files. Bind Reviews shortcuts, API and MCP operations.

**Outcome** — Every action is tied to the current repository grant and head revision. Stale approvals cannot authorize a later revision. Provider permissions, checks and merge policy remain authoritative.

*Starting points* — `app/api/github`, `app/api/gitlab`, `lib/services/git-status.ts`, proposed review services and review inbox

<a id="d36"></a>

### D36 · Optional AI and retrieval

**P2 · A · 4–7 engineer-weeks**

Depends on [D04](#d04) [D13](#d13) [D16](#d16) [D21](#d21) [D23](#d23) [D27](#d27)

[Tracker](linear-task-list.md#L653) 9.01–9.04, 9.07–9.14 (12 rows)

Add cloud and local adapters, per-workspace capability controls, usage accounting, quotas, cancellation and redacted diagnostics. Retrieve with current grants and cite source records. Implement natural-language search and filters, summaries, drafting, project updates, document assistance, workspace answers and proposed automation changes.

**Outcome** — Model output is a proposal. Structured writes require authorization and explicit acceptance. Revoked content leaves the retrieval scope. Core tracking runs without model credentials.

*Starting points* — `lib/services/agent-context.ts`, `knowledge-policy.ts`, `search.ts`, proposed model gateway

<a id="d37"></a>

### D37 · Duplicate and triage suggestions

**P2 · B · 1–2 engineer-weeks**

Depends on [D19](#d19) [D36](#d36)

[Tracker](linear-task-list.md#L403) 5.20, 9.05–9.06 (3 rows)

Return ranked visible duplicate candidates, suggested labels, team, assignee and rationale. Show the source issue and impact before applying. Provide reject, dismiss and undo paths. Use normal transition services for accepted proposals.

**Outcome** — No suggestion changes assignment, closes a request or marks a duplicate without user acceptance. Disabling AI leaves all manual triage actions available.

*Starting points* — `lib/services/triage-rules.ts`, `relations.ts`, proposed suggestion controls

<a id="d38"></a>

### D38 · Isolated coding jobs

**P2 · A · 5–10 engineer-weeks**

Depends on [D03](#d03) [D04](#d04) [D32](#d32) [D35](#d35) [D36](#d36)

[Tracker](linear-task-list.md#L672) 9.15–9.25 (11 rows)

Extend claim, heartbeat and result into disposable workspaces with allowlisted repositories, short-lived task credentials, restricted egress, resource and spend limits, cancellation, lease expiry, emergency disablement, redacted logs and durable audit. Limit output to a patch or reviewable pull request.

**Outcome** — A canceled or expired task loses credentials and execution rights. The runner cannot merge or deploy. A human controls approval, and a retry cannot publish a duplicate result.

*Starting points* — `lib/services/agent-claims.ts`, `agent-context.ts`, `jobs.ts`, proposed isolated runner

<a id="d39"></a>

### D39 · Review agent and agent client operations

**P2 · A+B · 3–5 engineer-weeks**

Depends on [D29](#d29) [D35](#d35) [D38](#d38)

[Tracker](linear-task-list.md#L688) 9.26–9.31 (6 rows)

Bind installation, skill discovery, delegation, progress, results, approvals and cancellation to API and MCP. Evaluate eligible revisions against admin criteria and linked requirements. Attach findings to revision and file with suggested improvements, dismissal, resolution and attribution.

**Outcome** — Stale findings are labeled. Agent activity is distinct from a human review. A suggestion cannot approve a pull request. Complete the remaining MCP bindings from D29.

*Starting points* — `lib/services/agent-claims.ts`, `lib/mcp/tools`, `lib/graphql/linear`, proposed review findings

## 07 · Installed clients, operations and handoff

<a id="d40"></a>

### D40 · Shared native interfaces

**P2 · A+B · 2–3 engineer-weeks**

Depends on [D01](#d01) [D12](#d12) [D14](#d14) [D18](#d18)

[Tracker](linear-task-list.md#L745) 10.25 (1 row)

Define one contract for server selection, authenticated handoff, secure sessions, app links, file picker, notifications, background work, offline storage, version negotiation and logout cleanup. Use the shared web domain implementation.

**Outcome** — Unsupported native capabilities degrade explicitly. Workspace switches isolate sessions, cached files, pending writes and push destinations.

*Starting points* — `lib/offline`, `app/[workspaceSlug]`, proposed native adapter interfaces

<a id="d41"></a>

### D41 · Desktop clients

**P2 · B · 4–8 engineer-weeks**

Depends on [D40](#d40)

[Tracker](linear-task-list.md#L706) 10.01, 10.04–10.14 (12 rows)

Implement Windows, macOS and Linux hosts, trusted server configuration, protected authentication, app menus, native keyboard integration, multiple windows, file handling, notifications, deep links, crash diagnostics and signed update channels. Coordinate the outbox across windows.

**Outcome** — Opening a link or file resolves the correct workspace. Multiple windows cannot dispatch one write twice. Offline changes survive restart. Signing and packaging code is present before final distribution.

*Starting points* — proposed Tauri host, `lib/shortcuts`, `lib/offline`

<a id="d42"></a>

### D42 · Mobile clients

**P2 · B · 5–9 engineer-weeks**

Depends on [D40](#d40)

[Tracker](linear-task-list.md#L707) 10.02, 10.15–10.24 (11 rows)

Implement iOS and Android navigation, touch editing, quick create, camera and file access, share targets, deep links, secure sessions, push registration, notification actions and background sync with a foreground fallback. Handle permission denial and interrupted upload.

**Outcome** — Drafts and queued operations resume after process termination. Notification destinations reauthorize. Revocation unbinds devices. Distribution remains gated on platform accounts and signing.

*Starting points* — proposed Capacitor hosts, `components`, `lib/offline`

<a id="d43"></a>

### D43 · Scale, observability and upgrades

**P0 · A · 4–7 engineer-weeks**

Depends on [D03](#d03) [D04](#d04) [D10](#d10) [D11](#d11) [D16](#d16) [D17](#d17) [D27](#d27)

[Tracker](linear-task-list.md#L757) 11.01–11.05, 11.09, 11.12–11.13, 11.16, Q.36–Q.42 (16 rows)

Add tenant-aware indexes, bounded queries, queue leases, fairness, worker backpressure, horizontal invalidation, sync catch-up, tracing and redacted alerts. Supply upgrade and restore controls, locale-safe strings and date formatting, optional entitlements and metering. Build measurement hooks for the Q budgets.

**Outcome** — Retries and restarts preserve committed work. Old and new versions coexist through additive changes. Long-running work yields capacity. Performance measurements and heavy datasets wait for V04.

*Starting points* — `prisma`, `lib/services/jobs.ts`, `job-handlers.ts`, `search-index.ts`, `lib/logger.ts`, `docker`

<a id="d44"></a>

### D44 · Cutover controls and write journal

**P0 · A · 3–6 engineer-weeks**

Depends on [D03](#d03) [D10](#d10) [D11](#d11) [D13](#d13) [D27](#d27) [D30](#d30) [D33](#d33) [D40](#d40)

[Tracker](linear-task-list.md#L893) R.05–R.11 (7 rows)

Implement source-only, shadow, frozen, target-only and rollback states. Fence API, UI, offline replay, workers and provider writes by cutover generation. Persist replayable mutation receipts, principal, versions, dependencies, blob references, delivery keys and outcomes in the write transaction. Add reconciliation, replay, operator exception and timed abort controls.

**Outcome** — No accepted write can fall between switching destinations and enabling the journal. Unreplayable writes remain recoverable and assigned. Running the switch or replay is reserved for V05 and R01.

*Starting points* — `lib/services/import-run.ts`, `domain-events.ts`, `jobs.ts`, `lib/offline`, proposed cutover journal and operator actions

<a id="d45"></a>

### D45 · Cross-surface completion and handoff

**P0 · A+B · 2–4 engineer-weeks**

Depends on [D01](#d01)–[D44](#d44)

[Tracker](linear-task-list.md#L770) 11.14–11.15, Q.54–Q.57, Q.59–Q.60, Q.62–Q.65 (12 rows)

Fold late domain additions back into discovery, import, delta, export, retention, admin actions, permissions, links, search, SDK, MCP, webhook and native flows. Publish contract inventories, operator commands, support paths, migration guide and known limitations. Resolve missing code in any earlier package before moving on.

**Outcome** — For every required behavior, record a source path and consumer entry point or an explicit unresolved gap. All required code and configuration must exist before the verification phase. An unsupported required flow blocks this handoff.

*Starting points* — `docs`, `lib/openapi`, `lib/mcp`, `sdk`, `deployment and worker configuration`

## 08 · Final verification and rehearsals

<a id="v01"></a>

### V01 · Reference and contract qualification

**P0 · A+B · 2–4 engineer-weeks**

Depends on [D45](#d45)

[Tracker](linear-task-list.md#L80) 0.18–0.19, 1.38, 3.15–3.17, 3.46, Q.05–Q.06, Q.24–Q.26, Q.49, G.03 (14 rows)

Start the deferred verification work. Run repository gates, read-only importer canaries and contract coverage for scoped REST, pinned SDK and GraphQL operations, OAuth, MCP profiles, webhook envelopes, retries and discovery. Reconcile the inventory with the captured source.

**Outcome** — Evidence includes consumer version, principal, operation, shape, side effects, unsupported entries and redacted differences. No required operation is classified as supported on name alone.

*Starting points* — `tests/unit`, `tests/fixtures/linear`, `scripts`, `docs/linear-parity-matrix.md`

<a id="v02"></a>

### V02 · Migration and restoration evidence

**P0 · A+B · 2–4 engineer-weeks**

Depends on [V01](#v01)

[Tracker](linear-task-list.md#L173) 2.15, 2.41–2.42, Q.07, Q.15–Q.19, Q.33, R.03 (11 rows)

Run the first rehearsal using RUP-1 and its inline image, the repeat import, interrupted children, archive retention, issue recovery, backup and object restoration. Independently compare the entire manifest and access set, including negative grants and asset digests.

**Outcome** — Zero duplicate source objects or unresolved differences. Store signed counts, exception resolutions and restore timings. Record rehearsal approval here and final production approval at R01.

*Starting points* — `AT-01 to AT-05 and AT-19`, `isolated staging`

<a id="v03"></a>

### V03 · Daily journeys and integrations

**P0 · A+B · 3–5 engineer-weeks**

Depends on [V01](#v01)

[Tracker](linear-task-list.md#L361) 4.48–4.49, 5.52, 6.44, 7.34–7.35, 8.34, 9.32, Q.08–Q.10, Q.20–Q.23, Q.28–Q.32, Q.50 (21 rows)

Exercise keyboard, visual, link, cycle, view, offline conflict, intake, review and human agent workflows. Compare focus, timing, errors, layout and side effects with authorized reference captures. Include each active production integration and its recovery path.

**Outcome** — A recorded end-to-end result supports each approved flow. Capture web qualification separately, keeping the full replacement decision for R01.

*Starting points* — `AT-06 to AT-09 and AT-14 to AT-18`, `tests/e2e`, `Chrome DevTools MCP`

<a id="v04"></a>

### V04 · Security, accessibility, capacity and native certification

**P0 · A+B · 3–6 engineer-weeks**

Depends on [V01](#v01)

[Tracker](linear-task-list.md#L746) 10.26–10.27, 11.10–11.11, Q.11–Q.13, Q.27, Q.35, Q.43–Q.48, Q.61 (16 rows)

Use the hardware register and Q budgets for performance and accessibility. Exercise private team and guest boundaries, revoked and expired credentials, cross-tenant resources, file routes, redirects, disabled agents and offboarding. Complete signed distribution and device lifecycle qualification on every OS.

**Outcome** — Record per-platform results, denial cases, load and latency distributions, accessibility evidence, upgrade and recovery results. A missing platform credential blocks native certification.

*Starting points* — `AT-13`, `native devices`, `staging`, `supported browsers`

<a id="v05"></a>

### V05 · Operational rehearsal and acceptance dossier

**P0 · A+B · 2–4 engineer-weeks**

Depends on [V02](#v02) [V03](#v03) [V04](#v04)

[Tracker](linear-task-list.md#L774) 11.18, Q.14, Q.34, Q.53, Q.58, R.04, R.13–R.29 (23 rows)

Rehearse ongoing source changes, freeze, delta, writer switch, incoming deliveries, post-switch edits, rollback, replay and restored operation. Reconcile the 22 audit gaps against the authorized checklist. Attach proof for Q.15–34 and all release criteria. Resolve and repeat affected final gates after defects.

**Outcome** — Two successful, distinct rehearsals. Every accepted change has a recorded outcome. Administrators, business owners and operators can decide whether to proceed using the release dossier.

*Starting points* — `AT-20`, `parity matrix`, `release checklist`, `operator runbooks`

## 09 · Production transition

<a id="r01"></a>

### R01 · Authorized production transition and stabilization

**P0 · A+B · 1–2 engineer-weeks**

Depends on [V05](#v05)

[Tracker](linear-task-list.md#L900) R.12, R.30–R.31 (3 rows)

Use the timed sequence below only on explicit release authorization. Record owner decisions, switch destinations once, watch live workflows and reconcile post-cutover writes. Remove any runtime reliance on Linear. Retain source access for the agreed 30 days.

**Outcome** — No unresolved blocker or unaccounted accepted write. Final acceptance records independent operation, support ownership and an explicit source retention or retirement decision.

*Starting points* — `approved production runbook and cutover journal`

## Final verification order

Tests, measurements, rehearsals, live comparison and certification begin after all development packages are implemented. Keep implementation progress separate from final evidence. If a defect is uncovered here, fix it before dependent qualification continues.

1. **Repository and contracts.** Run `bunx tsc --noEmit`, ESLint on changed files and `bunx vitest run`. Include Prisma validation and drift, clean upgrade, production build, SDK operations, REST, MCP profiles, webhook consumers and read-only source canaries. Use the focused MCP smoke gate on an authorized local instance. No live side effects during migration replay.
2. **Migration evidence.** Record provenance, source range, counts by kind, old-to-new IDs, edge counts, permissions, file digests, exceptions, replay results and recovery times. Exercise interrupted and repeat imports. RUP-1, a second import with zero duplicates, and interrupted child recovery are the first three migration acceptance cases.
3. **Journeys and visual comparison.** Use Chrome DevTools MCP for live interaction, computed styles, accessibility snapshots, responsive layout, console and network behavior. Run targeted and broader Playwright regression journeys at this final stage. Include offline, conflicting edits, upgrades and failure recovery. Use only isolated, authorized data.
4. **Scale and safety.** Ratify the budgets against recorded hardware. Target cached interactions ≤100 ms, issue-list API p95 ≤500 ms, search and standard writes p95 ≤750 ms each, propagation p95 ≤2 seconds, a 10,000-issue virtualized list and a 100,000-issue isolated rehearsal. Require Lighthouse accessibility ≥95 and text contrast ≥4.5:1 in both themes. No unresolved migration discrepancy, unauthorized exposure, duplicate import or critical workflow regression.
5. **Qualification.** Run the operational rehearsal after the integrity rehearsal. Link all results to an exact revision, schema version, actor class, device or client version, expected and actual outcome, defect owner and evidence location. Record every required denial as well as success. Private evidence remains outside Git.

### Acceptance index

| Scenario | Acceptance condition | Primary development packages | Final gate |
|---|---|---|---|
| [AT-01](linear-task-list.md#L812) | Import RUP-1 — identifier, body, timestamps, state and inline image retained | [D07](#d07) [D08](#d08) [D09](#d09) | [V02](#v02) |
| [AT-02](linear-task-list.md#L813) | Import the same workspace twice — zero duplicate records | [D07](#d07) [D08](#d08) [D10](#d10) | [V02](#v02) |
| [AT-03](linear-task-list.md#L814) | Interrupt a migration during child processing — complete recovery | [D07](#d07) [D08](#d08) [D10](#d10) | [V02](#v02) |
| [AT-04](linear-task-list.md#L815) | Import an archived issue older than 30 days — it stays archived | [D05](#d05) [D08](#d08) | [V02](#v02) |
| [AT-05](linear-task-list.md#L816) | Delete and restore an issue — content and relationships recovered | [D05](#d05) [D15](#d15) [D24](#d24) | [V02](#v02) |
| [AT-06](linear-task-list.md#L817) | Rename a team identifier — historical links still open | [D04](#d04) [D12](#d12) | [V03](#v03) |
| [AT-07](linear-task-list.md#L818) | Move an issue between custom columns — the state survives sync | [D05](#d05) [D17](#d17) | [V03](#v03) |
| [AT-08](linear-task-list.md#L819) | Edit an issue offline — it syncs after reconnecting | [D14](#d14) [D17](#d17) | [V03](#v03) |
| [AT-09](linear-task-list.md#L820) | Concurrent conflicting edits — controlled resolution | [D14](#d14) [D17](#d17) | [V03](#v03) |
| [AT-10](linear-task-list.md#L821) | The Linear SDK against Verk — captured operations succeed | [D13](#d13) [D28](#d28) | [V01](#v01) |
| [AT-11](linear-task-list.md#L822) | A Linear MCP-compatible client — equivalent behavior | [D29](#d29) [D35](#d35) [D39](#d39) | [V01](#v01) |
| [AT-12](linear-task-list.md#L823) | Retry a webhook delivery — one business effect downstream | [D27](#d27) [D30](#d30) | [V01](#v01) |
| [AT-13](linear-task-list.md#L824) | A guest reaches for private content — denied everywhere | [D04](#d04) [D31](#d31) | [V04](#v04) |
| [AT-14](linear-task-list.md#L825) | A complete cycle rollover — eligible issues move once | [D20](#d20) | [V03](#v03) |
| [AT-15](linear-task-list.md#L826) | Save and reopen an advanced view — identical | [D16](#d16) | [V03](#v03) |
| [AT-16](linear-task-list.md#L827) | A complete keyboard journey — right actions, focus restored | [D12](#d12) [D17](#d17) | [V03](#v03) |
| [AT-17](linear-task-list.md#L828) | An issue through Slack or email — one, correctly attributed | [D19](#d19) [D33](#d33) [D34](#d34) | [V03](#v03) |
| [AT-18](linear-task-list.md#L829) | Delegate coding work — a reviewed pull request, a recorded result | [D35](#d35) [D38](#d38) [D39](#d39) | [V03](#v03) |
| [AT-19](linear-task-list.md#L830) | Restore an infrastructure backup — reconciled database and storage | [D11](#d11) [D43](#d43) | [V02](#v02) |
| [AT-20](linear-task-list.md#L831) | Roll back after production edits — every accepted change accounted for | [D10](#d10) [D44](#d44) | [V05](#v05) |

## Production runbook and abort conditions

**Before a freeze.** Appoint a cutover lead, data owner, integration owner, support owner and rollback authority. Retain a redacted source manifest and independently restorable target snapshot. Keep Linear the only production writer. Import into the isolated shadow with all provider effects off. Rehearse worst-case delta time, queue drain, destination switches and rollback. Reserve the measured rollback margin inside the 30-minute limit. Do not start if that margin cannot be preserved.

| Step | Required action | Stop or rollback condition |
|---|---|---|
| 1 · Prepare | Confirm V05 approval, successful restore and two rehearsals. Inventory every client, offline device, destination, credential and queue. Establish the cutover generation and checkpoint. | Any unknown active writer, unowned discrepancy, absent backup, expiry risk or missing rollback authority. |
| 2 · Freeze | Drain known offline changes. Fence late writes, pause automations and deliveries, disable source writing and record the source high-water mark. Preserve late receipts for reconciliation. | An unaccounted write can still land, or an outstanding draft would be dropped. |
| 3 · Final delta | Run the overlap delta and a second independent read. Reconcile object and edge counts, mappings, history, permission denials, blobs and errors by type. | Any critical mismatch or projected breach of the 30-minute freeze including recovery margin. |
| 4 · Switch | While the target remains read-only, repoint clients and provider destinations once. Enable durable write journaling before opening Verk writes. Keep the source read-only. Resume only deduplicated effects. | If no Verk writes were accepted, restore previous destinations and source writing. Never enable two writers to recover time. |
| 5 · Roll back after writes | Fence both systems. Stop deliveries, snapshot the journal and both endpoints, replay accepted edits in dependency order with ID translation and duplicate suppression. Separate sent effects from those still pending. | Resolve every unreplayable action with its owner. Keep a recoverable copy and document manual resolution. Reopen a single writer only after reconciliation. |
| 6 · Stabilize | Retain the source for 30 days. Track delivery backlog, sync failures, authorization, search, file access and support cases. Remove active source credentials and runtime calls when no longer needed. | No automatic deletion. Decommissioning needs explicit approval after the retained recovery period. |

### Release decision

- Keep the platform in development while required code is unfinished. A green subset or a successful import alone cannot authorize replacement.
- Complete every R.13–R.31 entry, including original audit dispositions, integration ownership, native platform approval, human agent controls, migration reports, recovery proof, documentation and operational sign-off.
- Require the ability to run normal work, search, files, authentication, automation, notifications, clients and recovery without a live Linear dependency. Retention of a source snapshot is an operational safeguard.
- Publish a decision log with the permitted scope, unavailable external inputs, known limitations, implementation revision, evidence locations, responsible owners and go or no-go decision. Keep open any mandatory capability whose reference is unknown.
