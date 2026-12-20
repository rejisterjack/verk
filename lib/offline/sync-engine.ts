import { uploadWithProgress } from "@/lib/rich-editor/attachments";
import { getOfflineDb, type OutboxOp } from "@/lib/offline/db";
import { applyDocumentSaveAck } from "@/lib/offline/document-repository";
import { isOfflineEnabled } from "@/lib/offline/feature";
import {
  applyServerAck,
  hasQueuedCreate,
  markConflict,
  notifyIssueSubscribers,
  resolveLocalId,
  type ServerIssue,
} from "@/lib/offline/issue-repository";
import {
  localIdRefs,
  resolveLocalIds,
} from "@/lib/offline/outbox-payload";
import {
  dependencyState,
  failureIsPermanent,
  isComposerOp,
} from "@/lib/offline/sync-logic";

/** A failure the composer must show: no retry can fix it. */
class PermanentOpError extends Error {}

export type SyncState = {
  queued: number;
  inflight: number;
  failed: number;
  sessionExpired: boolean;
};

type SyncListener = (state: SyncState) => void;

const listeners = new Set<SyncListener>();
let sessionExpired = false;
let flushing = false;
let started = false;

const BACKOFF_MS = [1000, 5000, 30000, 120000];
const MAX_ATTEMPTS = 10;

/** Sync telemetry is opt-in: pass ?sync-debug or set localStorage "verk-sync-debug"=1 */
function syncDebugEnabled(): boolean {
  if (typeof window === "undefined") return false;

  try {
    if (new URLSearchParams(window.location.search).has("sync-debug")) {
      return true;
    }

    return window.localStorage.getItem("verk-sync-debug") === "1";
  } catch {
    return false;
  }
}

function syncLog(message: string, detail: Record<string, unknown>) {
  if (!syncDebugEnabled()) return;
  // eslint-disable-next-line no-console -- gated sync telemetry
  console.info(message, detail);
}

/**
 * Issue-targeting ops whose replay can 404 when the issue is gone server-side. The
 * Month 5 ops target other resources (comments, relations, documents) that 404 for
 * their own reasons and are dropped on replay failure like any stale op.
 */
function targetsServerIssue(op: OutboxOp): boolean {
  return op.op !== "create" && op.op !== "draft";
}

async function dropStaleOp(db: ReturnType<typeof getOfflineDb>, op: OutboxOp) {
  syncLog("sync_dropped_stale", { op: op.op, issueId: op.issueId });
  if (op.op === "documentSave") {
    // The op targets a document: clear its pending flag instead of touching issues.
    await db.documents.update(op.issueId, { pendingSave: false });
  } else if (isComposerOp(op)) {
    // A follow-up of an issue that never landed: its bytes go with it.
    if (typeof op.payload.uploadId === "string")
      await db.uploads.delete(op.payload.uploadId);
    if (op.issueId.startsWith("tmp_")) await db.issues.delete(op.issueId);
  } else {
    await db.issues.delete(op.issueId);
  }
  if (op.id != null) await db.outbox.delete(op.id);
}

/**
 * A composer follow-up whose dependency will never resolve, or whose bytes are
 * gone: parked as a permanent failure so the composer can show it. The issue's
 * later ops wait behind it, as behind any failed op.
 */
async function failPermanently(
  db: ReturnType<typeof getOfflineDb>,
  opId: number,
  message: string,
): Promise<FlushResult> {
  await db.outbox.update(opId, {
    status: "failed",
    permanent: true,
    lastError: message,
  });
  syncLog("sync_failed_permanent", { opId, message });

  return "block";
}

/** Resolves a dependency: ready to run, waiting for a create, or abandoned. */
async function resolveDependencies(
  op: OutboxOp,
): Promise<{ mapping: Map<string, string>; state: DependencyState }> {
  const refs = [
    ...localIdRefs(op.payload),
    ...(op.op !== "create" && op.op !== "draft" ? [op.issueId] : []),
    ...(op.dependsOn ? [op.dependsOn] : []),
  ];
  const local = [...new Set(refs)].filter((id) => id.startsWith("tmp_"));
  const mapping = new Map<string, string>();
  const waiting = new Set<string>();

  for (const id of local) {
    const server = await resolveLocalId(id);

    if (server) mapping.set(id, server);
    else if (await hasQueuedCreate(id)) waiting.add(id);
  }
  const state = dependencyState(local, {
    resolved: (id) => mapping.has(id),
    queued: (id) => waiting.has(id),
  });

  return { mapping, state };
}

type DependencyState = ReturnType<typeof dependencyState>;

function emptyState(): SyncState {
  return { queued: 0, inflight: 0, failed: 0, sessionExpired };
}

/**
 * A documentSave answered 409 (a true same-line conflict after the server's merge).
 * Rebase once: fetch the server body, three-way merge it with the queued edit locally,
 * and retry. A second conflict parks the op — with the server and base bodies cached on
 * the document row so the editor can offer keep-local / keep-server / manual merge.
 * Parking never blocks unrelated documents: the outbox blocks chains per resource id.
 */
async function handleDocumentConflict(
  db: ReturnType<typeof getOfflineDb>,
  op: OutboxOp,
): Promise<FlushResult> {
  let serverBody: string | null = null;

  try {
    const res = await fetch(
      typeof op.payload.workspaceId === "string"
        ? `/api/workspaces/${op.payload.workspaceId}/knowledge/pages/${op.issueId}`
        : `/api/teams/${op.teamId}/documents/${op.issueId}`,
      {
        credentials: "same-origin",
      },
    );

    if (res.ok) {
      serverBody = ((await res.json()) as { body?: string }).body ?? null;
    }
  } catch {
    serverBody = null;
  }
  const baseBody =
    typeof op.payload.baseBody === "string" ? op.payload.baseBody : "";
  const localBody = typeof op.payload.body === "string" ? op.payload.body : "";

  if (!op.rebased && serverBody != null) {
    const { mergeThreeWay } = await import("@/lib/three-way-merge");
    const merged = mergeThreeWay(baseBody, localBody, serverBody);

    if (merged.ok) {
      if (op.id != null) {
        await db.outbox.update(op.id, {
          status: "queued",
          rebased: true,
          payload: { ...op.payload, body: merged.text, baseBody: serverBody },
          lastError: undefined,
          nextAttemptAt: undefined,
        });
      }
      await db.documents.update(op.issueId, { body: merged.text });
      syncLog("sync_document_rebased", { documentId: op.issueId });
      scheduleRetryFlush(250);

      return "retry";
    }
  }
  // Park for manual resolution; keep everything the resolution UI needs.
  if (op.id != null) {
    await db.outbox.update(op.id, {
      status: "failed",
      lastError: "conflict",
      attempts: op.attempts + 1,
    });
  }
  if (serverBody != null) {
    await db.documents.update(op.issueId, {
      pendingSave: true,
      conflictServerBody: serverBody,
      conflictBaseBody: baseBody,
    });
  }
  syncLog("sync_document_conflict", { documentId: op.issueId });

  return "block";
}

function retryDelay(attempts: number): number {
  return BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)];
}

/** The server's own words for a refusal (`{ error }`), or null when it said nothing. */
async function errorMessage(res: Response): Promise<string | null> {
  const body = (await res.json().catch(() => null)) as {
    error?: unknown;
  } | null;

  return typeof body?.error === "string" && body.error ? body.error : null;
}

let retryTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleRetryFlush(delayMs: number) {
  if (retryTimer != null) return;

  retryTimer = setTimeout(
    () => {
      retryTimer = undefined;
      void flushOutbox();
    },
    Math.max(delayMs, 250),
  );
}

export function getSyncState(): SyncState {
  return emptyState();
}

export function subscribeSyncState(listener: SyncListener): () => void {
  listeners.add(listener);
  void refreshState().then(listener);

  return () => listeners.delete(listener);
}

async function refreshState(): Promise<SyncState> {
  if (typeof window === "undefined" || !isOfflineEnabled()) {
    return emptyState();
  }
  try {
    const db = getOfflineDb();
    const ops = await db.outbox.toArray();
    const state: SyncState = {
      queued: ops.filter((o) => o.status === "queued").length,
      inflight: ops.filter((o) => o.status === "inflight").length,
      failed: ops.filter((o) => o.status === "failed").length,
      sessionExpired,
    };

    for (const listener of listeners) listener(state);

    return state;
  } catch {
    return emptyState();
  }
}

export function markSessionExpired(value: boolean) {
  sessionExpired = value;
  void refreshState();
}

export async function requestBackgroundSync() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  try {
    // serviceWorker.ready can hang indefinitely when no SW is controlling the page
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => {
        window.setTimeout(() => resolve(null), 1500);
      }),
    ]);

    if (!reg) return;

    const syncManager = (
      reg as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      }
    ).sync;

    if (syncManager?.register) {
      await syncManager.register("verk-outbox");
    }
  } catch {
    // Feature not available — online event + interval cover this
  }
}

async function withOutboxLock<T>(fn: () => Promise<T>): Promise<T | undefined> {
  if (typeof navigator === "undefined" || !navigator.locks?.request) {
    return fn();
  }

  return navigator.locks.request(
    "verk-outbox",
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return undefined;

      return fn();
    },
  );
}

function channelBroadcast(msg: unknown) {
  try {
    const bc = new BroadcastChannel("verk-sync");

    bc.postMessage(msg);
    bc.close();
  } catch {
    // ignore
  }
}

export function startSyncEngine() {
  if (typeof window === "undefined" || !isOfflineEnabled() || started) return;
  started = true;

  window.addEventListener("online", () => {
    markSessionExpired(false);
    void flushOutbox();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      void flushOutbox();
    }
  });

  try {
    const bc = new BroadcastChannel("verk-sync");

    bc.onmessage = (event) => {
      if (event.data?.type === "flush") void flushOutbox();
      if (event.data?.type === "state") void refreshState();
    };
  } catch {
    // ignore
  }

  window.setInterval(() => {
    if (document.visibilityState === "visible" && navigator.onLine) {
      void flushOutbox();
    }
  }, 60_000);

  void flushOutbox();
}

export async function flushOutbox(): Promise<void> {
  if (!isOfflineEnabled() || typeof window === "undefined") return;
  if (!navigator.onLine || sessionExpired) return;
  if (flushing) return;

  await withOutboxLock(async () => {
    if (flushing) return;
    flushing = true;
    try {
      await processQueue();
    } finally {
      flushing = false;
      await refreshState();
      channelBroadcast({ type: "state" });
    }
  });
}

async function processQueue() {
  const db = getOfflineDb();

  // Recover ops orphaned in "inflight" by a crashed or closed tab. We hold the
  // exclusive outbox lock here, so no other flusher is running — any op still
  // marked inflight is stale and must be re-queued or it blocks the state
  // counter forever without ever being retried.
  const inflightIds = await db.outbox
    .where("status")
    .equals("inflight")
    .primaryKeys();

  for (const id of inflightIds) {
    await db.outbox.update(id, { status: "queued" });
  }

  const ops = (await db.outbox.orderBy("createdAt").toArray()).filter(
    (o) => o.status === "queued" || o.status === "failed",
  );

  // Group by issueId; process FIFO globally but skip blocked chains
  const blockedIssues = new Set<string>();
  const byIssue = new Map<string, OutboxOp[]>();

  for (const op of ops) {
    const list = byIssue.get(op.issueId) ?? [];

    list.push(op);
    byIssue.set(op.issueId, list);
  }

  const ordered = ops.slice().sort((a, b) => a.createdAt - b.createdAt);

  let progressed = false;

  for (const op of ordered) {
    if (blockedIssues.has(op.issueId)) continue;
    if (op.lastError === "HTTP 404" && targetsServerIssue(op)) {
      // Stale op left over from before the issue disappeared server-side
      await dropStaleOp(db, op);
      progressed = true;
      continue;
    }
    if (op.lastError === "conflict") {
      // Parked for the user to resolve (keep mine / keep server) — replaying a
      // conflict op can only 409 again, so it never re-enters the queue.
      blockedIssues.add(op.issueId);
      continue;
    }
    if (op.permanent) {
      // Refused for good (the server read it and said no): shown, never retried.
      blockedIssues.add(op.issueId);
      continue;
    }
    if (op.status === "failed" && op.attempts >= MAX_ATTEMPTS) {
      blockedIssues.add(op.issueId);
      continue;
    }
    if (op.nextAttemptAt != null && op.nextAttemptAt > Date.now()) {
      // Backing off — never sleep inline (one failing op must not stall the
      // queue). Hold only this issue's later ops so their ordering holds.
      blockedIssues.add(op.issueId);
      continue;
    }

    // An earlier create may have acked during this pass and remapped this row:
    // always execute the stored row, never the snapshot taken before the loop.
    const fresh = (op.id != null ? await db.outbox.get(op.id) : op) ?? op;

    if (fresh.status !== "queued" && fresh.status !== "failed") continue;

    // Local ids: a follow-up waits for the create it depends on; once that lands
    // the id resolves here, exactly once, through the mapping the ack recorded.
    const { mapping, state } = await resolveDependencies(fresh);

    if (state === "wait") {
      blockedIssues.add(op.issueId);
      continue;
    }
    if (state === "gone") {
      await failPermanently(
        db,
        fresh.id!,
        "The issue this change belonged to was not created",
      );
      blockedIssues.add(op.issueId);
      continue;
    }
    const resolved: OutboxOp = mapping.size
      ? {
          ...fresh,
          issueId: mapping.get(fresh.issueId) ?? fresh.issueId,
          payload: resolveLocalIds(fresh.payload, (id) => mapping.get(id) ?? null)
            .payload,
        }
      : fresh;
    const result = await flushOne(resolved);

    progressed = true;

    // "retry" also blocks the issue: an older op must land before newer ones.
    if (result !== "ok") blockedIssues.add(op.issueId);
  }

  // Re-arm a flush for whichever op is next to become due. Ops that are already
  // due but were held back (blocked chain) or enqueued mid-pass only re-arm when
  // this pass made progress — otherwise a conflict-parked chain would busy-loop.
  const queued = await db.outbox.where("status").equals("queued").toArray();
  let nextAt: number | undefined;

  for (const o of queued) {
    const waitingOnBackoff =
      o.nextAttemptAt != null && o.nextAttemptAt > Date.now();
    const due = waitingOnBackoff
      ? o.nextAttemptAt!
      : progressed
        ? Date.now()
        : null;

    if (due == null) continue;
    if (nextAt == null || due < nextAt) nextAt = due;
  }
  if (nextAt != null) scheduleRetryFlush(nextAt - Date.now());
}

type FlushResult = "ok" | "block" | "retry";

async function flushOne(op: OutboxOp): Promise<FlushResult> {
  const db = getOfflineDb();

  if (op.id == null) return "block";
  await db.outbox.update(op.id, { status: "inflight" });
  await refreshState();

  try {
    const res = await executeOp(op);

    if (res.status === 401) {
      markSessionExpired(true);
      await db.outbox.update(op.id, { status: "queued" });

      return "block";
    }

    if (res.status === 409) {
      const body = (await res.json().catch(() => null)) as {
        issue?: ServerIssue;
        error?: string;
      } | null;

      // Document saves rebase against the server's Markdown, not a revision number:
      // fetch it, three-way merge locally, retry once; park a second conflict for the
      // manual resolution UI. Chain-blocking still only affects this document.
      if (op.op === "documentSave") {
        return handleDocumentConflict(db, op);
      }
      if (isComposerOp(op)) {
        // 409 on a follow-up is the attachment cap: final, not a revision to rebase.
        return failPermanently(
          db,
          op.id,
          body?.error ?? "The issue already has every attachment it allows",
        );
      }

      // A drag or quick edit is the user's latest intent, and the usual conflict
      // source is our own earlier write (rapid successive drags share a base
      // revision). Rebase onto the server revision and retry once; only a second
      // conflict parks the issue for manual resolution.
      const serverRevision = body?.issue?.revision;
      const canRebase =
        !op.rebased &&
        (op.op === "reorder" || op.op === "update") &&
        typeof serverRevision === "number";

      if (canRebase && serverRevision != null) {
        await db.issues.update(op.issueId, { revision: serverRevision });
        await db.outbox.update(op.id, {
          status: "queued",
          rebased: true,
          baseRevision: serverRevision,
          lastError: undefined,
          nextAttemptAt: undefined,
        });
        syncLog("sync_rebased", { op: op.op, issueId: op.issueId });
        scheduleRetryFlush(250);

        return "retry";
      }

      if (body?.issue) {
        await markConflict(op.issueId, body.issue, op.teamId);
      }
      await db.outbox.update(op.id, {
        status: "failed",
        lastError: "conflict",
        attempts: op.attempts + 1,
      });
      syncLog("sync_conflict", { op: op.op, issueId: op.issueId });

      return "block";
    }

    if (res.status === 404 && targetsServerIssue(op)) {
      // 404 = the issue no longer exists server-side (deleted elsewhere or
      // data reset). Replaying can never succeed — drop the queued change and
      // the cached copy instead of retrying until MAX_ATTEMPTS.
      await dropStaleOp(db, op);

      return "ok";
    }

    if (!res.ok) {
      if (isComposerOp(op) && failureIsPermanent(res.status, "composer")) {
        // The server read the upload or schedule and refused it (type, size, a
        // time in the past). Retrying cannot change the answer: park it for the
        // composer to show. Issue writes keep their retry-then-fail path.
        return failPermanently(
          db,
          op.id,
          (await errorMessage(res)) ?? `HTTP ${res.status}`,
        );
      }
      const attempts = op.attempts + 1;
      const failed = attempts >= MAX_ATTEMPTS;
      const delay = retryDelay(attempts);

      await db.outbox.update(op.id, {
        status: failed ? "failed" : "queued",
        attempts,
        lastError: `HTTP ${res.status}`,
        ...(failed ? {} : { nextAttemptAt: Date.now() + delay }),
      });
      if (failed) {
        syncLog("sync_failed", { op: op.op, issueId: op.issueId });

        return "block";
      }

      return "retry";
    }

    if (op.op === "create") {
      const issue = (await res.json()) as ServerIssue;

      await applyServerAck(op.issueId, issue, op.teamId);
    } else if (op.op === "delete") {
      await db.issues.delete(op.issueId);
    } else if (op.op === "documentSave") {
      // The save landed (server merged against baseBody); the cache row is clean.
      const doc = (await res.json()) as {
        title: string;
        body: string;
        updatedAt?: string;
      };

      await applyDocumentSaveAck(op.issueId, doc);
    } else if (op.op === "attachment") {
      // The file is on the server: its bytes leave this device with the op.
      if (typeof op.payload.uploadId === "string")
        await db.uploads.delete(op.payload.uploadId);
    } else if (op.op === "schedule") {
      // The repeat series is set on the server; nothing to merge locally.
    } else if (
      op.op === "comment" ||
      op.op === "setLabels" ||
      op.op === "draft" ||
      op.op === "reaction" ||
      op.op === "relation" ||
      op.op === "subscription" ||
      op.op === "subIssue"
    ) {
      // Side-effect ops — no local issue merge required; the next sync/SSE refresh
      // brings the cached issue (relations, parent) up to date.
    } else if (res.status !== 204) {
      const issue = (await res.json()) as ServerIssue;

      await applyServerAck(op.issueId, issue, op.teamId);

      // The ack row replaces the local one — carry the drop's board column over
      // so the board keeps rendering the card where the user put it instead of
      // snapping back to the server-rendered column until the next refresh.
      if (op.op === "reorder" && typeof op.columnKey === "string") {
        await db.issues.update(op.issueId, { columnKey: op.columnKey });
        notifyIssueSubscribers();
      }
    }

    await db.outbox.delete(op.id);
    syncLog("sync_flush_ok", { op: op.op, issueId: op.issueId });

    return "ok";
  } catch (error) {
    if (error instanceof PermanentOpError) {
      return failPermanently(db, op.id, error.message);
    }
    const attempts = op.attempts + 1;
    const failed = attempts >= MAX_ATTEMPTS;
    const delay = retryDelay(attempts);

    await db.outbox.update(op.id, {
      status: failed ? "failed" : "queued",
      attempts,
      lastError: error instanceof Error ? error.message : "network",
      ...(failed ? {} : { nextAttemptAt: Date.now() + delay }),
    });

    return failed ? "block" : "retry";
  }
}

async function executeOp(op: OutboxOp): Promise<Response> {
  const base = `/api/teams/${op.teamId}/issues`;

  if (op.op === "create") {
    return fetch(base, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...op.payload,
        clientMutationId: op.clientMutationId,
      }),
    });
  }

  if (op.op === "delete") {
    return fetch(`${base}/${op.issueId}`, {
      method: "DELETE",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(op.baseRevision != null
          ? { "If-Match": `"${op.baseRevision}"` }
          : {}),
      },
      body: JSON.stringify({
        revision: op.baseRevision,
        clientMutationId: op.clientMutationId,
      }),
    });
  }

  if (op.op === "comment") {
    return fetch(`${base}/${op.issueId}/comments`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: op.payload.body,
        parentId: op.payload.parentId ?? null,
      }),
    });
  }

  if (op.op === "draft") {
    return fetch(`/api/teams/${op.teamId}/drafts`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: op.payload.fields ?? {},
        draftId: op.payload.draftId ?? null,
      }),
    });
  }

  if (op.op === "attachment") {
    // Resumable in the sense that matters offline: the bytes stay on the device
    // until the server has them, so a dropped connection or a closed tab only
    // delays the upload — the next flush sends it again from the stored blob.
    const uploadId = String(op.payload.uploadId ?? "");
    const row = uploadId ? await getOfflineDb().uploads.get(uploadId) : undefined;

    if (!row) throw new PermanentOpError("The file is no longer on this device");
    let lastProgress = 0;

    const result = await uploadWithProgress(
      `${base}/${op.issueId}/attachments`,
      row.blob,
      {
        filename: row.name,
        onProgress: (sent, total) => {
          const progress = total ? sent / total : 0;

          // Throttle the write: one update per 5% keeps the store small.
          if (progress - lastProgress < 0.05 && progress < 1) return;
          lastProgress = progress;
          if (op.id != null)
            void getOfflineDb().outbox.update(op.id, { progress });
        },
      },
    );

    if (result.status === 0)
      throw new Error((!result.ok && result.message) || "network");

    return new Response(JSON.stringify(result.ok ? (result.json ?? {}) : {}), {
      status: result.status,
      statusText: result.ok ? "OK" : result.message,
    });
  }

  if (op.op === "schedule") {
    return fetch(`${base}/${op.issueId}/schedule`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(op.payload),
    });
  }

  if (op.op === "setLabels") {
    return fetch(`${base}/${op.issueId}/labels`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labelIds: op.payload.labelIds ?? [] }),
    });
  }

  // ---- Month 5: state-based additive ops ----------------------------------------------

  if (op.op === "reaction") {
    // `active` makes the endpoint idempotent: replaying a crashed op re-applies the
    // desired state instead of blindly toggling it off.
    return fetch(`${base}/${op.issueId}/reactions`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        commentId: op.payload.commentId,
        emoji: op.payload.emoji,
        active: op.payload.active === true,
      }),
    });
  }

  if (op.op === "relation") {
    if (op.payload.action === "remove" && op.payload.relationId) {
      return fetch(`${base}/${op.issueId}/relations/${op.payload.relationId}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
    }

    return fetch(`${base}/${op.issueId}/relations`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: op.payload.type,
        toIssueId: op.payload.toIssueId,
      }),
    });
  }

  if (op.op === "subscription") {
    return fetch(`${base}/${op.issueId}/subscription`, {
      method: op.payload.subscribed === true ? "POST" : "DELETE",
      credentials: "same-origin",
    });
  }

  if (op.op === "subIssue") {
    return fetch(`${base}/${op.issueId}/sub-issues`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: op.payload.parentId ?? null }),
    });
  }

  if (op.op === "documentSave") {
    // The op's issueId field carries the document id. Workspace knowledge pages
    // save through the workspace PATCH route (baseMarkdown merge + revision
    // precondition); legacy team docs keep the PUT below. In both a true
    // same-line conflict comes back 409 and is rebased/parked. `force` is
    // client-side only (parked-conflict resolution): it writes the chosen text
    // as-is with no merge base.
    if (typeof op.payload.workspaceId === "string") {
      return fetch(
        `/api/workspaces/${op.payload.workspaceId}/knowledge/pages/${op.issueId}`,
        {
          method: "PATCH",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...(op.payload.title ? { title: op.payload.title } : {}),
            body: op.payload.body,
            ...(op.payload.force
              ? { force: true }
              : typeof op.payload.baseBody === "string"
                ? { baseMarkdown: op.payload.baseBody }
                : {}),
          }),
        },
      );
    }

    return fetch(`/api/teams/${op.teamId}/documents/${op.issueId}`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: op.payload.title,
        body: op.payload.body,
        ...(typeof op.payload.baseBody === "string"
          ? { baseBody: op.payload.baseBody }
          : {}),
        projectId: op.payload.projectId ?? null,
        initiativeId: op.payload.initiativeId ?? null,
      }),
    });
  }

  // update | reorder
  return fetch(`${base}/${op.issueId}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(op.baseRevision != null
        ? { "If-Match": `"${op.baseRevision}"` }
        : {}),
    },
    body: JSON.stringify({
      ...op.payload,
      revision: op.baseRevision,
      clientMutationId: op.clientMutationId,
      ...(op.op === "reorder"
        ? { status: op.payload.status, order: op.payload.order }
        : {}),
    }),
  });
}
