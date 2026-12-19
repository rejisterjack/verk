/**
 * app/api/teams/[teamId]/issues/[issueId]/labels
 *
 * PUT — Replace the issue's label set (the complete desired set)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { z } from "zod";
import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as labelsService from "@/lib/services/labels";

const list = z.array(z.string().cuid()).max(100);
export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;
    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const patch = z
      .object({
        addedLabelIds: list.optional(),
        removedLabelIds: list.optional(),
      })
      .strict()
      .refine(
        (data) =>
          data.addedLabelIds !== undefined ||
          data.removedLabelIds !== undefined,
        "Provide labels to add or remove",
      )
      .parse(await request.json());
    const issue = await labelsService.changeIssueLabels(
      teamId,
      issueId,
      patch,
      actor.user.id!,
      actor.role,
    );
    return Response.json({
      ok: true,
      labelIds: issue?.labels.map((label) => label.labelId) ?? [],
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const authResult = await authenticateRequest(request, teamId);
    const body = z.object({ labelIds: list }).parse(await request.json());

    await labelsService.setIssueLabels(
      teamId,
      issueId,
      body.labelIds,
      authResult.user.id!,
      authResult.role,
    );

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
