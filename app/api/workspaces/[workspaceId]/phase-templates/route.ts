import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createPhaseTemplate,
  listPhaseTemplates,
} from "@/lib/services/phase-templates";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string }> };

/** The workspace's phase templates (any workspace member may read). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const member = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: { workspaceId, userId: principal.userId },
      },
      select: { id: true },
    });

    if (!member) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }

    return Response.json({ templates: await listPhaseTemplates(workspaceId) });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a template (workspace admins). Body: `{ name, description?, phases }`. */
export async function POST(request: NextRequest, context: Context) {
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
    const body = (await request.json()) as {
      name?: string;
      description?: string;
      phases?: unknown;
    };
    const template = await createPhaseTemplate(
      principal.userId,
      workspaceId,
      member.role,
      {
        name: String(body.name ?? ""),
        description: body.description,
        phases: body.phases as never,
      },
    );

    return Response.json(template, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
