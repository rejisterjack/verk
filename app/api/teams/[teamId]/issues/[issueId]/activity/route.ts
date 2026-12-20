/**
 * app/api/teams/[teamId]/issues/[issueId]/activity
 *
 * GET — The issue's activity timeline
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError, readableIssue } from "@/lib/api-auth";
import { listActivity } from "@/lib/services/surface";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");

    await readableIssue(teamId, issueId, auth);
    return Response.json({
      activity: await listActivity(teamId, issueId, {
        userId: auth.user.id!,
        role: auth.role,
      }),
    });
  } catch (error) {
    return jsonError(error);
  }
}
