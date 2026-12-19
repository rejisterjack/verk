# Data model

The persisted model is `prisma/schema.prisma` (99 models) — that file is the
source of truth; this page explains how the clusters fit together. Migrations
are additive-only; see [migrations.md](migrations.md).

## Core hierarchy

```mermaid
erDiagram
    Workspace ||--o{ Team : contains
    Workspace ||--o{ WorkspaceMember : has
    Team ||--o{ Membership : has
    Team ||--o{ TeamKeyAlias : "old issue keys"
    Team ||--o{ Issue : owns
    Team ||--o{ WorkflowStatus : defines
    Team ||--o{ Label : defines
    Team ||--o{ Project : owns
    Team ||--o{ Cycle : owns
    Issue }o--|| Team : "team-local number"
    Issue }o--o| WorkflowStatus : "board column"
    Issue }o--o| Issue : "parent / sub-issues"
    Issue ||--o{ IssueRelation : "blocks / duplicates"
    Issue }o--o| Project : "optional"
    Issue }o--o| Cycle : "optional"
    Issue ||--o{ Comment : has
    Issue ||--o{ Attachment : has
    Project ||--o{ ProjectPhase : "ordered phases"
    ProjectPhase ||--o{ PhaseRequirement : gates
    ProjectPhase ||--o{ PhaseApproval : approvals
    Project ||--o{ ProjectDependency : "depends on"
    Workspace ||--o{ KnowledgeSpace : knowledge
    KnowledgeSpace ||--o{ Document : "page tree"
    Document ||--o{ DocumentRevision : "append-only history"
    Team ||--o{ Document : "home team"
    Workspace ||--o{ ServiceAccount : scopes
    Team ||--o{ ApiKey : "verk_ keys"
    Issue ||--o| AgentClaim : lease
    Team ||--o{ ContextSnapshot : "immutable packs"
    Workspace ||--o{ ChangeProposal : proposals
```

### Identity and auth

`User` (with `Account`/`Session`/`VerificationToken` from Auth.js), `TwoFactor`
(TOTP secrets, encrypted), `Passkey` (WebAuthn credentials), `TrackedSession`
(the account page's device list), `SamlSeen` (replay guard). A disabled or
erased user loses sessions, password, OAuth and SAML logins, and API keys at
once; their content stays as "Deleted user".

### Tenancy

`Workspace` → `WorkspaceMember` (role per user) → `Team` (mandatory
`workspaceId`, delete-restricted) → `Membership` (role + `guestProjectIds` for
guests). `Invite` (team) and `WorkspaceInvite` carry hashed tokens and expiry.
`ProjectTeam` records which teams contribute to a workspace project.

### Planning

`Project` (dates, status, leads, health) with `Milestone`, `ProjectUpdate`,
and `ProjectDependency` (loops rejected). `Initiative` nests, rolls up
projects, and carries `KeyResult`s. `Cycle` (start/end, cooldown, rollover)
with `CycleCapacity` (per-assignee point capacity). Releases:
`Pipeline` → ordered `PipelineStage`s → `Release` → `IssueRelease` (one
release per issue). `Customer` (tier, ARR — user-entered planning values) with
`CustomerRequest` (demand; one count per customer per issue).

### Work items

`Issue` is the center:

- **Two state concepts**: `status` (coarse — `BACKLOG`, `TODO`, `IN_PROGRESS`,
  `DONE`, `CANCELLED`) and `workflowStatusId` (the team's actual board column;
  a `WorkflowStatus` has a type that maps back to the coarse category). Column
  identity always prefers the workflow status.
- `number` is unique per team (`@@unique([teamId, number])`); `id` is global.
- `revision` powers optimistic concurrency (`If-Match`); `order` is the sort
  key within a column.
- Structure: `parentId` (sub-issues up to 8 levels), `IssueRelation`
  (blocks/related/duplicate…; self-relations and cycles rejected; marking a
  duplicate cancels it and moves watchers), `phaseId`, `milestoneId`.
- Lifecycle timestamps: `startedAt`, `completedAt`, `canceledAt`,
  `archivedAt` (an archived issue stays until somebody deletes it).
  `IssueDeletion` is the tombstone of a deleted issue, and keeps a snapshot
  that can restore it for 30 days; then the daily cron drops the snapshot.
- Around it: `Label`/`IssueLabel` (labels may carry a `group`),
  `IssueTemplate`, `IssueDraft` (private, ≤50 per author per team),
  `Comment` + `CommentReaction`, `Attachment` (Blob metadata; 10 MB, 25 per
  issue), `IssueActivity` (timeline), `IssueSubscription`, `IssueReader`
  (unread state), `IssuePresence`, `IssueLink` (GitHub/GitLab PRs and Sentry),
  `Notification` + `NotificationPreference`, `Favorite` (issues, projects,
  cycles, views, documents, with folders).
- Rules: `Automation` (trigger + conditions + ≤5 actions; never cascades),
  `StatusRule` (on transition to a status, set assignee/label/priority/cycle
  or comment), `TriageRule` (match title/priority/label → route in triage).
- Views and analytics: `SavedView`, `SavedInsight`, `InsightReport`,
  `Dashboard` + `DashboardWidget`, `AnalyticsSnapshot` (daily per team),
  `CycleSnapshot` (daily per running cycle).

### Knowledge workspace

`KnowledgeSpace` (visibility `WORKSPACE`/`RESTRICTED`, default capability) →
space grants (`KnowledgeSpaceGrant`: user/team/guest/service-account subjects,
capability, expiry) → `Document` (a page: Markdown `body`, tree `parentId` +
`position`, lifecycle, `currentRevisionId` vs `approvedRevisionId`, `revision`
for saves, `inheritAccess`). History is append-only: `DocumentRevision`
(restores create a new `RESTORE` revision). Around a page:
`DocumentReview` (pinned to a revision), `DocumentComment` (anchored threads),
`DocumentShareLink` (hashed passcode, scope, expiry), `DocumentGrant` (direct
page grants), `DocumentView`, `DocumentAsset` (private storage; authorized
downloads), `DocumentLink` (page ↔ issue). The legacy team-documents surface
reads the same rows through the knowledge policy. `PageTemplate` holds a
workspace's own page templates (name unique per workspace, canonical Markdown);
the built-in set is static code in `lib/knowledge/templates.ts`.

### Agent control plane

- `AgentClaim` — a coding agent's lease on an issue (compare-and-set take,
  heartbeats, ≤5 claims, expiry frees the issue). `AgentRun` +
  `ToolIdempotencyKey` + `MutationReceipt` record MCP writes: a repeated
  `idempotencyKey` returns the first result; `begin_run`…`undo_run` use the
  journal.
- `ContextSnapshot` + `ContextSnapshotItem` — immutable, permission-filtered
  context packs (Markdown + manifest + content hash); `PhaseBaseline` records
  phase scope baselines.
- `ChangeProposal` + `ApprovalPolicy` — how service accounts change things:
  proposals (`issue.*`, `knowledge.*`, `phase.*`, `context.pin`) gated by
  workspace policies.
- `ServiceAccount` (workspace-scoped: team allowlist, scopes, expiry, hashed
  credential), `ApiKey` (team-scoped `verk_` keys with roles),
  `OAuthApp`/`OAuthCode` (PKCE apps, registered by a team admin or by themselves;
  tokens are scoped, expiring API keys with a refresh credential),
  `IntegrationCredential` (AES-256-GCM vault with rotation metadata).

### Operations

`Webhook` (per team; events list; secret; payload format) + `WebhookDelivery` (every attempt,
status, retry schedule; kept 14 days). `DomainEvent` (90-day fact log) +
`EventHandlerRun` (per-handler outcomes). `BackgroundJob` (kind, payload, lease,
`dedupeKey`, `nextAttemptAt`). `ImportRun` (a Linear import: stage, cursor,
counts, report, step lease) + `ImportMapping` (every source record and the
row it became). `AuditLog` (retention per team, 30 days–2 years
or forever). `RateLimitBucket` (shared counters). `SearchDocument` (lexical +
vector index). `AskLink`/`AskForm` (the public ask form).

## Conventions worth knowing

- Every write path that a person can race on carries `revision` and answers
  409/412 with the current row instead of silently overwriting.
- Deletes are soft where history matters: documents archive, issues archive
  (30-day purge), revisions never disappear.
- Big tables (`Issue`, `Comment`, `IssueActivity`, `Notification`,
  `DomainEvent`) are never retroyped in place — a migration adds a new column
  instead (see [migrations.md](migrations.md)).
- Hot query paths are covered by composite indexes (`teamId + status`,
  `teamId + assigneeId + status`, `teamId + projectId + status`,
  `teamId + order`, `teamId + updatedAt`).
