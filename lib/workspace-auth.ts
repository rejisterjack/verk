import type { NextRequest } from "next/server";

import { Role } from "@/lib/generated/prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError, assertRole } from "@/lib/rbac";

export type WorkspaceAuth = {
  user: { id: string; name?: string | null; email?: string | null };
  role: Role;
  workspace: {
    id: string;
    name: string;
    slug: string;
  };
};

/**
 * Workspace-scoped administration auth. Membership is checked against WorkspaceMember —
 * never against team memberships: a team role grants nothing here, and a workspace role
 * grants no team content anywhere else. API keys are team-scoped, so workspace routes
 * are session-only until service accounts arrive.
 */
export async function authenticateWorkspaceRequest(
  _request: NextRequest,
  workspaceId: string,
  minRole: Role = "MEMBER",
): Promise<WorkspaceAuth> {
  const session = await auth();

  if (!session?.user?.id) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId: session.user.id } },
    include: { workspace: { select: { id: true, name: true, slug: true } } },
  });

  if (!membership) {
    // 404-style: don't reveal that a workspace exists to outsiders.
    throw new AuthError("Workspace not found", "NOT_FOUND", 404);
  }
  assertRole(membership.role, minRole);

  return {
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
    },
    role: membership.role,
    workspace: membership.workspace,
  };
}
