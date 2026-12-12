/**
 * app/api/workspaces/[workspaceId]/portfolio/initiatives
 *
 * POST — Create a workspace cross-team initiative
 *
 * PATCH — Update a workspace initiative (?id=)
 *
 * DELETE — Delete a workspace initiative (?id=)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createWorkspaceInitiative,
  deleteWorkspaceInitiative,
  updateWorkspaceInitiative,
} from "@/lib/services/portfolio";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const initiative = await createWorkspaceInitiative(
      workspaceId,
      actor.user.id,
      actor.role,
      await request.json(),
    );

    return Response.json(initiative, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const body = (await request.json()) as { id?: string } & Record<
      string,
      unknown
    >;

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    const { id, ...input } = body;
    const initiative = await updateWorkspaceInitiative(
      workspaceId,
      id,
      actor.user.id,
      actor.role,
      input,
    );

    return Response.json(initiative);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const id = request.nextUrl.searchParams.get("id");

    if (!id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    await deleteWorkspaceInitiative(workspaceId, id, actor.user.id, actor.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
