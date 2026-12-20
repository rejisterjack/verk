import { prisma } from "@/lib/db";
import { daysBetween, startOfUtcDay } from "@/lib/cycle-stats";
import { estimatePoints } from "@/lib/estimate-points";
import { AuthError } from "@/lib/errors";
import {
  cycleHistoryAnalytics,
  ensureCycleScopeBackfilled,
  velocityFromHistory,
} from "@/lib/services/cycle-history";

const cycleSelect = {
  id: true,
  name: true,
  startDate: true,
  endDate: true,
  exceptionDates: true,
  scopeBackfilledAt: true,
  pausedAt: true,
  pausedMs: true,
} as const;

/**
 * Burndown, scope change, workload and completion for one cycle, replayed from its scope
 * history: a later edit, move or delete cannot change what a past day looked like. The
 * history of a cycle that predates it is seeded once, here or by the daily sweep.
 */
export async function cycleAnalytics(
  teamId: string,
  cycleId: string,
  opts: { now?: Date } = {},
) {
  const cycle = await prisma.cycle.findFirst({
    where: { id: cycleId, teamId },
    select: cycleSelect,
  });

  if (!cycle) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
  const now = opts.now ?? new Date();

  if (!cycle.scopeBackfilledAt) await ensureCycleScopeBackfilled(cycle.id);

  const history = await cycleHistoryAnalytics(cycle, { now });

  return {
    cycle,
    points: history.points,
    issueCount: history.issueCount,
    scope: history.scope,
    people: history.people,
    completion: history.completion,
    totals: history.totals,
  };
}

/** Planned vs completed points over the team's recent cycles, plus the average velocity. */
export async function teamVelocity(
  teamId: string,
  opts: { last?: number; now?: Date } = {},
) {
  const cycles = await prisma.cycle.findMany({
    where: { teamId, archivedAt: null },
    orderBy: { endDate: "desc" },
    take: opts.last ?? 6,
    select: cycleSelect,
  });
  const now = opts.now ?? new Date();

  for (const cycle of cycles) {
    if (!cycle.scopeBackfilledAt) await ensureCycleScopeBackfilled(cycle.id);
  }

  const points = await velocityFromHistory(cycles, { now });
  // Only finished cycles feed the average, since an open cycle is not done.
  const finished = cycles
    .map((cycle, index) => ({ cycle, point: points[index]! }))
    .filter(({ cycle }) => cycle.endDate.getTime() < now.getTime());
  const average = finished.length
    ? Math.round(
        finished.reduce((sum, { point }) => sum + point.completed, 0) /
          finished.length,
      )
    : 0;

  return { points, average };
}

/**
 * Write today's snapshot for every active cycle. Run daily by the cron, so a burndown keeps
 * its shape even if issues are edited or moved later. Re-running the same day just updates it.
 */
export async function snapshotActiveCycles(now = new Date()) {
  const day = startOfUtcDay(now);
  const cycles = await prisma.cycle.findMany({
    where: {
      archivedAt: null,
      startDate: { lte: now },
      endDate: { gte: new Date(day.getTime() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true },
  });

  for (const cycle of cycles) {
    const issues = await prisma.issue.findMany({
      where: { cycleId: cycle.id, archivedAt: null, canceledAt: null },
      select: { estimate: true, startedAt: true, completedAt: true },
    });
    const data = {
      scopePoints: issues.reduce(
        (sum, i) => sum + estimatePoints(i.estimate),
        0,
      ),
      scopeIssues: issues.length,
      donePoints: issues
        .filter((i) => i.completedAt)
        .reduce((sum, i) => sum + estimatePoints(i.estimate), 0),
      doneIssues: issues.filter((i) => i.completedAt).length,
      startedIssues: issues.filter((i) => i.startedAt && !i.completedAt).length,
    };

    await prisma.cycleSnapshot.upsert({
      where: { cycleId_day: { cycleId: cycle.id, day } },
      create: { cycleId: cycle.id, day, ...data },
      update: data,
    });
  }

  return cycles.length;
}

export { daysBetween };
