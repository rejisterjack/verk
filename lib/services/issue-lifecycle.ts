import type { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import {
  addMonths,
  autoArchiveCandidates,
  autoCloseCandidates,
  isLifecyclePeriod,
  type LifecycleContext,
  type LifecyclePeriod,
} from "@/lib/issue-lifecycle";
import { logger } from "@/lib/logger";
import { slaBreached } from "@/lib/sla";
import { lifecycleStamps } from "@/lib/cycle-stats";
import { TYPE_TO_STATUS } from "@/lib/workflow";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { getWorkflow } from "@/lib/services/workflow";

/**
 * Runs the team rules that close and archive issues on their own (task 1.23). Which issues
 * qualify is decided by the pure functions in `lib/issue-lifecycle.ts`; this file reads the
 * rows they need and writes what they decide.
 *
 * A rule is not a person. It records its events with no actor, so the activity feed and the
 * automations stay attributed to people, while subscribers, webhooks and integrations still
 * hear that the issue changed. An archive it makes is the same archive a person makes: the
 * issue is kept until somebody deletes it, and the 30-day window is for deleted issues only
 * (G01).
 */

/** One run handles this many issues per rule and per team; the rest wait for the next day. */
export const LIFECYCLE_BATCH = 200;

const CLOSED_STATUSES = ["DONE", "CANCELLED"] as const;

const ROW_SELECT = {
  id: true,
  title: true,
  status: true,
  priority: true,
  revision: true,
  parentId: true,
  cycleId: true,
  projectId: true,
  dueDate: true,
  completedAt: true,
  canceledAt: true,
  createdAt: true,
  updatedAt: true,
  startedAt: true,
  assigneeId: true,
} satisfies Prisma.IssueSelect;

type RuleRow = Prisma.IssueGetPayload<{ select: typeof ROW_SELECT }>;

export type LifecycleRun = {
  /** Teams with at least one rule switched on. */
  teams: number;
  autoClosed: number;
  autoArchived: number;
};

/** One run of both rules, for every team that switched one on. A failing rule is logged and
 * skipped: the team's other rule, and every other team, still run. */
export async function applyIssueLifecycleRules(
  now = new Date(),
): Promise<LifecycleRun> {
  const teams = await prisma.team.findMany({
    where: {
      OR: [
        { autoClosePeriod: { not: null } },
        { autoArchivePeriod: { not: null } },
      ],
    },
    select: {
      id: true,
      autoClosePeriod: true,
      autoArchivePeriod: true,
      slaHours: true,
    },
  });
  const result: LifecycleRun = { teams: 0, autoClosed: 0, autoArchived: 0 };

  for (const team of teams) {
    const { autoClosePeriod, autoArchivePeriod } = team;
    // Each rule stands alone: one that fails is logged and skipped, and the other still runs.
    const rules: Array<[string, (() => Promise<number>) | null]> = [
      [
        "auto-close",
        isLifecyclePeriod(autoClosePeriod)
          ? () => autoCloseTeam(team.id, autoClosePeriod, team.slaHours, now)
          : null,
      ],
      [
        "auto-archive",
        isLifecyclePeriod(autoArchivePeriod)
          ? () => autoArchiveTeam(team.id, autoArchivePeriod, now)
          : null,
      ],
    ];
    let ran = false;

    for (const [rule, run] of rules) {
      if (!run) continue;

      try {
        const count = await run();

        if (rule === "auto-close") result.autoClosed += count;
        else result.autoArchived += count;
        ran = true;
      } catch (error) {
        logger.error("lifecycle.rule_failed", { teamId: team.id, rule }, error);
      }
    }

    if (ran) result.teams += 1;
  }

  return result;
}

/** Each row with the later of its last edit and its last comment: a comment is activity too. */
async function withLastActivity(rows: RuleRow[]) {
  const ids = rows.map((row) => row.id);
  const comments = ids.length
    ? await prisma.comment.groupBy({
        by: ["issueId"],
        where: { issueId: { in: ids } },
        _max: { createdAt: true },
      })
    : [];
  const lastComment = new Map(
    comments.map((row) => [row.issueId, row._max.createdAt?.getTime() ?? 0]),
  );

  return rows.map((row) => ({
    ...row,
    lastActivityAt: new Date(
      Math.max(row.updatedAt.getTime(), lastComment.get(row.id) ?? 0),
    ),
  }));
}

/** Whether the issue's SLA clock is still running: a target is set and not yet breached. */
function slaRunning(
  row: Pick<RuleRow, "priority" | "status" | "createdAt">,
  slaHours: unknown,
  now: Date,
): boolean {
  if (!slaHours || typeof slaHours !== "object" || Array.isArray(slaHours)) {
    return false;
  }
  const hours = (slaHours as Record<string, unknown>)[row.priority];

  return (
    typeof hours === "number" &&
    hours > 0 &&
    !slaBreached(row.priority, row.status, row.createdAt, slaHours, now)
  );
}

/**
 * Close the team's stale open issues. Linear moves an auto-closed issue to a canceled state,
 * the first one unless the team has only Duplicate; a team with no closed state of any kind
 * has nothing to move to, and the rule waits.
 */
async function autoCloseTeam(
  teamId: string,
  period: LifecyclePeriod,
  slaHours: unknown,
  now: Date,
): Promise<number> {
  const statuses = await getWorkflow(teamId);
  const closeState =
    statuses.find(
      (row) => row.type === "canceled" && row.key !== "duplicate",
    ) ??
    statuses.find((row) => row.type === "canceled") ??
    statuses.find((row) => row.type === "completed");

  if (!closeState) {
    logger.warn("lifecycle.auto_close_without_state", { teamId });

    return 0;
  }

  const page = await prisma.issue.findMany({
    where: {
      teamId,
      archivedAt: null,
      status: { notIn: [...CLOSED_STATUSES] },
      // Touched inside the period: not this rule's business, whatever else is true of it.
      updatedAt: { lt: addMonths(now, -period) },
    },
    select: ROW_SELECT,
    orderBy: { updatedAt: "asc" },
    take: LIFECYCLE_BATCH,
  });

  if (page.length === 0) return 0;

  const pageIds = new Set(page.map((row) => row.id));
  // A parent is held back by an open sub-issue, so the rule has to see those too.
  const openChildren = await prisma.issue.findMany({
    where: {
      teamId,
      parentId: { in: [...pageIds] },
      archivedAt: null,
      status: { notIn: [...CLOSED_STATUSES] },
    },
    select: ROW_SELECT,
    take: LIFECYCLE_BATCH * 10,
  });
  const rows = await withLastActivity([...page, ...openChildren]);
  const [activeCycles, openProjects] = await Promise.all([
    prisma.cycle.findMany({
      where: { teamId, isActive: true },
      select: { id: true },
    }),
    prisma.project.findMany({
      where: { teamId, status: { notIn: ["COMPLETED", "CANCELLED"] } },
      select: { id: true },
    }),
  ]);
  const context: LifecycleContext = {
    activeCycleIds: new Set(activeCycles.map((cycle) => cycle.id)),
    openProjectIds: new Set(openProjects.map((project) => project.id)),
    slaRunningIssueIds: new Set(
      rows.filter((row) => slaRunning(row, slaHours, now)).map((row) => row.id),
    ),
    cycleCompletedAt: new Map(),
  };
  // Only the page is decided now; the rows beside it are there for the sub-issue rule.
  const ids = new Set(
    autoCloseCandidates(rows, context, now, period).filter((id) =>
      pageIds.has(id),
    ),
  );
  const closeStatus = TYPE_TO_STATUS[closeState.type];
  let closed = 0;

  for (const row of rows) {
    if (!ids.has(row.id)) continue;

    const changes = {
      status: closeStatus,
      workflowStatusId: closeState.id,
      autoClosedAt: now,
    };
    const stamps = lifecycleStamps(row.status, closeStatus, row, now);
    const event = await prisma.$transaction(async (tx) => {
      // Guarded on the revision: an issue somebody touched meanwhile is left for tomorrow.
      const updated = await tx.issue.updateMany({
        where: { id: row.id, teamId, archivedAt: null, revision: row.revision },
        data: {
          ...changes,
          ...stamps,
          triageAt: null,
          revision: { increment: 1 },
        },
      });

      if (updated.count === 0) return null;

      return recordDomainEvent(
        {
          teamId,
          type: "issue.updated",
          actorId: null,
          resourceType: "issue",
          resourceId: row.id,
          payload: {
            previousRevision: row.revision,
            revision: row.revision + 1,
            changes,
            reason: "auto-close",
            before: { status: row.status, title: row.title },
          },
        },
        tx,
      );
    });

    if (!event) continue;

    closed += 1;

    await dispatchDomainEvent({
      event,
      snapshot: {
        before: row,
        after: {
          ...row,
          ...changes,
          ...stamps,
          triageAt: null,
          revision: row.revision + 1,
          updatedAt: now,
        },
        changes,
      },
    });
  }

  return closed;
}

/**
 * Archive the team's long-closed issues. A project still running does not hold an issue back
 * (Linear's rule too): only its parent, a sub-issue or a cycle that is not finished can.
 */
async function autoArchiveTeam(
  teamId: string,
  period: LifecyclePeriod,
  now: Date,
): Promise<number> {
  const page = await prisma.issue.findMany({
    where: {
      teamId,
      archivedAt: null,
      status: { in: [...CLOSED_STATUSES] },
      updatedAt: { lt: addMonths(now, -period) },
    },
    select: ROW_SELECT,
    orderBy: { updatedAt: "asc" },
    take: LIFECYCLE_BATCH,
  });

  if (page.length === 0) return 0;

  const pageIds = new Set(page.map((row) => row.id));
  const parentIds = [
    ...new Set(page.map((row) => row.parentId).filter((id) => id != null)),
  ];
  const cycleIds = [
    ...new Set(page.map((row) => row.cycleId).filter((id) => id != null)),
  ];
  const [openRelations, cycles] = await Promise.all([
    prisma.issue.findMany({
      where: {
        teamId,
        archivedAt: null,
        status: { notIn: [...CLOSED_STATUSES] },
        OR: [{ id: { in: parentIds } }, { parentId: { in: [...pageIds] } }],
      },
      select: ROW_SELECT,
      take: LIFECYCLE_BATCH * 10,
    }),
    prisma.cycle.findMany({
      where: { teamId, id: { in: cycleIds } },
      select: { id: true, isActive: true, completedAt: true },
    }),
  ]);
  const rows = await withLastActivity([...page, ...openRelations]);
  const context: LifecycleContext = {
    activeCycleIds: new Set(),
    openProjectIds: new Set(),
    slaRunningIssueIds: new Set(),
    cycleCompletedAt: new Map(
      cycles.flatMap((cycle) =>
        !cycle.isActive && cycle.completedAt
          ? [[cycle.id, cycle.completedAt] as const]
          : [],
      ),
    ),
  };
  const ids = new Set(
    autoArchiveCandidates(rows, context, now, period).filter((id) =>
      pageIds.has(id),
    ),
  );
  let archived = 0;

  for (const row of rows) {
    if (!ids.has(row.id)) continue;

    const event = await prisma.$transaction(async (tx) => {
      // Guarded on the revision, like the close rule.
      const updated = await tx.issue.updateMany({
        where: { id: row.id, teamId, archivedAt: null, revision: row.revision },
        data: {
          archivedAt: now,
          // Nobody archived it: a rule did, and the issue says so until it is restored.
          archivedById: null,
          autoArchivedAt: now,
          revision: { increment: 1 },
        },
      });

      if (updated.count === 0) return null;

      return recordDomainEvent(
        {
          teamId,
          type: "issue.archived",
          actorId: null,
          resourceType: "issue",
          resourceId: row.id,
          payload: { reason: "auto-archive" },
        },
        tx,
      );
    });

    if (!event) continue;

    archived += 1;

    // The same fact a person archiving produces, so every consumer hears it once, the same way.
    await dispatchDomainEvent({
      event,
      snapshot: {
        issue: {
          ...row,
          archivedById: null,
          archivedAt: now,
          autoArchivedAt: now,
          revision: row.revision + 1,
          updatedAt: now,
        },
      },
    });
  }

  return archived;
}
