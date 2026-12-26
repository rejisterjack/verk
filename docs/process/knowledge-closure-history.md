# Knowledge, phases and agents — closure history

Historical record, moved out of [the reference doc](../knowledge-phases-agents.md).
These sections log what each hardening pass changed and where it lives; they are
kept for provenance, not as current reference.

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
