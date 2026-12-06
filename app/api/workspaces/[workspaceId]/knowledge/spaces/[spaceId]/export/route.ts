import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { exportSpaceMarkdown } from "@/lib/services/knowledge-export";
import { listSpacePages } from "@/lib/services/knowledge-pages";
import {
  knowledgePrincipalFromRequest,
  requireSpaceCapability,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

/** Deterministic Markdown ZIP of the pages the caller may view. */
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
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    await requireSpaceCapability(spaceId, principal, "VIEW");
    const visible = await listSpacePages(spaceId, principal);
    const zip = await exportSpaceMarkdown(
      spaceId,
      visible.map((page) => page.id),
    );

    // Audited export: ids only — never content. Anchored to the space's home team or
    // the workspace's first team.
    const anchor = await prisma.team.findFirst({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (anchor) {
      const { noteKnowledgeEvent } =
        await import("@/lib/services/knowledge-events");

      await noteKnowledgeEvent({
        teamId: anchor.id,
        userId: principal.type === "user" ? principal.userId : "",
        type: "knowledge.export.taken",
        spaceId,
        payload: { pages: visible.length },
      });
    }

    return new Response(Buffer.from(zip), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="knowledge-export.zip"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
