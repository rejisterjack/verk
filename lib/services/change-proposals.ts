import { z } from "zod";

import {
  Prisma,
  type Role,
  type ServiceAccount,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { approvalRequirement } from "@/lib/services/approval-policies";

const proposalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("issue.create"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      title: z.string().trim().min(1).max(200),
      description: z.string().max(20_000).optional(),
      priority: z.enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"]).optional(),
      status: z
        .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
        .optional(),
      assigneeId: z.string().cuid().nullable().optional(),
      projectId: z.string().cuid().nullable().optional(),
      cycleId: z.string().cuid().nullable().optional(),
    }),
  }),
  z.object({
    kind: z.literal("issue.update"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      issueId: z.string().cuid(),
      patch: z
        .object({
          title: z.string().trim().min(1).max(200).optional(),
          description: z.string().max(20_000).optional(),
          priority: z
            .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
            .optional(),
          status: z
            .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
            .optional(),
          assigneeId: z.string().cuid().nullable().optional(),
          projectId: z.string().cuid().nullable().optional(),
          cycleId: z.string().cuid().nullable().optional(),
        })
        .refine(
          (value) => Object.keys(value).length > 0,
          "Patch cannot be empty",
        ),
    }),
  }),
  z.object({
    kind: z.literal("issue.archive"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({ issueId: z.string().cuid() }),
  }),
  // ---- Stage 3: knowledge, phase, and context proposals (workspace-scoped kinds carry
  // no teamId — the apply path anchors audit rows to the page's/space's team). ----
  z.object({
    kind: z.literal("knowledge.createPage"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      spaceId: z.string().cuid(),
      title: z.string().trim().min(1).max(160),
      body: z.string().max(50_000),
    }),
  }),
  z.object({
    kind: z.literal("knowledge.updatePage"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      pageId: z.string().cuid(),
      body: z.string().max(50_000),
      /** Stale-base detection: must match the page's current revision. */
      baseRevision: z.number().int().optional(),
    }),
  }),
  z.object({
    kind: z.literal("knowledge.submitReview"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      pageId: z.string().cuid(),
      reviewerIds: z.array(z.string().cuid()).max(20).default([]),
    }),
  }),
  z.object({
    kind: z.literal("knowledge.approve"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      pageId: z.string().cuid(),
      reviewId: z.string().cuid(),
    }),
  }),
  z.object({
    kind: z.literal("knowledge.deprecate"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({ pageId: z.string().cuid() }),
  }),
  z.object({
    kind: z.literal("phase.updateScope"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      phaseId: z.string().cuid(),
      addIssueIds: z.array(z.string().cuid()).max(50).default([]),
      removeIssueIds: z.array(z.string().cuid()).max(50).default([]),
    }),
  }),
  z.object({
    kind: z.literal("phase.editRequirements"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      phaseId: z.string().cuid(),
      add: z
        .array(
          z.object({
            type: z.enum([
              "ISSUE",
              "FEATURE",
              "MILESTONE",
              "DOCUMENT",
              "DEPENDENCY",
              "APPROVAL",
              "EVIDENCE",
            ]),
            issueId: z.string().cuid().optional(),
            milestoneId: z.string().cuid().optional(),
            documentId: z.string().cuid().optional(),
            dependsOnPhaseId: z.string().cuid().optional(),
            approverId: z.string().cuid().optional(),
            label: z.string().max(200).optional(),
          }),
        )
        .max(20)
        .default([]),
      removeRequirementIds: z.array(z.string().cuid()).max(20).default([]),
    }),
  }),
  z.object({
    kind: z.literal("phase.transition"),
    teamId: z.string().cuid(),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      phaseId: z.string().cuid(),
      to: z.enum(["PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"]),
      override: z.boolean().optional(),
    }),
  }),
  z.object({
    kind: z.literal("context.pin"),
    reason: z.string().trim().max(1_000).optional(),
    payload: z.object({
      pageId: z.string().cuid(),
      documentId: z.string().cuid(),
      canonicalPin: z.boolean(),
    }),
  }),
]);

type ProposalInput = z.infer<typeof proposalSchema>;

function json(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function validateTeam(workspaceId: string, teamId: string) {
  const team = await prisma.team.findFirst({
    where: { id: teamId, workspaceId },
    select: { id: true },
  });

  if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
}

function serviceCanUseTeam(account: ServiceAccount, teamId: string) {
  return (
    account.allowedTeamIds.length === 0 ||
    account.allowedTeamIds.includes(teamId)
  );
}

export async function createChangeProposal(input: {
  workspaceId: string;
  proposal: unknown;
  proposedById?: string;
  serviceAccount?: ServiceAccount;
  /** One proposal per key per workspace — a duplicate returns the existing proposal. */
  idempotencyKey?: string | null;
  /** The context snapshot this proposal was derived from. */
  snapshotId?: string | null;
  /** The base revision/version the structured diff was computed against. */
  baseRevision?: number | null;
}) {
  if (input.idempotencyKey) {
    const existing = await prisma.changeProposal.findFirst({
      where: {
        workspaceId: input.workspaceId,
        idempotencyKey: input.idempotencyKey,
      },
    });

    if (existing) return existing;
  }
  const data = proposalSchema.parse(input.proposal);
  const teamId = "teamId" in data ? data.teamId : undefined;

  if (teamId) await validateTeam(input.workspaceId, teamId);
  if (
    teamId &&
    input.serviceAccount &&
    !serviceCanUseTeam(input.serviceAccount, teamId)
  ) {
    throw new AuthError(
      "Team is outside this service account",
      "FORBIDDEN",
      403,
    );
  }
  if (input.proposedById && teamId) {
    const membership = await prisma.membership.findUnique({
      where: {
        userId_teamId: {
          userId: input.proposedById,
          teamId,
        },
      },
      select: { id: true },
    });

    if (!membership) {
      throw new AuthError("Team membership is required", "FORBIDDEN", 403);
    }
  }
  const proposal = await prisma.changeProposal.create({
    data: {
      workspaceId: input.workspaceId,
      teamId: teamId ?? null,
      serviceAccountId: input.serviceAccount?.id ?? null,
      proposedById: input.proposedById ?? null,
      kind: data.kind,
      payload: json(data.payload),
      reason: data.reason ?? null,
      idempotencyKey: input.idempotencyKey ?? null,
      snapshotId: input.snapshotId ?? null,
      baseRevision: input.baseRevision ?? null,
    },
  });
  const requirement = await approvalRequirement(input.workspaceId, data.kind);

  if (!requirement.required && input.serviceAccount) {
    return applyProposal(
      proposal.id,
      input.serviceAccount.createdById,
      input.serviceAccount.role,
      true,
    );
  }

  return proposal;
}

async function applyChange(
  data: ProposalInput,
  actorId: string,
  actorRole: Role,
) {
  const issues = await import("@/lib/services/issues");

  if (data.kind === "issue.create") {
    return issues.createIssue(data.teamId, actorId, data.payload);
  }
  if (data.kind === "issue.update") {
    return issues.updateIssue(
      data.teamId,
      data.payload.issueId,
      data.payload.patch,
      actorRole,
      actorId,
    );
  }
  if (data.kind === "issue.archive") {
    return issues.archiveIssue(
      data.teamId,
      data.payload.issueId,
      actorRole,
      actorId,
    );
  }
  // Knowledge and context kinds apply through the same services a human action uses —
  // the actor is the reviewer (or the auto-approver), authorized by the knowledge policy.
  if (data.kind === "knowledge.createPage") {
    const { createKnowledgePage } =
      await import("@/lib/services/knowledge-pages");

    return createKnowledgePage(
      actorId,
      { type: "user", userId: actorId },
      {
        spaceId: data.payload.spaceId,
        title: data.payload.title,
        body: data.payload.body,
        source: "AGENT",
      },
    );
  }
  if (data.kind === "knowledge.updatePage") {
    const { updateKnowledgePage } =
      await import("@/lib/services/knowledge-pages");

    return updateKnowledgePage(
      actorId,
      { type: "user", userId: actorId },
      data.payload.pageId,
      {
        body: data.payload.body,
        ...(data.payload.baseRevision !== undefined
          ? { revision: data.payload.baseRevision }
          : {}),
      },
    );
  }
  if (data.kind === "knowledge.submitReview") {
    const { requestPageReview } =
      await import("@/lib/services/knowledge-governance");

    return requestPageReview(
      actorId,
      { type: "user", userId: actorId },
      data.payload.pageId,
      data.payload.reviewerIds,
    );
  }
  if (data.kind === "knowledge.approve") {
    const { approvePageReview } =
      await import("@/lib/services/knowledge-governance");

    return approvePageReview(
      actorId,
      { type: "user", userId: actorId },
      data.payload.pageId,
      data.payload.reviewId,
    );
  }
  if (data.kind === "knowledge.deprecate") {
    const { deprecatePage } =
      await import("@/lib/services/knowledge-governance");

    return deprecatePage(
      actorId,
      { type: "user", userId: actorId },
      data.payload.pageId,
    );
  }
  // Phase kinds run through the phase service — gates, roles, and audits included.
  if (data.kind === "phase.updateScope") {
    const { setIssuePhase } = await import("@/lib/services/phases");

    for (const issueId of data.payload.addIssueIds) {
      await setIssuePhase(issueId, data.payload.phaseId);
    }
    for (const issueId of data.payload.removeIssueIds) {
      await setIssuePhase(issueId, null);
    }

    return { ok: true as const };
  }
  if (data.kind === "phase.editRequirements") {
    const { addPhaseRequirement, removePhaseRequirement } =
      await import("@/lib/services/phases");

    for (const requirementId of data.payload.removeRequirementIds) {
      await removePhaseRequirement(
        data.payload.phaseId,
        data.teamId,
        requirementId,
      );
    }
    for (const requirement of data.payload.add) {
      await addPhaseRequirement(data.payload.phaseId, data.teamId, requirement);
    }

    return { ok: true as const };
  }
  if (data.kind === "phase.transition") {
    const { transitionPhase } = await import("@/lib/services/phases");

    return transitionPhase(
      actorId,
      data.payload.phaseId,
      data.teamId,
      data.payload.to,
      {
        role: actorRole,
        override: data.payload.override,
      },
    );
  }
  // context.pin flips a document link's canonical pin under the knowledge policy.
  const { requireDocumentCapability } =
    await import("@/lib/services/knowledge-policy");

  await requireDocumentCapability(
    data.payload.pageId,
    {
      type: "user",
      userId: actorId,
    },
    "MANAGE",
  );

  return prisma.documentLink.updateMany({
    where: {
      documentId: data.payload.pageId,
      id: data.payload.documentId,
    },
    data: { canonicalPin: data.payload.canonicalPin, pinnedById: actorId },
  });
}

async function applyProposal(
  proposalId: string,
  actorId: string,
  actorRole: Role,
  autoApproved = false,
) {
  const proposal = await prisma.changeProposal.findUnique({
    where: { id: proposalId },
  });

  if (!proposal || (!autoApproved && proposal.status !== "APPROVED")) {
    throw new AuthError("Proposal cannot be applied", "INVALID_STATE", 409);
  }
  const data = proposalSchema.parse({
    kind: proposal.kind,
    teamId: proposal.teamId,
    payload: proposal.payload,
    reason: proposal.reason ?? undefined,
  });

  try {
    await applyChange(data, actorId, actorRole);

    return prisma.changeProposal.update({
      where: { id: proposal.id },
      data: {
        status: "APPLIED",
        appliedAt: new Date(),
        lastError: null,
        ...(autoApproved
          ? { reviewedById: actorId, reviewedAt: new Date() }
          : {}),
      },
    });
  } catch (error) {
    await prisma.changeProposal.update({
      where: { id: proposal.id },
      data: {
        status: "FAILED",
        lastError:
          error instanceof Error
            ? error.message.slice(0, 500)
            : "Proposal failed",
      },
    });
    throw error;
  }
}

export async function reviewChangeProposal(input: {
  workspaceId: string;
  proposalId: string;
  reviewerId: string;
  reviewerRole: Role;
  decision: "approve" | "reject";
}) {
  const proposal = await prisma.changeProposal.findFirst({
    where: {
      id: input.proposalId,
      workspaceId: input.workspaceId,
      status: "PENDING",
    },
  });

  if (!proposal) {
    throw new AuthError(
      "Proposal not found or already reviewed",
      "NOT_FOUND",
      404,
    );
  }
  const requirement = await approvalRequirement(
    input.workspaceId,
    proposal.kind,
  );

  assertRole(input.reviewerRole, requirement.minimumRole);
  const claimed = await prisma.changeProposal.updateMany({
    where: { id: proposal.id, status: "PENDING" },
    data: {
      status: input.decision === "approve" ? "APPROVED" : "REJECTED",
      reviewedById: input.reviewerId,
      reviewedAt: new Date(),
    },
  });

  if (!claimed.count) {
    throw new AuthError("Proposal was already reviewed", "CONFLICT", 409);
  }
  if (input.decision === "reject") {
    return prisma.changeProposal.findUniqueOrThrow({
      where: { id: proposal.id },
    });
  }

  const teamMembership = await prisma.membership.findUnique({
    where: {
      userId_teamId: {
        userId: input.reviewerId,
        teamId: proposal.teamId!,
      },
    },
    select: { role: true },
  });

  if (!teamMembership) {
    await prisma.changeProposal.update({
      where: { id: proposal.id },
      data: {
        status: "FAILED",
        lastError: "Reviewer is not a member of the target team",
      },
    });
    throw new AuthError("Team membership is required", "FORBIDDEN", 403);
  }

  return applyProposal(proposal.id, input.reviewerId, teamMembership.role);
}

export async function listChangeProposals(
  workspaceId: string,
  actorRole: Role,
  status?: "PENDING" | "APPROVED" | "REJECTED" | "APPLIED" | "FAILED",
) {
  assertRole(actorRole, "MEMBER");

  return prisma.changeProposal.findMany({
    where: { workspaceId, ...(status ? { status } : {}) },
    include: {
      serviceAccount: { select: { id: true, name: true, tokenPrefix: true } },
      proposedBy: { select: { id: true, name: true, email: true } },
      reviewedBy: { select: { id: true, name: true, email: true } },
      team: { select: { id: true, name: true, slug: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}
