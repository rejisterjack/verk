import { NextRequest } from "next/server";

import { Role } from "@/lib/generated/prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/http-error";
import { AuthError, assertRole } from "@/lib/rbac";
import { effectiveApiKeyRole } from "@/lib/roles";
import { sha256 } from "@/lib/utils";
import { shouldTouchApiKey } from "@/lib/api-key-usage";
import { rememberCredential } from "@/lib/services/effective-access";
import { getIssueById } from "@/lib/services/issues";

export { jsonError };

/**
 * The issue a caller may read, or the same 404 as for an issue that does not exist. A limited
 * guest's projects and a restricted issue's readers apply to every sub-route of an issue.
 */
export async function readableIssue(
  teamId: string,
  issueId: string,
  auth: { user: { id?: string }; role: Role },
) {
  const issue = await getIssueById(teamId, issueId, {
    userId: auth.user.id!,
    role: auth.role,
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  return issue;
}

export async function authenticateRequest(
  request: NextRequest,
  teamId: string,
  minRole: Role = "MEMBER",
) {
  const header = request.headers.get("authorization");

  if (header?.startsWith("Bearer ")) {
    const token = header.slice("Bearer ".length).trim();

    if (!token.startsWith("verk_")) {
      throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
    }
    const prefix = token.slice(0, 12);
    const keyHash = await sha256(token);
    const apiKey = await prisma.apiKey.findFirst({
      where: {
        prefix,
        keyHash,
        teamId,
        revokedAt: null,
        // A token the OAuth server issued stops at its expiry; a hand-made key has none.
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      include: {
        team: true,
        createdBy: {
          include: {
            memberships: {
              where: { teamId },
              select: { role: true, guestProjectIds: true },
              take: 1,
            },
          },
        },
      },
    });

    if (!apiKey || apiKey.createdBy.disabled) {
      throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
    }
    // The key's role, capped by its creator's CURRENT team role. A creator who
    // was demoted or removed immediately weakens or kills their keys.
    // Production gets the current membership in the same database round trip as the key.
    // The fallback keeps narrow service test doubles safe; generated production rows include it.
    const includedMemberships = apiKey.createdBy.memberships as
      Array<{ role: Role; guestProjectIds: string[] }> | undefined;
    const membership = includedMemberships
      ? (includedMemberships[0] ?? null)
      : await prisma.membership.findUnique({
          where: {
            userId_teamId: {
              userId: apiKey.createdById,
              teamId: apiKey.teamId,
            },
          },
          select: { role: true, guestProjectIds: true },
        });
    const role = effectiveApiKeyRole(apiKey.role, membership?.role);

    if (!role) {
      throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
    }
    assertRole(role, minRole);
    // Every scope this request resolves is capped by the key's role, wherever it is read.
    rememberCredential({
      userId: apiKey.createdBy.id,
      roleCap: role,
      teamIds: [teamId],
    });
    if (shouldTouchApiKey(apiKey.lastUsedAt)) {
      await prisma.apiKey.update({
        where: { id: apiKey.id },
        data: { lastUsedAt: new Date() },
      });
    }

    return {
      type: "apiKey" as const,
      user: {
        id: apiKey.createdBy.id,
        name: apiKey.createdBy.name,
        email: apiKey.createdBy.email,
        image: apiKey.createdBy.image,
      },
      team: apiKey.team,
      role,
      guestProjectIds: membership?.guestProjectIds ?? [],
    };
  }

  const session = await auth();

  if (!session?.user?.id) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }
  const membership = await prisma.membership.findUnique({
    where: { userId_teamId: { userId: session.user.id, teamId } },
    include: { team: true },
  });

  if (!membership) {
    throw new AuthError("Not a team member", "FORBIDDEN", 403);
  }
  assertRole(membership.role, minRole);
  rememberCredential({ userId: session.user.id });

  return {
    type: "session" as const,
    user: session.user,
    team: membership.team,
    role: membership.role,
    guestProjectIds: membership.guestProjectIds,
  };
}
