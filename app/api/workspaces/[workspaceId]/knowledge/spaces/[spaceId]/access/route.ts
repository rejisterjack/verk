import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  explainSpaceAccess,
  knowledgePrincipalFromRequest,
  requireSpaceCapability,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

/** Why does a subject have access to this space? `?userId=` previews need MANAGE. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const space = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, workspaceId },
      select: { id: true },
    });

    if (!space) {
      return Response.json({ error: "Space not found" }, { status: 404 });
    }
    const caller = await knowledgePrincipalFromRequest(request, workspaceId);
    const requested = new URL(request.url).searchParams.get("userId");
    let principal = caller;

    if (requested && (caller.type !== "user" || caller.userId !== requested)) {
      await requireSpaceCapability(
        spaceId,
        caller,
        "MANAGE",
        "Space not found",
      );
      principal = { type: "user", userId: requested };
    }
    const explanation = await explainSpaceAccess(spaceId, principal);
    const subjectIds = [
      ...new Set(
        explanation.sources
          .filter((s) => s.subjectType === "USER" && s.subjectId)
          .map((s) => s.subjectId!),
      ),
    ];
    const users = subjectIds.length
      ? await prisma.user.findMany({
          where: { id: { in: subjectIds } },
          select: { id: true, name: true, email: true },
        })
      : [];
    const userById = new Map(users.map((u) => [u.id, u]));

    return Response.json({
      capability: explanation.access.capability,
      via: explanation.access.via,
      guestScoped: explanation.access.guestScoped,
      sources: explanation.sources.map((source) => ({
        ...source,
        expiresAt: source.expiresAt
          ? new Date(source.expiresAt).toISOString()
          : null,
        subjectLabel:
          source.subjectType === "USER"
            ? (userById.get(source.subjectId ?? "")?.name ??
              userById.get(source.subjectId ?? "")?.email ??
              null)
            : null,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
