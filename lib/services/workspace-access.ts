import type { Prisma, Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  accessForWorkspace,
  issueScope,
  labelScope,
  projectScope,
  workspaceIssueScope,
  workspaceProjectScope,
  type EffectiveAccess,
} from "@/lib/services/effective-access";

export type WorkspacePrincipal = {
  userId: string;
  workspaceId: string;
  readOnly: boolean;
  teamId?: string;
  roleCap?: Role;
  /** Teams the credential was issued for; absent, every team its user belongs to. */
  teamIds?: readonly string[];
  /** Present for a service account, which is its own principal and never its creator. */
  serviceAccountId?: string;
};

const teamSelect = {
  id: true,
  key: true,
  slug: true,
  keyAliases: { select: { key: true } },
  name: true,
  isPrivate: true,
  parentId: true,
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
} as const;

/**
 * A workspace-wide principal's readable set, resolved by the access policy: every team the actor
 * holds a membership in (narrowed to one team, and capped in role, when the credential says so),
 * with the issue, project and label scopes that follow from it.
 */
export async function workspaceAccess(principal: WorkspacePrincipal) {
  const access: EffectiveAccess = await accessForWorkspace(
    principal.workspaceId,
    principal.userId,
    {
      roleCap: principal.roleCap,
      teamIds:
        principal.teamIds ??
        (principal.teamId ? [principal.teamId] : undefined),
    },
  );

  if (!access.memberTeamIds.length)
    throw new AuthError("No accessible teams", "FORBIDDEN", 403);
  const rows = await prisma.team.findMany({
    where: { id: { in: access.memberTeamIds } },
    select: teamSelect,
    orderBy: { createdAt: "asc" },
  });
  const teams = new Map(
    rows.map((row) => {
      const grant = access.grants.get(row.id)!;

      return [
        row.id,
        {
          team: row,
          role: grant.role,
          projects: projectScope(grant),
          issues: { teamId: row.id, ...(issueScope(grant) ?? {}) },
        },
      ] as const;
    }),
  );

  return {
    userId: access.userId,
    readOnly: principal.readOnly,
    workspace: rows[0]!.workspace,
    access,
    teams,
    teamIds: access.memberTeamIds,
    issues: workspaceIssueScope(access),
    projects: workspaceProjectScope(access),
    labels: labelScope(access),
  };
}
export type WorkspaceAccess = Awaited<ReturnType<typeof workspaceAccess>>;
