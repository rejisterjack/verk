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
}) {
  const data = proposalSchema.parse(input.proposal);

  await validateTeam(input.workspaceId, data.teamId);
  if (
    input.serviceAccount &&
    !serviceCanUseTeam(input.serviceAccount, data.teamId)
  ) {
    throw new AuthError(
      "Team is outside this service account",
      "FORBIDDEN",
      403,
    );
  }
  if (input.proposedById) {
    const membership = await prisma.membership.findUnique({
      where: {
        userId_teamId: {
          userId: input.proposedById,
          teamId: data.teamId,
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
      teamId: data.teamId,
      serviceAccountId: input.serviceAccount?.id ?? null,
      proposedById: input.proposedById ?? null,
      kind: data.kind,
      payload: json(data.payload),
      reason: data.reason ?? null,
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

  return issues.archiveIssue(
    data.teamId,
    data.payload.issueId,
    actorRole,
    actorId,
  );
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
