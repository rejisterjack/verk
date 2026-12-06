import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createKnowledgeSpace,
  listKnowledgeSpaces,
} from "@/lib/services/knowledge-spaces";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/** Spaces in the workspace, filtered to what the caller can access. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const spaces = await listKnowledgeSpaces(workspaceId, principal);

    return Response.json({ spaces });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a space (workspace admins only). */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as Record<string, unknown>;
    const space = await createKnowledgeSpace(
      workspaceId,
      principal,
      auth.role,
      {
        name: String(body.name ?? ""),
        slug: body.slug ? String(body.slug) : undefined,
        description:
          body.description !== undefined ? String(body.description) : undefined,
        visibility:
          body.visibility === "RESTRICTED" ? "RESTRICTED" : "WORKSPACE",
        defaultCapability:
          body.defaultCapability === "COMMENT" ||
          body.defaultCapability === "EDIT" ||
          body.defaultCapability === "MANAGE"
            ? body.defaultCapability
            : "VIEW",
        teamId:
          typeof body.teamId === "string" && body.teamId.length
            ? body.teamId
            : null,
        reviewIntervalDays:
          typeof body.reviewIntervalDays === "number"
            ? body.reviewIntervalDays
            : null,
      },
    );

    return Response.json(space, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
