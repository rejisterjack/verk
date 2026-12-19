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

    const auth = await authenticateRequest(request, teamId);
    await releases.deleteRelease(teamId, releaseId, {
      userId: auth.user.id!,
      role: auth.role,
    });

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
type Context = { params: Promise<{ teamId: string; releaseId: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId, releaseId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    return Response.json(
      await releases.releaseDetail(teamId, releaseId, {
        userId: auth.user.id!,
        role: auth.role,
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { teamId, releaseId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    return Response.json(
      await releases.updateRelease(teamId, releaseId, await request.json(), {
        userId: auth.user.id!,
        role: auth.role,
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
