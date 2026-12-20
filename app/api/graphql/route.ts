import type { Role } from "@/lib/generated/prisma/client";
import { NextRequest } from "next/server";

import { POST as teamGraphql } from "../teams/[teamId]/graphql/route";

import { executeLinear } from "@/lib/graphql/linear/execute";
import {
  LINEAR_RATE_WINDOW_SECONDS,
  linearLimits,
  linearTooManyRequests,
  rateLimitShared,
} from "@/lib/rate-limit";
import { shouldTouchApiKey } from "@/lib/api-key-usage";
import {
  authenticateWorkspaceKey,
  workspacePrefix,
} from "@/lib/services/workspace-api-keys";
import { resolveServiceAccountToken } from "@/lib/services/service-accounts";
import { rememberCredential } from "@/lib/services/effective-access";
import type { WorkspacePrincipal } from "@/lib/services/workspace-access";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { sha256 } from "@/lib/utils";

/**
 * The Linear workspace endpoint. A workspace key (`vwk_`), a service account (`vksa_`), a team
 * key or OAuth token (`verk_`) — raw in the `Authorization` header, as Linear's SDK sends it,
 * or as a Bearer — or a signed-in session reaches the Linear-shaped schema. Existing team
 * credentials stay confined to one team; `x-verk-schema: verk` (or the kill switch) serves Verk's
 * own schema instead. Authorization is resolved again on every request from the credential and
 * its user's current memberships, and every credential has its own request budget.
 */
export async function POST(request: NextRequest) {
  try {
    const header = request.headers.get("authorization");
    const native =
      request.headers.get("x-verk-schema") === "verk" ||
      process.env.VERK_LINEAR_GRAPHQL === "0";
    const raw = header?.replace(/^Bearer\s+/i, "").trim();

    if (raw?.startsWith(workspacePrefix)) {
      if (native)
        throw new AuthError(
          "Use a team credential for the native schema",
          "FORBIDDEN",
          403,
        );
      const key = await authenticateWorkspaceKey(raw);
      const principal: WorkspacePrincipal = {
        userId: key.userId,
        workspaceId: key.workspaceId,
        readOnly: key.readOnly,
        ...(key.roleCap ? { roleCap: key.roleCap as Role } : {}),
        ...(key.teamIds ? { teamIds: key.teamIds } : {}),
      };

      return await linear(request, `vwk:${key.keyId}`, principal);
    }
    if (raw?.startsWith("vksa_")) {
      if (native)
        throw new AuthError(
          "Use a team credential for the native schema",
          "FORBIDDEN",
          403,
        );
      const account = await resolveServiceAccountToken(raw);

      if (!account) throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
      if (shouldTouchApiKey(account.lastUsedAt)) {
        await prisma.serviceAccount.updateMany({
          where: { id: account.id, revokedAt: null },
          data: { lastUsedAt: new Date() },
        });
      }
      // A service account acts in its own right: the policy resolves its grants from its
      // allow-list and its creator's standing, never above its own role, and never writes
      // unless it was given `issues:write`.
      const write = account.scopes.includes("issues:write");
      const roleCap = write ? account.role : "GUEST";
      const teamIds = account.allowedTeamIds.length
        ? account.allowedTeamIds
        : undefined;

      rememberCredential({
        userId: account.createdById,
        roleCap,
        serviceAccountId: account.id,
        teamIds,
      });

      return await linear(request, `vksa:${account.id}`, {
        userId: account.createdById,
        workspaceId: account.workspaceId,
        readOnly: !write,
        roleCap,
        serviceAccountId: account.id,
        ...(teamIds ? { teamIds } : {}),
      });
    }
    if (header && !raw?.startsWith("verk_"))
      throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
    if (raw && header !== "Bearer " + raw) {
      const headers = new Headers(request.headers);

      headers.set("authorization", "Bearer " + raw);
      request = new NextRequest(request, { headers });
    }
    let teamId: string | undefined;
    let credential: string;

    if (raw) {
      const token = raw;

      if (!token.startsWith("verk_")) {
        throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
      }
      const key = await prisma.apiKey.findFirst({
        where: {
          prefix: token.slice(0, 12),
          keyHash: await sha256(token),
          revokedAt: null,
        },
        select: { id: true, teamId: true },
      });

      teamId = key?.teamId;
      if (!teamId) throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
      credential = key?.id ? `verk:${key.id}` : "verk:unknown";
    } else {
      const session = await auth();

      if (!session?.user?.id) {
        throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
      }
      const named = request.headers.get("x-verk-team");
      const membership = await prisma.membership.findFirst({
        where: {
          userId: session.user.id,
          ...(named ? { team: { OR: [{ id: named }, { slug: named }] } } : {}),
        },
        orderBy: { createdAt: "asc" },
        select: { teamId: true },
      });

      teamId = membership?.teamId;
      if (!teamId) {
        throw new AuthError("Not a team member", "FORBIDDEN", 403);
      }
      credential = `session:${session.user.id}`;
    }

    if (native)
      return teamGraphql(request, { params: Promise.resolve({ teamId }) });
    const identity = await authenticateRequest(request, teamId, "GUEST");

    return await linear(request, credential, {
      userId: identity.user.id!,
      workspaceId: identity.team.workspaceId,
      readOnly: identity.type === "apiKey" && identity.role === "GUEST",
      ...(identity.type === "apiKey" ? { teamId, roleCap: identity.role } : {}),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** The address and credential budgets of this endpoint, then the operation itself. */
async function linear(
  request: NextRequest,
  credential: string,
  principal: WorkspacePrincipal,
) {
  const limits = linearLimits();
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const window = LINEAR_RATE_WINDOW_SECONDS * 1000;
  const [address, budget] = await Promise.all([
    rateLimitShared(`linear:ip:${ip}`, limits.perIp, window),
    rateLimitShared(
      `linear:credential:${credential}`,
      limits.perCredential,
      window,
    ),
  ]);

  if (!address.ok || !budget.ok) return linearTooManyRequests();

  return executeLinear(request, principal);
}
