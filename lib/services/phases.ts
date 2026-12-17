import type {
  PhaseRequirementType,
  PhaseStatus,
  Prisma,
  Role,
} from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { phasesEnabled } from "@/lib/feature-flags";
import { slugifyPageSlug, uniquePageSlug } from "@/lib/knowledge/markdown";
import { emitDomainEvent } from "@/lib/services/domain-events";

/**
 * Project phases: ordered planning units with evidence-based gates. Activation captures
 * an immutable baseline; completion evaluates every typed requirement and returns
 * structured blockers. Only admins may override blockers, with a mandatory reason.
 */

function slugifyPhase(name: string): string {
  return slugifyPageSlug(name);
}

/** The project must belong to the authenticated team — checked in the service, always 404. */
async function requireProjectInTeam(projectId: string, teamId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, teamId },
    select: {
      id: true,
      teamId: true,
      team: { select: { workspaceId: true } },
    },
  });

  if (!project) throw new AuthError("Project not found", "NOT_FOUND", 404);

  return project;
}

/** The phase must belong to a project of the authenticated team — 404 otherwise. */
async function requirePhase(phaseId: string, teamId: string, db: Prisma.TransactionClient = prisma) {
  if (!phasesEnabled()) throw new AuthError("Phase not found", "NOT_FOUND", 404);
  const phase = await db.projectPhase.findFirst({
    where: { id: phaseId, teamId, project: { teamId } },
    include: {
      project: {
        select: {
          id: true,
          teamId: true,
          leadId: true,
          team: { select: { workspaceId: true } },
        },
      },
      requirements: {
        include: {
          issue: { select: { status: true, title: true, number: true } },
          milestone: { select: { name: true } },
          document: {
            select: {
              title: true,
              lifecycle: true,
              approvedRevisionId: true,
            },
          },
          dependsOnPhase: { select: { status: true, name: true } },
        },
      },
      approvals: true,
      _count: { select: { issues: true } },
    },
  });

  if (!phase || phase.project.teamId !== teamId) {
    throw new AuthError("Phase not found", "NOT_FOUND", 404);
  }

  return phase;
}

export async function listPhases(projectId: string, teamId: string) {
  await requireProjectInTeam(projectId, teamId);
  const phases = await prisma.projectPhase.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
    include: {
      owner: { select: { name: true } },
      requirements: { select: { type: true, satisfiedAt: true } },
      _count: { select: { issues: true } },
    },
  });

  return phases.map((phase) => ({
    ...phase,
    requirementStats: {
      total: phase.requirements.length,
      satisfied: phase.requirements.filter((r) => r.satisfiedAt).length,
    },
  }));
}

export async function createPhase(
  projectId: string,
  teamId: string,
  userId: string,
  _role: Role,
  input: {
    name: string;
    goal?: string;
    ownerId?: string | null;
    startDate?: Date | null;
    endDate?: Date | null;
    templateOrigin?: string | null;
  },
) {
  const project = await requireProjectInTeam(projectId, teamId);
  const name = input.name.trim();

  if (!name) throw new AuthError("Name is required", "BAD_REQUEST", 400);
  const siblings = await prisma.projectPhase.findMany({
    where: { projectId },
    select: { slug: true, position: true },
  });
  const slug = uniquePageSlug(
    slugifyPhase(name),
    siblings.map((s) => s.slug),
  );

  return prisma.projectPhase
    .create({
      data: {
        projectId,
        teamId: project.teamId,
        name,
        slug,
        goal: input.goal ?? "",
        ownerId: input.ownerId ?? null,
        startDate: input.startDate ?? null,
        endDate: input.endDate ?? null,
        position: siblings.length
          ? Math.max(...siblings.map((s) => s.position)) + 1
          : 0,
        templateOrigin: input.templateOrigin ?? null,
      },
    })
    .then(async (phase) => {
      await notePhaseEvent({
        teamId: project.teamId,
        userId,
        type: "phase.created",
        phaseId: phase.id,
        payload: { name, projectId },
      });

      return phase;
    });
}

export async function updatePhase(
  phaseId: string,
  teamId: string,
  input: {
    name?: string;
    goal?: string;
    ownerId?: string | null;
    startDate?: Date | null;
    endDate?: Date | null;
    position?: number;
  },
) {
  await requirePhase(phaseId, teamId);

  const updatedPhase = await prisma.projectPhase.update({
    where: { id: phaseId },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.goal !== undefined ? { goal: input.goal } : {}),
      ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
      ...(input.endDate !== undefined ? { endDate: input.endDate } : {}),
      ...(input.position !== undefined ? { position: input.position } : {}),
      revision: { increment: 1 },
    },
  });

  await notePhaseEvent({
    teamId,
    type: "phase.updated",
    phaseId,
    payload: { revision: updatedPhase.revision },
  });

  return updatedPhase;
}

export async function deletePhase(
  phaseId: string,
  teamId: string,
  actorRole?: Role,
) {
  // Optional role gate: callers that know the actor's role get defense in depth
  // (deleting a phase removes its gate history), older callers are unchanged.
  if (actorRole === "GUEST") {
    throw new AuthError(
      "Only team members can delete phases",
      "FORBIDDEN",
      403,
    );
  }
  const phase = await requirePhase(phaseId, teamId);

  if (phase.status !== "PLANNED" && phase.status !== "CANCELLED") {
    throw new AuthError(
      "Only planned or cancelled phases can be deleted",
      "BAD_REQUEST",
      400,
    );
  }
  if (phase._count.issues > 0) {
    throw new AuthError(
      "Move this phase's issues elsewhere first",
      "BAD_REQUEST",
      400,
    );
  }

  await prisma.projectPhase.delete({ where: { id: phaseId } });
  await notePhaseEvent({
    teamId,
    type: "phase.deleted",
    phaseId,
    payload: { projectId: phase.projectId },
  });
}

// ---- Requirements ------------------------------------------------------------------------

export type RequirementInput = {
  type: PhaseRequirementType;
  issueId?: string;
  milestoneId?: string;
  documentId?: string;
  documentRevisionId?: string;
  dependsOnPhaseId?: string;
  approverId?: string;
  label?: string;
};

/** Resolve the typed target before any requirement is written. */
async function requirementData(
  phase: Awaited<ReturnType<typeof requirePhase>>,
  input: RequirementInput,
  db: Prisma.TransactionClient,
) {
  const phaseId = phase.id;
  let documentRevisionId: string | null = null;
  const targets = {
    ISSUE: input.issueId,
    FEATURE: input.issueId,
    MILESTONE: input.milestoneId,
    DOCUMENT: input.documentId,
    DEPENDENCY: input.dependsOnPhaseId,
    APPROVAL: input.approverId,
    EVIDENCE: input.label,
  } as const;
  const target = targets[input.type];

  if (!target) {
    throw new AuthError(
      `A ${input.type} requirement needs ${input.type === "EVIDENCE" ? "a label" : "its target"}`,
      "BAD_REQUEST",
      400,
    );
  }
  // Every referenced entity must live in the phase's own project/team/workspace — a
  // cross-team or cross-project id never resolves, existence included.
  if (input.type === "ISSUE" || input.type === "FEATURE") {
    const issue = await db.issue.findFirst({
      where: {
        id: input.issueId,
        teamId: phase.project.teamId,
        projectId: phase.projectId,
        archivedAt: null,
      },
      select: { kind: true },
    });

    if (!issue) {
      throw new AuthError("Issue not found in this project", "NOT_FOUND", 404);
    }
    if (input.type === "FEATURE" && issue.kind !== "FEATURE") {
      throw new AuthError(
        "FEATURE requirements need a feature issue",
        "BAD_REQUEST",
        400,
      );
    }
  }
  if (input.type === "MILESTONE") {
    const milestone = await db.milestone.findFirst({
      where: { id: input.milestoneId, projectId: phase.projectId },
      select: { id: true },
    });

    if (!milestone) {
      throw new AuthError(
        "Milestone not found in this project",
        "NOT_FOUND",
        404,
      );
    }
  }
  if (input.type === "DOCUMENT") {
    const doc = await db.document.findFirst({
      where: {
        id: input.documentId,
        archivedAt: null,
        workspaceId: phase.project.team.workspaceId,
        teamId: phase.teamId,
      },
      select: { approvedRevisionId: true },
    });

    if (!doc) throw new AuthError("Document not found", "NOT_FOUND", 404);
    if (!doc.approvedRevisionId) {
      throw new AuthError(
        "Approve the page first — document requirements pin an approved revision",
        "BAD_REQUEST",
        400,
      );
    }
    if (input.documentRevisionId && input.documentRevisionId !== doc.approvedRevisionId) {
      throw new AuthError("Approved revision changed", "CONFLICT", 409);
    }
    documentRevisionId = doc.approvedRevisionId;
  }
  if (input.type === "DEPENDENCY") {
    if (input.dependsOnPhaseId === phaseId) {
      throw new AuthError(
        "A phase cannot depend on itself",
        "BAD_REQUEST",
        400,
      );
    }
    const dependency = await db.projectPhase.findFirst({
      where: { id: input.dependsOnPhaseId, teamId: phase.teamId, projectId: phase.projectId },
      select: { id: true },
    });

    if (!dependency) {
      throw new AuthError(
        "Dependency phase not found in this project",
        "NOT_FOUND",
        404,
      );
    }
  }
  if (input.type === "APPROVAL") {
    const approver = await db.membership.findUnique({
      where: {
        userId_teamId: {
          userId: input.approverId!,
          teamId: phase.project.teamId,
        },
      },
      select: { id: true },
    });

    if (!approver) {
      throw new AuthError(
        "Approver must be a member of this team",
        "NOT_FOUND",
        404,
      );
    }
  }

  return {
    phaseId,
    type: input.type,
    issueId: input.type === "ISSUE" || input.type === "FEATURE" ? input.issueId : null,
    milestoneId: input.type === "MILESTONE" ? input.milestoneId : null,
    documentId: input.type === "DOCUMENT" ? input.documentId : null,
    documentRevisionId,
    dependsOnPhaseId: input.type === "DEPENDENCY" ? input.dependsOnPhaseId : null,
    approverId: input.type === "APPROVAL" ? input.approverId : null,
    label: input.label ?? "",
  };
}

export async function addPhaseRequirement(phaseId: string, teamId: string, input: RequirementInput) {
  const { added } = await editPhaseRequirements(phaseId, teamId, [input], []);

  return added[0];
}

export async function validatePhaseRequirements(
  phaseId: string,
  teamId: string,
  add: RequirementInput[],
  removeIds: string[],
  db: Prisma.TransactionClient = prisma,
) {
  const phase = await requirePhase(phaseId, teamId, db);
  const ids = [...new Set(removeIds)];
  const removed = phase.requirements.filter((row) => ids.includes(row.id));

  if (removed.length !== ids.length) throw new AuthError("Requirement not found", "NOT_FOUND", 404);
  const additions = await Promise.all(add.map((item) => requirementData(phase, item, db)));

  return { removed, additions };
}

export async function editPhaseRequirements(phaseId: string, teamId: string, add: RequirementInput[], removeIds: string[]) {
  const { removed, added } = await prisma.$transaction(async (tx) => {
    const { removed, additions } = await validatePhaseRequirements(phaseId, teamId, add, removeIds, tx);

    if (removed.length) {
      const deleted = await tx.phaseRequirement.deleteMany({
        where: { phaseId, id: { in: removed.map((row) => row.id) } },
      });

      if (deleted.count !== removed.length) throw new AuthError("Requirements changed", "CONFLICT", 409);
    }
    const added = [];

    for (const data of additions) added.push(await tx.phaseRequirement.create({ data }));

    return { removed, added };
  });

  for (const row of removed) {
    await notePhaseEvent({ teamId, phaseId, type: "phase.requirement.removed", payload: { requirementId: row.id, requirementType: row.type } });
  }
  for (const row of added) {
    await notePhaseEvent({ teamId, phaseId, type: "phase.requirement.added", payload: { requirementId: row.id, requirementType: row.type } });
  }

  return { added };
}

export async function removePhaseRequirement(
  phaseId: string,
  teamId: string,
  requirementId: string,
) {
  await editPhaseRequirements(phaseId, teamId, [], [requirementId]);
}

/** Manual evidence / gate sign-off for EVIDENCE rows. */
export async function satisfyRequirement(
  userId: string,
  phaseId: string,
  teamId: string,
  requirementId: string,
) {
  await requirePhase(phaseId, teamId);
  const requirement = await prisma.phaseRequirement.findFirst({
    where: { id: requirementId, phaseId, type: "EVIDENCE" },
  });

  if (!requirement) {
    throw new AuthError("Evidence requirement not found", "NOT_FOUND", 404);
  }

  return prisma.phaseRequirement.update({
    where: { id: requirement.id },
    data: {
      satisfiedAt: new Date(),
      label: requirement.label || `evidence by ${userId}`,
    },
  });
}

/**
 * Records a gate approval. Members may only sign off as themselves; recording an approval
 * on behalf of another user is an admin action, and the approver must be a team member.
 */
export async function recordGateApproval(
  phaseId: string,
  teamId: string,
  kind: "start" | "complete",
  approverId: string,
  actor: { userId: string; role: Role },
  note?: string,
) {
  const phase = await requirePhase(phaseId, teamId);
  const onBehalfOf = approverId !== actor.userId;

  if (onBehalfOf && actor.role !== "ADMIN" && actor.role !== "OWNER") {
    throw new AuthError(
      "Only admins can record gate approvals on behalf of someone else",
      "FORBIDDEN",
      403,
    );
  }
  if (onBehalfOf) {
    const approver = await prisma.membership.findUnique({
      where: {
        userId_teamId: { userId: approverId, teamId: phase.project.teamId },
      },
      select: { id: true },
    });

    if (!approver) {
      throw new AuthError(
        "Approver must be a member of this team",
        "NOT_FOUND",
        404,
      );
    }
  }

  const approval = await prisma.phaseApproval.upsert({
    where: {
      phaseId_kind_approverId: { phaseId, kind, approverId },
    },
    create: { phaseId, kind, approverId, approvedAt: new Date(), note },
    update: { approvedAt: new Date(), note },
  });

  await notePhaseEvent({
    teamId,
    userId: actor.userId,
    type: "phase.approval.recorded",
    phaseId,
    payload: { kind, approverId, onBehalfOf },
  });

  return approval;
}

// ---- Gate evaluation --------------------------------------------------------------------

export type RequirementEvaluation = {
  id: string;
  type: PhaseRequirementType;
  label: string;
  satisfied: boolean;
  blocker: string | null;
};

export type PhaseEvaluation = {
  phaseId: string;
  status: PhaseStatus;
  requirements: RequirementEvaluation[];
  blockers: string[];
  ready: boolean;
  progress: { issuesTotal: number; issuesDone: number };
};

/** Evaluates every requirement; completion needs zero blockers (or an admin override). */
export async function evaluatePhase(
  phaseId: string,
  teamId: string,
): Promise<PhaseEvaluation> {
  const phase = await requirePhase(phaseId, teamId);
  const requirements: RequirementEvaluation[] = [];

  for (const req of phase.requirements) {
    let satisfied = Boolean(req.satisfiedAt);
    let blocker: string | null = satisfied ? null : "Not satisfied yet";

    switch (req.type) {
      case "ISSUE":
        satisfied = req.issue?.status === "DONE";
        blocker = satisfied
          ? null
          : `Issue #${req.issue?.number ?? "?"} is ${req.issue?.status.toLowerCase() ?? "missing"}`;
        break;
      case "FEATURE": {
        const children = req.issueId
          ? await prisma.issue.count({
              where: {
                parentId: req.issueId,
                status: { not: "DONE", notIn: ["CANCELLED"] },
              },
            })
          : 0;

        satisfied = req.issue?.status === "DONE" && children === 0;
        blocker = satisfied
          ? null
          : `Feature "${req.issue?.title ?? "?"}" has ${children} open child task(s)`;
        break;
      }
      case "MILESTONE": {
        const open = req.milestoneId
          ? await prisma.issue.count({
              where: {
                milestoneId: req.milestoneId,
                status: { notIn: ["DONE", "CANCELLED"] },
              },
            })
          : 0;

        satisfied = open === 0;
        blocker = satisfied
          ? null
          : `Milestone "${req.milestone?.name ?? "?"}" has ${open} open issue(s)`;
        break;
      }
      case "DOCUMENT":
        satisfied =
          req.document?.lifecycle === "APPROVED" &&
          (req.documentRevisionId === null ||
            req.document.approvedRevisionId === req.documentRevisionId);
        blocker = satisfied
          ? null
          : req.document?.lifecycle !== "APPROVED"
            ? `Page "${req.document?.title ?? "?"}" is not approved`
            : `Page "${req.document?.title ?? "?"}" is approved at a different revision`;
        break;
      case "DEPENDENCY":
        satisfied = req.dependsOnPhase?.status === "COMPLETED";
        blocker = satisfied
          ? null
          : `Phase "${req.dependsOnPhase?.name ?? "?"}" is ${req.dependsOnPhase?.status.toLowerCase() ?? "missing"}`;
        break;
      case "APPROVAL": {
        const approval = phase.approvals.find(
          (a) =>
            a.kind === "complete" &&
            a.approverId === req.approverId &&
            a.approvedAt,
        );

        satisfied = Boolean(approval);
        blocker = satisfied ? null : "Gate approval missing";
        break;
      }
      case "EVIDENCE":
        break;
    }
    requirements.push({
      id: req.id,
      type: req.type,
      label: req.label || req.type.toLowerCase(),
      satisfied,
      blocker,
    });
  }

  const issuesDone = await prisma.issue.count({
    where: { phaseId, status: "DONE" },
  });
  const blockers = requirements
    .filter((r) => !r.satisfied)
    .map((r) => r.blocker ?? r.label);

  return {
    phaseId,
    status: phase.status,
    requirements,
    blockers,
    ready: blockers.length === 0,
    progress: { issuesTotal: phase._count.issues, issuesDone },
  };
}

// ---- Transitions, baselines, reporting ---------------------------------------------------

function assertTransitionAllowed(
  phase: Awaited<ReturnType<typeof requirePhase>>,
  to: PhaseStatus,
) {
  if (phase.status === to) {
    throw new AuthError("Phase is already there", "BAD_REQUEST", 400);
  }
  if (to === "COMPLETED" && phase.status !== "ACTIVE") {
    throw new AuthError("Activate the phase first", "BAD_REQUEST", 400);
  }
  if (to === "ACTIVE" && phase.status === "COMPLETED") {
    throw new AuthError("A completed phase cannot reopen", "BAD_REQUEST", 400);
  }
}

/** Captures the activation baseline: scope as it stands when the phase starts. */
async function captureBaseline(phaseId: string, kind: "activation") {
  const [issues, milestones, documents] = await Promise.all([
    prisma.issue.findMany({
      where: { phaseId, archivedAt: null },
      select: { id: true, number: true, revision: true, kind: true },
      orderBy: { id: "asc" },
    }),
    prisma.milestone.findMany({
      where: { phaseId },
      select: { id: true, name: true },
      orderBy: { id: "asc" },
    }),
    prisma.documentLink.findMany({
      where: { phaseId },
      select: {
        documentId: true,
        document: { select: { approvedRevisionId: true } },
      },
      orderBy: { documentId: "asc" },
    }),
  ]);

  return prisma.phaseBaseline.create({
    data: {
      phaseId,
      kind,
      snapshot: {
        issues,
        milestones,
        documents: documents.map((d) => ({
          documentId: d.documentId,
          revisionId: d.document.approvedRevisionId,
        })),
      },
    },
  });
}

/**
 * Transition a phase. Activation captures the baseline; completion requires zero
 * blockers — only admins may override, with a mandatory reason and an audit record.
 */
export async function transitionPhase(
  userId: string,
  phaseId: string,
  teamId: string,
  to: PhaseStatus,
  options: { role?: Role; reason?: string; override?: boolean } = {},
) {
  const phase = await requirePhase(phaseId, teamId);

  assertTransitionAllowed(phase, to);
  const isLead = phase.project.leadId === userId;
  const isOwner = phase.ownerId === userId;
  const isAdmin = options.role === "ADMIN" || options.role === "OWNER";

  if (!isLead && !isOwner && !isAdmin) {
    throw new AuthError(
      "Only the project lead, phase owner, or an admin can transition a phase",
      "FORBIDDEN",
      403,
    );
  }
  let overrideReason: string | null = null;

  if (to === "COMPLETED") {
    const evaluation = await evaluatePhase(phaseId, teamId);

    if (!evaluation.ready) {
      if (!options.override) {
        await notePhaseEvent({
          teamId,
          userId,
          type: "phase.gate.blocked",
          phaseId,
          payload: { blockers: evaluation.blockers.slice(0, 10) },
        });

        throw new AuthError(
          `Phase gate blocked: ${evaluation.blockers.join("; ")}`,
          "GATE_BLOCKED",
          409,
        );
      }
      if (!isAdmin) {
        throw new AuthError(
          "Only admins can override gate blockers",
          "FORBIDDEN",
          403,
        );
      }
      if (!options.reason?.trim()) {
        throw new AuthError(
          "Overriding gate blockers requires a reason",
          "BAD_REQUEST",
          400,
        );
      }
      overrideReason = options.reason.trim();
    }
  }
  if (to === "ACTIVE") {
    await captureBaseline(phaseId, "activation");
  }
  const updated = await prisma.projectPhase.update({
    where: { id: phaseId },
    data: {
      status: to,
      revision: { increment: 1 },
      ...(to === "ACTIVE" && !phase.startDate ? { startDate: new Date() } : {}),
      ...(to === "COMPLETED" ? { endDate: new Date() } : {}),
    },
  });

  await notePhaseEvent({
    teamId,
    userId,
    type: "phase.transitioned",
    phaseId,
    payload: { from: phase.status, to, override: Boolean(overrideReason) },
  });
  if (overrideReason) {
    await prisma.auditLog.create({
      data: {
        teamId: phase.teamId,
        actorId: userId,
        actorLabel: userId,
        action: "phase.gate.override",
        targetType: "ProjectPhase",
        targetId: phaseId,
        summary: overrideReason,
      },
    });
  }

  return { phase: updated, overrideReason };
}

/** Baseline drift + readiness for a phase's detail screen. */
export async function phaseReport(phaseId: string, teamId: string) {
  const phase = await requirePhase(phaseId, teamId);
  const baseline = await prisma.phaseBaseline.findFirst({
    where: { phaseId, kind: "activation" },
    orderBy: { createdAt: "desc" },
  });
  const evaluation = await evaluatePhase(phaseId, teamId);
  let drift = null;

  if (baseline) {
    const snap = baseline.snapshot as {
      issues?: Array<{ id: string; number: number }>;
    };
    const baselineIssueIds = new Set((snap.issues ?? []).map((i) => i.id));
    const currentIssues = await prisma.issue.findMany({
      where: { phaseId, archivedAt: null },
      select: { id: true, number: true, title: true },
    });
    const currentIds = new Set(currentIssues.map((i) => i.id));

    drift = {
      scopeAdded: currentIssues.filter((i) => !baselineIssueIds.has(i.id)),
      scopeRemoved: (snap.issues ?? []).filter((i) => !currentIds.has(i.id)),
    };
  }

  return {
    phase: {
      id: phase.id,
      name: phase.name,
      status: phase.status,
      goal: phase.goal,
    },
    evaluation,
    baselineCapturedAt: baseline?.createdAt ?? null,
    drift,
    approvals: phase.approvals,
  };
}

export type PhaseScopeChange = {
  workspaceId: string;
  teamId: string;
  phaseId: string;
  addIssueIds: string[];
  removeIssueIds: string[];
};

export async function validatePhaseScope(
  input: PhaseScopeChange,
  db: Prisma.TransactionClient = prisma,
) {
  if (!phasesEnabled()) throw new AuthError("Phase not found", "NOT_FOUND", 404);
  const { workspaceId, teamId, phaseId } = input;
  const phase = await db.projectPhase.findFirst({
    where: { id: phaseId, teamId, project: { teamId, team: { workspaceId } } },
    select: { projectId: true },
  });

  if (!phase) throw new AuthError("Phase not found", "NOT_FOUND", 404);
  const add = new Set(input.addIssueIds);
  const remove = new Set(input.removeIssueIds);

  if ([...add].some((id) => remove.has(id))) {
    throw new AuthError("An issue cannot be added and removed together", "BAD_REQUEST", 400);
  }
  const scope = { teamId, projectId: phase.projectId, team: { workspaceId }, archivedAt: null };
  const issues = await db.issue.findMany({
    where: { ...scope, id: { in: [...add, ...remove] } },
    select: { id: true, phaseId: true },
  });

  if (issues.length !== add.size + remove.size) {
    throw new AuthError("One or more issues were not found in the phase project", "NOT_FOUND", 404);
  }
  if (issues.some((issue) => remove.has(issue.id)
    ? issue.phaseId !== phaseId
    : issue.phaseId !== null && issue.phaseId !== phaseId)) {
    throw new AuthError("Issue phase assignment changed", "CONFLICT", 409);
  }

  return { scope, add: [...add], remove: [...remove] };
}

/** Prevalidate the entire batch, then guard each write against a concurrent move. */
export async function updatePhaseScope(input: PhaseScopeChange) {
  return prisma.$transaction(async (tx) => {
    const { scope, add, remove } = await validatePhaseScope(input, tx);
    const { phaseId } = input;

    if (add.length) {
      const result = await tx.issue.updateMany({
        where: { ...scope, id: { in: add }, OR: [{ phaseId: null }, { phaseId }] },
        data: { phaseId },
      });

      if (result.count !== add.length) {
        throw new AuthError("Issue phase assignment changed", "CONFLICT", 409);
      }
    }
    if (remove.length) {
      const result = await tx.issue.updateMany({
        where: { ...scope, id: { in: remove }, phaseId },
        data: { phaseId: null },
      });

      if (result.count !== remove.length) {
        throw new AuthError("Issue phase assignment changed", "CONFLICT", 409);
      }
    }

    return { ok: true as const };
  });
}

// ---- Analytics ----------------------------------------------------------------------------

export type PhaseAnalytics = {
  phaseId: string;
  name: string;
  status: PhaseStatus;
  position: number;
  startDate: Date | null;
  endDate: Date | null;
  scope: { total: number; done: number; overdue: number; percent: number };
  requirements: { total: number; satisfied: number; ready: boolean };
  approvals: { complete: number };
  drift: { added: number; removed: number } | null;
};

export type ProjectPhaseAnalytics = {
  phases: PhaseAnalytics[];
  milestones: Array<{
    id: string;
    name: string;
    targetDate: Date | null;
    phaseId: string | null;
  }>;
  timeline: { start: Date | null; end: Date | null };
};

/**
 * Phase analytics for a whole project: scope completion, overdue work, requirement
 * readiness, gate-approval status, and post-baseline drift per phase — plus the
 * milestone dates a roadmap view renders.
 */
export async function projectPhaseAnalytics(
  projectId: string,
  teamId: string,
): Promise<ProjectPhaseAnalytics> {
  await requireProjectInTeam(projectId, teamId);
  const phases = await prisma.projectPhase.findMany({
    where: { projectId },
    orderBy: { position: "asc" },
    select: { id: true },
  });
  const [issues, milestones] = await Promise.all([
    prisma.issue.findMany({
      where: { projectId, archivedAt: null, phaseId: { not: null } },
      select: { phaseId: true, status: true, dueDate: true },
    }),
    prisma.milestone.findMany({
      where: { projectId },
      select: { id: true, name: true, targetDate: true, phaseId: true },
      orderBy: { targetDate: "asc" },
    }),
  ]);
  const analyses = await Promise.all(
    phases.map(async (phase): Promise<PhaseAnalytics> => {
      const [report, approvals] = await Promise.all([
        phaseReport(phase.id, teamId),
        prisma.phaseApproval.count({
          where: {
            phaseId: phase.id,
            kind: "complete",
            approvedAt: { not: null },
          },
        }),
      ]);
      const issuesForPhase = issues.filter(
        (issue) => issue.phaseId === phase.id,
      );
      const total = issuesForPhase.length;
      const done = issuesForPhase.filter(
        (issue) => issue.status === "DONE",
      ).length;
      const overdue = issuesForPhase.filter(
        (issue) =>
          issue.dueDate &&
          issue.dueDate < new Date() &&
          issue.status !== "DONE" &&
          issue.status !== "CANCELLED",
      ).length;
      const satisfied = report.evaluation.requirements.filter(
        (requirement) => requirement.satisfied,
      ).length;

      return {
        phaseId: phase.id,
        name: report.phase.name,
        status: report.phase.status,
        position: phases.findIndex((p) => p.id === phase.id),
        startDate: null,
        endDate: null,
        scope: {
          total,
          done,
          overdue,
          percent: total === 0 ? 0 : Math.round((done / total) * 100),
        },
        requirements: {
          total: report.evaluation.requirements.length,
          satisfied,
          ready: report.evaluation.ready,
        },
        approvals: { complete: approvals },
        drift: report.drift
          ? {
              added: report.drift.scopeAdded.length,
              removed: report.drift.scopeRemoved.length,
            }
          : null,
      };
    }),
  );
  const dated = await prisma.projectPhase.findMany({
    where: { projectId },
    select: { id: true, startDate: true, endDate: true },
  });
  const byId = new Map(dated.map((row) => [row.id, row]));

  for (const analysis of analyses) {
    const row = byId.get(analysis.phaseId);

    analysis.startDate = row?.startDate ?? null;
    analysis.endDate = row?.endDate ?? null;
  }
  const starts = analyses.map((a) => a.startDate).filter(Boolean) as Date[];
  const ends = analyses.map((a) => a.endDate).filter(Boolean) as Date[];

  return {
    phases: analyses,
    milestones,
    timeline: {
      start: starts.length
        ? new Date(Math.min(...starts.map((d) => d.getTime())))
        : null,
      end: ends.length
        ? new Date(Math.max(...ends.map((d) => d.getTime())))
        : null,
    },
  };
}

// ---- Domain events -------------------------------------------------------------------------

/** Phase mutations announce themselves; handlers live in issue-event-handlers. */
async function notePhaseEvent(input: {
  teamId: string;
  userId?: string;
  type: string;
  phaseId: string;
  payload?: Record<string, unknown>;
}) {
  await emitDomainEvent(
    {
      teamId: input.teamId,
      type: input.type,
      actorId: input.userId,
      resourceType: "phase",
      resourceId: input.phaseId,
      payload: input.payload ?? {},
    },
    { bestEffort: true },
  );
}