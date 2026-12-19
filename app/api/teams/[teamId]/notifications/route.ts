/**
 * app/api/teams/[teamId]/notifications
 *
 * GET — The caller's inbox (unread state, snooze)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as notifications from "@/lib/services/notifications";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const authResult = await authenticateRequest(request, teamId);
    const items = await notifications.listInbox(
      authResult.user.id!,
      teamId,
      authResult.role,
    );

    return Response.json({ notifications: items });
  } catch (error) {
    return jsonError(error);
  }
}
