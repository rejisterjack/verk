import { redirect } from "next/navigation";
import { cache } from "react";

import { Role } from "@/lib/generated/prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole as assertRoleBase, roleAtLeast } from "@/lib/roles";
import { rememberCredential } from "@/lib/services/effective-access";

export { roleAtLeast, AuthError };

export function assertRole(role: Role, min: Role): void {
  try {
    assertRoleBase(role, min);
  } catch {
    throw new AuthError("Insufficient permissions", "FORBIDDEN", 403);
  }
}

// Memoized per request with React `cache`: a page, its layout and the actions it
// calls all resolve the same session, team and membership, so each lookup runs
// once instead of three or more times. Outside a render, `cache` calls through.
export const requireUser = cache(async () => {
  const session = await auth();

  if (!session?.user?.id) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }
  // A list that names no user is still scoped to this actor for the rest of the request.
  rememberCredential({ userId: session.user.id });

  return session.user;
});

export const requireUserOrRedirect = cache(async (callbackUrl = "/login") => {
  const session = await auth();

  if (!session?.user?.id) {
    redirect(callbackUrl);
  }

  return session.user;
});

export const getMembership = cache(async (userId: string, teamId: string) =>
  prisma.membership.findUnique({
    where: { userId_teamId: { userId, teamId } },
    include: { team: true },
  }),
);

export const requireMembership = cache(
  async (teamId: string, minRole: Role = "MEMBER") => {
    const user = await requireUser();
    const membership = await getMembership(user.id, teamId);

    if (!membership) {
      throw new AuthError("Not a team member", "FORBIDDEN", 403);
    }
    assertRole(membership.role, minRole);

    return { user, membership, team: membership.team };
  },
);

export const requireTeamBySlug = cache(
  async (slug: string, minRole: Role = "MEMBER") => {
    const user = await requireUser();
    const team = await prisma.team.findUnique({ where: { slug } });

    if (!team) {
      throw new AuthError("Team not found", "NOT_FOUND", 404);
    }
    const membership = await getMembership(user.id, team.id);

    if (!membership) {
      throw new AuthError("Not a team member", "FORBIDDEN", 403);
    }
    assertRole(membership.role, minRole);

    return { user, membership, team };
  },
);

export async function listUserTeams(userId: string) {
  return prisma.membership.findMany({
    where: { userId },
    include: { team: true },
    orderBy: { createdAt: "asc" },
  });
}
