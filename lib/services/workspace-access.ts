import type { Prisma, Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { lowerRole } from "@/lib/roles";
import { readableIssueScope } from "@/lib/services/guest-scope";

export type WorkspacePrincipal = {
  userId: string;
  workspaceId: string;
  readOnly: boolean;
  teamId?: string;
  roleCap?: Role;
};

export async function workspaceAccess(principal: WorkspacePrincipal) {
  const { userId, workspaceId, teamId, roleCap } = principal;
  const memberships = await prisma.membership.findMany({
    where: { userId, teamId, user: { disabled: false }, team: { workspaceId } },
    select: {
      role: true,
      guestProjectIds: true,
      team: {
        select: {
          id: true,
          key: true,
          slug: true,
          keyAliases: { select: { key: true } },
          name: true,
          triageEnabled: true,
          cyclesEnabled: true,
          createdAt: true,
          updatedAt: true,
          workspace: {
            select: {
              id: true,
              name: true,
              slug: true,
              createdAt: true,
              updatedAt: true,
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });

  if (!memberships.length)
    throw new AuthError("No accessible teams", "FORBIDDEN", 403);
  const entries = await Promise.all(
    memberships.map(async (m) => {
      const role = roleCap ? lowerRole(roleCap, m.role) : m.role;
      const teamId = m.team.id;
      const issueScope = await readableIssueScope(teamId, userId, {
        role,
        guestProjectIds: m.guestProjectIds,
      });
      const projects: Prisma.ProjectWhereInput = {
        teamId,
        ...(role === "GUEST" && m.guestProjectIds.length
          ? { id: { in: m.guestProjectIds } }
          : {}),
      };

      return {
        team: m.team,
        role,
        projects,
        issues: { teamId, ...issueScope },
      };
    }),
  );
  const issues: Prisma.IssueWhereInput = {
    OR: entries.map((entry) => entry.issues),
  };
  const projects: Prisma.ProjectWhereInput = {
    OR: entries.map((entry) => entry.projects),
  };

  return {
    userId,
    readOnly: principal.readOnly,
    workspace: entries[0]!.team.workspace,
    teams: new Map(entries.map((e) => [e.team.id, e])),
    teamIds: entries.map((e) => e.team.id),
    issues,
    projects,
  };
}
export type WorkspaceAccess = Awaited<ReturnType<typeof workspaceAccess>>;
