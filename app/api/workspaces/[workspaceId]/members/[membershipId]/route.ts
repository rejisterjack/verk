import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  removeWorkspaceMember,
  updateWorkspaceMemberRole,
} from "@/lib/services/workspaces";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/**
 * Change one member's workspace role. ADMIN for ordinary changes; anything that
 * touches the OWNER role (granting it or taking it away) needs an OWNER, and the last
 * OWNER can never be demoted.
 */
export async function PATCH(
  request: NextRequest,
  context: {
    params: Promise<{ workspaceId: string; membershipId: string }>;
  },
) {
  try {
    const { workspaceId, membershipId } = await context.params;
    const auth = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const body = (await request.json()) as { role?: string };

    if (!body.role) {
      return Response.json({ error: "role required" }, { status: 400 });
    }
    const membership = await updateWorkspaceMemberRole(
      workspaceId,
      membershipId,
      { role: body.role },
      auth.role,
    );

    return Response.json({
      id: membership.id,
      role: membership.role,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: {
    params: Promise<{ workspaceId: string; membershipId: string }>;
  },
) {
  try {
    const { workspaceId, membershipId } = await context.params;
    const auth = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );

    await removeWorkspaceMember(workspaceId, membershipId, auth.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
