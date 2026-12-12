/**
 * app/api/workspaces/[workspaceId]/proposals/[proposalId]
 *
 * PATCH — Approve or reject a proposal (per the workspace approval policy)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { reviewChangeProposal } from "@/lib/services/change-proposals";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

export async function PATCH(
  request: NextRequest,
  context: {
    params: Promise<{ workspaceId: string; proposalId: string }>;
  },
) {
  try {
    const { workspaceId, proposalId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const body = (await request.json()) as { decision?: unknown };

    if (body.decision !== "approve" && body.decision !== "reject") {
      return Response.json(
        { error: "decision must be approve or reject" },
        { status: 400 },
      );
    }

    return Response.json(
      await reviewChangeProposal({
        workspaceId,
        proposalId,
        reviewerId: actor.user.id,
        reviewerRole: actor.role,
        decision: body.decision,
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
