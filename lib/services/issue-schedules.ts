import type { Prisma, Role } from "@/lib/generated/prisma/client";
import type { JobHandlerContext } from "./job-handlers";

import { z } from "zod";

import { readableIssueScope } from "./guest-scope";
import { enqueueJob } from "./jobs";
import { createIssue } from "./issues";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { nextOccurrence } from "@/lib/recurrence";
import { lowerRole } from "@/lib/roles";

type Tx = Prisma.TransactionClient;
type Kind = "issue.remind" | "issue.repeat";
const MAX_PER_ISSUE = 20;
const invalid = (message: string) => new AuthError(message, "BAD_REQUEST", 400);
const scheduleSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("remind"),
    at: z.coerce.date(),
    note: z.string().trim().max(500).default(""),
  }),
  z.object({
    action: z.literal("reschedule"),
    id: z.string().min(1),
    at: z.coerce.date(),
    revision: z.number().int().nonnegative(),
  }),
  z.object({ action: z.literal("cancel"), id: z.string().min(1) }),
  z.object({
    action: z.literal("repeat"),
    at: z.coerce.date(),
    timeZone: z.string().min(1).max(100),
    frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
    every: z.number().int().min(1).max(365),
    endsAt: z.coerce.date().nullable().optional(),
  }),
  z.object({
    action: z.enum(["pause", "resume", "stop"]),
    id: z.string().min(1),
    revision: z.number().int().nonnegative(),
  }),
]);

async function access(
  db: Tx | typeof prisma,
  teamId: string,
  userId: string,
  cap?: Role,
) {
  const member = await db.membership.findFirst({
    where: { teamId, userId, user: { disabled: false } },
    select: {
      role: true,
      guestProjectIds: true,
      team: { select: { workspaceId: true } },
    },
  });

  if (!member) return null;
  const role = cap ? lowerRole(cap, member.role) : member.role;

  if (role === "GUEST") return null;

  return {
    admin: role === "ADMIN" || role === "OWNER",
    workspaceId: member.team.workspaceId,
    where: {
      teamId,
      ...(await readableIssueScope(teamId, userId, { ...member, role })),
    } satisfies Prisma.IssueWhereInput,
  };
}
async function queue(
  tx: Tx,
  kind: Kind,
  teamId: string,
  workspaceId: string,
  row: { id: string; revision: number },
  runAt: Date,
) {
  await enqueueJob(
    {
      kind,
      teamId,
      workspaceId,
      runAt,
      payload: { id: row.id, revision: row.revision },
      dedupeKey: [kind, row.id, row.revision].join(":"),
    },
    tx,
  );
}

export async function transferIssueSchedules(
  tx: Tx, issueId: string, teamId: string, workspaceId: string, visibleUserIds: string[],
) {
  await tx.reminder.deleteMany({ where: { issueId, userId: { notIn: visibleUserIds } } });
  const reminders = await tx.reminder.updateManyAndReturn({
    where: { issueId }, data: { revision: { increment: 1 } },
    select: { id: true, revision: true, remindAt: true },
  });
  for (const reminder of reminders)
    await queue(tx, "issue.remind", teamId, workspaceId, reminder, reminder.remindAt);
  // A repeating issue can start producing work in a new team. Require its owner
  // to resume it there once they've checked the new template.
  await tx.recurringIssue.updateMany({
    where: { issueId }, data: { paused: true, revision: { increment: 1 } },
  });
}

export async function issueSchedules(
  teamId: string,
  userId: string,
  issueId: string,
  cap?: Role,
) {
  const scope = await access(prisma, teamId, userId, cap);

  if (!scope) return null;
  const row = await prisma.issue.findFirst({
    where: { ...scope.where, id: issueId, archivedAt: null },
    select: {
      visibility: true,
      reminders: {
        where: { userId },
        orderBy: { remindAt: "asc" },
        select: { id: true, note: true, remindAt: true, revision: true },
      },
      recurrence: {
        select: {
          id: true,
          userId: true,
          revision: true,
          frequency: true,
          every: true,
          timeZone: true,
          nextAt: true,
          endsAt: true,
          paused: true,
        },
      },
    },
  });

  if (!row) return null;
  const repeat = row.recurrence;

  return {
    reminders: row.reminders,
    canRepeat: row.visibility === "TEAM",
    repeat: repeat
      ? { ...repeat, canManage: scope.admin || repeat.userId === userId }
      : null,
  };
}
export async function changeSchedule(
  teamId: string,
  userId: string,
  issueId: string,
  input: unknown,
  now = new Date(),
  cap?: Role,
  transaction?: Tx,
  replaceReminders = false,
) {
  const data = scheduleSchema.safeParse(input);

  if (!data.success) throw invalid("Check the date, interval and note.");
  const op = data.data;

  if ("at" in op && op.at <= now)
    throw invalid("Choose a future date and time.");
  if (op.action === "repeat") {
    if (op.endsAt && op.endsAt < op.at)
      throw invalid("End the series after the first occurrence.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: op.timeZone }).format(op.at);
    } catch {
      throw invalid("Invalid time zone.");
    }
  }

  const apply = async (tx: Tx) => {
    const scope = await access(tx, teamId, userId, cap);

    if (!scope) throw new AuthError("Member access required");
    const issue = await tx.issue.findFirst({
      where: { ...scope.where, id: issueId, archivedAt: null },
      select: { id: true, visibility: true },
    });

    if (!issue) throw new AuthError("Issue unavailable", "NOT_FOUND", 404);
    if (op.action === "cancel") {
      await tx.reminder.deleteMany({ where: { id: op.id, userId, issueId } });

      return;
    }
    if (op.action === "remind" || op.action === "reschedule") {
      if (op.action === "remind" && replaceReminders)
        await tx.reminder.deleteMany({ where: { issueId, userId } });
      if (
        op.action === "remind" &&
        (await tx.reminder.count({ where: { userId, issueId } })) >=
          MAX_PER_ISSUE
      )
        throw invalid("Remove an existing reminder first.");
      const reminder =
        op.action === "remind"
          ? await tx.reminder.create({
              data: { userId, issueId, note: op.note, remindAt: op.at },
            })
          : await tx.reminder.update({
              where: { id: op.id, userId, issueId, revision: op.revision },
              data: { revision: { increment: 1 }, remindAt: op.at },
            });

      await queue(
        tx,
        "issue.remind",
        teamId,
        scope.workspaceId,
        reminder,
        op.at,
      );

      return;
    }
    if (op.action === "repeat") {
      if (issue.visibility !== "TEAM")
        throw invalid("Only team-visible issues can repeat.");
      const rule = await tx.recurringIssue.create({
        data: {
          issueId,
          userId,
          frequency: op.frequency,
          every: op.every,
          anchor: op.at,
          timeZone: op.timeZone,
          nextAt: op.at,
          endsAt: op.endsAt,
        },
      });

      await queue(tx, "issue.repeat", teamId, scope.workspaceId, rule, op.at);

      return;
    }
    const where = {
      id: op.id,
      revision: op.revision,
      issueId,
      ...(scope.admin ? {} : { userId }),
    };
    const current = await tx.recurringIssue.findFirst({ where });

    if (!current)
      throw new AuthError(
        "The rule changed or you cannot edit it.",
        "CONFLICT",
        409,
      );
    if (op.action === "stop") {
      await tx.recurringIssue.delete({ where });

      return;
    }
    if (op.action === "pause") {
      await tx.recurringIssue.update({
        where,
        data: { paused: true, revision: { increment: 1 } },
      });

      return;
    }
    if (issue.visibility !== "TEAM")
      throw invalid("Only team-visible issues can repeat.");
    const next = nextOccurrence(current, now);

    if (!next)
      throw invalid("The series has ended. Stop it and set a new schedule.");
    const rule = await tx.recurringIssue.update({
      where,
      data: { paused: false, revision: { increment: 1 }, nextAt: next },
    });

    await queue(tx, "issue.repeat", teamId, scope.workspaceId, rule, next);
  };

  return transaction ? apply(transaction) : prisma.$transaction(apply);
}

export async function runSchedule(
  kind: Kind,
  { payload, teamId }: JobHandlerContext,
  now = new Date(),
) {
  const { id, revision } = payload;

  if (
    !teamId ||
    typeof id !== "string" ||
    typeof revision !== "number" ||
    !Number.isInteger(revision)
  )
    throw invalid("Invalid scheduled job");
  if (kind === "issue.remind") {
    await prisma.$transaction(async (tx) => {
      const row = await tx.reminder.findFirst({
        where: { id, revision, remindAt: { lte: now }, issue: { teamId } },
      });

      if (!row) return;
      const { userId, issueId } = row;

      // Conditional deletion is the delivery claim. A failure rolls both writes back.
      if (!(await tx.reminder.deleteMany({ where: { id, revision } })).count)
        return;
      const scope = await access(tx, teamId, userId);

      if (!scope) return;
      const issue = await tx.issue.findFirst({
        where: { ...scope.where, id: issueId, archivedAt: null },
        select: { title: true },
      });

      if (!issue) return;
      const prefs = await tx.notificationPreference.findUnique({
        where: { userId },
      });

      if (prefs?.mutedTypes.includes("REMINDER")) return;
      await tx.notification.create({
        data: {
          userId,
          teamId,
          issueId,
          type: "REMINDER",
          title: "Reminder: " + issue.title,
          body: row.note,
        },
      });
    });

    return;
  }
  const where = {
    id,
    revision,
    paused: false,
    nextAt: { lte: now },
    issue: { teamId },
  };
  const rule = await prisma.recurringIssue.findFirst({ where });

  if (!rule) return;
  const scope = await access(prisma, teamId, rule.userId);
  const issue = scope
    ? await prisma.issue.findFirst({
        where: {
          id: rule.issueId,
          teamId,
          visibility: "TEAM",
          archivedAt: null,
        },
        include: {
          labels: { select: { labelId: true } },
          project: {
            select: {
              archivedAt: true,
              teamId: true,
              contributors: { where: { teamId }, select: { teamId: true } },
            },
          },
        },
      })
    : null;

  if (
    !scope ||
    !issue ||
    (issue.project &&
      (issue.project.archivedAt ||
        (issue.project.teamId !== teamId &&
          !issue.project.contributors.length)))
  ) {
    await prisma.recurringIssue.updateMany({
      where,
      data: { paused: true, revision: { increment: 1 } },
    });

    return;
  }
  const assigneeId =
    issue.assigneeId &&
    (await prisma.membership.findFirst({
      where: { userId: issue.assigneeId, teamId, user: { disabled: false } },
      select: { id: true },
    }))
      ? issue.assigneeId
      : null;
  // One catch-up after downtime, then resume the original calendar cadence.
  const next = nextOccurrence(rule, now);

  await createIssue(
    teamId,
    rule.userId,
    {
      title: issue.title,
      description: issue.description,
      priority: issue.priority,
      status: "TODO",
      assigneeId,
      projectId: issue.projectId,
      labelIds: issue.labels.map((label) => label.labelId),
    },
    async (tx, createdId) => {
      // Lost leases, cancellation, source edits and access changes must roll back the new issue too.
      const claimed = await tx.recurringIssue.updateMany({
        where: {
          ...where,
          issue: {
            teamId,
            archivedAt: null,
            visibility: "TEAM",
            revision: issue.revision,
          },
          user: {
            disabled: false,
            memberships: { some: { teamId, role: { not: "GUEST" } } },
          },
        },
        data: {
          lastIssueId: createdId,
          revision: { increment: 1 },
          paused: !next,
          nextAt: next ?? rule.nextAt,
        },
      });

      if (!claimed.count)
        throw new AuthError("Schedule changed", "CONFLICT", 409);
      if (next)
        await queue(
          tx,
          kind,
          teamId,
          scope.workspaceId,
          { id, revision: revision + 1 },
          next,
        );
    },
  );
}

// Ignore reminders that elapsed during deletion. New revisions invalidate any leased
// jobs for the old records. Restoring a source never silently restarts a series.
export async function restoreSchedules(
  tx: Tx,
  teamId: string,
  issueId: string,
  reminders: Prisma.ReminderCreateManyInput[],
  rule: Prisma.RecurringIssueCreateManyInput | null,
  now: Date,
) {
  const owners = [
    ...new Set([
      ...reminders.map((r) => r.userId),
      ...(rule ? [rule.userId] : []),
    ]),
  ];
  const members = await tx.membership.findMany({
    where: {
      teamId,
      userId: { in: owners },
      role: { not: "GUEST" },
      user: { disabled: false },
    },
    select: { userId: true, team: { select: { workspaceId: true } } },
  });
  const allowed = new Map(members.map((m) => [m.userId, m.team.workspaceId]));

  for (const reminder of reminders) {
    const workspaceId = allowed.get(reminder.userId);
    const at = new Date(reminder.remindAt);

    if (!workspaceId || at <= now) continue;
    const created = await tx.reminder.create({
      data: { ...reminder, issueId, revision: (reminder.revision ?? 0) + 1 },
    });

    await queue(tx, "issue.remind", teamId, workspaceId, created, at);
  }
  if (rule && allowed.has(rule.userId)) {
    await tx.recurringIssue.create({
      data: {
        ...rule,
        issueId,
        paused: true,
        revision: (rule.revision ?? 0) + 1,
      },
    });
  }
}
