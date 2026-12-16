import type { NotificationType } from "@/lib/generated/prisma/client";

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
  actorId: string;
  type: NotificationType;
  title: string;
  body?: string;
}) {
  const subs = await prisma.issueSubscription.findMany({
    where: { issueId: opts.issueId, userId: { not: opts.actorId } },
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

  const [users, issue] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: recipients } },
      select: { email: true },
    }),
    prisma.issue.findUnique({
      where: { id: opts.issueId },
      select: { number: true, team: { select: { slug: true } } },
    }),
  ]);
  const origin = process.env.AUTH_URL ?? "http://localhost:23817";
  const url = issue
    ? `${origin}/t/${issue.team.slug}/issues/${issue.number}`
    : origin;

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

export async function listInbox(userId: string, teamId?: string) {
  const now = new Date();

  return prisma.notification.findMany({
    where: {
      userId,
      ...(teamId ? { teamId } : {}),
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
    where: { userId, teamId, readAt: null },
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
    data: { snoozedUntil: until },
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
