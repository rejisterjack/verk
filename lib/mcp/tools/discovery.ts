import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpContext } from "@/lib/mcp/context";

import { z } from "zod";

import * as commentsService from "@/lib/services/comments";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";

/**
 * Finding work: search, duplicates, summaries and triage suggestions.
 */
export function registerDiscoveryTools(
  server: McpServer,
  ctx: McpContext,
): void {
  server.registerTool(
    "search",
    {
      title: "Search",
      description:
        'Search the whole team in one call: issues (title, description, comments), projects, initiatives, documents, customers, cycles and people. Words must all match. Use "quotes" for a phrase, -word to exclude, #12 to jump to an issue, and operators such as assignee:me, status:todo, label:bug, project:, cycle:current. Use when you have words rather than an id. Don\'t use when a filter is enough (list_issues) or when you need knowledge pages (search_knowledge).',
      inputSchema: {
        query: z.string(),
        limit: z.number().int().min(1).max(50).optional(),
      },
    },
    async (args) => {
      const { searchTeam } = await import("@/lib/services/search");
      const team = await (
        await import("@/lib/db")
      ).prisma.team.findUnique({
        where: { id: ctx.teamId },
        select: { slug: true },
      });
      const result = await searchTeam(
        ctx.teamId,
        team?.slug ?? "",
        args.query,
        {
          userId: ctx.userId,
          limit: args.limit,
        },
      );

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "summarize_issue",
    {
      title: "Summarize an issue",
      description:
        "A short summary of one issue and its discussion, from the configured model or a plain extract when there is none. Changes nothing. Use when you need to catch up on a long issue. Don't use when you need the exact words (list_comments) or a priority (suggest_triage).",
      inputSchema: { issueId: z.string() },
    },
    async (args) => {
      const { summarizeIssue } = await import("@/lib/ai");
      const { canSeeIssue } = await import("@/lib/services/guest-scope");
      const issue = await issuesService.getIssueById(ctx.teamId, args.issueId);

      if (!issue || !(await canSeeIssue(ctx.teamId, ctx.userId, issue))) {
        return {
          isError: true,
          content: [{ type: "text", text: "Issue not found" }],
        };
      }
      const thread = await commentsService.listComments(
        ctx.teamId,
        args.issueId,
        ctx.userId,
        ctx.role,
      );
      const result = await summarizeIssue({
        title: issue.title,
        description: issue.description,
        comments: thread,
      });

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "suggest_triage",
    {
      title: "Suggest priority and labels",
      description:
        "Suggest a priority and existing labels for a title and description. Changes nothing: apply the result yourself with create_issue or update_issue. Uses the configured model, or keyword rules when there is none. Use when new work is being filed or triaged. Don't use when a discussion needs summarizing (summarize_issue).",
      inputSchema: {
        title: z.string().min(1),
        description: z.string().optional(),
      },
    },
    async (args) => {
      const { suggestTriage } = await import("@/lib/ai");
      const labelList = await labelsService.listLabels(ctx.teamId);
      const result = await suggestTriage(
        args.title,
        args.description ?? "",
        labelList.map((label) => label.name),
      );

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "find_similar_issues",
    {
      title: "Find similar issues",
      description:
        "Existing issues whose title resembles a new one. Changes nothing. Use when you are about to call create_issue and want to avoid a duplicate. Don't use when you are searching in general (search), or when linking two issues you already know (add_relation with DUPLICATE).",
      inputSchema: { title: z.string() },
    },
    async (args) => {
      const { findSimilarIssues } = await import("@/lib/services/relations");
      const similar = await findSimilarIssues(ctx.teamId, args.title, {
        userId: ctx.userId,
        role: ctx.role,
      });

      return {
        content: [{ type: "text", text: JSON.stringify({ similar }, null, 2) }],
      };
    },
  );
}
