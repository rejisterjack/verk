import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { phasesEnabled } from "@/lib/feature-flags";
import { projectPhaseAnalytics } from "@/lib/services/phases";

type Context = { params: Promise<{ teamId: string; projectId: string }> };

/** Phase analytics: scope, overdue, readiness, approvals, drift, and milestones. */
export async function GET(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) {
      return Response.json({ error: "Phases are disabled" }, { status: 404 });
    }
    const { teamId, projectId } = await context.params;

    await authenticateRequest(request, teamId, "GUEST");

    return Response.json({
      analytics: await projectPhaseAnalytics(projectId, teamId),
    });
  } catch (error) {
    return jsonError(error);
  }
}
