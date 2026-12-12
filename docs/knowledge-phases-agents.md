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

## History

The completion and closure passes that built these surfaces are recorded in
[process/knowledge-closure-history.md](process/knowledge-closure-history.md).

