import type { Role } from "@/lib/generated/prisma/client";
import type { DaySnapshotData } from "@/lib/analytics";

import { z } from "zod";

import { prisma } from "@/lib/db";
import { estimatePoints } from "@/lib/estimate-points";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { emitDomainEvent } from "@/lib/services/domain-events";
import { visibleWorkspaceTeams } from "@/lib/services/workspaces";
import {
  accessForWorkspace,
  issueScope,
  projectScope,
} from "@/lib/services/effective-access";

const workspaceInitiativeSchema = z.object({
  teamId: z.string().cuid(),
  name: z.string().trim().min(1).max(120),
  targetDate: z.coerce.date().nullable().optional(),
  health: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]).optional(),
});

async function workspaceTeam(workspaceId: string, teamId: string) {
  const team = await prisma.team.findFirst({
    where: { id: teamId, workspaceId },
    select: { id: true },
  });

  if (!team) {
    throw new AuthError("Team not found in this workspace", "NOT_FOUND", 404);
  }

  return team;
}

export async function createWorkspaceInitiative(
  workspaceId: string,
  actorId: string,
  actorRole: Role,
  input: unknown,
) {
  assertRole(actorRole, "ADMIN");
  const data = workspaceInitiativeSchema.parse(input);

  await workspaceTeam(workspaceId, data.teamId);
  const initiative = await prisma.initiative.create({
    data: {
      teamId: data.teamId,
      workspaceId,
      name: data.name,
      targetDate: data.targetDate ?? null,
      health: data.health ?? "ON_TRACK",
    },
  });

  await emitDomainEvent(
    {
      teamId: data.teamId,
      workspaceId,
      type: "initiative.created",
      actorId,
      resourceType: "initiative",
      resourceId: initiative.id,
      payload: { name: initiative.name, portfolio: true },
    },
    { bestEffort: true, snapshot: initiative },
  );

  return initiative;
}

export async function updateWorkspaceInitiative(
  workspaceId: string,
  initiativeId: string,
  actorId: string,
  actorRole: Role,
  input: unknown,
) {
  assertRole(actorRole, "ADMIN");
  const existing = await prisma.initiative.findFirst({
    where: { id: initiativeId, workspaceId },
  });

  if (!existing) {
    throw new AuthError("Portfolio initiative not found", "NOT_FOUND", 404);
  }
  const data = workspaceInitiativeSchema
    .omit({ teamId: true })
    .partial()
    .parse(input);
  const initiative = await prisma.initiative.update({
    where: { id: initiativeId },
    data,
  });

  await emitDomainEvent(
    {
      teamId: initiative.teamId,
      workspaceId,
      type: "initiative.updated",
      actorId,
      resourceType: "initiative",
      resourceId: initiative.id,
      payload: {
        name: initiative.name,
        health: initiative.health,
        portfolio: true,
      },
    },
    { bestEffort: true, snapshot: initiative },
  );

  return initiative;
}

export async function deleteWorkspaceInitiative(
  workspaceId: string,
  initiativeId: string,
  actorId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const existing = await prisma.initiative.findFirst({
    where: { id: initiativeId, workspaceId },
  });

  if (!existing) {
    throw new AuthError("Portfolio initiative not found", "NOT_FOUND", 404);
  }
  await prisma.initiative.delete({ where: { id: initiativeId } });
  await emitDomainEvent(
    {
      teamId: existing.teamId,
      workspaceId,
      type: "initiative.deleted",
      actorId,
      resourceType: "initiative",
      resourceId: initiativeId,
      payload: { name: existing.name, portfolio: true },
    },
    { bestEffort: true },
  );
}

/**
 * The workspace portfolio: one rollup per team the caller may see. Team permissions are
 * NOT widened — the team list comes from `visibleWorkspaceTeams` (membership or
 * non-private), and every per-team figure is aggregate counts and dates only, never
 * issue content. Workspace-scoped initiatives (workspaceId set) surface once at the top
 * as cross-team goals with their key results.
 */
export async function workspacePortfolio(workspaceId: string, userId: string) {
  const teams = await visibleWorkspaceTeams(workspaceId, userId);
  const access = await accessForWorkspace(workspaceId, userId);
  const [workspaceInitiatives, ...perTeam] = await Promise.all([
    prisma.initiative.findMany({
      where: { workspaceId },
      select: {
        id: true,
        name: true,
        health: true,
        targetDate: true,
        teamId: true,
        keyResults: { select: { name: true, target: true, current: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
    ...teams.map(async (team) => {
      const now = new Date();
      // Each team's figures follow the caller's own grant there. A public team they are not
      // on keeps its aggregate snapshot and shows no project or issue figure.
      const grant = access.grants.get(team.id);
      const ownProjects = projectScope(grant) ?? { id: { in: [] } };
      const ownIssues = issueScope(grant) ?? { id: { in: [] } };
      const [snapshot, initiatives, projects, activeCycle, openAgg] =
        await Promise.all([
          prisma.analyticsSnapshot.findFirst({
            where: { teamId: team.id },
            orderBy: { day: "desc" },
            select: { day: true, data: true },
          }),
          prisma.initiative.findMany({
            where: { teamId: team.id, workspaceId: null },
            select: {
              id: true,
              name: true,
              health: true,
              targetDate: true,
              keyResults: {
                select: { name: true, target: true, current: true },
              },
            },
            orderBy: { createdAt: "desc" },
            take: 10,
          }),
          prisma.project.findMany({
            where: ownProjects,
            select: {
              id: true,
              name: true,
              status: true,
              targetDate: true,
              issues: {
                where: {
                  archivedAt: null,
                  completedAt: null,
                  AND: [ownIssues],
                },
                select: { estimate: true },
              },
            },
          }),
          prisma.cycle.findFirst({
            where: { teamId: team.id, isActive: true },
            select: { capacityPoints: true },
          }),
          prisma.issue.aggregate({
            where: {
              teamId: team.id,
              archivedAt: null,
              completedAt: null,
              canceledAt: null,
              AND: [ownIssues],
            },
            _count: { _all: true },
          }),
        ]);
      const data = snapshot?.data as unknown as DaySnapshotData | undefined;
      const lateProjects = projects.filter(
        (project) =>
          project.targetDate &&
          project.targetDate.getTime() < now.getTime() &&
          project.status !== "COMPLETED" &&
          project.status !== "CANCELLED",
      );

      return {
        team: { id: team.id, name: team.name, slug: team.slug },
        snapshotDay: snapshot?.day.toISOString().slice(0, 10) ?? null,
        wip: data?.wip.total ?? null,
        throughputPoints: data?.throughput.points ?? null,
        cycleTimeP50: data?.cycleTime.p50 ?? null,
        slaBreached: data?.sla.breached ?? null,
        openIssues: openAgg._count._all,
        cycleCapacityPoints: activeCycle?.capacityPoints ?? null,
        remainingPoints: projects.reduce(
          (sum, project) =>
            sum +
            project.issues.reduce(
              (s, issue) => s + estimatePoints(issue.estimate),
              0,
            ),
          0,
        ),
        lateProjects: lateProjects.map((project) => ({
          id: project.id,
          name: project.name,
        })),
        initiatives,
      };
    }),
  ]);

  return {
    workspaceInitiatives,
    teams: perTeam,
    totals: {
      teams: teams.length,
      openIssues: perTeam.reduce((sum, team) => sum + team.openIssues, 0),
      wip: perTeam.reduce((sum, team) => sum + (team.wip ?? 0), 0),
      slaBreached: perTeam.reduce(
        (sum, team) => sum + (team.slaBreached ?? 0),
        0,
      ),
      lateProjects: perTeam.reduce(
        (sum, team) => sum + team.lateProjects.length,
        0,
      ),
      atRiskInitiatives:
        workspaceInitiatives.filter(
          (initiative) => initiative.health !== "ON_TRACK",
        ).length +
        perTeam.reduce(
          (sum, team) =>
            sum +
            team.initiatives.filter(
              (initiative) => initiative.health !== "ON_TRACK",
            ).length,
          0,
        ),
    },
  };
}

export type WorkspacePortfolio = Awaited<ReturnType<typeof workspacePortfolio>>;
