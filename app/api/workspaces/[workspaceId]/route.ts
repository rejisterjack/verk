import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";
import { visibleWorkspaceTeams } from "@/lib/services/workspaces";

/**
 * One workspace with the teams the caller may see: teams they belong to plus the
 * non-private ones. A workspace admin without a team membership sees its name in this
 * list but no content — team content stays behind team membership everywhere.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const teams = await visibleWorkspaceTeams(workspaceId, auth.user.id);

    return Response.json({ ...auth.workspace, role: auth.role, teams });
  } catch (error) {
    return jsonError(error);
  }
}
