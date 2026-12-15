import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import {
  knowledgePrincipal,
  requireWrite,
  type McpContext,
} from "@/lib/mcp/context";
import {
  failureResult,
  json,
  resolveWorkspaceId,
} from "@/lib/mcp/tools/shared";

/**
 * Knowledge and phase tools: approved pages, protected change proposals, reviews and gate evaluation.
 */
export function registerKnowledgeTools(
  server: McpServer,
  ctx: McpContext,
): void {
  // ---- Phase + knowledge + proposal surface (stage 3) --------------------------------------

  server.registerTool(
    "list_phases",
    {
      title: "List project phases",
      description:
        "A project's phases in order, with requirement stats. Pass a phase id to request_context kind=phase for its gates and scope, or to evaluate_phase to check them. Use when you need to see how a project is staged. Don't use when a phase has to move: that is propose_change kind=phase.transition.",
      inputSchema: { projectId: z.string() },
    },
    async (args) => {
      try {
        const { listPhases } = await import("@/lib/services/phases");

        return json({ phases: await listPhases(args.projectId, ctx.teamId) });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "get_knowledge_page",
    {
      title: "Read a knowledge page",
      description:
        "Read a knowledge page's approved revision, the canonical version for agents, with its revision number and content hash. allowDrafts falls back to the current draft when nothing is approved. Access is policy-checked. Use when you need to read documentation or a spec. Don't use when you are looking for pages by topic (search_knowledge), or when the page has to change (propose_change).",
      inputSchema: {
        pageId: z.string(),
        allowDrafts: z.boolean().optional(),
      },
    },
    async (args) => {
      try {
        const { prisma } = await import("@/lib/db");
        const { requireDocumentCapability } =
          await import("@/lib/services/knowledge-policy");

        await requireDocumentCapability(
          args.pageId,
          knowledgePrincipal(ctx),
          "VIEW",
        );
        const page = await prisma.document.findUnique({
          where: { id: args.pageId },
          select: {
            id: true,
            title: true,
            lifecycle: true,
            revision: true,
            approvedRevisionId: true,
            currentRevisionId: true,
            approvedRevision: { select: { body: true, contentHash: true } },
            currentRevision: { select: { body: true, contentHash: true } },
          },
        });

        if (!page) throw new Error("Page not found");
        const revision =
          page.approvedRevision ??
          (args.allowDrafts ? page.currentRevision : null);

        return json({
          pageId: page.id,
          title: page.title,
          lifecycle: page.lifecycle,
          revision: page.revision,
          readingApproved: Boolean(page.approvedRevision),
          contentHash: revision?.contentHash ?? null,
          body: revision?.body ?? null,
        });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "propose_change",
    {
      title: "Propose a protected change",
      description:
        "Propose a protected change; it applies when a person approves. kind and payload: knowledge.createPage {spaceId,title,body}, knowledge.updatePage {pageId,body,baseRevision?}, knowledge.submitReview {pageId,reviewerIds[]}, knowledge.approve {pageId,reviewId}, knowledge.deprecate {pageId}, phase.updateScope {phaseId,addIssueIds[],removeIssueIds[]}, phase.editRequirements {phaseId,add[],removeRequirementIds[]}, phase.transition {phaseId,to,override?}, context.pin {pageId,documentId,canonicalPin}. idempotencyKey makes retries safe; snapshotId records the context it came from. Returns proposalId and status: poll with proposal_status. Use when a knowledge page or a phase gate has to change. Don't use when the change is an ordinary issue edit (update_issue) or a review (manage_review).",
      inputSchema: {
        kind: z.string(),
        payload: z.record(z.string(), z.unknown()),
        reason: z.string().max(1_000).optional(),
        idempotencyKey: z.string().max(200).optional(),
        snapshotId: z.string().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", [
        "issues:write",
        "plans:write",
        "knowledge:write",
      ]);
      try {
        const workspaceId = await resolveWorkspaceId(ctx);

        if (!workspaceId) throw new Error("Workspace not found");
        const { prisma } = await import("@/lib/db");
        const { createChangeProposal } =
          await import("@/lib/services/change-proposals");
        const serviceAccount = ctx.serviceAccount
          ? await prisma.serviceAccount.findUniqueOrThrow({
              where: { id: ctx.serviceAccount.id },
            })
          : undefined;
        const proposal = await createChangeProposal({
          workspaceId,
          proposal: {
            kind: args.kind,
            payload: args.payload,
            reason: args.reason,
            // Team-scoped kinds (issue.*, phase.*) bind to this endpoint's team.
            ...(args.kind.startsWith("phase.") || args.kind.startsWith("issue.")
              ? { teamId: ctx.teamId }
              : {}),
          },
          proposedById: ctx.userId,
          ...(serviceAccount ? { serviceAccount } : {}),
          idempotencyKey: args.idempotencyKey ?? null,
          snapshotId: args.snapshotId ?? null,
        });

        return json({
          proposalId: proposal.id,
          status: proposal.status,
          kind: proposal.kind,
        });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "proposal_status",
    {
      title: "Check a proposal's review status",
      description:
        "A proposal's review status: PENDING (waiting for a person), APPROVED, REJECTED, APPLIED (the change landed) or FAILED (with lastError). Use when you are waiting on a proposal. Don't use when the change can be applied directly, or to propose again while it is PENDING.",
      inputSchema: { proposalId: z.string() },
    },
    async (args) => {
      try {
        const { prisma } = await import("@/lib/db");
        const workspaceId = await resolveWorkspaceId(ctx);

        // Scoped to the caller's workspace: an id from another workspace is
        // answered exactly like one that does not exist, so a proposal's status
        // and error text cannot be read across the boundary.
        if (!workspaceId) throw new Error("Proposal not found");

        const proposal = await prisma.changeProposal.findFirst({
          where: { id: args.proposalId, workspaceId },
          select: {
            id: true,
            status: true,
            kind: true,
            lastError: true,
            appliedAt: true,
            reviewedAt: true,
          },
        });

        if (!proposal) throw new Error("Proposal not found");

        return json(proposal);
      } catch (error) {
        return failureResult(error);
      }
    },
  );
  // ---- Stage-5 parity: knowledge search, phase evaluation, context pinning,
  // review management, and the spec'd context/knowledge resource templates.
  server.registerTool(
    "search_knowledge",
    {
      title: "Search workspace knowledge",
      description:
        "Full-text search over the knowledge pages you may view. Access is checked before ranking, so pages you can't see never appear. Returns page ids, titles, lifecycle, space and freshness; read a body with get_knowledge_page. Use when you need documentation by topic. Don't use when you are looking for issues, projects or comments (search).",
      inputSchema: {
        query: z.string().min(1),
        spaceId: z.string().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async (args) => {
      try {
        const workspaceId = await resolveWorkspaceId(ctx);

        if (!workspaceId) throw new Error("Workspace not found");
        const { searchKnowledgePages } =
          await import("@/lib/services/knowledge-pages");
        const results = await searchKnowledgePages(
          workspaceId,
          knowledgePrincipal(ctx),
          { query: args.query, spaceId: args.spaceId, limit: args.limit },
        );

        return json({ results });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "evaluate_phase",
    {
      title: "Evaluate a phase gate",
      description:
        "Evaluate every requirement of a phase's completion gate and return structured blockers, the same check a transition enforces. Changes nothing. Use when a phase transition is about to be proposed. Don't use when the phase has to move: that is propose_change kind=phase.transition.",
      inputSchema: { phaseId: z.string() },
    },
    async (args) => {
      try {
        const { evaluatePhase } = await import("@/lib/services/phases");

        return json({
          evaluation: await evaluatePhase(args.phaseId, ctx.teamId),
        });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "pin_context",
    {
      title: "Pin a document into agent context",
      description:
        "Pin a knowledge page as canonical context for a target. On protected targets this opens a context.pin proposal that applies by itself when no approval is needed and otherwise waits for a person. idempotencyKey makes retries safe. Returns proposalId and status. Use when a page is the source of truth for a target. Don't use when the change is one of the other protected kinds (propose_change).",
      inputSchema: {
        pageId: z.string().cuid(),
        documentId: z.string().cuid(),
        canonicalPin: z.boolean(),
        reason: z.string().max(1_000).optional(),
        idempotencyKey: z.string().max(200).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["knowledge:write"]);
      try {
        const workspaceId = await resolveWorkspaceId(ctx);

        if (!workspaceId) throw new Error("Workspace not found");
        const { prisma } = await import("@/lib/db");
        const { createChangeProposal } =
          await import("@/lib/services/change-proposals");
        const serviceAccount = ctx.serviceAccount
          ? await prisma.serviceAccount.findUniqueOrThrow({
              where: { id: ctx.serviceAccount.id },
            })
          : undefined;
        const proposal = await createChangeProposal({
          workspaceId,
          proposal: {
            kind: "context.pin",
            payload: {
              pageId: args.pageId,
              documentId: args.documentId,
              canonicalPin: args.canonicalPin,
            },
            reason: args.reason,
          },
          proposedById: ctx.userId,
          ...(serviceAccount ? { serviceAccount } : {}),
          idempotencyKey: args.idempotencyKey ?? null,
          snapshotId: null,
        });

        return json({
          proposalId: proposal.id,
          status: proposal.status,
          kind: proposal.kind,
        });
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "manage_review",
    {
      title: "Manage a page review",
      description:
        "Request, approve or reject a knowledge page review. request needs reviewerIds; approve and reject need reviewId. A review targets the page's exact current revision. Returns reviewId and status. Use when a review has to be requested or decided. Don't use when the page itself has to change (propose_change kind=knowledge.updatePage).",
      inputSchema: {
        pageId: z.string(),
        action: z.enum(["request", "approve", "reject"]),
        reviewerIds: z.array(z.string()).optional(),
        reviewId: z.string().optional(),
        note: z.string().max(2_000).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["knowledge:write", "knowledge:review"]);
      try {
        const governance = await import("@/lib/services/knowledge-governance");
        const principal = knowledgePrincipal(ctx);

        if (args.action === "request") {
          if (!args.reviewerIds?.length) {
            throw new Error("reviewerIds is required for action=request");
          }
          const review = await governance.requestPageReview(
            ctx.userId,
            principal,
            args.pageId,
            args.reviewerIds,
          );

          return json({ reviewId: review.id, status: review.status });
        }
        if (!args.reviewId) {
          throw new Error("reviewId is required for approve/reject");
        }
        const review =
          args.action === "approve"
            ? await governance.approvePageReview(
                ctx.userId,
                principal,
                args.pageId,
                args.reviewId,
                args.note,
              )
            : await governance.rejectPageReview(
                ctx.userId,
                principal,
                args.pageId,
                args.reviewId,
                args.note,
              );

        return json({ reviewId: review.id, status: review.status });
      } catch (error) {
        return failureResult(error);
      }
    },
  );
}
