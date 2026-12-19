/**
 * app/api/teams/[teamId]/views/[viewId]
 *
 * PATCH — Rename, edit or pin a view
 *
 * DELETE — Delete a view
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as viewsService from "@/lib/services/views";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; viewId: string }> },
) {
  try {
    const { teamId, viewId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();
    const view = await viewsService.updateView(
      teamId,
      viewId,
      body,
      actor.user.id!,
    );

    return Response.json(view);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; viewId: string }> },
) {
  try {
    const { teamId, viewId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "MEMBER");
    await viewsService.deleteView(teamId, viewId, actor.user.id!);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
