import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { rateLimitShared } from "@/lib/rate-limit";
import { exportPageMarkdown } from "@/lib/services/knowledge-export";
import {
  knowledgePrincipalFromRequest,
  requireDocumentCapability,
} from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/**
 * Single-page Markdown download (the "export selected pages" path for one page).
 * VIEW on the page is enough; the file carries the same frontmatter as space
 * bundles so it re-imports cleanly.
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    await requireDocumentCapability(pageId, principal, "VIEW");

    const subject =
      principal.type === "user"
        ? principal.userId
        : principal.type === "serviceAccount"
          ? principal.serviceAccountId
          : "anonymous";
    const exportLimit = await rateLimitShared(
      `knowledge:export:${subject}`,
      10,
      60 * 60_000,
    );

    if (!exportLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    const file = await exportPageMarkdown(pageId);

    // Audited export: ids only — never content.
    const { noteKnowledgeEvent } =
      await import("@/lib/services/knowledge-events");
    const { prisma } = await import("@/lib/db");
    const anchorTeam = await prisma.team.findFirst({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (anchorTeam) {
      await noteKnowledgeEvent({
        teamId: anchorTeam.id,
        userId: principal.type === "user" ? principal.userId : "",
        type: "knowledge.export.taken",
        pageId,
        payload: { single: true },
      });
    }

    return new Response(file.markdown, {
      headers: {
        "content-type": "text/markdown; charset=utf-8",
        "content-disposition": `attachment; filename="${file.filename}"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
