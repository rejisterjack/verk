import type { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { estimatePoints } from "@/lib/estimate-points";
import { logger } from "@/lib/logger";
import {
  burndownFromHistory,
  completionFromHistory,
  peopleFromHistory,
  scopeChangeFromHistory,
  scopeReplay,
  type HistoryCycle,
  type ScopeEventRow,
  type VelocityPoint,
} from "@/lib/cycle-stats";

type HistoryDb = Prisma.TransactionClient | typeof prisma;

const eventSelect = {
  id: true,
  issueId: true,
  issueNumber: true,
  kind: true,
  at: true,
  estimate: true,
  previousEstimate: true,
  status: true,
  assigneeId: true,
  reason: true,
} as const;

const issueSelect = {
  id: true,
  number: true,
  teamId: true,
  estimate: true,
  status: true,
  assigneeId: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  canceledAt: true,
} as const;

type BackfillIssue = {
  id: string;
  number: number;
  teamId: string;
  estimate: string;
  status: string;
  assigneeId: string | null;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
};

/** The moment an issue's current status began, as the issue records it. */
function statusStamp(issue: BackfillIssue): Date {
  switch (issue.status) {
    case "DONE":
      return issue.completedAt ?? issue.createdAt;
    case "CANCELLED":
      return issue.canceledAt ?? issue.createdAt;
    case "IN_PROGRESS":
      return issue.startedAt ?? issue.createdAt;
    default:
      return issue.createdAt;
  }
}

/**
 * Seed the scope history of a cycle that predates it: every issue in the cycle gets an
 * `added` at its creation and, when it is already under way or finished, a `state` at the
 * recorded stamp. Issues that have left since the trigger started get their `added` too, so
 * the removal the trigger wrote still has something to remove. Idempotent: the cycle row is
 * locked and marked, so a second call (a concurrent page load, the daily sweep) does nothing.
 */
export async function ensureCycleScopeBackfilled(cycleId: string) {
  return prisma.$transaction(async (tx) => {
    const locked =
      await tx.$queryRaw<{ id: string; scopeBackfilledAt: Date | null }[]>`
        SELECT "id", "scopeBackfilledAt" FROM "Cycle" WHERE "id" = ${cycleId} FOR UPDATE
      `;
    const cycle = locked[0];

    if (!cycle || cycle.scopeBackfilledAt) return 0;

    const [inCycle, existing] = await Promise.all([
      tx.issue.findMany({
        where: { cycleId, archivedAt: null },
        select: issueSelect,
      }),
      tx.cycleScopeEvent.findMany({
        where: { cycleId },
        select: { issueId: true, kind: true },
      }),
    ]);
    const kinds = new Map<string, Set<string>>();

    for (const event of existing) {
      const set = kinds.get(event.issueId) ?? new Set<string>();

      set.add(event.kind);
      kinds.set(event.issueId, set);
    }

    // Issues the trigger saw leave before their `added` existed.
    const missingAdded = [...kinds.keys()].filter(
      (issueId) => !kinds.get(issueId)!.has("added"),
    );
    const gone =
      missingAdded.length > 0
        ? await tx.issue.findMany({
            where: { id: { in: missingAdded } },
            select: issueSelect,
          })
        : [];
    const rows: Prisma.CycleScopeEventCreateManyInput[] = [];
    const stillIn = new Set(inCycle.map((row) => row.id));

    for (const issue of [...inCycle, ...gone] as BackfillIssue[]) {
      const seen = kinds.get(issue.id);

      if (!seen?.has("added")) {
        rows.push({
          cycleId,
          teamId: issue.teamId,
          issueId: issue.id,
          issueNumber: issue.number,
          kind: "added",
          at: issue.createdAt,
          estimate: issue.estimate,
          status: issue.status,
          assigneeId: issue.assigneeId,
          reason: "backfill",
        });
      }
      if (
        !seen?.has("state") &&
        issue.status !== "TODO" &&
        issue.status !== "BACKLOG" &&
        stillIn.has(issue.id)
      ) {
        rows.push({
          cycleId,
          teamId: issue.teamId,
          issueId: issue.id,
          issueNumber: issue.number,
          kind: "state",
          at: statusStamp(issue),
          estimate: issue.estimate,
          status: issue.status,
          assigneeId: issue.assigneeId,
          reason: "backfill",
        });
      }
    }

    if (rows.length) await tx.cycleScopeEvent.createMany({ data: rows });
    await tx.cycle.update({
      where: { id: cycleId },
      data: { scopeBackfilledAt: new Date() },
    });

    return rows.length;
  });
}

/** Seed the history of every cycle that has none yet; the daily sweep calls it once. */
export async function backfillCycleScope() {
  const cycles = await prisma.cycle.findMany({
    where: { scopeBackfilledAt: null },
    select: { id: true },
  });
  let seeded = 0;

  for (const cycle of cycles) {
    try {
      seeded += await ensureCycleScopeBackfilled(cycle.id);
    } catch (error) {
      logger.warn(
        "cycle.scope_backfill_failed",
        { cycleId: cycle.id },
        error,
      );
    }
  }

  return { cycles: cycles.length, seeded };
}

export async function readCycleScopeEvents(
  cycleId: string,
  db: HistoryDb = prisma,
): Promise<ScopeEventRow[]> {
  const cycle = await db.cycle.findUnique({
    where:{id:cycleId}, select:{completedAt:true,rollover:{select:{id:true,at:true}}},
  });
  const end = cycle?.rollover?.at ?? cycle?.completedAt;
  // The transfer is a change to the receiving cycle. It must not erase the
  // source cycle's final workload or convert an open issue into a cancellation.
  return db.cycleScopeEvent.findMany({
    where: { cycleId, ...(end ? {at:{lte:end}} : {}),
      ...(cycle?.rollover ? { OR:[{advanceId:null},{advanceId:{not:cycle.rollover.id}}] } : {}),
    },
    select: eventSelect,
    orderBy: [{ at: "asc" }, { id: "asc" }],
  });
}

export type CycleHistoryAnalytics = {
  points: ReturnType<typeof burndownFromHistory>;
  issueCount: ReturnType<typeof burndownFromHistory>;
  scope: ReturnType<typeof scopeChangeFromHistory>;
  people: ReturnType<typeof peopleFromHistory>;
  completion: ReturnType<typeof completionFromHistory>;
  totals: { issues: number; done: number; points:number };
  /** Issues the history knows in the cycle right now, in scope or not. */
  trackedIssues: number;
};

/**
 * Burndown, scope change, workload and completion for one cycle, replayed from its scope
 * history rather than from the issues as they are now, so a later edit, move or delete
 * cannot change what a past day looked like.
 */
export async function cycleHistoryAnalytics(
  cycle: HistoryCycle & { id: string },
  opts: { now?: Date; db?: HistoryDb } = {},
) {
  const db = opts.db ?? prisma;
  const now = opts.now ?? new Date();
  const events = await readCycleScopeEvents(cycle.id, db);
  const replay = scopeReplay(events);
  const states = replay.at(new Date(now.getTime() + 1));
  const assigneeIds = [...new Set(
    [...states.values()]
      .map((state) => state.assigneeId)
      .filter((id): id is string => Boolean(id)),
  )];
  const users =
    assigneeIds.length > 0
      ? await db.user.findMany({
          where: { id: { in: assigneeIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
  const names = new Map(
    users.map((user) => [user.id, user.name || user.email] as const),
  );

  const live = [...states.values()].filter(
    (state) => state.inScope && state.status !== "CANCELLED",
  );

  return {
    points: burndownFromHistory(events, cycle, { unit: "points", now }),
    issueCount: burndownFromHistory(events, cycle, { unit: "issues", now }),
    scope: scopeChangeFromHistory(events, cycle, "points"),
    people: peopleFromHistory(states, names),
    completion: completionFromHistory(states, cycle),
    totals: {
      points:live.reduce((sum,state)=>sum+state.points,0),
      issues: live.length,
      done: live.filter((state) => state.status === "DONE").length,
    },
    trackedIssues: states.size,
  };
}

/**
 * Planned and completed points of each cycle from its history: the scope the cycle began
 * with, and what was finished by its end (or now). Cycles without history fall back to the
 * issues as they are now.
 */
export async function velocityFromHistory(
  cycles: (HistoryCycle & { id: string; name: string; scopeBackfilledAt: Date | null })[],
  opts: { now?: Date; db?: HistoryDb } = {},
) {
  const db = opts.db ?? prisma;
  const now = opts.now ?? new Date();
  const points: VelocityPoint[] = [];

  for (const cycle of cycles) {
    const events = await readCycleScopeEvents(cycle.id, db);
    const horizon = new Date(Math.min(now.getTime(), cycle.endDate.getTime()) + 1);

    if (events.length) {
      const states = scopeReplay(events).at(horizon);
      const values = [...states.values()].filter(
        (state) => state.inScope && state.status !== "CANCELLED",
      );
      const first = burndownFromHistory(events, cycle, { unit: "points", now })[0];

      points.push({
        name: cycle.name,
        planned: first?.scope ?? 0,
        completed: values.reduce(
          (sum, state) => sum + (state.status === "DONE" ? state.points : 0),
          0,
        ),
      });
    } else {
      const rows = await db.issue.findMany({
        where: { cycleId: cycle.id, archivedAt: null },
        select: {
          estimate: true,
          status: true,
          createdAt: true,
          startedAt: true,
          completedAt: true,
          canceledAt: true,
        },
      });
      const live = rows.filter((row) => !row.canceledAt);

      points.push({
        name: cycle.name,
        planned: live.reduce((sum, row) => sum + estimatePoints(row.estimate), 0),
        completed: live
          .filter((row) => row.completedAt)
          .reduce((sum, row) => sum + estimatePoints(row.estimate), 0),
      });
    }
  }

  return points;
}

/** The issues a cycle's history has in scope right now, with their standing. */
export async function cycleScopeNow(cycleId: string, now = new Date()) {
  await ensureCycleScopeBackfilled(cycleId);
  const events = await readCycleScopeEvents(cycleId);
  const states = scopeReplay(events).at(new Date(now.getTime() + 1));

  return [...states.values()].filter((state) => state.inScope);
}
