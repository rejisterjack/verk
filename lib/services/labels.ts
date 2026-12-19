import { z } from "zod";

import { prisma } from "@/lib/db";
import { discussionScope } from "./guest-scope";
import { AuthError } from "@/lib/errors";
import type { Role, Prisma } from "@/lib/generated/prisma/client";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";

const labelSchema = z.object({
  name: z.string().trim().min(1).max(40),
  isGroup: z.boolean().optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  group: z.string().max(40).nullable().optional(),
});

export async function listLabels(
  teamId: string,
  opts: { includeRetired?: boolean; groups?: boolean } = {},
) {
  return prisma.label.findMany({
    where: {
      teamId,
      retiredAt: opts.includeRetired ? undefined : null,
      isGroup: opts.groups ? undefined : false,
    },
    orderBy: { name: "asc" },
  });
}

export async function createLabel(teamId: string, input: unknown) {
  const data = labelSchema.parse(input);

  if (data.isGroup && data.group)
    throw new AuthError("Groups cannot be nested", "BAD_REQUEST", 400);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    if (
      data.group &&
      (await tx.label.count({
        where: {
          teamId,
          isGroup: true,
          name: data.group,
          retiredAt: { not: null },
        },
      }))
    )
      throw new AuthError(
        "Restore this group before adding a label",
        "BAD_REQUEST",
        400,
      );
    return tx.label.create({ data: { teamId, ...data } });
  });
}

export async function updateLabel(
  teamId: string,
  labelId: string,
  input: unknown,
) {
  const data = labelSchema.partial().parse(input);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const existing = await tx.label.findFirst({
      where: { id: labelId, teamId },
    });
    if (!existing) throw new AuthError("Label not found", "NOT_FOUND", 404);
    if (data.isGroup !== undefined && data.isGroup !== existing.isGroup)
      throw new AuthError(
        "A group and a label cannot be converted into each other",
        "BAD_REQUEST",
        400,
      );
    if (existing.isGroup) {
      if (data.group)
        throw new AuthError("Groups cannot be nested", "BAD_REQUEST", 400);
      if (data.name && data.name !== existing.name)
        await tx.label.updateMany({
          where: { teamId, group: existing.name },
          data: { group: data.name },
        });
    }
    if (
      data.group &&
      (await tx.label.count({
        where: {
          teamId,
          name: data.group,
          isGroup: true,
          retiredAt: { not: null },
        },
      }))
    )
      throw new AuthError(
        "Restore this group before moving a label into it",
        "BAD_REQUEST",
        400,
      );
    return tx.label.update({ where: { id: labelId, teamId }, data });
  });
}

export async function setLabelRetired(
  teamId: string,
  id: string,
  retired: boolean,
  actorId: string,
  role: Role,
) {
  const { assertRole } = await import("@/lib/roles");
  assertRole(role, "ADMIN");
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const row = await tx.label.findFirst({ where: { teamId, id } });
    if (!row) throw new AuthError("Label not found", "NOT_FOUND", 404);
    if (
      !retired &&
      row.group &&
      (await tx.label.count({
        where: {
          teamId,
          isGroup: true,
          name: row.group,
          retiredAt: { not: null },
        },
      }))
    )
      throw new AuthError("Restore the parent group first", "CONFLICT", 409);
    const changes = await tx.label.updateMany({
      where: {
        teamId,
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
            payload: {
              count: changes.count,
              name: label.name,
              isGroup: row.isGroup,
            },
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

export async function deleteLabel(teamId: string, labelId: string) {
  const existing = await prisma.label.findFirst({
    where: { id: labelId, teamId },
  });

  if (!existing) throw new AuthError("Label not found", "NOT_FOUND", 404);
  if (
    existing.isGroup &&
    (await prisma.label.count({ where: { teamId, group: existing.name } }))
  )
    throw new AuthError(
      "Retire the group or move its labels before deleting it",
      "CONFLICT",
      409,
    );
  await prisma.label.delete({ where: { id: labelId } });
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
  const labels = await tx.label.findMany({
    where: { teamId, id: { in: requested } },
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
