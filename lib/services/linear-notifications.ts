import type {
  Notification,
  NotificationType,
  Prisma,
} from "@/lib/generated/prisma/client";
import type { WorkspaceAccess } from "./workspace-access";

import { z } from "zod";

import { connection, type PageArgs } from "@/lib/graphql/linear/connection";
import { idFilter, textFilter } from "@/lib/graphql/linear/filters";
import { AuthError } from "@/lib/errors";
import { prisma } from "@/lib/db";

const streams: Record<NotificationType, [string, string]> = {
  ASSIGNED: ["issueAssignedToYou", "assignments"],
  COMMENTED: ["issueNewComment", "commentsAndReplies"],
  STATUS_CHANGED: ["issueStatusChanged", "statusChanges"],
  MENTIONED: ["issueMention", "mentions"],
  SUBSCRIBED: ["issueSubscribed", "subscriptions"],
  REMINDER: ["issueReminder", "reminders"],
};
const invalid = (message: string) => new AuthError(message, "BAD_REQUEST", 400);
const missing = () => new AuthError("Notification not found", "NOT_FOUND", 404);

type Filter = {
  id?: Parameters<typeof idFilter>[0];
  type?: Parameters<typeof textFilter>[0];
  and?: Filter[];
  or?: Filter[];
};
type Group = { input: { id?: string; issueId?: string } };
type NotificationId = { id: string };
type Patch = { readAt?: string | null; snoozedUntilAt?: string | null };
function filterWhere(
  filter?: Filter,
  depth = 0,
): Prisma.NotificationWhereInput {
  if (!filter) return {};
  if (depth > 10) throw invalid("Too many nested notification filters");
  const t = textFilter(filter.type);
  const allowed = (Object.keys(streams) as NotificationType[]).filter((key) => {
    const name = streams[key][0];

    if (!t) return true;
    const match = t.mode === "insensitive" ? name.toLowerCase() : name;

    return (
      (t.equals === undefined || name === t.equals) &&
      name !== t.not &&
      (t.startsWith === undefined || name.startsWith(t.startsWith)) &&
      (t.contains === undefined ||
        match.includes(
          t.mode === "insensitive" ? t.contains.toLowerCase() : t.contains,
        ))
    );
  });

  return {
    id: idFilter(filter.id),
    type: { in: allowed },
    AND: filter.and?.map((f) => filterWhere(f, depth + 1)),
    OR: filter.or?.map((f) => filterWhere(f, depth + 1)),
  };
}
export function notificationInstant(value: unknown, future = false) {
  const parsed = z.string().datetime({ offset: true }).safeParse(value);

  if (!parsed.success || (future && Date.parse(parsed.data) <= Date.now()))
    throw invalid(future ? "Choose a future time" : "Invalid date");

  return new Date(parsed.data);
}
export function linearNotifications(
  ctx: WorkspaceAccess,
  team: (id: string) => unknown,
  person: (id: string) => unknown,
  getIssue: (id: string) => unknown,
) {
  const scope: Prisma.NotificationWhereInput = {
    userId: ctx.userId,
    teamId: { in: ctx.teamIds },
    issueId: { not: null },
    issue: ctx.issues,
  };

  function node(row: Notification) {
    const [type, category] = streams[row.type];

    return {
      __typename: "IssueNotification",
      id: row.id,
      type,
      category,
      issueId: row.issueId,
      issue: () => getIssue(row.issueId!),
      user: () => person(ctx.userId),
      team: () => team(row.teamId),
      createdAt: row.createdAt.toISOString(),
      updatedAt: (row.updatedAt ?? row.createdAt).toISOString(),
      readAt: row.readAt?.toISOString() ?? null,
      archivedAt: row.archivedAt?.toISOString() ?? null,
      snoozedUntilAt: row.snoozedUntil?.toISOString() ?? null,
      unsnoozedAt: row.unsnoozedAt?.toISOString() ?? null,
    };
  }
  function canWrite() {
    if (ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
  }
  async function get(id: string) {
    const row = await prisma.notification.findFirst({
      where: { ...scope, id },
    });

    if (!row) throw missing();

    return row;
  }
  async function update(
    id: string,
    data: Prisma.NotificationUpdateManyMutationInput,
  ) {
    canWrite();
    const [row] = await prisma.notification.updateManyAndReturn({
      where: { ...scope, id },
      data,
    });

    if (!row) throw missing();

    return node(row);
  }
  const ok = () => ({ success: true, lastSyncId: Date.now() });

  async function group(
    { input }: Group,
    data: Prisma.NotificationUpdateManyMutationInput,
  ) {
    canWrite();
    if (Boolean(input.id) === Boolean(input.issueId))
      throw invalid("Choose one issue or notification");
    const issueId = input.id ? (await get(input.id)).issueId : input.issueId;

    if (!issueId) throw missing();
    const rows = await prisma.notification.updateManyAndReturn({
      where: { ...scope, issueId, archivedAt: null },
      data,
    });

    return { ...ok(), notifications: rows.map(node) };
  }

  return {
    notification: async ({ id }: NotificationId) => node(await get(id)),
    notifications: (
      args: PageArgs & {
        filter?: Filter;
        orderBy?: string;
        includeArchived?: boolean;
      },
    ) =>
      connection(
        "Notification",
        args,
        (page) =>
          prisma.notification.findMany({
            ...page,
            where: {
              ...scope,
              archivedAt: args.includeArchived ? undefined : null,
              AND: [filterWhere(args.filter)],
            },
            orderBy:
              args.orderBy === "updatedAt"
                ? [
                    { updatedAt: { sort: "desc", nulls: "last" } },
                    { id: "desc" },
                  ]
                : [{ createdAt: "desc" }, { id: "desc" }],
          }),
        node,
      ),
    notificationUpdate: async ({
      id,
      input,
    }: NotificationId & { input: Patch }) => {
      const data: Prisma.NotificationUpdateManyMutationInput = {};

      if (input.readAt !== undefined)
        data.readAt =
          input.readAt === null ? null : notificationInstant(input.readAt);
      if (input.snoozedUntilAt !== undefined) {
        data.snoozedUntil =
          input.snoozedUntilAt === null
            ? null
            : notificationInstant(input.snoozedUntilAt, true);
        data.unsnoozedAt = data.snoozedUntil ? null : new Date();
        if (input.readAt === undefined) data.readAt = null;
      }
      if (!Object.keys(data).length)
        throw invalid("No notification fields to change");

      return { ...ok(), notification: await update(id, data) };
    },
    notificationArchive: async ({ id }: NotificationId) => ({
      ...ok(),
      entity: await update(id, { archivedAt: new Date() }),
    }),
    notificationUnarchive: async ({ id }: NotificationId) => ({
      ...ok(),
      entity: await update(id, { archivedAt: null }),
    }),
    notificationArchiveAll: (args: Group) =>
      group(args, { archivedAt: new Date() }),
    notificationMarkReadAll: (args: Group & { readAt: string }) =>
      group(args, { readAt: notificationInstant(args.readAt) }),
    notificationMarkUnreadAll: (args: Group) => group(args, { readAt: null }),
    notificationSnoozeAll: (args: Group & { snoozedUntilAt: string }) =>
      group(args, {
        snoozedUntil: notificationInstant(args.snoozedUntilAt, true),
        readAt: null,
        unsnoozedAt: null,
      }),
    notificationUnsnoozeAll: (args: Group & { unsnoozedAt: string }) =>
      group(args, {
        unsnoozedAt: notificationInstant(args.unsnoozedAt),
        snoozedUntil: null,
        readAt: null,
      }),
  };
}
