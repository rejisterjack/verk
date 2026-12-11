import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { requireWrite, type McpContext } from "@/lib/mcp/context";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";

/**
 * Issue tools: list, read, create, change, archive, bulk edits, sub-issues and relations.
 */
export function registerIssueTools(server: McpServer, ctx: McpContext): void {
  server.registerTool(
    "list_issues",
    {
      title: "List issues",
      description:
        "One page of the team's issues, as { issues, nextCursor, hasMore }. Narrow it with status, priority, cycleId, projectId, assigneeId, workflowStatusId, parentId, a text search, archived: true for archived issues, updatedSince for what changed after a time, or filter for anything else (label, due date and more). take sets the page size (1 to 100); when nextCursor is set, pass it back as cursor. withTotal adds the count of every matching issue. Use when you need several issues or don't yet know which one. Don't use when you already have an issue number or id (get_issue), or when checking for a duplicate before creating (find_similar_issues).",
      inputSchema: {
        status: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
          .optional(),
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        cycleId: z.string().optional(),
        search: z.string().optional(),
        archived: z
          .boolean()
          .optional()
          .describe("true lists archived issues instead of active ones"),
        filter: z
          .any()
          .optional()
          .describe(
            'Advanced filter. A group is {"op":"and"|"or","rules":[...]}; a condition is {"field","op","value"}. Fields: status, priority, estimate, assignee, creator, subscriber, project, cycle, milestone, parent, workflow_status, label, label_group, title, description, number, created, updated, due, blocked, has_sub_issues. Use "me" for yourself. Example: {"op":"and","rules":[{"field":"status","op":"in","value":["TODO","IN_PROGRESS"]},{"field":"due","op":"within_next","value":7}]}',
          ),
        take: z.number().int().min(1).max(100).optional(),
        cursor: z
          .string()
          .optional()
          .describe("The nextCursor returned with the previous page"),
        updatedSince: z
          .string()
          .datetime({ offset: true })
          .optional()
          .describe(
            "Only issues changed after this ISO time. Use it to catch up instead of reading everything again",
          ),
        withTotal: z
          .boolean()
          .optional()
          .describe(
            "Also return total, the number of issues that match the filters",
          ),
        projectId: z.string().optional(),
        assigneeId: z
          .string()
          .optional()
          .describe("Only issues assigned to this member id"),
        workflowStatusId: z
          .string()
          .optional()
          .describe("Only issues in this workflow status (from list_statuses)"),
        parentId: z
          .string()
          .optional()
          .describe("Only the sub-issues of this issue"),
        topLevel: z.boolean().optional().describe("true hides every sub-issue"),
        labelGroup: z.string().max(40).optional(),
      },
    },
    async (args) => {
      const result = await issuesService.listIssues(ctx.teamId, args, {
        userId: ctx.userId,
      });

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              { ...result, hasMore: result.nextCursor !== undefined },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "get_issue",
    {
      title: "Get issue",
      description:
        "One issue with all its current fields, found by number (the team's issue number) or id. Pass include to get its comments, subIssues or relations back in the same call. Use when you know exactly which issue you want. Don't use when you only have a title or a few words (search, or list_issues with search). An unknown id, or one you may not see, comes back as NOT_FOUND.",
      inputSchema: {
        number: z.number().int().optional(),
        id: z.string().optional(),
        include: z
          .array(z.enum(["comments", "subIssues", "relations"]))
          .optional()
          .describe(
            "Sections to return beside the issue, so one call replaces three: comments (the discussion), subIssues (parent, sub-issues and how many are finished), relations (links to other issues)",
          ),
      },
    },
    async (args) => {
      let issue = null;

      if (args.id) {
        issue = await issuesService.getIssueById(ctx.teamId, args.id);
      } else if (args.number) {
        issue = await issuesService.getIssueByNumber(ctx.teamId, args.number);
      }
      const { canSeeIssue } = await import("@/lib/services/guest-scope");

      if (!issue || !(await canSeeIssue(ctx.teamId, ctx.userId, issue))) {
        return {
          content: [{ type: "text", text: "Issue not found" }],
          isError: true,
        };
      }

      // Each section is its own query, so each is asked for by name.
      const wanted = args.include ?? [];
      const sections: Record<string, unknown> = {};

      if (wanted.includes("comments")) {
        const { listComments } = await import("@/lib/services/comments");

        sections.comments = await listComments(ctx.teamId, issue.id);
      }
      if (wanted.includes("subIssues")) {
        const { listSubIssues } = await import("@/lib/services/sub-issues");

        sections.subIssues = await listSubIssues(ctx.teamId, issue.id);
      }
      if (wanted.includes("relations")) {
        const { listRelations } = await import("@/lib/services/relations");

        sections.relations = await listRelations(ctx.teamId, issue.id);
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ ...issue, ...sections }, null, 2),
          },
        ],
      };
    },
  );

  server.registerTool(
    "create_issue",
    {
      title: "Create issue",
      description:
        "Create one issue and return the new row with its id and number. Only title is required. workflowStatusId (from list_statuses) overrides status, labelIds sets the labels, kind FEATURE makes it a parent for scoped tasks. Send clientMutationId so a retried call returns the same issue instead of a second one. Use when new work has to be filed. Don't use when the task belongs under a known parent (create_sub_issue applies the parent's project, cycle and labels).",
      inputSchema: {
        title: z.string(),
        description: z.string().optional(),
        status: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
          .optional(),
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        cycleId: z.string().nullable().optional(),
        estimate: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        parentId: z.string().nullable().optional(),
        workflowStatusId: z
          .string()
          .optional()
          .describe(
            "A workflow status id from list_statuses (overrides status)",
          ),
        labelIds: z.array(z.string()).optional(),
        kind: z
          .enum(["TASK", "FEATURE"])
          .optional()
          .describe(
            "FEATURE makes the issue a parent feature for scoped tasks",
          ),
        phaseId: z
          .string()
          .nullable()
          .optional()
          .describe("Assign the issue to a project phase"),
        clientMutationId: z.string().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { labelIds, ...rest } = args;
      const issue = await issuesService.createIssue(ctx.teamId, ctx.userId, {
        ...rest,
        labelIds,
      });

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );

  server.registerTool(
    "update_issue",
    {
      title: "Update issue",
      description:
        "Change one issue, by id, and return the updated row. Send only the fields to change; null clears a field; workflowStatusId (from list_statuses) overrides status; labelIds replaces the labels. Use when one issue has to be edited, moved or assigned. Don't use when the same change fits many issues (bulk_update_issues), when the issue should be hidden (archive_issue), or when you only have its number: this needs the id.",
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        description: z.string().optional(),
        status: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
          .optional(),
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        assigneeId: z.string().nullable().optional(),
        cycleId: z.string().nullable().optional(),
        estimate: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        projectId: z.string().nullable().optional(),
        workflowStatusId: z
          .string()
          .optional()
          .describe(
            "A workflow status id from list_statuses (overrides status)",
          ),
        labelIds: z.array(z.string()).optional(),
        kind: z.enum(["TASK", "FEATURE"]).optional(),
        phaseId: z
          .string()
          .nullable()
          .optional()
          .describe("Assign to (or clear from) a project phase"),
        clientMutationId: z.string().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { id, labelIds, ...patch } = args;

      if (labelIds) {
        await labelsService.setIssueLabels(
          ctx.teamId,
          id,
          labelIds,
          ctx.userId,
        );
      }
      const issue = await issuesService.updateIssue(
        ctx.teamId,
        id,
        patch,
        ctx.role,
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );

  server.registerTool(
    "archive_issue",
    {
      title: "Archive issue",
      description:
        "Archive an issue, by id, and return it. It leaves lists and boards and is deleted for good after 30 days unless restored. Use when work should be kept but hidden. Don't use when the work is simply finished (update_issue with status DONE). restore_issue undoes this within 30 days.",
      inputSchema: { id: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const issue = await issuesService.archiveIssue(
        ctx.teamId,
        args.id,
        ctx.role,
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );

  server.registerTool(
    "restore_issue",
    {
      title: "Restore issue",
      description:
        "Bring an archived issue back, by id, and return it. It returns to lists and boards with its number and history. Use when an archive has to be undone or archived work reopened. Don't use when the work was closed without archiving: set status back to TODO with update_issue.",
      inputSchema: { id: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const issue = await issuesService.restoreIssue(
        ctx.teamId,
        args.id,
        ctx.role,
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );

  server.registerTool(
    "bulk_update_issues",
    {
      title: "Bulk update issues",
      description:
        "Apply one change to 1 to 200 issues by id and report, per id, which succeeded and which failed. action is update, archive, restore or delete; patch holds the fields and labels to change. Use when the same change fits many issues. Don't use when it is one issue (update_issue) or when each issue needs a different change. delete is permanent, so prefer archive unless told otherwise.",
      inputSchema: {
        ids: z.array(z.string()).min(1).max(200),
        action: z.enum(["update", "archive", "restore", "delete"]).optional(),
        patch: z
          .object({
            status: z
              .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
              .optional(),
            priority: z
              .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
              .optional(),
            assigneeId: z.string().nullable().optional(),
            cycleId: z.string().nullable().optional(),
            projectId: z.string().nullable().optional(),
            dueDate: z.string().nullable().optional(),
            addLabelIds: z.array(z.string()).optional(),
            removeLabelIds: z.array(z.string()).optional(),
          })
          .optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const result = await issuesService.bulkUpdateIssues(
        ctx.teamId,
        args,
        ctx.role,
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "add_relation",
    {
      title: "Add relation",
      description:
        "Relate two issues by id and return the relation. type: BLOCKS, BLOCKED_BY, RELATED, PARENT, CHILD, DUPLICATE, DUPLICATED_BY. DUPLICATE cancels issueId and moves its watchers to toIssueId; blocking and parent loops are refused. Use when work blocks, duplicates or relates to other work. Don't use when you want sub-issues with progress counts (create_sub_issue, set_parent_issue).",
      inputSchema: {
        issueId: z.string(),
        toIssueId: z.string(),
        type: z.enum([
          "BLOCKS",
          "BLOCKED_BY",
          "RELATED",
          "PARENT",
          "CHILD",
          "DUPLICATE",
          "DUPLICATED_BY",
        ]),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { addRelation } = await import("@/lib/services/relations");
      const relation = await addRelation(
        ctx.teamId,
        args.issueId,
        { toIssueId: args.toIssueId, type: args.type },
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(relation, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_sub_issues",
    {
      title: "List sub-issues",
      description:
        "An issue's parent, its sub-issues and how many of them are finished, by id. Use when you need to see how a piece of work breaks down and how far it has got. Don't use when you want blocks or duplicate links, or when the parent has to change (set_parent_issue).",
      inputSchema: { id: z.string() },
    },
    async (args) => {
      const { listSubIssues } = await import("@/lib/services/sub-issues");
      const result = await listSubIssues(ctx.teamId, args.id);

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "create_sub_issue",
    {
      title: "Create sub-issue",
      description:
        "Create an issue under a parent and return it. It inherits the parent's project, cycle and labels when the team has that turned on. Use when work has to be broken into tasks. Don't use when the work is independent (create_issue), or when the issue already exists (set_parent_issue).",
      inputSchema: {
        parentId: z.string(),
        title: z.string(),
        description: z.string().optional(),
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        assigneeId: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { createSubIssue } = await import("@/lib/services/sub-issues");
      const { parentId, ...rest } = args;
      const issue = await createSubIssue(
        ctx.teamId,
        parentId,
        ctx.userId,
        rest,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );

  server.registerTool(
    "set_parent_issue",
    {
      title: "Set parent issue",
      description:
        "Move an issue under a new parent, by id, or pass parentId null to make it top-level. Returns the issue; parent loops are refused. Use when an existing issue has to be attached to a parent, or detached. Don't use when the sub-issue is new (create_sub_issue).",
      inputSchema: { id: z.string(), parentId: z.string().nullable() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { setParent } = await import("@/lib/services/sub-issues");
      const issue = await setParent(
        ctx.teamId,
        args.id,
        args.parentId,
        ctx.role,
        ctx.userId,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );
}
