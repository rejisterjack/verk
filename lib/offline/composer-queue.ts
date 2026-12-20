/**
 * The offline composer: an issue created while offline lands with everything
 * that follows it, in order. The create op goes first; each attached file is a
 * second op whose bytes sit in the `uploads` store; a repeat schedule is a
 * third. Every follow-up depends on the create's local id, and the sync engine
 * flushes it only once that id has resolved — so reconnect resolves temporary
 * ids once and never sends a file to an issue that does not exist yet.
 */
import {
  getOfflineDb,
  type OutboxOp,
  type OutboxStatus,
} from "@/lib/offline/db";
import { newClientMutationId } from "@/lib/offline/ids";
import { createIssueLocal } from "@/lib/offline/issue-repository";
import {
  buildAttachmentPayload,
  buildSchedulePayload,
  type CreateIssueLocalInput,
} from "@/lib/offline/outbox-payload";

export type QueuedSchedule = {
  frequency: string;
  every: number;
  timeZone: string;
  /** Local date-time (`YYYY-MM-DDTHH:mm`), read in `timeZone` by the server. */
  at: string;
  endsAt: string | null;
};

export type QueuedCreation = {
  /** The local id of the issue; the composer navigates to it. */
  localId: string;
  attachments: number;
  schedule: boolean;
};

export async function queueIssueCreation(
  teamId: string,
  input: {
    issue: CreateIssueLocalInput;
    files?: File[];
    schedule?: QueuedSchedule | null;
  },
): Promise<QueuedCreation> {
  const local = await createIssueLocal(teamId, input.issue);
  const db = getOfflineDb();
  // Strictly after the create op, so global FIFO never runs a follow-up first.
  let createdAt = Date.now();
  let attachments = 0;

  for (const file of input.files ?? []) {
    const uploadId = newClientMutationId();
    const type = file.type || "application/octet-stream";

    await db.uploads.put({
      id: uploadId,
      teamId,
      issueId: local.id,
      name: file.name,
      type,
      size: file.size,
      blob: file,
      createdAt,
    });
    await db.outbox.add(
      followUp(
        teamId,
        local.id,
        "attachment",
        buildAttachmentPayload({
          uploadId,
          name: file.name,
          type,
          size: file.size,
        }),
        ++createdAt,
      ),
    );
    attachments++;
  }
  let schedule = false;

  if (input.schedule) {
    await db.outbox.add(
      followUp(
        teamId,
        local.id,
        "schedule",
        buildSchedulePayload(input.schedule),
        ++createdAt,
      ),
    );
    schedule = true;
  }

  return { localId: local.id, attachments, schedule };
}

function followUp(
  teamId: string,
  issueId: string,
  op: "attachment" | "schedule",
  payload: Record<string, unknown>,
  createdAt: number,
): OutboxOp {
  return {
    teamId,
    op,
    issueId,
    payload,
    dependsOn: issueId,
    createdAt,
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  };
}

export type ComposerOpView = {
  id: number;
  op: "attachment" | "schedule";
  issueId: string;
  name?: string;
  size?: number;
  status: OutboxStatus;
  attempts: number;
  lastError?: string;
  permanent: boolean;
  progress?: number;
  createdAt: number;
};

function toView(op: OutboxOp): ComposerOpView {
  return {
    id: op.id!,
    op: op.op as "attachment" | "schedule",
    issueId: op.issueId,
    name: typeof op.payload.name === "string" ? op.payload.name : undefined,
    size: typeof op.payload.size === "number" ? op.payload.size : undefined,
    status: op.status,
    attempts: op.attempts,
    lastError: op.lastError,
    permanent: Boolean(op.permanent),
    progress: op.progress,
    createdAt: op.createdAt,
  };
}

/** This team's queued uploads and schedules, oldest first — what the composer lists. */
export async function listComposerOps(teamId: string): Promise<ComposerOpView[]> {
  const rows = await getOfflineDb().outbox
    .where("teamId")
    .equals(teamId)
    .filter((op) => op.op === "attachment" || op.op === "schedule")
    .toArray();

  return rows.sort((a, b) => a.createdAt - b.createdAt).map(toView);
}

/** One follow-up op by id, or undefined. */
export async function getComposerOp(
  id: number,
): Promise<ComposerOpView | undefined> {
  const row = await getOfflineDb().outbox.get(id);

  return row && (row.op === "attachment" || row.op === "schedule")
    ? toView(row)
    : undefined;
}

/** Back to the queue with a clean slate: the user chose to try a parked op again. */
export async function retryComposerOp(id: number): Promise<void> {
  const db = getOfflineDb();

  await db.outbox.update(id, {
    status: "queued",
    attempts: 0,
    lastError: undefined,
    nextAttemptAt: undefined,
    permanent: undefined,
  });
  const { flushOutbox, requestBackgroundSync } = await import(
    "@/lib/offline/sync-engine"
  );

  void requestBackgroundSync();
  if (navigator.onLine) void flushOutbox();
}

/** Removes a parked op and, for an upload, the bytes it kept on this device. */
export async function discardComposerOp(id: number): Promise<void> {
  const db = getOfflineDb();
  const row = await db.outbox.get(id);

  if (!row) return;
  if (typeof row.payload.uploadId === "string")
    await db.uploads.delete(row.payload.uploadId);
  await db.outbox.delete(id);
}

export async function retryAllComposerOps(teamId: string): Promise<void> {
  const db = getOfflineDb();
  const ids = await db.outbox
    .where("teamId")
    .equals(teamId)
    .filter(
      (op) =>
        (op.op === "attachment" || op.op === "schedule") &&
        op.status === "failed",
    )
    .primaryKeys();

  for (const id of ids) {
    if (id != null) await retryComposerOp(id);
  }
}
