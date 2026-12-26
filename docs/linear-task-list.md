# Linear replacement: the master task list

Every deliverable of the [master plan](linear-master-plan.md) as one row, in the order the work takes. A row is `done` only with the proof named in it. Update a row's status in the change that earns it, then run `bun scripts/task-list-progress.mts`: `tests/unit/task-list.test.ts` fails when the summary no longer matches the rows, when an ID repeats or is out of order, or when a row has none of the four statuses.

Audit findings keep the IDs of the audit checklist (D00, Q00, G01 to G22). Features keep their rows in the [parity matrix](linear-parity-matrix.md); this list is what has to be built, that matrix is how each feature compares.

**Status.** `done` the proof exists and is green · `partial` something exists, its parity or its proof is missing · `open` not started · `blocked` it cannot start, and the row says what it needs.

**Proof.** `unit` a unit or integration test beside the code · `journey` a Playwright journey and a Chrome DevTools pass · `contract` a test against the pinned schema, the pinned SDK or a recorded trace · `capture` a side-by-side comparison with the reference capture · `rehearsal` a recorded rehearsal or drill · `review` a recorded review or sign-off · `AT-xx` the acceptance scenario in section Q.

**Owner.** A is platform and B is product, as in the plan's 4.1.

## Progress

<!-- progress:start -->
| Section | Rows | done | partial | open | blocked |
| --- | ---: | ---: | ---: | ---: | ---: |
| 0 — Reference capture and engineering foundation | 19 | 7 | 2 | 3 | 7 |
| 1 — Domain model and data integrity | 38 | 15 | 19 | 4 | 0 |
| 2 — Complete migration and export engine | 42 | 2 | 35 | 5 | 0 |
| 3 — GraphQL, SDK, MCP and webhook compatibility | 46 | 6 | 27 | 13 | 0 |
| 4 — Complete issue management and daily experience | 49 | 1 | 36 | 11 | 1 |
| 5 — Personal productivity, collaboration and planning | 52 | 2 | 41 | 9 | 0 |
| 6 — Business features, analytics and the integration ecosystem | 44 | 1 | 31 | 12 | 0 |
| 7 — Navigation, administration and the production web release | 35 | 1 | 25 | 9 | 0 |
| 8 — Asks, Reviews and the integration platform | 34 | 0 | 16 | 18 | 0 |
| 9 — AI and the autonomous development platform | 32 | 0 | 2 | 30 | 0 |
| 10 — Desktop and mobile applications | 27 | 1 | 2 | 23 | 1 |
| 11 — Enterprise hardening and final certification | 18 | 1 | 9 | 8 | 0 |
| Q — Engineering execution and quality assurance | 65 | 4 | 25 | 36 | 0 |
| R — Migration, rollout and final acceptance | 31 | 0 | 3 | 28 | 0 |
| G — Repository governance | 9 | 5 | 1 | 2 | 1 |
| **Total** | 541 | 46 | 274 | 211 | 10 |
<!-- progress:end -->

## The order of work

The plan's section 6 names the first ten packages. Each maps to rows here; a package is complete when each of its rows is `done`.

| # | Package | Rows | Status |
| --- | --- | --- | --- |
| 1 | Stabilize the working tree | 0.12 to 0.16 | done |
| 2 | External contract testing | 0.05, 0.17 | done |
| 3 | Repair the Linear importer (Q00) | 0.12, 0.18 | partial: the documents validate; the live canary needs a Linear key |
| 4 | Archive and deletion semantics (G01) | 1.19 to 1.26 | partial · lifecycle rules implemented. Recently deleted and restoration rehearsal remain |
| 5 | Durable identity mapping | 1.28, 1.29, 1.30, 2.16 to 2.18, 2.30 | partial · workspace crosswalk, creator attribution and clean checkpoints implemented |
| 6 | Workflow semantics (G09) | 1.10 to 1.17 | partial · triage and cycle settings imported. Default state and duplicate semantics remain |
| 7 | Nested data migration (G02) | 2.09, 2.20, 2.21, 2.24, 2.27 | partial · child pagination, comments, reactions, project files and inline assets implemented. Live source and access checks pending |
| 8 | Migration recovery (G05) | 2.26, 2.27, 2.29, 2.31, 2.41 | partial · exception records, pause and resume, scheduled retries and issue reconciliation. Delta still reads the whole team |
| 9 | Workspace API compatibility (G19) | 1.27, 3.01 to 3.17 | partial · separate schema, native fallback and workspace credentials. SDK coverage pending |
| 10 | MCP and webhook compatibility (G20, G21) | 3.18 to 3.45 | partial · webhook actor, timestamp, signature and retry changes. MCP inventory and delivery rehearsal pending |

The first release milestone is AT-01, AT-02 and AT-03 together: a verified import of RUP-1, an idempotent second import, and a recovery rehearsal.

---

## 0 — Reference capture and engineering foundation

Weeks 1 to 2, P0. Exit gate: clean gates, seven valid importer selections, read-only canaries and a verified inventory. Rows 0.12 to 0.17 are the plan's immediate engineering corrections.

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 0.01 | Restore live MCP connectivity and verify the target workspace (D00) | review | A | blocked · Linear and workspace access |
| 0.02 | Capture workspace configuration, settings, workflows, shortcuts, permission boundaries | capture | A+B | blocked · Linear access |
| 0.03 | Capture light and dark screenshots, desktop and mobile | capture | B | blocked · Linear access |
| 0.04 | Pin the Linear SDK at a recorded version | review | A | open |
| 0.05 | Pin the Linear GraphQL schema by digest | unit | A | done |
| 0.06 | Pin the Linear MCP tool definitions | review | A | blocked · Linear MCP access |
| 0.07 | Inventory integrations and client operations (D00) | review | A | blocked · workspace admin access |
| 0.08 | Versioned feature and contract comparison framework | review | A | partial · schema contract only |
| 0.09 | Separate development, integration-test and rehearsal environments | review | A | open |
| 0.10 | Record schema, deployment configuration and performance baseline | review | A | open |
| 0.11 | RUP as the first acceptance case, with sanitized fixtures | review | A | partial · RUP observed, no fixtures |
| 0.12 | Correct the four invalid Linear import queries (Q00) | contract | A | done |
| 0.13 | Resolve ZIP export response typing (G08) | unit | A | done |
| 0.14 | Handle nullable project references in document export (G08) | unit | A | done |
| 0.15 | Register the Linear export endpoint in OpenAPI (G08) | unit | A | done |
| 0.16 | Eliminate failing regression tests (G08) | unit | A | done |
| 0.17 | Validate importer documents against the pinned schema (Q00) | contract | A | done |
| 0.18 | Run a read-only canary for every importer document | rehearsal | A | blocked · Linear key |
| 0.19 | Exit gate: gates clean, seven selections, canaries, inventory | review | A+B | blocked · 0.07 and 0.18 |

---

## 1 — Domain model and data integrity

Weeks 3 to 6, P0. Exit gate: workflow, retention, permission and identity invariants hold across UI, REST, GraphQL, MCP and offline sync (AT-04, AT-05, AT-07).

### Workspace and team structure

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 1.01 | Workspace-wide identity and membership | unit | A | partial |
| 1.02 | Public, private and nested teams | unit | A | open |
| 1.03 | Historical team identifiers and aliases | unit | A | done |
| 1.04 | Guest and project-specific permissions | unit | A | partial · project scope only |
| 1.05 | Workspace and team labels | unit | A | open |
| 1.06 | Cross-team projects | unit | A | partial · `ProjectTeam` exists |
| 1.07 | `ProjectInitiative`: several initiatives per project | unit | A | partial · import and project detail support several initiatives, editing still uses a primary initiative |
| 1.08 | Team-specific workflow and estimation settings | unit | A | partial |
| 1.09 | Workspace-level views and preferences | unit | A | open |

### Workflow state semantics (G09)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 1.10 | Triage as an enabled, team-specific intake state | unit | A | partial · team setting controls routing, queue, notifications and navigation. No separate workflow type |
| 1.11 | Backlog stays out of Triage when Triage is off | unit | A | partial · queue requires enabled team and due triage timestamp. Full transition coverage pending |
| 1.12 | Todo: unstarted, with the team's default state read separately | unit | A | partial |
| 1.13 | In Progress: custom started columns keep order, color and start time | unit | A | partial |
| 1.14 | Done: completion history, reporting and reopen transitions | unit | A | partial |
| 1.15 | Canceled: UI spelling and the Linear type at the boundary (ADR 0018) | unit | A | partial |
| 1.16 | Duplicate: reserved system state linked to its canonical issue | unit | A | partial · imported as the canceled column; no distinct external type |
| 1.17 | The importer preserves state IDs, names, colors, order, defaults, transitions | unit | A | partial · source identifiers, names, colors, order and historical intervals imported. Defaults remain |
| 1.18 | Two-key reorder wire format and workflow-keyed columns preserved | unit | A | done |

### Archive and deletion (G01)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 1.19 | Archived and deleted are separate statuses | unit | A | done |
| 1.20 | Archived issues are kept until an authorized removal | unit | A | done |
| 1.21 | Recently deleted: restore inside the recovery window (AT-05) | unit | A | partial · Recently Deleted view and REST restore include current readers, future reminders and paused series. AT-05 pending |
| 1.22 | The 30-day window applies to deleted records only | unit | A | done |
| 1.23 | Configurable automatic closing and archiving | unit | A | done |
| 1.24 | State transitions survive archive, delete and restore | unit | A | done · workflow-history-sql and deletion snapshot and restore tests |
| 1.25 | Maintenance never purges archived work (AT-04) | unit | A | done |
| 1.26 | Offline deletion tombstones retained | unit | A | done |

### Additive schema extensions

Each is additive with a separately tested backfill ([migrations.md](migrations.md)); an existing model is reused where it already does the job.

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 1.27 | `WorkspaceApiKey` | unit | A | done |
| 1.28 | `ExternalIdentity` | unit | A | partial · one row per person the import named who has no account, linked from their issues; no admin page or test yet |
| 1.29 | `SourceMapping` | unit | A | partial · durable issue identifiers and UUIDs, states, members, labels, files, projects, cycles and comments |
| 1.30 | `ImportCheckpoint` | unit | A | partial · checkpoints require a clean report. Unresolved parent regression tested |
| 1.31 | `ImportException` | unit | A | partial · exception records and paged admin review implemented. Resolution actions remain |
| 1.32 | `IssueStateHistory` | unit | A | done · native creation and transactional transition spans, imports, export, GraphQL and MCP reads |
| 1.33 | `IssueDeletion` extensions | unit | A | done |
| 1.34 | `Reminder` | unit | A | done · personal scheduling and SQL migration tests |
| 1.35 | `RecurringIssue` | unit | A | done · personal scheduling and SQL migration tests |
| 1.36 | `SavedView` extensions | unit | A | partial |
| 1.37 | `Webhook` extensions | unit | A | done · resource selection, label, enabled state, format and rotation covered by webhook-subscriptions |
| 1.38 | Exit gate: the invariants on every surface | unit | A+B | open |

---

## 2 — Complete migration and export engine

Weeks 5 to 13, P0. Exit gate: two consecutive imports give identical reconciled results, a repeat adds no duplicate effect, and restoration is demonstrated (AT-01, AT-02, AT-03, AT-19).

### Pipeline stages, in run order

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 2.01 | Connect and authenticate | unit | A | done |
| 2.02 | Discover the workspace and its capabilities | unit | A | partial · preflight reads organization, viewer, visibility, cycle, estimation and triage settings |
| 2.03 | Validate source queries and permissions; the plan fails on any miss | unit | A | partial · preflight reads team resources and issue selection. Live permission matrix pending |
| 2.04 | Generate the migration manifest | unit | A | partial · versioned source and destination manifest in plan report. Per-resource inventory pending |
| 2.05 | Map identities and access before any content | unit | A | partial · matched by email (G04) |
| 2.06 | Import teams, settings and workflow states | unit | A | partial · states, triage and cycle configuration imported into an existing team |
| 2.07 | Import labels, cycles and planning objects | unit | A | partial |
| 2.08 | Import issues and their historical properties | unit | A | partial · source state history and issue timestamps imported |
| 2.09 | Import comments, reactions and subscribers | unit | A | partial · threaded comments, their reactions and subscribers |
| 2.10 | Resolve relationships and dependencies | unit | A | partial · unresolved edges retained, retry on reimport. Cross-team parent and duplicate restrictions remain |
| 2.11 | Transfer attachments and embedded media | unit | A | partial · issue, comment and document inline assets, issue and project files. Live download rehearsal pending |
| 2.12 | Rewrite verified internal references | unit | A | partial · issue links by team key |
| 2.13 | Reconcile all records and permissions | unit | A | partial · resumable issue reconciliation. Other record and permission comparisons pending |
| 2.14 | Apply the final delta | unit | A | partial · a re-run refreshes an imported issue that changed in Linear while nobody here edited it; one changed in both places is reported, not overwritten; the delta reads the whole team, not only what changed; no test |
| 2.15 | Verify and approve the cutover | review | A+B | open |

### Guarantees

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 2.16 | Identifiers, source UUID mappings and timestamps preserved | unit | A | partial · UUID and identifier mappings for newly imported issues. Moved identifiers flagged |
| 2.17 | Source attribution kept; no invented author, invite or grant (G04) | unit | A | partial · issue creator displayed. Unmatched commenters credited in text. Access mapping needs review |
| 2.18 | Number collisions rejected in a strict migration (G06) | unit | A | done |
| 2.19 | Archived work imported safely | unit | A | partial · imported projects and cycles retain archive timestamps and stay off active lists. Restore paths pending |
| 2.20 | Nested comments and reactions preserved | unit | A | partial · dependency-ordered threads, atomic comment mapping and supported member reactions. Custom emoji and unmatched users remain |
| 2.21 | Cross-team issue relationships preserved | unit | A | partial · a relation to an issue of another team imported into this workspace is kept; a parent or duplicate across teams is reported, not linked; no test for the cross-team path |
| 2.22 | Project documents, attachments and embedded assets imported | unit | A | partial · project attachments and document assets saved with ownership records. Live access verification pending |
| 2.23 | Custom views, templates, settings and automations imported where exposed | unit | A | open |
| 2.24 | Every collection paged independently, children included (G02) | unit | A | partial · registered issue and project connections page independently. Source rehearsal pending |
| 2.25 | Rate and complexity limits: `Retry-After`, scheduled retries | unit | A | partial · Retry-After is honored and the wait is scheduled; complexity is not budgeted |
| 2.26 | Cancel, pause, retry and restart | unit | A | partial · cancel, pause, resume and retry, and a resume refuses up front when the key was removed; pause and resume have no test |
| 2.27 | Child imports resume without skipping partial records (AT-03) | unit | A | partial · comments and links are recognised by their Linear id and finished on resume; no test, and AT-03 has not been run |
| 2.28 | No notification, webhook or automation fires during replay | unit | A | partial · parent and duplicate replay suppress normal mutation effects. End-to-end proof pending |
| 2.29 | Changed, moved and deleted source records reconciled before cutover | unit | A | partial · resumable reconciliation identifies missing, changed and removed issues. Projects, cycles and members remain |
| 2.30 | Crosswalk key: source system, workspace, resource type, source ID | unit | A | partial · workspace source mappings include issue UUIDs, identifiers, states, labels, members, cycles, projects, comments and files |
| 2.31 | Outcomes planned, running, paused, partial, failed, cancelled, imported, verified | unit | A | partial · partial is told from completed, a plan is its own outcome, a run can be paused, and a run whose final check is clean is marked checked against Linear; imported and verified are not separate statuses |

### File migration (G03)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 2.32 | Inline media processed apart from attachment rows (AT-01) | unit | A | partial · pictures inside descriptions and comments are stored apart from attachment files and the text is pointed at the copy; no test, and AT-01 has not been run |
| 2.33 | Authorized assets downloaded through `lib/object-storage` | unit | A | partial |
| 2.34 | Size, MIME type and content digest recorded | unit | A | partial · size, MIME and SHA-256 stored on imported files. Verification of existing files pending |
| 2.35 | Embedded references rewritten to authorized Verk routes | unit | A | partial |
| 2.36 | External links to third parties retained | unit | A | partial |
| 2.37 | Inaccessible, missing and oversized files reported one by one | unit | A | partial |

### Export and recovery (G07)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 2.38 | Interoperable export: Linear-shaped CSV, Markdown, attachments, manifest | unit | A | partial · ZIP includes discussion and history JSON, issue files and SHA-256 manifest. Full project asset export pending |
| 2.39 | Complete Verk backup: database, object storage, configuration, mappings | rehearsal | A | open |
| 2.40 | Large exports run as jobs, with manifests and integrity checks | unit | A | partial · file integrity manifest and bounded attachment reads. Job execution pending |
| 2.41 | A repeat import is a no-op (AT-02) | unit | A | open |
| 2.42 | Exit gate: restoration demonstrated (AT-19) | rehearsal | A | open |

---

## 3 — GraphQL, SDK, MCP and webhook compatibility

Weeks 8 to 23, P0 for connected clients. Exit gate: every captured developer workflow passes against real Verk endpoints, including denials, retries and duplicate deliveries (AT-10, AT-11, AT-12).

### GraphQL (G19)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 3.01 | `/api/graphql`: the Linear-compatible schema (ADR 0020) | contract | A | partial · separate Linear schema, exposed field and argument types checked against the pinned schema |
| 3.02 | `/api/teams/{teamId}/graphql`: the Verk schema, unchanged | unit | A | done |
| 3.03 | `x-verk-schema: verk`: the native fallback | unit | A | done |
| 3.04 | Workspace credentials, raw keys, OAuth bearers, revocation, rotation, team scope | unit | A | partial · raw and bearer team keys, workspace keys, revocation, rotation and current team scope. Workspace OAuth flows pending |
| 3.05 | `viewer`, `organization`, `teams`, `users` | contract | A | partial · workspace queries implemented. Full client fragments pending |
| 3.06 | `issues`, `workflowStates`, `issueLabels`, searchable connections | contract | A | partial · searchable issue connections, state and label queries. Comparator coverage incomplete |
| 3.07 | Comments, attachments, reactions | contract | A | partial · comments, attachment reads, comment reactions and comment creation |
| 3.08 | Projects, `projectMilestones`, updates, dependencies | contract | A | partial · project reads. Milestones, updates and dependencies remain |
| 3.09 | Initiatives, cycles, documents | contract | A | partial · cycles available. Initiatives and documents remain |
| 3.10 | Customers, releases, custom views | contract | A | open |
| 3.11 | Notifications, subscriptions, webhooks | contract | A | partial · issue notification reads and mutations, subscription edits, reminders and team webhook administration. Other notification types and workspace-wide hooks pending |
| 3.12 | Mutations: create, update, delete, batch, with Linear's payloads | contract | A | partial · issueCreate, issueUpdate and commentCreate. Deletion, batching and server sync semantics remain |
| 3.13 | Connections, filters, ordering, nullability, dates, scalars, errors all match | contract | A | partial · bidirectional pagination, filters, ordering, dates and query budget. Full contract pending |
| 3.14 | Unsupported operations identifiable; empty means genuinely empty | contract | A | partial · schema validation rejects unsupported fields and operations |

### SDK

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 3.15 | Contract tests on a pinned `@linear/sdk` | contract | A | open · after 0.04 |
| 3.16 | Supported consumers move by changing endpoint and credential only | contract | A | open |
| 3.17 | Compared: validation, response shape, pagination, mutation effects, errors, access, rate limits, nesting | contract | A | open |

### MCP (G20)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 3.18 | `/api/mcp`: the native Verk tools, kept | unit | A | done |
| 3.19 | `/api/mcp?tools=linear`: the Linear-compatible profile | unit | A | open |
| 3.20 | `/api/mcp?tools=readonly`: read-only discovery | unit | A | done |
| 3.21 | The suite tracks the pinned 81-tool catalog | contract | A | open · after 0.06 |
| 3.22 | Issue discovery, creation and modification | contract | A | partial · native tools only |
| 3.23 | Human-readable identifiers everywhere | contract | A | partial |
| 3.24 | Additive and replacement label operations | contract | A | open |
| 3.25 | Comment editing and threaded discussions | contract | A | partial |
| 3.26 | Team and workspace discovery | contract | A | partial |
| 3.27 | Statuses, cycles and milestones | contract | A | partial |
| 3.28 | Documents and content patches | contract | A | partial |
| 3.29 | Attachments and uploads | contract | A | open |
| 3.30 | Templates and saved views | contract | A | partial |
| 3.31 | Notifications | contract | A | open |
| 3.32 | Status updates | contract | A | open |
| 3.33 | Releases | contract | A | partial |
| 3.34 | Reviews and review criteria | contract | A | open · after 8.12 |
| 3.35 | Agent skills and documentation | contract | A | partial |
| 3.36 | Permission-sensitive sharing | contract | A | open |
| 3.37 | Every tool goes through the shared services | unit | A | partial |

### Webhooks (G21)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 3.38 | Two payload formats, `verk` and `linear` | unit | A | partial |
| 3.39 | `Linear-Delivery`, `Linear-Event`, `Linear-Signature`, `Linear-Timestamp` | unit | A | done |
| 3.40 | Actor identity | unit | A | partial · user actors on issue, attachment, comment and cycle events. Other sources pending |
| 3.41 | Resource-specific payloads with previous values | unit | A | partial |
| 3.42 | Organization and webhook identifiers | unit | A | partial · Linear envelope includes organization and webhook IDs |
| 3.43 | Resource subscriptions | unit | A | done · five supported streams expand to the mapped Verk events. Legacy event lists remain intact |
| 3.44 | Signed delivery and replay protection | unit | A | partial |
| 3.45 | Retry schedule and delivery diagnostics (AT-12) | unit | A | partial |
| 3.46 | Exit gate: captured workflows, denials and replays pass | contract | A | open |

---

## 4 — Complete issue management and daily experience

Weeks 12 to 30, P1. Exit gate: an experienced Linear user completes the captured daily journeys without retraining (AT-15, AT-16). Proof is `capture` wherever a row says "matches".

### Composer

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 4.01 | Team and template selection | capture | B | partial |
| 4.02 | Rich descriptions | capture | B | partial · Markdown editor |
| 4.03 | Property popovers | capture | B | open |
| 4.04 | Labels and label groups | capture | B | partial |
| 4.05 | Parent issues and sub-issues | capture | B | partial |
| 4.06 | Cycles, projects and milestones | capture | B | partial |
| 4.07 | Attachments and image paste | capture | B | partial · multi-file pick, paste, drop and retry after publication. Offline binary uploads and capture pending |
| 4.08 | Automatic drafts | capture | B | partial · serialized autosave, draft resume and offline queue on close. Capture pending |
| 4.09 | Create more | capture | B | partial |
| 4.10 | Keyboard submission | journey | B | partial · Ctrl or Cmd with Enter to submit and S to save. Journey pending |
| 4.11 | Recurring issues | unit | B | done · composer, issue controls and durable recurrence worker tested in personal-scheduling |
| 4.12 | Offline creation and recovery | journey | B | partial · offline outbox preserves dates, milestone, draft and column. Parents, files and schedules require reconnection |

### Issue detail

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 4.13 | Breadcrumb navigation | capture | B | partial · team, project and issue breadcrumb. Capture pending |
| 4.14 | Previous and next issue | capture | B | partial · scoped number order within archive state. Current view ordering and capture pending |
| 4.15 | Editable issue properties | capture | B | partial |
| 4.16 | Rich description editing | capture | B | partial |
| 4.17 | One activity and discussion feed | capture | B | partial · two feeds |
| 4.18 | Threaded comments and reactions | capture | B | partial |
| 4.19 | File previews | capture | B | partial · image preview and small stored text or Markdown files. PDF preview and capture pending |
| 4.20 | Subscriber management | capture | B | partial |
| 4.21 | Related and blocking issues | capture | B | partial |
| 4.22 | Parent and sub-issue hierarchy | capture | B | partial |
| 4.23 | Linked pull requests and commits | capture | B | partial |
| 4.24 | Move between teams | unit | A+B | open |
| 4.25 | Duplicate, convert, archive, delete, restore | capture | B | partial · archive, delete and restore |
| 4.26 | Copy identifier, URL, branch, Markdown reference | capture | B | partial · copy menu includes all four references. Capture pending |
| 4.27 | TipTap capabilities extracted from the knowledge editor; Markdown and offline kept | unit | B | open |

### Lists, boards and views (G14)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 4.28 | Virtualized rendering (ADR 0025) | journey | B | open |
| 4.29 | Multi-selection and range selection | journey | B | partial |
| 4.30 | Bulk actions and contextual menus | journey | B | partial |
| 4.31 | Nested filter groups | unit | B | partial |
| 4.32 | Several filter values and operators | unit | B | partial |
| 4.33 | Saved filters and shared views (AT-15) | journey | B | partial |
| 4.34 | Grouping and subgrouping | capture | B | partial |
| 4.35 | Board swimlanes | capture | B | open |
| 4.36 | Column and property visibility | capture | B | partial |
| 4.37 | Completed-issue windows | capture | B | open |
| 4.38 | Empty-group preferences | capture | B | open |
| 4.39 | Personal and team defaults | capture | B | open |
| 4.40 | Table and timeline layouts | capture | B | partial |
| 4.41 | Keyboard navigation and movement (AT-16) | journey | B | partial |
| 4.42 | Board cancellation, off-board drops, conflict recovery, queued updates kept | unit | B | partial · AT-07, AT-08, AT-09 unverified |

### Keyboard and command menu (G13)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 4.43 | One shortcut registry, two keymaps (ADR 0023) | unit | B | partial |
| 4.44 | `Ctrl/Cmd+K`, `C`, `F`, `J`/`K`, `X`, `Space`, `S`/`P`/`A` | journey | B | partial |
| 4.45 | `G I`, `G M`, `G B`, `G R` (Reviews), `G X` (Archives) | journey | B | partial · `G R` and `G X` differ |
| 4.46 | `Shift+S`, `Alt+C`, `Alt+V` | journey | B | open |
| 4.47 | Classic `M` board pickup kept; an accessible equivalent in the Linear map | journey | B | open |
| 4.48 | Every shortcut checked against the capture, Windows and macOS | capture | B | blocked · 0.02 |
| 4.49 | Exit gate: the daily journeys, unaided | capture | B | open |

---

## 5 — Personal productivity, collaboration and planning

Weeks 20 to 38, P1. Exit gate: planning, collaboration and notification results match the reference on identical datasets (AT-14).

### Inbox and notifications (G11)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.01 | Priority and standard inbox | capture | B | partial · workspace, priority and team filters. Priority criteria need comparison |
| 5.02 | Read and unread management | capture | B | partial · group read and unread, unread filter, archive and recovery, workspace mark read. Capture pending |
| 5.03 | Snooze and automatic resurfacing | capture | B | partial · snooze and wake, due items return on refresh. Capture pending |
| 5.04 | Reminders | unit | B | done · private delivery with revision checks, visibility and mute handling in personal-scheduling |
| 5.05 | Notification grouping | capture | B | partial · notifications grouped by issue within each page. Cross-page grouping and capture pending |
| 5.06 | Assignment and subscription triggers | unit | A | partial |
| 5.07 | Mention notifications | unit | A+B | partial |
| 5.08 | Inbox keyboard actions | journey | B | partial · focused J, K, R, H and Enter actions. Journey pending |
| 5.09 | Contextual issue editing from the inbox | capture | B | partial · priority editing through the outbox. Further property edits and capture pending |
| 5.10 | Email, browser and device preferences | capture | B | partial |

### My issues (G11)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.11 | Assigned, Created, Subscribed and Activity, workspace-wide and permission-aware | unit | A+B | done |
| 5.12 | Each tab keeps its own filters, layout and display settings | journey | B | partial · per-tab browser preferences for open, unread, layout and updated date. Browser journey pending |

### Triage

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.13 | Team-level enablement | unit | A | partial · team setting, import, routing, notifications and navigation wired. Transition coverage pending |
| 5.14 | Triage ownership and responsibility schedules | unit | A | open |
| 5.15 | Assignment and routing rules | unit | A | partial |
| 5.16 | Accept, decline, duplicate, snooze | capture | B | partial |
| 5.17 | Wake-up after relevant new activity | unit | A | partial · new comments wake snoozed triage. Other triggering events remain |
| 5.18 | Required-property rules | unit | A | open |
| 5.19 | SLA-based prioritization | unit | A | partial |
| 5.20 | Optional AI suggestions | unit | A | open · after 9.06 |

### Cycles (G15)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.21 | Configurable schedules: start weekday, timezone | unit | A | partial |
| 5.22 | Upcoming cycle generation | unit | A | partial |
| 5.23 | Cooldown periods | unit | A | open |
| 5.24 | Automatic assignment rules | unit | A | partial |
| 5.25 | Carryover and rollover (AT-14) | unit | A | partial |
| 5.26 | Capacity planning | unit | A | partial |
| 5.27 | Historical scope changes | unit | A | open |
| 5.28 | Burndown and completion analysis | unit | A | partial |
| 5.29 | Paused cycles and exceptional dates | unit | A | open |

### Projects and initiatives (G15)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.30 | Multi-team projects under several initiatives | unit | A | partial |
| 5.31 | Project lifecycle and custom statuses | unit | A | partial |
| 5.32 | Milestones and target dates | unit | A | partial |
| 5.33 | Project dependencies | unit | A | partial |
| 5.34 | Project health | unit | A | partial |
| 5.35 | Progress calculations | unit | A | partial |
| 5.36 | Project and initiative updates | unit | A | partial |
| 5.37 | Nested initiatives | unit | A | partial |
| 5.38 | Portfolio views | capture | B | partial |
| 5.39 | Roadmap and timeline editing | capture | B | partial |
| 5.40 | Update reminders | unit | A | open |
| 5.41 | Subscription and Pulse distribution | unit | A+B | partial |

### Documents (G16)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 5.42 | Personal, team, workspace, project and initiative documents | unit | B | partial |
| 5.43 | Nested pages | unit | B | partial |
| 5.44 | Collaborative editing | unit | B | partial |
| 5.45 | Comments and inline discussions | unit | B | partial |
| 5.46 | Revisions and restoration | unit | B | partial |
| 5.47 | Sharing and access control | unit | B | partial |
| 5.48 | Document templates | unit | B | partial |
| 5.49 | Embeds, attachments and cross-references | unit | B | partial |
| 5.50 | Export and printing | journey | B | partial |
| 5.51 | Verk-specific knowledge complexity kept out of standard documents | capture | B | open |
| 5.52 | Exit gate: results match the reference | capture | A+B | open |

---

## 6 — Business features, analytics and the integration ecosystem

Weeks 28 to 48, P1. Exit gate: every active integration works without Linear (AT-17).

### Customers and requests

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 6.01 | Customer organizations and contacts | unit | A | partial |
| 6.02 | Tier and revenue attributes | unit | A | partial |
| 6.03 | Customer links to issues and projects | unit | A | partial |
| 6.04 | Request history and priority | unit | A | partial |
| 6.05 | Demand aggregation | unit | A | partial |
| 6.06 | Customer-impact filtering | unit | A+B | partial |
| 6.07 | Customer-facing progress updates | unit | A | open |

### Releases

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 6.08 | Continuous and scheduled pipelines | unit | A | partial |
| 6.09 | Pipeline stages | unit | A | partial |
| 6.10 | Release ownership | unit | A | open |
| 6.11 | Commit and issue attribution | unit | A | partial |
| 6.12 | Issue-based release tracking | unit | A | partial |
| 6.13 | Release notes | unit | A | partial |
| 6.14 | Release history | unit | A | partial |
| 6.15 | Deployment integration | unit | A | open |

### Insights and dashboards

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 6.16 | Interactive charts | capture | B | partial |
| 6.17 | Custom metrics | unit | A | partial |
| 6.18 | Saved reports | unit | A | partial |
| 6.19 | Shared dashboards | unit | A | partial |
| 6.20 | Historical snapshots | unit | A | partial |
| 6.21 | Cycle time and lead time | unit | A | partial |
| 6.22 | Throughput | unit | A | partial |
| 6.23 | Workload and estimate distribution | unit | A | partial |
| 6.24 | SLA compliance | unit | A | partial |
| 6.25 | Project and initiative progress | unit | A | partial |
| 6.26 | Customer demand | unit | A | partial |
| 6.27 | Scheduled report delivery | unit | A | open |
| 6.28 | Every metric defined by time boundaries, exclusions, transitions and aggregation, and verified independently | unit | A | open |

### Automations

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 6.29 | Trigger, condition and action configuration | unit | A | partial |
| 6.30 | Nested conditions | unit | A | open |
| 6.31 | Scheduled execution | unit | A | open |
| 6.32 | Issue, project and cycle transitions | unit | A | partial |
| 6.33 | Notification and integration actions | unit | A | partial |
| 6.34 | Rule priorities | unit | A | open |
| 6.35 | Execution history | unit | A | partial |
| 6.36 | Dry runs | unit | A | open |
| 6.37 | Loop prevention | unit | A | partial |
| 6.38 | Idempotency and failure recovery | unit | A | partial |
| 6.39 | Synchronous automations and handler ordering preserved | unit | A | done |

### Integrations (G22)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 6.40 | P0 where used: GitHub, GitLab, Slack, email, webhooks (AT-17) | rehearsal | A | partial |
| 6.41 | P1: Sentry, Jira, Microsoft Teams, support systems | rehearsal | A | partial · Sentry only |
| 6.42 | P2: calendar, design tools, document services, marketplace | rehearsal | A | open |
| 6.43 | Every connector: configuration, auth lifecycle, permission changes, diagnostics, retries, disconnect, recovery | rehearsal | A | open |
| 6.44 | Exit gate: active integrations run without Linear | rehearsal | A | open |

---

## 7 — Navigation, administration and the production web release

Weeks 36 to 60, P0 for production. Exit gate: the web release qualification below (G10, G17).

### Canonical URLs (G10, ADR 0024)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 7.01 | `/{workspace}/issue/{identifier}/{slug}` | journey | B | partial · redirects to `/t/…` |
| 7.02 | `/{workspace}/team/{key}/all`, `/active`, `/backlog`, `/triage` | journey | B | partial · Active and Backlog route to the corresponding issue tabs. Live journey pending |
| 7.03 | `/{workspace}/inbox`, `/{workspace}/my-issues/{tab}` | journey | B | partial · workspace inbox and four personal tabs use workspace access. Journey pending |
| 7.04 | `/{workspace}/project/{slug-id}`, `/cycle/{id}`, `/view/{slug-id}`, `/document/{slug-id}` | journey | B | partial · local IDs only |
| 7.05 | `/{workspace}/settings` | journey | B | partial · team Views open settings |
| 7.06 | Identifiers, aliases, fragments and query parameters preserved (AT-06) | journey | B | partial |
| 7.07 | Verk routes keep working through the transition, then redirect | journey | B | open |
| 7.08 | Links on Linear's own domain: rewriting, managed handling or temporary access | review | A+B | open |

### Administration (G17)

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 7.09 | Workspace and team administration | journey | B | partial |
| 7.10 | Invitations and membership approval | unit | A | partial |
| 7.11 | Private-team management | unit | A | open · after 1.02 |
| 7.12 | Guest permissions (AT-13) | unit | A | partial |
| 7.13 | Domain restrictions | unit | A | open |
| 7.14 | Sessions and device management | unit | A | partial |
| 7.15 | OAuth applications | unit | A | partial |
| 7.16 | Personal, workspace and service-account credentials | unit | A | partial · after 1.27 |
| 7.17 | SAML and SCIM | unit | A | partial |
| 7.18 | Audit logs | unit | A | partial |
| 7.19 | Security settings | journey | B | partial |
| 7.20 | Data retention | unit | A | open |
| 7.21 | Backup and restore | rehearsal | A | partial |
| 7.22 | Migration history | journey | B | partial |
| 7.23 | Integration diagnostics | journey | B | partial |
| 7.24 | System health and background jobs | journey | B | partial |

### Visual consistency

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 7.25 | Navigation and sidebar behavior | capture | B | partial |
| 7.26 | Compact issue rows | capture | B | partial |
| 7.27 | Predictable popovers | capture | B | open · after 4.03 |
| 7.28 | Consistent typography | capture | B | partial |
| 7.29 | Accessible focus indicators | journey | B | partial |
| 7.30 | Responsive properties and dialogs | journey | B | open |
| 7.31 | Light and dark themes | capture | B | partial |
| 7.32 | Loading, empty, offline, permission and error states | capture | B | partial |
| 7.33 | Semantic colors, radius and elevation only | unit | B | done |

### Web release qualification

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 7.34 | Qualified: P0 blockers closed, required workflows pass, integrations verified, no permission discrepancy, budgets met, backup and rollback shown, out-of-scope work documented | review | A+B | open |
| 7.35 | Exit gate: a web-first production replacement | review | A+B | open |

---

## 8 — Asks, Reviews and the integration platform

P2, promoted as soon as a team needs it, after the web foundation. Exit gate: request intake and code review work end to end on independently run Verk services.

### Verk Asks

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 8.01 | Request forms and templates | unit | B | partial · intake forms |
| 8.02 | Public and authenticated submission portals | journey | A+B | partial · Ask form |
| 8.03 | Slack and email submission | unit | A | partial |
| 8.04 | Customer and internal requester identities | unit | A | open |
| 8.05 | Configurable routing | unit | A | partial |
| 8.06 | Triage and SLA rules | unit | A | partial |
| 8.07 | Request discussions | unit | B | partial |
| 8.08 | Progress notifications | unit | A | partial |
| 8.09 | Approval flows | unit | A | open |
| 8.10 | Requester-accessible status pages | journey | B | open |
| 8.11 | Administrative controls and audit history | unit | A | partial |

### Verk Reviews

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 8.12 | Pull request discovery | unit | A | partial |
| 8.13 | Repository authorization | unit | A | partial |
| 8.14 | Review inbox | journey | B | open |
| 8.15 | Diff visualization | journey | B | open |
| 8.16 | File navigation | journey | B | open |
| 8.17 | Threaded review comments | unit | B | open |
| 8.18 | CI status | unit | A | open |
| 8.19 | Reviewer assignment | unit | A | open |
| 8.20 | Review criteria | unit | A | open |
| 8.21 | Approval and change-request workflows | unit | A | open |
| 8.22 | Issue linking | unit | A | partial |
| 8.23 | Merge eligibility | unit | A | open |
| 8.24 | Review history | unit | A | open |
| 8.25 | The Git provider stays authoritative for access and merges | unit | A | open |

### Integration platform

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 8.26 | OAuth application registration (ADR 0019) | unit | A | partial |
| 8.27 | Scoped permissions | unit | A | partial |
| 8.28 | Integration manifests | unit | A | open |
| 8.29 | Outbound events | unit | A | partial |
| 8.30 | Supported extension points | unit | A | open |
| 8.31 | Developer documentation | review | A | partial |
| 8.32 | Locally managed integration catalog | journey | B | open |
| 8.33 | Health monitoring and revocation | unit | A | partial |
| 8.34 | Exit gate | review | A+B | open |

---

## 9 — AI and the autonomous development platform

P2, once the domain and permission contracts are stable. Exit gate: AI workflows show correct permissions, reproducibility, isolation and human control, and keep working when a provider is unavailable (AT-18).

### AI foundation

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 9.01 | Provider-independent gateway for cloud and local models | unit | A | open |
| 9.02 | Natural-language issue search | unit | A | open |
| 9.03 | Natural-language filters | unit | A | open |
| 9.04 | Summaries | unit | A | open |
| 9.05 | Duplicate suggestions | unit | A | open |
| 9.06 | Triage recommendations | unit | A | open |
| 9.07 | Issue drafting | unit | A | open |
| 9.08 | Project updates | unit | A | open |
| 9.09 | Document assistance | unit | A | open |
| 9.10 | Workspace question answering | unit | A | open |
| 9.11 | Permission-aware retrieval | unit | A | open |
| 9.12 | Suggested automations | unit | A | open |
| 9.13 | Spending and usage limits | unit | A | open |
| 9.14 | Each capability configurable; tracking and planning work with no AI credentials | unit | A | open |

### Coding agents

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 9.15 | Delegation to result on the claim, heartbeat and result lifecycle | unit | A | partial · the claim lifecycle exists |
| 9.16 | Disposable execution environments | unit | A | open |
| 9.17 | Repository allowlists | unit | A | open |
| 9.18 | Per-task credentials with least privilege | unit | A | open |
| 9.19 | Restricted network access | unit | A | open |
| 9.20 | Time, resource and spending limits | unit | A | open |
| 9.21 | Execution cancellation | unit | A | open |
| 9.22 | Redacted logs | unit | A | open |
| 9.23 | Human review required; an agent never merges or deploys (AT-18) | unit | A | open |
| 9.24 | Complete audit history | unit | A | open |
| 9.25 | Administrator emergency disablement | unit | A | open |

### Review agent and agent platform

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 9.26 | Eligible pull requests analyzed against administrator-defined criteria | unit | A | open · after 8.20 |
| 9.27 | Actionable findings that reference the issue's requirements | unit | A | open |
| 9.28 | Suggested tests and improvements | unit | A | open |
| 9.29 | Human dismissal and resolution | unit | A | open |
| 9.30 | Review history and attribution kept | unit | A | open |
| 9.31 | Installation, skills, delegation, progress, results, approvals and lifecycle over API and MCP | contract | A | partial |
| 9.32 | Exit gate | review | A+B | open |

---

## 10 — Desktop and mobile applications

P2, one shared UI. Exit gate: each platform passes installation, sign-in, offline recovery, notification, deep-link, update and core workflow tests on real devices.

### Platforms

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 10.01 | Tauri desktop for Windows, macOS and Linux; supersedes ADR 0002 | journey | B | open · after G.04 |
| 10.02 | Capacitor for Android and iOS | journey | B | open · after G.04 |
| 10.03 | The browser app and the installable PWA, kept | journey | B | done |

### Desktop

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 10.04 | Workspace server selection | journey | B | open |
| 10.05 | Secure authentication | unit | B | open |
| 10.06 | Native notifications | journey | B | open |
| 10.07 | Deep links | journey | B | open |
| 10.08 | Keyboard integration | journey | B | open |
| 10.09 | Application menus | journey | B | open |
| 10.10 | Multiple windows | journey | B | open |
| 10.11 | File handling | journey | B | open |
| 10.12 | Offline caching and synchronization | unit | B | open |
| 10.13 | Signed updates | review | B | open |
| 10.14 | Crash diagnostics | review | B | open |

### Mobile

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 10.15 | Responsive navigation | journey | B | partial · responsive web |
| 10.16 | Touch-optimized issue editing | journey | B | open |
| 10.17 | Quick issue creation | journey | B | open |
| 10.18 | Camera and file attachments | journey | B | open |
| 10.19 | Share to Verk | journey | B | open |
| 10.20 | Push notifications | journey | B | open |
| 10.21 | Deep links | journey | B | open |
| 10.22 | Offline drafts and queued edits | unit | B | partial · the web outbox |
| 10.23 | Secure session storage | unit | B | open |
| 10.24 | Background synchronization within platform limits | unit | B | open |

### Shared

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 10.25 | Native adapters kept apart from the shared web app; one domain implementation | review | A+B | open |
| 10.26 | Signing and distribution: accounts, certificates, approvals | review | B | blocked · platform accounts |
| 10.27 | Exit gate | journey | B | open |

---

## 11 — Enterprise hardening and final certification

P0 for full-product certification. Exit gate: every product dimension has verified evidence, and no undocumented dependency on Linear remains.

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| 11.01 | Multi-workspace isolation | unit | A | partial |
| 11.02 | Large-workspace performance | unit | A | open |
| 11.03 | High-volume job processing | unit | A | partial |
| 11.04 | Indexing and query optimization | review | A | partial |
| 11.05 | Horizontal application scaling | review | A | open |
| 11.06 | Storage lifecycle management | review | A | open |
| 11.07 | Backup automation | rehearsal | A | partial |
| 11.08 | Disaster recovery | rehearsal | A | open |
| 11.09 | Monitoring and alerting | review | A | partial |
| 11.10 | Security review | review | A+B | open |
| 11.11 | Accessibility validation | journey | B | partial |
| 11.12 | Internationalization readiness | review | B | partial |
| 11.13 | Version upgrades | rehearsal | A | partial |
| 11.14 | Compatibility migration documentation | review | A | open |
| 11.15 | Operator and developer manuals | review | A+B | partial |
| 11.16 | Optional entitlement, usage accounting and administration interfaces | unit | A | open |
| 11.17 | Self-hosted Verk needs no vendor billing infrastructure | unit | A | done |
| 11.18 | Exit gate | review | A+B | open |

---

## Q — Engineering execution and quality assurance

Section 4 of the plan. The gate of every increment: `bunx tsc --noEmit`, `bunx eslint <changed files>`, `bunx vitest run`, `bunx prisma validate`, `bun run db:drift`, `bunx next build --webpack`, and the contract, migration and Playwright suites the change touches.

### Ways of working

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| Q.01 | Contracts approved before backend and frontend run in parallel | review | A+B | open |
| Q.02 | Two-week iterations, each a testable increment and an updated parity inventory | review | A+B | open |
| Q.03 | The twelve engineering rules hold on every change | unit | A+B | done |

### Test layers

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| Q.04 | Unit: domain rules, conversions, transitions, calculations | unit | A+B | done |
| Q.05 | Integration: services, persistence, permissions, events, storage | unit | A | partial |
| Q.06 | Contract: GraphQL SDK, MCP, REST, OAuth, webhooks | contract | A | partial |
| Q.07 | Migration: object graph, historical fidelity, reconciliation | unit | A | partial |
| Q.08 | Browser: journeys, keyboard, responsive | journey | B | partial |
| Q.09 | Visual: reference screenshots, themes, dialogs, layout | capture | B | open |
| Q.10 | Offline: queued operations, retries, conflicts, recovery | unit | B | partial |
| Q.11 | Performance: large datasets, latency, background processing | unit | A | partial |
| Q.12 | Security: permission boundaries, revocation, tenant isolation, files | unit | A | partial |
| Q.13 | Native: device integration, authentication, signed updates | journey | B | open · after 10.01 |
| Q.14 | Disaster recovery: restoration, rollback, upgrade recovery | rehearsal | A | partial |

### Acceptance scenarios

Each becomes a parameterized test over roles, devices, layouts and data volumes.

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| Q.15 | Import RUP-1: identifier, body, timestamps, state and inline image retained | AT-01 | A | open |
| Q.16 | Import the same workspace twice: zero duplicate records | AT-02 | A | open |
| Q.17 | Interrupt a migration during child processing: complete recovery | AT-03 | A | open |
| Q.18 | Import an archived issue older than 30 days: it stays archived | AT-04 | A | open |
| Q.19 | Delete and restore an issue: content and relationships recovered | AT-05 | A | partial · unit-tested, not run end to end |
| Q.20 | Rename a team identifier: historical links still open | AT-06 | A | partial · aliases exist |
| Q.21 | Move an issue between custom columns: the state survives sync | AT-07 | A+B | open |
| Q.22 | Edit an issue offline: it syncs after reconnecting | AT-08 | B | partial |
| Q.23 | Concurrent conflicting edits: controlled resolution | AT-09 | B | partial |
| Q.24 | The Linear SDK against Verk: captured operations succeed | AT-10 | A | open |
| Q.25 | A Linear MCP-compatible client: equivalent behavior | AT-11 | A | open |
| Q.26 | Retry a webhook delivery: one business effect downstream | AT-12 | A | open |
| Q.27 | A guest reaches for private content: denied everywhere | AT-13 | A | open |
| Q.28 | A complete cycle rollover: eligible issues move once | AT-14 | A | open |
| Q.29 | Save and reopen an advanced view: identical | AT-15 | B | open |
| Q.30 | A complete keyboard journey: right actions, focus restored | AT-16 | B | open |
| Q.31 | An issue through Slack or email: one, correctly attributed | AT-17 | A | open |
| Q.32 | Delegate coding work: a reviewed pull request, a recorded result | AT-18 | A | open |
| Q.33 | Restore an infrastructure backup: reconciled database and storage | AT-19 | A | open |
| Q.34 | Roll back after production edits: every accepted change accounted for | AT-20 | A | open |

### Performance budgets

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| Q.35 | Budgets ratified against measured hardware | review | A | open |
| Q.36 | Cached interaction response ≤ 100 ms | unit | A | open |
| Q.37 | Issue-list API p95 ≤ 500 ms | unit | A | open |
| Q.38 | Search API p95 ≤ 750 ms | unit | A | open |
| Q.39 | Standard write API p95 ≤ 750 ms | unit | A | open |
| Q.40 | Real-time update propagation p95 ≤ 2 s | unit | A | open |
| Q.41 | A 10,000-issue virtualized list | unit | B | open |
| Q.42 | A 100,000-issue rehearsal workspace | rehearsal | A | open |
| Q.43 | Lighthouse accessibility ≥ 95 | journey | B | partial |
| Q.44 | Text contrast ≥ 4.5:1 in both themes | unit | B | partial |
| Q.45 | Zero unresolved migration discrepancies | rehearsal | A | open |
| Q.46 | Zero unauthorized data exposure | unit | A | open |
| Q.47 | Zero duplicate migration records | unit | A | open |
| Q.48 | Zero critical workflow regressions | unit | A+B | open |

### Gates and documentation

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| Q.49 | CI runs every gate and the contract, migration and Playwright suites | review | A | partial |
| Q.50 | Chrome DevTools verifies everything visible; no milestone on mocked tests alone | review | B | partial |
| Q.51 | Generated fixtures only; the application database is never seeded (ADR 0016) | unit | A | done |
| Q.52 | Master implementation roadmap | review | A+B | done |
| Q.53 | Feature parity matrix | review | B | partial |
| Q.54 | Architecture decision records | review | A+B | partial |
| Q.55 | Migration and reconciliation specification | review | A | open |
| Q.56 | API compatibility inventory | review | A | open |
| Q.57 | MCP tool compatibility matrix | review | A | open |
| Q.58 | Acceptance-test catalog | review | A+B | partial |
| Q.59 | Integration configuration guides | review | A | partial |
| Q.60 | Security and permission matrix | review | A | partial |
| Q.61 | Performance benchmark report | review | A | partial |
| Q.62 | Backup and disaster recovery runbook | review | A | partial |
| Q.63 | Operator deployment guide | review | A | partial |
| Q.64 | End-user migration guide | review | B | open |
| Q.65 | Release notes and known limitations | review | A+B | partial |

---

## R — Migration, rollout and final acceptance

Section 5 of the plan. Rehearsals are recorded under `docs/process/`.

### Environments and rehearsals

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| R.01 | Four environments: development, integration, staging, production | review | A | partial |
| R.02 | Reversible controls, additive changes, rollback to the previous release | unit | A | partial |
| R.03 | Rehearsal one, data integrity: capture, manifest, import, reconcile, repeat, recover from interruption | rehearsal | A | open |
| R.04 | Rehearsal two, operational transition: ongoing changes, freeze, delta, switch destinations, workflows, rollback, recovery time | rehearsal | A | open |

### Cutover and rollback

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| R.05 | Before the freeze: a cutover lead, snapshot time and high-water mark, counts by type, mappings, hashes; target backup with a proven restore; a shadow copy with outbound effects off | rehearsal | A+B | open |
| R.06 | Final synchronization: Linear the only writer, offline work drained, an overlapping delta, an independent second read | rehearsal | A | open |
| R.07 | The switch: read-only validation, each client and integration repointed once, every accepted write journaled | rehearsal | A+B | open |
| R.08 | A write freeze of 30 minutes or less, or the switch is aborted | rehearsal | A | open |
| R.09 | Rollback before Verk accepts writes: destinations restored, work continues in Linear | rehearsal | A | open |
| R.10 | Rollback after Verk accepts writes: freeze, outbound effects off, snapshots, the cutover journal replayed, both sides verified (AT-20) | rehearsal | A | open |
| R.11 | Documented recovery for a change that cannot be replayed | review | A | open |
| R.12 | The source workspace kept through stabilization, 30 days | review | A+B | open |

### Final release checklist

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| R.13 | All approved parity requirements implemented | review | A+B | open |
| R.14 | All 22 audit gaps resolved or explicitly accounted for | review | A+B | partial · G08 closed |
| R.15 | All supported Linear GraphQL operations verified | contract | A | open |
| R.16 | All supported MCP tool contracts verified | contract | A | open |
| R.17 | All required webhooks and integrations verified | rehearsal | A | open |
| R.18 | The complete historical migration reconciled | rehearsal | A | open |
| R.19 | Files accessible without Linear | rehearsal | A | open |
| R.20 | No unresolved identity or permission discrepancy | review | A | open |
| R.21 | Keyboard shortcuts and daily workflows verified | capture | B | open |
| R.22 | Desktop and mobile applications certified | journey | B | open |
| R.23 | AI and coding-agent controls verified | review | A | open |
| R.24 | Accessibility and performance gates passed | journey | A+B | open |
| R.25 | Security review completed | review | A+B | open |
| R.26 | Database and object-storage restoration demonstrated | rehearsal | A | open |
| R.27 | Two successful migration rehearsals | rehearsal | A | open |
| R.28 | Rollback after new writes demonstrated | rehearsal | A | open |
| R.29 | Administrator and user documentation complete | review | A+B | open |
| R.30 | No required production dependency on Linear remains | review | A+B | open |
| R.31 | Final operational acceptance recorded | review | A+B | open |

---

## G — Repository governance

Section 2.3 of the plan.

| ID | Task | Proof | Owner | Status |
| --- | --- | --- | --- | --- |
| G.01 | The plans consolidated into one authoritative roadmap | review | A+B | done |
| G.02 | The audit findings and the 27-item checklist retained, outside version control | review | A | done |
| G.03 | The parity matrix updated with independently verified evidence | review | B | blocked · 0.02 |
| G.04 | An ADR superseding PWA-only ([0002](decisions/0002-pwa-only-no-native-shells.md)) | review | A+B | open |
| G.05 | An ADR superseding the exclusions of Asks, Reviews, native apps and coding agents | review | A+B | open |
| G.06 | Accepted decisions kept: additive migrations, shared services, offline sync, workflow identity, storage | unit | A | done |
| G.07 | Uncommitted work preserved and brought in through reviewed changes | review | A+B | partial · preserved, review pending |
| G.08 | Captures and migration evidence stay outside version control | review | A | done |
| G.09 | The local origin stays `http://localhost:23817` | unit | A | done |
