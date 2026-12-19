import { NextRequest } from "next/server";

import { POST as teamGraphql } from "../teams/[teamId]/graphql/route";

import { executeLinear } from "@/lib/graphql/linear/execute";
import {
  authenticateWorkspaceKey,
  workspacePrefix,
} from "@/lib/services/workspace-api-keys";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { sha256 } from "@/lib/utils";

/** Linear workspace endpoint. Existing team credentials stay confined to one team. */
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

      return await executeLinear(request, await authenticateWorkspaceKey(raw));
    }
    if (header && !raw?.startsWith("verk_"))
      throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
    if (raw && header !== "Bearer " + raw) {
      const headers = new Headers(request.headers);

      headers.set("authorization", "Bearer " + raw);
      request = new NextRequest(request, { headers });
    }
    let teamId: string | undefined;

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
        select: { teamId: true },
      });

      teamId = key?.teamId;
      if (!teamId) throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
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
    }

    if (native)
      return teamGraphql(request, { params: Promise.resolve({ teamId }) });
    const identity = await authenticateRequest(request, teamId, "GUEST");

    return await executeLinear(request, {
      userId: identity.user.id!,
      workspaceId: identity.team.workspaceId,
      readOnly: identity.type === "apiKey" && identity.role === "GUEST",
      ...(identity.type === "apiKey" ? { teamId, roleCap: identity.role } : {}),
    });
  } catch (error) {
    return jsonError(error);
  }
}
