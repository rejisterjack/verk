import type { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  accessFromTeam,
  grantOn,
  projectScope,
  issueScope,
} from "@/lib/services/effective-access";
import { estimatePoints } from "@/lib/estimate-points";
import { logger } from "@/lib/logger";
import { businessHoursBetween } from "@/lib/sla";
import {
  addDays,
  type CycleTimeReport,
  type DaySnapshotData,
  DAY_MS,
  flowSeries,
  forecastDays,
  percentile,
  throughputOn,
  utcDayStart,
  velocityPerDay,
  wipReport,
} from "@/lib/analytics";

/**
 * Team analytics: WIP, throughput, cycle time, aging and SLA, computed once per UTC day
 * into `AnalyticsSnapshot` rows by a durable job, so dashboards read a bounded number of
 * small rows instead of scanning issue history. Everything derives from issue timestamps
 * relative to the day's end — recomputing a day is safe and yields the same numbers.
 */

const issueSelect = {
  status: true,
  priority: true,
  estimate: true,
  createdAt: true,
  startedAt: true,
  completedAt: true,
  canceledAt: true,
  archivedAt: true,
  activities: {
    where: { field: { in: ["status", "estimate"] as string[] } },
    select: {
      field: true,
      fromValue: true,
      toValue: true,
      createdAt: true,
    },
    orderBy: { createdAt: "asc" as const },
  },
} as const;

export type TeamForSnapshot = {
  id: string;
  workspaceId: string;
  slaHours: unknown;
  timezone?: string;
  slaStartHour?: number;
  slaEndHour?: number;
  slaWeekdays?: string;
};

type SnapshotActivity = {
  field: string;
  fromValue: string;
  toValue: string;
  createdAt: Date;
};

type SnapshotIssueRow = {
  status: string;
  priority: string;
  estimate: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
  archivedAt?: Date | null;
  activities?: SnapshotActivity[];
};

function fieldAsOf(
  current: string,
  activities: SnapshotActivity[],
  field: string,
  cutoff: Date,
): string {
  let value = current;

  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const activity = activities[index]!;

    if (
      activity.field === field &&
      activity.createdAt.getTime() >= cutoff.getTime()
    ) {
      value = activity.fromValue;
    }
  }

  return value;
}

function lastTransition(
  issue: SnapshotIssueRow,
  toValue: string,
  cutoff: Date,
  fallback: Date | null,
): Date | null {
  const transition = [...(issue.activities ?? [])]
    .reverse()
    .find(
      (activity) =>
        activity.field === "status" &&
        activity.toValue === toValue &&
        activity.createdAt.getTime() < cutoff.getTime(),
    );

  if (transition) return transition.createdAt;

  return fallback && fallback.getTime() < cutoff.getTime() ? fallback : null;
}

/** Reconstruct mutable fields at the snapshot boundary from the activity trail. */
export function issueAt(
  issue: SnapshotIssueRow,
  cutoff: Date,
): SnapshotIssueRow & { points: number } {
  const activities = issue.activities ?? [];
  const status = fieldAsOf(issue.status, activities, "status", cutoff);
  const estimate = fieldAsOf(issue.estimate, activities, "estimate", cutoff);
  const completedAt =
    status === "DONE"
      ? lastTransition(issue, "DONE", cutoff, issue.completedAt)
      : null;
  const canceledAt =
    status === "CANCELLED"
      ? lastTransition(issue, "CANCELLED", cutoff, issue.canceledAt)
      : null;
  const startedAt =
    issue.startedAt && issue.startedAt.getTime() < cutoff.getTime()
      ? issue.startedAt
      : (lastTransition(issue, "IN_PROGRESS", cutoff, null) ?? completedAt);

  return {
    ...issue,
    status,
    estimate,
    startedAt,
    completedAt,
    canceledAt,
    points: estimatePoints(estimate),
  };
}

/** One team's numbers for one UTC day. Pure given (team, issues, day). */
export function computeDaySnapshot(
  team: TeamForSnapshot,
  issues: SnapshotIssueRow[],
  day: Date,
): DaySnapshotData {
  const dayStart = utcDayStart(day);
  const dayEnd = addDays(dayStart, 1);
  const withPoints = issues.map((issue) => issueAt(issue, dayEnd));
  const wip = wipReport(withPoints, dayEnd);

  // Deterministic SLA: evaluated as of the day's end, not the job's clock.
  let breached = 0;
  let atRisk = 0;

  for (const issue of withPoints) {
    if (issue.createdAt.getTime() > dayEnd.getTime()) continue;
    if (issue.archivedAt && issue.archivedAt.getTime() <= dayEnd.getTime())
      continue;
    if (issue.canceledAt && issue.canceledAt.getTime() <= dayEnd.getTime())
      continue;
    if (issue.completedAt && issue.completedAt.getTime() <= dayEnd.getTime())
      continue;
    const hours =
      team.slaHours &&
      typeof team.slaHours === "object" &&
      !Array.isArray(team.slaHours)
        ? (team.slaHours as Record<string, unknown>)[issue.priority]
        : null;

    if (typeof hours !== "number" || hours <= 0) continue;
    const elapsed = businessHoursBetween(
      issue.createdAt,
      dayEnd,
      {
        timezone: team.timezone,
        startHour: team.slaStartHour,
        endHour: team.slaEndHour,
        weekdays: team.slaWeekdays,
      },
      hours * 1.01,
    );

    if (elapsed > hours) breached += 1;
    else if (elapsed > hours * 0.8) atRisk += 1;
  }

  return {
    wip,
    throughput: throughputOn(withPoints, dayStart, dayEnd),
    cycleTime: cycleTimeOf(withPoints, dayEnd),
    sla: { breached, atRisk },
  };
}

function cycleTimeOf(
  issues: Array<{ startedAt: Date | null; completedAt: Date | null }>,
  dayEnd: Date,
  windowDays = 30,
): CycleTimeReport {
  const from = addDays(dayEnd, -windowDays).getTime();
  const times = issues.flatMap((issue) => {
    if (!issue.startedAt || !issue.completedAt) return [];
    const at = issue.completedAt.getTime();

    if (at < from || at > dayEnd.getTime()) return [];

    return [Math.round((at - issue.startedAt.getTime()) / DAY_MS)];
  });

  if (!times.length) return { p50: null, p85: null, avg: null, sample: 0 };

  return {
    p50: percentile(times, 50),
    p85: percentile(times, 85),
    avg: Math.round(times.reduce((a, b) => a + b, 0) / times.length),
    sample: times.length,
  };
}

/**
 * Job body: write (or refresh) the trailing days' rows for every team. Idempotent —
 * the (teamId, day) unique key upserts, so an hourly and a daily run coexist safely.
 */
export async function snapshotAllTeams(now = new Date()): Promise<number> {
  const teams = await prisma.team.findMany({
    select: {
      id: true,
      workspaceId: true,
      slaHours: true,
      timezone: true,
      slaStartHour: true,
      slaEndHour: true,
      slaWeekdays: true,
    },
  });
  const days = [addDays(utcDayStart(now), -1), utcDayStart(now)];
  let written = 0;

  for (const team of teams) {
    const issues = await prisma.issue.findMany({
      where: {
        teamId: team.id,
        createdAt: { lt: addDays(days[1]!, 1) },
      },
      select: issueSelect,
    });

    for (const day of days) {
      const data = computeDaySnapshot(team, issues, day);

      await prisma.analyticsSnapshot.upsert({
        where: { teamId_day: { teamId: team.id, day } },
        create: {
          teamId: team.id,
          workspaceId: team.workspaceId,
          day,
          data: data as never,
        },
        update: { data: data as never },
      });
      written += 1;
    }
  }

  logger.info("analytics.snapshotted", { teams: teams.length, rows: written });

  return written;
}

/** Live rollups that are cheap (small tables) and belong beside the snapshots. */
async function liveRollups(
  teamId: string,
  velocity: number,
  visible: Prisma.ProjectWhereInput = { teamId },
  issues: Prisma.IssueWhereInput = { visibility: "TEAM" },
) {
  const now = new Date();
  const [projects, initiatives, dependencies, activeCycle] = await Promise.all([
    prisma.project.findMany({
      where: { AND: [visible], archivedAt: null },
      select: {
        id: true,
        name: true,
        status: true,
        customStatus: { select: { id: true, name: true, type: true, position: true, color: true } },
        targetDate: true,
        issues: {
          where: { teamId, AND: [issues], archivedAt: null, status: { notIn: ["DONE", "CANCELLED"] } },
          select: { estimate: true },
        },
      },
    }),
    prisma.initiative.findMany({
      where: { teamId },
      select: {
        id: true,
        name: true,
        health: true,
        targetDate: true,
        workspaceId: true,
        keyResults: { select: { name: true, target: true, current: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.projectDependency.findMany({
      where: { teamId, project: { AND: [visible], archivedAt: null }, dependsOn: { AND: [visible], archivedAt: null } },
      include: {
        dependsOn: { select: { status: true, targetDate: true, name: true } },
        project: { select: { name: true } },
      },
    }),
    prisma.cycle.findFirst({
      where: { teamId, isActive: true },
      select: { capacityPoints: true },
    }),
  ]);

  // Dependency health: a waiting project is unhealthy when the project it depends on
  // is unfinished past its own target date.
  const blocked = dependencies.filter(
    (dep) =>
      dep.dependsOn.status !== "COMPLETED" &&
      dep.dependsOn.status !== "CANCELLED" &&
      dep.dependsOn.targetDate &&
      dep.dependsOn.targetDate.getTime() < now.getTime(),
  );
  const late = projects.filter(
    (project) =>
      project.targetDate &&
      project.targetDate.getTime() < now.getTime() &&
      project.status !== "COMPLETED" &&
      project.status !== "CANCELLED",
  );
  const remainingPoints = projects.reduce(
    (sum, project) =>
      sum +
      project.issues.reduce(
        (s, issue) => s + estimatePoints(issue.estimate),
        0,
      ),
    0,
  );

  const byStatus = new Map<string, {
    status: string; customStatus: (typeof projects)[number]["customStatus"]; count: number;
  }>();
  for (const { status, customStatus } of projects) {
    const id = customStatus?.id ?? status;
    const bucket = byStatus.get(id) ?? { status, customStatus, count: 0 };
    bucket.count++;
    byStatus.set(id, bucket);
  }
  return {
    projects: {
      byStatus: [...byStatus.values()].sort((a,b) =>
        (a.customStatus?.position ?? 0) - (b.customStatus?.position ?? 0) ||
        (a.customStatus?.name ?? a.status).localeCompare(b.customStatus?.name ?? b.status)),
      total: projects.length,
      active: projects.filter((p) => p.status === "IN_PROGRESS").length,
      late: late.map((p) => ({ id: p.id, name: p.name })),
      dependencyConflicts: blocked.length,
      blockedProjects: blocked.map((dep) => ({
        project: dep.project.name,
        waitsOn: dep.dependsOn.name,
      })),
    },
    initiatives,
    capacity: {
      cycleCapacityPoints: activeCycle?.capacityPoints ?? null,
      remainingPoints,
      velocityPointsPerDay: velocity,
      forecastDays: forecastDays(remainingPoints, velocity),
    },
  };
}

/**
 * The dashboard payload: the last `days` snapshot rows plus live rollups. Reads are
 * bounded (≤ days snapshot rows + small aggregates), so latency stays flat as issue
 * history grows.
 */
export async function teamAnalytics(
  teamId: string,
  opts: { days?: number; userId?: string | null } = {},
) {
  // The rollups follow the caller's projects, so a limited guest's stay inside them.
  const grant = opts.userId
    ? grantOn(await accessFromTeam(teamId, opts.userId), teamId)
    : undefined;
  if (opts.userId && !grant) throw new AuthError("Team not found", "NOT_FOUND", 404);
  const visible = projectScope(grant);

  const days = Math.min(90, Math.max(1, opts.days ?? 30));
  const [team, rows] = await Promise.all([
    prisma.team.findUnique({
      where: { id: teamId },
      select: { id: true },
    }),
    prisma.analyticsSnapshot.findMany({
      where: { teamId },
      orderBy: { day: "asc" },
      take: days,
    }),
  ]);

  if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
  const series = rows.map((row) => ({
    day: row.day,
    data: row.data as unknown as DaySnapshotData,
  }));
  const latest = series[series.length - 1] ?? null;
  const velocity = velocityPerDay(series);
  const rollups = await liveRollups(teamId, velocity, visible ?? { teamId }, grant ? issueScope(grant) ?? {} : undefined);

  return {
    generatedFrom: "snapshots",
    latestDay: latest?.day.toISOString().slice(0, 10) ?? null,
    latest: latest?.data ?? null,
    velocityPointsPerDay: velocity,
    flow: flowSeries(series, days),
    ...rollups,
  };
}
