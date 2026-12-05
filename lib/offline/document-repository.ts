import {
  getOfflineDb,
  type LocalDocument,
  type OutboxOp,
} from "@/lib/offline/db";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { newClientMutationId } from "@/lib/offline/ids";
import { buildDocumentSavePayload } from "@/lib/offline/outbox-payload";
import {
  mergeDocumentSave,
  queuedOpSuperseded,
} from "@/lib/offline/sync-logic";

/**
 * Offline document support: a local cache so a document can be read while offline, and
 * a queue for saves made offline. Saves are per-document last-write-wins, and a newer
 * save keeps the ORIGINAL baseBody of the chain so the server's three-way merge still
 * compares against what the user actually started editing from.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

export function subscribeDocuments(listener: Listener): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function notifyDocuments() {
  for (const listener of listeners) listener();
}

/** Cache a document as the server last returned it (used when hydration loads docs). */
export async function cacheDocument(doc: LocalDocument): Promise<void> {
  if (!isOfflineEnabled() || typeof window === "undefined") return;

  const db = getOfflineDb();

  await db.documents.put({ ...doc, pendingSave: false });
}

export async function getCachedDocument(
  documentId: string,
): Promise<LocalDocument | undefined> {
  if (!isOfflineEnabled() || typeof window === "undefined") return undefined;

  return getOfflineDb().documents.get(documentId);
}

export type QueueDocumentSaveInput = {
  teamId: string;
  documentId: string;
  title: string;
  body: string;
  /** The body this edit started from; the server merges against it. */
  baseBody: string | null;
  projectId?: string | null;
  initiativeId?: string | null;
};

/**
 * Queue a document save made while offline. The op's `issueId` field carries the
 * document id (the outbox is keyed by target id, whatever the resource).
 */
export async function queueDocumentSave(
  input: QueueDocumentSaveInput,
): Promise<void> {
  if (!isOfflineEnabled() || typeof window === "undefined") return;

  const db = getOfflineDb();
  const payload = buildDocumentSavePayload(input);
  const queued = await db.outbox
    .where("issueId")
    .equals(input.documentId)
    .filter((o) => o.op === "documentSave" && o.status !== "inflight")
    .toArray();
  // A newer save wins, but the chain's original base survives for a correct merge.
  const mergedPayload =
    queued.length > 0
      ? mergeDocumentSave(
          queued.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b)),
          { payload },
        )
      : payload;
  const staleIds = queued
    .filter((o) =>
      queuedOpSuperseded(o, { op: "documentSave", payload: mergedPayload }),
    )
    .map((o) => o.id!)
    .filter((id) => id != null);

  if (staleIds.length) await db.outbox.bulkDelete(staleIds);

  await db.outbox.add({
    teamId: input.teamId,
    op: "documentSave",
    issueId: input.documentId,
    payload: mergedPayload,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  } satisfies OutboxOp);

  await db.documents.put({
    id: input.documentId,
    teamId: input.teamId,
    title: input.title,
    body: input.body,
    projectId: input.projectId ?? null,
    initiativeId: input.initiativeId ?? null,
    updatedAt: new Date().toISOString(),
    pendingSave: true,
  });

  notifyDocuments();
  const { flushOutbox, requestBackgroundSync } =
    await import("@/lib/offline/sync-engine");

  void requestBackgroundSync();
  if (navigator.onLine) void flushOutbox();
}

/** Ack path: the save landed server-side; the cache row is clean again. */
export async function applyDocumentSaveAck(
  documentId: string,
  saved: { title: string; body: string; updatedAt?: string },
): Promise<void> {
  if (!isOfflineEnabled() || typeof window === "undefined") return;

  await getOfflineDb().documents.update(documentId, {
    title: saved.title,
    body: saved.body,
    updatedAt: saved.updatedAt ?? new Date().toISOString(),
    pendingSave: false,
  });
  notifyDocuments();
}
