import type { Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";

type Kind = "project" | "cycle";

export async function archivedPlanningRecords(
  teamId: string,
  kind: Kind,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const args = {
    where: { teamId, archivedAt: { not: null } },
    select: { id: true, name: true, archivedAt: true },
    orderBy: [{ archivedAt: "desc" as const }, { id: "asc" as const }],
  };
  return kind === "project"
    ? prisma.project.findMany(args)
    : prisma.cycle.findMany(args);
}

export async function setPlanningArchive(
  teamId: string,
  kind: Kind,
  id: string,
  archived: boolean,
  actor: { id: string; role: Role },
) {
  assertRole(actor.role, "ADMIN");
  const change = await prisma.$transaction(async (tx) => {
    const select = { id: true, name: true, archivedAt: true, updatedAt: true };
    const where = { id, teamId };
    const row =
      kind === "project"
        ? await tx.project.findFirst({ where, select })
        : await tx.cycle.findFirst({ where, select });
    if (!row)
      throw new AuthError(
        "Record does not belong to this team",
        "NOT_FOUND",
        404,
      );
    if (Boolean(row.archivedAt) === archived) return { row, event: null };
    const archivedAt = archived ? new Date() : null;
    const guard = {
      ...where,
      updatedAt: row.updatedAt,
      archivedAt: row.archivedAt,
    };
    const result =
      kind === "project"
        ? await tx.project.updateMany({
            where: guard,
            data: { archivedAt, revision: { increment: 1 } },
          })
        : await tx.cycle.updateMany({
            where: guard,
            data: { archivedAt, isActive: false },
          });
    if (!result.count)
      throw new AuthError(
        "This record changed. Refresh and try again.",
        "CONFLICT",
        409,
      );
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.id,
        type: kind + ".updated",
        resourceType: kind,
        resourceId: id,
        payload: {
          name: row.name,
          archivedAt,
          action: archived ? "archived" : "restored",
          ...(kind === "cycle" ? { isActive: false } : {}),
        },
      },
      tx,
    );
    return { row: { ...row, archivedAt }, event };
  });
  const { id: recordId, name, archivedAt } = change.row;
  const record = { id: recordId, name, archivedAt };
  if (change.event)
    await dispatchDomainEvent({ event: change.event, snapshot: record });
  return record;
}
