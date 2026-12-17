import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { AuthError } from "@/lib/errors";
import { requireWrite, type McpContext } from "@/lib/mcp/context";
import {
  estimateField,
  normalizeLinearWrite,
  priorityField,
} from "@/lib/mcp/linear-inputs";
import { codeFromMessage } from "@/lib/mcp/verk-tool";
import { journal } from "@/lib/mcp/runs";
import { json } from "@/lib/mcp/tools/shared";
import * as issuesService from "@/lib/services/issues";

/** One issue of a batch: what create_issue takes, minus its own retry key. */
const issueInput = z.object({
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  status: z
    .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
    .optional(),
  priority: priorityField.optional(),
  cycleId: z.string().nullable().optional(),
  estimate: estimateField.optional(),
  dueDate: z.string().nullable().optional(),
  projectId: z.string().nullable().optional(),
  parentId: z.string().nullable().optional(),
  workflowStatusId: z.string().optional(),
  labelIds: z.array(z.string()).optional(),
  kind: z.enum(["TASK", "FEATURE"]).optional(),
  phaseId: z.string().nullable().optional(),
});

/**
 * Synchronous on purpose. Jobs here only run from a cron route, so a call that
 * returned a jobId would wait on a schedule this deployment may not have.
 */
const BATCH_LIMIT = 50;

type Created = {
  index: number;
  id: string;
  number: number;
  title: string;
};

type Failed = {
  index: number;
  title: string;
  error: { code: string; message: string };
};

export function registerBulkTools(server: McpServer, ctx: McpContext): void {
  server.registerTool(
    "bulk_create_issues",
    {
      title: "Create many issues",
      description: `Create up to ${BATCH_LIMIT} issues in one call, from a list, and report each one: created (with its id and number) or failed (with the reason). A failed issue does not stop the rest. Send idempotencyKey: a retried call then returns this result, and an issue that was already created is not created twice. Use when a plan, a meeting or an import produces several issues at once. Don't use when there is one issue (create_issue) or a task under a parent (create_sub_issue); above ${BATCH_LIMIT}, split into batches.`,
      inputSchema: { issues: z.array(issueInput).min(1).max(BATCH_LIMIT) },
    },
    async (args, extra) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      // With a key, every issue gets its own create receipt. A call that died
      // halfway can then be retried without creating the first half twice.
      const key = (extra as { verkIdempotencyKey?: string } | undefined)
        ?.verkIdempotencyKey;
      const created: Created[] = [];
      const failed: Failed[] = [];

      for (const [index, issue] of args.issues.entries()) {
        try {
          const row = await issuesService.createIssue(ctx.teamId, ctx.userId, {
            ...normalizeLinearWrite(issue),
            ...(key ? { clientMutationId: `${key}#${index}` } : {}),
          });

          created.push({
            index,
            id: row.id,
            number: row.number,
            title: row.title,
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);

          failed.push({
            index,
            title: issue.title,
            error: {
              code:
                error instanceof AuthError
                  ? error.code
                  : codeFromMessage(message),
              message,
            },
          });
        }
      }

      // One entry per issue the run made, so undo_run can take the batch back.
      await journal(
        ctx.teamId,
        ctx.userId,
        created.map((row) => ({ kind: "issue.create" as const, id: row.id })),
      );

      return json({ created, failed });
    },
  );
}
