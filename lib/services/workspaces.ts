import { z } from "zod";

import { Role } from "@/lib/generated/prisma/client";
import { sendInviteEmail } from "@/lib/email";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { randomToken, sha256, slugify } from "@/lib/utils";
import { inviteSchema, updateMemberRoleSchema } from "@/lib/validators";
import {
  accessForWorkspace,
  discoverableTeamScope,
} from "@/lib/services/effective-access";
import { removeSearchDocument } from "@/lib/services/search-index";

const workspaceSchema = z.object({
  name: z.string().min(1).max(80),
  slug: z
    .string()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .optional(),
});

/**
 * Teams a person may find in a workspace: the ones they belong to, plus the public ones for
 * anyone who is not only a guest. Deliberately role-independent — even a workspace OWNER does
 * not see private teams they are not a member of. Names only; content stays behind team
 * membership, and the scope itself comes from the access policy.
 */
export async function visibleWorkspaceTeams(
  workspaceId: string,
  userId: string,
) {
  const access = await accessForWorkspace(workspaceId, userId);
  const teams = await prisma.team.findMany({
    where: discoverableTeamScope(access),
    select: {
      id: true,
      name: true,
      slug: true,
      parentId: true,
      isPrivate: true,
    },
    orderBy: { name: "asc" },
  });
  const visible = new Set(teams.map((team) => team.id));

  // A child that can be seen must not give away a private parent.
  return teams.map((team) => ({
    ...team,
    parentId: team.parentId && visible.has(team.parentId) ? team.parentId : null,
  }));
}

/**
 * Create a team inside an existing workspace. One transaction: the team row, its
 * workspace link and the creator's OWNER membership commit together, so a crash can
 * never leave a standalone team behind.
 */
export async function createTeamInWorkspace(
  workspaceId: string,
  name: string,
  parentId?: string | null,
) {
  const { createTeam } = await import("@/lib/services/teams");

  return createTeam({ name, workspaceId, parentId });
}

export async function createWorkspace(userId: string, input: unknown) {
  const data = workspaceSchema.parse(input);
  const slug = data.slug ?? slugify(data.name);

  return prisma.workspace.create({
    data: {
      name: data.name,
      slug,
      members: { create: { userId, role: "OWNER" } },
    },
  });
}

export async function updateWorkspaceMemberRole(
  workspaceId: string,
  membershipId: string,
  input: unknown,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const data = updateMemberRoleSchema.parse(input);
  const membership = await prisma.workspaceMember.findFirst({
    where: { id: membershipId, workspaceId },
  });

  if (!membership) {
    throw new AuthError("Member not found", "NOT_FOUND", 404);
  }
  if (membership.role === "OWNER" || data.role === "OWNER") {
    assertRole(actorRole, "OWNER");
  }
  if (membership.role === "OWNER" && data.role !== "OWNER") {
    const owners = await prisma.workspaceMember.count({
      where: { workspaceId, role: "OWNER" },
    });

    if (owners <= 1) {
      throw new AuthError("Cannot demote the last owner", "LAST_OWNER", 400);
    }
  }

  return prisma.workspaceMember.update({
    where: { id: membershipId },
    data: { role: data.role },
  });
}

export async function removeWorkspaceMember(
  workspaceId: string,
  membershipId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const membership = await prisma.workspaceMember.findFirst({
    where: { id: membershipId, workspaceId },
  });

  if (!membership) {
    throw new AuthError("Member not found", "NOT_FOUND", 404);
  }
  if (membership.role === "OWNER") {
    assertRole(actorRole, "OWNER");
    const owners = await prisma.workspaceMember.count({
      where: { workspaceId, role: "OWNER" },
    });

    if (owners <= 1) {
      throw new AuthError("Cannot remove the last owner", "LAST_OWNER", 400);
    }
  }
  // Leaving a workspace ends every seat and credential in it at once. Each mutation
  // recomputes access from current memberships, so nothing already issued survives this.
  const teams = await prisma.$transaction(async (tx) => {
    const seats = await tx.membership.findMany({
      where: { userId: membership.userId, team: { workspaceId } },
      select: { id: true, teamId: true },
    });

    await tx.membership.deleteMany({
      where: { id: { in: seats.map((seat) => seat.id) } },
    });
    await tx.apiKey.updateMany({
      where: {
        createdById: membership.userId,
        revokedAt: null,
        team: { workspaceId },
      },
      data: { revokedAt: new Date() },
    });
    await tx.workspaceApiKey.updateMany({
      where: { membershipId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.workspaceMember.delete({ where: { id: membershipId } });
    return [...new Set(seats.map((seat) => seat.teamId))];
  });
  await Promise.all(
    teams.map((teamId) => removeSearchDocument(teamId, "person", membership.userId)),
  );
}

export async function listWorkspaceInvites(workspaceId: string) {
  return prisma.workspaceInvite.findMany({
    where: { workspaceId, acceptedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createWorkspaceInvite(
  workspaceId: string,
  invitedById: string,
  input: unknown,
  actorRole: Role,
  origin: string,
) {
  assertRole(actorRole, "ADMIN");
  const data = inviteSchema.parse(input);
  const email = data.email.toLowerCase();
  const existingMember = await prisma.workspaceMember.findFirst({
    where: { workspaceId, user: { email } },
  });

  if (existingMember) {
    throw new AuthError("User is already a member", "ALREADY_MEMBER", 409);
  }

  const token = randomToken(24);
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
  });
  const inviter = await prisma.user.findUnique({ where: { id: invitedById } });
  const invite = await prisma.workspaceInvite.create({
    data: {
      workspaceId,
      email,
      role: data.role,
      tokenHash,
      expiresAt,
      invitedById,
    },
  });
  const inviteUrl = `${origin}/invite/workspace/${token}`;
  const emailResult = await sendInviteEmail({
    to: email,
    teamName: workspace.name,
    inviteUrl,
    inviterName: inviter?.name,
  });

  return {
    invite,
    inviteUrl,
    emailSent: emailResult.sent,
    emailError: emailResult.error,
  };
}

export async function revokeWorkspaceInvite(
  workspaceId: string,
  inviteId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const invite = await prisma.workspaceInvite.findFirst({
    where: { id: inviteId, workspaceId },
  });

  if (!invite) {
    throw new AuthError("Invite not found", "NOT_FOUND", 404);
  }
  await prisma.workspaceInvite.delete({ where: { id: inviteId } });
}

export async function acceptWorkspaceInvite(
  token: string,
  userId: string,
  userEmail: string,
) {
  const tokenHash = await sha256(token);
  const invite = await prisma.workspaceInvite.findUnique({
    where: { tokenHash },
    include: { workspace: true },
  });

  if (!invite || invite.acceptedAt || invite.expiresAt < new Date()) {
    throw new AuthError("Invite is invalid or expired", "INVALID_INVITE", 400);
  }
  if (invite.email.toLowerCase() !== userEmail.toLowerCase()) {
    throw new AuthError(
      "This invite was sent to a different email address",
      "EMAIL_MISMATCH",
      403,
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.workspaceMember.upsert({
      where: {
        workspaceId_userId: { workspaceId: invite.workspaceId, userId },
      },
      create: {
        workspaceId: invite.workspaceId,
        userId,
        role: invite.role,
      },
      update: {},
    });
    await tx.workspaceInvite.update({
      where: { id: invite.id },
      data: { acceptedAt: new Date() },
    });
  });

  return invite.workspace;
}

export async function listUserWorkspaces(userId: string) {
  return prisma.workspaceMember.findMany({
    where: { userId },
    include: {
      workspace: {
        include: { teams: { select: { id: true, name: true, slug: true } } },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}
