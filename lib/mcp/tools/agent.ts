import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import {
  knowledgePrincipal,
  requireWrite,
  type McpContext,
} from "@/lib/mcp/context";
import { failureResult, json } from "@/lib/mcp/tools/shared";

/**
 * The agent protocol: claim an issue, keep the lease, report back, and work from a context pack.
 */
export function registerAgentTools(server: McpServer, ctx: McpContext): void {
  // ---- Delegating work to a coding agent: claim, keep alive, report back. ----

  server.registerTool(
    "claim_issue",
    {
      title: "Claim an issue to work on",
      description:
        "Take a lease on an issue so no other agent works on it: you become the assignee and it moves to In progress. Keep the lease alive with agent_heartbeat; it expires on its own (30 minutes by default) if you stop. Use when you start working an issue. Don't use when you only need to read it (get_issue).",
      inputSchema: {
        issueId: z.string(),
        leaseMinutes: z.number().int().min(1).max(240).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      try {
        const claims = await import("@/lib/services/agent-claims");

        return json(
          await claims.claimIssue(ctx.teamId, ctx.userId, args.issueId, {
            leaseMinutes: args.leaseMinutes,
            role: ctx.role,
          }),
        );
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "agent_heartbeat",
    {
      title: "Keep an issue claim alive",
      description:
        "Extend your lease on a claimed issue, optionally with a short progress note. leaseMinutes is 1 to 240. Use when you are working a claimed issue and the lease is running out. Don't use when the issue isn't claimed yet (claim_issue first), or when the work is over (report_result, release_issue).",
      inputSchema: {
        issueId: z.string(),
        leaseMinutes: z.number().int().min(1).max(240).optional(),
        note: z.string().max(2000).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      try {
        const claims = await import("@/lib/services/agent-claims");

        return json(
          await claims.heartbeat(ctx.teamId, ctx.userId, args.issueId, args),
        );
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "report_result",
    {
      title: "Report the outcome of a claimed issue",
      description:
        "Finish your claim. outcome completed posts your note as a comment and marks the issue Done when markDone is true; failed posts the reason and returns the issue to Todo, unassigned. result stores a structured summary (changed files, tests, risks). Use when the work is over, whether it succeeded or failed. Don't use when there is no result to report (release_issue).",
      inputSchema: {
        issueId: z.string(),
        outcome: z.enum(["completed", "failed"]),
        note: z.string().max(2000).optional(),
        resultUrl: z.string().url().optional(),
        markDone: z.boolean().optional(),
        /** Structured result — stored on the claim for review surfaces. */
        result: z
          .object({
            summary: z.string().max(2000).optional(),
            changedFiles: z.array(z.string().max(500)).max(50).optional(),
            tests: z.array(z.string().max(500)).max(50).optional(),
            evidence: z.array(z.string().max(500)).max(50).optional(),
            risks: z.array(z.string().max(500)).max(50).optional(),
            docUpdates: z.array(z.string().max(500)).max(50).optional(),
            reviewRequired: z.boolean().optional(),
          })
          .optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      try {
        const claims = await import("@/lib/services/agent-claims");

        return json(
          await claims.reportResult(ctx.teamId, ctx.userId, args.issueId, {
            ...args,
            role: ctx.role,
          }),
        );
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "release_issue",
    {
      title: "Give up a claimed issue",
      description:
        "Let go of a claimed issue without a result: it goes back to Todo, unassigned, for someone else. Use when you can't finish or are taken off the work. Don't use when the work is done or has failed with a reason (report_result).",
      inputSchema: { issueId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      try {
        const claims = await import("@/lib/services/agent-claims");

        return json(
          await claims.releaseClaim(
            ctx.teamId,
            ctx.userId,
            args.issueId,
            ctx.role,
          ),
        );
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "request_context",
    {
      title: "Request a deterministic context pack",
      description:
        "Build an immutable context pack for a target: issue, feature (parent issue), phase (gates and scope), project (plan and open work) or workspace (knowledge map). Returns Markdown plus a manifest with per-source revisions and a content hash, all permission-filtered. A pack over budget fails with CONTEXT_BUDGET_EXCEEDED (default 32k tokens, max 200k). Use when you are about to do work that needs more than the issue itself. Don't use when you only need to know whether things changed since: context_delta is cheaper.",
      inputSchema: {
        kind: z
          .enum(["issue", "feature", "phase", "project", "workspace"])
          .default("issue"),
        targetId: z.string(),
        tokenBudget: z.number().int().min(100).max(200_000).optional(),
        allowDrafts: z
          .boolean()
          .optional()
          .describe(
            "Include draft page content when no approved revision exists",
          ),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:read", "knowledge:read"]);
      try {
        const { buildContextSnapshot } =
          await import("@/lib/services/agent-context");
        const pack = await buildContextSnapshot(
          { kind: args.kind, id: args.targetId } as never,
          knowledgePrincipal(ctx),
          {
            createdById: ctx.userId,
            serviceAccountId: ctx.serviceAccount?.id,
            tokenBudget: args.tokenBudget,
            allowDrafts: args.allowDrafts,
            strictBudget: true,
          },
        );

        return {
          content: [
            {
              type: "text" as const,
              text: `---\nsnapshot: ${pack.snapshotId}\nhash: ${pack.contentHash}\ntokens: ${pack.tokenEstimate}/${pack.tokenBudget}\n---\n\n${pack.markdown}`,
            },
            // The pack is immutable, so it can be read again by URI instead of
            // being carried in the conversation: a host may drop the text above
            // and keep only this link.
            {
              type: "resource_link" as const,
              uri: `verk://context/${pack.snapshotId}`,
              name: "context_snapshot",
              description: `Context pack ${pack.snapshotId} (${pack.tokenEstimate} tokens). Read it again by URI instead of keeping it in the conversation`,
              mimeType: "text/markdown",
            },
          ],
          structuredContent: {
            snapshotId: pack.snapshotId,
            uri: `verk://context/${pack.snapshotId}`,
            hash: pack.contentHash,
            tokenEstimate: pack.tokenEstimate,
            tokenBudget: pack.tokenBudget,
            manifest: pack.manifest,
          },
        };
      } catch (error) {
        return failureResult(error);
      }
    },
  );

  server.registerTool(
    "context_delta",
    {
      title: "Check whether your context changed",
      description:
        "Compare a context snapshot's pinned revisions with the live sources. Returns which sources changed and a delta URI, so you refresh only what moved. Use when a heartbeat is due and you already hold a snapshot. Don't use when you have no snapshotId: request_context builds one.",
      inputSchema: { snapshotId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:read", "knowledge:read"]);
      try {
        const { contextDelta } = await import("@/lib/services/agent-context");

        return json(
          await contextDelta(args.snapshotId, knowledgePrincipal(ctx)),
        );
      } catch (error) {
        return failureResult(error);
      }
    },
  );
}
