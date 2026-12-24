import { updateProject } from "./projects";
import type { Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { capacityOverflow } from "@/lib/capacity";
import { monthRange } from "@/lib/dates";
import { cycleScopeNow } from "./cycle-history";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { readableIssueScope } from "@/lib/services/guest-scope";
import {
  accessForWorkspace,
  discoverableTeamScope,
} from "@/lib/services/effective-access";

export async function listCycleCapacity(teamId: string, cycleId: string) {
  const cycle = await prisma.cycle.findFirst({
    where: { id: cycleId, teamId },
    select: { id: true, capacityPoints: true },
  });

  if (!cycle) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
  const [members, rows, issues] = await Promise.all([
    prisma.membership.findMany({
      where: { teamId, role: { not: "GUEST" } },
      select: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.cycleCapacity.findMany({ where: { cycleId } }),
    cycleScopeNow(cycleId),
  ]);
  // What each person actually holds in the cycle, next to what was planned for them.
  const workload = new Map<string, { assigned: number; done: number; open: number }>();

  for (const issue of issues) {
    if (issue.status === "CANCELLED") continue;
    const key = issue.assigneeId ?? "";
    const entry = workload.get(key) ?? { assigned: 0, done: 0, open: 0 };

    entry.assigned += issue.points;
    if (issue.status === "DONE") entry.done += issue.points;
    else entry.open += 1;
    workload.set(key, entry);
  }
  const memberRows = members.map((member) => {
    const saved = rows.find((row) => row.userId === member.user.id);
    const held = workload.get(member.user.id) ?? { assigned: 0, done: 0, open: 0 };

    return {
      userId: member.user.id,
      name: member.user.name || member.user.email,
      points: saved?.points ?? 0,
      daysOff: saved?.daysOff ?? 0,
      assigned: held.assigned,
      done: held.done,
      openIssues: held.open,
      /** Planned minus held: how much room is left, negative when over plan. */
      remaining: (saved?.points ?? 0) - held.assigned,
    };
  });

  return {
    teamCap: cycle.capacityPoints,
    overflow: capacityOverflow(cycle.capacityPoints, rows),
    rows: memberRows,
    totals: {
      planned: rows.reduce((sum, row) => sum + Math.max(0, row.points), 0),
      assigned: [...workload.values()].reduce((sum, entry) => sum + entry.assigned, 0),
      done: [...workload.values()].reduce((sum, entry) => sum + entry.done, 0),
      unassigned: workload.get("")?.assigned ?? 0,
    },
  };
}

export async function saveCycleCapacity(
  teamId: string,
  cycleId: string,
  userId: string,
  points: number,
  daysOff: number,
  role: Role,
) {
  assertRole(role, "MEMBER");
  if (!Number.isSafeInteger(points) || points<0 || !Number.isSafeInteger(daysOff) || daysOff<0)
    throw new AuthError("Use non-negative whole numbers for capacity and days off","BAD_REQUEST",400);
  return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
  const cycle = await tx.cycle.findFirst({
    where: { id: cycleId, teamId, archivedAt:null, completedAt:null },
    select: { id: true,capacityPoints:true,startDate:true,endDate:true },
  });

  if (!cycle) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
  if (daysOff > Math.ceil((cycle.endDate.getTime()-cycle.startDate.getTime())/86400000))
    throw new AuthError("Days off exceed the cycle length","BAD_REQUEST",400);
  const member = await tx.membership.findFirst({
    where: { userId,teamId,user:{disabled:false} },
  });

  if (!member || member.role === "GUEST") {
    throw new AuthError("That person is not on this team", "BAD_REQUEST", 400);
  }
  const existing = await tx.cycleCapacity.findMany({ where: { cycleId } });
  const next = [
    ...existing.filter((row) => row.userId !== userId),
    { userId, points, daysOff },
  ];
  const overflow = capacityOverflow(cycle.capacityPoints, next);

  if (overflow) {
    throw new AuthError(
      `Person capacity ${overflow.used} is over the cycle cap ${overflow.teamCap}`,
      "BAD_REQUEST",
      400,
    );
  }

  return tx.cycleCapacity.upsert({
    where: { cycleId_userId: { cycleId, userId } },
    create: { cycleId, userId, points, daysOff },
    update: { points, daysOff },
  });
  });
}

/** Other teams a project can be linked to: every team the requester may find, private ones only when they are on them. */
export async function siblingTeams(teamId: string, userId?: string | null) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team?.workspaceId) return [];
  const access = userId
    ? await accessForWorkspace(team.workspaceId, userId)
    : null;

  return prisma.team.findMany({
    where: {
      workspaceId: team.workspaceId,
      id: { not: teamId },
      // With no actor to resolve, only public teams are offered.
      ...(access
        ? discoverableTeamScope(access)
        : { isPrivate: false }),
    },
    select: { id: true, name: true, slug: true },
    orderBy: { name: "asc" },
  });
}

export async function linkProjectTeam(
  ownerTeamId: string,
  projectId: string,
  otherTeamId: string,
  role: Role,
) {
  assertRole(role, "ADMIN");
  return changeProjectTeam(ownerTeamId, projectId, otherTeamId, role, true);
}
export async function changeProjectTeam(
  ownerTeamId: string,
  projectId: string,
  otherTeamId: string,
  role: Role,
  include: boolean,
) {
  assertRole(role, "ADMIN");
  if (otherTeamId === ownerTeamId)
    throw new AuthError("Cannot change the owning team", "BAD_REQUEST", 400);
  const row = await prisma.project.findFirst({
    where: { id: projectId, teamId: ownerTeamId },
    select: { revision: true, contributors: { select: { teamId: true } } },
  });
  if (!row) throw new AuthError("Project not found", "NOT_FOUND", 404);
  const ids = new Set([
    ownerTeamId,
    ...row.contributors.map((link) => link.teamId),
  ]);
  if (include) ids.add(otherTeamId);
  else ids.delete(otherTeamId);
  await updateProject(
    ownerTeamId,
    projectId,
    { teamIds: [...ids], revision: row.revision },
    role,
  );
  return { projectId, teamId: otherTeamId };
}
export async function createKeyResult(
  teamId: string,
  initiativeId: string,
  input: { name: string; target: number; current: number; unit: string },
  role: Role,
) {
  assertRole(role, "MEMBER");
  const initiative = await prisma.initiative.findFirst({
    where: { id: initiativeId, teamId },
    select: { id: true },
  });

  if (!initiative)
    throw new AuthError("Initiative not found", "NOT_FOUND", 404);

  return prisma.keyResult.create({
    data: {
      initiativeId,
      name: input.name,
      target: input.target,
      current: input.current,
      unit: input.unit,
    },
  });
}

export async function listKeyResults(teamId: string, initiativeId: string) {
  return prisma.keyResult.findMany({
    where: { initiativeId, initiative: { teamId } },
    orderBy: { name: "asc" },
  });
}

/** Issues whose planned start or due date falls in the month that contains `from`. */
export async function calendarIssues(
  teamId: string,
  userId: string | null | undefined,
  from: Date,
) {
  const { start, end } = monthRange(from);
  const scope = await readableIssueScope(teamId, userId);
  const issues = await prisma.issue.findMany({
    where: {
      archivedAt: null,
      AND: [
        {
          OR: [
            { teamId },
            { project: { teamId } },
            { project: { contributors: { some: { teamId } } } },
          ],
        },
        {
          OR: [
            { startDate: { gte: start, lt: end } },
            { dueDate: { gte: start, lt: end } },
          ],
        },
        ...(scope ? [scope] : []),
      ],
    },
    select: {
      id: true,
      number: true,
      title: true,
      startDate: true,
      dueDate: true,
      status: true,
      team: { select: { slug: true, key: true } },
    },
    orderBy: { number: "asc" },
    take: 500,
  });

  return { start, end, issues };
}
