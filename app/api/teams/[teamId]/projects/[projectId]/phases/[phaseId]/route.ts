import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { phasesEnabled } from "@/lib/feature-flags";
import {
  addPhaseRequirement,
  deletePhase,
  phaseReport,
  recordGateApproval,
  removePhaseRequirement,
  satisfyRequirement,
  transitionPhase,
  updatePhase,
} from "@/lib/services/phases";
import { prisma } from "@/lib/db";

type Context = {
  params: Promise<{ teamId: string; projectId: string; phaseId: string }>;
};

async function requirePhaseInProject(
  teamId: string,
  projectId: string,
  phaseId: string,
) {
  const phase = await prisma.projectPhase.findFirst({
    where: { id: phaseId, projectId, teamId },
    select: { id: true },
  });

  if (!phase) {
    throw new (await import("@/lib/errors")).AuthError(
      "Phase not found",
      "NOT_FOUND",
      404,
    );
  }
}

function disabled() {
  return Response.json({ error: "Phases are disabled" }, { status: 404 });
}

/** Gate evaluation + baseline drift + approvals — the phase detail payload. */
export async function GET(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) return disabled();
    const { teamId, projectId, phaseId } = await context.params;

    await authenticateRequest(request, teamId, "GUEST");
    await requirePhaseInProject(teamId, projectId, phaseId);

    return Response.json(await phaseReport(phaseId, teamId));
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) return disabled();
    const { teamId, projectId, phaseId } = await context.params;

    await authenticateRequest(request, teamId, "MEMBER");
    await requirePhaseInProject(teamId, projectId, phaseId);
    const body = (await request.json()) as Record<string, unknown>;
    const phase = await updatePhase(phaseId, teamId, {
      ...(body.name !== undefined ? { name: String(body.name) } : {}),
      ...(body.goal !== undefined ? { goal: String(body.goal) } : {}),
      ...(body.ownerId !== undefined
        ? { ownerId: typeof body.ownerId === "string" ? body.ownerId : null }
        : {}),
      ...(body.startDate !== undefined
        ? {
            startDate: body.startDate ? new Date(String(body.startDate)) : null,
          }
        : {}),
      ...(body.endDate !== undefined
        ? { endDate: body.endDate ? new Date(String(body.endDate)) : null }
        : {}),
      ...(typeof body.position === "number" ? { position: body.position } : {}),
    });

    return Response.json(phase);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) return disabled();
    const { teamId, projectId, phaseId } = await context.params;

    await authenticateRequest(request, teamId, "MEMBER");
    await requirePhaseInProject(teamId, projectId, phaseId);
    await deletePhase(phaseId, teamId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}

/** Requirements, transitions, approvals, evidence — action-routed POST. */
export async function POST(request: NextRequest, context: Context) {
  try {
    if (!phasesEnabled()) return disabled();
    const { teamId, projectId, phaseId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");

    await requirePhaseInProject(teamId, projectId, phaseId);
    const body = (await request.json()) as Record<string, unknown>;

    if (body.action === "transition") {
      const to = String(body.to ?? "") as
        "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELLED";
      const result = await transitionPhase(auth.user.id!, phaseId, teamId, to, {
        role: auth.role,
        reason: typeof body.reason === "string" ? body.reason : undefined,
        override: body.override === true,
      });

      return Response.json(result);
    }
    if (body.action === "approval") {
      const approval = await recordGateApproval(
        phaseId,
        teamId,
        body.kind === "start" ? "start" : "complete",
        typeof body.approverId === "string" ? body.approverId : auth.user.id!,
        { userId: auth.user.id!, role: auth.role },
        typeof body.note === "string" ? body.note : undefined,
      );

      return Response.json(approval, { status: 201 });
    }
    if (body.action === "satisfy") {
      const satisfied = await satisfyRequirement(
        auth.user.id!,
        phaseId,
        teamId,
        String(body.requirementId ?? ""),
      );

      return Response.json(satisfied);
    }
    if (body.action === "removeRequirement") {
      await removePhaseRequirement(
        phaseId,
        teamId,
        String(body.requirementId ?? ""),
      );

      return new Response(null, { status: 204 });
    }
    const requirement = await addPhaseRequirement(phaseId, teamId, {
      type: body.type as never,
      issueId: typeof body.issueId === "string" ? body.issueId : undefined,
      milestoneId:
        typeof body.milestoneId === "string" ? body.milestoneId : undefined,
      documentId:
        typeof body.documentId === "string" ? body.documentId : undefined,
      documentRevisionId:
        typeof body.documentRevisionId === "string"
          ? body.documentRevisionId
          : undefined,
      dependsOnPhaseId:
        typeof body.dependsOnPhaseId === "string"
          ? body.dependsOnPhaseId
          : undefined,
      approverId:
        typeof body.approverId === "string" ? body.approverId : undefined,
      label: typeof body.label === "string" ? body.label : undefined,
    });

    return Response.json(requirement, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
