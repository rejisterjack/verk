import type {
  IssueStatus,
  Prisma,
} from "@/lib/generated/prisma/client";

import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/db";
import {
  TYPE_COLORS,
  defaultForType,
  triageStateOf,
  type StatusRow,
} from "@/lib/workflow";

type Db = Prisma.TransactionClient | typeof prisma;

/** The four fields that decide whether an issue is in Triage. */
export type TriagedFields = {
  status: IssueStatus;
  assigneeId: string | null;
  triageAt: Date | null;
  workflowStatusId: string | null;
};

/**
 * Triage is a state. An issue sits in it exactly while it is in the triage queue: the team has
 * Triage on, it has no assignee, it is backlog work and it has a triage time. Every write that
 * can change any of those settles the state here first, so the column and the queue can never
 * disagree.
 *
 * Naming another backlog state in the same write takes the issue out of the queue; naming the
 * first backlog state counts as naming none, because that is what a create form sends.
 */
export function settleTriage(input: {
  enabled: boolean;
  triageStateId: string | null;
  /** Where an issue goes when it leaves Triage inside the backlog category. */
  backlogStateId: string | null;
  before: TriagedFields;
  /** What the write would leave, with every field already resolved. */
  after: TriagedFields;
  /** The write chose a backlog state other than Triage or the first backlog state. */
  namedState: boolean;
}): Pick<TriagedFields, "workflowStatusId" | "triageAt"> {
  const { enabled, triageStateId: triage, backlogStateId: backlog, before, after, namedState } =
    input;

  if (!enabled)
    return { workflowStatusId: triage && after.workflowStatusId === triage ? backlog : after.workflowStatusId, triageAt: null };
  if (!triage)
    return { workflowStatusId: after.workflowStatusId, triageAt: after.triageAt };

  if (after.workflowStatusId === triage && after.status === "BACKLOG" && !after.assigneeId)
    return { workflowStatusId: triage, triageAt: after.triageAt ?? before.triageAt ?? new Date() };

  if (namedState && after.workflowStatusId !== triage)
    return { workflowStatusId: after.workflowStatusId, triageAt: null };

  const inQueue =
    after.status === "BACKLOG" &&
    after.assigneeId === null &&
    after.triageAt !== null;

  if (inQueue) return { workflowStatusId: triage, triageAt: after.triageAt };

  // Out of the queue: nothing stays in Triage, and its triage time goes with it.
  if (after.workflowStatusId === triage)
    return {
      workflowStatusId:
        after.status === "BACKLOG"
          ? (backlog ?? after.workflowStatusId)
          : after.workflowStatusId,
      triageAt: null,
    };
  return { workflowStatusId: after.workflowStatusId, triageAt: after.triageAt };
}

/** Whether a write that asks for the Triage state may have it. */
export function triageRefusal(after: TriagedFields): string | null {
  if (after.status !== "BACKLOG")
    return "Triage holds backlog issues only";
  if (after.assigneeId !== null)
    return "Triage holds unassigned issues only";
  return null;
}

/**
 * Gives a team its Triage state, or takes it away, to match its Triage setting. Turning Triage
 * on moves what is already waiting in the queue into the state; turning it off sends the issues
 * in that state to the first backlog state, out of the queue.
 */
export async function syncTriageState(db: Db, teamId: string) {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: { triageEnabled: true },
  });

  if (!team) return;
  const rows = await db.workflowStatus.findMany({ where: { teamId } });
  let triage = triageStateOf(rows);

  if (team.triageEnabled) {
    if (!triage)
      triage = await db.workflowStatus.create({
        data: {
          teamId,
          key: "triage",
          name: "Triage",
          type: "triage",
          position: -1,
          color: TYPE_COLORS.triage,
        },
      });
    await db.issue.updateMany({
      where: {
        teamId,
        status: "BACKLOG",
        assigneeId: null,
        triageAt: { not: null },
        archivedAt: null,
        NOT: { workflowStatusId: triage.id },
      },
      data: { workflowStatusId: triage.id, revision: { increment: 1 } },
    });
    return;
  }
  if (!triage) {
    await db.issue.updateMany({where:{teamId,triageAt:{not:null}},data:{triageAt:null,revision:{increment:1}}});
    return;
  }
  const backlog = defaultForType(rows as StatusRow[], "backlog");

  await db.issue.updateMany({
      where: { teamId, workflowStatusId: triage.id },
      data: {
        workflowStatusId: backlog?.id ?? null,
        triageAt: null,
        revision: { increment: 1 },
      },
    });
  await db.issue.updateMany({where:{teamId,triageAt:{not:null}},data:{triageAt:null,revision:{increment:1}}});
  await db.workflowStatus.delete({ where: { id: triage.id } });
}

/**
 * One interval for each stay in a state: leaving closes the open interval, arriving opens one,
 * whatever surface made the move. An issue already in the state keeps the interval it has.
 */
export async function recordStateTransition(
  tx: Prisma.TransactionClient,
  issueId: string,
  to: { id: string; name: string; type: string },
  now: Date,
) {
  await tx.issueStateHistory.updateMany({
    where: { issueId, endedAt: null, NOT: { stateId: to.id } },
    data: { endedAt: now },
  });
  const open = await tx.issueStateHistory.findFirst({
    where: { issueId, stateId: to.id, endedAt: null },
    select: { id: true },
  });

  if (open) return null;
  return tx.issueStateHistory.create({
    data: {
      issueId,
      stateId: to.id,
      name: to.name,
      type: to.type,
      startedAt: now,
      sourceId: `verk:${randomUUID()}`,
    },
    select: { id: true },
  });
}
