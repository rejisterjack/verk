/**
 * Cycle analytics, as pure functions over plain rows: burndown, velocity and scope creep.
 * Dates are compared as UTC calendar days so a chart looks the same on every server.
 */
import { estimatePoints } from "@/lib/estimate-points";

const DAY_MS = 24 * 60 * 60 * 1000;

export type CycleIssueRow = {
  estimate: string | null;
  status: string;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
  /** When the issue joined the cycle, if known. Falls back to `createdAt`. */
  addedToCycleAt?: Date | null;
};

export function startOfUtcDay(date: Date): Date {
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** Every UTC day from `start` to `end`, inclusive. Capped so a bad date range cannot explode. */
export function daysBetween(start: Date, end: Date, cap = 120): Date[] {
  const first = startOfUtcDay(start).getTime();
  const last = startOfUtcDay(end).getTime();
  const days: Date[] = [];

  for (let t = first; t <= last && days.length < cap; t += DAY_MS) {
    days.push(new Date(t));
  }

  return days;
}

export type BurnPoint = {
  day: string; // YYYY-MM-DD
  scope: number; // points that were in the cycle by the end of this day
  done: number; // points finished by the end of this day
  remaining: number;
  ideal: number; // straight line from the starting scope down to 0
  future: boolean; // after today: not real data yet
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Daily burndown. `unit` picks story points or issue count. An issue counts as scope from the
 * day it joined the cycle, and as done from the day it completed. Cancelled issues leave the
 * scope from the day they were cancelled, so they do not look like unfinished work.
 */
export function burndown(
  issues: CycleIssueRow[],
  cycle: { startDate: Date; endDate: Date },
  opts: { unit?: "points" | "issues"; now?: Date } = {},
): BurnPoint[] {
  const unit = opts.unit ?? "points";
  const now = opts.now ?? new Date();
  const days = daysBetween(cycle.startDate, cycle.endDate);
  const today = startOfUtcDay(now).getTime();
  const weight = (row: CycleIssueRow) =>
    unit === "points" ? estimatePoints(row.estimate) : 1;
  const dayEnd = (day: Date) => day.getTime() + DAY_MS;
  const joined = (row: CycleIssueRow) =>
    (row.addedToCycleAt ?? row.createdAt).getTime();

  // Scope on the first day is the baseline the ideal line starts from.
  const startScope = issues
    .filter((row) => joined(row) < dayEnd(days[0] ?? cycle.startDate))
    .reduce((sum, row) => sum + weight(row), 0);
  const span = Math.max(1, days.length - 1);

  return days.map((day, index) => {
    const end = dayEnd(day);
    let scope = 0;
    let done = 0;

    for (const row of issues) {
      if (joined(row) >= end) continue;
      if (row.canceledAt && row.canceledAt.getTime() < end) continue;
      scope += weight(row);
      if (row.completedAt && row.completedAt.getTime() < end) {
        done += weight(row);
      }
    }
    const future = day.getTime() > today;

    return {
      day: iso(day),
      scope,
      done,
      remaining: scope - done,
      ideal: Math.max(0, Math.round(startScope * (1 - index / span))),
      future,
    };
  });
}

export type ScopeChange = {
  added: number;
  removed: number;
  creepPercent: number;
};

/**
 * Work added after the cycle started, and work cancelled or dropped. `creepPercent` is the
 * added scope as a share of the scope the cycle began with.
 */
export function scopeChange(
  issues: CycleIssueRow[],
  cycle: { startDate: Date },
  unit: "points" | "issues" = "points",
): ScopeChange {
  const start = startOfUtcDay(cycle.startDate).getTime() + DAY_MS;
  const weight = (row: CycleIssueRow) =>
    unit === "points" ? estimatePoints(row.estimate) : 1;
  let base = 0;
  let added = 0;
  let removed = 0;

  for (const row of issues) {
    const at = (row.addedToCycleAt ?? row.createdAt).getTime();

    if (at < start) base += weight(row);
    else added += weight(row);
    if (row.canceledAt) removed += weight(row);
  }

  return {
    added,
    removed,
    creepPercent:
      base > 0 ? Math.round((added / base) * 100) : added > 0 ? 100 : 0,
  };
}

export type VelocityPoint = {
  name: string;
  planned: number;
  completed: number;
};

/**
 * Points planned and completed in each of the last cycles, oldest first, plus the average
 * completed per cycle. Only finished cycles feed the average, since an open cycle is not done.
 */
export function velocity(
  cycles: {
    name: string;
    endDate: Date;
    issues: CycleIssueRow[];
  }[],
  opts: { unit?: "points" | "issues"; now?: Date; last?: number } = {},
): { points: VelocityPoint[]; average: number } {
  const unit = opts.unit ?? "points";
  const now = opts.now ?? new Date();
  const last = opts.last ?? 6;
  const weight = (row: CycleIssueRow) =>
    unit === "points" ? estimatePoints(row.estimate) : 1;
  const sorted = [...cycles]
    .sort((a, b) => a.endDate.getTime() - b.endDate.getTime())
    .slice(-last);
  const points = sorted.map((cycle) => {
    const live = cycle.issues.filter((row) => !row.canceledAt);

    return {
      name: cycle.name,
      planned: live.reduce((sum, row) => sum + weight(row), 0),
      completed: live
        .filter((row) => row.completedAt)
        .reduce((sum, row) => sum + weight(row), 0),
    };
  });
  const finished = sorted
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

/** One row of `CycleScopeEvent`, as the analytics read it. */
export type ScopeEventRow = {
  id: string;
  issueId: string;
  issueNumber: number;
  /** added | removed | estimate | state | assignee */
  kind: string;
  at: Date;
  estimate: string | null;
  previousEstimate: string | null;
  status: string | null;
  assigneeId: string | null;
  reason: string | null;
};

/** Where an issue stands in a cycle at a moment, as the history leaves it. */
export type ScopeIssueState = {
  issueId: string;
  issueNumber: number;
  inScope: boolean;
  points: number;
  status: string;
  assigneeId: string | null;
  /** Why it is in the cycle: created, imported, rollover … */
  reason: string | null;
  addedAt: Date | null;
  startedAt: Date | null;
  firstDoneAt: Date | null;
  /** Times it was finished and then reopened while in the cycle. */
  reopened: number;
};

const KIND_ORDER: Record<string, number> = {
  removed: 0,
  added: 1,
  estimate: 2,
  assignee: 3,
  state: 4,
};

const FINISHED = new Set(["DONE", "CANCELLED"]);

/**
 * Replay the scope events in order. Call `at` with increasing instants (one per day end):
 * each call folds in the events since the last one and returns every issue's standing.
 */
export function scopeReplay(events: ScopeEventRow[]) {
  const sorted = [...events].sort(
    (a, b) => a.at.getTime() - b.at.getTime() || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9),
  );
  const issues = new Map<string, ScopeIssueState>();
  let index = 0;

  function stateOf(row: ScopeEventRow): ScopeIssueState {
    let state = issues.get(row.issueId);

    if (!state) {
      state = {
        issueId: row.issueId,
        issueNumber: row.issueNumber,
        inScope: false,
        points: 0,
        status: row.status ?? "TODO",
        assigneeId: null,
        reason: null,
        addedAt: null,
        startedAt: null,
        firstDoneAt: null,
        reopened: 0,
      };
      issues.set(row.issueId, state);
    }

    return state;
  }

  function fold(row: ScopeEventRow) {
    const state = stateOf(row);

    switch (row.kind) {
      case "added":
        state.inScope = true;
        state.points = estimatePoints(row.estimate);
        state.status = row.status ?? state.status;
        state.assigneeId = row.assigneeId;
        state.reason = row.reason;
        state.addedAt = row.at;
        if (state.status === "IN_PROGRESS" && !state.startedAt)
          state.startedAt = row.at;
        if (state.status === "DONE" && !state.firstDoneAt) state.firstDoneAt = row.at;
        break;
      case "removed":
        state.inScope = false;
        break;
      case "estimate":
        state.points = estimatePoints(row.estimate);
        break;
      case "assignee":
        state.assigneeId = row.assigneeId;
        break;
      case "state": {
        const was = state.status;
        const next = row.status ?? state.status;

        if (next === "IN_PROGRESS" && !state.startedAt) state.startedAt = row.at;
        if (next === "DONE" && !state.firstDoneAt) state.firstDoneAt = row.at;
        if (FINISHED.has(was) && !FINISHED.has(next)) state.reopened += 1;
        state.status = next;
        break;
      }
      default:
        break;
    }
  }

  return {
    at(instant: Date): Map<string, ScopeIssueState> {
      while (index < sorted.length && sorted[index]!.at.getTime() < instant.getTime()) {
        fold(sorted[index]!);
        index += 1;
      }

      return issues;
    },
  };
}

export type HistoryCycle = {
  startDate: Date;
  endDate: Date;
  /** Dates (at any time of day) that are not working days; the ideal line holds on them. */
  exceptionDates?: Date[] | null;
};

/** Weight of an issue: story points or one. */
export function scopeWeight(
  state: ScopeIssueState,
  unit: "points" | "issues",
): number {
  return unit === "points" ? state.points : 1;
}

/**
 * Daily burndown from the scope history: what was in the cycle and what was finished by the
 * end of each day, as it stood then. An issue counts as scope from the day it entered and
 * leaves it the day it was removed, cancelled or archived. Days listed as exceptional are
 * not working days: the ideal line holds its value there.
 */
export function burndownFromHistory(
  events: ScopeEventRow[],
  cycle: HistoryCycle,
  opts: { unit?: "points" | "issues"; now?: Date } = {},
): BurnPoint[] {
  const unit = opts.unit ?? "points";
  const now = opts.now ?? new Date();
  const days = daysBetween(cycle.startDate, cycle.endDate);
  const today = startOfUtcDay(now).getTime();
  const exceptions = new Set(
    (cycle.exceptionDates ?? []).map((date) => iso(startOfUtcDay(date))),
  );
  const replay = scopeReplay(events);
  const dayEnd = (day: Date) => day.getTime() + DAY_MS;

  // Scope on the first day is the baseline the ideal line starts from.
  const first = replay.at(new Date(dayEnd(days[0] ?? cycle.startDate)));
  const startScope = [...first.values()].reduce(
    (sum, state) => sum + (state.inScope && state.status !== "CANCELLED" ? scopeWeight(state, unit) : 0),
    0,
  );
  const working = days.filter((day) => !exceptions.has(iso(day)));
  const span = Math.max(1, working.length - 1);
  const workingIndex = new Map(
    working.map((day, index) => [day.getTime(), index] as const),
  );
  // The ideal line steps down on working days and holds its value on exceptional ones.
  let held = startScope;
  const ideals = days.map((day) => {
    const index = workingIndex.get(day.getTime());

    if (index === undefined) return held;
    held = Math.max(0, Math.round(startScope * (1 - index / span)));

    return held;
  });

  return days.map((day, index) => {
    const end = dayEnd(day);
    const states = replay.at(new Date(end));
    let scope = 0;
    let done = 0;

    for (const state of states.values()) {
      if (!state.inScope || state.status === "CANCELLED") continue;
      scope += scopeWeight(state, unit);
      if (state.status === "DONE") done += scopeWeight(state, unit);
    }

    return {
      day: iso(day),
      scope,
      done,
      remaining: scope - done,
      ideal: ideals[index]!,
      future: day.getTime() > today,
    };
  });
}

/** Scope change read from the history: what entered after the first day and what left. */
export function scopeChangeFromHistory(
  events: ScopeEventRow[],
  cycle: HistoryCycle,
  unit: "points" | "issues" = "points",
): ScopeChange {
  const firstDayEnd = startOfUtcDay(cycle.startDate).getTime() + DAY_MS;
  const weight = (estimate: string | null) =>
    unit === "points" ? estimatePoints(estimate) : 1;
  let base = 0;
  let added = 0;
  let removed = 0;

  for (const row of events) {
    const at = row.at.getTime();

    if (row.kind === "added") {
      if (at < firstDayEnd) base += weight(row.estimate);
      else added += weight(row.estimate);
    } else if (at >= firstDayEnd && row.kind === "removed") {
      removed += weight(row.previousEstimate ?? row.estimate);
    } else if (at >= firstDayEnd && row.kind === "state" && row.status === "CANCELLED") {
      removed += weight(row.estimate);
    }
  }

  return {
    added,
    removed,
    creepPercent:
      base > 0 ? Math.round((added / base) * 100) : added > 0 ? 100 : 0,
  };
}

export type PersonWorkload = {
  userId: string;
  name: string;
  assigned: number;
  done: number;
  issues: number;
};

/** Workload by assignee at one moment: what each person was given and has finished. */
export function peopleFromHistory(
  states: Map<string, ScopeIssueState>,
  names: Map<string, string>,
): PersonWorkload[] {
  const byPerson = new Map<string, PersonWorkload>();

  for (const state of states.values()) {
    if (!state.inScope || state.status === "CANCELLED") continue;
    const key = state.assigneeId ?? "none";
    const entry = byPerson.get(key) ?? {
      userId: key,
      name: state.assigneeId
        ? (names.get(state.assigneeId) ?? "Unknown")
        : "Unassigned",
      assigned: 0,
      done: 0,
      issues: 0,
    };

    entry.assigned += state.points;
    entry.issues += 1;
    if (state.status === "DONE") entry.done += state.points;
    byPerson.set(key, entry);
  }

  return [...byPerson.values()].sort((a, b) => b.assigned - a.assigned);
}

export type CompletionAnalysis = {
  completedIssues: number;
  /** Mean days from start (or entry) to the first completion, over the issues finished. */
  averageDaysToComplete: number;
  reopenedIssues: number;
  cancelledIssues: number;
  /** Issues that entered this cycle by rollover. */
  carriedInIssues: number;
  addedAfterStart: number;
};

/**
 * How work was finished in a cycle: how long issues took from the moment they started (or
 * entered, when never started) to their first completion, how many came back, and how much
 * of the scope was carried in or added late.
 */
export function completionFromHistory(
  states: Map<string, ScopeIssueState>,
  cycle: HistoryCycle,
): CompletionAnalysis {
  const firstDayEnd = startOfUtcDay(cycle.startDate).getTime() + DAY_MS;
  let completed = 0;
  let totalDays = 0;
  let reopened = 0;
  let cancelled = 0;
  let carried = 0;
  let late = 0;

  for (const state of states.values()) {
    if (state.firstDoneAt) {
      completed += 1;
      const from = state.startedAt ?? state.addedAt;

      if (from)
        totalDays += Math.max(0, state.firstDoneAt.getTime() - from.getTime()) / DAY_MS;
    }
    if (state.inScope && state.status === "CANCELLED") cancelled += 1;
    reopened += state.reopened;
    if (state.inScope && state.reason === "rollover") carried += 1;
    if (state.inScope && state.addedAt && state.addedAt.getTime() >= firstDayEnd)
      late += 1;
  }

  return {
    completedIssues: completed,
    averageDaysToComplete: completed
      ? Math.round((totalDays / completed) * 10) / 10
      : 0,
    reopenedIssues: reopened,
    cancelledIssues: cancelled,
    carriedInIssues: carried,
    addedAfterStart: late,
  };
}

/** The status transition that must stamp a timestamp, or null when nothing changes. */
export function lifecycleStamps(
  from: string,
  to: string,
  existing: {
    startedAt: Date | null;
    completedAt: Date | null;
    canceledAt: Date | null;
  },
  now: Date,
): {
  startedAt?: Date | null;
  completedAt?: Date | null;
  canceledAt?: Date | null;
} {
  if (from === to) return {};
  const patch: {
    startedAt?: Date | null;
    completedAt?: Date | null;
    canceledAt?: Date | null;
  } = {};

  // Leaving a finished state clears its stamp, so reopening an issue un-burns it.
  if (from === "DONE") patch.completedAt = null;
  if (from === "CANCELLED") patch.canceledAt = null;

  if (to === "IN_PROGRESS" && !existing.startedAt) patch.startedAt = now;
  if (to === "DONE") {
    patch.completedAt = now;
    if (!existing.startedAt) patch.startedAt = now;
  }
  if (to === "CANCELLED") patch.canceledAt = now;

  return patch;
}
