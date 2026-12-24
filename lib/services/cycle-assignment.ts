import type { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { recordDomainEvent } from "@/lib/services/domain-events";

/** What the activity and notification handlers read from the row an edit started from. */
const rowSelect = {
  id: true,
  title: true,
  status: true,
  priority: true,
  estimate: true,
  assigneeId: true,
  projectId: true,
  cycleId: true,
  parentId: true,
  dueDate: true,
  revision: true,
} as const;

/**
 * An edit the team's rules make, written the way a team rule writes (guarded on the
 * revision, no actor) and announced as the same `issue.updated` fact a person's edit
 * produces, so every consumer hears it once.
 */
async function systemUpdate(
  teamId: string,
  issue: { id: string; revision: number },
  changes: Prisma.IssueUncheckedUpdateManyInput,
  reason: string,
  extra: { subscriptionFor?: string } = {},
) {
  const event = await prisma.$transaction(async (tx) => {
    const updated = await tx.issue.updateMany({
      where: { id: issue.id, teamId, revision: issue.revision },
      data: { ...changes, revision: { increment: 1 } },
    });

    if (updated.count === 0) return null;
    if (extra.subscriptionFor) {
      await tx.issueSubscription.upsert({
        where: { issueId_userId: { issueId: issue.id, userId: extra.subscriptionFor } },
        create: { issueId: issue.id, userId: extra.subscriptionFor },
        update: {},
      });
    }

    return recordDomainEvent(
      {
        teamId,
        type: "issue.updated",
        actorId: null,
        resourceType: "issue",
        resourceId: issue.id,
        payload: {
          previousRevision: issue.revision,
          revision: issue.revision + 1,
          changes,
          reason,
        },
      },
      tx,
    );
  });

  if (!event) return false;
  const after = await prisma.issue.findUnique({ where: { id: issue.id } });

  await dispatchDomainEvent({
    event,
    snapshot: { before: issue, after, changes },
  });

  return true;
}

/**
 * The team's automatic assignment rules for its active cycle: issues whose due date falls
 * inside the cycle join it, and issues in the cycle without an assignee go to the team's
 * default assignee. Each rule is a no-op while it is off. Runs when a cycle becomes current
 * and in the daily sweep, so an issue created between the two is picked up the next day.
 */
export async function applyCycleAssignmentRules(
  teamId: string,
  opts: { cycleId?: string } = {},
) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { cycleAutoAssignDueDate: true, cycleDefaultAssigneeId: true },
  });

  if (!team) return { addedToCycle: 0, assigned: 0, cycleId: null as string | null };
  const cycle = await prisma.cycle.findFirst({
    where: {
      teamId,
      archivedAt: null,
      isActive: true,
      pausedAt: null,
      ...(opts.cycleId ? { id: opts.cycleId } : {}),
    },
    select: { id: true, startDate: true, endDate: true },
  });

  if (!cycle) return { addedToCycle: 0, assigned: 0, cycleId: null };
  let addedToCycle = 0;
  let assigned = 0;

  if (team.cycleAutoAssignDueDate) {
    // Open work outside every cycle and outside the triage queue, due inside this cycle.
    let after: string | undefined;
    for (;;) {
    const due: Prisma.IssueGetPayload<{select: typeof rowSelect}>[] = await prisma.issue.findMany({
      where: {
        teamId,
        cycleId: null,
        id:after?{gt:after}:undefined,
        archivedAt: null,
        triageAt: null,
        status: { in: ["BACKLOG", "TODO", "IN_PROGRESS"] },
        dueDate: { gte: cycle.startDate, lte: cycle.endDate },
      },
      select: rowSelect,
      orderBy: { id: "asc" },
      take: 200,
    });

    if(!due.length) break;
    after=due[due.length-1]!.id;
    for (const issue of due) {
      try {
        if (
          await systemUpdate(teamId, issue, { cycleId: cycle.id }, "cycle-due-date")
        )
          addedToCycle += 1;
      } catch (error) {
        logger.warn(
          "cycle.assign_due_failed",
          { teamId, issueId: issue.id, cycleId: cycle.id },
          error,
        );
      }
    }
  }

  }
  if (team.cycleDefaultAssigneeId) {
    const member = await prisma.membership.findFirst({
      where: {
        teamId,
        userId: team.cycleDefaultAssigneeId,
        role: { not: "GUEST" },
        user: { disabled: false },
      },
      select: { userId: true },
    });

    if (member) {
      let after:string|undefined;
      for (;;) {
      const open: Prisma.IssueGetPayload<{select: typeof rowSelect}>[] = await prisma.issue.findMany({
        where: {
          teamId,
          cycleId: cycle.id,
          id:after?{gt:after}:undefined,
          triageAt:null,
          visibility:"TEAM",
          archivedAt: null,
          assigneeId: null,
          status: { in: ["BACKLOG", "TODO", "IN_PROGRESS"] },
        },
        select: rowSelect,
        orderBy: { id: "asc" },
        take: 200,
      });

      if(!open.length) break;
      after=open[open.length-1]!.id;
      for (const issue of open) {
        try {
          if (
            await systemUpdate(
              teamId,
              issue,
              { assigneeId: member.userId },
              "cycle-default-assignee",
              { subscriptionFor: member.userId },
            )
          )
            assigned += 1;
        } catch (error) {
          logger.warn(
            "cycle.assign_default_failed",
            { teamId, issueId: issue.id, cycleId: cycle.id },
            error,
          );
        }
      }
    }
  }

  }
  return { addedToCycle, assigned, cycleId: cycle.id };
}

/** Apply the rules for every team that has one on; the daily sweep calls it once. */
export async function applyCycleAssignmentRulesForAll() {
  const teams = await prisma.team.findMany({
    where: {
      cyclesEnabled: true,
      OR: [
        { cycleAutoAssignDueDate: true },
        { cycleDefaultAssigneeId: { not: null } },
      ],
    },
    select: { id: true },
  });
  let addedToCycle = 0;
  let assigned = 0;

  for (const team of teams) {
    try {
      const result = await applyCycleAssignmentRules(team.id);

      addedToCycle += result.addedToCycle;
      assigned += result.assigned;
    } catch (error) {
      logger.warn("cycle.assignment_rules_failed", { teamId: team.id }, error);
    }
  }

  return { teams: teams.length, addedToCycle, assigned };
}
