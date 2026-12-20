import { z } from "zod";

import { prisma } from "@/lib/db";
import { discussionScope } from "./guest-scope";
import { AuthError } from "@/lib/errors";
import type { Role, Prisma } from "@/lib/generated/prisma/client";
import { assertRole } from "@/lib/roles";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { teamWorkspaceId } from "@/lib/services/effective-access";

const labelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  isGroup: z.boolean().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  group: z.string().max(40).nullable().optional(),
  /** `workspace` shares the label or group with every team in the workspace. Default: the team's own. */
  scope: z.enum(["team", "workspace"]).optional(),
});

/** Who is acting, when a caller knows. A shared label is managed by workspace admins alone. */
export type LabelActor = { userId: string };

const NOT_FOUND = () => new AuthError("Label not found", "NOT_FOUND", 404);
const NESTED = () =>
  new AuthError("Groups cannot be nested", "BAD_REQUEST", 400);

type Owner = { workspaceId: string; teamId: string | null };

/** Labels an actor may use from a team: its own and the workspace's. */
const usableFrom = (owner: Owner): Prisma.LabelWhereInput => ({
  OR: [{ teamId: owner.teamId }, { workspaceId: owner.workspaceId, teamId: null }],
});

/** Serialize changes to a workspace's labels, so name checks and writes see one order. */
async function lockWorkspace(tx: Prisma.TransactionClient, workspaceId: string) {
  await tx.$queryRaw`SELECT id FROM "Workspace" WHERE id=${workspaceId} FOR UPDATE`;
}

async function assertWorkspaceAdmin(workspaceId: string, actor: LabelActor) {
  const seat = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: actor.userId } },
    select: { role: true },
  });

  assertRole(seat?.role ?? "GUEST", "ADMIN");
}

/** A shared label takes a workspace admin; a team's own label is already behind the team's admin check. */
async function assertManages(
  tx: Prisma.TransactionClient,
  owner: Owner,
  actor: LabelActor | undefined,
) {
  if (owner.teamId) return;
  if (!actor)
    throw new AuthError(
      "A workspace label is managed by workspace admins",
      "FORBIDDEN",
      403,
    );
  const seat = await tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: owner.workspaceId, userId: actor.userId } },
    select: { role: true },
  });

  assertRole(seat?.role ?? "GUEST", "ADMIN");
}

async function assertNameFree(
  tx: Prisma.TransactionClient,
  owner: Owner,
  name: string,
  exceptId?: string,
) {
  if (
    await tx.label.findFirst({
      where: { workspaceId: owner.workspaceId, teamId: owner.teamId, name, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    })
  )
    throw new AuthError(
      owner.teamId
        ? "A label with that name already exists on this team"
        : "A workspace label with that name already exists",
      "CONFLICT",
      409,
    );
}

async function assertGroupActive(
  tx: Prisma.TransactionClient,
  owner: Owner,
  group: string,
) {
  if (
    !(await tx.label.findFirst({
      where: { workspaceId: owner.workspaceId, teamId: owner.teamId, isGroup: true, name: group, retiredAt: null },
      select: { id: true },
    }))
  )
    throw new AuthError(
      "Restore this group before adding a label to it",
      "BAD_REQUEST",
      400,
    );
}

export async function listLabels(
  teamId: string,
  opts: { includeRetired?: boolean; groups?: boolean } = {},
) {
  const owner: Owner = { workspaceId: await teamWorkspaceId(teamId), teamId };

  return prisma.label.findMany({
    where: {
      ...usableFrom(owner),
      retiredAt: opts.includeRetired ? undefined : null,
      isGroup: opts.groups ? undefined : false,
    },
    orderBy: { name: "asc" },
  });
}

export async function createLabel(
  teamId: string,
  input: unknown,
  actor?: LabelActor,
) {
  const { scope, ...data } = labelSchema.parse(input);

  if (data.isGroup && data.group) throw NESTED();
  const workspaceId = await teamWorkspaceId(teamId);
  const owner: Owner = {
    workspaceId,
    teamId: scope === "workspace" ? null : teamId,
  };

  if (!owner.teamId) {
    if (!actor)
      throw new AuthError(
        "Creating a workspace label needs a workspace admin",
        "FORBIDDEN",
        403,
      );
    await assertWorkspaceAdmin(workspaceId, actor);
  }
  return prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    await assertNameFree(tx, owner, data.name);
    if (data.group) await assertGroupActive(tx, owner, data.group);
    return tx.label.create({ data: { ...owner, ...data } });
  });
}

export async function updateLabel(
  teamId: string,
  labelId: string,
  input: unknown,
  actor?: LabelActor,
) {
  // Ownership changes through `moveLabel`, never as a side effect of a rename.
  const { scope: _scope, ...data } = labelSchema.partial().parse(input);
  const workspaceId = await teamWorkspaceId(teamId);

  return prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const existing = await tx.label.findFirst({
      where: { id: labelId, ...usableFrom({ workspaceId, teamId }) },
    });
    if (!existing) throw NOT_FOUND();
    await assertManages(tx, { workspaceId, teamId: existing.teamId }, actor);
    if (data.isGroup !== undefined && data.isGroup !== existing.isGroup)
      throw new AuthError(
        "A group and a label cannot be converted into each other",
        "BAD_REQUEST",
        400,
      );
    const owner: Owner = { workspaceId, teamId: existing.teamId };

    if (data.name && data.name !== existing.name)
      await assertNameFree(tx, owner, data.name, labelId);
    if (existing.isGroup) {
      if (data.group) throw NESTED();
      if (data.name && data.name !== existing.name) {
        await tx.label.updateMany({
          where: { workspaceId, teamId: existing.teamId, group: existing.name },
          data: { group: data.name },
        });
      }
    } else if (data.group) {
      await assertGroupActive(tx, owner, data.group);
    }
    return tx.label.update({ where: { id: labelId }, data });
  });
}

/**
 * Share a team's label with the whole workspace, or hand a shared one to one team. The row
 * keeps its id, so every issue already carrying it stays labelled. A label inside a group, or
 * a group that still holds labels, moves only once those are settled.
 */
export async function moveLabel(
  teamId: string,
  labelId: string,
  target: { scope: "workspace" } | { scope: "team"; teamId: string },
  actor: LabelActor & { role: Role },
) {
  assertRole(actor.role, "ADMIN");
  const workspaceId = await teamWorkspaceId(teamId);
  const to: Owner = { workspaceId, teamId: target.scope === "team" ? target.teamId : null };

  if (to.teamId && to.teamId !== teamId) {
    const seat = await prisma.membership.findUnique({
      where: { userId_teamId: { userId: actor.userId, teamId: to.teamId } },
      select: { role: true },
    });

    assertRole(seat?.role ?? "GUEST", "ADMIN");
  }
  if (!to.teamId) await assertWorkspaceAdmin(workspaceId, actor);
  return prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const existing = await tx.label.findFirst({
      where: { id: labelId, ...usableFrom({ workspaceId, teamId }) },
    });

    if (!existing) throw NOT_FOUND();
    if (existing.teamId === to.teamId) return existing;
    if (to.teamId) {
      const team = await tx.team.findFirst({
        where: { id: to.teamId, workspaceId },
        select: { id: true },
      });

      if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
    }
    const holds =
      existing.isGroup &&
      (await tx.label.count({ where: { workspaceId, teamId: existing.teamId, group: existing.name } })) > 0;

    if (holds || (!existing.isGroup && existing.group))
      throw new AuthError(
        "Settle this label's group before moving it",
        "CONFLICT",
        409,
      );
    await assertNameFree(tx, to, existing.name);
    return tx.label.update({ where: { id: labelId }, data: { teamId: to.teamId } });
  });
}

export async function setLabelRetired(
  teamId: string,
  id: string,
  retired: boolean,
  actorId: string,
  role: Role,
) {
  assertRole(role, "ADMIN");
  const workspaceId = await teamWorkspaceId(teamId);
  const result = await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const row = await tx.label.findFirst({
      where: { id, ...usableFrom({ workspaceId, teamId }) },
    });
    if (!row) throw NOT_FOUND();
    await assertManages(tx, { workspaceId, teamId: row.teamId }, { userId: actorId });
    if (
      !retired &&
      row.group &&
      !(await tx.label.count({
        where: { workspaceId, teamId: row.teamId, isGroup: true, name: row.group, retiredAt: null },
      }))
    )
      throw new AuthError("Restore the parent group first", "CONFLICT", 409);
    const changes = await tx.label.updateMany({
      where: {
        workspaceId,
        teamId: row.teamId,
        OR: [
          { id },
          ...(row.isGroup ? [{ group: row.name, isGroup: false }] : []),
        ],
        retiredAt: retired ? null : { not: null },
      },
      data: { retiredAt: retired ? new Date() : null },
    });
    const label = await tx.label.findUniqueOrThrow({ where: { id } });
    const event = changes.count
      ? await recordDomainEvent(
          {
            teamId,
            actorId,
            resourceType: "label",
            resourceId: id,
            type: retired ? "label.retired" : "label.restored",
            payload: { count: changes.count, name: label.name, isGroup: row.isGroup },
          },
          tx,
        )
      : null;
    return { label, event };
  });
  if (result.event)
    await dispatchDomainEvent({ event: result.event, snapshot: result.label });
  return result.label;
}

export async function deleteLabel(
  teamId: string,
  labelId: string,
  actor?: LabelActor,
) {
  const workspaceId = await teamWorkspaceId(teamId);

  return prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId);
    const existing = await tx.label.findFirst({
      where: { id: labelId, ...usableFrom({ workspaceId, teamId }) },
    });

    if (!existing) throw NOT_FOUND();
    await assertManages(tx, { workspaceId, teamId: existing.teamId }, actor);
    if (
      existing.isGroup &&
      (await tx.label.count({ where: { workspaceId, teamId: existing.teamId, group: existing.name } }))
    )
      throw new AuthError(
        "Retire the group or move its labels before deleting it",
        "CONFLICT",
        409,
      );
    return tx.label.delete({ where: { id: labelId } });
  });
}

export type LabelPatch = {
  labelIds?: string[];
  addedLabelIds?: string[];
  removedLabelIds?: string[];
};

/** Serialize edits with the issue write so merging labels never loses a concurrent addition. */
export async function patchLabelsInTransaction(
  tx: Prisma.TransactionClient,
  teamId: string,
  issueId: string,
  patch: LabelPatch,
  actorId?: string,
) {
  const { labelIds, addedLabelIds, removedLabelIds } = patch;
  if (
    labelIds !== undefined &&
    (addedLabelIds !== undefined || removedLabelIds !== undefined)
  )
    throw new AuthError(
      "Use either replacement labels or additions and removals",
      "BAD_REQUEST",
      400,
    );
  const add = new Set(addedLabelIds);
  const remove = new Set(removedLabelIds);
  if ([...add].some((id) => remove.has(id)))
    throw new AuthError(
      "Cannot add and remove the same label",
      "BAD_REQUEST",
      400,
    );
  const locked = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM "Issue" WHERE "teamId"=${teamId} AND id=${issueId} FOR UPDATE`;
  if (!locked.length) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const existing = await tx.issueLabel.findMany({
    where: { issueId },
    include: { label: { select: { name: true } } },
  });
  const current = new Set(existing.map((row) => row.labelId));
  const target = new Set(
    labelIds ?? [...current, ...add].filter((id) => !remove.has(id)),
  );
  const requested = [...new Set([...target, ...remove])];
  // The team's own labels and the workspace's shared ones; a label of another team is not found.
  const labels = await tx.label.findMany({
    where: {
      id: { in: requested },
      OR: [
        { teamId },
        { teamId: null, workspace: { teams: { some: { id: teamId } } } },
      ],
    },
    select: { id: true, name: true, retiredAt: true, isGroup: true },
  });
  if (labels.length !== requested.length)
    throw new AuthError("Label not found", "NOT_FOUND", 404);
  if (
    labels.some(
      (row) =>
        target.has(row.id) &&
        !current.has(row.id) &&
        (row.isGroup || row.retiredAt),
    )
  )
    throw new AuthError("Choose an active label", "BAD_REQUEST", 400);
  const added = [...target].filter((id) => !current.has(id));
  const removed = [...current].filter((id) => !target.has(id));
  if (!added.length && !removed.length) return null;
  if (removed.length)
    await tx.issueLabel.deleteMany({
      where: { issueId, labelId: { in: removed } },
    });
  if (added.length)
    await tx.issueLabel.createMany({
      data: added.map((labelId) => ({ labelId, issueId })),
    });
  const before = existing
    .map((row) => row.label.name)
    .sort()
    .join(", ");
  const after = labels
    .filter((row) => target.has(row.id))
    .map((row) => row.name)
    .sort()
    .join(", ");
  return recordDomainEvent(
    {
      teamId,
      type: "issue.labeled",
      actorId,
      resourceType: "issue",
      resourceId: issueId,
      payload: { added, removed, before, after },
    },
    tx,
  );
}

export async function setIssueLabels(
  teamId: string,
  issueId: string,
  labelIds: string[],
  actorId?: string,
  role?: Role,
) {
  return changeIssueLabels(teamId, issueId, { labelIds }, actorId, role);
}

export async function changeIssueLabels(
  teamId: string,
  issueId: string,
  patch: LabelPatch,
  actorId?: string,
  role?: Role,
) {
  const scope = actorId
    ? await discussionScope(teamId, actorId, role)
    : { teamId };
  const event = await prisma.$transaction(async (tx) => {
    if (
      !(await tx.issue.findFirst({
        where: { id: issueId, ...scope },
        select: { id: true },
      }))
    )
      throw new AuthError("Issue not found", "NOT_FOUND", 404);
    const event = await patchLabelsInTransaction(
      tx,
      teamId,
      issueId,
      patch,
      actorId,
    );
    if (event)
      await tx.issue.update({
        where: { id: issueId },
        data: { updatedAt: new Date() },
      });
    return event;
  });
  if (event) await dispatchDomainEvent({ event });
  return prisma.issue.findFirst({
    where: { id: issueId, ...scope },
    include: { labels: { include: { label: true } } },
  });
}
