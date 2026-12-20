import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { pauseCycle } from "@/lib/services/cycles";
type Context = { params: Promise<{ teamId: string; cycleId: string }> };

/**
 * app/api/teams/[teamId]/cycles/[cycleId]/pause
 *
 * POST — Pause the active cycle (members and above); the schedule leaves it alone until it resumes.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");

    return Response.json(await pauseCycle(teamId, cycleId, auth.role));
  } catch (error) {
    return jsonError(error);
  }
}
