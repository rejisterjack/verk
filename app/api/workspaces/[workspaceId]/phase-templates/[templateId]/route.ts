/**
 * app/api/workspaces/[workspaceId]/phase-templates/[templateId]
 *
 * PATCH — Rename or edit a template (workspace admins)
 *
 * DELETE — Delete a template (workspace admins)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  deletePhaseTemplate,
  updatePhaseTemplate,
} from "@/lib/services/phase-templates";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; templateId: string }> };

async function requireMember(workspaceId: string, userId: string) {
  const member = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });

  if (!member) {
    throw Object.assign(new Error("Workspace not found"), { status: 404 });
  }

  return member;
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { workspaceId, templateId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const member = await requireMember(workspaceId, principal.userId);
    const body = (await request.json()) as Record<string, unknown>;
    const template = await updatePhaseTemplate(
      workspaceId,
      member.role,
      templateId,
      {
        ...(body.name !== undefined ? { name: String(body.name) } : {}),
        ...(body.description !== undefined
          ? { description: String(body.description) }
          : {}),
        ...(body.phases !== undefined ? { phases: body.phases as never } : {}),
      },
    );

    return Response.json(template);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, templateId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const member = await requireMember(workspaceId, principal.userId);

    await deletePhaseTemplate(workspaceId, member.role, templateId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
