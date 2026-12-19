/**
 * app/api/teams/[teamId]/issues/[issueId]/relations
 *
 * GET — The issue's relations
 *
 * POST — Link two issues (loops and self-relations rejected; DUPLICATE cancels the duplicate and moves its watchers)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as relationsService from "@/lib/services/relations";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");
    const relations = await relationsService.listRelations(teamId, issueId, {
      userId: auth.user.id!,
      role: auth.role,
      session: auth.type === "session",
    });

    return Response.json({ relations });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId);
    const body = await request.json();
    const relation = await relationsService.addRelation(
      teamId,
      issueId,
      body,
      auth.user.id!,
      undefined,
      { role: auth.role },
    );

    return Response.json(relation, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
