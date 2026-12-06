import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string }> };

/** Workspace-level knowledge settings: public sharing on/off and link lifetime cap. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const member = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: principal.userId },
      },
      select: { role: true },
    });

    if (!member) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { knowledgeSharesEnabled: true, knowledgeMaxShareDays: true },
    });

    return Response.json({
      sharesEnabled: workspace?.knowledgeSharesEnabled ?? false,
      maxShareDays: workspace?.knowledgeMaxShareDays ?? null,
      canManage: member.role === "ADMIN" || member.role === "OWNER",
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Admin-only: toggle sharing and set the maximum link lifetime (days; null = unlimited). */
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const member = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: principal.userId },
      },
      select: { role: true },
    });

    if (!member) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }
    if (member.role !== "ADMIN" && member.role !== "OWNER") {
      return Response.json(
        { error: "Only workspace admins can change sharing settings" },
        { status: 403 },
      );
    }
    const body = (await request.json()) as Record<string, unknown>;
    const data: Record<string, unknown> = {};

    if (typeof body.sharesEnabled === "boolean") {
      data.knowledgeSharesEnabled = body.sharesEnabled;
    }
    if (body.maxShareDays === null) {
      data.knowledgeMaxShareDays = null;
    } else if (typeof body.maxShareDays === "number") {
      if (
        !Number.isInteger(body.maxShareDays) ||
        body.maxShareDays < 1 ||
        body.maxShareDays > 365
      ) {
        return Response.json(
          { error: "maxShareDays must be between 1 and 365, or null" },
          { status: 400 },
        );
      }
      data.knowledgeMaxShareDays = body.maxShareDays;
    }
    const workspace = await prisma.workspace.update({
      where: { id: workspaceId },
      data,
      select: {
        knowledgeSharesEnabled: true,
        knowledgeMaxShareDays: true,
      },
    });
    const anchorTeam = await prisma.team.findFirst({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (anchorTeam) {
      await prisma.auditLog
        .create({
          data: {
            teamId: anchorTeam.id,
            workspaceId,
            actorId: principal.userId,
            actorLabel: principal.userId,
            action: "knowledge.settings.updated",
            targetType: "Workspace",
            targetId: workspaceId,
            summary: `shares=${workspace.knowledgeSharesEnabled} maxDays=${workspace.knowledgeMaxShareDays ?? "unlimited"}`,
          },
        })
        .catch(() => undefined);
    }

    return Response.json({
      sharesEnabled: workspace.knowledgeSharesEnabled,
      maxShareDays: workspace.knowledgeMaxShareDays,
      canManage: true,
    });
  } catch (error) {
    return jsonError(error);
  }
}
