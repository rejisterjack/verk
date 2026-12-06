import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  getKnowledgePage,
  requirePageInWorkspace,
} from "@/lib/services/knowledge-pages";
import { knowledgePrincipalFromRequest } from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/** The page's revisions, newest first (what agents and history compare against). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);
    const detail = await getKnowledgePage(pageId, principal);

    return Response.json({ revisions: detail.revisions });
  } catch (error) {
    return jsonError(error);
  }
}
