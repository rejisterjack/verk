# ADR 0006 — Realtime collaboration is a separate, optional process

- **Status**: accepted
- **Date**: 2026-11

## Context

Concurrent document editing wants live cursors and keystrokes, which needs a
websocket server (Hocuspocus/Yjs). The core deployment (ADR 0001) is a
stateless Next.js app with no long-lived processes — and the canonical document
model must stay the single writer of revisions.

## Decision

Realtime collaboration runs as a **separate, optional process**
(`bun scripts/collaboration-server.mts`), off unless
`VERK_COLLABORATION_URL` is set; clients fall back to autosave when it is
absent. Every socket authenticates with a short-lived HMAC token minted by the
page's `collab-token` route (EDIT required). Yjs state is **transient**: the
server persists nothing. Durable revisions come only from the editor's
Markdown flowing through the standard autosave path, so the canonical revision
stays the single writer. Non-web canonical saves emit
`knowledge.page.canonical_changed`, which live rooms apply as one Yjs
transaction (local unsaved edits win).

## Consequences

- The portable Vercel + Neon deployment works with zero extra infrastructure.
- No dual-write conflicts: the collab server can crash freely and lose nothing.
- Operators who want live collaboration run one more small process.
- ADR-0001's "no separate backend" gains one documented, optional exception.
