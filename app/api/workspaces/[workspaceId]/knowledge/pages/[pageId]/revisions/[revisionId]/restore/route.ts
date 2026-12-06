import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  requirePageInWorkspace,
  restoreKnowledgePageRevision,
} from "@/lib/services/knowledge-pages";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";

type Context = {
  params: Promise<{ workspaceId: string; pageId: string; revisionId: string }>;
};

/** Restore a revision as a new RESTORE revision (history stays append-only). */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId, revisionId } = await context.params;

    if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
      throw new AuthError(
        "Service accounts change knowledge through proposals",
        "PROPOSAL_REQUIRED",
        403,
      );
    }
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const page = await restoreKnowledgePageRevision(
      principal.userId,
      principal,
      pageId,
      revisionId,
    );

    return Response.json({
      id: page.id,
      title: page.title,
      body: page.body,
      revision: page.revision,
      updatedAt: page.updatedAt,
    });
  } catch (error) {
    return jsonError(error);
  }
}
