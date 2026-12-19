import type { Role } from "@/lib/generated/prisma/client";

import { logger } from "@/lib/logger";

/**
 * Agent runs: a span of work by one key, during which the changes it makes to
 * issues are recorded with the way to put each one back. A run is opened with
 * begin_run, closed with end_run, and reversed with undo_run.
 *
 * What a run cannot take back, it says so: a notification already sent, an
 * automation rule that already ran, a webhook already delivered.
 */

/** The issue fields a run can put back. */
const ISSUE_FIELDS = [
  "title",
  "description",
  "status",
  "priority",
  "assigneeId",
  "cycleId",
  "projectId",
  "estimate",
  "startDate",
  "dueDate",
  "workflowStatusId",
  "phaseId",
  "kind",
  "parentId",
] as const;

export type IssueRow = {
  id: string;
  revision: number;
  labels: Array<{ label: { id: string } }>;
} & Record<string, unknown>;

/** A change a run made, and how to put it back. */
export type RunOp =
  | {
      kind: "issue.update";
      id: string;
      revision: number;
      fields: Record<string, unknown>;
      labelIds?: string[];
    }
  | { kind: "issue.archive"; id: string; revision: number }
  | { kind: "issue.restore"; id: string; revision: number }
  | {
      kind: "issue.parent";
      id: string;
      revision: number;
      previousParentId: string | null;
    }
  | { kind: "issue.create"; id: string }
  | { kind: "comment.create"; id: string }
  | { kind: "relation.create"; id: string }
  | { kind: "irreversible"; tool: string; id?: string; note: string };

/** What no run can take back, whatever it changed. */
export const NEVER_UNDONE = [
  "notifications and emails already sent",
  "automation rules that already ran",
  "webhook deliveries already made",
] as const;

async function db() {
  return (await import("@/lib/db")).prisma;
}

type StoredOp = { id: string; ops: unknown };

function asOps(stored: StoredOp) {
  return { id: stored.id, ops: (stored.ops as RunOp[]) ?? [] };
}

/** The run this person has open in this team, if any. */
export async function openRun(teamId: string, userId: string) {
  const run = await (
    await db()
  ).agentRun.findFirst({
    where: { teamId, userId, status: "open" },
    orderBy: { createdAt: "asc" },
  });

  return run ? asOps(run) : null;
}

/** Opens a run, or names the one already open: one at a time per person. */
export async function beginRun(teamId: string, userId: string) {
  const prisma = await db();
  const existing = await openRun(teamId, userId);

  if (existing) {
    return { runId: existing.id, resumed: true, ops: existing.ops.length };
  }

  const created = await prisma.agentRun.create({
    data: { teamId, userId, ops: [] },
  });
  // Two begins at once: the older run wins, so nobody ends up with two.
  const oldest = await openRun(teamId, userId);

  if (oldest && oldest.id !== created.id) {
    await prisma.agentRun
      .update({
        where: { id: created.id },
        data: { status: "closed", closedAt: new Date() },
      })
      .catch(() => undefined);

    return { runId: oldest.id, resumed: true, ops: oldest.ops.length };
  }

  return { runId: created.id, resumed: false, ops: 0 };
}

/**
 * Records changes against the open run. With no run open it does nothing.
 * A failure here is logged, and never fails the call that made the change.
 */
export async function journal(
  teamId: string,
  userId: string,
  op: RunOp | RunOp[],
): Promise<void> {
  const added = Array.isArray(op) ? op : [op];

  if (added.length === 0) return;
  try {
    const run = await openRun(teamId, userId);

    if (!run) return;
    await (
      await db()
    ).agentRun.update({
      where: { id: run.id },
      data: { ops: JSON.parse(JSON.stringify([...run.ops, ...added])) },
    });
  } catch (error) {
    logger.error("mcp.run.journal_failed", { teamId }, error);
  }
}

/** How many of each kind of change a run made. */
export function tally(ops: RunOp[]) {
  const changes: Record<string, number> = {};

  for (const op of ops) changes[op.kind] = (changes[op.kind] ?? 0) + 1;

  return { changes };
}

/** Closes the open run and says what it did. */
export async function endRun(teamId: string, userId: string) {
  const run = await openRun(teamId, userId);

  if (!run) return null;
  await (
    await db()
  ).agentRun.update({
    where: { id: run.id },
    data: { status: "closed", closedAt: new Date() },
  });

  return {
    runId: run.id,
    ops: run.ops.length,
    canUndo: run.ops.some((op) => op.kind !== "irreversible"),
    ...tally(run.ops),
  };
}

/** What changed on an issue between two reads, as the values to put back. */
export function diffIssue(before: IssueRow, after: IssueRow) {
  const fields: Record<string, unknown> = {};

  for (const field of ISSUE_FIELDS) {
    if (
      JSON.stringify(before[field] ?? null) !==
      JSON.stringify(after[field] ?? null)
    ) {
      fields[field] = before[field] ?? null;
    }
  }
  const beforeLabels = before.labels.map(({ label }) => label.id).sort();
  const afterLabels = after.labels.map(({ label }) => label.id).sort();
  const labelsMoved = beforeLabels.join() !== afterLabels.join();

  if (Object.keys(fields).length === 0 && !labelsMoved) return null;

  return { fields, ...(labelsMoved ? { labelIds: beforeLabels } : {}) };
}

export type UndoReport = {
  runId: string;
  undone: string[];
  skipped: Array<{ change: string; reason: string }>;
  notUndone: Array<{ tool: string; id?: string; note: string }>;
  neverUndone: string[];
};

function describe(op: RunOp) {
  return `${op.kind}${"id" in op && op.id ? ` ${op.id}` : ""}`;
}

type Outcome = "undone" | "irreversible" | { skipped: string };

async function undoOne(
  teamId: string,
  userId: string,
  role: Role,
  op: RunOp,
  checked: Set<string>,
): Promise<Outcome> {
  if (op.kind === "irreversible") return "irreversible";

  if (op.kind === "issue.create") {
    const { deleteIssue } = await import("@/lib/services/issues");

    await deleteIssue(teamId, op.id, role, userId);

    return "undone";
  }
  if (op.kind === "comment.create") {
    const { deleteComment } = await import("@/lib/services/comments");

    await deleteComment(teamId, op.id, userId, role);

    return "undone";
  }
  if (op.kind === "relation.create") {
    const { removeRelation } = await import("@/lib/services/relations");

    await removeRelation(teamId, op.id, { userId, role });

    return "undone";
  }

  const { archiveIssue, getIssueById, restoreIssue, updateIssue } =
    await import("@/lib/services/issues");
  const current = await getIssueById(teamId, op.id);

  // A person may have worked on the issue since. Their change stands.
  if (!current) return { skipped: "the issue no longer exists" };
  // The run's own later changes to an issue are undone first, so its revision
  // matches only at its newest change. The guard is needed once per issue,
  // there: after that, nothing but this undo has touched it.
  if (!checked.has(op.id)) {
    if (current.revision !== op.revision) {
      return { skipped: "someone changed the issue since the run left it" };
    }
    checked.add(op.id);
  }

  if (op.kind === "issue.archive") {
    await restoreIssue(teamId, op.id, role, userId);

    return "undone";
  }
  if (op.kind === "issue.restore") {
    await archiveIssue(teamId, op.id, role, userId);

    return "undone";
  }
  if (op.kind === "issue.parent") {
    const { setParent } = await import("@/lib/services/sub-issues");

    await setParent(teamId, op.id, op.previousParentId, role, userId);

    return "undone";
  }

  if (Object.keys(op.fields).length > 0) {
    await updateIssue(
      teamId,
      op.id,
      op.fields,
      role,
      userId,
      // The revision just read: the service then refuses to write over
      // anything newer, whatever this entry's own revision was.
      String(current.revision),
    );
  }
  if (op.labelIds) {
    const { setIssueLabels } = await import("@/lib/services/labels");

    await setIssueLabels(teamId, op.id, op.labelIds, userId);
  }

  return "undone";
}

/** Puts the latest run back, newest change first. */
export async function undoRun(
  teamId: string,
  userId: string,
  role: Role,
): Promise<UndoReport | null> {
  const prisma = await db();
  const run = await prisma.agentRun.findFirst({
    where: { teamId, userId, status: { in: ["open", "closed"] } },
    orderBy: { createdAt: "desc" },
  });

  if (!run) return null;

  const ops = (run.ops as RunOp[]) ?? [];
  const checked = new Set<string>();
  const undone: string[] = [];
  const skipped: UndoReport["skipped"] = [];
  const notUndone: UndoReport["notUndone"] = [];

  for (const op of [...ops].reverse()) {
    try {
      const outcome = await undoOne(teamId, userId, role, op, checked);

      if (outcome === "undone") undone.push(describe(op));
      else if (outcome === "irreversible" && op.kind === "irreversible") {
        notUndone.push({ tool: op.tool, id: op.id, note: op.note });
      } else if (outcome !== "irreversible") {
        skipped.push({ change: describe(op), reason: outcome.skipped });
      }
    } catch (error) {
      skipped.push({
        change: describe(op),
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const report: UndoReport = {
    runId: run.id,
    undone,
    skipped,
    notUndone,
    neverUndone: [...NEVER_UNDONE],
  };

  await prisma.agentRun.update({
    where: { id: run.id },
    data: {
      status: "undone",
      undoneAt: new Date(),
      report: JSON.parse(JSON.stringify(report)),
    },
  });

  return report;
}
