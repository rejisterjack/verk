import type { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  deleteCycle,
  getCycle,
  updateCycle,
} from "@/lib/services/cycles";

type Context = { params: Promise<{ teamId: string; cycleId: string }> };

/**
 * app/api/teams/[teamId]/cycles/[cycleId]
 *
 * GET — The cycle with its issues
 *
 * PATCH — Edit a cycle (members and above); `isActive` starts it today when it is still ahead
 *
 * DELETE — Delete a cycle; its issues are kept (admin)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;

    await authenticateRequest(request, teamId);
    const cycle = await getCycle(teamId, cycleId);

    return cycle
      ? Response.json(cycle)
      : Response.json({ error: "Cycle not found" }, { status: 404 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();

    return Response.json(await updateCycle(teamId, cycleId, body, auth.role));
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");

    await deleteCycle(teamId, cycleId, auth.role);

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
