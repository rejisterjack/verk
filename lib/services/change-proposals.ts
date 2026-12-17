import { z } from "zod";

import {
  Prisma,
  type Role,
  type ServiceAccount,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { agentContextEnabled, knowledgeWorkspaceEnabled, phasesEnabled } from "@/lib/feature-flags";
import { assertRole } from "@/lib/rbac";
import { approvalRequirement } from "@/lib/services/approval-policies";
import { fingerprint } from "@/lib/mcp/canonical";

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

function checkAvailability(kind: ProposalInput["kind"]) {
  if (kind.startsWith("issue.")) return;
  if (!agentContextEnabled() ||
    (kind.startsWith("phase.") ? !phasesEnabled() : !knowledgeWorkspaceEnabled())) {
    throw new AuthError("Proposal kind not available", "NOT_FOUND", 404);
  }
}

function checkAccount(account: ServiceAccount, workspaceId: string, teamId?: string) {
  if (account.workspaceId !== workspaceId || account.revokedAt ||
    (account.expiresAt && account.expiresAt <= new Date()) ||
    !account.scopes.includes("proposals:write")) {
    throw new AuthError("Service account cannot propose changes", "FORBIDDEN", 403);
  }
  if (teamId && !serviceCanUseTeam(account, teamId)) {
    throw new AuthError("Team is outside this service account", "FORBIDDEN", 403);
  }
  assertRole(account.role, "MEMBER");
}

function checkMutationRole(data: ProposalInput, role: Role) {
  if (data.kind === "issue.archive" || (data.kind === "phase.transition" && data.payload.override)) {
    assertRole(role, "ADMIN");
  }
}

async function workspaceRole(workspaceId: string, userId: string, minimum: Role) {
  const membership = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true },
  });

  if (!membership) throw new AuthError("Workspace membership is required", "FORBIDDEN", 403);
  assertRole(membership.role, minimum);

  return membership.role;
}

async function teamRole(teamId: string, userId: string, minimum: Role) {
  const membership = await prisma.membership.findUnique({
    where: { userId_teamId: { userId, teamId } },
    select: { role: true },
  });

  if (!membership) throw new AuthError("Team membership is required", "FORBIDDEN", 403);
  assertRole(membership.role, minimum);

  return membership.role;
}

async function validateTargets(workspaceId: string, data: ProposalInput, actorId: string, account?: ServiceAccount, credentialTeamId?: string) {
  checkAvailability(data.kind);
  const teamId = "teamId" in data ? data.teamId : undefined;

  if (account) checkAccount(account, workspaceId, teamId);
  if (teamId && credentialTeamId && teamId !== credentialTeamId) {
    throw new AuthError("Team not found", "NOT_FOUND", 404);
  }
  if (teamId) await validateTeam(workspaceId, teamId);
  if (data.kind === "issue.create" || data.kind === "issue.update" || data.kind === "issue.archive") {
    const { teamId } = data;
    const scope = { teamId, team: { workspaceId } };

    if (data.kind !== "issue.create" && !await prisma.issue.findFirst({
      where: { ...scope, id: data.payload.issueId, archivedAt: null }, select: { id: true },
    })) throw new AuthError("Issue not found", "NOT_FOUND", 404);
    if (data.kind === "issue.archive") return;
    const patch = data.kind === "issue.update" ? data.payload.patch : data.payload;

    if (patch.projectId && !await prisma.project.findFirst({ where: { ...scope, id: patch.projectId }, select: { id: true } })) {
      throw new AuthError("Project not found", "NOT_FOUND", 404);
    }
    if (patch.cycleId && !await prisma.cycle.findFirst({ where: { ...scope, id: patch.cycleId }, select: { id: true } })) {
      throw new AuthError("Cycle not found", "NOT_FOUND", 404);
    }
    if (patch.assigneeId) await teamRole(teamId, patch.assigneeId, "MEMBER");

    return;
  }
  if (data.kind === "phase.updateScope") {
    const { validatePhaseScope } = await import("@/lib/services/phases");

    await validatePhaseScope({ workspaceId, teamId: data.teamId, ...data.payload });

    return;
  }
  if (data.kind === "phase.editRequirements" || data.kind === "phase.transition") {
    const phase = await prisma.projectPhase.findFirst({
      where: { id: data.payload.phaseId, teamId: data.teamId, project: { teamId: data.teamId, team: { workspaceId } } },
      select: { id: true },
    });

    if (!phase) throw new AuthError("Phase not found", "NOT_FOUND", 404);
    if (data.kind === "phase.editRequirements") {
      const { requireDocumentCapability } = await import("@/lib/services/knowledge-policy");

      const { validatePhaseRequirements } = await import("@/lib/services/phases");

      for (const requirement of data.payload.add) {
        if (requirement.type === "DOCUMENT" && requirement.documentId) {
          if (!knowledgeWorkspaceEnabled()) throw new AuthError("Document not found", "NOT_FOUND", 404);
          const doc = await prisma.document.findFirst({
            where: { id: requirement.documentId, archivedAt: null, workspaceId, teamId: data.teamId },
            select: { id: true },
          });

          if (!doc) throw new AuthError("Document not found", "NOT_FOUND", 404);
          await requireDocumentCapability(doc.id, { type: "user", userId: actorId }, "VIEW");
          if (account) await requireDocumentCapability(doc.id, servicePrincipal(account), "VIEW");
        }
      }
      await validatePhaseRequirements(data.payload.phaseId, data.teamId, data.payload.add, data.payload.removeRequirementIds);
    }

    return;
  }
  const { requireDocumentCapability, requireSpaceCapability } = await import("@/lib/services/knowledge-policy");
  const principals = [{ type: "user", userId: actorId } as const, ...(account ? [servicePrincipal(account)] : [])];

  if (data.kind === "knowledge.createPage") {
    const space = await prisma.knowledgeSpace.findFirst({
      where: { id: data.payload.spaceId, workspaceId, OR: [{ teamId: null }, { team: { workspaceId } }] },
      select: { id: true, teamId: true },
    });

    if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);
    if (credentialTeamId && space.teamId !== credentialTeamId) {
      throw new AuthError("Space not found", "NOT_FOUND", 404);
    }
    if (account?.allowedTeamIds.length && (!space.teamId || !serviceCanUseTeam(account, space.teamId))) {
      throw new AuthError("Space is outside this service account's teams", "FORBIDDEN", 403);
    }
    for (const principal of principals) await requireSpaceCapability(space.id, principal, "EDIT");

    return;
  }
  const page = await prisma.document.findFirst({
    where: { id: data.payload.pageId, workspaceId, archivedAt: null, team: { workspaceId }, space: { workspaceId } },
    select: { id: true, teamId: true, revision: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  if (credentialTeamId && page.teamId !== credentialTeamId) {
    throw new AuthError("Document not found", "NOT_FOUND", 404);
  }
  if (account) checkAccount(account, workspaceId, page.teamId);
  const capability = data.kind === "context.pin" || data.kind === "knowledge.deprecate" ? "MANAGE" :
    data.kind === "knowledge.approve" ? "COMMENT" : "EDIT";

  for (const principal of principals) await requireDocumentCapability(page.id, principal, capability);
  if (data.kind === "knowledge.updatePage" && data.payload.baseRevision !== undefined && data.payload.baseRevision !== page.revision) {
    throw new AuthError("Page revision changed", "STALE_REVISION", 412);
  }
  if (data.kind === "knowledge.submitReview") {
    for (const reviewerId of new Set(data.payload.reviewerIds)) {
      await workspaceRole(workspaceId, reviewerId, "GUEST");
      await requireDocumentCapability(page.id, { type: "user", userId: reviewerId }, "COMMENT");
    }
  }
  if (data.kind === "knowledge.approve") {
    const review = await prisma.documentReview.findFirst({
      where: { id: data.payload.reviewId, documentId: page.id },
      select: { status: true, reviewerIds: true },
    });

    if (!review) throw new AuthError("Review not found", "NOT_FOUND", 404);
    if (review.status !== "PENDING") throw new AuthError("Review is already decided", "REVIEW_SUPERSEDED", 409);
    if (!review.reviewerIds.includes(actorId)) {
      await requireDocumentCapability(page.id, { type: "user", userId: actorId }, "MANAGE");
    }
  }
  if (data.kind === "context.pin" && !await prisma.documentLink.findFirst({
    where: pinScope(workspaceId, page.teamId, data.payload), select: { id: true },
  })) throw new AuthError("Document link not found", "NOT_FOUND", 404);
}

function pinScope(workspaceId: string, teamId: string, payload: { pageId: string; documentId: string }): Prisma.DocumentLinkWhereInput {
  return {
    id: payload.documentId,
    documentId: payload.pageId,
    document: { workspaceId, teamId, archivedAt: null, team: { workspaceId }, space: { workspaceId } },
    AND: [
      { OR: [{ projectId: null }, { project: { teamId } }] },
      { OR: [{ initiativeId: null }, { initiative: { teamId } }] },
      { OR: [{ issueId: null }, { issue: { teamId, archivedAt: null } }] },
      { OR: [{ milestoneId: null }, { milestone: { project: { teamId } } }] },
      { OR: [{ phaseId: null }, { phase: { teamId, project: { teamId } } }] },
    ],
  };
}

function servicePrincipal(account: ServiceAccount) {
  return {
    type: "serviceAccount" as const,
    serviceAccountId: account.id,
    scopes: account.scopes,
    allowedSpaceIds: account.allowedSpaceIds,
  };
}

export async function createChangeProposal(input: {
  workspaceId: string;
  proposal: unknown;
  proposedById?: string;
  serviceAccount?: ServiceAccount;
  /** The authenticated team API key's boundary (workspace sessions omit it). */
  credentialTeamId?: string;
  /** One proposal per key per workspace — a duplicate returns the existing proposal. */
  idempotencyKey?: string | null;
  /** The context snapshot this proposal was derived from. */
  snapshotId?: string | null;
  /** The base revision/version the structured diff was computed against. */
  baseRevision?: number | null;
}) {
  const data = proposalSchema.parse(input.proposal);
  const teamId = "teamId" in data ? data.teamId : undefined;
  const actorId = input.serviceAccount?.createdById ?? input.proposedById;

  if (!actorId) throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  checkAvailability(data.kind);
  if (input.serviceAccount) checkAccount(input.serviceAccount, input.workspaceId, teamId);
  if (teamId) await teamRole(teamId, actorId, "MEMBER");
  await workspaceRole(input.workspaceId, actorId, "MEMBER");

  const requirement = await approvalRequirement(input.workspaceId, data.kind);
  if (input.serviceAccount && !requirement.required) {
    const requiredScope = data.kind.startsWith("issue.") ? "issues:write"
      : data.kind.startsWith("phase.") ? "plans:write" : null;

    if (requiredScope && !input.serviceAccount.scopes.includes(requiredScope)) {
      throw new AuthError("Service account cannot apply this kind of change", "FORBIDDEN", 403);
    }
    checkMutationRole(data, input.serviceAccount.role);
  }
  const create = async (db: Prisma.TransactionClient) => {
    if (input.idempotencyKey) {
      // Serialize creation for this key without rewriting existing proposal history.
      const key = JSON.stringify([input.workspaceId, input.idempotencyKey]);

      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
      const existing = await db.changeProposal.findFirst({
        where: { workspaceId: input.workspaceId, idempotencyKey: input.idempotencyKey },
      });

      if (existing) {
        if (input.credentialTeamId && !teamId) {
          await validateTargets(input.workspaceId, data, actorId, input.serviceAccount, input.credentialTeamId);
        }
        if (existing.serviceAccountId !== (input.serviceAccount?.id ?? null) ||
          (!input.serviceAccount && existing.proposedById !== actorId) ||
          existing.kind !== data.kind || existing.teamId !== (teamId ?? null) ||
          fingerprint(existing.payload) !== fingerprint(json(data.payload))) {
          throw new AuthError("Idempotency key is in use", "CONFLICT", 409);
        }

        return { proposal: existing, created: false };
      }
    }
    await validateTargets(input.workspaceId, data, actorId, input.serviceAccount, input.credentialTeamId);
    if (input.snapshotId && !await db.contextSnapshot.findFirst({
      where: {
        id: input.snapshotId,
        workspaceId: input.workspaceId,
        ...(teamId || input.credentialTeamId ? { teamId: teamId ?? input.credentialTeamId } : {}),
        ...(input.serviceAccount ? { serviceAccountId: input.serviceAccount.id } : { createdById: actorId, serviceAccountId: null }),
      },
      select: { id: true },
    })) throw new AuthError("Context snapshot not found", "NOT_FOUND", 404);
    const proposal = await db.changeProposal.create({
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

    return { proposal, created: true };
  };
  const { proposal, created } = input.idempotencyKey
    ? await prisma.$transaction(create)
    : await create(prisma);

  if (created && !requirement.required && input.serviceAccount) {
    await claimProposal(proposal, actorId, "APPROVED");

    return applyProposal(proposal, data, actorId, input.serviceAccount.role);
  }

  return proposal;
}

async function applyChange(
  workspaceId: string,
  data: ProposalInput,
  actorId: string,
  actorRole: Role,
) {
  if (data.kind === "issue.create" || data.kind === "issue.update" || data.kind === "issue.archive") {
    const issues = await import("@/lib/services/issues");

    if (data.kind === "issue.create") return issues.createIssue(data.teamId, actorId, data.payload);
    if (data.kind === "issue.archive") return issues.archiveIssue(data.teamId, data.payload.issueId, actorRole, actorId);

    return issues.updateIssue(data.teamId, data.payload.issueId, data.payload.patch, actorRole, actorId);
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
    const { updatePhaseScope } = await import("@/lib/services/phases");

    return updatePhaseScope({ workspaceId, teamId: data.teamId, ...data.payload });
  }
  if (data.kind === "phase.editRequirements") {
    const { editPhaseRequirements } = await import("@/lib/services/phases");

    return editPhaseRequirements(data.payload.phaseId, data.teamId, data.payload.add, data.payload.removeRequirementIds);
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
        reason: data.reason,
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

  const page = await prisma.document.findFirst({
    where: { id: data.payload.pageId, workspaceId, archivedAt: null },
    select: { teamId: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  const result = await prisma.documentLink.updateMany({
    where: pinScope(workspaceId, page.teamId, data.payload),
    data: { canonicalPin: data.payload.canonicalPin, pinnedById: data.payload.canonicalPin ? actorId : null },
  });

  if (result.count !== 1) throw new AuthError("Document link not found", "NOT_FOUND", 404);

  return result;
}

async function claimProposal(
  proposal: { id: string; workspaceId: string },
  actorId: string,
  status: "APPROVED" | "REJECTED",
) {
  const claimed = await prisma.changeProposal.updateMany({
    where: { id: proposal.id, workspaceId: proposal.workspaceId, status: "PENDING" },
    data: { status, reviewedById: actorId, reviewedAt: new Date() },
  });

  if (claimed.count !== 1) throw new AuthError("Proposal was already reviewed", "CONFLICT", 409);
}

async function proposalAccount(proposal: { workspaceId: string; serviceAccountId: string | null }) {
  if (!proposal.serviceAccountId) return undefined;
  const account = await prisma.serviceAccount.findFirst({
    where: { id: proposal.serviceAccountId, workspaceId: proposal.workspaceId },
  });

  if (!account) throw new AuthError("Service account is not available", "FORBIDDEN", 403);
  checkAccount(account, proposal.workspaceId);

  return account;
}

async function applyProposal(
  proposal: { id: string; workspaceId: string; serviceAccountId: string | null; proposedById: string | null },
  data: ProposalInput,
  actorId: string,
  actorRole: Role,
) {
  try {
    const account = await proposalAccount(proposal);
    const proposer = account?.createdById ?? proposal.proposedById;

    if (!proposer) throw new AuthError("Proposal author is not available", "FORBIDDEN", 403);
    await workspaceRole(proposal.workspaceId, proposer, "MEMBER");
    await workspaceRole(proposal.workspaceId, actorId, "MEMBER");
    const currentRole = "teamId" in data ? await teamRole(data.teamId, actorId, "MEMBER") : actorRole;

    if ("teamId" in data && proposer !== actorId) await teamRole(data.teamId, proposer, "MEMBER");
    if (proposer !== actorId) await validateTargets(proposal.workspaceId, data, proposer, account);
    await validateTargets(proposal.workspaceId, data, actorId, account);
    checkMutationRole(data, actorRole);
    checkMutationRole(data, currentRole);
    await applyChange(proposal.workspaceId, data, actorId, actorRole);
  } catch (error) {
    await prisma.changeProposal.update({
      where: { id: proposal.id, workspaceId: proposal.workspaceId, status: "APPROVED" },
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

  // If finalization fails, do not label the committed effect as failed or replay it.
  return prisma.changeProposal.update({
    where: { id: proposal.id, workspaceId: proposal.workspaceId, status: "APPROVED" },
    data: { status: "APPLIED", appliedAt: new Date(), lastError: null },
  });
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
  const role = await workspaceRole(input.workspaceId, input.reviewerId, requirement.minimumRole);
  const actorRole = proposal.teamId
    ? await teamRole(proposal.teamId, input.reviewerId, "MEMBER")
    : role;

  if (input.decision === "reject") {
    await claimProposal(proposal, input.reviewerId, "REJECTED");

    return prisma.changeProposal.findUniqueOrThrow({ where: { id: proposal.id } });
  }
  const data = proposalSchema.parse({
    kind: proposal.kind,
    teamId: proposal.teamId,
    payload: proposal.payload,
    reason: proposal.reason ?? undefined,
  });

  checkMutationRole(data, actorRole);
  await validateTargets(input.workspaceId, data, input.reviewerId, await proposalAccount(proposal));
  await claimProposal(proposal, input.reviewerId, "APPROVED");

  return applyProposal(proposal, data, input.reviewerId, actorRole);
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