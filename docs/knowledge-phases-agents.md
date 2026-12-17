# Knowledge, Phases & the Agent Control Plane

Operational documentation for stages 1–6: deployment variables, feature flags,
permission matrices, MCP usage examples, and recovery procedures.

## Feature flags

Two of the four staged surfaces — **phases** and the **knowledge workspace** — are **off
unless opted in** with `1` ([ADR 0017](decisions/0017-linear-drop-in-parity.md)): they
overlap Linear's project milestones and Docs. The other two (agent context, public sharing)
stay GA and **on unless switched off** with `0`
([ADR 0011](decisions/0011-staged-surfaces-ga-opt-out-flags.md)). Flags are read at
request time — no migration is ever required to back
out. A switched-off surface disappears whole: its pages, its REST routes (404), its MCP
tools and resources (not offered) and its GraphQL fields (`NOT_FOUND`).

| Flag | Env var | Controls |
| --- | --- | --- |
| Knowledge workspace | `VERK_KNOWLEDGE_WORKSPACE` (`1` to switch on) | Spaces, pages, grants, share links, search |
| Phases | `VERK_PHASES` (`1` to switch on) | Phase planning, gates, templates, roadmap, analytics |
| Agent context | `VERK_AGENT_CONTEXT` (`0` to switch off) | Context snapshots, deltas, retrieval routes |
| Public sharing | `VERK_PUBLIC_SHARING` (`0` to switch off) | Share-link creation/resolution (deployment-wide; the per-workspace admin toggle still applies) |
| Realtime collaboration | `VERK_COLLABORATION_URL` (unset = off) | Hocuspocus/Yjs editing; clients fall back to autosave when unset |

## Deployment variables

| Variable | Purpose |
| --- | --- |
| `AUTH_SECRET` | Session + HMAC sealing (share sessions, collab tokens, 2FA) |
| `BLOB_READ_WRITE_TOKEN` | Vercel Blob token — required for document assets when no S3 store is configured |
| `S3_ENDPOINT` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | The same files on an S3-compatible store (RustFS, MinIO) instead; private, streamed through the app. Any `S3_*` variable selects this driver |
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

## Media, Word and PDF, templates

Everything below writes canonical Markdown — the stored body stays portable and
searchable, and the Markdown round-trip suite (`tests/unit/knowledge-tiptap-roundtrip.test.ts`)
pins each form:

- **Images** are `![alt](src)` with `src` pointing at the page's authorized asset
  route (`…/assets/{id}/content?name=…`), so they render for anyone who may view
  the page and never expose a raw storage URL. Pasting or dropping an image in the
  editor uploads it as a page asset (EDIT on the page, 10 MB, MIME signature
  checked) and inserts the reference; the toolbar's image button does the same from
  a file picker. Images written mid-sentence stay inline; one on its own line is
  its own paragraph.
- **Embeds** (YouTube, Vimeo, Loom, Figma) are the image syntax with the alt
  sentinel `embed`: `![embed](https://www.youtube-nocookie.com/embed/…)`. Watch and
  share URLs are normalized to the embeddable form on the way in (`lib/knowledge/embeds.ts`),
  and the canonical form is what gets stored: `normalizeMarkdown` rewrites
  `![embed](…)` references, so a page saved from source mode, the API or MCP ends up
  with the embeddable URL too (outside code fences, where the text is an example).
  Only `https` addresses of known providers become iframes — anything else stays a
  plain link, and a sentinel for an unknown provider stays a plain image reference
  so the URL never disappears. Pasting a video or Figma link on its own inserts the
  embed.
- **Word**: *Import .docx* turns a Word document into Markdown (headings,
  emphasis, lists and task boxes, quotes, code, tables, links; `lib/knowledge/docx.ts`,
  no extra dependency — a .docx is a ZIP of XML). *Download as Word* renders the
  page as a .docx with real heading styles, list numbering, a bordered table and
  clickable links. Importing replaces the page's content after a confirmation.
- **PDF**: *Download as PDF* opens a print view (`…/pages/{id}/print`) with a title
  block, a table of contents and print typography, and opens the browser's print
  dialog once the body is rendered — Save as PDF is a destination there.
- **One renderer everywhere**: the read-only view, Preview and the print view render the
  body through the same Tiptap pipeline the editor uses (`KnowledgePageBody`), so tables,
  task boxes, images and embeds look identical for viewers, in Preview and on paper. The
  contents links and the heading ids they target come from one `headingAnchor` helper.
- **Workspace templates**: *Save as template* (page sidebar, editors) stores the
  editor's **live draft** — including edits not yet saved — as a workspace template
  (`PageTemplate`; names unique per workspace, any member can save, the author or a
  workspace admin can delete). New-page and new-subpage pickers list the built-in
  templates first, then the workspace's own. REST: `/api/workspaces/{id}/page-templates`.

## Recovery procedures

- **Parked document conflict (offline)**: open the page online — the editor shows
  base/local/server versions with auto-merge, keep-mine/keep-theirs, or manual merge.
  Outbox ops park per-document; unrelated documents keep syncing.
- **Orphaned context snapshots**: harmless (immutable audit rows); claims delete their
  orphan on a lost race automatically.
- **Stale assets**: `cleanupOrphanAssets()` in `lib/services/knowledge-assets.ts`
  sweeps stored objects whose page no longer exists.
- **Diagnostics**: `/t/{team}/settings/system` and `GET /api/teams/{id}/diagnostics`
  include review backlog, share attempts/denies, phase gate failures and overrides,
  context snapshot volume, claim compensations, proposal counts, failed async
  exports, and save conflicts — ids and counts only, never content or credentials.

## History

The completion and closure passes that built these surfaces are recorded in
[process/knowledge-closure-history.md](process/knowledge-closure-history.md).
