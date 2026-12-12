/**
 * app/api/teams/[teamId]/issues/[issueId]/attachments
 *
 * GET — The issue's attachments
 *
 * POST — Upload (10 MB, 25 per issue; real bytes must match the type; guests cannot upload)
 *
 * DELETE — Delete (uploader or admin)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as attachmentsService from "@/lib/services/attachments";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    await authenticateRequest(request, teamId);
    const attachments = await attachmentsService.listAttachments(
      teamId,
      issueId,
    );

    return Response.json({ attachments });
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
    const authResult = await authenticateRequest(request, teamId);
    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return Response.json({ error: "file required" }, { status: 400 });
    }

    const attachment = await attachmentsService.createAttachment(
      teamId,
      issueId,
      authResult.user.id!,
      file,
      authResult.role,
    );

    return Response.json(attachment, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const authResult = await authenticateRequest(request, teamId);
    const body = (await request.json()) as { attachmentId?: string };

    if (!body.attachmentId) {
      return Response.json({ error: "attachmentId required" }, { status: 400 });
    }
    await attachmentsService.deleteAttachment(
      teamId,
      body.attachmentId,
      authResult.user.id!,
      authResult.role,
    );

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
