import type { ProjectInitiative } from "@/lib/generated/prisma/client";
import { createInitiative, updateInitiative } from "./projects";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
import type {
  Prisma,
  Initiative,
  InitiativeUpdate,
  Project,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { connection, type PageArgs } from "@/lib/graphql/linear/connection";
import { named, idFilter } from "@/lib/graphql/linear/filters";
import type { WorkspaceAccess } from "./workspace-access";
import { saveInitiativeUpdate } from "./initiative-updates";
type Named = NonNullable<Parameters<typeof named>[0]>;
type Args = PageArgs & { filter?: Named };
type Updates = PageArgs & { filter?: { id?: Named["id"]; initiative?: Named } };
type Node = Record<string, unknown>;
type Ref = { id: string };
const names = { ON_TRACK: "onTrack", AT_RISK: "atRisk", OFF_TRACK: "offTrack" };
const health = {
  onTrack: "ON_TRACK",
  atRisk: "AT_RISK",
  offTrack: "OFF_TRACK",
};
type Input = {
  initiativeId?: string;
  body?: string;
  health?: keyof typeof health;
  isDiffHidden?: boolean;
};
const missing = (): never => {
  throw new AuthError("Initiative or update not found", "NOT_FOUND", 404);
};
type Snapshot = { id: string; name: string; status: string };
function snapshots(data: Prisma.JsonValue) {
  return Array.isArray(data)
    ? (data.filter(
        (item) =>
          item &&
          typeof item === "object" &&
          "id" in item &&
          "name" in item &&
          "status" in item,
      ) as Snapshot[])
    : [];
}
export function linearPortfolio(
  ctx: WorkspaceAccess,
  team: (id: string) => unknown,
  person: (id: string | null) => unknown,
  projectNode: (p: Project) => Node,
  organization: () => Node,
) {
  const teamIds = ctx.teamIds.filter(
    (id) => ctx.teams.get(id)?.role !== "GUEST",
  );
  const scope = { teamId: { in: teamIds } };
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  const initiative = async (id: string) =>
    (await prisma.initiative.findFirst({ where: { id, ...scope } })) ??
    missing();
  const update = async (id: string) =>
    (await prisma.initiativeUpdate.findFirst({
      where: { id, initiative: scope },
    })) ?? missing();
  const url = (row: Initiative) =>
    (process.env.AUTH_URL ?? "").replace(/\/$/, "") +
    "/t/" +
    ctx.teams.get(row.teamId)?.team.slug +
    "/initiatives/" +
    row.id +
    "/updates";
  function list(a: Args, extra: Prisma.InitiativeWhereInput = {}) {
    return connection(
      "Initiative",
      a,
      (page) =>
        prisma.initiative.findMany({
          ...page,
          where: { AND: [scope, named(a.filter), extra] },
          orderBy,
        }),
      initiativeNode,
    );
  }
  function updates(a: Updates, initiativeId?: string) {
    return connection(
      "InitiativeUpdate",
      a,
      (page) =>
        prisma.initiativeUpdate.findMany({
          ...page,
          where: {
            id: idFilter(a.filter?.id),
            initiativeId,
            archivedAt: a.includeArchived ? undefined : null,
            initiative: { ...scope, ...named(a.filter?.initiative) },
          },
          orderBy,
        }),
      updateNode,
    );
  }
  function initiativeNode(row: Initiative): Node {
    let latest: Promise<InitiativeUpdate | null> | undefined;
    const head = () =>
      (latest ??= prisma.initiativeUpdate.findFirst({
        where: { initiativeId: row.id, archivedAt: null },
        orderBy,
      }));
    return {
      id: row.id,
      name: row.name,
      slugId: row.id,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      targetDate: row.targetDate?.toISOString().slice(0, 10),
      health: names[row.health],
      url: url(row),
      organization,
      leadTeam: () => team(row.teamId),
      healthUpdatedAt: async () => (await head())?.updatedAt.toISOString(),
      parentInitiative: async () => {
        const parent = row.parentId
          ? await prisma.initiative.findFirst({
              where: { id: row.parentId, ...scope },
            })
          : null;
        return parent ? initiativeNode(parent) : null;
      },
      subInitiatives: (a: Args) => list(a, { parentId: row.id }),
      initiativeUpdates: (a: Updates) => updates(a, row.id),
      lastUpdate: async () => {
        const last = await head();
        return last ? updateNode(last) : null;
      },
      projects: (a: PageArgs) =>
        connection(
          "Project",
          a,
          (page) =>
            prisma.project.findMany({
              ...page,
              where: {
                AND: [ctx.projects],
                archivedAt: a.includeArchived ? undefined : null,
                OR: [
                  { initiativeId: row.id },
                  { initiativeLinks: { some: { initiativeId: row.id } } },
                ],
              },
              orderBy,
            }),
          projectNode,
        ),
    };
  }
  async function diff(row: InitiativeUpdate) {
    if (row.isDiffHidden || !row.projectSnapshot) return null;
    const previous = await prisma.initiativeUpdate.findFirst({
      where: {
        initiativeId: row.initiativeId,
        archivedAt: null,
        OR: [
          { createdAt: { lt: row.createdAt } },
          { createdAt: row.createdAt, id: { lt: row.id } },
        ],
      },
      orderBy,
      select: { projectSnapshot: true },
    });
    const before = snapshots(previous?.projectSnapshot ?? null);
    const after = snapshots(row.projectSnapshot);
    const visible = await prisma.project.findMany({
      where: {
        AND: [ctx.projects],
        id: { in: [...before, ...after].map((p) => p.id) },
      },
      select: { id: true },
    });
    const old = new Map(before.map((p) => [p.id, p])),
      current = new Map(after.map((p) => [p.id, p]));
    const projects = visible.flatMap(({ id }) => {
      const prev = old.get(id),
        next = current.get(id);
      if (prev?.name === next?.name && prev?.status === next?.status) return [];
      return [
        {
          id,
          name: next?.name ?? prev?.name,
          from: prev?.status ?? null,
          to: next?.status ?? null,
        },
      ];
    });
    return { projects };
  }
  function updateNode(row: InitiativeUpdate): Node {
    let pair: ReturnType<typeof diff> | undefined;
    const changes = () => (pair ??= diff(row));
    return {
      id: row.id,
      slugId: row.id,
      body: row.body,
      isDiffHidden: row.isDiffHidden,
      diff: changes,
      diffMarkdown: async () =>
        (await changes())?.projects
          .map(
            (p) =>
              "- " +
              p.name +
              " · " +
              (p.from ?? "Added") +
              " → " +
              (p.to ?? "Removed"),
          )
          .join("\n"),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      editedAt: row.editedAt?.toISOString(),
      archivedAt: row.archivedAt?.toISOString(),
      health: names[row.health],
      user: () => person(row.authorId),
      initiative: async () =>
        initiativeNode(await initiative(row.initiativeId)),
      url: async () => url(await initiative(row.initiativeId)) + "#" + row.id,
    };
  }
  async function save(input: Input, id?: string, archived?: boolean) {
    if (ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
    const parent = await initiative(
      id !== undefined
        ? (await update(id)).initiativeId
        : (input.initiativeId ?? missing()),
    );
    const member = ctx.teams.get(parent.teamId) ?? missing();
    const saved = await saveInitiativeUpdate(
      parent.teamId,
      { role: member.role, userId: ctx.userId },
      {
        ...input,
        health: input.health ? health[input.health] : undefined,
        id,
        initiativeId: parent.id,
        archived,
      },
    );
    const node = updateNode(await update(saved.id));
    return {
      success: true,
      lastSyncId: saved.updatedAt.getTime(),
      entity: node,
      initiativeUpdate: node,
    };
  }
  const relationScope = { project: scope, initiative: scope };
  function linkNode(row: ProjectInitiative) {
    return {
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      sortOrder: String(row.sortOrder),
      initiative: async () =>
        initiativeNode(await initiative(row.initiativeId)),
      project: async () =>
        projectNode(
          (await prisma.project.findFirst({
            where: { id: row.projectId, ...scope },
          })) ?? missing(),
        ),
    };
  }
  function links(a: PageArgs, projectId?: string) {
    return connection(
      "InitiativeToProject",
      a,
      (page) =>
        prisma.projectInitiative.findMany({
          ...page,
          where: { ...relationScope, projectId },
          orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        }),
      linkNode,
    );
  }
  const linkById = async (id: string) =>
    (await prisma.projectInitiative.findFirst({
      where: { ...relationScope, id },
    })) ?? missing();
  type LinkInput = {
    projectId?: string;
    initiativeId?: string;
    sortOrder?: number;
  };
  async function changeLink(input: LinkInput, id?: string, remove = false) {
    if (ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
    const old = id !== undefined ? await linkById(id) : null;
    const projectId = old?.projectId ?? input.projectId ?? missing();
    const initiativeId = old?.initiativeId ?? input.initiativeId ?? missing();
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} FOR UPDATE`;
      const project =
        (await tx.project.findFirst({ where: { id: projectId, ...scope } })) ??
        missing();
      if (
        !(await tx.initiative.count({ where: { id: initiativeId, ...scope } }))
      )
        missing();
      const row = old
        ? remove
          ? await tx.projectInitiative.delete({ where: { id: old.id } })
          : await tx.projectInitiative.update({
              where: { id: old.id },
              data: { sortOrder: input.sortOrder },
            })
        : await tx.projectInitiative.upsert({
            where: { projectId_initiativeId: { projectId, initiativeId } },
            create: { projectId, initiativeId, sortOrder: input.sortOrder },
            update: { sortOrder: input.sortOrder },
          });
      const primary =
        remove && project.initiativeId === initiativeId
          ? ((
              await tx.projectInitiative.findFirst({
                where: { projectId },
                orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
              })
            )?.initiativeId ?? null)
          : (project.initiativeId ?? (remove ? null : initiativeId));
      const updated = await tx.project.update({
        where: { id: projectId },
        data: { initiativeId: primary, revision: { increment: 1 } },
      });
      const event = await recordDomainEvent(
        {
          teamId: project.teamId,
          type: "project.updated",
          resourceType: "project",
          resourceId: projectId,
          actorId: ctx.userId,
          payload: { initiativeId, removed: remove },
        },
        tx,
      );
      return { event, row, updated };
    });
    await dispatchDomainEvent({
      event: result.event,
      snapshot: result.updated,
    });
    return {
      success: true,
      lastSyncId: result.updated.updatedAt.getTime(),
      entityId: result.row.id,
      initiativeToProject: linkNode(result.row),
    };
  }
  type InitiativeInput = {
    leadTeamId?: string;
    name?: string;
    targetDate?: string | null;
    parentId?: string | null;
  };
  async function saveGoal(
    { leadTeamId, ...input }: InitiativeInput,
    id?: string,
  ) {
    if (ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
    const teamId =
      id !== undefined
        ? (await initiative(id)).teamId
        : (leadTeamId ?? (teamIds.length === 1 ? teamIds[0] : undefined));
    if (!teamId || !teamIds.includes(teamId))
      throw new AuthError("Choose a lead team", "BAD_REQUEST", 400);
    if (input.parentId) await initiative(input.parentId);
    const row =
      id !== undefined
        ? await updateInitiative(teamId, id, input)
        : await createInitiative(teamId, input);
    return {
      initiative: initiativeNode(row),
      success: true,
      lastSyncId: row.updatedAt.getTime(),
    };
  }
  return {
    links,
    byProject: (p: Project, a: Args) =>
      list(a, {
        OR: [
          { projects: { some: { id: p.id } } },
          { projectLinks: { some: { projectId: p.id } } },
        ],
      }),
    root: {
      initiativeCreate: ({ input }: { input: InitiativeInput }) =>
        saveGoal(input),
      initiativeToProject: async ({ id }: Ref) => linkNode(await linkById(id)),
      initiativeToProjects: (a: PageArgs) => links(a),
      initiativeToProjectCreate: ({ input }: { input: LinkInput }) =>
        changeLink(input),
      initiativeToProjectUpdate: ({ id, input }: Ref & { input: LinkInput }) =>
        changeLink(input, id),
      initiativeToProjectDelete: ({ id }: Ref) => changeLink({}, id, true),
      initiatives: (a: Args) => list(a),
      initiative: async ({ id }: Ref) => initiativeNode(await initiative(id)),
      initiativeUpdates: (a: Updates) => updates(a),
      initiativeUpdate: async ({
        id,
        input,
      }: Ref & { input?: InitiativeInput }) =>
        input ? saveGoal(input, id) : updateNode(await update(id)),
      initiativeUpdateCreate: ({ input }: { input: Input }) => save(input),
      initiativeUpdateUpdate: ({ id, input }: Ref & { input: Input }) =>
        save(input, id),
      initiativeUpdateArchive: ({ id }: Ref) => save({}, id, true),
      initiativeUpdateUnarchive: ({ id }: Ref) => save({}, id, false),
    },
  };
}
