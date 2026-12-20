/**
 * app/api/teams/[teamId]/labels
 *
 * GET — The team's labels (with optional groups)
 *
 * POST — Create a label (members and above)
 *
 * PATCH — Rename, recolor or regroup a label (?id=)
 *
 * DELETE — Delete a label (?id=)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as labelsService from "@/lib/services/labels";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId);

    return Response.json({
      labels: await labelsService.listLabels(teamId, {
        groups: request.nextUrl.searchParams.get("groups") === "true",
        includeRetired:
          request.nextUrl.searchParams.get("includeArchived") === "true",
      }),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();
    const label = await labelsService.createLabel(teamId, body, {
      userId: actor.user.id!,
    });

    return Response.json(label, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "ADMIN");
    const body = (await request.json()) as {
      id?: string;
      name?: string;
      color?: string;
      retired?: boolean;
    };

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    if (typeof body.retired === "boolean")
      return Response.json(
        await labelsService.setLabelRetired(
          teamId,
          body.id,
          body.retired,
          actor.user.id!,
          actor.role,
        ),
      );
    const label = await labelsService.updateLabel(teamId, body.id, body, {
      userId: actor.user.id!,
    });

    return Response.json(label);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor = await authenticateRequest(request, teamId, "ADMIN");
    const body = (await request.json()) as { id?: string };

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    await labelsService.deleteLabel(teamId, body.id, { userId: actor.user.id! });

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
