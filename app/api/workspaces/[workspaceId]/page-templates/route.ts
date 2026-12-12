import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { createTemplate, listTemplates } from "@/lib/services/page-templates";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

type Context = { params: Promise<{ workspaceId: string }> };

/**
 * GET /api/workspaces/{workspaceId}/page-templates
 * POST /api/workspaces/{workspaceId}/page-templates
 * The workspace's page templates: the built-in set first, then its own.
 * Any workspace member may read; any member may save one.
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId);

    return Response.json({ templates: await listTemplates(workspaceId) });
  } catch (error) {
    return jsonError(error);
  }
}

/** Body: `{ name, description?, markdown }`. Names are unique per workspace. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const body = (await request.json().catch(() => null)) as unknown;

    if (!body || typeof body !== "object") {
      return Response.json(
        { error: "name and markdown are required" },
        { status: 400 },
      );
    }

    return Response.json(
      await createTemplate(workspaceId, auth.user.id!, body),
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
