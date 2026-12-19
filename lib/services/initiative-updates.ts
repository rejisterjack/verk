import type { Prisma, Role } from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole, roleAtLeast } from "@/lib/roles";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
export type PortfolioActor = { role: Role; userId: string };
const health = z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]);
const inputSchema = z
  .object({
    id: z.string().min(1).optional(),
    initiativeId: z.string().min(1).optional(),
    body: z.string().trim().min(1).max(5000).optional(),
    health: health.optional(),
    isDiffHidden: z.boolean().optional(),
    archived: z.boolean().optional(),
    expectedUpdatedAt: z.coerce.date().optional(),
  })
  .strict();
const missing = (): never => {
  throw new AuthError("Initiative or update not found", "NOT_FOUND", 404);
};
const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
export const updateAuthor = {
  author: { select: { id: true, name: true, email: true, image: true } },
};
export async function initiativeScope(
  teamId: string,
  actor: PortfolioActor,
): Promise<Prisma.InitiativeWhereInput> {
  assertRole(actor.role, "MEMBER");
  const team =
    (await prisma.team.findUnique({
      where: { id: teamId },
      select: { workspaceId: true },
    })) ?? missing();
  return team.workspaceId
    ? { OR: [{ teamId }, { workspaceId: team.workspaceId }] }
    : { teamId };
}
export async function initiativeUpdates(
  teamId: string,
  actor: PortfolioActor,
  args: { id?: string; initiativeId?: string; includeArchived?: boolean } = {},
) {
  const initiative = await initiativeScope(teamId, actor);
  return prisma.initiativeUpdate.findMany({
    omit: { projectSnapshot: true },
    where: {
      id: args.id,
      initiativeId: args.initiativeId,
      initiative,
      archivedAt: args.includeArchived ? undefined : null,
    },
    include: {
      ...updateAuthor,
      initiative: { select: { id: true, name: true, teamId: true } },
    },
    orderBy,
  });
}
export async function saveInitiativeUpdate(
  teamId: string,
  actor: PortfolioActor,
  input: unknown,
) {
  const scope = await initiativeScope(teamId, actor);
  const data = inputSchema.parse(input);
  if (
    !data.id &&
    (!data.initiativeId || !data.body || data.archived !== undefined)
  )
    throw new AuthError(
      "An initiative and a message are required",
      "BAD_REQUEST",
      400,
    );
  const result = await prisma.$transaction(async (tx) => {
    const initiativeId =
      data.initiativeId ??
      (
        await tx.initiativeUpdate.findFirst({
          where: { id: data.id, initiative: scope },
          select: { initiativeId: true },
        })
      )?.initiativeId ??
      missing();
    await tx.$queryRaw`SELECT id FROM "Initiative" WHERE id = ${initiativeId} FOR UPDATE`;
    const initiative =
      (await tx.initiative.findFirst({
        where: { id: initiativeId, ...scope },
      })) ?? missing();
    const old = data.id
      ? ((await tx.initiativeUpdate.findFirst({
          where: { id: data.id, initiativeId },
        })) ?? missing())
      : null;
    if (
      old &&
      old.authorId !== actor.userId &&
      !(roleAtLeast(actor.role, "ADMIN") && initiative.teamId === teamId)
    )
      throw new AuthError(
        "Only the author or an administrator of the owning team can change this update",
        "FORBIDDEN",
        403,
      );
    if (
      old &&
      data.expectedUpdatedAt &&
      old.updatedAt.getTime() !== data.expectedUpdatedAt.getTime()
    )
      throw new AuthError(
        "This update changed. Refresh and try again.",
        "CONFLICT",
        409,
      );
    const editing =
      old &&
      ((data.body !== undefined && data.body !== old.body) ||
        (data.health !== undefined && data.health !== old.health));
    const latest =
      old &&
      editing &&
      Date.now() - old.createdAt.getTime() < 3600000 &&
      !old.archivedAt
        ? await tx.initiativeUpdate.findFirst({
            where: { initiativeId, archivedAt: null },
            orderBy,
            select: { id: true },
          })
        : null;
    const projectSnapshot =
      !old || latest?.id === old.id
        ? await tx.project.findMany({
            where: {
              archivedAt: null,
              OR: [
                { initiativeId },
                { initiativeLinks: { some: { initiativeId } } },
              ],
            },
            select: { id: true, name: true, status: true },
            orderBy: { id: "asc" },
          })
        : undefined;
    const saved = old
      ? await tx.initiativeUpdate.update({
          where: { id: old.id },
          data: {
            projectSnapshot,
            isDiffHidden: data.isDiffHidden,
            body: data.body,
            health: data.health,
            editedAt: editing ? new Date() : undefined,
            archivedAt:
              data.archived === undefined
                ? undefined
                : data.archived
                  ? (old.archivedAt ?? new Date())
                  : null,
          },
          include: updateAuthor,
        })
      : await tx.initiativeUpdate.create({
          data: {
            projectSnapshot,
            isDiffHidden: data.isDiffHidden,
            initiativeId,
            authorId: actor.userId,
            body: data.body!,
            health: data.health ?? initiative.health,
          },
          include: updateAuthor,
        });
    const head = await tx.initiativeUpdate.findFirst({
      where: { initiativeId, archivedAt: null },
      orderBy,
      select: { health: true },
    });
    const base = initiative.healthBeforeUpdates ?? initiative.health;
    await tx.initiative.update({
      where: { id: initiativeId },
      data: {
        health: head?.health ?? base,
        healthBeforeUpdates: head ? base : null,
      },
    });
    const { author, ...snapshot } = saved;
    const event = await recordDomainEvent(
      {
        teamId: initiative.teamId,
        resourceType: "initiativeUpdate",
        resourceId: saved.id,
        actorId: actor.userId,
        type: old ? "initiativeUpdate.updated" : "initiativeUpdate.created",
        payload: {
          initiativeId,
          health: saved.health,
          archived: !!saved.archivedAt,
        },
      },
      tx,
    );
    return { event, snapshot, author };
  });
  await dispatchDomainEvent({ event: result.event, snapshot: result.snapshot });
  const response = { ...result.snapshot, author: result.author };
  return { ...response, projectSnapshot: undefined };
}
