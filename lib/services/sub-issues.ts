import type { Role, Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import {
  checkParentChain,
  MAX_SUBISSUE_DEPTH,
  subIssueProgress,
} from "@/lib/sub-issues";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { discussionScope } from "@/lib/services/guest-scope";

const personSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
} as const;

/** `parentId` and its parents, nearest first. Stops on a loop or after the depth limit. */
export async function loadAncestors(
  teamId: string,
  parentId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<string[]> {
  const chain: string[] = [];
  const seen = new Set<string>();
  let current: string | null = parentId;

  while (current && !seen.has(current) && chain.length <= MAX_SUBISSUE_DEPTH) {
    seen.add(current);
    chain.push(current);
    const row: { parentId: string | null } | null = await db.issue.findFirst({
      where: { id: current, teamId },
      select: { parentId: true },
    });

    current = row?.parentId ?? null;
  }

  return chain;
}

/**
 * Throw unless `parentId` can be the parent of `issueId` (null: an issue not created yet).
 * Returns the parent so callers can inherit from it.
 */
export async function assertValidParent(
  teamId: string,
  issueId: string | null,
  parentId: string,
  scope: Prisma.IssueWhereInput = {},
  db: Prisma.TransactionClient = prisma,
) {
  const parent = await db.issue.findFirst({
    where: { id: parentId, teamId, AND: [scope], archivedAt: null },
    select: { id: true, number: true, projectId: true, cycleId: true },
  });

  if (!parent) throw new AuthError("Parent issue not found", "NOT_FOUND", 404);
  if (issueId && parent.id === issueId) {
    throw new AuthError(
      "An issue cannot be its own parent",
      "BAD_REQUEST",
      400,
    );
  }
  const ancestors = await loadAncestors(teamId, parent.id, db);
  const problem = checkParentChain(ancestors, issueId);

  if (problem) throw new AuthError(problem, "BAD_REQUEST", 400);

  // Moving a whole branch must also leave room for the deepest descendant.
  if (issueId) {
    const [deep] = await db.$queryRaw<{ depth: number }[]>`
      WITH RECURSIVE branch AS (
        SELECT id, 1 AS depth FROM "Issue" WHERE "teamId"=${teamId} AND id=${issueId}
        UNION ALL
        SELECT c.id, b.depth+1 FROM "Issue" c JOIN branch b ON c."parentId"=b.id
        WHERE c."teamId"=${teamId} AND b.depth <= ${MAX_SUBISSUE_DEPTH}
      ) SELECT MAX(depth) AS depth FROM branch`;
    if ((deep?.depth ?? 1) + ancestors.length > MAX_SUBISSUE_DEPTH)
      throw new AuthError(
        `This branch would exceed ${MAX_SUBISSUE_DEPTH} levels`,
        "BAD_REQUEST",
        400,
      );
  }
  return parent;
}

/** Set (or with `null`, clear) an issue's parent. Re-parenting replaces the old parent. */
export async function setParent(
  teamId: string,
  issueId: string,
  parentId: string | null,
  role: Role,
  userId: string,
  expectedParentId?: string | null,
) {
  assertRole(role, "MEMBER");
  const scope = await discussionScope(teamId, userId, role);
  const change = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const issue = await tx.issue.findFirst({
      where: { id: issueId, ...scope },
      select: { parentId: true },
    });
    if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
    if (expectedParentId !== undefined && issue.parentId !== expectedParentId)
      throw new AuthError(
        "The parent changed. Refresh and try again.",
        "CONFLICT",
        409,
      );
    if (issue.parentId === parentId) return null;
    if (parentId) await assertValidParent(teamId, issueId, parentId, scope, tx);
    await tx.issue.update({
      where: { id: issueId },
      data: { parentId, revision: { increment: 1 } },
    });
    const event = await recordDomainEvent(
      {
        teamId,
        type: "issue.parent_changed",
        actorId: userId,
        resourceType: "issue",
        resourceId: issueId,
        payload: { parentId },
      },
      tx,
    );
    return { event, snapshot: { previousParentId: issue.parentId } };
  });
  if (change) await dispatchDomainEvent(change);
  return prisma.issue.findFirst({ where: { id: issueId, ...scope } });
}

/** Only readable children contribute to the progress shown to this principal. */
export async function listSubIssues(
  teamId: string,
  issueId: string,
  userId: string,
  role: Role,
) {
  const scope = await discussionScope(teamId, userId, role);
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, ...scope },
    select: { parentId: true },
  });
  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const parent = issue.parentId
    ? await prisma.issue.findFirst({
        where: { id: issue.parentId, ...scope },
        select: { id: true, number: true, title: true, status: true },
      })
    : null;
  const children = await prisma.issue.findMany({
    where: { parentId: issueId, ...scope, archivedAt: null },
    select: {
      id: true,
      number: true,
      title: true,
      status: true,
      priority: true,
      assignee: { select: personSelect },
    },
    orderBy: { number: "asc" },
  });

  return {
    parent,
    children,
    progress: subIssueProgress(children),
  };
}

/** A new issue under `parentId`. Project, cycle and labels are copied unless given. */
export async function createSubIssue(
  teamId: string,
  parentId: string,
  userId: string,
  input: Record<string, unknown>,
  role?: Role,
) {
  const parent = await prisma.issue.findFirst({
    where: {
      id: parentId,
      ...(await discussionScope(teamId, userId, role)),
      archivedAt: null,
    },
    select: { id: true },
  });

  if (!parent) throw new AuthError("Parent issue not found", "NOT_FOUND", 404);
  const { createIssue } = await import("@/lib/services/issues");

  return createIssue(teamId, userId, { ...input, parentId });
}

/**
 * When the last open sub-issue finishes, finish the parent too, if the team asked for that.
 * Walks up: finishing a parent may in turn finish its own parent.
 */
export async function completeParentIfDone(
  teamId: string,
  parentId: string | null,
  userId: string,
) {
  let current = parentId;
  let guard = 0;

  while (current && guard < MAX_SUBISSUE_DEPTH) {
    guard += 1;
    const [team, parent, children] = await Promise.all([
      prisma.team.findUnique({
        where: { id: teamId },
        select: { autoCloseParent: true },
      }),
      prisma.issue.findFirst({
        where: { id: current, teamId, archivedAt: null },
        select: { id: true, status: true, parentId: true },
      }),
      prisma.issue.findMany({
        where: { parentId: current, teamId, archivedAt: null },
        select: { status: true },
      }),
    ]);

    if (!team?.autoCloseParent || !parent || !children.length) return;
    if (parent.status === "DONE" || parent.status === "CANCELLED") return;
    const progress = subIssueProgress(children);

    // Every child cancelled is not "done work": leave the parent for a person to decide.
    if (progress.done !== progress.total) return;
    if (children.every((child) => child.status === "CANCELLED")) return;

    const { updateIssue } = await import("@/lib/services/issues");

    // updateIssue calls this again for the grandparent, so one step is enough.
    await updateIssue(teamId, parent.id, { status: "DONE" }, "MEMBER", userId);

    return;
  }
}
