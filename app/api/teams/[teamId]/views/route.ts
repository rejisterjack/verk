/**
 * app/api/teams/[teamId]/views
 *
 * GET — Saved views (layout + filter)
 *
 * POST — Save a view (members and above)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as viewsService from "@/lib/services/views";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "MEMBER");

    return Response.json({
      views: await viewsService.listViews(teamId, actor.user.id),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();
    const view = await viewsService.createView(teamId, body, actor.user.id!);

    return Response.json(view, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
