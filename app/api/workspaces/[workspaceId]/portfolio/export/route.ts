/**
 * app/api/workspaces/[workspaceId]/portfolio/export
 *
 * GET — The portfolio as a download
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { workspacePortfolio } from "@/lib/services/portfolio";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(request, workspaceId);
    const portfolio = await workspacePortfolio(workspaceId, actor.user.id);
    const lines = [
      JSON.stringify({
        type: "portfolio",
        schemaVersion: 1,
        workspace: actor.workspace,
        exportedAt: new Date().toISOString(),
        totals: portfolio.totals,
      }),
      ...portfolio.workspaceInitiatives.map((initiative) =>
        JSON.stringify({ type: "workspaceInitiative", ...initiative }),
      ),
      ...portfolio.teams.map((team) =>
        JSON.stringify({ type: "team", ...team }),
      ),
    ];
    const stamp = new Date().toISOString().slice(0, 10);

    return new Response(lines.join("\n"), {
      headers: {
        "Cache-Control": "no-store",
        "Content-Disposition": `attachment; filename="${actor.workspace.slug}-portfolio-${stamp}.ndjson"`,
        "Content-Type": "application/x-ndjson; charset=utf-8",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
