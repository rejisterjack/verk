/**
 * app/api/teams/[teamId]/issues/[issueId]/relations/[relationId]
 *
 * DELETE — Remove a relation
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as relationsService from "@/lib/services/relations";

export async function DELETE(
  request: NextRequest,
  context: {
    params: Promise<{ teamId: string; issueId: string; relationId: string }>;
  },
) {
  try {
    const { teamId, relationId } = await context.params;

    await authenticateRequest(request, teamId);
    await relationsService.removeRelation(teamId, relationId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
