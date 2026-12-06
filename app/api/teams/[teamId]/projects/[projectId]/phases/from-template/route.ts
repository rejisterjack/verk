import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { phasesEnabled } from "@/lib/feature-flags";
import { instantiatePhaseTemplate } from "@/lib/services/phase-templates";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ teamId: string; projectId: string }> };

/** Copy a workspace phase template into this project as independent phases. */
export async function POST(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) {
      return Response.json({ error: "Phases are disabled" }, { status: 404 });
    }
    const { teamId, projectId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const project = await prisma.project.findFirst({
      where: { id: projectId, teamId },
      select: { id: true },
    });

    if (!project) {
      return Response.json({ error: "Project not found" }, { status: 404 });
    }
    const body = (await request.json()) as { templateId?: string };

    if (!body.templateId) {
      return Response.json(
        { error: "templateId is required" },
        { status: 400 },
      );
    }
    const result = await instantiatePhaseTemplate(
      auth.user.id!,
      teamId,
      projectId,
      auth.role,
      body.templateId,
    );

    return Response.json(result, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
