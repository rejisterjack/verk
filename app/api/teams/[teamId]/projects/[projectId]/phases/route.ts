import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { phasesEnabled } from "@/lib/feature-flags";
import { createPhase, listPhases } from "@/lib/services/phases";

type Context = { params: Promise<{ teamId: string; projectId: string }> };

/** The project's ordered phases with requirement stats. */
export async function GET(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) {
      return Response.json({ error: "Phases are disabled" }, { status: 404 });
    }
    const { teamId, projectId } = await context.params;

    await authenticateRequest(request, teamId, "GUEST");
    const phases = await listPhases(projectId, teamId);

    return Response.json({ phases });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a phase (project members). */
export async function POST(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) {
      return Response.json({ error: "Phases are disabled" }, { status: 404 });
    }
    const { teamId, projectId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const body = (await request.json()) as Record<string, unknown>;
    const phase = await createPhase(
      projectId,
      teamId,
      auth.user.id!,
      auth.role,
      {
        name: String(body.name ?? ""),
        goal: typeof body.goal === "string" ? body.goal : "",
        ownerId: typeof body.ownerId === "string" ? body.ownerId : null,
        startDate: body.startDate ? new Date(String(body.startDate)) : null,
        endDate: body.endDate ? new Date(String(body.endDate)) : null,
        templateOrigin:
          typeof body.templateOrigin === "string" ? body.templateOrigin : null,
      },
    );

    return Response.json(phase, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
