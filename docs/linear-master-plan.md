# VERK — Complete Linear Replacement Development Master Plan

**Version 1.0 · December 2026**

## 1. Executive summary

### Vision

Transform Verk into a complete, independent, self-hosted replacement for Linear, capable of supporting existing Linear users, teams, developers, administrators, integrations and AI agents with minimal migration friction.

A team transitioning from Linear should retain its terminology, workflows, keyboard shortcuts, issue identifiers, historical data, automation behavior and development processes.

Verk will maintain its own branding, design system, infrastructure and product identity.

### Confirmed strategic decisions

| Decision | Direction |
|---|---|
| Product scope | Full product parity, delivered in stages |
| Deployment | Self-hosted first |
| Engineering capacity | Two engineers |
| Application architecture | Incrementally extend the existing Verk application |
| Migration strategy | Background migration followed by a short write freeze |
| Desktop and mobile | Shared responsive UI with native integrations |
| AI coding agents | Isolated execution with pull requests requiring human review |
| API compatibility | Linear-compatible interfaces alongside native Verk interfaces |
| Existing Verk capabilities | Preserve valuable functionality behind appropriate controls |
| Development strategy | Independently releasable milestones with measurable acceptance criteria |
| Reference baseline | Linear functionality and contracts captured against the December 2026 baseline |

### Delivery targets

These are preliminary engineering estimates, assuming two dedicated engineers, timely access to required infrastructure and no major provider restrictions.

| Release | Target | Estimated elapsed time |
|---|---|---|
| R1 — Migration foundation | Reliable import, recovery and data preservation | 8–13 weeks |
| R2 — Developer compatibility | GraphQL, SDK, MCP and webhook compatibility | 14–23 weeks |
| R3 — Daily workflow parity | Core interactive web experience | 24–38 weeks |
| R4 — Production web replacement | Complete web workflows and verified migration | 38–60 weeks |
| R5 — Extended product | Advanced integrations, Asks, Reviews and AI | 58–94 weeks |
| R6 — Complete product | Installed clients, advanced services and final certification | 86–138 weeks |

Re-estimate after the first two milestones using measured implementation throughput. The complete product has a substantially wider scope than the existing 24-week repository roadmap.

---

## 2. Product definition and architecture

### 2.1 Definition of complete replacement

Verk will qualify as a complete replacement when it passes all of the following dimensions.

| Dimension | Acceptance requirement |
|---|---|
| Terminology | All captured customer-facing terminology matches the agreed reference |
| Functionality | Every supported reference workflow has an equivalent tested implementation |
| Data integrity | Every eligible source record and relationship is reconciled |
| User experience | Equivalent interaction patterns, navigation, focus and shortcuts |
| API compatibility | Pinned Linear SDK and captured client operations pass |
| MCP compatibility | Reference tool contracts and agent workflows pass |
| Integrations | Every supported connector passes lifecycle and recovery tests |
| Performance | Agreed latency and scale budgets pass |
| Accessibility | WCAG AA targets and keyboard journeys pass |
| Infrastructure | Independent deployment, backup, restoration and upgrade are verified |
| Independence | No required production workflow depends on an active Linear subscription |
| Migration | Full rehearsal and rollback completed successfully |

Maintain a versioned parity inventory. Every requirement must have an owner, reference evidence, implementation status, automated test and acceptance result.

An unavailable source API, inaccessible historical object or unsupported third-party capability must remain explicitly recorded as a gap until an equivalent solution is demonstrated.

### 2.2 Target technical architecture

Retain the existing technology stack and extend its capabilities.

| Layer | Architecture |
|---|---|
| Web application | Next.js App Router, React and TypeScript |
| Design system | Existing Verk semantic tokens and HeroUI |
| Database | PostgreSQL with Prisma |
| Business logic | Shared domain services |
| Authentication | Existing authentication, workspace credentials, OAuth, SAML and SCIM |
| Native API | Existing REST and team-scoped GraphQL |
| Compatibility API | Dedicated Linear-compatible GraphQL schema |
| Agent interface | Existing MCP server with a Linear-compatible profile |
| Background processing | Existing durable job infrastructure |
| Event processing | Transactional domain events and isolated handlers |
| Offline support | IndexedDB, Dexie, outbox and optimistic concurrency |
| Real-time updates | Existing event streams and optional collaboration service |
| Rich text | Shared TipTap editor with Markdown round-tripping |
| Object storage | Existing storage abstraction with private S3-compatible storage |
| Desktop | Tauri-based desktop client with shared Verk UI |
| Mobile | Capacitor-based iOS and Android clients with shared Verk UI |
| AI | Provider-independent model gateway |
| Coding agents | Independent isolated execution workers |
| Deployment | Docker Compose and existing supported deployment targets |

The existing Next.js server remains responsible for server-rendered and authenticated application behavior. Installed clients will reuse the hosted Verk application through controlled, trusted origins and narrowly scoped native bridges.

### 2.3 Repository governance

The first implementation milestone will consolidate the existing plans into one authoritative roadmap.

- Retain the existing audit findings and 27-item implementation checklist.
- Update the existing parity matrix with independently verified evidence.
- Supersede the PWA-only architectural decision through a new ADR.
- Supersede previous exclusions for Asks, Reviews, native applications and coding agents.
- Preserve accepted decisions covering additive migrations, shared services, offline synchronization, workflow identity and storage.
- Preserve all existing uncommitted development work and incorporate it through reviewed changes.
- Keep confidential workspace captures and migration evidence outside version control.
- Maintain the current local origin at `http://localhost:23817`.

### 2.4 Functional organization

The default navigation will follow this hierarchy.

```text
Workspace
├── Search
├── New issue
├── Inbox
├── My issues
├── Reviews
├── Pulse
├── Favorites
├── Initiatives
├── Projects
├── Views
├── Customers
├── Insights
├── Dashboards
├── Documents
│
├── Teams
│   ├── Team home
│   ├── Issues
│   │   ├── All issues
│   │   ├── Active
│   │   ├── Backlog
│   │   └── Custom views
│   ├── Triage
│   ├── Cycles
│   ├── Projects
│   ├── Views
│   ├── Releases
│   └── Archives
│
├── Workspace settings
├── Team settings
├── Account preferences
└── Administration
```

Visibility and ordering will follow captured reference behavior, team settings, permissions and enabled capabilities.

---

## 3. Development roadmap

### Phase 0 — Reference capture and engineering foundation

**Priority P0 · Weeks 1–2**

Establish the definitive implementation baseline.

#### Deliverables

- Restore authorized live Verk MCP connectivity and verify the intended target workspace.
- Capture Linear workspace configuration, settings, workflows, shortcuts and permission boundaries.
- Capture representative light and dark screenshots for desktop and mobile.
- Pin the Linear SDK, GraphQL schema and MCP tool definitions.
- Inventory existing integrations and client operations.
- Build a versioned feature and contract comparison framework.
- Establish separate development, integration-test and migration-rehearsal environments.
- Record current database schema, deployment configuration and performance measurements.

The observed RUP workspace becomes the first migration acceptance case. Supplement it with sanitized contract fixtures covering workflows that its single visible issue cannot exercise.

#### Immediate engineering corrections

Resolve the existing audit failures before developing additional features.

- Correct the four invalid Linear import queries.
- Resolve ZIP export response typing.
- Handle nullable project references in document export.
- Register the Linear export endpoint in OpenAPI.
- Eliminate failing regression tests.
- Add automated GraphQL document validation against the pinned external schema.

**Exit gate:** Clean repository gates, seven valid importer selections, successful read-only canaries and a verified implementation inventory.

---

### Phase 1 — Domain model and data integrity

**Priority P0 · Weeks 3–6**

Make the underlying data model capable of representing Linear's business rules.

#### Workspace and team structure

Implement or complete:

- Workspace-wide identity and membership.
- Public, private and nested teams.
- Historical team identifiers and aliases.
- Guest and project-specific permissions.
- Workspace and team labels.
- Cross-team projects.
- Multiple initiatives per project.
- Team-specific workflow and estimation settings.
- Workspace-level views and preferences.

#### Workflow state semantics

Use workflow identity as the authoritative column reference while preserving the current coarse status compatibility layer.

| Linear state | Required representation |
|---|---|
| Triage | Enabled team-specific intake state |
| Backlog | Unscheduled backlog |
| Todo | Unstarted work |
| In Progress | Started work |
| Done | Completed work |
| Canceled | Canceled work |
| Duplicate | Reserved duplicate state linked to its canonical issue |

Add explicit system semantics for Triage and Duplicate. Preserve state IDs, custom state names, colors, ordering, default states and transitions.

Maintain the existing two-key reorder wire format and workflow-keyed board behavior.

#### Archive and deletion redesign

Correct the current retention mismatch.

- Separate archived status from soft-deleted status.
- Preserve archived issues until explicitly removed through authorized retention behavior.
- Implement Recently deleted recovery.
- Apply the 30-day deletion window to eligible deleted records.
- Implement configurable automatic closing and archiving.
- Preserve historical state transitions.
- Prevent maintenance jobs from purging archived work.
- Retain offline deletion tombstones.

#### Additive schema extensions

| Entity | Purpose |
|---|---|
| `WorkspaceApiKey` | Workspace-scoped API authentication |
| `ExternalIdentity` | Source identity and historical attribution |
| `SourceMapping` | Durable source-to-Verk identifier mapping |
| `ImportCheckpoint` | Resumable collection and child pagination |
| `ImportException` | Persistent migration discrepancies |
| `IssueStateHistory` | Historical workflow transitions |
| `IssueDeletion` extensions | Recoverable deletion and synchronization |
| `Reminder` | Scheduled personal reminders |
| `RecurringIssue` | Recurring issue rules |
| `ProjectInitiative` | Many-to-many initiative membership |
| `SavedView` extensions | Scope, layout and persisted display configuration |
| `Webhook` extensions | Resource selection and compatibility settings |

Reuse existing equivalent models wherever possible. Every migration must be additive with separately tested backfills.

**Exit gate:** Workflow, retention, permissions and identity invariants pass across UI, REST, GraphQL, MCP and offline synchronization.

---

### Phase 2 — Complete migration and export engine

**Priority P0 · Weeks 5–13**

Build a reliable, repeatable, lossless migration system.

#### Migration pipeline

```text
Connect and authenticate
        ↓
Discover workspace and capabilities
        ↓
Validate source queries and permissions
        ↓
Generate migration manifest
        ↓
Map identities and access
        ↓
Import teams, settings and workflow states
        ↓
Import labels, cycles and planning objects
        ↓
Import issues and historical properties
        ↓
Import comments, reactions and subscribers
        ↓
Resolve relationships and dependencies
        ↓
Transfer attachments and embedded media
        ↓
Rewrite verified internal references
        ↓
Reconcile all records and permissions
        ↓
Apply final delta
        ↓
Verify and approve cutover
```

#### Required migration guarantees

- Preserve original identifiers, source UUID mappings and historical timestamps.
- Preserve source attribution without inventing authors or granting access.
- Reject number collisions during strict migration.
- Import archived work safely.
- Preserve nested comments and reactions.
- Preserve cross-team issue relationships.
- Import project documents, attachments and embedded assets.
- Preserve custom views, templates, settings and automation configuration wherever exposed.
- Page every collection independently.
- Handle source API rate limits and complexity limits.
- Support cancellation, pause, retry and restart.
- Resume child imports without skipping partially imported records.
- Prevent notifications, webhooks and automations during historical replay.
- Reconcile changed, moved and deleted source records before cutover.

Every source record will be mapped by source system, source workspace, resource type and immutable source identifier.

The importer must distinguish `planned`, `running`, `paused`, `partial`, `failed`, `cancelled`, `imported` and `verified` outcomes.

A partial import cannot be reported as verified.

#### File migration

- Process inline media independently of attachment collections.
- Download authorized source assets through server-side storage services.
- Record file size, MIME type and content digest.
- Rewrite embedded references to authorized Verk routes.
- Retain external links to third-party resources.
- Report inaccessible, missing or oversized files individually.

RUP-1's embedded 5,302,372-byte image is a mandatory acceptance test.

#### Export and recovery

Build two separate export capabilities.

1. **Interoperable export** — Linear-compatible CSV, Markdown documents, attachments and a manifest.
2. **Complete Verk backup** — database, object storage, configuration metadata, mappings and restoration instructions.

Large exports must run through background jobs and support pagination, downloadable manifests and integrity verification.

**Exit gate:** Two consecutive imports produce identical reconciled results, repeated execution introduces zero duplicate business effects, and restoration is demonstrated.

---

### Phase 3 — GraphQL, SDK, MCP and webhook compatibility

**Priority P0 · Weeks 8–23**

Make existing developer workflows portable.

#### GraphQL

Implement the accepted dual-schema architecture.

| Endpoint | Responsibility |
|---|---|
| `/api/graphql` | Linear-compatible schema |
| `/api/teams/{teamId}/graphql` | Existing Verk schema |
| `/api/graphql` with `x-verk-schema: verk` | Native compatibility fallback |

Support workspace credentials, raw API-key authorization, OAuth bearer tokens, revocation, rotation and team-specific authorization.

Implement the complete captured GraphQL contract, starting with:

- Viewer, organization, teams and users.
- Issues, states, labels and searchable connections.
- Comments, attachments and reactions.
- Projects, milestones, updates and dependencies.
- Initiatives, cycles and documents.
- Customers, releases and custom views.
- Notifications, subscriptions and webhooks.
- Corresponding creation, update, deletion and batch operations.

Match connection structures, filters, ordering, nullability, dates, scalar values, errors and mutation payloads.

Unsupported operations must be explicitly identifiable. Empty responses must represent genuinely empty accessible results.

#### SDK compatibility

Create automated contract tests using pinned `@linear/sdk` versions.

The expected integration migration should require only the approved endpoint and credential configuration changes for supported consumers.

Compare:

- Query validation.
- Response structures.
- Pagination.
- Mutation effects.
- Error behavior.
- Access restrictions.
- Rate-limit handling.
- Nested relationships.

#### MCP compatibility

Retain the existing Verk server and introduce a dedicated compatibility profile.

| MCP endpoint | Purpose |
|---|---|
| `/api/mcp` | Native Verk capabilities |
| `/api/mcp?tools=linear` | Linear-compatible tool profile |
| `/api/mcp?tools=readonly` | Read-only discovery |

The audited Linear catalog contained 81 tools. The compatibility suite must track that pinned catalog and subsequent reviewed changes.

Implement equivalent behavior for:

- Issue discovery, creation and modification.
- Human-readable identifiers.
- Additive and replacement label operations.
- Comment editing and threaded discussions.
- Team and workspace discovery.
- Statuses, cycles and milestones.
- Documents and content patches.
- Attachments and uploads.
- Templates and saved views.
- Notifications.
- Status updates.
- Releases.
- Reviews and review criteria.
- Agent skills and documentation.
- Permission-sensitive sharing.

Use shared domain services for authorization and mutation behavior.

#### Webhooks

Provide two supported payload formats, `verk` and `linear`.

Complete the Linear-compatible delivery contract with:

- `Linear-Delivery`
- `Linear-Event`
- `Linear-Signature`
- `Linear-Timestamp`
- Actor identity.
- Resource-specific payloads.
- Previous field values.
- Organization and webhook identifiers.
- Resource subscriptions.
- Signed delivery and replay protection.
- Retry scheduling and delivery diagnostics.

**Exit gate:** All captured developer workflows pass against actual Verk endpoints, including access denials, retries and duplicate-delivery tests.

---

### Phase 4 — Complete issue management and daily experience

**Priority P1 · Weeks 12–30**

Develop the primary interface used throughout the working day.

#### Issue creation

Implement a streamlined composer supporting:

- Team and template selection.
- Rich descriptions.
- Property popovers.
- Labels and label groups.
- Parent issues and sub-issues.
- Cycles, projects and milestones.
- Attachments and image paste.
- Automatic drafts.
- Create more.
- Keyboard submission.
- Recurring issues.
- Offline creation and recovery.

#### Issue detail

Provide:

- Breadcrumb navigation.
- Previous and next issue navigation.
- Editable issue properties.
- Rich description editing.
- Unified activity and discussion feed.
- Threaded comments and reactions.
- File previews.
- Subscriber management.
- Related and blocking issues.
- Parent and sub-issue hierarchy.
- Linked pull requests and commits.
- Move between teams.
- Duplicate, convert, archive, delete and restore actions.
- Copy identifier, URL, branch and Markdown reference.

Extract the existing knowledge editor's reusable TipTap capabilities. Preserve Markdown compatibility and offline edits.

#### Lists, boards and views

Complete:

- Virtualized rendering.
- Multi-selection and range selection.
- Bulk actions and contextual menus.
- Nested filter groups.
- Multiple filter values and operators.
- Saved filters and shared views.
- Grouping and subgrouping.
- Board swimlanes.
- Column and property visibility.
- Completed-issue windows.
- Empty-group preferences.
- Personal and team defaults.
- Table and timeline layouts.
- Keyboard-based navigation and movement.

Preserve board cancellation, off-board drop protection, conflict recovery and queued optimistic updates.

#### Keyboard and command menu

Maintain a single shortcut registry with two preferences.

- Linear-compatible keymap, default for new accounts.
- Classic Verk keymap, available through account preferences.

| Shortcut | Target behavior |
|---|---|
| `Ctrl/Cmd + K` | Command menu |
| `C` | Create issue |
| `F` | Filters |
| `J / K` | Navigate |
| `X` | Select |
| `Space` | Preview |
| `S / P / A` | Status, priority and assignee |
| `G I` | Inbox |
| `G M` | My issues |
| `G B` | Backlog |
| `G R` | Reviews |
| `G X` | Archives |
| `Shift + S` | Subscription |
| `Alt + C` | Create from template |
| `Alt + V` | Save view |

Preserve the classic `M` board pickup behavior under the classic keymap. Provide an accessible equivalent under the Linear-compatible map.

Validate all shortcuts against the captured reference and both operating-system conventions.

**Exit gate:** An experienced Linear user can complete the captured daily issue journeys without documentation or workflow-specific retraining.

---

### Phase 5 — Personal productivity, collaboration and planning

**Priority P1 · Weeks 20–38**

#### Inbox and notifications

- Priority and standard inbox.
- Read and unread management.
- Snooze and automatic resurfacing.
- Reminders.
- Notification grouping.
- Assignment and subscription triggers.
- Mention notifications.
- Keyboard actions.
- Contextual issue editing.
- Email, browser and device preferences.

#### My issues

Provide workspace-wide, permission-aware tabs for:

- Assigned.
- Created.
- Subscribed.
- Activity.

Preserve individual filters, layouts and display settings.

#### Triage

Implement:

- Team-level enablement.
- Triage ownership and responsibility schedules.
- Assignment and routing rules.
- Accept, decline, duplicate and snooze.
- Automatic wake-up after relevant new activity.
- Required-property rules.
- SLA-based prioritization.
- Optional AI suggestions.

#### Cycles

Complete:

- Configurable schedules.
- Start weekday and timezone.
- Upcoming cycle generation.
- Cooldown periods.
- Automatic assignment rules.
- Carryover and rollover.
- Capacity planning.
- Historical scope changes.
- Burndown and completion analysis.
- Paused cycles and exceptional dates.

#### Projects and initiatives

Implement complete support for:

- Multi-team projects.
- Multiple initiative associations.
- Project lifecycle and custom statuses.
- Milestones and target dates.
- Project dependencies.
- Project health.
- Progress calculations.
- Project and initiative updates.
- Nested initiatives.
- Portfolio views.
- Roadmap and timeline editing.
- Update reminders.
- Subscription and Pulse distribution.

#### Documents

Unify ordinary documents with reusable knowledge-editor capabilities.

- Personal documents.
- Team and workspace documents.
- Project and initiative documents.
- Nested pages.
- Collaborative editing.
- Comments and inline discussions.
- Revisions and restoration.
- Sharing and access control.
- Document templates.
- Embeds, attachments and cross-references.
- Export and printing.

Avoid exposing optional Verk-specific knowledge-management complexity in standard document workflows.

**Exit gate:** Reconciled planning, collaboration and notification results match the expected reference behavior on identical datasets.

---

### Phase 6 — Business features, analytics and integration ecosystem

**Priority P1 · Weeks 28–48**

#### Customers and requests

- Customer organizations and contacts.
- Tier and revenue attributes.
- Customer-to-issue and project relationships.
- Request history and priority.
- Demand aggregation.
- Customer-impact filtering.
- Customer-facing progress updates.

#### Releases

- Continuous and scheduled pipelines.
- Pipeline stages.
- Release ownership.
- Commit and issue attribution.
- Issue-based release tracking.
- Release notes.
- Release history.
- Deployment integration.

#### Insights and dashboards

- Interactive charts.
- Custom metrics.
- Saved reports.
- Shared dashboards.
- Historical snapshots.
- Cycle and lead time.
- Throughput.
- Workload and estimate distribution.
- SLA compliance.
- Project and initiative progress.
- Customer demand.
- Scheduled report delivery.

Define each metric using explicit time boundaries, exclusions, state transitions and aggregation rules. Verify calculations independently.

#### Automations

Extend the existing automation engine with:

- Trigger, condition and action configuration.
- Nested conditions.
- Scheduled execution.
- Issue, project and cycle transitions.
- Notifications and integrations.
- Rule priorities.
- Execution history.
- Dry runs.
- Loop prevention.
- Idempotency and failure recovery.

Preserve synchronous automation behavior for existing issue mutations and the current domain-event handler ordering.

#### Integration roadmap

| Priority | Integrations |
|---|---|
| P0 when currently used | GitHub, GitLab, Slack, email, webhooks |
| P1 | Sentry, Jira, Microsoft Teams, customer support systems |
| P2 | Calendar, design tools, document services, integration marketplace |

Every connector must support configuration, authentication lifecycle, permission changes, diagnostics, retries, disconnect and recovery.

**Exit gate:** All active workspace integrations operate independently of Linear with verified business outcomes.

---

### Phase 7 — Navigation, administration and production web release

**Priority P0 for production · Weeks 36–60**

#### Canonical URL structure

Implement Linear-compatible routes on the Verk origin.

```text
/{workspace}/issue/{identifier}/{slug}
/{workspace}/team/{key}/all
/{workspace}/team/{key}/active
/{workspace}/team/{key}/backlog
/{workspace}/team/{key}/triage
/{workspace}/inbox
/{workspace}/my-issues/{tab}
/{workspace}/project/{slug-id}
/{workspace}/cycle/{id}
/{workspace}/view/{slug-id}
/{workspace}/document/{slug-id}
/{workspace}/settings
```

Preserve historical identifiers, aliases, fragments and supported query parameters.

Keep existing Verk routes functional during transition and redirect them after the compatibility period.

Third-party links pointing directly to Linear's domain require controlled link rewriting, managed link handling or temporary source access. Verk cannot independently redirect the Linear domain.

#### Administration

Complete:

- Workspace and team administration.
- Invitations and membership approval.
- Private-team management.
- Guest permissions.
- Domain restrictions.
- Sessions and device management.
- OAuth applications.
- Personal, workspace and service-account credentials.
- SAML and SCIM.
- Audit logs.
- Security settings.
- Data retention.
- Backup and restore.
- Migration history.
- Integration diagnostics.
- System health and background jobs.

#### Visual consistency

Preserve Verk's design system while matching the reference application's interaction density and hierarchy.

- Consistent navigation and sidebar behavior.
- Compact issue rows.
- Predictable popovers.
- Consistent typography.
- Accessible focus indicators.
- Responsive properties and dialogs.
- Light and dark themes.
- Loading, empty, offline, permission and error states.

All styling must follow the repository's semantic colors, radius and elevation conventions.

#### Web release qualification

The web product may enter production when:

- All P0 migration and integrity blockers pass.
- All customer-required web workflows pass.
- All active integrations are verified.
- No unresolved permissions discrepancy exists.
- Performance and accessibility budgets pass.
- Backup and rollback are demonstrated.
- Out-of-scope advanced workflows remain explicitly documented.

This milestone permits a web-first replacement for teams whose required workflows are covered.

---

### Phase 8 — Asks, Reviews and advanced operational workflows

**Priority P2, promoted when required · After web foundation**

#### Verk Asks

Develop a self-hosted request-intake system.

- Request forms and templates.
- Public and authenticated submission portals.
- Slack and email submission.
- Customer and internal requester identities.
- Configurable routing.
- Triage and SLA rules.
- Request discussions.
- Progress notifications.
- Approval flows.
- Requester-accessible status pages.
- Administrative controls and audit history.

#### Verk Reviews

Develop a connected code-review workspace.

- Pull request discovery.
- Repository authorization.
- Review inbox.
- Diff visualization.
- File navigation.
- Threaded review comments.
- CI status.
- Reviewer assignment.
- Review criteria.
- Approval and change-request workflows.
- Issue linking.
- Merge eligibility.
- Review history.

The Git provider remains authoritative for repository access and merge permissions.

#### Integration platform

Provide:

- OAuth application registration.
- Scoped permissions.
- Integration manifests.
- Outbound events.
- Supported extension points.
- Developer documentation.
- Locally managed integration catalog.
- Health monitoring and revocation.

**Exit gate:** Request intake and code-review journeys work end to end through independently operated Verk services.

---

### Phase 9 — AI and autonomous development platform

**Priority P2 · After stable domain and permission contracts**

#### AI foundation

Create a provider-independent gateway supporting configured cloud and local inference providers.

Implement:

- Natural-language issue search.
- Natural-language filters.
- Summaries.
- Duplicate suggestions.
- Triage recommendations.
- Issue drafting.
- Project updates.
- Document assistance.
- Workspace question answering.
- Permission-aware retrieval.
- Suggested automations.
- Configurable spending and usage limits.

All AI capabilities remain individually configurable. Core tracking and planning must function without AI credentials.

#### Coding agent architecture

Extend the existing claim, heartbeat and result lifecycle.

```text
User delegates an issue
        ↓
Verify permissions and repository scope
        ↓
Create isolated execution environment
        ↓
Retrieve approved issue and repository context
        ↓
Execute development task
        ↓
Run repository validation
        ↓
Publish proposed changes
        ↓
Open pull request
        ↓
Human review and merge decision
        ↓
Report outcome to Verk
```

Required controls:

- Disposable execution environments.
- Explicit repository allowlists.
- Per-task credentials with minimum permissions.
- Restricted network access.
- Time, resource and spending limits.
- Execution cancellation.
- Redacted logs.
- Human review requirements.
- Complete audit history.
- Administrator emergency disablement.

Coding agents may create pull requests. They cannot independently merge or deploy changes.

#### Review agent

- Analyze eligible pull requests.
- Apply administrator-defined criteria.
- Identify actionable findings.
- Reference relevant issue requirements.
- Suggest tests and improvements.
- Support human dismissal and resolution.
- Preserve review history and attribution.

#### Agent platform

Expose agent installation, skills, delegation, progress events, results, approvals and lifecycle management through supported APIs and MCP.

**Exit gate:** AI workflows demonstrate correct permissions, reproducibility, isolation, human control and graceful operation when providers are unavailable.

---

### Phase 10 — Desktop and mobile applications

**Priority P2 · Shared-UI architecture**

#### Supported platforms

| Platform | Implementation |
|---|---|
| Windows | Tauri desktop |
| macOS | Tauri desktop |
| Linux | Tauri desktop |
| Android | Capacitor mobile |
| iOS | Capacitor mobile |
| Browser | Existing responsive web application |
| Installable web | Existing PWA |

#### Desktop capabilities

- Workspace server selection.
- Secure authentication.
- Native notifications.
- Deep links.
- Keyboard integration.
- Application menus.
- Multiple windows.
- File handling.
- Offline caching and synchronization.
- Signed updates.
- Crash diagnostics.

#### Mobile capabilities

- Responsive navigation.
- Touch-optimized issue editing.
- Quick issue creation.
- Camera and file attachments.
- Share-to-Verk.
- Push notifications.
- Deep links.
- Offline drafts and queued edits.
- Secure session storage.
- Background synchronization within platform limits.

Separate native platform adapters from the shared web application and retain a single domain implementation.

Build signing and public distribution require the appropriate platform accounts, certificates and external approvals. Support independently distributed desktop builds and authorized mobile testing before public-store availability.

**Exit gate:** Supported platforms pass installation, authentication, offline recovery, notification, deep-link, update and core workflow tests on real devices.

---

### Phase 11 — Enterprise hardening and final product certification

**Priority P0 for full-product certification**

Complete operational readiness.

- Multi-workspace isolation.
- Large workspace performance.
- High-volume job processing.
- Database indexing and query optimization.
- Horizontal application scaling.
- Storage lifecycle management.
- Backup automation.
- Disaster recovery.
- Monitoring and alerting.
- Security review.
- Accessibility validation.
- Internationalization readiness.
- Version upgrades.
- Compatibility migration documentation.
- Operator and developer manuals.

Provide optional entitlement, usage accounting and administration interfaces for organizations that require internal usage controls.

Operating a commercial multi-tenant SaaS service and collecting subscription payments remain a separate deployment initiative. Self-hosted Verk will operate without mandatory vendor billing infrastructure.

**Exit gate:** Every supported product dimension has verified implementation evidence and no undocumented dependency on Linear remains.

---

## 4. Engineering execution and quality assurance

### 4.1 Two-engineer delivery model

| Engineer | Primary responsibilities |
|---|---|
| Engineer A — Platform | Data model, importer, APIs, GraphQL, MCP, authentication, integrations, event delivery and infrastructure |
| Engineer B — Product | Navigation, issue experience, editor, planning, collaboration, accessibility, shared clients and visual regression |
| Shared ownership | Architecture reviews, security, testing, migration rehearsal, documentation and release certification |

Backend and frontend work proceed in parallel once their contracts are approved.

Structure delivery around two-week iterations. Each iteration must produce a testable increment and an updated parity inventory.

### 4.2 Engineering rules

Every implementation change must preserve:

- Shared service-layer business logic.
- Explicit authorization and guest visibility.
- Additive database migrations.
- Workflow-keyed column identity.
- Offline outbox and optimistic concurrency.
- Domain events and isolated handlers.
- Private object-storage access.
- Structured logging.
- Existing API compatibility.
- Semantic design-system conventions.
- Empty database initialization.
- Local port `23817`.

Follow the repository's Next.js documentation requirements before implementing application changes.

### 4.3 Automated testing

Establish the following test layers.

| Test layer | Required coverage |
|---|---|
| Unit | Domain rules, conversions, state transitions and calculations |
| Integration | Services, persistence, permissions, events and storage |
| Contract | GraphQL SDK, MCP, REST, OAuth and webhooks |
| Migration | Complete object graph, historical fidelity and reconciliation |
| Browser | User journeys, keyboard navigation and responsive behavior |
| Visual | Reference screenshots, themes, dialogs and layout |
| Offline | Queued operations, retries, conflicts and recovery |
| Performance | Large datasets, API latency and background processing |
| Security | Permission boundaries, revocation, tenant isolation and file access |
| Native | Device integration, authentication and signed application updates |
| Disaster recovery | Backup restoration, rollback and upgrade recovery |

### 4.4 Mandatory acceptance scenarios

| ID | Scenario | Expected result |
|---|---|---|
| AT-01 | Import RUP-1 | Identifier, body, timestamps, state and inline image retained |
| AT-02 | Import identical workspace twice | Zero duplicate records |
| AT-03 | Interrupt migration during child processing | Complete recovery without lost children |
| AT-04 | Import archived issue older than 30 days | Remains archived after maintenance |
| AT-05 | Delete and restore an issue | Original relationships and content recovered |
| AT-06 | Rename a team identifier | Historical links remain accessible |
| AT-07 | Move issue between custom workflow columns | Correct state survives synchronization |
| AT-08 | Edit an issue offline | Correct synchronization after reconnecting |
| AT-09 | Concurrent conflicting edits | Controlled resolution without silent loss |
| AT-10 | Use Linear SDK against Verk | Captured operations succeed |
| AT-11 | Use Linear MCP-compatible client | Equivalent tool behavior and results |
| AT-12 | Retry a webhook delivery | No duplicate downstream business action |
| AT-13 | Access private content as a guest | Access denied consistently |
| AT-14 | Complete cycle rollover | Correct eligible issues move once |
| AT-15 | Save and reopen an advanced view | Identical filter, layout and visibility |
| AT-16 | Execute complete keyboard journey | Correct actions and focus restoration |
| AT-17 | Create issue through Slack or email | One correctly attributed issue |
| AT-18 | Delegate coding work | Reviewed pull request and recorded result |
| AT-19 | Restore infrastructure backup | Reconciled database and object storage |
| AT-20 | Roll back after production edits | All accepted changes accounted for |

Expand these into parameterized tests covering relevant roles, devices, layouts and data volumes.

### 4.5 Performance targets

The following are proposed release budgets. Ratify them against measured hardware during Phase 0.

| Metric | Target |
|---|---:|
| Cached interaction response | ≤100 ms |
| Standard issue-list API p95 | ≤500 ms |
| Search API p95 | ≤750 ms |
| Standard write API p95 | ≤750 ms |
| Normal real-time update propagation p95 | ≤2 seconds |
| Large virtualized list | 10,000 issues |
| Performance rehearsal workspace | 100,000 issues |
| Accessibility Lighthouse score | ≥95 |
| Text contrast | ≥4.5:1 in both themes |
| Unresolved migration discrepancies | 0 |
| Unauthorized data exposure | 0 |
| Duplicate migration records | 0 |
| Critical workflow regression failures | 0 |

Use isolated performance environments and generated test fixtures without introducing an application database seed.

### 4.6 Continuous integration gates

Every implementation increment must pass:

```sh
bunx tsc --noEmit
bunx eslint <changed-files>
bunx vitest run
bunx prisma validate
bun run db:drift
bunx next build --webpack
```

Additionally require the relevant contract, migration and targeted Playwright suites.

Use Chrome DevTools MCP for live inspection, computed styles, responsive verification, console and network review, and accessibility snapshots. The missing DevTools MCP connection requires configuration and a Codex restart or new thread before that verification can be completed.

Do not declare a milestone complete based solely on mocked tests.

### 4.7 Documentation and traceability

Maintain the following engineering deliverables throughout development.

- Master implementation roadmap.
- Feature parity matrix.
- Architecture decision records.
- Migration and reconciliation specification.
- API compatibility inventory.
- MCP tool compatibility matrix.
- Automated acceptance-test catalog.
- Integration configuration guides.
- Security and permission matrix.
- Performance benchmark report.
- Backup and disaster recovery runbook.
- Operator deployment guide.
- End-user migration guide.
- Release notes and known limitations.

The existing technical audit (`.audit/linear-to-drop-2026-12-18.md`) and implementation checklist (`.audit/linear-to-drop-checklist-2026-12-18.csv`) provide the initial engineering backlog.

---

## 5. Migration, rollout and final acceptance

### 5.1 Deployment strategy

Maintain four independent environments.

| Environment | Purpose |
|---|---|
| Development | Local feature implementation |
| Integration | Automated regression and contract testing |
| Staging | Production-equivalent migration rehearsals |
| Production | Approved operational workspace |

Release new capabilities behind reversible controls. Keep changes additive and support rollback to the previous compatible application release.

### 5.2 Migration rehearsal

Perform at least two successful complete rehearsals.

**Rehearsal one — Data integrity**

- Capture authorized source records.
- Generate a complete migration manifest.
- Import all eligible objects.
- Reconcile identities, fields, relationships and files.
- Repeat the import.
- Verify recovery from interrupted jobs.

**Rehearsal two — Operational transition**

- Simulate ongoing changes during the initial copy.
- Perform the final write freeze.
- Apply the final delta.
- Switch integration destinations in the isolated environment.
- Execute business-critical workflows.
- Simulate rollback after new target writes.
- Measure recovery time.

### 5.3 Production cutover sequence

```text
Linear remains the authoritative writer
                ↓
Background import into Verk
                ↓
Independent reconciliation
                ↓
User acceptance testing
                ↓
Short source write freeze
                ↓
Final delta and verification
                ↓
Verk opened for read-only validation
                ↓
Integration and credential switch
                ↓
Verk becomes the authoritative writer
                ↓
Monitoring and reconciliation
                ↓
Linear retirement approval
```

Target a final write freeze of 30 minutes or less, subject to rehearsal measurements. Abort the switch if the tested window cannot be met safely.

### 5.4 Rollback strategy

Before Verk accepts production writes, rollback consists of restoring the previous integration destinations and continuing operation in Linear.

After Verk accepts production writes:

1. Freeze further Verk mutations.
2. Disable outbound integration effects.
3. Preserve database and storage snapshots.
4. Retrieve all accepted changes from the cutover journal.
5. Reconcile those changes into Linear through the rehearsed recovery procedure.
6. Verify records, permissions and integration effects.
7. Restore Linear as the sole writer.

Any change that cannot be replayed automatically requires documented recovery and verification before reopening writes.

Maintain the source workspace through an agreed stabilization period, provisionally 30 days.

### 5.5 Final release checklist

- [ ] All approved parity requirements implemented.
- [ ] All 22 original audit gaps resolved or explicitly accounted for.
- [ ] All supported Linear GraphQL operations verified.
- [ ] All supported MCP tool contracts verified.
- [ ] All required webhooks and integrations verified.
- [ ] Complete historical migration reconciled.
- [ ] Files accessible independently of Linear.
- [ ] No unresolved identity or permission discrepancies.
- [ ] Keyboard shortcuts and daily workflows verified.
- [ ] Desktop and mobile applications certified.
- [ ] AI and coding-agent controls verified.
- [ ] Accessibility and performance gates passed.
- [ ] Security review completed.
- [ ] Database and object-storage restoration demonstrated.
- [ ] Two successful migration rehearsals completed.
- [ ] Post-write rollback demonstrated.
- [ ] Administrator and user documentation complete.
- [ ] No required production dependency on Linear remains.
- [ ] Final operational acceptance recorded.

---

## 6. Immediate development sequence

The first ten implementation packages should execute in this order.

| Order | Package | Completion requirement |
|---|---|---|
| 1 | Stabilize existing working tree | TypeScript, OpenAPI and regression failures resolved |
| 2 | Establish external contract testing | Invalid source queries automatically detected in CI |
| 3 | Repair Linear importer | All seven query documents validated and exercised |
| 4 | Correct archive and deletion semantics | No archived issue can be incorrectly purged |
| 5 | Implement durable identity mapping | Source users, UUIDs and issue numbers preserved |
| 6 | Complete workflow semantics | Duplicate, Triage and custom states reconciled |
| 7 | Complete nested data migration | Comments, history, relationships and assets preserved |
| 8 | Implement migration recovery | Retry, resume, delta and reconciliation independently verified |
| 9 | Deliver workspace API compatibility | Workspace credentials and SDK contracts pass |
| 10 | Deliver MCP and webhook compatibility | Existing agent and integration journeys pass |

Daily interface work can proceed in parallel once the underlying contracts are stable.

**The first release milestone is a completely verified migration of RUP-1 with its original identity, history, embedded media and workflow semantics, followed by an idempotent second import and a successful recovery rehearsal.**

The ultimate milestone is an independently deployable Verk product that allows an organization to retire Linear confidently while preserving its work, developer ecosystem and established operating practices.
