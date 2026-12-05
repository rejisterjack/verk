/** Pure helpers for outbox ordering, tmp remap, and conflict reduction (unit-tested). */

export type OutboxLike = {
  id?: number;
  issueId: string;
  createdAt: number;
  status: "queued" | "inflight" | "failed";
};

/** Global FIFO; within the same issueId preserve causality. */
export function orderOutboxOps<T extends OutboxLike>(ops: T[]): T[] {
  return ops.slice().sort((a, b) => {
    if (a.issueId === b.issueId) return a.createdAt - b.createdAt;

    return a.createdAt - b.createdAt;
  });
}

/** After create ack, rewrite later outbox rows from tmp id → server id. */
export function remapOutboxIssueIds<T extends { issueId: string }>(
  ops: T[],
  tmpId: string,
  serverId: string,
): T[] {
  return ops.map((op) =>
    op.issueId === tmpId ? { ...op, issueId: serverId } : op,
  );
}

export type ConflictDecision = "keep_server" | "keep_mine";

export function reduceConflict(
  server: { title: string; description: string; revision: number },
  local: { title: string; description: string },
  decision: ConflictDecision,
): {
  title: string;
  description: string;
  revision: number;
  dropLocal: boolean;
} {
  if (decision === "keep_server") {
    return {
      title: server.title,
      description: server.description,
      revision: server.revision,
      dropLocal: true,
    };
  }

  return {
    title: local.title,
    description: local.description,
    revision: server.revision,
    dropLocal: false,
  };
}

export function shouldBlockIssueChain(
  op: { status: string; attempts: number },
  maxAttempts = 10,
): boolean {
  return op.status === "failed" && op.attempts >= maxAttempts;
}

/**
 * The supersede rule for the Month 5 state-based ops. Ops that set a target's state
 * (subscribe/unsubscribe, attach/detach parent) replace the queued op for the same
 * target — last write wins, exactly like drags. Additive ops (reactions on distinct
 * emojis, relation adds) are kept.
 */
export function queuedOpSuperseded(
  queued: { op: string; payload: Record<string, unknown> },
  next: { op: string; payload: Record<string, unknown> },
): boolean {
  if (queued.op !== next.op) return false;

  switch (next.op) {
    case "subscription":
    case "subIssue":
      // Same issue target (the op's issueId is filtered by the caller): the newest
      // desired state replaces the older one.
      return true;
    case "reaction":
      return (
        queued.payload.commentId === next.payload.commentId &&
        queued.payload.emoji === next.payload.emoji
      );
    case "relation":
      return (
        queued.payload.toIssueId === next.payload.toIssueId &&
        queued.payload.type === next.payload.type
      );
    case "documentSave":
      // Per document (the op's issueId field carries the document id): the newest save
      // wins, but the ORIGINAL baseBody must survive — see mergeDocumentSave.
      return true;
    default:
      return false;
  }
}

/**
 * When a documentSave supersedes an older queued save for the same document, the merged
 * op must merge against what the user originally started from, not the intermediate
 * state — otherwise changes made in between would be silently accepted as the base.
 */
export function mergeDocumentSave(
  older: { payload: { baseBody?: string | null } },
  next: { payload: Record<string, unknown> },
): Record<string, unknown> {
  return {
    ...next.payload,
    baseBody:
      older.payload.baseBody !== undefined && older.payload.baseBody !== null
        ? older.payload.baseBody
        : next.payload.baseBody,
  };
}
