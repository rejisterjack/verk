import type { Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { emitDomainEvent } from "@/lib/services/domain-events";
import { addPhaseRequirement, createPhase } from "@/lib/services/phases";

/**
 * Reusable phase plans. A template holds ordered phase definitions with EVIDENCE
 * requirement templates — the only requirement type that targets no live entity.
 * Instantiating a template creates independent project-owned records; the template
 * itself is never modified by use.
 */

export type PhaseTemplatePhaseInput = {
  name: string;
  goal?: string;
  requirements?: Array<{ type: "EVIDENCE"; label: string }>;
};

export type PhaseTemplateInput = {
  name: string;
  description?: string;
  phases: PhaseTemplatePhaseInput[];
};

function cleanPhases(value: unknown): PhaseTemplatePhaseInput[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AuthError(
      "A template needs at least one phase",
      "BAD_REQUEST",
      400,
    );
  }
  if (value.length > 24) {
    throw new AuthError(
      "Templates support up to 24 phases",
      "BAD_REQUEST",
      400,
    );
  }

  return value.map((raw) => {
    const phase = raw as Record<string, unknown>;
    const name = String(phase.name ?? "").trim();

    if (!name) {
      throw new AuthError("Every phase needs a name", "BAD_REQUEST", 400);
    }
    const requirements = Array.isArray(phase.requirements)
      ? phase.requirements.map((requirement) => {
          const req = requirement as Record<string, unknown>;
          const label = String(req.label ?? "").trim();

          if ((req.type as string) !== "EVIDENCE" || !label) {
            throw new AuthError(
              "Templates only support EVIDENCE requirements with a label — other types target live project entities",
              "BAD_REQUEST",
              400,
            );
          }

          return { type: "EVIDENCE" as const, label };
        })
      : [];

    return {
      name: name.slice(0, 120),
      goal: String(phase.goal ?? "").slice(0, 2000),
      requirements,
    };
  });
}

function requireWorkspaceAdmin(role: Role | null) {
  if (role !== "ADMIN" && role !== "OWNER") {
    throw new AuthError(
      "Only workspace admins can manage phase templates",
      "FORBIDDEN",
      403,
    );
  }
}

export async function listPhaseTemplates(workspaceId: string) {
  return prisma.phaseTemplate.findMany({
    where: { workspaceId },
    orderBy: { name: "asc" },
  });
}

export async function createPhaseTemplate(
  userId: string,
  workspaceId: string,
  workspaceRole: Role | null,
  input: PhaseTemplateInput,
) {
  requireWorkspaceAdmin(workspaceRole);
  const name = input.name.trim();

  if (!name) {
    throw new AuthError("Template name is required", "BAD_REQUEST", 400);
  }
  const existing = await prisma.phaseTemplate.findUnique({
    where: { workspaceId_name: { workspaceId, name } },
    select: { id: true },
  });

  if (existing) {
    throw new AuthError(
      "A template with this name already exists",
      "CONFLICT",
      409,
    );
  }

  return prisma.phaseTemplate.create({
    data: {
      workspaceId,
      name,
      description: input.description?.trim() ?? "",
      phases: cleanPhases(input.phases),
      createdById: userId,
    },
  });
}

export async function updatePhaseTemplate(
  workspaceId: string,
  workspaceRole: Role | null,
  templateId: string,
  input: Partial<PhaseTemplateInput>,
) {
  requireWorkspaceAdmin(workspaceRole);
  const template = await prisma.phaseTemplate.findFirst({
    where: { id: templateId, workspaceId },
    select: { id: true, phases: true },
  });

  if (!template) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }

  return prisma.phaseTemplate.update({
    where: { id: template.id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.description !== undefined
        ? { description: input.description.trim() }
        : {}),
      ...(input.phases !== undefined
        ? { phases: cleanPhases(input.phases) }
        : {}),
    },
  });
}

export async function deletePhaseTemplate(
  workspaceId: string,
  workspaceRole: Role | null,
  templateId: string,
) {
  requireWorkspaceAdmin(workspaceRole);
  const template = await prisma.phaseTemplate.findFirst({
    where: { id: templateId, workspaceId },
    select: { id: true },
  });

  if (!template) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }
  await prisma.phaseTemplate.delete({ where: { id: template.id } });
}

/**
 * Copies a template into a project: every phase definition becomes a real project phase
 * (recorded with templateOrigin) and every EVIDENCE requirement template becomes a
 * live requirement. Returns the created phase ids in order.
 */
export async function instantiatePhaseTemplate(
  userId: string,
  teamId: string,
  projectId: string,
  role: Role,
  templateId: string,
) {
  const template = await prisma.phaseTemplate.findUnique({
    where: { id: templateId },
  });

  if (!template) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }
  const project = await prisma.project.findFirst({
    where: { id: projectId, teamId },
    select: {
      id: true,
      workspaceId: true,
      team: { select: { workspaceId: true } },
    },
  });

  if (!project) {
    throw new AuthError("Project not found", "NOT_FOUND", 404);
  }
  // A template may only be instantiated inside its own workspace.
  if (
    project.workspaceId !== template.workspaceId &&
    project.team.workspaceId !== template.workspaceId
  ) {
    throw new AuthError("Template not found", "NOT_FOUND", 404);
  }
  const definitions = template.phases as PhaseTemplatePhaseInput[];
  const created: string[] = [];

  for (const definition of definitions) {
    const phase = await createPhase(projectId, teamId, userId, role, {
      name: definition.name,
      goal: definition.goal,
      templateOrigin: template.id,
    });

    created.push(phase.id);
    for (const requirement of definition.requirements ?? []) {
      await addPhaseRequirement(phase.id, teamId, {
        type: "EVIDENCE",
        label: requirement.label,
      });
    }
  }
  await emitDomainEvent(
    {
      teamId,
      type: "phase.template.instantiated",
      actorId: userId,
      resourceType: "project",
      resourceId: projectId,
      payload: { templateId: template.id, phases: created.length },
    },
    { bestEffort: true },
  );

  return { created };
}
