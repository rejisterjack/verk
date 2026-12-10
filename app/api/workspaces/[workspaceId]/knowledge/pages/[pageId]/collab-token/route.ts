import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { sealCollabToken } from "@/lib/collab-token";
import { realtimeCollaborationEnabled } from "@/lib/feature-flags";
import { rateLimitShared } from "@/lib/rate-limit";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/**
 * Short-lived collaboration credential for one page. EDIT is required — read-only
 * viewers never join the socket. Absent when realtime collaboration is off, so the
 * client falls back to the standard autosave/conflict workflow.
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    if (!realtimeCollaborationEnabled()) {
      return Response.json(
        { error: "Realtime collaboration is disabled" },
        { status: 404 },
      );
    }
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const { requireDocumentCapability } =
      await import("@/lib/services/knowledge-policy");

    await requireDocumentCapability(pageId, principal, "EDIT");

    const tokenLimit = await rateLimitShared(
      `collab:token:${principal.userId}`,
      30,
      60_000,
    );

    if (!tokenLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }

    return Response.json({
      token: sealCollabToken(pageId, principal.userId),
      url: process.env.NEXT_PUBLIC_VERK_COLLABORATION_URL ?? null,
    });
  } catch (error) {
    return jsonError(error);
  }
}
