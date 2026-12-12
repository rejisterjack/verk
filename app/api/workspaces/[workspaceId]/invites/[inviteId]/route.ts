/**
 * app/api/workspaces/[workspaceId]/invites/[inviteId]
 *
 * DELETE — Revoke an invite (ADMIN)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { revokeWorkspaceInvite } from "@/lib/services/workspaces";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string; inviteId: string }> },
) {
  try {
    const { workspaceId, inviteId } = await context.params;
    const auth = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );

    await revokeWorkspaceInvite(workspaceId, inviteId, auth.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
