import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { setReaction, toggleReaction } from "@/lib/services/surface";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;
    const authResult = await authenticateRequest(request, teamId, "GUEST");
    const body = (await request.json()) as {
      commentId?: string;
      emoji?: string;
      /** Desired state. Absent = toggle (the live UI); present = idempotent (offline). */
      active?: boolean;
    };

    if (!body.commentId || !body.emoji) {
      return Response.json(
        { error: "commentId and emoji required" },
        { status: 400 },
      );
    }
    const result =
      body.active === undefined
        ? await toggleReaction(
            teamId,
            body.commentId,
            authResult.user.id!,
            body.emoji,
            issueId,
            authResult.role,
          )
        : await setReaction(
            teamId,
            body.commentId,
            authResult.user.id!,
            body.emoji,
            body.active,
            issueId,
            authResult.role,
          );

    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
