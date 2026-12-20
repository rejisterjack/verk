import type { Prisma } from "@/lib/generated/prisma/client";
import { Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { nextCycleWindow, type CycleSchedule } from "@/lib/cycle-schedule";
import { startOfUtcDay } from "@/lib/cycle-stats";
import { logger } from "@/lib/logger";
import { AuthError, assertRole } from "@/lib/rbac";
import { applyCycleAssignmentRules } from "@/lib/services/cycle-assignment";
import { emitDomainEvent } from "@/lib/services/domain-events";
import { resolveStatus } from "@/lib/services/workflow";
import { createCycleSchema, updateCycleSchema } from "@/lib/validators";

export const ROLLOVER_POLICIES = ["carry", "backlog", "close"] as const;

export type RolloverPolicy = (typeof ROLLOVER_POLICIES)[number];

export type RolloverKind = "schedule" | "manual" | "start-today";

const teamScheduleSelect = {
  cycleDurationWeeks: true,
  cycleCooldownDays: true,
  cycleStartWeekday: true,
  cycleStartHour: true,
  timezone: true,
  cycleRolloverPolicy: true,
  cycleCarryCompletedCycles: true,
  upcomingCycles: true,
} as const;

type TeamScheduleRow = {
  cycleDurationWeeks: number;
  cycleCooldownDays: number;
  cycleStartWeekday: number | null;
  cycleStartHour: number | null;
  timezone: string;
  cycleRolloverPolicy: string;
  cycleCarryCompletedCycles: number;
  upcomingCycles: number;
};

type Tx = Prisma.TransactionClient;

export function scheduleOf(team: TeamScheduleRow): CycleSchedule {
  return {
    durationWeeks: team.cycleDurationWeeks,
    cooldownDays: team.cycleCooldownDays,
    startWeekday: team.cycleStartWeekday,
    startHour: team.cycleStartHour,
    timezone: team.timezone,
  };
}

/** The team's rollover policy, or the default when it holds something unknown. */
export function rolloverPolicyOf(team: { cycleRolloverPolicy?: string | null }): RolloverPolicy {
  return ROLLOVER_POLICIES.includes(team.cycleRolloverPolicy as RolloverPolicy)
    ? (team.cycleRolloverPolicy as RolloverPolicy)
    : "carry";
}

/** Cycle writes are serialized per team, so two advances or generations never collide. */
async function lockTeamRow(tx: Tx, teamId: string) {
  await tx.$queryRaw`SELECT "id" FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
}

/** `Cycle N` after the highest number and count the team already has, so a name never repeats. */
async function nextCycleIdentity(tx: Tx, teamId: string) {
  const [highest, count] = await Promise.all([
    tx.cycle.aggregate({ where: { teamId }, _max: { number: true } }),
    tx.cycle.count({ where: { teamId } }),
  ]);
  const number = Math.max(highest._max.number ?? 0, count) + 1;

  return { name: `Cycle ${number}`, number };
}

/** Exceptional dates as stored: the UTC day of each, and only inside the cycle's window. */
function exceptionDatesOf(
  dates: Date[] | undefined,
  start: Date,
  end: Date,
): Date[] | undefined {
  if (!dates) return undefined;
  const from = startOfUtcDay(start).getTime();
  const to = startOfUtcDay(end).getTime();
  const days = [...new Set(dates.map((date) => startOfUtcDay(date).getTime()))].sort(
    (a, b) => a - b,
  );

  for (const day of days) {
    if (day < from || day > to)
      throw new AuthError(
        "Exceptional dates must fall inside the cycle",
        "BAD_REQUEST",
        400,
      );
  }

  return days.map((day) => new Date(day));
}

/** The person plan of one cycle becomes the next cycle's starting plan. */
async function copyCapacities(tx: Tx, fromCycleId: string, toCycleId: string) {
  const rows = await tx.cycleCapacity.findMany({
    where: { cycleId: fromCycleId },
    select: { userId: true, points: true, daysOff: true },
  });

  if (!rows.length) return 0;
  const result = await tx.cycleCapacity.createMany({
    data: rows.map((row) => ({
      cycleId: toCycleId,
      userId: row.userId,
      points: row.points,
      daysOff: row.daysOff,
    })),
    skipDuplicates: true,
  });

  return result.count;
}

/**
 * Take the rollover decision for a finished cycle, in its transaction: one row per source
 * cycle, so a retried or delayed advance carries each eligible issue at most once. Open,
 * non-triage issues are carried, dropped to the backlog or cancelled by the team's policy;
 * finished issues stay in scope for as many cycles as the team carries them forward. The
 * decision's id is set as `verk.cycle_advance_id`, so the scope events the move writes
 * carry it.
 */
async function rollOver(
  tx: Tx,
  input: {
    teamId: string;
    source: { id: string };
    target: { id: string };
    policy: RolloverPolicy;
    kind: RolloverKind;
    carryCompletedCycles: number;
    now: Date;
  },
) {
  const { teamId, source, target, policy, kind, now } = input;
  const existing = await tx.cycleRollover.findUnique({
    where: { sourceCycleId: source.id },
  });

  if (existing) return existing;

  const inSource = { teamId, cycleId: source.id, archivedAt: null };
  // Only open work rolls over, as in Linear: an issue moved back to the backlog, into
  // triage, or finished is left in the cycle it belongs to.
  const open = await tx.issue.findMany({
    where: { ...inSource, status: { in: ["TODO", "IN_PROGRESS"] }, triageAt: null },
    select: { id: true },
  });
  const finished =
    input.carryCompletedCycles > 0
      ? await tx.issue.findMany({
          where: { ...inSource, status: "DONE" },
          select: { id: true },
        })
      : [];
  const openIds = open.map((issue) => issue.id);
  const doneIds = finished.map((issue) => issue.id);
  const carried = policy === "carry" ? [...openIds, ...doneIds] : doneIds;
  const dropped = policy === "backlog" ? openIds : [];
  const closed = policy === "close" ? openIds : [];
  const rollover = await tx.cycleRollover.create({
    data: {
      sourceCycleId: source.id,
      targetCycleId: target.id,
      teamId,
      kind,
      policy,
      carriedIssueIds: carried,
      droppedIssueIds: dropped,
      closedIssueIds: closed,
      at: now,
    },
  });

  await tx.$queryRaw`SELECT set_config('verk.cycle_advance_id', ${rollover.id}, true)`;

  if (carried.length) {
    await tx.issue.updateMany({
      where: { id: { in: carried }, teamId, cycleId: source.id },
      data: { cycleId: target.id },
    });
  }
  if (dropped.length) {
    const state = await resolveStatus(teamId, { status: "BACKLOG" });

    await tx.issue.updateMany({
      where: { id: { in: dropped }, teamId, cycleId: source.id },
      data: {
        cycleId: null,
        status: "BACKLOG",
        ...(state ? { workflowStatusId: state.workflowStatusId } : {}),
      },
    });
  }
  if (closed.length) {
    const state = await resolveStatus(teamId, { status: "CANCELLED" });

    await tx.issue.updateMany({
      where: { id: { in: closed }, teamId, cycleId: source.id },
      data: {
        status: "CANCELLED",
        ...(state ? { workflowStatusId: state.workflowStatusId } : {}),
        canceledAt: now,
      },
    });
  }

  return rollover;
}

export async function listCycles(teamId: string) {
  const cycles = await prisma.cycle.findMany({
    where: { teamId, archivedAt: null },
    include: {
      _count: { select: { issues: { where: { archivedAt: null } } } },
      issues: { select: { status: true }, where: { archivedAt: null } },
    },
    orderBy: [{ isActive: "desc" }, { startDate: "desc" }],
  });

  return cycles.map((cycle) => {
    const byStatus = cycle.issues.reduce(
      (acc, issue) => {
        acc[issue.status] = (acc[issue.status] ?? 0) + 1;

        return acc;
      },
      {} as Record<string, number>,
    );
    const { issues, ...rest } = cycle;

    void issues;

    return { ...rest, byStatus };
  });
}

export async function getCycle(teamId: string, cycleId: string) {
  return prisma.cycle.findFirst({
    where: { id: cycleId, teamId },
    include: {
      issues: {
        where: { archivedAt: null },
        include: {
          assignee: {
            select: { id: true, name: true, email: true, image: true },
          },
        },
        orderBy: [{ status: "asc" }, { order: "asc" }],
      },
      _count: { select: { issues: { where: { archivedAt: null } } } },
    },
  });
}

export async function createCycle(teamId: string, input: unknown, role: Role) {
  assertRole(role, "MEMBER");
  const data = createCycleSchema.parse(input);

  const cycle = await prisma.$transaction(async (tx) => {
    await lockTeamRow(tx, teamId);
    if (data.isActive) {
      await tx.cycle.updateMany({
        where: { teamId, archivedAt: null, isActive: true },
        data: { isActive: false },
      });
    }

    return tx.cycle.create({
      data: {
        teamId,
        name: data.name,
        startDate: data.startDate,
        endDate: data.endDate,
        isActive: data.isActive ?? false,
        capacityPoints: data.capacityPoints ?? null,
        exceptionDates:
          exceptionDatesOf(data.exceptionDates, data.startDate, data.endDate) ?? [],
      },
    });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "cycle.created",
      resourceType: "cycle",
      resourceId: cycle.id,
      payload: { name: cycle.name, isActive: cycle.isActive },
    },
    { bestEffort: true },
  );

  return cycle;
}

export async function updateCycle(
  teamId: string,
  cycleId: string,
  input: unknown,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const existing = await prisma.cycle.findFirst({
    where: { id: cycleId, teamId },
  });

  if (!existing) {
    throw new AuthError("Cycle not found", "NOT_FOUND", 404);
  }
  if (existing.archivedAt)
    throw new AuthError(
      "Restore this cycle before editing it",
      "CONFLICT",
      409,
    );
  const data = updateCycleSchema.parse(input);
  const now = new Date();
  const rolloverRef: {
    value: { id: string; carriedIssueIds: string[] } | null;
  } = { value: null };

  const cycle = await prisma.$transaction(async (tx) => {
    await lockTeamRow(tx, teamId);
    const start =
      data.startDate === undefined ? existing.startDate : data.startDate;
    const end = data.endDate === undefined ? existing.endDate : data.endDate;
    const patch: Prisma.CycleUpdateInput = {
      name: data.name,
      startDate: data.startDate,
      endDate: data.endDate,
      isActive: data.isActive,
      capacityPoints: data.capacityPoints,
      exceptionDates: exceptionDatesOf(data.exceptionDates, start, end),
    };

    if (data.isActive === true) {
      const running = await tx.cycle.findFirst({
        where: {
          teamId,
          archivedAt: null,
          isActive: true,
          NOT: { id: cycleId },
        },
      });

      await tx.cycle.updateMany({
        where: {
          teamId,
          archivedAt: null,
          isActive: true,
          NOT: { id: cycleId },
        },
        data: { isActive: false },
      });
      // "Start cycle today": starting a cycle that is still ahead moves its start to now (and
      // keeps its length), ends the running one, and carries the open issues across.
      if (existing.startDate.getTime() > now.getTime() && data.startDate === undefined) {
        const length = existing.endDate.getTime() - existing.startDate.getTime();

        patch.startDate = now;
        patch.endDate = new Date(now.getTime() + length);
      }
      if (running) {
        await tx.cycle.update({
          where: { id: running.id },
          data: { completedAt: now, pausedAt: null },
        });
        // A start by hand always carries open work across, whatever the team's policy.
        rolloverRef.value = await rollOver(tx, {
          teamId,
          source: running,
          target: { id: cycleId },
          policy: "carry",
          kind: "start-today",
          carryCompletedCycles: 0,
          now,
        });
      }
    }

    return tx.cycle.update({
      where: { id: cycleId, teamId, archivedAt: null },
      data: patch,
    });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "cycle.updated",
      resourceType: "cycle",
      resourceId: cycleId,
      payload: {
        name: cycle.name,
        isActive: cycle.isActive,
        ...(rolloverRef.value
          ? {
              advanceId: rolloverRef.value.id,
              carried: rolloverRef.value.carriedIssueIds.length,
            }
          : {}),
      },
    },
    { bestEffort: true },
  );

  return cycle;
}

export async function deleteCycle(teamId: string, cycleId: string, role: Role) {
  assertRole(role, "ADMIN");
  const existing = await prisma.cycle.findFirst({
    where: { id: cycleId, teamId },
  });

  if (!existing) {
    throw new AuthError("Cycle not found", "NOT_FOUND", 404);
  }
  await prisma.$transaction(async (tx) => {
    await tx.issue.updateMany({
      where: { cycleId },
      data: { cycleId: null },
    });
    // The history and the rollover decisions go with the cycle, before the cascade would.
    await tx.cycleScopeEvent.deleteMany({ where: { cycleId } });
    await tx.cycleRollover.deleteMany({
      where: { OR: [{ sourceCycleId: cycleId }, { targetCycleId: cycleId }] },
    });
    await tx.cycle.delete({ where: { id: cycleId } });
  });
  await emitDomainEvent(
    {
      teamId,
      type: "cycle.deleted",
      resourceType: "cycle",
      resourceId: cycleId,
      payload: { name: existing.name },
    },
    { bestEffort: true },
  );
}

/** Pause the active cycle: the schedule leaves it alone until it resumes. */
export async function pauseCycle(teamId: string, cycleId: string, role: Role) {
  assertRole(role, "MEMBER");
  const cycle = await prisma.$transaction(async (tx) => {
    const current = await tx.cycle.findFirst({ where: { id: cycleId, teamId } });

    if (!current) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
    if (current.archivedAt)
      throw new AuthError(
        "Restore this cycle before pausing it",
        "CONFLICT",
        409,
      );
    if (current.pausedAt)
      throw new AuthError("This cycle is already paused", "CONFLICT", 409);
    if (!current.isActive)
      throw new AuthError(
        "Only the active cycle can be paused",
        "BAD_REQUEST",
        400,
      );

    return tx.cycle.update({
      where: { id: cycleId },
      data: { pausedAt: new Date() },
    });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "cycle.paused",
      resourceType: "cycle",
      resourceId: cycleId,
      payload: { name: cycle.name, pausedAt: cycle.pausedAt },
    },
    { bestEffort: true },
  );

  return cycle;
}

/** Resume a paused cycle: its end moves out by the time it was paused. */
export async function resumeCycle(teamId: string, cycleId: string, role: Role) {
  assertRole(role, "MEMBER");
  const cycle = await prisma.$transaction(async (tx) => {
    const current = await tx.cycle.findFirst({ where: { id: cycleId, teamId } });

    if (!current) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
    if (current.archivedAt)
      throw new AuthError(
        "Restore this cycle before resuming it",
        "CONFLICT",
        409,
      );
    if (!current.pausedAt)
      throw new AuthError("This cycle is not paused", "CONFLICT", 409);
    const now = new Date();
    const pausedMs = Math.max(0, now.getTime() - current.pausedAt.getTime());

    return tx.cycle.update({
      where: { id: cycleId },
      data: {
        pausedAt: null,
        pausedMs: { increment: pausedMs },
        endDate: new Date(current.endDate.getTime() + pausedMs),
      },
    });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "cycle.resumed",
      resourceType: "cycle",
      resourceId: cycleId,
      payload: { name: cycle.name, endDate: cycle.endDate },
    },
    { bestEffort: true },
  );

  return cycle;
}

/** The next queued cycle: not running, not finished, still ahead. */
function queuedWhere(teamId: string, now: Date): Prisma.CycleWhereInput {
  return {
    teamId,
    archivedAt: null,
    isActive: false,
    completedAt: null,
    startDate: { gt: now },
  };
}

export type AdvanceResult = {
  cycle: { id: string; name: string; isActive: boolean };
  /** The rollover decision taken for the cycle that ended, when one was. */
  rollover: { id: string; carriedIssueIds: string[]; targetCycleId: string } | null;
  /** The id of the cycle that ended, when one did. */
  completedCycleId: string | null;
  /** A cycle the advance created. */
  createdCycleId: string | null;
};

/**
 * End the active cycle and move to the next one. With a queued cycle after the active one,
 * that one is the target and receives the carried issues; otherwise a cycle is created from
 * the team's schedule (cooldown, start day and hour). The next cycle becomes current at once
 * when its start has arrived, and otherwise waits for it. With nothing active, the next
 * queued cycle starts today, or a fresh one does. Idempotent: a source cycle is rolled over
 * once, however often this runs.
 */
export async function advanceCycle(
  teamId: string,
  role: Role,
  opts: { carryOver?: boolean; now?: Date; kind?: RolloverKind } = {},
): Promise<AdvanceResult> {
  assertRole(role, "MEMBER");
  const now = opts.now ?? new Date();
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: teamScheduleSelect,
  });

  const result = await prisma.$transaction(async (tx) => {
    await lockTeamRow(tx, teamId);
    const active = await tx.cycle.findFirst({
      where: { teamId, archivedAt: null, isActive: true },
    });

    if (!active) {
      const queued = await tx.cycle.findFirst({
        where: queuedWhere(teamId, now),
        orderBy: { startDate: "asc" },
      });

      if (queued) {
        // Its length is kept; it starts now.
        const length = queued.endDate.getTime() - queued.startDate.getTime();
        const started = await tx.cycle.update({
          where: { id: queued.id },
          data: {
            isActive: true,
            startDate: now,
            endDate: new Date(now.getTime() + length),
          },
        });

        return {
          cycle: started,
          rollover: null,
          completedCycleId: null,
          createdCycleId: null,
        };
      }
      const window = nextCycleWindow(
        { ...scheduleOf(team), startWeekday: null, startHour: null },
        now,
      );
      const fresh = await tx.cycle.create({
        data: {
          teamId,
          ...(await nextCycleIdentity(tx, teamId)),
          startDate: now,
          endDate: window.end,
          isActive: true,
          generated: true,
        },
      });

      return {
        cycle: fresh,
        rollover: null,
        completedCycleId: null,
        createdCycleId: fresh.id,
      };
    }

    const done = await tx.cycleRollover.findUnique({
      where: { sourceCycleId: active.id },
    });

    if (done) {
      // Already rolled over: a retry returns the cycle it went into.
      const target = await tx.cycle.findUniqueOrThrow({
        where: { id: done.targetCycleId },
      });

      return {
        cycle: target,
        rollover: done,
        completedCycleId: active.id,
        createdCycleId: null,
      };
    }

    let target = await tx.cycle.findFirst({
      where: {
        ...queuedWhere(teamId, now),
        startDate: { gte: active.endDate },
        endDate: { gt: now },
      },
      orderBy: { startDate: "asc" },
    });
    let createdCycleId: string | null = null;

    if (!target) {
      const window = nextCycleWindow(scheduleOf(team), active.endDate);

      // A cycle somebody made by hand over the same days receives the work, not a twin.
      target = await tx.cycle.findFirst({
        where: {
          teamId,
          archivedAt: null,
          completedAt: null,
          isActive: false,
          startDate: { gte: active.endDate },
          endDate: { gt: window.start },
        },
        orderBy: { startDate: "asc" },
      });
      if (!target) {
        target = await tx.cycle.create({
          data: {
            teamId,
            ...(await nextCycleIdentity(tx, teamId)),
            startDate: window.start,
            endDate: window.end,
            isActive: false,
            generated: true,
            capacityPoints: active.capacityPoints,
          },
        });
        createdCycleId = target.id;
      }
    }
    await copyCapacities(tx, active.id, target.id);
    await tx.cycle.update({
      where: { id: active.id },
      data: { isActive: false, completedAt: now, pausedAt: null },
    });
    const rollover =
      opts.carryOver === false
        ? null
        : await rollOver(tx, {
            teamId,
            source: active,
            target,
            policy: rolloverPolicyOf(team),
            kind: opts.kind ?? "manual",
            carryCompletedCycles: team.cycleCarryCompletedCycles,
            now,
          });
    const current =
      target.startDate.getTime() <= now.getTime()
        ? await tx.cycle.update({
            where: { id: target.id },
            data: { isActive: true },
          })
        : target;
    await tx.team.update({ where: { id: teamId }, data: { cyclesEnabled: true } });

    return {
      cycle: current,
      rollover,
      completedCycleId: active.id,
      createdCycleId,
    };
  });

  await emitDomainEvent(
    {
      teamId,
      type: "cycle.advanced",
      resourceType: "cycle",
      resourceId: result.completedCycleId ?? result.cycle.id,
      payload: {
        cycleId: result.completedCycleId ?? result.cycle.id,
        targetCycleId: result.cycle.id,
        ...(result.rollover
          ? {
              advanceId: result.rollover.id,
              carried: result.rollover.carriedIssueIds.length,
            }
          : {}),
      },
    },
    { bestEffort: true },
  );
  if (result.createdCycleId) {
    await emitDomainEvent(
      {
        teamId,
        type: "cycle.scheduled",
        resourceType: "cycle",
        resourceId: result.createdCycleId,
        payload: { cycleId: result.createdCycleId },
      },
      { bestEffort: true },
    );
  }
  if (result.cycle.isActive && result.completedCycleId === null) {
    await emitDomainEvent(
      {
        teamId,
        type: "cycle.activated",
        resourceType: "cycle",
        resourceId: result.cycle.id,
        payload: { cycleId: result.cycle.id },
      },
      { bestEffort: true },
    );
  }

  return result;
}

/**
 * Keep the team's queue of upcoming cycles at `upcomingCycles`: each one follows the end of
 * the latest cycle (cooldown, start day and hour applied), and none is created over a window
 * a cycle already covers. Serialized per team, so a retried sweep adds nothing twice.
 */
export async function ensureUpcomingCycles(teamId: string, now = new Date()) {
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: teamScheduleSelect,
  });
  const wanted = Math.min(6, Math.max(1, Math.round(team.upcomingCycles || 1)));

  const created = await prisma.$transaction(async (tx) => {
    await lockTeamRow(tx, teamId);
    const cycles = await tx.cycle.findMany({
      where: { teamId, archivedAt: null, completedAt: null },
      select: { id: true, startDate: true, endDate: true, isActive: true },
      orderBy: { startDate: "asc" },
    });
    const queued = cycles.filter(
      (cycle) => !cycle.isActive && cycle.startDate.getTime() > now.getTime(),
    );
    const rows: { id: string; name: string; startDate: Date; endDate: Date }[] = [];
    // The next window follows the latest cycle there is, so a queue chains back to back.
    let cursor = cycles.reduce(
      (latest, cycle) => Math.max(latest, cycle.endDate.getTime()),
      now.getTime(),
    );
    const schedule = scheduleOf(team);

    for (let i = queued.length; i < wanted; i++) {
      const window = nextCycleWindow(schedule, new Date(cursor));
      const overlaps = cycles.some(
        (cycle) =>
          cycle.startDate.getTime() < window.end.getTime() &&
          cycle.endDate.getTime() > window.start.getTime(),
      );

      if (overlaps) break;
      const row = await tx.cycle.create({
        data: {
          teamId,
          ...(await nextCycleIdentity(tx, teamId)),
          startDate: window.start,
          endDate: window.end,
          isActive: false,
          generated: true,
        },
        select: { id: true, name: true, startDate: true, endDate: true },
      });

      rows.push(row);
      cycles.push({ ...row, isActive: false });
      cursor = window.end.getTime();
    }

    return rows;
  });

  for (const cycle of created) {
    await emitDomainEvent(
      {
        teamId,
        type: "cycle.scheduled",
        resourceType: "cycle",
        resourceId: cycle.id,
        payload: { cycleId: cycle.id, name: cycle.name },
      },
      { bestEffort: true },
    );
  }

  return created;
}

/** Create one more upcoming cycle after the latest one, from the team's schedule. */
export async function scheduleNextCycle(teamId: string, role: Role) {
  assertRole(role, "MEMBER");
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: teamScheduleSelect,
  });

  return prisma.$transaction(async (tx) => {
    await lockTeamRow(tx, teamId);
    const now = new Date();
    const latest = await tx.cycle.findFirst({
      where: { teamId, archivedAt: null, completedAt: null },
      orderBy: { endDate: "desc" },
    });
    const window = nextCycleWindow(
      scheduleOf(team),
      latest ? latest.endDate : now,
    );

    return tx.cycle.create({
      data: {
        teamId,
        ...(await nextCycleIdentity(tx, teamId)),
        startDate: window.start,
        endDate: window.end,
        isActive: !latest,
        generated: true,
      },
    });
  });
}

/**
 * Make a queued cycle current once its start has arrived: after a cooldown, the next cycle
 * is the one the team works in from its first day. A team with a running cycle keeps it.
 */
export async function activateDueCycles(now = new Date()) {
  const due = await prisma.cycle.findMany({
    where: {
      archivedAt: null,
      isActive: false,
      completedAt: null,
      pausedAt: null,
      startDate: { lte: now },
      endDate: { gt: now },
    },
    select: { id: true, teamId: true },
    orderBy: { startDate: "asc" },
  });
  const activated: string[] = [];

  for (const cycle of due) {
    const activatedId = await prisma.$transaction(async (tx) => {
      await lockTeamRow(tx, cycle.teamId);
      const running = await tx.cycle.findFirst({
        where: { teamId: cycle.teamId, archivedAt: null, isActive: true },
      });

      if (running) return null;
      const result = await tx.cycle.updateMany({
        where: {
          id: cycle.id,
          archivedAt: null,
          isActive: false,
          completedAt: null,
        },
        data: { isActive: true },
      });

      return result.count ? cycle.id : null;
    });

    if (activatedId) {
      activated.push(cycle.teamId);
      await emitDomainEvent(
        {
          teamId: cycle.teamId,
          type: "cycle.activated",
          resourceType: "cycle",
          resourceId: activatedId,
          payload: { cycleId: activatedId },
        },
        { bestEffort: true },
      );
      // The team's assignment rules apply from the cycle's first day.
      try {
        await applyCycleAssignmentRules(cycle.teamId, { cycleId: activatedId });
      } catch (error) {
        logger.warn(
          "cycle.assignment_rules_failed",
          { teamId: cycle.teamId, cycleId: activatedId },
          error,
        );
      }
    }
  }

  return activated;
}

/**
 * The daily sweep. A finished, unpaused cycle is rolled over at its boundary, whatever the
 * cooldown: the cooldown shapes when the next cycle starts, not when the open work moves.
 * Then a queued cycle whose start has arrived becomes current, and every team that runs
 * cycles keeps its queue of upcoming cycles.
 */
export async function advanceDueCycles(now = new Date()) {
  const due = await prisma.cycle.findMany({
    where: { archivedAt: null, isActive: true, pausedAt: null, endDate: { lt: now } },
    select: { id: true, teamId: true },
  });
  const advanced: string[] = [];

  for (const cycle of due) {
    try {
      const result = await advanceCycle(cycle.teamId, "OWNER", {
        now,
        kind: "schedule",
      });

      if (result.completedCycleId) advanced.push(cycle.teamId);
    } catch (error) {
      logger.warn(
        "cycle.advance_failed",
        { cycleId: cycle.id, teamId: cycle.teamId },
        error,
      );
    }
  }

  const activated = await activateDueCycles(now);
  const teams = await prisma.team.findMany({
    where: { cyclesEnabled: true },
    select: { id: true },
  });

  for (const team of teams) {
    try {
      await ensureUpcomingCycles(team.id, now);
    } catch (error) {
      logger.warn("cycle.schedule_failed", { teamId: team.id }, error);
    }
  }

  return [...new Set([...advanced, ...activated])];
}

export function cycleCompletion(issues: { status: string }[]) {
  if (!issues.length) return { total: 0, done: 0, percent: 0 };
  const done = issues.filter(
    (i) => i.status === "DONE" || i.status === "CANCELLED",
  ).length;

  return {
    total: issues.length,
    done,
    percent: Math.round((done / issues.length) * 100),
  };
}
