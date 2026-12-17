import { z } from "zod";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { emitDomainEvent } from "@/lib/services/domain-events";
import { guestIssueScope } from "@/lib/services/guest-scope";

const projectStatusSchema = z.enum([
  "BACKLOG",
  "PLANNED",
  "IN_PROGRESS",
  "COMPLETED",
  "CANCELLED",
]);

export const createProjectSchema = z.object({
  name: z.string().min(1).max(120),
  summary: z.string().max(10000).optional().default(""),
  status: projectStatusSchema.optional(),
  leadId: z.string().cuid().nullable().optional(),
  initiativeId: z.string().cuid().nullable().optional(),
  startDate: z.coerce.date().nullable().optional(),
  targetDate: z.coerce.date().nullable().optional(),
});

export const updateProjectSchema = createProjectSchema.partial().extend({
  initiativeId: z.string().cuid().nullable().optional(),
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

export async function listProjects(teamId: string, userId?: string | null) {
  const guestScope = await guestIssueScope(teamId, userId);
  const allowed = guestScope
    ? (guestScope.projectId as { in: string[] }).in
    : null;
  const projects = await prisma.project.findMany({
    // A project is on a team when the team owns it or is linked to it (`ProjectTeam`).
    where: {
      OR: [{ teamId }, { contributors: { some: { teamId } } }],
      ...(allowed ? { id: { in: allowed } } : {}),
    },
    include: {
      team: { select: { id: true, name: true, slug: true } },
      contributors: {
        select: { team: { select: { id: true, name: true, slug: true } } },
      },
      lead: { select: { id: true, name: true, email: true } },
      initiative: { select: { id: true, name: true } },
      milestones: { orderBy: { sortOrder: "asc" } },
      _count: { select: { issues: true } },
    },
    orderBy: { updatedAt: "desc" },
  });

  return projects;
}

export async function getProject(teamId: string, projectId: string) {
  return prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [{ teamId }, { contributors: { some: { teamId } } }],
    },
    include: {
      team: { select: { id: true, name: true, slug: true } },
      contributors: {
        select: { team: { select: { id: true, name: true, slug: true } } },
      },
      lead: { select: { id: true, name: true, email: true } },
      initiative: { select: { id: true, name: true } },
      milestones: { orderBy: { sortOrder: "asc" } },
      issues: {
        where: { archivedAt: null },
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          priority: true,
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

export async function createProject(teamId: string, input: unknown) {
  const data = createProjectSchema.parse(input);

  assertDateOrder(data.startDate, data.targetDate);

  const project = await prisma.project.create({
    data: {
      teamId,
      name: data.name,
      summary: data.summary ?? "",
      status: data.status ?? "BACKLOG",
      leadId: data.leadId ?? null,
      initiativeId: data.initiativeId ?? null,
      startDate: data.startDate ?? null,
      targetDate: data.targetDate ?? null,
    },
  });

  await planningEvent("project.created", "project", teamId, project.id, {
    name: project.name,
    status: project.status,
  });

  return project;
}

export async function updateProject(
  teamId: string,
  projectId: string,
  input: unknown,
) {
  const existing = await prisma.project.findFirst({
    where: { id: projectId, teamId },
  });

  if (!existing) throw new AuthError("Project not found", "NOT_FOUND", 404);
  const data = updateProjectSchema.parse(input);

  // Compare against whichever side this update doesn't touch.
  assertDateOrder(
    data.startDate !== undefined ? data.startDate : existing.startDate,
    data.targetDate !== undefined ? data.targetDate : existing.targetDate,
  );

  const updated = await prisma.project.update({
    where: { id: projectId },
    data: {
      ...data,
      revision: { increment: 1 },
    } as Prisma.ProjectUpdateInput,
  });

  await planningEvent("project.updated", "project", teamId, projectId, {
    name: updated.name,
    status: updated.status,
  });

  return updated;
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

export async function listInitiatives(teamId: string) {
  // Initiatives belong to the workspace, as in Linear: every team in it sees them all, and an
  // older one that only carries a team still shows for that team.
  const owner = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  return prisma.initiative.findMany({
    where: {
      OR: [
        { teamId },
        ...(owner?.workspaceId ? [{ workspaceId: owner.workspaceId }] : []),
      ],
    },
    include: {
      parent: { select: { id: true, name: true } },
      _count: { select: { projects: true, children: true } },
      projects: {
        select: { id: true, name: true, targetDate: true, status: true },
      },
      keyResults: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createInitiative(teamId: string, input: unknown) {
  const data = z
    .object({
      name: z.string().min(1).max(120),
      targetDate: z.coerce.date().nullable().optional(),
      parentId: z.string().cuid().nullable().optional(),
    })
    .parse(input);

  const owner = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  const initiative = await prisma.initiative.create({
    data: {
      teamId,
      workspaceId: owner?.workspaceId ?? null,
      name: data.name,
      targetDate: data.targetDate ?? null,
      parentId: data.parentId ?? null,
    },
  });

  await planningEvent(
    "initiative.created",
    "initiative",
    teamId,
    initiative.id,
    { name: initiative.name },
  );

  return initiative;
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
    })
    .parse(input);

  const updated = await prisma.initiative.update({
    where: { id: initiativeId },
    data,
  });

  await planningEvent(
    "initiative.updated",
    "initiative",
    teamId,
    initiativeId,
    {
      name: updated.name,
      health: updated.health,
    },
  );

  return updated;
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
  return prisma.initiative.updateMany({
    where: { id: initiativeId, teamId },
    data: { health },
  });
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

export function projectProgress(issues: { status: string }[]) {
  if (!issues.length) return 0;
  const done = issues.filter(
    (i) => i.status === "DONE" || i.status === "CANCELLED",
  ).length;

  return Math.round((done / issues.length) * 100);
}
