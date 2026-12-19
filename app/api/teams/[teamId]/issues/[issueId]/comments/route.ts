/**
 * app/api/teams/[teamId]/issues/[issueId]/comments
 *
 * GET — The issue's discussion
 *
 * POST — Post a comment
 *
 * DELETE — Delete a comment (author or admin)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as commentsService from "@/lib/services/comments";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "GUEST");
    const comments = await commentsService.listComments(
      teamId,
      issueId,
      actor.user.id!,
      actor.role,
    );

    return Response.json({ comments });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;
    const authResult = await authenticateRequest(request, teamId, "GUEST");
    const body = await request.json();
    const comment = await commentsService.addComment(
      teamId,
      issueId,
      authResult.user.id!,
      body,
      authResult.role,
    );

    return Response.json(comment, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;
    const actor = await authenticateRequest(request, teamId, "GUEST");
    const body = await request.json().catch(() => null);
    if (typeof body?.commentId !== "string")
      return Response.json({ error: "Comment id required" }, { status: 400 });
    const comment = await commentsService.changeComment(
      teamId,
      body.commentId,
      actor.user.id!,
      actor.role,
      body,
      issueId,
    );
    return Response.json({ id: comment.id, updatedAt: comment.updatedAt });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;
    const authResult = await authenticateRequest(request, teamId, "GUEST");
    const body = (await request.json()) as { commentId?: string };

    if (!body.commentId) {
      return Response.json({ error: "commentId required" }, { status: 400 });
    }
    await commentsService.deleteComment(
      teamId,
      body.commentId,
      authResult.user.id!,
      authResult.role,
      issueId,
    );

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
