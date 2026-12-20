import type { Prisma } from "@/lib/generated/prisma/client";
import type { Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole, lowerRole } from "@/lib/roles";
import { type AuditEvent, recordAudit } from "@/lib/audit";
import {
  accessFromTeam,
  currentActor,
  grantOn,
  issueScope,
  type TeamGrant,
} from "@/lib/services/effective-access";

export {
  labelScope,
  onTeam,
  projectScope,
  workspaceIssueScope,
  workspaceProjectScope,
} from "@/lib/services/effective-access";
export type { EffectiveAccess } from "@/lib/services/effective-access";

export type IssueAccess = {
  role: Role;
  guestProjectIds: string[];
};

/** The grant a caller already resolved, in the shape the policy works with. */
function resolvedGrant(
  teamId: string,
  userId: string,
  access: IssueAccess,
): TeamGrant {
  return {
    teamId,
    userId,
    isPrivate: false,
    role: access.role,
    guestProjectIds: access.guestProjectIds,
  };
}

/**
 * A guest limited to some projects sees only issues in those projects. This returns the extra
 * `where` that enforces it, or `null` when the caller is not a limited guest (members, admins and
 * unlimited guests see the whole team).
 *
 * Every read path that returns issues must AND this in, because the scope is enforced here in
 * the service layer, not only in the screens.
 */
export async function guestIssueScope(
  teamId: string,
  userId: string | null | undefined,
  access?: IssueAccess,
): Promise<Prisma.IssueWhereInput | null> {
  const who = userId ?? currentActor();

  if (!who) return null;
  const grant = access
    ? resolvedGrant(teamId, who, access)
    : grantOn(await accessFromTeam(teamId, who), teamId);

  if (grant?.role !== "GUEST" || !grant.guestProjectIds.length) {
    return null;
  }

  return { projectId: { in: grant.guestProjectIds } };
}

/** Whether this user may see a given issue (used for single-issue reads). */
export async function canSeeIssue(
  teamId: string,
  userId: string | null | undefined,
  issue: {
    id?: string;
    projectId: string | null;
    visibility?: "TEAM" | "RESTRICTED";
    creatorId?: string;
    assigneeId?: string | null;
  },
  role?: Role,
): Promise<boolean> {
  const held = userId
    ? grantOn(await accessFromTeam(teamId, userId), teamId)
    : undefined;
  // A credential's role caps the membership's: a key of an admin is not an admin.
  const grant = held && role ? { ...held, role: lowerRole(held.role, role) } : held;

  if (grant?.role === "GUEST" && grant.guestProjectIds.length) {
    const allowed = grant.guestProjectIds;

    if (issue.projectId === null || !allowed.includes(issue.projectId)) {
      return false;
    }
  }
  if (issue.visibility !== "RESTRICTED") return true;
  if (!userId) return false;

  if (grant?.role === "ADMIN" || grant?.role === "OWNER") return true;
  if (issue.creatorId === userId || issue.assigneeId === userId) return true;
  if (!issue.id) return false;
  const reader = await prisma.issueReader.findUnique({
    where: { issueId_userId: { issueId: issue.id, userId } },
  });

  return Boolean(reader);
}

/**
 * Extra `where` for every issue list: guest project scope, plus restricted-issue visibility.
 * Admins and owners see restricted issues. An empty result means no extra constraint. The rule
 * itself lives in `effective-access`, so this surface and every other one agree.
 */
export async function readableIssueScope(
  teamId: string,
  userId: string | null | undefined,
  access?: IssueAccess,
): Promise<Prisma.IssueWhereInput | null> {
  const who = userId ?? currentActor();

  if (!who) return null;
  if (access) return issueScope(resolvedGrant(teamId, who, access));
  return issueScope(grantOn(await accessFromTeam(teamId, who), teamId));
}

/**
 * Limit a guest to specific projects (pass an empty list to give back the whole team).
 * Admins only; the target must be a guest of this team and every project must be one the team
 * owns or contributes to.
 */
export async function setGuestProjects(
  teamId: string,
  membershipId: string,
  projectIds: string[],
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, teamId },
    include: { user: { select: { name: true, email: true } } },
  });

  if (!membership) throw new AuthError("Member not found", "NOT_FOUND", 404);
  if (membership.role !== "GUEST") {
    throw new AuthError(
      "Only guests can be limited to projects",
      "BAD_REQUEST",
      400,
    );
  }
  const ids = [...new Set(projectIds)];
  const found = ids.length
    ? await prisma.project.count({
        where: {
          id: { in: ids },
          OR: [{ teamId }, { contributors: { some: { teamId } } }],
        },
      })
    : 0;

  if (found !== ids.length) {
    throw new AuthError("Unknown project", "BAD_REQUEST", 400);
  }
  await prisma.membership.update({
    where: { id: membershipId },
    data: { guestProjectIds: ids },
  });
  await recordAudit({
    teamId,
    actor,
    action: "member.role_changed",
    targetType: "user",
    targetId: membership.userId,
    summary: ids.length
      ? `Limited guest ${membership.user.name ?? membership.user.email} to ${ids.length} project(s)`
      : `Gave guest ${membership.user.name ?? membership.user.email} access to the whole team`,
    metadata: { projects: ids.length },
  });
}

/** Derive access from active membership and cap it at the calling credential's role. */
export async function discussionScope(
  teamId: string,
  userId: string,
  role?: Role,
) {
  if (!userId) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const member = await prisma.membership.findUnique({
    where: { userId_teamId: { userId, teamId } },
    select: {
      role: true,
      guestProjectIds: true,
      user: { select: { disabled: true } },
    },
  });
  if (!member || member.user.disabled)
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const scope = await readableIssueScope(teamId, userId, {
    role: role ? lowerRole(member.role, role) : member.role,
    guestProjectIds: member.guestProjectIds,
  });
  return { teamId, ...(scope ? { AND: [scope] } : {}) };
}
