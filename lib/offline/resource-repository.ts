import {
  getOfflineDb,
  type OutboxOp,
  type OutboxOpType,
} from "@/lib/offline/db";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { newClientMutationId } from "@/lib/offline/ids";
import {
  buildReactionPayload,
  buildRelationPayload,
  buildSubscriptionPayload,
  buildSubIssuePayload,
} from "@/lib/offline/outbox-payload";
import { queuedOpSuperseded } from "@/lib/offline/sync-logic";

type StateOp = Extract<
  OutboxOpType,
  "reaction" | "relation" | "subscription" | "subIssue"
>;

async function queueStateOp(input: {
  teamId: string;
  issueId: string;
  op: StateOp;
  payload: Record<string, unknown>;
}): Promise<boolean> {
  if (!isOfflineEnabled() || typeof window === "undefined") return false;

  const db = getOfflineDb();
  const queued = await db.outbox
    .where("issueId")
    .equals(input.issueId)
    .filter(
      (row) =>
        row.status !== "inflight" &&
        queuedOpSuperseded(row, { op: input.op, payload: input.payload }),
    )
    .primaryKeys();

  if (queued.length) await db.outbox.bulkDelete(queued);
  await db.outbox.add({
    teamId: input.teamId,
    issueId: input.issueId,
    op: input.op,
    payload: input.payload,
    createdAt: Date.now(),
    status: "queued",
    attempts: 0,
    clientMutationId: newClientMutationId(),
  } satisfies OutboxOp);

  const { flushOutbox, requestBackgroundSync } =
    await import("@/lib/offline/sync-engine");

  void requestBackgroundSync();
  if (navigator.onLine) void flushOutbox();

  return true;
}

export function queueReactionState(input: {
  teamId: string;
  issueId: string;
  commentId: string;
  emoji: string;
  active: boolean;
}) {
  return queueStateOp({
    ...input,
    op: "reaction",
    payload: buildReactionPayload(input),
  });
}

export function queueRelationState(input: {
  teamId: string;
  issueId: string;
  action: "add" | "remove";
  type: string;
  toIssueId: string;
  relationId?: string | null;
}) {
  return queueStateOp({
    ...input,
    op: "relation",
    payload: buildRelationPayload(input),
  });
}

export function queueSubscriptionState(input: {
  teamId: string;
  issueId: string;
  subscribed: boolean;
}) {
  return queueStateOp({
    ...input,
    op: "subscription",
    payload: buildSubscriptionPayload(input),
  });
}

export function queueParentState(input: {
  teamId: string;
  issueId: string;
  parentId: string | null;
}) {
  return queueStateOp({
    ...input,
    op: "subIssue",
    payload: buildSubIssuePayload(input),
  });
}
