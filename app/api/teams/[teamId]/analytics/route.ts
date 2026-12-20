import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { teamAnalytics } from "@/lib/services/analytics";

/**
 * `GET ?days=30` — WIP, throughput, cycle time, aging, SLA (from the daily snapshots),
 * plus live project risk, dependency health, capacity and a velocity-based forecast.
 * Members and above.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId);
    const url = new URL(request.url);
    const days = Number(url.searchParams.get("days")) || 30;

    return Response.json(
      await teamAnalytics(teamId, { days, userId: auth.user.id }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
