# Knowledge, Phases & the Agent Control Plane

Operational documentation for stages 1–6: deployment variables, feature flags,
permission matrices, MCP usage examples, and recovery procedures.

## Feature flags

Flags default to **enabled in development/test** (opt-out with `=0`) and **disabled in
production until explicitly enabled** (opt-in with `=1`) — a deploy never turns on a new
surface silently. Flags are read at request time — no migration is ever required to back
out.

| Flag | Env var | Controls |
| --- | --- | --- |
| Knowledge workspace | `VERK_KNOWLEDGE_WORKSPACE` (prod: `=1` to enable; dev: `=0` to disable) | Spaces, pages, grants, share links, search |
| Phases | `VERK_PHASES` (same) | Phase planning, gates, templates, roadmap, analytics |
| Agent context | `VERK_AGENT_CONTEXT` (same) | Context snapshots, deltas, retrieval routes |
| Public sharing | `VERK_PUBLIC_SHARING` (same) | Share-link creation/resolution (deployment-wide; the per-workspace admin toggle still applies) |
| Realtime collaboration | `VERK_COLLABORATION_URL` (unset = off) | Hocuspocus/Yjs editing; clients fall back to autosave when unset |

## Deployment variables

| Variable | Purpose |
| --- | --- |
| `AUTH_SECRET` | Session + HMAC sealing (share sessions, collab tokens, 2FA) |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob token — required for document assets |
| `NEXT_PUBLIC_VERK_COLLABORATION_URL` | Browser-visible Hocuspocus URL (e.g. `wss://collab.example.com`) |
| `VERK_COLLAB_PORT` | Collab server port (default `4234`) |

### Realtime collaboration server

Run separately from Next.js (the portable Next.js + Neon deployment works without it):

```sh
VERK_COLLAB_PORT=4234 bun scripts/collaboration-server.mts
```

Every socket authenticates with a short-lived HMAC token minted by
`GET /api/workspaces/{id}/knowledge/pages/{pageId}/collab-token` (EDIT required). Yjs
state is transient — durable revisions come from the editor's Markdown flowing through
the standard autosave path, so the server persists nothing and restarts freely.

## Permission matrix (knowledge)

| Capability | View | Comment | Edit | Manage (grants, sharing) |
| --- | --- | --- | --- | --- |
| Workspace owner/admin | ✓ | ✓ | ✓ | ✓ (break-glass reads are logged) |
| WORKSPACE space member | default cap | cap ≥ COMMENT | cap ≥ EDIT | via grant |
| RESTRICTED space | grants only | grants only | grants only | grants only |
| Guest (project-scoped) | linked pages only | — | — | — |
| Service account | scope ceiling (knowledge:read/write/review) + space allowlist | | | |

Document access inherits from its space unless `inheritAccess=false`; then only direct
grants and admins apply. Grants support users, teams, and service accounts with optional
expiry. Access-effective previews: `GET …/pages/{id}/access?userId=` (MANAGE to preview
others).

## MCP

- Legacy team API-key endpoint: `/api/mcp` (unchanged).
- Team-scoped endpoint accepting team API keys **or** service-account credentials:
  `/api/mcp/teams/{teamId}` with `Authorization: Bearer vksa_…`. Service accounts are
  held to their team allowlist, scopes, expiry, and revocation.

```json
// request_context
{ "kind": "phase", "targetId": "phase_id", "tokenBudget": 64000 }
```

Resources: `verk://context/{snapshotId}`, `verk://knowledge/{pageId}` (approved
revision), `verk://issue/{id}`, `verk://phase/{id}`, plus the stage-5 templates:
`verk://workspace/{workspaceId}/knowledge` (access-filtered space map) and the
read-only latest-snapshot resources `verk://project/{projectId}/context`,
`verk://phase/{phaseId}/context`, `verk://issue/{issueId}/context` (serving the
freshest existing pack — `request_context` builds new ones). Tools:
`request_context` (all target kinds; over-budget packs fail with
`CONTEXT_BUDGET_EXCEEDED` naming the oversized items), `context_delta`,
`list_phases`, `evaluate_phase`, `search_knowledge`, `get_knowledge_page`,
`pin_context`, `manage_review`, `propose_change` (idempotency keys + originating
snapshot supported), `proposal_status`.

Webhook delivery covers the same families: `knowledge.*`, `phase.*`, and
`agent.claim.compensated` events dispatch from `knowledge-event-handlers` with
ids-only payloads; subscriptions are opt-in (new hooks default to the
issue-centric set).

## Share links

Passcodes are bcrypt-hashed and travel only via POST; a solved passcode mints a
short-lived HttpOnly · Secure · SameSite=Lax cookie. Workspace admins cap link lifetime
(`PATCH /api/workspaces/{id}/knowledge/settings`). Rate-limited and non-enumerating.

## Recovery procedures

- **Parked document conflict (offline)**: open the page online — the editor shows
  base/local/server versions with auto-merge, keep-mine/keep-theirs, or manual merge.
  Outbox ops park per-document; unrelated documents keep syncing.
- **Orphaned context snapshots**: harmless (immutable audit rows); claims delete their
  orphan on a lost race automatically.
- **Stale assets**: `cleanupOrphanAssets()` in `lib/services/knowledge-assets.ts`
  sweeps storage blobs whose page no longer exists.
- **Diagnostics**: `/t/{team}/settings/system` and `GET /api/teams/{id}/diagnostics`
  include review backlog, share attempts/denies, phase gate failures and overrides,
  context snapshot volume, claim compensations, proposal counts, failed async
  exports, and save conflicts — ids and counts only, never content or credentials.

## Completion pass

Everything in the knowledge/phases/agent plan is implemented; this section maps
the final hardening items to their homes:

- **Knowledge jobs** (`lib/services/knowledge-maintenance.ts`, queued by the daily
  sweep with per-day dedupe keys): review-due reminders to page owners (once per
  day), `knowledge.review.overdue` stale detection events, background revision
  compaction (autosaves older than 7 days that byte-duplicate a newer surviving
  revision; pinned/current/approved revisions excluded), and asynchronous large
  exports — spaces at/above 150 visible pages zip in the job queue, the completed
  job row doubles as the authorized download record
  (`GET …/knowledge/exports/{jobId}`), and the blob URL never appears in any API
  response.
- **Single-page export**: `GET …/knowledge/pages/{pageId}/export` downloads one
  page as Markdown with the same frontmatter as space bundles ("Download this
  page (.md)" in the page sidebar).
- **Agent brief**: `/t/{team}/agent/brief?kind=issue|feature|phase|project&id=…`
  renders exactly the pack an agent would receive — same collection, ranking and
  budgeting via `previewContext()` — without persisting anything. Copy as
  Markdown, Download .md, and "Create snapshot" (the only write path) included;
  linked from issue pages and phase cards.
- **Rate limits** (independent, Postgres-backed): page saves 60/min per user,
  comments 20/min, share page views 30/min per IP+token, exports/imports 10/hour,
  context generation 10/min, collab tokens 30/min.
- **Legacy URLs**: `/t/{team}/docs/{id}` permanently redirects to the canonical
  workspace URL; search and favorites link doc hits through that route.
- **Tiptap round-trip suite**: `tests/unit/knowledge-tiptap-roundtrip.test.ts`
  builds a headless editor from the shared `buildKnowledgeExtensions()` and pins
  markdown → editor → markdown stability for the full lossless subset (known gap:
  images degrade to alt text — no image node in the schema).
- **Webhooks**: `knowledge.*`, `phase.*`, and `agent.claim.compensated` events
  dispatch from `lib/services/knowledge-event-handlers.ts`; new hooks default to
  the issue-centric set (opt-in).
- **GraphQL parity**: spaces, pages, page trees, revisions, reviews, phase-gate
  evaluation, and page/review mutations — all through the same services and
  authorization as REST.
- **MCP parity**: `search_knowledge`, `evaluate_phase`, `pin_context`,
  `manage_review` tools plus the spec'd read-only resource templates
  (`verk://workspace/{id}/knowledge`, `verk://project|phase|issue/{id}/context`).
- **Offline/SW hardening**: cached pages are partitioned per session epoch
  (cookie-hash cache keys), a session change purges `verk-pages` and tells open
  tabs to drop the IndexedDB cache (`purgeOfflineDb`), and share/asset routes are
  explicitly network-only.
- **Collaboration bridge**: non-web canonical saves emit
  `knowledge.page.canonical_changed`; live rooms apply it as one Yjs transaction
  (local unsaved edits win), keeping the canonical revision the single writer.
- **Perf gates**: `scripts/performance-gate.mts` gained knowledge read/search
  (<500ms), phase detail (<500ms), and context generation (<2s) cases;
  `scripts/knowledge-load.mts` is the concurrent-load rehearsal.

## Closure pass (security + parity + UX)

- **MCP scope enforcement**: `knowledgePrincipal(ctx)` makes a service-account
  credential act as ITS OWN policy principal (scope ceiling + space allowlist)
  on every knowledge/context tool and resource — never as its creator. Covers
  search, page reads, snapshots, deltas, reviews, and context builds.
- **`context_delta` authorizes** exactly like snapshot reads (drift reveals
  source ids and revision pins); unauthorized callers get the same 404.
- **Legacy team-document APIs** (`GET/PUT/DELETE /api/teams/{id}/documents/{id}`)
  now enforce the knowledge policy (VIEW/EDIT/MANAGE) — restricted-space pages
  can no longer be read or edited around their grants via the legacy surface.
- **Offline editing**: workspace page saves queue in the IndexedDB outbox when
  offline (`documentSave` ops carry `workspaceId`); the sync engine flushes to
  the workspace PATCH route with `baseMarkdown`, preserving three-way merge and
  conflict parking end to end.
- **Phase management UI** (`/t/{team}/projects/{id}/phases/{phaseId}`): goal and
  dates editing, ordering, add/satisfy/remove gate requirements (all seven
  types), named approvals, scope in/out with baseline drift, and transitions
  with the gate evaluation up front — admins override blockers with a mandatory
  reason. Phase names in the list link here.
- **Context retrieval**: issue/feature packs now include permission-filtered
  full-text results (ACL applied in SQL before ranking; approved revisions only;
  labeled `search`; optional — a search outage never fails a build).
- **OpenAPI + SDK parity**: the public document and `sdk/verk.ts` cover knowledge
  search/read/save/export (sync + 202-queued large exports), phase reports and
  actions, and context packs, with machine codes documented (412 STALE_REVISION,
  409 CONFLICT/GATE_BLOCKED, 422 CONTEXT_BUDGET_EXCEEDED, 429 rate limits).
- **Share commenting**: COMMENT-scope links render a comment form for signed-in
  visitors (`POST /share/{token}/comment`, throttled; the link grants nothing
  beyond commenting).
- **Inline anchored comments**: the editor's 💬 button quotes the selection with
  surrounding context into the comment form (`verk-comment-anchor` bridge);
  anchors are validated, stored on the thread, and rendered as quote blocks.
- **Knowledge favorites**: star toggle on every page header (team favorites,
  kind `doc`); favorites link through the legacy redirect to canonical URLs.
- **E2E cleanup**: `bun scripts/cleanup-e2e-artifacts.mts` removes spec-created
  rows from the demo workspace after local Playwright runs.

## Closure pass 2 (service-account correctness, rollout safety, parity)

- **Tool-level MCP scopes**: `requireWrite(ctx, min, scopes)` — service
  accounts must hold at least one of each tool's required scopes on top of the
  role check (issue writes `issues:write`, planning writes `plans:write`,
  knowledge writes `knowledge:write`, reviews `knowledge:write|review`,
  context reads `issues:read|knowledge:read`, proposals any write scope).
- **Service accounts build context packs**: every collector authorizes service
  accounts directly (live + team-allowlisted + `issues:read`; workspace targets
  require the account's own workspace + a read scope) instead of rejecting
  non-user principals.
- **Document ACL everywhere**: the legacy team documents list API and the phase
  detail's document-target picker both filter through the knowledge policy —
  restricted titles no longer leak.
- **Delta classification**: `context_delta` now reports `revision`, `removed`
  (archived/deleted), `inaccessible` (revoked grant / shrunk guest scope), and
  `added` (newly pinned/linked pages) — never with content for inaccessible
  sources.
- **Knowledge favorites**: a Favorites card on the knowledge home
  (policy-filtered) joins the page-header star; anchored comments were already
  end-to-end (editor 💬 → bridge → storage → quote render).
- **Phase template management + deletion**: "Manage templates" on the phases
  page (save current phases as a template, list, delete — workspace admins) and
  an admin-only danger-zone delete on the phase detail page; `deletePhase`
  gained an optional role gate.
- **API parity**: OpenAPI + SDK now cover spaces, space grants, share links
  (create/revoke), page reviews, assets, and phase templates (CRUD +
  instantiate); GraphQL gained `deletePhase`, `addPhaseRequirement`, and
  `recordPhaseApproval` mutations.
- **Production rollout safety**: all staged-rollout flags are opt-IN in
  production (`VERK_<FLAG>=1`) and opt-out in dev/test — a deploy never turns
  on a new surface silently. Documented in `.env.example`.
