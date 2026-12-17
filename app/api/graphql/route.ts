import { NextRequest } from "next/server";

import { POST as teamGraphql } from "../teams/[teamId]/graphql/route";

import { jsonError } from "@/lib/api-auth";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { sha256 } from "@/lib/utils";

/**
 * The workspace-level endpoint Linear clients expect: one URL, the team comes from the
 * credential. An API key belongs to one team, so the key decides. A signed-in session names its
 * team in `x-verk-team` (an id or a slug) and falls back to the user's first team. Everything
 * after that is the per-team endpoint, so the schema, the roles and the gating are the same.
 */
export async function POST(request: NextRequest) {
  try {
    const header = request.headers.get("authorization");
    let teamId: string | undefined;

    if (header?.startsWith("Bearer ")) {
      const token = header.slice("Bearer ".length).trim();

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

    return teamGraphql(request, { params: Promise.resolve({ teamId }) });
  } catch (error) {
    return jsonError(error);
  }
}
