import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as releases from "@/lib/services/releases";

/**
 * Delete one release. Its issue links cascade with it; the issues themselves stay.
 * Restricted to members — a guest's key or session receives 403 here like everywhere else.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; releaseId: string }> },
) {
  try {
    const { teamId, releaseId } = await context.params;

    await authenticateRequest(request, teamId);
    await releases.deleteRelease(teamId, releaseId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
