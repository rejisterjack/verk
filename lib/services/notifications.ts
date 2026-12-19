import type {
  NotificationType,
  Prisma,
  Role,
} from "@/lib/generated/prisma/client";

import { readableIssueScope } from "./guest-scope";
import { workspaceAccess, type WorkspaceAccess } from "./workspace-access";

import { lowerRole } from "@/lib/roles";
import { prisma } from "@/lib/db";
import { sendInboxEmail } from "@/lib/email";
import { normalizeMuted, unmutedRecipients } from "@/lib/notification-prefs";

export async function getMutedTypes(userId: string) {
  const row = await prisma.notificationPreference.findUnique({
    where: { userId },
    select: { mutedTypes: true },
  });

  return normalizeMuted(row?.mutedTypes ?? []);
}

export async function setMutedTypes(userId: string, types: unknown) {
  const mutedTypes = normalizeMuted(types);

  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, mutedTypes },
    update: { mutedTypes },
  });

  return mutedTypes;
}

/** Of these users, the ones who still want a notification of `type`. */
export async function filterUnmuted(
  userIds: string[],
  type: NotificationType,
): Promise<string[]> {
  if (!userIds.length) return [];
  const rows = await prisma.notificationPreference.findMany({
    where: { userId: { in: userIds } },
    select: { userId: true, mutedTypes: true },
  });

  return unmutedRecipients(
    userIds,
    type,
    new Map(rows.map((row) => [row.userId, row.mutedTypes as string[]])),
  );
}

export async function ensureSubscribed(issueId: string, userId: string) {
  await prisma.issueSubscription.upsert({
    where: { issueId_userId: { issueId, userId } },
    create: { issueId, userId },
    update: {},
  });
}

export async function notifyIssueSubscribers(opts: {
  teamId: string;
  issueId: string;
  /** Left out, or null, when nobody did it: a team rule closing an issue. */
  actorId?: string | null;
  type: NotificationType;
  title: string;
  body?: string;
}) {
  const subs = await prisma.issueSubscription.findMany({
    where: {
      issueId: opts.issueId,
      // The person who made the change does not hear about their own action.
      ...(opts.actorId ? { userId: { not: opts.actorId } } : {}),
    },
    select: { userId: true },
  });

  if (!subs.length) return;

  const recipients = await filterUnmuted(
    subs.map((s) => s.userId),
    opts.type,
  );

  if (!recipients.length) return;

  await prisma.notification.createMany({
    data: recipients.map((userId) => ({
      userId,
      teamId: opts.teamId,
      issueId: opts.issueId,
      type: opts.type,
      title: opts.title,
      body: opts.body ?? "",
    })),
  });

  await emailInboxNotices({
    userIds: recipients,
    type: opts.type,
    title: opts.title,
    body: opts.body,
    issueId: opts.issueId,
  });
}

export async function emailInboxNotices(opts: {
  userIds: string[];
  type: NotificationType;
  title: string;
  body?: string;
  issueId: string;
}) {
  if (!process.env.RESEND_API_KEY || !opts.userIds.length) return;

  const recipients = await filterUnmuted(opts.userIds, opts.type);

  if (!recipients.length) return;

  const issue = await prisma.issue.findUnique({
    where: { id: opts.issueId },
    select: {
      number: true,
      teamId: true,
      projectId: true,
      visibility: true,
      creatorId: true,
      assigneeId: true,
      readers: {
        where: { userId: { in: recipients } },
        select: { userId: true },
      },
      team: { select: { slug: true } },
    },
  });

  if (!issue) return;
  const readers = new Set([
    issue.creatorId,
    issue.assigneeId,
    ...issue.readers.map((reader) => reader.userId),
  ]);
  const members = await prisma.membership.findMany({
    where: {
      teamId: issue.teamId,
      userId: { in: recipients },
      user: { disabled: false },
    },
    select: {
      role: true,
      userId: true,
      guestProjectIds: true,
      user: { select: { email: true } },
    },
  });
  const users = members
    .filter((m) => {
      if (
        m.role === "GUEST" &&
        m.guestProjectIds.length &&
        (!issue.projectId || !m.guestProjectIds.includes(issue.projectId))
      )
        return false;

      return (
        issue.visibility === "TEAM" ||
        m.role === "ADMIN" ||
        m.role === "OWNER" ||
        readers.has(m.userId)
      );
    })
    .map((m) => m.user);
  const origin = process.env.AUTH_URL ?? "http://localhost:23817";
  const url = `${origin}/t/${issue.team.slug}/issues/${issue.number}`;

  await Promise.all(
    users.map((user) =>
      sendInboxEmail({
        to: user.email,
        title: opts.title,
        body: opts.body ?? "",
        url,
      }),
    ),
  );
}

export function inboxScope(
  ctx: WorkspaceAccess,
  snoozed = false,
  now = new Date(),
): Prisma.NotificationWhereInput {
  return {
    userId: ctx.userId,
    archivedAt: null,
    teamId: { in: ctx.teamIds },
    AND: [
      { OR: [{ issueId: null }, { issue: ctx.issues }] },
      snoozed
        ? { snoozedUntil: { gt: now } }
        : { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] },
    ],
  };
}
export async function workspaceInbox(
  userId: string,
  workspaceId: string,
  opts: {
    view: string;
    unread: boolean;
    page: number;
    teamId?: string;
    roleCap?: Role;
  },
) {
  const ctx = await workspaceAccess({
    userId,
    workspaceId,
    teamId: opts.teamId,
    roleCap: opts.roleCap,
    readOnly: true,
  });
  const now = new Date();
  const filter: Prisma.NotificationWhereInput = {
    ...(opts.view === "archived"
      ? {
          userId: ctx.userId,
          teamId: { in: ctx.teamIds },
          archivedAt: { not: null },
          OR: [{ issueId: null }, { issue: ctx.issues }],
        }
      : inboxScope(ctx, opts.view === "snoozed", now)),
    readAt: opts.unread ? null : undefined,
    type:
      opts.view === "priority"
        ? { in: ["ASSIGNED", "MENTIONED", "REMINDER"] }
        : undefined,
  };
  const [rows, unread] = await Promise.all([
    prisma.notification.findMany({
      where: filter,
      include: {
        issue: {
          select: {
            id: true,
            teamId: true,
            number: true,
            title: true,
            status: true,
            priority: true,
            archivedAt: true,
            revision: true,
          },
        },
      },
      orderBy:
        opts.view === "snoozed"
          ? [{ snoozedUntil: "asc" }, { id: "asc" }]
          : [{ createdAt: "desc" }, { id: "desc" }],
      take: 51,
      skip: opts.page * 50,
    }),
    prisma.notification.count({
      where: { ...inboxScope(ctx, false, now), readAt: null },
    }),
  ]);

  return {
    unread,
    more: rows.length > 50,
    items: rows.slice(0, 50).map((n) => {
      const { team, role } = ctx.teams.get(n.teamId)!;

      return {
        ...n,
        team: { slug: team.slug, key: team.key, name: team.name },
        editable: role !== "GUEST" && !n.issue?.archivedAt,
      };
    }),
  };
}
export async function inboxUnreadCount(userId: string, workspaceId: string) {
  const ctx = await workspaceAccess({ userId, workspaceId, readOnly: true });

  return prisma.notification.count({
    where: { ...inboxScope(ctx), readAt: null },
  });
}

export async function updateInbox(
  userId: string,
  workspaceId: string,
  ids: string[],
  operation:
    | "read"
    | "unread"
    | "wake"
    | "snooze"
    | "dismiss"
    | "archive"
    | "unarchive"
    | "all",
  until?: Date,
  limit?: { teamId: string; roleCap: Role },
  read?: boolean,
) {
  if (
    !Array.isArray(ids) ||
    ids.length > 50 ||
    ids.some((id) => typeof id !== "string")
  )
    throw new Error("Invalid selection");
  const ctx = await workspaceAccess({
    userId,
    workspaceId,
    ...limit,
    readOnly: true,
  });

  if (operation === "all")
    return prisma.notification.updateMany({
      where: { ...inboxScope(ctx), readAt: null },
      data: { readAt: new Date() },
    });
  const where = {
    userId,
    id: { in: ids },
    teamId: { in: ctx.teamIds },
    OR: [{ issueId: null }, { issue: ctx.issues }],
  };

  if (operation === "archive" || operation === "unarchive")
    return prisma.notification.updateMany({
      where,
      data: { archivedAt: operation === "archive" ? new Date() : null },
    });
  if (operation === "dismiss") return prisma.notification.deleteMany({ where });
  if (
    operation === "snooze" &&
    (!until ||
      !Number.isFinite(until.getTime()) ||
      until.getTime() <= Date.now())
  )
    throw new Error("Invalid snooze time");
  if (!["read", "unread", "wake", "snooze"].includes(operation))
    throw new Error("Unknown operation");

  return prisma.notification.updateMany({
    where,
    data: {
      readAt:
        operation === "read" || (operation === "wake" && read)
          ? new Date()
          : null,
      unsnoozedAt:
        operation === "wake"
          ? new Date()
          : operation === "snooze"
            ? null
            : undefined,
      snoozedUntil:
        operation === "wake"
          ? null
          : operation === "snooze"
            ? until
            : undefined,
    },
  });
}

export async function listInbox(userId: string, teamId?: string, cap?: Role) {
  const now = new Date();
  const memberships = await prisma.membership.findMany({
    where: { userId, teamId, user: { disabled: false } },
    select: { teamId: true, role: true, guestProjectIds: true },
  });
  const scopes = await Promise.all(
    memberships.map(async (m) => ({
      teamId: m.teamId,
      ...(await readableIssueScope(m.teamId, userId, {
        ...m,
        role: cap ? lowerRole(cap, m.role) : m.role,
      })),
    })),
  );

  return prisma.notification.findMany({
    where: {
      userId,
      archivedAt: null,
      teamId: { in: memberships.map((m) => m.teamId) },
      AND: [{ OR: [{ issueId: null }, { issue: { OR: scopes } }] }],
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }],
    },
    include: {
      issue: { select: { id: true, number: true, title: true, teamId: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function markNotificationRead(userId: string, id: string) {
  return prisma.notification.updateMany({
    where: { id, userId },
    data: { readAt: new Date() },
  });
}

export async function markAllRead(userId: string, teamId: string) {
  return prisma.notification.updateMany({
    where: {
      userId,
      teamId,
      archivedAt: null,
      readAt: null,
      OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: new Date() } }],
    },
    data: { readAt: new Date() },
  });
}

export async function snoozeNotification(
  userId: string,
  id: string,
  until: Date,
) {
  return prisma.notification.updateMany({
    where: { id, userId },
    data: { snoozedUntil: until, readAt: null },
  });
}

export async function deleteNotification(userId: string, id: string) {
  return prisma.notification.deleteMany({ where: { id, userId } });
}

export async function isSubscribed(issueId: string, userId: string) {
  const row = await prisma.issueSubscription.findUnique({
    where: { issueId_userId: { issueId, userId } },
  });

  return Boolean(row);
}

export async function unsubscribe(issueId: string, userId: string) {
  await prisma.issueSubscription.deleteMany({ where: { issueId, userId } });
}
