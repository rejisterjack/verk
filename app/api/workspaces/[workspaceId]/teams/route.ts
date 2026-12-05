import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createTeamInWorkspace,
  visibleWorkspaceTeams,
} from "@/lib/services/workspaces";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/**
 * Teams the caller may see, and — for workspace admins — team creation. The creator
 * becomes the team's OWNER; other workspace admins gain nothing in the new team
 * until someone adds them.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const teams = await visibleWorkspaceTeams(workspaceId, auth.user.id);

    return Response.json({ teams });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId, "ADMIN");
    const body = (await request.json()) as { name?: string };
    const name = String(body.name ?? "").trim();

    if (!name) {
      return Response.json({ error: "name required" }, { status: 400 });
    }
    const team = await createTeamInWorkspace(workspaceId, name);

    return Response.json(
      { id: team.id, name: team.name, slug: team.slug },
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
