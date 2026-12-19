import type { Prisma } from "@/lib/generated/prisma/client";
import type { MY_TABS } from "@/lib/linear-urls";

import { workspaceAccess } from "./workspace-access";

import { prisma } from "@/lib/db";

export async function myIssues(
  workspaceId: string,
  userId: string,
  tab: (typeof MY_TABS)[number],
  opts: { open: boolean; unread: boolean; page: number },
) {
  const access = await workspaceAccess({ userId, workspaceId, readOnly: true });
  const scopes: Record<(typeof MY_TABS)[number], Prisma.IssueWhereInput> = {
    assigned: { assigneeId: userId },
    created: { creatorId: userId, externalCreator: null },
    subscribed: { subscriptions: { some: { userId } } },
    activity: {
      OR: [
        { activities: { some: { actorId: userId } } },
        { comments: { some: { authorId: userId } } },
      ],
    },
  };
  const where: Prisma.IssueWhereInput = {
    AND: [access.issues, scopes[tab]],
    archivedAt: null,
    status: opts.open ? { notIn: ["DONE", "CANCELLED"] } : undefined,
    notifications: opts.unread ? { some: { userId, readAt: null } } : undefined,
  };
  const rows = await prisma.issue.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    skip: opts.page * 50,
    take: 51,
    select: {
      id: true,
      title: true,
      number: true,
      priority: true,
      status: true,
      updatedAt: true,
      team: { select: { slug: true, key: true, name: true } },
      workflowStatus: { select: { name: true } },
    },
  });

  return {
    workspace: access.workspace.name,
    issues: rows.slice(0, 50),
    more: rows.length > 50,
  };
}
