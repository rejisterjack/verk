import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { journal } from "@/lib/mcp/runs";
import { json } from "@/lib/mcp/tools/shared";
import * as commentsService from "@/lib/services/comments";

/**
 * Comment tools: read and write the discussion on an issue.
 */
export function registerCommentTools(server: McpServer, ctx: McpContext): void {
  server.registerTool(
    "add_comment",
    {
      title: "Add comment",
      description:
        "Add a comment to an issue, by issueId, and return it. Use when a finding, question or progress note belongs in the discussion. Don't use when a status has to change (update_issue), or when reporting a claimed issue's result (report_result posts the note for you).",
      inputSchema: {
        issueId: z.string(),
        body: z.string(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const comment = await commentsService.addComment(
        ctx.teamId,
        args.issueId,
        ctx.userId,
        { body: args.body },
        ctx.role,
      );

      if (comment?.id) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "comment.create",
          id: comment.id,
        });
      }

      return {
        content: [{ type: "text", text: JSON.stringify(comment, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_comments",
    {
      title: "List comments",
      description:
        "Every comment on one issue, by issueId. Use when you are about to change an issue and need the discussion first. Don't use when you want the issue itself (get_issue), or comments across many issues (search covers them).",
      inputSchema: { issueId: z.string() },
    },
    async (args) => {
      const comments = await commentsService.listComments(
        ctx.teamId,
        args.issueId,
        ctx.userId,
        ctx.role,
      );

      return {
        content: [
          { type: "text", text: JSON.stringify({ comments }, null, 2) },
        ],
      };
    },
  );

  server.registerTool(
    "delete_comment",
    {
      title: "Delete comment",
      description:
        "Delete a comment, by commentId. Use when a comment should never have been posted. Don't use when it only needs a correction: post a new comment instead.",
      inputSchema: { commentId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      await commentsService.deleteComment(
        ctx.teamId,
        args.commentId,
        ctx.userId,
        ctx.role,
      );

      return json({ deleted: true });
    },
  );
}
