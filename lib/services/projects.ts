import { assertRole } from "@/lib/roles";
import { z } from "zod";

import type { Prisma, Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { dispatchDomainEvent } from "./event-handlers";
import {
  emitDomainEvent,
  recordDomainEvent,
} from "@/lib/services/domain-events";
import { measureWork } from "@/lib/portfolio-progress";
import { discussionScope, onTeam } from "@/lib/services/guest-scope";
import { accessFromTeam, grantOn, issueScope as visibleIssues, projectScope } from "./effective-access";
import { resolveProjectStatus } from "@/lib/services/project-states";

const projectStatusSchema = z.enum([
  "BACKLOG",
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
]);

/** What a project payload shows of its custom status; null when it has only a coarse one. */
export const projectStatusSelect = {
  id: true,
  name: true,
  type: true,
  color: true,
  position: true,
  description: true,
  indefinite: true,
} as const;

export const createProjectSchema = z.object({
  name: z.string().min(1).max(120),
  summary: z.string().max(10000).optional(),
  teamIds: z.array(z.string().min(1)).min(1).max(100).optional(),
  initiativeIds: z.array(z.string().min(1).max(160)).max(100).optional(),
  /** The workspace project status. `status` alone still works for older clients. */
  statusId: z.string().trim().min(1).max(160).nullable().optional(),
  status: projectStatusSchema.optional(),
  leadId: z.string().cuid().nullable().optional(),
  initiativeId: z.string().min(1).max(160).nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  targetDate: z.coerce.date().nullable().optional(),
});

export const updateProjectSchema = createProjectSchema.partial().extend({
  revision: z.number().int().nonnegative().optional(),
  initiativeId: z.string().min(1).max(160).nullable().optional(),
});

function assertDateOrder(start?: Date | null, target?: Date | null) {
  if (start && target && start.getTime() > target.getTime()) {
    throw new AuthError(
      "Start date must be on or before the target date",
      "BAD_REQUEST",
      400,
    );
  }
}

export async function listProjects(teamId: string, userId?: string | null, roleCap?: Role) {
  const grant = userId ? grantOn(await accessFromTeam(teamId, userId, { roleCap }), teamId) : undefined;
  if (userId && !grant) throw new AuthError("Team not found", "NOT_FOUND", 404);
  const issueScope: Prisma.IssueWhereInput = grant
    ? { teamId, ...visibleIssues(grant) }
    : { teamId, visibility: "TEAM" };
  const projects = await prisma.project.findMany({
    where: { ...(projectScope(grant) ?? onTeam(teamId)), archivedAt: null },
    include: {
      team: { select: { id: true, name: true, slug: true } },
      contributors: {
        select: { team: { select: { id: true, name: true, slug: true } } },
      },
      lead: { select: { id: true, name: true, email: true } },
      initiative: { select: { id: true, name: true } },
      initiativeLinks: {
        select: {
          initiativeId: true,
          initiative: { select: { id: true, name: true } },
        },
      },
      milestones: { orderBy: { sortOrder: "asc" } },
      customStatus: { select: projectStatusSelect },
      _count: { select: { issues: {where:{...issueScope,archivedAt:null}} } },
    },
    orderBy: { updatedAt: "desc" },
  });

  return projects;
}

export async function getProject(
  teamId: string,
  projectId: string,
  userId: string,
) {
  const grant = grantOn(await accessFromTeam(teamId, userId), teamId);
  if (!grant) return null;
  const issueScope = await discussionScope(teamId, userId);
  return prisma.project.findFirst({
    where: { id: projectId, ...projectScope(grant) },
    include: {
      team: { select: { id: true, name: true, slug: true } },
      contributors: {
        select: { team: { select: { id: true, name: true, slug: true } } },
      },
      lead: { select: { id: true, name: true, email: true } },
      initiative: { select: { id: true, name: true } },
      initiativeLinks: {
        select: {
          initiativeId: true,
          initiative: { select: { id: true, name: true } },
        },
      },
      milestones: { orderBy: { sortOrder: "asc" } },
      customStatus: { select: projectStatusSelect },
      issues: {
        where: { archivedAt: null, ...issueScope },
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          priority: true,
          estimate: true,
          triageAt: true,
          milestoneId: true,
          assignee: { select: { id: true, name: true, email: true } },
        },
        orderBy: { number: "desc" },
      },
    },
  });
}

/** Planning resources are user-visible mutations: every change leaves a versioned fact. */
function planningEvent(
  type: string,
  resourceType: string,
  teamId: string,
  resourceId: string,
  payload?: unknown,
) {
  return emitDomainEvent(
    {
      teamId,
      type,
      resourceType,
      resourceId,
      payload: payload ?? {},
    },
    { bestEffort: true },
  );
}

async function saveProject(
  teamId: string,
  projectId: string | null,
  input: unknown,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const {
    revision,
    teamIds,
    initiativeIds,
    initiativeId,
    statusId,
    status,
    ...patch
  } = projectId
    ? updateProjectSchema.parse(input)
    : { ...createProjectSchema.parse(input), revision: undefined };
  const result = await prisma.$transaction(async (tx) => {
    const team = await tx.team.findUniqueOrThrow({
      where: { id: teamId },
      select: { workspaceId: true },
    });
    if (projectId)
      await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} AND "teamId"=${teamId} FOR UPDATE`;
    const existing = projectId
      ? await tx.project.findFirst({
          where: { id: projectId, teamId },
          include: {
            contributors: { select: { teamId: true } },
            initiativeLinks: { select: { initiativeId: true } },
          },
        })
      : null;
    if (projectId && !existing)
      throw new AuthError("Project not found", "NOT_FOUND", 404);
    if (revision !== undefined && existing?.revision !== revision)
      throw new AuthError(
        "Project changed. Refresh before saving.",
        "CONFLICT",
        409,
      );
    // The custom status and the coarse category are resolved together, in this transaction,
    // so a project is never left in a status and a category that disagree.
    const projectStatus = await resolveProjectStatus(
      tx,
      team.workspaceId,
      { statusId, status },
      existing ? { statusId: existing.statusId, status: existing.status } : null,
    );
    assertDateOrder(
      patch.startDate === undefined ? existing?.startDate : patch.startDate,
      patch.targetDate === undefined ? existing?.targetDate : patch.targetDate,
    );
    if (
      patch.leadId &&
      patch.leadId !== existing?.leadId &&
      !(await tx.membership.count({
        where: {
          teamId,
          userId: patch.leadId,
          role: { not: "GUEST" },
          user: { disabled: false },
        },
      }))
    )
      throw new AuthError("Choose an active team member", "BAD_REQUEST", 400);
    // Older clients edit only the primary relationship. Retain all secondary links.
    const prior = existing?.initiativeLinks.map((l) => l.initiativeId) ?? [];
    const ids = new Set(initiativeIds ?? prior);
    if (
      initiativeIds === undefined &&
      existing?.initiativeId &&
      initiativeId !== undefined
    )
      ids.delete(existing.initiativeId);
    if (initiativeId) ids.add(initiativeId);
    if (
      initiativeId === undefined &&
      initiativeIds === undefined &&
      existing?.initiativeId
    )
      ids.add(existing.initiativeId);
    const primary =
      initiativeId ??
      (existing?.initiativeId && ids.has(existing.initiativeId)
        ? existing.initiativeId
        : ([...ids][0] ?? null));
    if (
      ids.size &&
      (await tx.initiative.count({
        where: {
          id: { in: [...ids] },
          OR: [
            { teamId },
            ...(team.workspaceId ? [{ workspaceId: team.workspaceId }] : []),
          ],
        },
      })) !== ids.size
    )
      throw new AuthError(
        "Choose initiatives from this workspace",
        "BAD_REQUEST",
        400,
      );
    const linked = existing?.contributors.map((row) => row.teamId) ?? [];
    const requested = new Set(teamIds ?? [teamId, ...linked]);
    if (!requested.has(teamId))
      throw new AuthError(
        "Include the project owning team",
        "BAD_REQUEST",
        400,
      );
    const unlink = linked.filter((id) => !requested.has(id));
    const add = [...requested].filter(
      (id) => id !== teamId && !linked.includes(id),
    );
    if (unlink.length || add.length) {
      assertRole(role, "ADMIN");
      if (
        add.length &&
        (!team.workspaceId ||
          (await tx.team.count({
            where: { workspaceId: team.workspaceId, id: { in: add } },
          })) !== add.length)
      )
        throw new AuthError(
          "Choose teams in the same workspace",
          "BAD_REQUEST",
          400,
        );
      if (
        unlink.length &&
        existing &&
        ((await tx.issue.count({
          where: { projectId: existing.id, teamId: { in: unlink } },
        })) ||
          (await tx.customerRequest.count({
            where: {
              projectId: existing.id,
              customer: { teamId: { in: unlink } },
            },
          })))
      )
        throw new AuthError(
          "Move the team's issues and customer requests out of this project before unlinking it",
          "CONFLICT",
          409,
        );
    }
    const data = {
      ...patch,
      statusId: projectStatus.statusId,
      status: projectStatus.status,
    };
    const project = existing
      ? await tx.project.update({
          where: { id: existing.id },
          data: { ...data, initiativeId: primary, revision: { increment: 1 } },
        })
      : await tx.project.create({
          data: {
            ...data,
            teamId,
            workspaceId: team.workspaceId,
            name: patch.name!,
            initiativeId: primary,
          },
        });
    if (add.length)
      await tx.projectTeam.createMany({
        data: add.map((id) => ({ teamId: id, projectId: project.id })),
        skipDuplicates: true,
      });
    if (unlink.length)
      await tx.projectTeam.deleteMany({
        where: { projectId: project.id, teamId: { in: unlink } },
      });
    const removed = prior.filter((id) => !ids.has(id));
    if (removed.length)
      await tx.projectInitiative.deleteMany({
        where: { projectId: project.id, initiativeId: { in: removed } },
      });
    const added = [...ids].filter((id) => !prior.includes(id));
    if (added.length)
      await tx.projectInitiative.createMany({
        data: added.map((initiativeId) => ({
          initiativeId,
          projectId: project.id,
        })),
        skipDuplicates: true,
      });
    const event = await recordDomainEvent(
      {
        type: existing ? "project.updated" : "project.created",
        teamId,
        resourceType: "project",
        resourceId: project.id,
        payload: {
          name: project.name,
          status: project.status,
          statusId: project.statusId,
          teamIds: [...requested],
          initiativeIds: [...ids],
          revision: project.revision,
        },
      },
      tx,
    );
    return {
      event,
      project: { ...project, teamIds: [...requested], initiativeIds: [...ids] },
    };
  });
  await dispatchDomainEvent({ event: result.event, snapshot: result.project });
  return result.project;
}
export async function createProject(
  teamId: string,
  input: unknown,
  role: Role = "MEMBER",
) {
  return saveProject(teamId, null, input, role);
}
export async function updateProject(
  teamId: string,
  projectId: string,
  input: unknown,
  role: Role = "MEMBER",
) {
  return saveProject(teamId, projectId, input, role);
}

export async function deleteProject(teamId: string, projectId: string) {
  const existing = await prisma.project.findFirst({
    where: { id: projectId, teamId },
  });

  if (!existing) throw new AuthError("Project not found", "NOT_FOUND", 404);

  await prisma.$transaction([
    prisma.issue.updateMany({
      where: { projectId },
      data: { projectId: null, milestoneId: null },
    }),
    prisma.project.delete({ where: { id: projectId } }),
  ]);
  await planningEvent("project.deleted", "project", teamId, projectId, {
    name: existing.name,
  });
}

export async function listInitiatives(teamId:string,access?:{role:Role;guestProjectIds:string[]}) {
 const allowed=access?.role==="GUEST"&&access.guestProjectIds.length?{id:{in:access.guestProjectIds}}:{};
  // Initiatives belong to the workspace, as in Linear: every team in it sees them all, and an
  // older one that only carries a team still shows for that team.
  const owner = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  const rows = await prisma.initiative.findMany({
    where: {
      OR: [
        { teamId },
        ...(owner?.workspaceId ? [{ workspaceId: owner.workspaceId }] : []),
      ],
    },
    include: {
      parent: { select: { id: true, name: true } },
      _count: { select: { projects: true, children: true } },
      projectLinks: {
        where: {
          project: {
            ...allowed,archivedAt: null,
            OR: [{ teamId }, { contributors: { some: { teamId } } }],
          },
        },
        select: {
          project: {
            select: { id: true, name: true, targetDate: true, status: true },
          },
        },
      },
      projects: {
        where: {
          ...allowed,archivedAt: null,
          OR: [{ teamId }, { contributors: { some: { teamId } } }],
        },
        select: { id: true, name: true, targetDate: true, status: true },
      },
      keyResults: true,
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(({ projectLinks, ...row }) => {
    const projects = [
      ...new Map(
        [...row.projects, ...projectLinks.map((link) => link.project)].map(
          (item) => [item.id, item],
        ),
      ).values(),
    ];
    return {
      ...row,
      projects,
      _count: { ...row._count, projects: projects.length },
    };
  });
}
async function validateParent(
  tx: Prisma.TransactionClient,
  teamId: string,
  workspaceId: string | null,
  childId: string | null,
  parentId: string | null,
) {
  if (!parentId) return;
  const visited = new Set<string>();
  let current: string | null = parentId;
  while (current) {
    if (current === childId || visited.has(current))
      throw new AuthError(
        "An initiative cannot be its own ancestor",
        "BAD_REQUEST",
        400,
      );
    visited.add(current);
    const parent: { parentId: string | null } | null =
      await tx.initiative.findFirst({
        where: {
          id: current,
          OR: [{ teamId }, ...(workspaceId ? [{ workspaceId }] : [])],
        },
        select: { parentId: true },
      });
    if (!parent)
      throw new AuthError("Parent initiative not found", "NOT_FOUND", 404);
    current = parent.parentId;
  }
}
export async function createInitiative(teamId: string, input: unknown) {
  const data = z
    .object({
      name: z.string().min(1).max(120),
      targetDate: z.coerce.date().nullable().optional(),
      parentId: z.string().min(1).max(160).nullable().optional(),
    })
    .parse(input);

  const owner = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  const created = await prisma.$transaction(async (tx) => {
    await validateParent(
      tx,
      teamId,
      owner?.workspaceId ?? null,
      null,
      data.parentId ?? null,
    );
    const initiative = await tx.initiative.create({
      data: {
        teamId,
        workspaceId: owner?.workspaceId ?? null,
        name: data.name,
        targetDate: data.targetDate ?? null,
        parentId: data.parentId ?? null,
      },
    });

    const event = await recordDomainEvent(
      {
        type: "initiative.created",
        resourceType: "initiative",
        teamId,
        resourceId: initiative.id,
        payload: { name: initiative.name, parentId: initiative.parentId },
      },
      tx,
    );
    return { initiative, event };
  });
  await dispatchDomainEvent({
    event: created.event,
    snapshot: created.initiative,
  });
  return created.initiative;
}

/** An initiative the team can act on: its own, or one of its workspace. */
async function findTeamInitiative(teamId: string, initiativeId: string) {
  const owner = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  return prisma.initiative.findFirst({
    where: {
      id: initiativeId,
      OR: [
        { teamId },
        ...(owner?.workspaceId ? [{ workspaceId: owner.workspaceId }] : []),
      ],
    },
  });
}

export async function updateInitiative(
  teamId: string,
  initiativeId: string,
  input: unknown,
) {
  const existing = await findTeamInitiative(teamId, initiativeId);

  if (!existing) throw new AuthError("Initiative not found", "NOT_FOUND", 404);
  const data = z
    .object({
      name: z.string().min(1).max(120).optional(),
      targetDate: z.coerce.date().nullable().optional(),
      health: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]).optional(),
      parentId: z.string().min(1).max(160).nullable().optional(),
    })
    .parse(input);

  const result = await prisma.$transaction(async (tx) => {
    // Serialize moves in the same tree before walking the ancestry.
    if (data.parentId !== undefined) {
      const key =
        "initiative-tree:" + (existing.workspaceId ?? existing.teamId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))`;
      await validateParent(
        tx,
        existing.teamId,
        existing.workspaceId,
        existing.id,
        data.parentId,
      );
    }
    // The newest published update owns health. Preserve a manual choice as the fallback.
    await tx.$queryRaw`SELECT id FROM "Initiative" WHERE id=${initiativeId} FOR UPDATE`;
    const latest = data.health ? await tx.initiativeUpdate.findFirst({
      where: { initiativeId, archivedAt: null },
      orderBy: [{createdAt: "desc"}, {id:"desc"}],
      select: { health:true },
    }) : null;
    const updated = await tx.initiative.update({
      where: { id: initiativeId },
      data: latest ? { ...data, health: latest.health, healthBeforeUpdates: data.health } : data,
    });
    const event = await recordDomainEvent(
      {
        type: "initiative.updated",
        resourceType: "initiative",
        teamId,
        resourceId: initiativeId,
        payload: {
          name: updated.name,
          health: updated.health,
          parentId: updated.parentId,
        },
      },
      tx,
    );
    return { updated, event };
  });
  await dispatchDomainEvent({ event: result.event, snapshot: result.updated });
  return result.updated;
}

export async function deleteInitiative(teamId: string, initiativeId: string) {
  const existing = await findTeamInitiative(teamId, initiativeId);

  if (!existing) throw new AuthError("Initiative not found", "NOT_FOUND", 404);
  await prisma.initiative.delete({ where: { id: initiativeId } });
  await planningEvent(
    "initiative.deleted",
    "initiative",
    teamId,
    initiativeId,
    {
      name: existing.name,
    },
  );
}

export async function setInitiativeHealth(
  teamId: string,
  initiativeId: string,
  health: "ON_TRACK" | "AT_RISK" | "OFF_TRACK",
) {
  const current = await prisma.initiative.findFirst({ where: {id: initiativeId, teamId}, select: {id:true} });
  if (!current) return { count: 0 };
  await updateInitiative(teamId, initiativeId, {health});
  return { count: 1 };
}

export async function createMilestone(
  teamId: string,
  projectId: string,
  input: unknown,
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, teamId },
  });

  if (!project) throw new AuthError("Project not found", "NOT_FOUND", 404);
  const data = z
    .object({
      name: z.string().min(1).max(120),
      targetDate: z.coerce.date().nullable().optional(),
    })
    .parse(input);

  const max = await prisma.milestone.aggregate({
    where: { projectId },
    _max: { sortOrder: true },
  });

  return prisma.milestone.create({
    data: {
      projectId,
      name: data.name,
      targetDate: data.targetDate ?? null,
      sortOrder: (max._max.sortOrder ?? 0) + 1,
    },
  });
}

export async function updateMilestone(
  teamId: string,
  projectId: string,
  id: string,
  input: unknown,
) {
  const data = z
    .object({
      name: z.string().trim().min(1).max(120).optional(),
      targetDate: z.coerce.date().nullable().optional(),
    })
    .parse(input);
  if (data.name === undefined && data.targetDate === undefined)
    throw new AuthError("Supply a name or target date", "BAD_REQUEST", 400);
  const result = await prisma.milestone.updateMany({
    where: { id, projectId, project: { teamId, archivedAt: null } },
    data,
  });
  if (!result.count)
    throw new AuthError("Milestone not found", "NOT_FOUND", 404);
  return prisma.milestone.findUniqueOrThrow({ where: { id } });
}

export async function deleteMilestone(
  teamId: string,
  projectId: string,
  milestoneId: string,
) {
  const milestone = await prisma.milestone.findFirst({
    where: { id: milestoneId, projectId, project: { teamId } },
  });

  if (!milestone) throw new AuthError("Milestone not found", "NOT_FOUND", 404);
  await prisma.milestone.delete({ where: { id: milestoneId } });
}

export function projectProgress(issues: Parameters<typeof measureWork>[0]) {
  return measureWork(issues).percent;
}

/** Project files and additional initiatives belong to the owning team's scope. */
export async function projectResources(teamId: string, projectId: string) {
  return prisma.project.findFirst({
    where: { id: projectId, teamId },
    select: {
      files: {
        select: { id: true, name: true, url: true, size: true },
        orderBy: { name: "asc" },
      },
      initiativeLinks: {
        select: { initiative: { select: { id: true, name: true } } },
      },
    },
  });
}
