import type {
  Prisma,
  ProjectState,
  ProjectStateKind,
  ProjectStatus,
  Role,
} from "@/lib/generated/prisma/client";

import { z } from "zod";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  MAX_PROJECT_STATES,
  PROJECT_STATE_TYPES,
  STATE_CATEGORY,
  STATE_COLORS,
  TYPES_FOR_CATEGORY,
} from "@/lib/project-states";
import { assertRole } from "@/lib/rbac";
import { isValidColor } from "@/lib/workflow";

// The facts every surface shares live in lib/project-states.ts, free of the database, so the
// importer and the API can use them without pulling in this service.
export {
  MAX_PROJECT_STATES,
  PROJECT_STATE_TYPES,
  STATE_CATEGORY,
  STATE_COLORS,
} from "@/lib/project-states";

/**
 * Workspace project statuses. A project sits in one `ProjectState`; `Project.status` is the
 * coarse category that state resolves to, written only by `resolveProjectStatus`, from
 * `STATE_CATEGORY`, so the two can never disagree and everything that reads the coarse column
 * keeps working.
 */

type Db = Prisma.TransactionClient | typeof prisma;

const FLOW_ORDER: Prisma.ProjectStateOrderByWithRelationInput[] = [
  { type: "asc" },
  { position: "asc" },
  { createdAt: "asc" },
];

const nameOf = (value: string) => value.trim().toLowerCase();

async function workspaceOf(db: Db, teamId: string) {
  const team = await db.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
  return team.workspaceId;
}

/** The workspace's statuses in flow order; archived ones only when asked for. */
export async function listProjectStates(
  teamId: string,
  options: { includeArchived?: boolean } = {},
): Promise<ProjectState[]> {
  const workspaceId = await workspaceOf(prisma, teamId);

  return prisma.projectState.findMany({
    where: {
      workspaceId,
      ...(options.includeArchived ? {} : { archivedAt: null }),
    },
    orderBy: FLOW_ORDER,
  });
}

/** How many active projects sit in each status, for the settings page. */
export async function projectStateCounts(teamId: string) {
  const workspaceId = await workspaceOf(prisma, teamId);
  const groups = await prisma.project.groupBy({
    by: ["statusId"],
    where: {
      archivedAt: null,
      statusId: { not: null },
      customStatus: { workspaceId },
    },
    _count: { _all: true },
  });

  return new Map(
    groups.flatMap((group) =>
      group.statusId
        ? [[group.statusId, group._count._all] as const]
        : [],
    ),
  );
}

/**
 * The status a project write leaves it in, resolved in the caller's transaction. Give a
 * `statusId` (the custom state), a coarse `status`, or both. The coarse column is always derived
 * from the state and never taken from the client on its own.
 *
 * An older client that only echoes the coarse category of the state the project is already in
 * keeps that state, so a custom "In Review" is not silently turned back into "In Progress". A
 * client that asks for a different category gets that category's first status. A `statusId` from
 * another workspace, or an archived one, is refused rather than adopted.
 */
export async function resolveProjectStatus(
  db: Db,
  workspaceId: string | null,
  input: { statusId?: string | null; status?: ProjectStatus | null },
  current?: { statusId: string | null; status: ProjectStatus } | null,
): Promise<{ statusId: string | null; status: ProjectStatus }> {
  const coarse = current?.status ?? "BACKLOG";

  if (input.statusId) {
    const state = workspaceId
      ? await db.projectState.findFirst({
          where: { id: input.statusId, workspaceId, archivedAt: null },
          select: { id: true, type: true },
        })
      : null;

    if (!state)
      throw new AuthError(
        "Choose a project status from this workspace",
        "BAD_REQUEST",
        400,
      );
    const status = STATE_CATEGORY[state.type];

    if (input.status && input.status !== status)
      throw new AuthError(
        "status and statusId name different lifecycle categories",
        "BAD_REQUEST",
        400,
      );
    return { statusId: state.id, status };
  }

  // An explicit null clears the custom status and leaves the category the project has.
  if (input.statusId === null)
    return { statusId: null, status: input.status ?? coarse };
  if (!input.status) return { statusId: current?.statusId ?? null, status: coarse };

  if (current?.statusId && workspaceId) {
    const existing = await db.projectState.findFirst({
      where: { id: current.statusId, workspaceId },
      select: { type: true },
    });

    if (existing && STATE_CATEGORY[existing.type] === input.status)
      return { statusId: current.statusId, status: input.status };
  }
  const types = TYPES_FOR_CATEGORY[input.status];
  const candidates = workspaceId
    ? await db.projectState.findMany({
        where: { workspaceId, archivedAt: null, type: { in: types } },
        orderBy: FLOW_ORDER,
        select: { id: true, type: true },
      })
    : [];
  const first =
    candidates.find((row) => row.type === types[0]) ?? candidates[0];

  return { statusId: first?.id ?? null, status: input.status };
}

/**
 * Put a state last in its type group, making room so the groups stay contiguous. Runs in the
 * caller's transaction: the shift and the row that takes the freed slot commit together.
 */
async function appendPosition(
  db: Prisma.TransactionClient,
  workspaceId: string,
  type: ProjectStateKind,
  excludeId?: string,
) {
  const rows = await db.projectState.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { position: true, type: true },
  });
  const lastOfType = rows
    .filter((row) => row.type === type)
    .reduce((max, row) => Math.max(max, row.position), -1);

  // No state of this type yet: the group goes after the last state of an earlier type.
  if (lastOfType < 0) {
    const rank = PROJECT_STATE_TYPES.indexOf(type);
    const before = rows.filter(
      (row) => PROJECT_STATE_TYPES.indexOf(row.type) < rank,
    );
    const lastBefore = before.reduce(
      (max, row) => Math.max(max, row.position),
      -1,
    );

    return lastBefore < 0 ? 0 : lastBefore + 1;
  }
  return lastOfType + 1;
}

/** Shift every state at or past `position` up by one, leaving a unique slot behind. */
async function insertAt(
  db: Prisma.TransactionClient,
  workspaceId: string,
  position: number,
  excludeId?: string,
) {
  await db.projectState.updateMany({
    where: {
      workspaceId,
      position: { gte: position },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    data: { position: { increment: 1 } },
  });
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(40),
  type: z.enum(PROJECT_STATE_TYPES),
  color: z.string().optional(),
  description: z.string().trim().max(256).nullable().optional(),
  indefinite: z.boolean().optional(),
});

/** Create a workspace project status. Admins of any team in the workspace. */
export async function createProjectState(
  teamId: string,
  input: unknown,
  role: Role,
): Promise<ProjectState> {
  assertRole(role, "ADMIN");
  const data = createSchema.parse(input);
  const workspaceId = await workspaceOf(prisma, teamId);
  const rows = await prisma.projectState.findMany({
    where: { workspaceId, archivedAt: null },
    select: { name: true },
  });

  if (rows.length >= MAX_PROJECT_STATES)
    throw new AuthError(
      `A workspace can have at most ${MAX_PROJECT_STATES} project statuses`,
      "BAD_REQUEST",
      400,
    );
  if (rows.some((row) => nameOf(row.name) === nameOf(data.name)))
    throw new AuthError(
      "A project status with that name already exists",
      "BAD_REQUEST",
      400,
    );
  if (data.color !== undefined && !isValidColor(data.color))
    throw new AuthError("Color must look like #1a2b3c", "BAD_REQUEST", 400);

  return prisma.$transaction(async (tx) => {
    const position = await appendPosition(tx, workspaceId, data.type);

    await insertAt(tx, workspaceId, position);
    return tx.projectState.create({
      data: {
        workspaceId,
        name: data.name,
        type: data.type,
        color: data.color ?? STATE_COLORS[data.type],
        description: data.description ?? null,
        indefinite: data.indefinite ?? false,
        position,
      },
    });
  });
}

const updateSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  type: z.enum(PROJECT_STATE_TYPES).optional(),
  color: z.string().optional(),
  description: z.string().trim().max(256).nullable().optional(),
  indefinite: z.boolean().optional(),
});

async function findState(db: Db, teamId: string, stateId: string) {
  const workspaceId = await workspaceOf(db, teamId);
  const state = await db.projectState.findFirst({
    where: { id: stateId, workspaceId },
  });

  if (!state) throw new AuthError("Project status not found", "NOT_FOUND", 404);
  return { state, workspaceId };
}

/**
 * Rename, recolor, explain or retype a status. A new type re-derives the coarse category of
 * every project in it, in the same transaction, and bumps their revision so an open editor
 * refreshes instead of overwriting.
 */
export async function updateProjectState(
  teamId: string,
  stateId: string,
  input: unknown,
  role: Role,
): Promise<ProjectState> {
  assertRole(role, "ADMIN");
  const data = updateSchema.parse(input);
  const { state, workspaceId } = await findState(prisma, teamId, stateId);

  if (
    data.name !== undefined &&
    nameOf(data.name) !== nameOf(state.name) &&
    (
      await prisma.projectState.findFirst({
        where: { workspaceId, archivedAt: null, id: { not: stateId }, name: { equals: data.name, mode: "insensitive" } },
        select: { id: true },
      })
    )
  )
    throw new AuthError(
      "A project status with that name already exists",
      "BAD_REQUEST",
      400,
    );
  if (data.color !== undefined && !isValidColor(data.color))
    throw new AuthError("Color must look like #1a2b3c", "BAD_REQUEST", 400);

  return prisma.$transaction(async (tx) => {
    const retype = data.type !== undefined && data.type !== state.type;
    // A retyped state leaves its old group and joins the end of its new one.
    const position = retype
      ? await appendPosition(tx, workspaceId, data.type!, stateId)
      : state.position;

    if (retype) await insertAt(tx, workspaceId, position, stateId);
    const updated = await tx.projectState.update({
      where: { id: stateId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.type !== undefined ? { type: data.type } : {}),
        ...(data.color !== undefined ? { color: data.color } : {}),
        ...(data.description !== undefined
          ? { description: data.description }
          : {}),
        ...(data.indefinite !== undefined
          ? { indefinite: data.indefinite }
          : {}),
        ...(retype ? { position } : {}),
      },
    });

    if (retype) {
      await tx.project.updateMany({
        where: { statusId: stateId },
        data: {
          status: STATE_CATEGORY[data.type!],
          revision: { increment: 1 },
        },
      });
    }
    return updated;
  });
}

/**
 * Archive a status. Active projects must move to `moveToId`, another active status of the same
 * workspace: there is no default replacement to guess at. Archived projects keep the state they
 * had, because their history is not rewritten.
 */
export async function archiveProjectState(
  teamId: string,
  stateId: string,
  moveToId: string | null,
  role: Role,
) {
  assertRole(role, "ADMIN");
  const { state, workspaceId } = await findState(prisma, teamId, stateId);

  if (state.archivedAt) return { archived: true, moved: 0, moveTo: null };

  const moved = await prisma.$transaction(async (tx) => {
    // Serialize concurrent archive and reassignment of the same status.
    await tx.$queryRaw`SELECT id FROM "ProjectState" WHERE id=${stateId} FOR UPDATE`;
    const active = await tx.project.count({
      where: { statusId: stateId, archivedAt: null },
    });

    if (!active) {
      await tx.projectState.update({
        where: { id: stateId },
        data: { archivedAt: new Date() },
      });
      return { moved: 0, moveTo: null as string | null };
    }
    const target = moveToId
      ? await tx.projectState.findFirst({
          where: {
            id: { equals: moveToId, not: stateId },
            workspaceId,
            archivedAt: null,
          },
          select: { id: true, type: true },
        })
      : null;

    if (!target)
      throw new AuthError(
        `${active} active project(s) use this status. Choose a replacement status for them.`,
        "CONFLICT",
        409,
      );
    const result = await tx.project.updateMany({
      where: { statusId: stateId, archivedAt: null },
      data: {
        statusId: target.id,
        status: STATE_CATEGORY[target.type],
        revision: { increment: 1 },
      },
    });
    await tx.projectState.update({
      where: { id: stateId },
      data: { archivedAt: new Date() },
    });
    return { moved: result.count, moveTo: target.id as string | null };
  });

  return { archived: true, ...moved };
}

/** Bring an archived status back. Its name must be free among the active statuses. */
export async function restoreProjectState(
  teamId: string,
  stateId: string,
  role: Role,
): Promise<ProjectState> {
  assertRole(role, "ADMIN");
  const { state, workspaceId } = await findState(prisma, teamId, stateId);

  if (!state.archivedAt) return state;
  if (
    await prisma.projectState.findFirst({
      where: { workspaceId, archivedAt: null, name: { equals: state.name, mode: "insensitive" } },
      select: { id: true },
    })
  )
    throw new AuthError(
      "An active project status already uses this name",
      "CONFLICT",
      409,
    );

  return prisma.$transaction(async (tx) => {
    const position = await appendPosition(tx, workspaceId, state.type);

    await insertAt(tx, workspaceId, position, stateId);
    return tx.projectState.update({
      where: { id: stateId },
      data: { archivedAt: null, position },
    });
  });
}

/**
 * Put the active statuses in the given order. Ids must be exactly the workspace's active
 * statuses, and they stay grouped by type in flow order, because that is how the flow reads.
 */
export async function reorderProjectStates(
  teamId: string,
  orderedIds: string[],
  role: Role,
) {
  assertRole(role, "ADMIN");
  const workspaceId = await workspaceOf(prisma, teamId);
  const rows = await prisma.projectState.findMany({
    where: { workspaceId, archivedAt: null },
    select: { id: true, type: true },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));

  if (
    orderedIds.length !== rows.length ||
    new Set(orderedIds).size !== rows.length ||
    orderedIds.some((id) => !byId.has(id))
  )
    throw new AuthError(
      "Order must list every project status once",
      "BAD_REQUEST",
      400,
    );
  const rank = (id: string) =>
    PROJECT_STATE_TYPES.indexOf(byId.get(id)!.type);

  for (let i = 1; i < orderedIds.length; i += 1) {
    if (rank(orderedIds[i]!) < rank(orderedIds[i - 1]!))
      throw new AuthError(
        "Project statuses stay grouped by type: backlog, planned, started, paused, completed, canceled",
        "BAD_REQUEST",
        400,
      );
  }
  await prisma.$transaction(
    orderedIds.map((id, position) =>
      prisma.projectState.update({ where: { id }, data: { position } }),
    ),
  );
}

/** The status as a project payload shows it: nothing when the project has only a coarse one. */
export function projectStateSummary(
  state: Pick<ProjectState, "id" | "name" | "type" | "color" | "position"> | null,
) {
  return state
    ? {
        id: state.id,
        name: state.name,
        type: state.type,
        category: STATE_CATEGORY[state.type],
        color: state.color,
        position: state.position,
      }
    : null;
}
