/**
 * Pure portfolio/analytics math. Everything here is deterministic and timezone-safe:
 * days are UTC calendar days, percentiles use nearest-rank, and no function reads the
 * clock (callers pass `now`). Unit-tested without a database.
 */

export type SnapshotIssue = {
  status: string;
  estimate: string;
  points: number;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
  archivedAt?: Date | null;
};

export type WipReport = {
  /** Open issues per status as of the day's end. */
  counts: Record<string, number>;
  /** Open issues (BACKLOG/TODO/IN_PROGRESS) bucketed by age in days. */
  aging: Record<"d0_7" | "d8_14" | "d15_30" | "d30plus", number>;
  total: number;
};

export type ThroughputReport = { issues: number; points: number };

export type CycleTimeReport = {
  p50: number | null;
  p85: number | null;
  avg: number | null;
  sample: number;
};

export type DaySnapshotData = {
  wip: WipReport;
  throughput: ThroughputReport;
  cycleTime: CycleTimeReport;
  sla: { breached: number; atRisk: number };
};

export const DAY_MS = 86_400_000;

/** Start of the UTC calendar day containing `date`. */
export function utcDayStart(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

/** Nearest-rank percentile (p in 0..100). Empty input yields null. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;

  return sorted[Math.min(sorted.length - 1, Math.max(0, rank))]!;
}

/** WIP counts per status plus age buckets, as of the day's end. Deterministic. */
export function wipReport(issues: SnapshotIssue[], dayEnd: Date): WipReport {
  const counts: Record<string, number> = {};
  const aging = { d0_7: 0, d8_14: 0, d15_30: 0, d30plus: 0 };
  let total = 0;

  for (const issue of issues) {
    if (issue.createdAt.getTime() > dayEnd.getTime()) continue;
    if (issue.archivedAt && issue.archivedAt.getTime() <= dayEnd.getTime())
      continue;
    if (issue.canceledAt && issue.canceledAt.getTime() <= dayEnd.getTime())
      continue;
    if (issue.completedAt && issue.completedAt.getTime() <= dayEnd.getTime())
      continue;

    counts[issue.status] = (counts[issue.status] ?? 0) + 1;
    total += 1;

    const ageDays = Math.floor(
      (dayEnd.getTime() - issue.createdAt.getTime()) / DAY_MS,
    );

    if (ageDays <= 7) aging.d0_7 += 1;
    else if (ageDays <= 14) aging.d8_14 += 1;
    else if (ageDays <= 30) aging.d15_30 += 1;
    else aging.d30plus += 1;
  }

  return { counts, aging, total };
}

/** Issues completed inside the day [dayStart, dayEnd). */
export function throughputOn(
  issues: SnapshotIssue[],
  dayStart: Date,
  dayEnd: Date,
): ThroughputReport {
  let count = 0;
  let points = 0;

  for (const issue of issues) {
    const at = issue.completedAt?.getTime();

    if (at == null || at < dayStart.getTime() || at >= dayEnd.getTime())
      continue;
    count += 1;
    points += issue.points;
  }

  return { issues: count, points };
}

/**
 * Cycle-time percentiles over issues completed in the trailing window ending at `dayEnd`.
 * A trailing window (not just the day itself) keeps the number stable on quiet days.
 */
export function cycleTimeReport(
  issues: SnapshotIssue[],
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

/** Average completed points per day across the most recent `days` snapshots. */
export function velocityPerDay(
  rows: Array<{ day: Date; data: DaySnapshotData }>,
  days = 30,
): number {
  const recent = rows.slice(-days);

  if (!recent.length) return 0;
  const points = recent.reduce(
    (sum, row) => sum + row.data.throughput.points,
    0,
  );

  return Math.round((points / recent.length) * 10) / 10;
}

/** Days until `remainingPoints` burn at `pointsPerDay`; null when there is no velocity. */
export function forecastDays(
  remainingPoints: number,
  pointsPerDay: number,
): number | null {
  if (pointsPerDay <= 0 || remainingPoints <= 0)
    return remainingPoints <= 0 ? 0 : null;

  return Math.ceil(remainingPoints / pointsPerDay);
}

/** The dashboard's cumulative-flow table, straight from snapshot rows. */
export function flowSeries(
  rows: Array<{ day: Date; data: DaySnapshotData }>,
  days = 30,
) {
  return rows.slice(-days).map((row) => ({
    day: row.day.toISOString().slice(0, 10),
    counts: row.data.wip.counts,
    completed: row.data.throughput.issues,
    completedPoints: row.data.throughput.points,
  }));
}
