import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { workspacePortfolio } from "@/lib/services/portfolio";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/**
 * The workspace portfolio: per-team rollups (WIP, throughput, cycle time, SLA, capacity,
 * late projects, initiatives with key results) for the teams the caller may see, plus
 * workspace-scoped cross-team initiatives. Aggregates only — no issue content, and team
 * permissions are never widened.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const portfolio = await workspacePortfolio(workspaceId, auth.user.id);

    return Response.json({ ...auth.workspace, ...portfolio });
  } catch (error) {
    return jsonError(error);
  }
}
