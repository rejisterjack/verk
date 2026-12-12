/**
 * app/api/workspaces/[workspaceId]/knowledge/spaces/[spaceId]
 *
 * GET — One space
 *
 * PATCH — Rename, re-describe or change visibility (MANAGE)
 *
 * DELETE — Delete a space (MANAGE)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { prisma } from "@/lib/db";
import {
  deleteKnowledgeSpace,
  updateKnowledgeSpace,
} from "@/lib/services/knowledge-spaces";
import {
  requireSpaceCapability,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

export async function GET(_request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();

    await requireSpaceCapability(spaceId, principal, "VIEW");

    const space = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, workspaceId },
      include: {
        team: { select: { id: true, name: true, slug: true } },
        _count: { select: { documents: true } },
      },
    });

    if (!space) {
      return Response.json({ error: "Space not found" }, { status: 404 });
    }

    return Response.json({
      id: space.id,
      name: space.name,
      slug: space.slug,
      description: space.description,
      visibility: space.visibility,
      defaultCapability: space.defaultCapability,
      reviewIntervalDays: space.reviewIntervalDays,
      teamId: space.teamId,
      team: space.team,
      documentCount: space._count.documents,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as Record<string, unknown>;

    const space = await updateKnowledgeSpace(
      workspaceId,
      principal,
      auth.role,
      spaceId,
      {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(body.description !== undefined
          ? { description: String(body.description) }
          : {}),
        ...(body.visibility === "WORKSPACE" || body.visibility === "RESTRICTED"
          ? { visibility: body.visibility }
          : {}),
        ...(body.defaultCapability !== undefined &&
        typeof body.defaultCapability === "string"
          ? {
              defaultCapability: body.defaultCapability as
                "VIEW" | "COMMENT" | "EDIT" | "MANAGE",
            }
          : {}),
        ...(typeof body.reviewIntervalDays === "number"
          ? { reviewIntervalDays: body.reviewIntervalDays }
          : {}),
      },
    );

    return Response.json(space);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const auth = await authenticateWorkspaceRequest(request, workspaceId);
    const principal = await sessionKnowledgePrincipal();

    await deleteKnowledgeSpace(workspaceId, principal, auth.role, spaceId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
