import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { deleteTemplate } from "@/lib/services/page-templates";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

type Context = {
  params: Promise<{ workspaceId: string; templateId: string }>;
};

/** DELETE /api/workspaces/{workspaceId}/page-templates/{templateId} — the author or a workspace admin. */
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, templateId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);

    await deleteTemplate(workspaceId, templateId, auth.user.id!, auth.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
