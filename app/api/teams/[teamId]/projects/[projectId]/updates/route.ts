/**
 * app/api/teams/[teamId]/projects/[projectId]/updates
 *
 * GET — The project's status updates
 *
 * POST — Post a project update
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  addProjectUpdate,
  changeProjectUpdate,
  listProjectUpdates,
} from "@/lib/services/surface";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; projectId: string }> },
) {
  try {
    const { teamId, projectId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");
    if (
      auth.role === "GUEST" &&
      auth.guestProjectIds.length &&
      !auth.guestProjectIds.includes(projectId)
    )
      return Response.json({ error: "Project not found" }, { status: 404 });

    return Response.json({
      updates: await listProjectUpdates(
        teamId,
        projectId,
        auth.role !== "GUEST" &&
          request.nextUrl.searchParams.get("includeArchived") === "true",
      ),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; projectId: string }> },
) {
  try {
    const { teamId, projectId } = await context.params;
    const authResult = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();
    const update = await addProjectUpdate(
      teamId,
      projectId,
      authResult.user.id!,
      body,
    );

    return Response.json(update, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; projectId: string }> },
) {
  try {
    const { teamId, projectId } = await context.params;
    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json().catch(() => null);
    if (typeof body?.id !== "string")
      return Response.json({ error: "Update id required" }, { status: 400 });
    return Response.json(
      await changeProjectUpdate(
        teamId,
        projectId,
        body.id,
        actor.user.id!,
        actor.role,
        body,
      ),
    );
  } catch (error) {
    return jsonError(error);
  }
}
