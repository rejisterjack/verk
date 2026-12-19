/**
 * app/api/teams/[teamId]/cycles
 *
 * GET — The team's cycles
 *
 * POST — Create a cycle (members and above)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { archivedPlanningRecords } from "@/lib/services/planning-archive";
import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as cyclesService from "@/lib/services/cycles";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    if (request.nextUrl.searchParams.get("archived") === "1") {
      const actor = await authenticateRequest(request, teamId, "MEMBER");
      return Response.json({
        cycles: await archivedPlanningRecords(teamId, "cycle", actor.role),
      });
    }

    await authenticateRequest(request, teamId);
    const cycles = await cyclesService.listCycles(teamId);

    return Response.json({ cycles });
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
    const authResult = await authenticateRequest(request, teamId);
    const body = await request.json();
    const cycle = await cyclesService.createCycle(
      teamId,
      body,
      authResult.role,
    );

    return Response.json(cycle, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
