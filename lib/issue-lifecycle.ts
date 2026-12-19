/**
 * The two rules a team can switch on for issues nobody is looking at any more: Linear's
 * auto-close and auto-archive (task 1.23).
 *
 * - **Auto-close** closes open issues that have not been touched for the team's period. It
 *   waits while an issue sits in an active cycle or an unfinished project, has a due date still
 *   ahead, an SLA still running, or a sub-issue that is not itself ready to close.
 * - **Auto-archive** archives closed issues that have stayed closed and untouched for the
 *   period: not while their parent or a sub-issue is open, and only a full period after their
 *   cycle completed. An archive is never a deletion: the issue stays in the archive until
 *   somebody deletes it (G01).
 *
 * Everything here is a pure function over plain rows, so the period's boundary is unit-tested
 * with a controlled clock, before, on and after its end. The queries and the writes live in
 * `lib/services/issue-lifecycle.ts`.
 */

/** The periods Linear offers, in months; a team picks one or leaves the rule off. */
export const LIFECYCLE_PERIOD_MONTHS = [1, 3, 6, 9, 12] as const;

export type LifecyclePeriod = (typeof LIFECYCLE_PERIOD_MONTHS)[number];

export const PERIOD_LABELS: Record<LifecyclePeriod, string> = {
  1: "1 month",
  3: "3 months",
  6: "6 months",
  9: "9 months",
  12: "1 year",
};

export function isLifecyclePeriod(value: unknown): value is LifecyclePeriod {
  return (
    typeof value === "number" &&
    (LIFECYCLE_PERIOD_MONTHS as readonly number[]).includes(value)
  );
}

/**
 * Whole calendar months later, in UTC. A day past the end of a shorter month lands on that
 * month's last day: three months after 30 November is 28 (or 29) February.
 */
export function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

  return new Date(
    Date.UTC(
      year,
      month,
      Math.min(date.getUTCDate(), lastDay),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

/** Whether the period that started at `from` has run out by `now`. Its last instant counts. */
export function periodElapsed(from: Date, months: number, now: Date): boolean {
  return addMonths(from, months).getTime() <= now.getTime();
}

const CLOSED_STATUSES: ReadonlySet<string> = new Set(["DONE", "CANCELLED"]);

export function isClosed(status: string): boolean {
  return CLOSED_STATUSES.has(status);
}

/** What the rules need to know about an issue. */
export type LifecycleIssueRow = {
  id: string;
  status: string;
  parentId: string | null;
  cycleId: string | null;
  projectId: string | null;
  dueDate: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
  /** Its last edit or comment, whichever was later. */
  lastActivityAt: Date;
};

/** What the rules need to know about everything around those issues. */
export type LifecycleContext = {
  /** Cycles still running: their issues are left alone. */
  activeCycleIds: ReadonlySet<string>;
  /** Projects that are not finished: neither completed nor cancelled. */
  openProjectIds: ReadonlySet<string>;
  /** Issues whose SLA clock is still running. */
  slaRunningIssueIds: ReadonlySet<string>;
  /** When each cycle completed. A cycle missing here never did. */
  cycleCompletedAt: ReadonlyMap<string, Date>;
};

/** When an issue last became closed, or null while it is open. */
export function closedAt(
  row: Pick<LifecycleIssueRow, "completedAt" | "canceledAt">,
): Date | null {
  const times = [row.completedAt, row.canceledAt].filter(
    (time): time is Date => time != null,
  );

  return times.length
    ? new Date(Math.max(...times.map((time) => time.getTime())))
    : null;
}

/**
 * The issues auto-close may close now, in the order they were given.
 *
 * `rows` holds the stale candidates and, beside them, every sub-issue of theirs that is still
 * open: a parent is held back by a sub-issue that would not close in the same pass.
 */
export function autoCloseCandidates(
  rows: LifecycleIssueRow[],
  context: LifecycleContext,
  now: Date,
  months: number,
): string[] {
  const ready = new Set(
    rows
      .filter((row) => !isClosed(row.status))
      .filter((row) => periodElapsed(row.lastActivityAt, months, now))
      .filter((row) => !(row.cycleId && context.activeCycleIds.has(row.cycleId)))
      .filter(
        (row) => !(row.projectId && context.openProjectIds.has(row.projectId)),
      )
      .filter((row) => !(row.dueDate && row.dueDate.getTime() > now.getTime()))
      .filter((row) => !context.slaRunningIssueIds.has(row.id))
      .map((row) => row.id),
  );
  const openChildrenOf = new Map<string, LifecycleIssueRow[]>();

  for (const row of rows) {
    if (isClosed(row.status) || !row.parentId) continue;

    openChildrenOf.set(row.parentId, [
      ...(openChildrenOf.get(row.parentId) ?? []),
      row,
    ]);
  }

  // Decided from the leaves up: a parent leaves the set when one of its open sub-issues is
  // not itself ready, which may in turn hold its own parent, so pass until nothing changes.
  let changed = true;

  while (changed) {
    changed = false;

    for (const id of ready) {
      const held = (openChildrenOf.get(id) ?? []).some(
        (child) => !ready.has(child.id),
      );

      if (held) {
        ready.delete(id);
        changed = true;
      }
    }
  }

  return rows.filter((row) => ready.has(row.id)).map((row) => row.id);
}

/**
 * The issues auto-archive may archive now, in the order they were given.
 *
 * `rows` holds the closed candidates and, beside them, their open parents and their open
 * sub-issues, so each candidate can be held back by either.
 */
export function autoArchiveCandidates(
  rows: LifecycleIssueRow[],
  context: LifecycleContext,
  now: Date,
  months: number,
): string[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const heldByOpenChild = new Set(
    rows
      .filter((row) => row.parentId && !isClosed(row.status))
      .map((row) => row.parentId!),
  );

  return rows
    .filter((row) => isClosed(row.status))
    .filter((row) => {
      const closed = closedAt(row);

      // Closed, and untouched, for the whole period.
      return (
        closed != null &&
        periodElapsed(closed, months, now) &&
        periodElapsed(row.lastActivityAt, months, now)
      );
    })
    .filter((row) => {
      if (!row.cycleId) return true;
      const completedAt = context.cycleCompletedAt.get(row.cycleId);

      // A cycle's issues wait until the cycle itself has been finished for the period.
      return completedAt != null && periodElapsed(completedAt, months, now);
    })
    .filter((row) => {
      const parent = row.parentId ? byId.get(row.parentId) : undefined;

      // Not while its parent is open, or while a sub-issue is.
      return (
        !heldByOpenChild.has(row.id) && !(parent && !isClosed(parent.status))
      );
    })
    .map((row) => row.id);
}