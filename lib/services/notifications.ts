import type {
  NotificationType,
  Prisma,
  Role,
} from "@/lib/generated/prisma/client";

import { planningVisibility } from "./planning-visibility";
import { readableIssueScope } from "./guest-scope";
import { workspaceAccess, type WorkspaceAccess } from "./workspace-access";

import { lowerRole } from "@/lib/roles";
import { prisma } from "@/lib/db";
import { sendInboxEmail } from "@/lib/email";
import { normalizeMuted, unmutedRecipients } from "@/lib/notification-prefs";

export async function deliverySettings(userId:string) {
  const row = await prisma.notificationPreference.findUnique({where:{userId}});
  return {
    inbox:normalizeMuted(row?.mutedTypes),
    email:normalizeMuted(row?.emailMuted),
    browser:normalizeMuted(row?.browserMuted),
  };
}

export async function setDeliveryChannel(userId:string,channel:"email"|"browser",muted:unknown) {
  const values = normalizeMuted(muted);
  const data = channel==="email" ? {emailMuted:values} : {browserMuted:values};
  await prisma.notificationPreference.upsert({where:{userId},create:{userId,mutedTypes:[],...data},update:data});
  return values;
}

export async function wakeInbox(now=new Date(), userId?:string) {
  return prisma.notification.updateMany({
    where:{userId,archivedAt:null,snoozedUntil:{lte:now}},
    data:{snoozedUntil:null,unsnoozedAt:now,readAt:null},
  });
}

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
  eventId?: string;
  recipientId?:string;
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
      userId: { equals:opts.recipientId, not:opts.actorId ?? undefined },
      user:{disabled:false,memberships:{some:{teamId:opts.teamId}}},
    },
    select: { userId: true },
  });

  if (!subs.length) return;

  const recipients = await filterUnmuted(
    subs.map((s) => s.userId),
    opts.type,
  );

  if (!recipients.length) return;

  const inserted = await prisma.notification.createManyAndReturn({
    skipDuplicates:true, select:{userId:true},
    data: recipients.map((userId) => ({
      deliveryKey:opts.eventId ? [opts.eventId,opts.type,userId].join(":") : null,
      userId,
      teamId: opts.teamId,
      issueId: opts.issueId,
      type: opts.type,
      title: opts.title,
      body: opts.body ?? "",
    })),
  });

  await emailInboxNotices({
    userIds: inserted.map(row=>row.userId),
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

  const wanted = await filterUnmuted(opts.userIds,opts.type);
  const muted = await prisma.notificationPreference.findMany({
    where:{userId:{in:wanted},emailMuted:{has:opts.type}},select:{userId:true},
  });
  const excluded = new Set(muted.map(r=>r.userId));
  const recipients = wanted.filter(id=>!excluded.has(id));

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

function planningAccess(ctx: WorkspaceAccess) {
  return planningVisibility(ctx.teamIds.filter(id => ctx.teams.get(id)?.role !== "GUEST"));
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
      planningAccess(ctx),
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
    grouped?: boolean;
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
  await wakeInbox(now,userId);
  const filter: Prisma.NotificationWhereInput = {
    ...(opts.view === "archived"
      ? {
          userId: ctx.userId,
          teamId: { in: ctx.teamIds },
          archivedAt: { not: null },
          AND: [planningAccess(ctx)],
          OR: [{ issueId: null }, { issue: ctx.issues }],
        }
      : inboxScope(ctx, opts.view === "snoozed", now)),
    readAt: opts.unread ? null : undefined,
    type:
      opts.view === "priority"
        ? { in: ["ASSIGNED", "MENTIONED", "REMINDER"] }
        : opts.view === "standard" ? {notIn:["ASSIGNED","MENTIONED","REMINDER"]} : undefined,
  };
  // Page conversation keys first so the last item of a group is never on a different page.
  // Prisma's groupBy cannot order groups by an aggregate (`_max`/`_min` in `orderBy` throws),
  // so group in JS over a pool of the most recent notifications. The pool is already in group
  // order, so the first row seen per key is the row that sorts its group (max surfacedAt, or
  // min snoozedUntil in the snoozed view). A notification without a threadKey is its own
  // single-row group; pages past the pool simply cover fewer groups instead of failing.
  let pageGroups: { key: string | null; rowId: string }[] | null = null;
  if (opts.grouped) {
    const pool = await prisma.notification.findMany({
      where: filter,
      orderBy:
        opts.view === "snoozed"
          ? [{ snoozedUntil: "asc" }, { id: "asc" }]
          : [{ surfacedAt: "desc" }, { id: "desc" }],
      select: { id: true, threadKey: true },
      take: 2000,
    });
    const seen = new Set<string>();
    const groups: { key: string | null; rowId: string }[] = [];
    for (const row of pool) {
      const groupKey = row.threadKey ?? `id:${row.id}`;
      if (seen.has(groupKey)) continue;
      seen.add(groupKey);
      groups.push({ key: row.threadKey, rowId: row.id });
    }
    pageGroups = groups.slice(opts.page * 50, opts.page * 50 + 51);
  }
  const threadKeys = (pageGroups ?? [])
    .map((group) => group.key)
    .filter((key): key is string => key !== null);
  const rowIds = (pageGroups ?? [])
    .filter((group) => group.key === null)
    .map((group) => group.rowId);
  const inThreads: Prisma.NotificationWhereInput[] = threadKeys.length
    ? [{ threadKey: { in: threadKeys } }]
    : [];
  const inIds: Prisma.NotificationWhereInput[] = rowIds.length
    ? [{ id: { in: rowIds } }]
    : [];
  const rowsWhere: Prisma.NotificationWhereInput = !pageGroups
    ? filter
    : pageGroups.length === 0
      ? { AND: [filter, { id: { in: [] } }] }
      : { AND: [filter, { OR: [...inThreads, ...inIds] }] };
  const [rows, unread] = await Promise.all([
    prisma.notification.findMany({
      where: rowsWhere,
      include: {
        issue: {
          select: {
            id: true,
            teamId: true,
            number: true,
            title: true,
            description: true,
            estimate: true,
            order: true,
            updatedAt: true,
            createdAt: true,
            cycleId: true,
            projectId: true,
            parentId: true,
            creatorId: true,
            labels: { select: { labelId: true } },
            status: true,
            priority: true,
            dueDate: true,
            workflowStatusId:true,
            assigneeId:true,
            archivedAt: true,
            revision: true,
          },
        },
      },
      orderBy:
        opts.view === "snoozed"
          ? [{ snoozedUntil: "asc" }, { id: "asc" }]
          : [{ surfacedAt: "desc" }, { threadKey:"desc" }, { id: "desc" }],
      take: pageGroups ? undefined : 51,
      skip: pageGroups ? undefined : opts.page * 50,
    }),
    prisma.notification.count({
      where: { ...inboxScope(ctx, false, now), readAt: null },
    }),
  ]);

  return {
    unread,
    more: (pageGroups ?? rows).length > 50,
    items: (pageGroups ? rows : rows.slice(0,50)).map((n) => {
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

export async function browserInbox(
  userId: string, workspaceId: string, after: { at: Date; id: string },
) {
  const ctx = await workspaceAccess({ userId, workspaceId, readOnly: true });
  const preferences = await prisma.notificationPreference.findUnique({
    where: { userId }, select: { browserMuted: true, mutedTypes: true },
  });
  const excluded = [...new Set([...(preferences?.browserMuted ?? []), ...(preferences?.mutedTypes ?? [])])];
  const now = new Date();
  await wakeInbox(now, userId);
  return prisma.notification.findMany({
    where: {
      AND: [inboxScope(ctx, false, now), {
        OR: [{ surfacedAt: { gt: after.at } }, { surfacedAt: after.at, id: { gt: after.id } }],
      }],
      readAt: null,
      type: { notIn: excluded },
    },
    select: { id: true, surfacedAt: true },
    orderBy: [{ surfacedAt: "asc" }, { id: "asc" }],
    take: 25,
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
    ids.length > 10000 ||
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
    AND: [planningAccess(ctx)],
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
      AND: [
        planningVisibility(memberships.filter(m => m.role !== "GUEST" && cap !== "GUEST").map(m => m.teamId)),
        { OR: [{ issueId: null }, { issue: { OR: scopes } }] },
      ],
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
    data: { snoozedUntil: until, unsnoozedAt:null, readAt: null },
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
