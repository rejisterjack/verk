import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";
import {
  explainDocumentAccess,
  knowledgePrincipalFromRequest,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/**
 * Why does a subject have access to this page? Everyone sees their own explanation;
 * MANAGE holders may pass `?userId=` to preview any workspace member (grant pickers do).
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const caller = await knowledgePrincipalFromRequest(request, workspaceId);
    const requested = new URL(request.url).searchParams.get("userId");
    let principal = caller;

    if (requested && (caller.type !== "user" || caller.userId !== requested)) {
      // Previewing someone else requires MANAGE on the page.
      const { requireDocumentCapability } =
        await import("@/lib/services/knowledge-policy");

      await requireDocumentCapability(pageId, caller, "MANAGE");
      principal = { type: "user", userId: requested };
    }
    const explanation = await explainDocumentAccess(pageId, principal);

    // Resolve subject labels so the preview reads "Alice" instead of an id.
    const subjectIds = [
      ...new Set(
        explanation.sources
          .filter((s) => s.subjectType === "USER" && s.subjectId)
          .map((s) => s.subjectId!),
      ),
    ];
    const [users, page] = await Promise.all([
      subjectIds.length
        ? prisma.user.findMany({
            where: { id: { in: subjectIds } },
            select: { id: true, name: true, email: true },
          })
        : [],
      prisma.document.findUnique({
        where: { id: pageId },
        select: { inheritAccess: true },
      }),
    ]);
    const userById = new Map(users.map((u) => [u.id, u]));

    return Response.json({
      inheritAccess: page?.inheritAccess ?? true,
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
