import {
  getOfflineDb,
  ISSUES_CACHE_CAP,
  lastSyncKey,
  type LocalDraft,
  type LocalIssue,
  type OutboxOp,
} from "@/lib/offline/db";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { staleLocalRowIds } from "@/lib/offline/reconcile";
import {
  isTmpIssueId,
  newClientMutationId,
  newTmpIssueId,
} from "@/lib/offline/ids";
import {
  buildCreateOutboxPayload,
  buildDraftPayload,
  buildUpdateOutboxPayload,
  normalizeDueDate,
  type CreateIssueLocalInput,
  type UpdateIssueLocalPatch,
} from "@/lib/offline/outbox-payload";

export type ServerIssue = {
  id: string;
  teamId?: string;
  number: number;
  title: string;
  description?: string;
  status: string;
  workflowStatusId?: string | null;
  priority: string;
  estimate?: string;
  dueDate?: string | Date | null;
  order: number;
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
  parentId?: string | null;
  labels?: Array<{ labelId?: string; label?: { id: string } }>;
  creatorId?: string;
  revision?: number;
  updatedAt?: string;
  createdAt?: string;
  assignee?: LocalIssue["assignee"];
};

type Listener = () => void;

const listeners = new Set<Listener>();

export function subscribeIssues(listener: Listener): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function notify() {
  for (const listener of listeners) listener();
}

export { notify as notifyIssueSubscribers };

function toLocal(
  issue: ServerIssue,
  teamId: string,
  syncStatus: LocalIssue["syncStatus"] = "synced",
): LocalIssue {
  const dueRaw =
    issue.dueDate instanceof Date
      ? issue.dueDate.toISOString()
      : typeof issue.dueDate === "string"
        ? issue.dueDate
        : null;
  const labelIds =
    issue.labels
      ?.map((l) => l.labelId ?? l.label?.id)
      .filter((id): id is string => Boolean(id)) ?? undefined;

  return {
    id: issue.id,
    teamId,
    number: issue.number ?? null,
    title: issue.title,
    description: issue.description ?? "",
    status: issue.status,
    priority: issue.priority,
    estimate: issue.estimate ?? "NONE",
    dueDate: normalizeDueDate(dueRaw),
    order: issue.order,
    assigneeId: issue.assigneeId ?? null,
    cycleId: issue.cycleId ?? null,
    projectId: issue.projectId ?? null,
    parentId: issue.parentId ?? null,
    labelIds,
    creatorId: issue.creatorId ?? "",
    revision: issue.revision ?? 0,
    updatedAt: issue.updatedAt ?? new Date().toISOString(),
    createdAt: issue.createdAt ?? new Date().toISOString(),
    syncStatus,
    assignee: issue.assignee ?? null,
  };
}

async function enqueue(op: Omit<OutboxOp, "id">) {
  const db = getOfflineDb();

  await db.outbox.add(op);
  notify();
  const { flushOutbox, requestBackgroundSync } =
    await import("@/lib/offline/sync-engine");

  void requestBackgroundSync();
  if (typeof navigator !== "undefined" && navigator.onLine) {
    void flushOutbox();
  }
}

/**
 * Move/edit ops are last-write-wins: a new drag or quick edit replaces the queued
 * update/reorder ops for that issue instead of piling up behind them. Without this,
 * rapid successive drags all carry the same base revision and every op after the
 * first successful ack conflicts. Additive ops (comments, labels, drafts) are kept.
 */
async function supersedeMoveOps(issueId: string) {
  const db = getOfflineDb();
  const staleIds = await db.outbox
    .where("issueId")
    .equals(issueId)
    .filter(
      (o) =>
        (o.op === "update" || o.op === "reorder") &&
        (o.status === "queued" || o.status === "failed"),
    )
    .primaryKeys();

  if (staleIds.length) await db.outbox.bulkDelete(staleIds);
}

async function evictOldest(teamId: string) {
  const db = getOfflineDb();
  const count = await db.issues.where("teamId").equals(teamId).count();

  if (count <= ISSUES_CACHE_CAP) return;

  const excess = count - ISSUES_CACHE_CAP;
  const oldest = await db.issues
    .where("teamId")
    .equals(teamId)
    .sortBy("updatedAt");

  const toDelete = oldest
    .filter((i) => i.syncStatus === "synced")
    .slice(0, excess)
    .map((i) => i.id);

  if (toDelete.length) await db.issues.bulkDelete(toDelete);
}

export async function upsertTeam(team: {
  id: string;
  slug: string;
  name: string;
}) {
  if (!isOfflineEnabled() || typeof window === "undefined") return;
  await getOfflineDb().teams.put(team);
}

export async function hydrateIssuesFromServer(
  teamId: string,
  issues: ServerIssue[],
) {
  if (!isOfflineEnabled() || typeof window === "undefined") return;

  const db = getOfflineDb();
  await db.transaction("rw",db.issues,async()=>{
  const teamRows = await db.issues.where("teamId").equals(teamId).toArray();
  const byId=new Map(teamRows.map(row=>[row.id,row]));
  const pendingIds = new Set(
    teamRows
      .filter((i) => i.syncStatus !== "synced")
      .map((i) => i.id),
  );

  const rows = issues
    .filter((i) => !pendingIds.has(i.id) && (!i.teamId || i.teamId===teamId) && (byId.get(i.id)?.revision??-1)<=(i.revision??0))
    .map((i) => toLocal(i, teamId, "synced"));

  // A cached row can outlive the issue it mirrors: it then keeps its old id
  // forever, wins by-number dedupe and every write against it 404s. Whenever the
  // server claims a number under a different id, the cached row is stale — evict it.
  const staleIds = staleLocalRowIds(
    issues.map((i) => ({ id: i.id, number: i.number ?? null })),
    teamRows,
  );

    if (staleIds.size) await db.issues.bulkDelete([...staleIds]);
    if (rows.length) await db.issues.bulkPut(rows);
  });

  await evictOldest(teamId);
  notify();
}

export async function listLocalIssues(
  teamId: string,
  filters?: {
    status?: string | string[];
    priority?: string;
    cycleId?: string;
    search?: string;
    labelIds?: string[];
  },
): Promise<LocalIssue[]> {
  const db = getOfflineDb();
  let rows = await db.issues.where("teamId").equals(teamId).toArray();

  rows = rows.filter((i) => i.syncStatus !== "tombstone");

  if (filters?.status) {
    const set = new Set(
      Array.isArray(filters.status) ? filters.status : [filters.status],
    );

    rows = rows.filter((i) => set.has(i.status));
  }
  if (filters?.priority) {
    rows = rows.filter((i) => i.priority === filters.priority);
  }
  if (filters?.cycleId) {
    rows = rows.filter((i) => i.cycleId === filters.cycleId);
  }
  if (filters?.labelIds) {
    const set = new Set(filters.labelIds);

    rows = rows.filter((issue) =>
      (issue.labelIds ?? []).some((id) => set.has(id)),
    );
  }
  if (filters?.search) {
    const q = filters.search.toLowerCase();
    const asNumber = /^\d+$/.test(filters.search)
      ? Number(filters.search)
      : null;

    rows = rows.filter(
      (i) =>
        i.title.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q) ||
        (asNumber != null && i.number === asNumber),
    );
  }

  return rows.sort(
    (a, b) => a.order - b.order || (a.number ?? 0) - (b.number ?? 0),
  );
}

export async function getLocalIssue(
  teamId: string,
  issueIdOrNumber: string | number,
): Promise<LocalIssue | undefined> {
  const db = getOfflineDb();

  if (typeof issueIdOrNumber === "string") {
    const byId = await db.issues.get(issueIdOrNumber);

    if (byId && byId.teamId === teamId) return byId;
  }

  const number =
    typeof issueIdOrNumber === "number"
      ? issueIdOrNumber
      : Number(issueIdOrNumber);

  if (!Number.isFinite(number)) return undefined;

  return db.issues
    .where("teamId")
    .equals(teamId)
    .filter((i) => i.number === number)
    .first();
}

const pulls=new Map<string,Promise<void>>();
type SyncPage={issues:ServerIssue[];deletedIds:string[];through:string;next:{at:string;id:string}|null};

export async function pullDelta(teamId:string,since?:string) {
  if(!isOfflineEnabled() || typeof window==="undefined" || !navigator.onLine) return;
  const active=pulls.get(teamId);
  if(active) return active;
  const pull=readDelta(teamId,since).finally(()=>pulls.delete(teamId));
  pulls.set(teamId,pull);
  return pull;
}

async function readDelta(teamId:string,since?:string) {
  const db=getOfflineDb();
  // Filtered server renders never advance the team cursor. Older clients wrote
  // wall-clock timestamps on every render, so start the paged protocol afresh.
  const key=lastSyncKey(teamId)+":v2";
  const cursor=since??(await db.meta.get(key))?.value;
  const start=cursor && Number.isFinite(Date.parse(cursor)) ? new Date(Math.max(0,Date.parse(cursor)-60000)).toISOString():new Date(0).toISOString();
  const cached=await db.issues.where("teamId").equals(teamId).filter(row=>!isTmpIssueId(row.id)).primaryKeys();
  let after:SyncPage["next"]=null;
  let through:string|undefined;
  do {
    const cachedIds=cached.splice(0,500);
    const response=await fetch("/api/teams/"+teamId+"/issues/sync",{
      method:"POST",credentials:"same-origin",cache:"no-store",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({since:start,through,after:after??undefined,cachedIds}),
    });
    if(response.status===401){
      const {markSessionExpired}=await import("@/lib/offline/sync-engine");
      markSessionExpired(true);
      return;
    }
    if(response.status===403 || response.status===404){
      await db.transaction("rw",db.issues,db.meta,async()=>{
        await db.issues.where("teamId").equals(teamId).delete();
        await db.meta.delete(key);
      });
      notify();
      return;
    }
    if(!response.ok) return;
    const page:SyncPage=await response.json();
    if(!Array.isArray(page.issues)||!Array.isArray(page.deletedIds)||!Number.isFinite(Date.parse(page.through))) return;
    through=page.through;
    if(page.deletedIds.length){
      const removed=new Set(page.deletedIds);
      await db.issues.where("teamId").equals(teamId).and(row=>removed.has(row.id)).delete();
      notify();
    }
    if(page.issues.length) await hydrateIssuesFromServer(teamId,page.issues);
    if(page.next && after?.id===page.next.id && after.at===page.next.at) return;
    after=page.next;
    // More than the cache cap can be present while local changes are pending.
    if(!after && cached.length) after={at:through,id:"\uffff"};
  }while(after);
  if(through) await db.meta.put({key,value:through});
}

export async function createIssueLocal(
  teamId: string,
  input: CreateIssueLocalInput,
): Promise<LocalIssue> {
  const db = getOfflineDb();
  const id = newTmpIssueId();
  const now = new Date().toISOString();
  const clientMutationId = newClientMutationId();
  const payload = buildCreateOutboxPayload(input, clientMutationId);
  const local: LocalIssue = {
    id,
    teamId,
    number: null,
    title: String(payload.title),
    description: String(payload.description ?? ""),
    status: String(payload.status),
    priority: String(payload.priority),
    estimate: String(payload.estimate ?? "NONE"),
    dueDate: (payload.dueDate as string | null) ?? null,
    order: Date.now(),
    assigneeId: (payload.assigneeId as string | null) ?? null,
    cycleId: (payload.cycleId as string | null) ?? null,
    projectId: (payload.projectId as string | null) ?? null,
    parentId: (payload.parentId as string | null) ?? null,
    labelIds: (payload.labelIds as string[]) ?? [],
    creatorId: input.creatorId ?? "",
    revision: 0,
    updatedAt: now,
    createdAt: now,
    syncStatus: "pending",
  };

  await db.issues.put(local);
  await enqueue({
    teamId,
    op: "create",
    issueId: id,
    payload,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId,
  });

  return local;
}

export async function updateIssueLocal(
  teamId: string,
  issueId: string,
  patch: UpdateIssueLocalPatch,
): Promise<LocalIssue | undefined> {
  const db = getOfflineDb();
  const existing = await db.issues.get(issueId);

  if (!existing || existing.teamId !== teamId) return undefined;

  const payload = buildUpdateOutboxPayload(patch);
  const next: LocalIssue = {
    ...existing,
    ...patch,
    dueDate:
      "dueDate" in patch
        ? ((payload.dueDate as string | null) ?? null)
        : existing.dueDate,
    updatedAt: new Date().toISOString(),
    syncStatus: "pending",
  };

  await db.issues.put(next);
  await supersedeMoveOps(issueId);
  await enqueue({
    teamId,
    op: "update",
    issueId,
    payload,
    baseRevision: existing.revision,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });

  return next;
}

export async function reorderIssueLocal(
  teamId: string,
  issueId: string,
  status: string,
  order: number,
  columnKey?: string,
): Promise<LocalIssue | undefined> {
  const db = getOfflineDb();
  const existing = await db.issues.get(issueId);

  if (!existing || existing.teamId !== teamId) return undefined;

  const next: LocalIssue = {
    ...existing,
    status,
    order,
    ...(columnKey ? { columnKey } : {}),
    updatedAt: new Date().toISOString(),
    syncStatus: "pending",
  };

  await db.issues.put(next);
  await supersedeMoveOps(issueId);
  await enqueue({
    teamId,
    op: "reorder",
    issueId,
    // Keep the wire payload exactly {status, order}: the PATCH route routes that
    // shape to reorderIssue, which re-pairs status with its workflow status. The
    // board column rides on the op itself — it must never join the request body.
    payload: { status, order },
    ...(columnKey ? { columnKey } : {}),
    baseRevision: existing.revision,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });

  return next;
}

export async function queueCommentLocal(
  teamId: string,
  issueId: string,
  body: string,
  parentId?: string | null,
): Promise<void> {
  await enqueue({
    teamId,
    op: "comment",
    issueId,
    payload: { body, parentId: parentId ?? null },
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });
}

/**
 * Queue "Save draft" while offline. A newer save of the same draft replaces the one still
 * waiting, so reconnecting sends one request per draft, not one per keystroke-save. A
 * draft without a server id yet is keyed by its composer context, so every autosave of
 * one opening collapses into a single queued op. The draft is also kept on the device so
 * the composer can resume it while still offline.
 */
export async function queueDraftLocal(
  teamId: string,
  fields: Record<string, unknown>,
  draftId?: string | null,
  contextKey?: string | null,
): Promise<void> {
  const context = contextKey?.trim() || "new";
  const key = `draft:${draftId ?? context}`;
  const db = getOfflineDb();
  const waiting = await db.outbox
    .where("issueId")
    .equals(key)
    .filter((op) => op.op === "draft" && op.status === "queued")
    .primaryKeys();

  if (waiting.length) await db.outbox.bulkDelete(waiting);
  await db.drafts.put({
    id: `${teamId}:${context}`,
    teamId,
    contextKey: context,
    fields,
    updatedAt: new Date().toISOString(),
  });
  await enqueue({
    teamId,
    op: "draft",
    issueId: key,
    payload: buildDraftPayload({ fields, draftId, contextKey: context }),
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });
}

/** The draft kept on this device for a composer context, or null. */
export async function findLocalDraft(
  teamId: string,
  contextKey: string,
): Promise<LocalDraft | undefined> {
  const context = contextKey.trim() || "new";

  return getOfflineDb().drafts.get(`${teamId}:${context}`);
}

export async function clearLocalDraft(teamId: string, contextKey: string) {
  const context = contextKey.trim() || "new";

  await getOfflineDb().drafts.delete(`${teamId}:${context}`);
}

export async function setLabelsLocal(
  teamId: string,
  issueId: string,
  labelIds: string[],
): Promise<void> {
  await enqueue({
    teamId,
    op: "setLabels",
    issueId,
    payload: { labelIds },
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });
}

export async function deleteIssueLocal(
  teamId: string,
  issueId: string,
): Promise<void> {
  const db = getOfflineDb();
  const existing = await db.issues.get(issueId);

  if (!existing || existing.teamId !== teamId) return;

  if (isTmpIssueId(issueId)) {
    await db.issues.delete(issueId);
    await db.outbox.where("issueId").equals(issueId).delete();
    notify();

    return;
  }

  await db.issues.put({
    ...existing,
    syncStatus: "tombstone",
    updatedAt: new Date().toISOString(),
  });
  await enqueue({
    teamId,
    op: "delete",
    issueId,
    payload: {},
    baseRevision: existing.revision,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });
}

/**
 * The server has already deleted these issues (a confirmed bulk delete). Drop
 * the local rows and anything queued for them so they stop rendering as ghosts;
 * there is nothing left to sync, so no tombstone or outbox op is written.
 */
export async function forgetIssues(
  teamId: string,
  issueIds: string[],
): Promise<void> {
  const db = getOfflineDb();
  let changed = false;

  for (const issueId of issueIds) {
    const existing = await db.issues.get(issueId);

    if (!existing || existing.teamId !== teamId) continue;
    await db.outbox.where("issueId").equals(issueId).delete();
    await db.issues.delete(issueId);
    changed = true;
  }

  if (changed) notify();
}

export async function applyServerAck(
  tmpId: string,
  serverIssue: ServerIssue,
  teamId: string,
) {
  const db = getOfflineDb();

  await db.transaction("rw", db.issues, db.outbox, db.meta, async () => {
    await db.issues.delete(tmpId);
    await db.issues.put(toLocal(serverIssue, teamId, "synced"));
    // The mapping outlives the create op: follow-ups queued later, or parked in a
    // backoff, resolve from here — once, never again.
    await db.meta.put({ key: localIdKey(tmpId), value: serverIssue.id });
    const pending = await db.outbox.where("issueId").equals(tmpId).toArray();

    for (const op of pending) {
      // The follow-up now targets the real issue; its dependency is behind it.
      const next: OutboxOp = { ...op, issueId: serverIssue.id };

      if (next.dependsOn === tmpId) delete next.dependsOn;
      await db.outbox.put(next);
    }
  });
  notify();
}

/** The meta key under which a local id's server id is remembered. */
export function localIdKey(localId: string) {
  return `localId:${localId}`;
}

/** The server id a local id resolved to, or null while its create is still waiting. */
export async function resolveLocalId(localId: string): Promise<string | null> {
  if (!isTmpIssueId(localId)) return localId;
  const row = await getOfflineDb().meta.get(localIdKey(localId));

  return row?.value ?? null;
}

/** Whether a create op for this local id is still in the outbox (waiting to land). */
export async function hasQueuedCreate(localId: string): Promise<boolean> {
  const rows = await getOfflineDb().outbox
    .where("issueId")
    .equals(localId)
    .filter((op) => op.op === "create")
    .count();

  return rows > 0;
}

export async function markConflict(
  issueId: string,
  serverIssue: ServerIssue,
  teamId: string,
) {
  const db = getOfflineDb();
  const local = await db.issues.get(issueId);

  await db.issues.put({
    ...toLocal(serverIssue, teamId, "conflict"),
    conflictLocal: local
      ? {
          title: local.title,
          description: local.description,
          status: local.status,
          priority: local.priority,
        }
      : null,
  });
  notify();
}

export async function resolveConflictKeepServer(issueId: string) {
  const db = getOfflineDb();
  const issue = await db.issues.get(issueId);

  if (!issue) return;
  await db.issues.put({
    ...issue,
    syncStatus: "synced",
    conflictLocal: null,
  });
  await db.outbox
    .where("issueId")
    .equals(issueId)
    .filter((o) => o.status === "failed" || o.status === "queued")
    .delete();
  notify();
}

export async function resolveConflictKeepMine(
  teamId: string,
  issueId: string,
  patch: {
    title?: string;
    description?: string;
    status?: string;
    priority?: string;
  },
) {
  const db = getOfflineDb();
  const issue = await db.issues.get(issueId);

  if (!issue) return;
  await db.issues.put({
    ...issue,
    ...patch,
    syncStatus: "pending",
    conflictLocal: null,
  });
  await db.outbox.where("issueId").equals(issueId).delete();
  await enqueue({
    teamId,
    op: "update",
    issueId,
    payload: { ...patch },
    baseRevision: issue.revision,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  });
}

export { isTmpIssueId };
