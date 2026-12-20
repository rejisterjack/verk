import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { resumeCycle } from "@/lib/services/cycles";
type Context = { params: Promise<{ teamId: string; cycleId: string }> };

/**
 * app/api/teams/[teamId]/cycles/[cycleId]/resume
 *
 * POST — Resume a paused cycle; its end date moves out by the pause (members and above).
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");

    return Response.json(await resumeCycle(teamId, cycleId, auth.role));
  } catch (error) {
    return jsonError(error);
  }
}
