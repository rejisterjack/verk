import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { beginRun, endRun, undoRun } from "@/lib/mcp/runs";
import { failureResult, json } from "@/lib/mcp/tools/shared";

/** begin_run, end_run and undo_run: a way back from a span of agent work. */
export function registerRunTools(server: McpServer, ctx: McpContext): void {
  server.registerTool(
    "begin_run",
    {
      title: "Open an agent run",
      description:
        "Open a run. Until end_run, each change this key makes to issues, comments and links is recorded with the way to put it back, and undo_run reverses the lot. One run at a time per key: beginning again while one is open returns that run and how many changes it holds. While a run is open, each write makes one small lookup to find it. Use when you are about to make several changes and want a way back. Don't use when the change is one small edit (update_issue with a previewToken is enough).",
      inputSchema: {},
      // A report an agent may act on without reading prose: its shape is
      // declared, so a host can check it.
      outputSchema: {
        runId: z.string(),
        resumed: z.boolean(),
        ops: z.number(),
      },
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);

      return json(await beginRun(ctx.teamId, ctx.userId));
    },
  );

  server.registerTool(
    "end_run",
    {
      title: "Close an agent run",
      description:
        "Close the open run and say what it did: how many changes of each kind, and whether undo_run could take any of them back. Use when the work is finished, before you report it. Don't use when the work went wrong and should be reversed (undo_run closes the run itself).",
      inputSchema: {},
      outputSchema: {
        runId: z.string().optional(),
        ops: z.number().optional(),
        canUndo: z.boolean().optional(),
        changes: z.record(z.string(), z.number()).optional(),
        // When no run was open, the tool says so instead of failing.
        ended: z.boolean().optional(),
        note: z.string().optional(),
      },
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const ended = await endRun(ctx.teamId, ctx.userId);

      return ended
        ? json(ended)
        : json({ ended: false, note: "No run is open" });
    },
  );

  server.registerTool(
    "undo_run",
    {
      title: "Put an agent run back",
      description:
        "Put the latest run back, newest change first: fields return to their earlier values, labels return, issues and comments the run created are deleted, archives are undone. A change is skipped, and reported, when someone changed that issue after the run left it: their work stands. Returns what was undone, what was skipped and why. Never taken back, whatever the run did: notifications already sent, automations already run, webhooks already delivered, and an issue the run deleted. Use when a run went wrong and its changes should go. Don't use when only one change is wrong (change that one by hand), or when people have edited the issues since.",
      inputSchema: {},
      outputSchema: {
        runId: z.string(),
        undone: z.array(z.string()),
        skipped: z.array(z.object({ change: z.string(), reason: z.string() })),
        notUndone: z.array(
          z.object({
            tool: z.string(),
            id: z.string().optional(),
            note: z.string(),
          }),
        ),
        neverUndone: z.array(z.string()),
      },
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const report = await undoRun(ctx.teamId, ctx.userId, ctx.role);

      return report
        ? json(report)
        : failureResult(
            new Error("There is no run to undo. begin_run opens one."),
          );
    },
  );
}
