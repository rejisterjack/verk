import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import { resolvePageComment } from "@/lib/services/knowledge-governance";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";

type Context = {
  params: Promise<{ workspaceId: string; pageId: string; commentId: string }>;
};

/** Resolve or reopen a comment thread. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId, commentId } = await context.params;

    if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
      throw new AuthError(
        "Service accounts change knowledge through proposals",
        "PROPOSAL_REQUIRED",
        403,
      );
    }
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json().catch(() => ({}))) as {
      reopen?: boolean;
    };
    const comment = await resolvePageComment(
      principal.userId,
      principal,
      commentId,
      body.reopen === true,
    );

    return Response.json({ id: comment.id, resolvedAt: comment.resolvedAt });
  } catch (error) {
    return jsonError(error);
  }
}
