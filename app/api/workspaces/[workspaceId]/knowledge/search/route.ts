import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { searchKnowledgePages } from "@/lib/services/knowledge-pages";
import { knowledgePrincipalFromRequest } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string }> };

/**
 * Permission-filtered knowledge search. ACL is applied before ranking/limiting, so
 * unauthorized pages never displace accessible results. Filters: q, spaceId, lifecycle,
 * ownerId, projectId, phaseId, updatedWithinDays.
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });

    if (!workspace) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);
    const params = new URL(request.url).searchParams;
    const days = Number.parseInt(params.get("updatedWithinDays") ?? "", 10);
    const results = await searchKnowledgePages(workspaceId, principal, {
      query: params.get("q") ?? undefined,
      spaceId: params.get("spaceId") ?? undefined,
      lifecycle: params.get("lifecycle") ?? undefined,
      ownerId: params.get("ownerId") ?? undefined,
      projectId: params.get("projectId") ?? undefined,
      phaseId: params.get("phaseId") ?? undefined,
      updatedWithinDays: Number.isFinite(days) ? days : undefined,
    });

    return Response.json({ results });
  } catch (error) {
    return jsonError(error);
  }
}
