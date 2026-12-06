#!/usr/bin/env bun
/**
 * Standalone realtime-collaboration server (Hocuspocus). Run separately from Next.js:
 *
 *   VERK_COLLAB_PORT=4234 bun scripts/collaboration-server.mts
 *
 * Every socket authenticates with a short-lived HMAC token minted by the authorized
 * endpoint (`GET …/knowledge/pages/{id}/collab-token`, EDIT required). Yjs state is
 * transient: durable revisions come from the editor's Markdown flowing through the
 * standard autosave path, so this server persists nothing and can be restarted freely.
 * The portable Next.js + Neon deployment works without it — clients fall back to the
 * autosave/conflict workflow when the URL is unset.
 */
import { Server } from "@hocuspocus/server";

const port = Number(process.env.VERK_COLLAB_PORT ?? 4234);
const { openCollabToken } = await import("../lib/collab-token.ts");

const server = Server.configure({
  async onAuthenticate({ token, documentName }) {
    const opened = openCollabToken(token, documentName);

    if (!opened) {
      throw new Error("Invalid or expired collaboration token");
    }
  },
  async onDisconnect({ documentName }) {
    // Nothing to persist — the canonical Markdown lives in Postgres revisions.
    void documentName;
  },
});

server.listen(port);
console.info(`verk collaboration server listening on :${port}`);
