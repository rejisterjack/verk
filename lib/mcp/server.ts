import type { Role } from "@/lib/generated/prisma/client";
import type { PolicyPrincipal } from "@/lib/services/knowledge-policy";

import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { assertRole } from "@/lib/roles";
import { AuthError } from "@/lib/errors";
import { AGENT_INSTRUCTIONS, withToolStandards } from "@/lib/mcp/verk-tool";
import * as commentsService from "@/lib/services/comments";
import * as cyclesService from "@/lib/services/cycles";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";

export type McpContext = {
  teamId: string;
  userId: string;
  /** The API key's effective role: its own role capped by its creator's team role. */
  role: Role;
  /** Present when authenticated with a workspace service-account credential. */
  serviceAccount?: {
    id: string;
    scopes: string[];
    allowedSpaceIds: string[];
    allowedTeamIds: string[];
  };
  /** The team's workspace, when known — workspace-scoped tools resolve it lazily otherwise. */
  workspaceId?: string;
};

/**
 * The policy principal for every knowledge/context surface. A service-account
 * credential acts as ITS OWN principal — scope ceiling plus space allowlist —
 * never as its creator: otherwise `knowledge:read` accounts could read anything
 * their creator can, and space allowlists would be advisory.
 */
export function knowledgePrincipal(ctx: McpContext): PolicyPrincipal {
  if (ctx.serviceAccount) {
    return {
      type: "serviceAccount",
      serviceAccountId: ctx.serviceAccount.id,
      scopes: ctx.serviceAccount.scopes,
      allowedSpaceIds: ctx.serviceAccount.allowedSpaceIds,
    };
  }

  return { type: "user", userId: ctx.userId };
}

/**
 * Every write tool calls this first. GUEST keys are read-only. Service accounts
 * must ALSO hold at least one of the tool's required scopes — the role alone is
 * never enough, so a `knowledge:read`-only account can never touch issue writes.
 */
export function requireWrite(
  ctx: McpContext,
  min: Role = "MEMBER",
  scopes?: readonly string[],
) {
  assertRole(ctx.role, min);

  if (
    ctx.serviceAccount &&
    scopes &&
    !scopes.some((scope) => ctx.serviceAccount!.scopes.includes(scope))
  ) {
    throw new AuthError(
      `This tool needs one of the scopes: ${scopes.join(", ")}`,
      "FORBIDDEN",
      403,
    );
  }
}

export function createVerkMcpServer(ctx: McpContext) {
  // Every tool registered below goes through the standards layer: annotations,
  // compact structured results, one error shape, and a request id. The guide
  // reaches the host once, when it connects.
  const server = withToolStandards(
    new McpServer(
      { name: "verk", version: "0.1.0" },
      { instructions: AGENT_INSTRUCTIONS },
    ),
  );

  server.registerTool(
    "list_issues",
    {
      title: "List issues",
      description:
        "One page of the team's issues, as { issues, nextCursor }. Narrow it with status, priority, cycleId, a text search, archived: true for archived issues, or filter for the rest (assignee, label, due date, parent and more). take sets the page size (1 to 100); when nextCursor is set, pass it back as cursor. Use when you need several issues or don't yet know which one. Don't use when you already have an issue number or id (get_issue), or when checking for a duplicate before creating (find_similar_issues).",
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
      },
    },
    async (args) => {
      const result = await issuesService.listIssues(ctx.teamId, args, {
        userId: ctx.userId,
      });

      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );

  server.registerTool(
    "get_issue",
    {
      title: "Get issue",
      description:
        "One issue with all its current fields, found by number (the team's issue number) or id. Use when you know exactly which issue you want. Don't use when you only have a title or a few words (search, or list_issues with search). An unknown id, or one you may not see, comes back as NOT_FOUND.",
      inputSchema: {
        number: z.number().int().optional(),
        id: z.string().optional(),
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

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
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
    "list_cycles",
    {
      title: "List cycles",
      description:
        "The team's cycles with their dates. Use when you need a cycleId for create_issue, update_issue or list_issues. Don't use when you want the issues in a cycle: call list_issues with that cycleId.",
      inputSchema: {},
    },
    async () => {
      const cycles = await cyclesService.listCycles(ctx.teamId);

      return {
        content: [{ type: "text", text: JSON.stringify({ cycles }, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_members",
    {
      title: "List members",
      description:
        "The team's members with their ids and roles. Read-only. Use when you need to turn a person's name into an assigneeId, or to see who holds a role. Don't use when a role has to change: that is done on the team's Members settings page.",
      inputSchema: {},
    },
    async () => {
      const members = await membersService.listMembers(ctx.teamId);

      return {
        content: [{ type: "text", text: JSON.stringify({ members }, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_projects",
    {
      title: "List projects",
      description:
        "The team's projects with their ids, status and dates. Use when you need a projectId for an issue, or to see what is planned. Don't use when you want a project's phases (list_phases) or its issues (list_issues filtered by project).",
      inputSchema: {},
    },
    async () => {
      const projects = await projectsService.listProjects(ctx.teamId);

      return {
        content: [
          { type: "text", text: JSON.stringify({ projects }, null, 2) },
        ],
      };
    },
  );

  server.registerTool(
    "create_project",
    {
      title: "Create project",
      description:
        "Create a project and return it. name is required; startDate and targetDate are ISO dates (2026-03-01) and the start can't be after the target. Use when a new stream of work has to be opened. Don't use when it is a single task (create_issue) or a goal that spans projects (create_initiative).",
      inputSchema: {
        name: z.string(),
        summary: z.string().optional(),
        startDate: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const project = await projectsService.createProject(ctx.teamId, args);

      return {
        content: [{ type: "text", text: JSON.stringify(project, null, 2) }],
      };
    },
  );

  server.registerTool(
    "update_project",
    {
      title: "Update project",
      description:
        "Change a project, by id, and return it: name, summary or status (BACKLOG, PLANNED, IN_PROGRESS, COMPLETED, CANCELLED). Send only the fields to change. Use when a project has to be renamed, described or moved along. Don't use when you are changing its issues (update_issue) or its dates: this tool has no date fields.",
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        summary: z.string().optional(),
        status: z
          .enum(["BACKLOG", "PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"])
          .optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { id, ...patch } = args;
      const project = await projectsService.updateProject(
        ctx.teamId,
        id,
        patch,
      );

      return {
        content: [{ type: "text", text: JSON.stringify(project, null, 2) }],
      };
    },
  );

  server.registerTool(
    "list_labels",
    {
      title: "List labels",
      description:
        "The team's labels with their ids, names and colors. Use when you need labelIds for create_issue or update_issue. Don't use when a label has to be created or renamed: that is done on the team's Labels settings page.",
      inputSchema: {},
    },
    async () => {
      const labels = await labelsService.listLabels(ctx.teamId);

      return {
        content: [{ type: "text", text: JSON.stringify({ labels }, null, 2) }],
      };
    },
  );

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
      );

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

      return { content: [{ type: "text", text: "deleted" }] };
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
    "list_statuses",
    {
      title: "List workflow statuses",
      description:
        "The team's workflow statuses in board order: id, name, type (backlog, unstarted, started, completed, canceled) and color. Use when you need a workflowStatusId for create_issue or update_issue, or the board's columns. Don't use when you are guessing an id: they differ per team.",
      inputSchema: {},
    },
    async () => {
      const { getWorkflow } = await import("@/lib/services/workflow");
      const statuses = await getWorkflow(ctx.teamId);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              statuses.map((s) => ({
                id: s.id,
                name: s.name,
                type: s.type,
                color: s.color,
              })),
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  server.registerTool(
    "create_status",
    {
      title: "Create workflow status",
      description:
        "Add a custom workflow status and return it: a name, a type (backlog, unstarted, started, completed, canceled) and an optional hex color. Admin keys only. Use when the board needs a column the team lacks. Don't use when an issue has to move (update_issue).",
      inputSchema: {
        name: z.string(),
        type: z.enum([
          "backlog",
          "unstarted",
          "started",
          "completed",
          "canceled",
        ]),
        color: z.string().optional().describe("Hex color like #6366f1"),
      },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      const { createWorkflowStatus } = await import("@/lib/services/workflow");
      const status = await createWorkflowStatus(ctx.teamId, args, ctx.role);

      return {
        content: [{ type: "text", text: JSON.stringify(status, null, 2) }],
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

  server.registerResource(
    "backlog",
    "verk://backlog",
    {
      description: "Current team backlog issues",
      mimeType: "application/json",
    },
    async () => {
      const result = await issuesService.listIssues(ctx.teamId, {
        status: ["BACKLOG", "TODO", "IN_PROGRESS"],
        take: 100,
      });

      return {
        contents: [
          {
            uri: "verk://backlog",
            mimeType: "application/json",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "cycles",
    "verk://cycles",
    {
      description: "Team cycles",
      mimeType: "application/json",
    },
    async () => {
      const cycles = await cyclesService.listCycles(ctx.teamId);

      return {
        contents: [
          {
            uri: "verk://cycles",
            mimeType: "application/json",
            text: JSON.stringify({ cycles }, null, 2),
          },
        ],
      };
    },
  );

  // ---- Planning surface: initiatives, releases, documents, customers, saved views. ----
  // Reads that can expose issue or customer detail need MEMBER, so a project-scoped guest key
  // cannot see more through these tools than it can through list_issues.
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  server.registerTool(
    "list_initiatives",
    {
      title: "List initiatives",
      description:
        "The team's initiatives with their parent, child count, target date, health and projects. Use when you need the goals above the projects. Don't use when you want the work inside one (list_projects, list_issues).",
      inputSchema: {},
    },
    async () =>
      json({ initiatives: await projectsService.listInitiatives(ctx.teamId) }),
  );

  server.registerTool(
    "create_initiative",
    {
      title: "Create initiative",
      description:
        "Create an initiative and return it. name is required; parentId nests it under another initiative and targetDate is an ISO date. Use when a goal spans projects. Don't use when it is a single project (create_project).",
      inputSchema: {
        name: z.string(),
        targetDate: z.string().nullable().optional(),
        parentId: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);

      return json(await projectsService.createInitiative(ctx.teamId, args));
    },
  );

  server.registerTool(
    "update_initiative",
    {
      title: "Update initiative",
      description:
        "Change an initiative, by id, and return it: rename it, move its target date or set health (ON_TRACK, AT_RISK, OFF_TRACK). Send only the fields to change. Use when a goal's status has to be kept current. Don't use when you are changing its projects (update_project).",
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        targetDate: z.string().nullable().optional(),
        health: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { id, ...patch } = args;

      return json(
        await projectsService.updateInitiative(ctx.teamId, id, patch),
      );
    },
  );

  server.registerTool(
    "list_releases",
    {
      title: "List releases",
      description:
        "The team's releases with their pipeline, current stage and the issues in each. Use when you need to see what is shipping and what is in it. Don't use when an issue has to move into a release (set_issue_release), or when none exists yet (create_release).",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { listReleases } = await import("@/lib/services/releases");

      return json({ releases: await listReleases(ctx.teamId) });
    },
  );

  server.registerTool(
    "create_release",
    {
      title: "Create release",
      description:
        "Create a release and return it, in a pipeline and stage (the first pipeline and its first stage when you pass none). Use when a new version has to be opened. Don't use when issues have to be added to it: call set_issue_release for each.",
      inputSchema: {
        name: z.string(),
        targetDate: z.string().nullable().optional(),
        pipelineId: z.string().optional(),
        stageId: z.string().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { createRelease } = await import("@/lib/services/releases");

      return json(await createRelease(ctx.teamId, args));
    },
  );

  server.registerTool(
    "set_issue_release",
    {
      title: "Put an issue in a release",
      description:
        "Put an issue in a release, by id, optionally at a stage of its pipeline; pass releaseId null to take it out. Returns the release. Repeating the same call is safe. Use when work has to be scheduled into a version. Don't use when the release itself is new (create_release).",
      inputSchema: {
        issueId: z.string(),
        releaseId: z.string().nullable(),
        stageId: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx);
      const { setIssueRelease } = await import("@/lib/services/releases");

      return json({
        release: await setIssueRelease(
          ctx.teamId,
          args.issueId,
          args.releaseId,
          args.stageId,
        ),
      });
    },
  );

  server.registerTool(
    "list_documents",
    {
      title: "List documents",
      description:
        "The team's documents with the project or initiative each belongs to. Use when you need a document's id, or where it lives. Don't use when a document has to be written: save_document creates and updates it.",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["knowledge:write"]);
      const { listTeamDocumentsForPrincipal } =
        await import("@/lib/services/knowledge-pages");

      return json({
        documents: await listTeamDocumentsForPrincipal(
          ctx.teamId,
          knowledgePrincipal(ctx),
        ),
      });
    },
  );

  server.registerTool(
    "save_document",
    {
      title: "Create or update a document",
      description:
        "Create a document, or update one when id is given, and return it. When updating, pass baseBody (the body you started from) so a save made in between is merged line by line instead of overwritten. projectId or initiativeId attaches it. Use when a document has to be written or edited. Don't use when the page is protected knowledge (propose_change).",
      inputSchema: {
        id: z.string().optional(),
        title: z.string(),
        body: z.string().optional(),
        baseBody: z.string().optional(),
        projectId: z.string().nullable().optional(),
        initiativeId: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { saveDocument } = await import("@/lib/services/surface");

      if (args.id) {
        // Knowledge pages answer to the knowledge policy, not just team membership.
        const { prisma: db } = await import("@/lib/db");
        const { requireDocumentCapability } =
          await import("@/lib/services/knowledge-policy");
        const existing = await db.document.findUnique({
          where: { id: args.id },
          select: { id: true, spaceId: true, teamId: true },
        });

        if (existing?.spaceId && existing.teamId === ctx.teamId) {
          await requireDocumentCapability(
            existing.id,
            knowledgePrincipal(ctx),
            "EDIT",
          );
        }
      }
      const { id, ...input } = args;

      return json(await saveDocument(ctx.teamId, ctx.userId, input, id));
    },
  );

  server.registerTool(
    "list_customers",
    {
      title: "List customers",
      description:
        "The team's customers and the requests each has made. Use when you need a customerId, or to review demand. Don't use when a request has to be recorded (add_customer_request) or a plan set (set_customer_value).",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { listCustomers } = await import("@/lib/services/surface");

      return json({ customers: await listCustomers(ctx.teamId) });
    },
  );

  server.registerTool(
    "add_customer_request",
    {
      title: "Record a customer request",
      description:
        "Record that a customer asked for something and return the request. Pass customerId, or customerName to use or create the customer by name; issueNumber links an existing issue. Use when demand has to be logged. Don't use when the issue itself is new (create_issue).",
      inputSchema: {
        customerId: z.string().optional(),
        customerName: z.string().optional(),
        body: z.string(),
        issueNumber: z.number().int().positive().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { addCustomerRequest, createCustomer, listCustomers } =
        await import("@/lib/services/surface");
      let customerId = args.customerId;

      if (!customerId) {
        const name = args.customerName?.trim();

        if (!name) {
          return {
            isError: true,
            content: [
              {
                type: "text" as const,
                text: "Pass customerId or customerName",
              },
            ],
          };
        }
        const existing = (await listCustomers(ctx.teamId)).find(
          (customer) => customer.name.toLowerCase() === name.toLowerCase(),
        );

        customerId = (existing ?? (await createCustomer(ctx.teamId, { name })))
          .id;
      }

      return json(
        await addCustomerRequest(ctx.teamId, customerId, {
          body: args.body,
          issueNumber: args.issueNumber,
        }),
      );
    },
  );

  server.registerTool(
    "list_views",
    {
      title: "List saved views",
      description:
        "The team's saved issue views: name, layout and the filter each stores. Pass a view's filter to list_issues to run it. Use when the team's own view of the work is what you need. Don't use when a simple list_issues filter is enough.",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "MEMBER");
      const { listViews } = await import("@/lib/services/views");

      return json({ views: await listViews(ctx.teamId) });
    },
  );

  // ---- Project dependencies and customer value. ----
  server.registerTool(
    "list_project_dependencies",
    {
      title: "List project dependencies",
      description:
        "Which projects depend on which, plus scheduling conflicts (a project that starts or is due before the one it waits on) and the projects ready to start. Use when dates are being set or work is about to start. Don't use when a dependency has to change (add_project_dependency, remove_project_dependency).",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "MEMBER");
      const service = await import("@/lib/services/project-dependencies");
      const [dependencies, report] = await Promise.all([
        service.listDependencies(ctx.teamId, ctx.userId),
        service.dependencyReport(ctx.teamId, ctx.userId),
      ]);

      return json({ dependencies, ...report });
    },
  );

  server.registerTool(
    "add_project_dependency",
    {
      title: "Make a project depend on another",
      description:
        "Make projectId depend on dependsOnId (the second should finish first) and return the dependency. Loops, duplicates and self-dependencies are refused. Use when one project can't start before another ends. Don't use when the link is between issues (add_relation).",
      inputSchema: { projectId: z.string(), dependsOnId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const service = await import("@/lib/services/project-dependencies");

      try {
        return json(
          await service.addDependency(
            ctx.teamId,
            args.projectId,
            args.dependsOnId,
            ctx.role,
          ),
        );
      } catch (error) {
        return {
          isError: true,
          content: [
            {
              type: "text" as const,
              text: error instanceof Error ? error.message : "Request failed",
            },
          ],
        };
      }
    },
  );

  server.registerTool(
    "remove_project_dependency",
    {
      title: "Remove a project dependency",
      description:
        "Stop projectId depending on dependsOnId. Use when the waiting project no longer has to wait. Don't use when the link is between issues: this tool only handles projects.",
      inputSchema: { projectId: z.string(), dependsOnId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const service = await import("@/lib/services/project-dependencies");

      await service.removeDependency(
        ctx.teamId,
        args.projectId,
        args.dependsOnId,
        ctx.role,
      );

      return json({ removed: true });
    },
  );

  server.registerTool(
    "set_customer_value",
    {
      title: "Set a customer's tier and revenue",
      description:
        "Set a customer's plan tier (free text) and annual revenue (whole currency units) and return the customer. Send only what changes; demand can then be ranked by revenue. Use when what a customer pays has to be recorded. Don't use when a request has to be logged (add_customer_request).",
      inputSchema: {
        customerId: z.string(),
        tier: z.string().optional(),
        arr: z.number().int().min(0).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { updateCustomerValue } = await import("@/lib/services/surface");
      const { customerId, ...value } = args;

      return json(
        await updateCustomerValue(ctx.teamId, customerId, value, ctx.role),
      );
    },
  );

  // ---- Admin tools: the same role the settings pages need. ----
  server.registerTool(
    "list_automations",
    {
      title: "List automations",
      description:
        "The team's automation rules: trigger, conditions, actions and run count. Admin keys only. Use when you need to know what fires when issues change. Don't use when a rule has to be changed: rules are edited on the team's Automations settings page.",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "ADMIN");
      const { listAutomations } = await import("@/lib/services/automations");

      return json({ automations: await listAutomations(ctx.teamId) });
    },
  );

  server.registerTool(
    "list_audit_log",
    {
      title: "List the audit log",
      description:
        "Who changed members, keys, hooks and settings, newest first. Filter by action and ISO day (YYYY-MM-DD); pass the returned nextCursor to page back. Admin keys only. Use when you need to know who made a change and when. Don't use when you need an issue's own history (list_comments).",
      inputSchema: {
        action: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        cursor: z.string().optional(),
        take: z.number().int().min(1).max(200).optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      const { listAuditLog } = await import("@/lib/services/audit");

      return json(await listAuditLog(ctx.teamId, args));
    },
  );

  // ---- Delegating work to a coding agent: claim, keep alive, report back. ----
  const claimText = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  const claimError = (error: unknown) => ({
    isError: true,
    content: [
      {
        type: "text" as const,
        text: error instanceof Error ? error.message : "Request failed",
      },
    ],
  });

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

        return claimText(
          await claims.claimIssue(ctx.teamId, ctx.userId, args.issueId, {
            leaseMinutes: args.leaseMinutes,
            role: ctx.role,
          }),
        );
      } catch (error) {
        return claimError(error);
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

        return claimText(
          await claims.heartbeat(ctx.teamId, ctx.userId, args.issueId, args),
        );
      } catch (error) {
        return claimError(error);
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

        return claimText(
          await claims.reportResult(ctx.teamId, ctx.userId, args.issueId, {
            ...args,
            role: ctx.role,
          }),
        );
      } catch (error) {
        return claimError(error);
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

        return claimText(
          await claims.releaseClaim(
            ctx.teamId,
            ctx.userId,
            args.issueId,
            ctx.role,
          ),
        );
      } catch (error) {
        return claimError(error);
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
        return claimError(error);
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

        return claimText(
          await contextDelta(args.snapshotId, knowledgePrincipal(ctx)),
        );
      } catch (error) {
        return claimError(error);
      }
    },
  );

  // ---- Phase + knowledge + proposal surface (stage 3) --------------------------------------

  async function resolveWorkspaceId(): Promise<string | null> {
    if (ctx.workspaceId) return ctx.workspaceId;

    return (
      (
        await (
          await import("@/lib/db")
        ).prisma.team.findUnique({
          where: { id: ctx.teamId },
          select: { workspaceId: true },
        })
      )?.workspaceId ?? null
    );
  }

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
        return claimError(error);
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
        return claimError(error);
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
        const workspaceId = await resolveWorkspaceId();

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
        return claimError(error);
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
        const proposal = await prisma.changeProposal.findFirst({
          where: { id: args.proposalId },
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
        return claimError(error);
      }
    },
  );

  // The advertised context URI is a real resource: reading verk://context/{snapshotId}
  // re-serves the exact stored pack (Markdown + manifest) through the same snapshot
  // authorization as the REST route — never a re-render from live data.
  server.registerResource(
    "context_snapshot",
    new ResourceTemplate("verk://context/{snapshotId}", {
      list: undefined,
    }),
    {
      title: "Context snapshot",
      description:
        "An immutable context snapshot: the exact Markdown pack and manifest an agent received when it claimed or requested context.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      try {
        const snapshotId = String(variables.snapshotId ?? "");
        const { getSnapshot } = await import("@/lib/services/agent-context");
        const snapshot = await getSnapshot(snapshotId, knowledgePrincipal(ctx));

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `${snapshot.markdown ?? "(snapshot predates stored content)"}\n\n---\n\n<!-- verk-context manifest\n${JSON.stringify(
                {
                  snapshotId: snapshot.snapshotId,
                  contentHash: snapshot.contentHash,
                  tokenBudget: snapshot.tokenBudget,
                  tokenEstimate: snapshot.tokenEstimate,
                  manifest: snapshot.manifest,
                },
                null,
                2,
              )}\n-->`,
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `Error: ${error instanceof Error ? error.message : "Snapshot not available"}`,
            },
          ],
        };
      }
    },
  );

  // Knowledge and planning resources: retrievable, access-controlled, and stable.
  server.registerResource(
    "knowledge_page",
    new ResourceTemplate("verk://knowledge/{pageId}", { list: undefined }),
    {
      title: "Knowledge page (approved revision)",
      description:
        "A knowledge page's approved revision — the canonical content agents should read. Access-checked through the knowledge policy.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      try {
        const { prisma } = await import("@/lib/db");
        const { requireDocumentCapability } =
          await import("@/lib/services/knowledge-policy");
        const pageId = String(variables.pageId ?? "");

        await requireDocumentCapability(
          pageId,
          knowledgePrincipal(ctx),
          "VIEW",
        );
        const page = await prisma.document.findUnique({
          where: { id: pageId },
          select: {
            title: true,
            lifecycle: true,
            approvedRevision: { select: { body: true } },
          },
        });

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `# ${page?.title ?? "Page"}\n\n${page?.approvedRevision?.body ?? "(no approved revision)"}`,
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `Error: ${error instanceof Error ? error.message : "Not available"}`,
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "issue",
    new ResourceTemplate("verk://issue/{issueId}", { list: undefined }),
    {
      title: "Issue",
      description:
        "One issue with its current state, readable within the team's permissions.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const issue = await issuesService.getIssueById(
          ctx.teamId,
          String(variables.issueId ?? ""),
        );

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(issue, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "project_phase",
    new ResourceTemplate("verk://phase/{phaseId}", { list: undefined }),
    {
      title: "Project phase",
      description:
        "A phase with its gate evaluation, baseline drift, and approvals (same payload as the phase detail API).",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const { phaseReport } = await import("@/lib/services/phases");
        const report = await phaseReport(
          String(variables.phaseId ?? ""),
          ctx.teamId,
        );

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(report, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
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
        const workspaceId = await resolveWorkspaceId();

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
        return claimError(error);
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
        return claimError(error);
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
        const workspaceId = await resolveWorkspaceId();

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
        return claimError(error);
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
        return claimError(error);
      }
    },
  );

  // The spec'd context templates are read-only: they serve the freshest existing
  // snapshot for a target through the same authorization as verk://context/{id}.
  // Building a pack is a mutation — that stays with the request_context tool.
  async function latestSnapshotText(kind: string, targetId: string) {
    const { prisma } = await import("@/lib/db");
    const row = await prisma.contextSnapshot.findFirst({
      where: { kind, targetId, teamId: ctx.teamId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!row) {
      return `No context snapshot exists for this ${kind} yet. Call the request_context tool (kind=${kind}, targetId=${targetId}) to build one.`;
    }
    const { getSnapshot } = await import("@/lib/services/agent-context");
    const snapshot = await getSnapshot(row.id, knowledgePrincipal(ctx));

    return `${snapshot.markdown ?? "(snapshot predates stored content)"}\n\n---\n\n<!-- verk-context manifest\n${JSON.stringify(
      {
        snapshotId: snapshot.snapshotId,
        contentHash: snapshot.contentHash,
        tokenBudget: snapshot.tokenBudget,
        tokenEstimate: snapshot.tokenEstimate,
        manifest: snapshot.manifest,
      },
      null,
      2,
    )}\n-->`;
  }

  for (const [name, kind] of [
    ["project_context", "project"],
    ["phase_context", "phase"],
    ["issue_context", "issue"],
  ] as const) {
    server.registerResource(
      name,
      new ResourceTemplate(`verk://${kind}/{targetId}/context`, {
        list: undefined,
      }),
      {
        title: `Latest ${kind} context snapshot`,
        description: `The freshest context snapshot for a ${kind}: the exact Markdown pack and manifest an agent received, access-checked. Read-only — request_context builds new packs.`,
        mimeType: "text/markdown",
      },
      async (uri, variables) => {
        try {
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "text/markdown",
                text: await latestSnapshotText(
                  kind,
                  String(variables.targetId ?? ""),
                ),
              },
            ],
          };
        } catch (error) {
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "text/markdown",
                text: `Error: ${error instanceof Error ? error.message : "Not available"}`,
              },
            ],
          };
        }
      },
    );
  }

  server.registerResource(
    "workspace_knowledge",
    new ResourceTemplate("verk://workspace/{workspaceId}/knowledge", {
      list: undefined,
    }),
    {
      title: "Workspace knowledge map",
      description:
        "The access-filtered map of a workspace's knowledge: every space the caller can see plus the recent pages feed. Page bodies come from verk://knowledge/{pageId}.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const workspaceId = String(variables.workspaceId ?? "");
        const current = await resolveWorkspaceId();

        if (!current || workspaceId !== current) {
          throw new Error("Workspace not accessible from this team");
        }
        const { listKnowledgeSpaces } =
          await import("@/lib/services/knowledge-spaces");
        const { recentKnowledgePages } =
          await import("@/lib/services/knowledge-pages");
        const principal = knowledgePrincipal(ctx);
        const [spaces, recentPages] = await Promise.all([
          listKnowledgeSpaces(workspaceId, principal),
          recentKnowledgePages(workspaceId, principal),
        ]);

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                { spaces, recentPages: recentPages.slice(0, 20) },
                null,
                2,
              ),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
      }
    },
  );

  return server;
}
