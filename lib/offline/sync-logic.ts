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

// ---- composer follow-ups: dependency order and permanent failures -----------------------

export type DependencyState = "ready" | "wait" | "gone";

/**
 * Whether an op that depends on a local id may run. `resolved` says the id has a
 * server id; `queued` says its create is still waiting (in the outbox, parked or
 * backing off). An id that is neither was dropped (its create failed for good, or
 * was removed): nothing will ever resolve it, so the op is `gone` and must fail
 * visibly instead of waiting forever.
 */
export function dependencyState(
  localIds: Iterable<string>,
  deps: { resolved(localId: string): boolean; queued(localId: string): boolean },
): DependencyState {
  let waiting = false;

  for (const id of localIds) {
    if (deps.resolved(id)) continue;
    if (deps.queued(id)) waiting = true;
    else return "gone";
  }

  return waiting ? "wait" : "ready";
}

/**
 * Failures a retry cannot fix: the server read the request and refused it for a
 * reason that will not change (a disallowed file type, a size cap, a schedule in
 * the past). Authentication (401) and a missing issue (404) are handled elsewhere.
 * A 409 on an issue write is a revision conflict (rebased once); on a composer
 * follow-up it is the attachment cap, which no retry lifts.
 */
export function failureIsPermanent(
  status: number,
  kind: "issue" | "composer" = "issue",
): boolean {
  if (status === 401 || status === 404) return false;
  if (status === 409) return kind === "composer";

  return status >= 400 && status < 500;
}

/** The composer's own ops (uploads and deferred schedules), in queue order. */
export function isComposerOp(op: { op: string }): boolean {
  return op.op === "attachment" || op.op === "schedule";
}
