import { cache } from "react";

import type { Prisma, Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { lowerRole } from "@/lib/roles";

/**
 * The one place an actor's access is worked out. Every entry point — route, action, GraphQL,
 * MCP, export, search, notification — resolves its readable set from here, so a guest limit, a
 * private team or a capped credential cannot be enforced on one surface and forgotten on another.
 *
 * Three things intersect: the workspace (a team membership implies workspace membership), the
 * team (a private team is known only to its members; a nested team inherits nothing from its
 * parent), and the credential (a key or token never acts above its own role or outside the teams
 * it was issued for). A broader role somewhere else never widens a narrower one: a workspace
 * owner who is a guest on a team is a guest there.
 */

/** The most a credential may do, whatever its user may. Absent for a signed-in session. */
export type AccessCeiling = {
  /** Caps the role on every team: an API key's role, never above its creator's. */
  roleCap?: Role;
  /** Teams the credential was issued for. Absent means every team the user belongs to. */
  teamIds?: readonly string[];
  /** Present for a service account, which is its own principal and never its creator. */
  serviceAccountId?: string;
};

export type TeamGrant = {
  teamId: string;
  userId: string;
  isPrivate: boolean;
  /** The role the actor holds on the team: the membership's, capped by the credential. */
  role: Role;
  /** A guest limited to projects: the ones they may read. Empty means the whole team. */
  guestProjectIds: string[];
  /** Present on a grant a service account holds in its own right. */
  serviceAccountId?: string;
};

export type EffectiveAccess = {
  userId: string;
  workspaceId: string;
  /** Grants by team id, oldest membership first. */
  grants: Map<string, TeamGrant>;
  /** Teams the actor reads and, by role, writes in. */
  memberTeamIds: string[];
  /** A guest on every team: no public-team discovery and nothing shared across teams. */
  guestOnly: boolean;
  /** Limited to projects on every team. */
  projectLimited: boolean;
};

type MembershipRow = {
  role: Role;
  guestProjectIds: string[];
  team: { id: string; workspaceId: string; isPrivate: boolean };
  /** Set on the rows a service account stands for, which are nobody's membership. */
  service?: true;
};

/**
 * The credential a request authenticated, when it is not a plain session. Recorded once by the
 * entry point, read by every scope the policy resolves for that user in the request, so a
 * reader that never sees a role still cannot exceed its credential's.
 */
export type ActingCredential = {
  userId: string;
  /** Caps the role on every team: an API key's or a service account's. */
  roleCap?: Role;
  /** Teams the credential was issued for. */
  teamIds?: readonly string[];
  /** Present for a service account, which is its own principal and never its creator. */
  serviceAccountId?: string;
};

// One holder per request: React memoizes the call per request, and outside a request
// returns a fresh holder each time, so nothing is ever remembered across requests.
const credentialCell = cache((): { current?: ActingCredential } => ({}));

/** Records the credential a request authenticated, for the rest of that request. */
export function rememberCredential(credential: ActingCredential): void {
  credentialCell().current = credential;
}

const actingFor = (
  userId: string | null | undefined,
): ActingCredential | undefined => {
  const held = credentialCell().current;

  return held && userId && held.userId === userId ? held : undefined;
};

/** The actor of the current request, when a caller names no user. */
export const currentActor = (): string | undefined => credentialCell().current?.userId;

/** The request's credential as a ceiling, with whatever the caller states on top of it. */
function ceilingFor(
  userId: string | null | undefined,
  ceiling: AccessCeiling,
): AccessCeiling {
  const acting = actingFor(userId);

  if (!acting) return ceiling;
  return {
    roleCap: ceiling.roleCap ?? acting.roleCap,
    teamIds: ceiling.teamIds ?? acting.teamIds,
    serviceAccountId: acting.serviceAccountId,
  };
}

/** Resolved once per request, however many services ask for the same workspace. */
const membershipsIn = cache((workspaceId: string, userId: string) =>
  prisma.membership.findMany({
    where: { userId, user: { disabled: false }, team: { workspaceId } },
    select: {
      role: true,
      guestProjectIds: true,
      team: { select: { id: true, workspaceId: true, isPrivate: true } },
    },
    orderBy: { createdAt: "asc" },
  }),
);

/** Every membership in the workspace the given team belongs to, in one query. */
const membershipsBeside = cache((teamId: string, userId: string) =>
  prisma.membership.findMany({
    where: {
      userId,
      user: { disabled: false },
      team: { workspace: { teams: { some: { id: teamId } } } },
    },
    select: {
      role: true,
      guestProjectIds: true,
      team: { select: { id: true, workspaceId: true, isPrivate: true } },
    },
    orderBy: { createdAt: "asc" },
  }),
);

/**
 * A service account is its own principal, not its creator's. It acts on a team only while its
 * creator is an active user who still sits in the workspace and on that team, never above the
 * creator's role there, and it is never a project-limited guest or a named reader.
 */
const serviceRows = cache(
  async (serviceAccountId: string, workspaceId: string): Promise<MembershipRow[]> => {
    const account = await prisma.serviceAccount.findUnique({
      where: { id: serviceAccountId },
      select: {
        role: true,
        createdById: true,
        revokedAt: true,
        expiresAt: true,
        allowedTeamIds: true,
      },
    });
    const now = new Date();

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= now)
    )
      return [];
    const teams = await prisma.team.findMany({
      where: {
        workspaceId,
        ...(account.allowedTeamIds.length
          ? { id: { in: account.allowedTeamIds } }
          : {}),
      },
      select: { id: true, workspaceId: true, isPrivate: true },
    });
    const creator = await prisma.user.findUnique({
      where: { id: account.createdById },
      select: {
        disabled: true,
        workspaceMembers: {
          where: { workspaceId },
          select: { id: true },
        },
        memberships: {
          where: { teamId: { in: teams.map((team) => team.id) } },
          select: { teamId: true, role: true },
        },
      },
    });

    if (!creator || creator.disabled || !creator.workspaceMembers.length)
      return [];
    const creatorRole = new Map(
      creator.memberships.map((row) => [row.teamId, row.role]),
    );

    return teams.flatMap((team) => {
      const role = creatorRole.get(team.id);

      return role
        ? [{ role: lowerRole(account.role, role), guestProjectIds: [], team, service: true }]
        : [];
    });
  },
);

/** The workspace a team belongs to. Resolved once per request. */
export const teamWorkspaceId = cache(async (teamId: string) => {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });

  if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
  return team.workspaceId;
});

/** The actor's workspace-level role, or null when they hold no seat there. */
export const workspaceRoleOf = cache(
  async (workspaceId: string, userId: string): Promise<Role | null> => {
    const seat = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
      select: { role: true },
    });

    return seat?.role ?? null;
  },
);

/** True when the actor administers the workspace a team belongs to. */
export async function administersWorkspace(teamId: string, userId: string) {
  const role = await workspaceRoleOf(await teamWorkspaceId(teamId), userId);

  return role === "ADMIN" || role === "OWNER";
}

/** Pure: memberships and a ceiling become the effective grants. */
export function toAccess(
  workspaceId: string,
  userId: string,
  rows: MembershipRow[],
  ceiling: AccessCeiling = {},
): EffectiveAccess {
  const grants = new Map<string, TeamGrant>();

  for (const row of rows) {
    if (ceiling.teamIds && !ceiling.teamIds.includes(row.team.id)) continue;
    grants.set(row.team.id, {
      teamId: row.team.id,
      userId,
      isPrivate: row.team.isPrivate,
      role: ceiling.roleCap ? lowerRole(ceiling.roleCap, row.role) : row.role,
      guestProjectIds: row.guestProjectIds,
      ...(row.service ? { serviceAccountId: userId } : {}),
    });
  }
  const held = [...grants.values()];

  return {
    userId,
    workspaceId,
    grants,
    memberTeamIds: held.map((grant) => grant.teamId),
    guestOnly: held.length > 0 && held.every((grant) => grant.role === "GUEST"),
    projectLimited:
      held.length > 0 &&
      held.every((grant) => grant.role === "GUEST" && grant.guestProjectIds.length > 0),
  };
}

/** The rows the policy resolves for a user: their memberships, or the service account acting. */
async function rowsForWorkspace(workspaceId: string, userId: string | null | undefined) {
  const acting = actingFor(userId);

  if (!userId) return [];
  if (acting?.serviceAccountId)
    return serviceRows(acting.serviceAccountId, workspaceId);
  return membershipsIn(workspaceId, userId);
}

/** The actor's access to a workspace. Empty grants mean they are not a member of any team there. */
export async function accessForWorkspace(
  workspaceId: string,
  userId: string | null | undefined,
  ceiling: AccessCeiling = {},
): Promise<EffectiveAccess> {
  const rows = await rowsForWorkspace(workspaceId, userId);

  return toAccess(workspaceId, userId ?? "", rows, ceilingFor(userId, ceiling));
}

/**
 * The actor's access to the workspace a team belongs to. Use this from team-scoped code: one
 * query covers every team beside it, so cross-team reads need no second lookup.
 */
export async function accessFromTeam(
  teamId: string,
  userId: string | null | undefined,
  ceiling: AccessCeiling = {},
): Promise<EffectiveAccess> {
  const acting = actingFor(userId);
  const rows = !userId
    ? []
    : acting?.serviceAccountId
      ? await serviceRows(acting.serviceAccountId, await teamWorkspaceId(teamId))
      : await membershipsBeside(teamId, userId);
  const workspaceId = rows[0]?.team.workspaceId ?? (await teamWorkspaceId(teamId));

  return toAccess(workspaceId, userId ?? "", rows, ceilingFor(userId, ceiling));
}

/** The grant the actor holds on one team, or undefined when they are not on it. */
export function grantOn(access: EffectiveAccess, teamId: string): TeamGrant | undefined {
  return access.grants.get(teamId);
}

/** The role the actor acts with on a team; null when they hold no membership there. */
export function roleOn(access: EffectiveAccess, teamId: string): Role | null {
  return access.grants.get(teamId)?.role ?? null;
}

/** True when the actor may administer a team. */
export function administers(access: EffectiveAccess, teamId: string): boolean {
  const role = roleOn(access, teamId);

  return role === "ADMIN" || role === "OWNER";
}

/**
 * The issues an actor may read on one team. A guest limited to projects stays inside them. Anyone
 * below admin sees a restricted issue only when they created it, are assigned it or are named a
 * reader. Null when nothing is constrained, which is also what a non-member gets: membership
 * itself is checked by the caller.
 */
export function issueScope(grant: TeamGrant | undefined): Prisma.IssueWhereInput | null {
  if (!grant) return null;
  const parts: Prisma.IssueWhereInput[] = [];

  if (grant.role === "GUEST" && grant.guestProjectIds.length)
    parts.push({ projectId: { in: grant.guestProjectIds } });
  if (grant.role !== "ADMIN" && grant.role !== "OWNER")
    parts.push(
      grant.serviceAccountId
        ? // A service account is nobody's creator, assignee or reader.
          { visibility: "TEAM" }
        : {
            OR: [
              { visibility: "TEAM" },
              { visibility: "RESTRICTED", creatorId: grant.userId },
              { visibility: "RESTRICTED", assigneeId: grant.userId },
              { visibility: "RESTRICTED", readers: { some: { userId: grant.userId } } },
            ],
          },
    );
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  return { AND: parts };
}

/**
 * The `where` an issue write must satisfy for its actor: what they may read is what they may
 * change, so a limited guest's projects and a restricted issue's readers hold on writes too,
 * and the role is the credential's, capped. An actor with no grant on the team — a webhook, a
 * job or another system caller speaking for the team — is not narrowed: every user-facing entry
 * point has already refused a non-member before it gets here.
 */
export async function writeScope(
  teamId: string,
  userId: string | null | undefined,
  role?: Role,
): Promise<Prisma.IssueWhereInput> {
  const held = userId ? grantOn(await accessFromTeam(teamId, userId), teamId) : undefined;

  if (!held) return { teamId };
  const scope = issueScope(role ? { ...held, role: lowerRole(held.role, role) } : held);

  return scope ? { teamId, AND: [scope] } : { teamId };
}

/**
 * A project is on a team when the team owns it or contributes to it, so a cross-team project
 * reads the same from every team linked to it: lists, pickers, search, subscriptions.
 */
export function onTeam(teamId: string): Prisma.ProjectWhereInput {
  return { OR: [{ teamId }, { contributors: { some: { teamId } } }] };
}

/**
 * The projects an actor may read through one team. A project is on a team when the team owns it
 * or contributes to it, so a cross-team project shows up for every team that is linked to it.
 */
export function projectScope(grant: TeamGrant | undefined): Prisma.ProjectWhereInput | null {
  if (!grant) return null;
  const team = onTeam(grant.teamId);

  if (grant.role !== "GUEST" || !grant.guestProjectIds.length) return team;
  return { AND: [team, { id: { in: grant.guestProjectIds } }] };
}

/**
 * The labels and groups an actor may use from one team: the team's own and the workspace's
 * shared ones. With no team, every label of every team the actor is on plus the shared ones.
 */
export function labelScope(access: EffectiveAccess, teamId?: string): Prisma.LabelWhereInput {
  const own: Prisma.LabelWhereInput[] = teamId
    ? [{ teamId }]
    : [{ teamId: { in: access.memberTeamIds } }];

  return { OR: [...own, { workspaceId: access.workspaceId, teamId: null }] };
}

/**
 * The teams an actor may find in their workspace: the ones they belong to, plus the public ones
 * for anyone who is not only a guest. A private team — nested or not — is known to its members
 * alone, whatever role the actor holds elsewhere.
 */
export function discoverableTeamScope(access: EffectiveAccess): Prisma.TeamWhereInput {
  return {
    workspaceId: access.workspaceId,
    OR: [{ id: { in: access.memberTeamIds } }, ...(access.guestOnly ? [] : [{ isPrivate: false }])],
  };
}

/** Every issue in the workspace the actor may read, across all their teams. */
export function workspaceIssueScope(access: EffectiveAccess): Prisma.IssueWhereInput {
  return {
    OR: access.memberTeamIds.flatMap((teamId) => {
      const scope = issueScope(access.grants.get(teamId));

      return [{ teamId, ...(scope ?? {}) }];
    }),
  };
}

/**
 * Every project in the workspace the actor may read. Each project appears once per linked team,
 * which an `id` set or a `distinct` on the reader turns back into one row.
 */
export function workspaceProjectScope(access: EffectiveAccess): Prisma.ProjectWhereInput {
  return {
    OR: access.memberTeamIds.flatMap((teamId) => {
      const scope = projectScope(access.grants.get(teamId));

      return scope ? [scope] : [];
    }),
  };
}
