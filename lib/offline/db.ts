import Dexie, { type EntityTable } from "dexie";

export type SyncStatus = "synced" | "pending" | "conflict" | "tombstone";

export type LocalIssue = {
  id: string;
  teamId: string;
  number: number | null;
  title: string;
  description: string;
  status: string;
  priority: string;
  estimate: string;
  dueDate: string | null;
  order: number;
  assigneeId: string | null;
  cycleId: string | null;
  projectId: string | null;
  parentId?: string | null;
  labelIds?: string[];
  creatorId: string;
  revision: number;
  updatedAt: string;
  createdAt: string;
  syncStatus: SyncStatus;
  /** Board column the user last dragged this issue to (fresh through sync acks). */
  columnKey?: string;
  assignee?: {
    id: string;
    name: string | null;
    email: string;
    image: string | null;
  } | null;
  /** Local fields parked during conflict for UI diff */
  conflictLocal?: Partial<LocalIssue> | null;
};

export type OutboxOpType =
  | "create"
  | "update"
  | "reorder"
  | "delete"
  | "comment"
  | "setLabels"
  | "draft"
  /** State-based additive mutations (Month 5): safe to replay because each carries
   * the desired end state, never a blind toggle. */
  | "reaction"
  | "relation"
  | "subscription"
  | "subIssue"
  | "documentSave";

export type OutboxStatus = "queued" | "inflight" | "failed";

export type OutboxOp = {
  id?: number;
  teamId: string;
  op: OutboxOpType;
  issueId: string;
  payload: Record<string, unknown>;
  baseRevision?: number;
  createdAt: number;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  /** Earliest time a retrying op may be flushed again (epoch ms). Absent = due now. */
  nextAttemptAt?: number;
  /** Board column the user dragged to — local only, never sent to the server. */
  columnKey?: string;
  /** Set once a conflicting op has been rebased onto the server revision (one retry). */
  rebased?: boolean;
  clientMutationId: string;
};

export type LocalTeam = {
  id: string;
  slug: string;
  name: string;
};

/** A cached document plus any save queued for it, so an offline edit survives restarts. */
export type LocalDocument = {
  id: string;
  teamId: string;
  title: string;
  body: string;
  projectId: string | null;
  initiativeId: string | null;
  updatedAt: string;
  /** True while a documentSave op for this doc sits in the outbox. */
  pendingSave: boolean;
  /** Set when a save was parked on a true conflict: the server's current body, for the
   * keep-local / keep-server / manual-merge resolution UI. Cleared on resolution. */
  conflictServerBody?: string;
  /** The base the conflicting save started from — the third leg of the merge UI. */
  conflictBaseBody?: string;
};

export type MetaRow = {
  key: string;
  value: string;
};

class VerkOfflineDB extends Dexie {
  teams!: EntityTable<LocalTeam, "id">;
  issues!: EntityTable<LocalIssue, "id">;
  outbox!: EntityTable<OutboxOp, "id">;
  documents!: EntityTable<LocalDocument, "id">;
  meta!: EntityTable<MetaRow, "key">;

  constructor() {
    super("verk-offline");
    this.version(1).stores({
      teams: "id, slug",
      issues: "id, teamId, number, [teamId+status], updatedAt, syncStatus",
      outbox: "++id, teamId, createdAt, status, issueId",
      meta: "key",
    });
    // Additive version: the documents cache for offline document saves.
    this.version(2).stores({
      teams: "id, slug",
      issues: "id, teamId, number, [teamId+status], updatedAt, syncStatus",
      outbox: "++id, teamId, createdAt, status, issueId",
      documents: "id, teamId, updatedAt",
      meta: "key",
    });
  }
}

let dbInstance: VerkOfflineDB | null = null;

export function getOfflineDb(): VerkOfflineDB {
  if (typeof window === "undefined") {
    throw new Error("IndexedDB is only available in the browser");
  }
  if (!dbInstance) {
    dbInstance = new VerkOfflineDB();
  }

  return dbInstance;
}

/**
 * Deletes the offline cache entirely. Called when the service worker detects a
 * session change (sign-out, or a different user signing in on the same browser):
 * the cache is origin-scoped, so without this purge user B could read user A's
 * cached issues and documents while offline. The next `getOfflineDb()` call
 * recreates an empty database; the sync engine rehydrates it.
 */
export async function purgeOfflineDb(): Promise<void> {
  if (typeof window === "undefined") return;

  if (dbInstance) {
    const instance = dbInstance;

    dbInstance = null;
    await instance.delete();

    return;
  }
  await Dexie.delete("verk-offline");
}

export const ISSUES_CACHE_CAP = 500;

export function lastSyncKey(teamId: string) {
  return `lastSyncAt:${teamId}`;
}
