import type { Role } from "@/lib/generated/prisma/client";
import type { PolicyPrincipal } from "@/lib/services/knowledge-policy";

import {
  McpServer,
  ResourceTemplate,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { assertRole } from "@/lib/roles";
import { AuthError } from "@/lib/errors";
import { withToolStandards } from "@/lib/mcp/verk-tool";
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
  // compact structured results, one error shape, and a request id.
  const server = withToolStandards(
    new McpServer({
      name: "verk",
      version: "0.1.0",
    }),
  );

  server.registerTool(
    "list_issues",
    {
      title: "List issues",
      description: "List issues in the team backlog with optional filters",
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
      description: "Get a single issue by number or id",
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
      description: "Create a new issue in the team",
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
      description: "Update an issue including status changes",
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
        "Archive an issue. It is hidden from lists and boards and permanently removed after 30 days unless restored",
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
      description: "Restore an archived issue",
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
        "Apply one change to up to 200 issues at once: update fields (status, priority, assignee, cycle, project, add or remove labels), archive, restore or delete. Returns which ids succeeded and which failed",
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
      description: "List sprint cycles for the team",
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
      description: "List team members (read-only)",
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
      description: "List projects for the team",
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
        "Create a project. Dates are ISO strings (2026-03-01); the start must not be after the target.",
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
      description: "Update a project by id",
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
      description: "List issue labels",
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
      description: "Add a comment to an issue",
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
      description: "List comments on an issue",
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
      description: "Delete a comment",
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
        "Relate two issues. DUPLICATE means issueId is a duplicate of toIssueId: it is cancelled and its watchers move to toIssueId. Blocking and parent loops are rejected",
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
        'Search the team across issues (title, description and comments), projects, initiatives, docs, customers, cycles and people. Words must all match; use "quotes" for a phrase, -word to exclude, ENG-12 or #12 to jump to an issue, and operators assignee:me, creator:, status:todo, priority:high, label:bug, project:, cycle:current, type:doc',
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
        "A short summary of an issue and its discussion (uses the configured model, or a plain extract when there is none). Read-only.",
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
        "Suggest a priority and existing labels for a title and description. Only a suggestion: nothing is changed. Uses the configured model, or keyword rules when there is none.",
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
        "The team's workflow statuses in board order, each with its id, name, type (backlog, unstarted, started, completed, canceled) and color. Use an id as workflowStatusId in create_issue or update_issue to put an issue in a custom status",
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
        "Add a custom workflow status (for example 'In review' of type started). Admin keys only",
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
        "Get an issue's parent, its sub-issues and how many sub-issues are finished",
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
        "Create an issue under a parent issue. It inherits the parent's project, cycle and labels when the team has that turned on",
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
        "Move an issue under a new parent, or pass parentId null to make it top-level. Loops are rejected",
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
        "Find existing issues whose title resembles a new one. Call before create_issue to avoid filing a duplicate",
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
        "List initiatives with their parent, child count, target date, health and projects",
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
        "Create an initiative. Pass parentId to nest it under another initiative; targetDate is an ISO date",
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
        "Rename an initiative, move its target date or set its health",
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
        "List releases with their pipeline, current stage and the issues in each",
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
        "Create a release in a pipeline (the first pipeline and its first stage by default)",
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
        "Move an issue into a release (and optionally a stage of its pipeline). Pass releaseId null to remove it from its release",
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
        "List team documents with their project or initiative and comments",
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
        "Create a document, or update one when id is given. Pass baseBody (the body you started from) when updating so a save made in between is merged by line instead of overwritten. Attach to a project or initiative with projectId / initiativeId",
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
      description: "List customers and the requests each has made",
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
        "Record that a customer asked for something, optionally linked to an issue by number. Pass customerName to create the customer on the fly",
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
        "List saved issue views (name, layout and the filter each stores). Pass a view's filter to list_issues to run it",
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
        "List which projects depend on which, plus scheduling conflicts (a project that starts or is due before the project it waits on) and the projects that are ready to start",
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
        "projectId depends on dependsOnId (the second should finish first). Loops, duplicates and self-dependencies are refused",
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
      description: "Stop projectId depending on dependsOnId",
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
        "Record a customer's plan (tier, free text) and annual revenue (whole currency units). Customer demand can then be ranked by revenue",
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
        "List the team's automation rules (trigger, conditions, actions, run count). Admin only",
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
        "Who changed members, keys, hooks and settings, newest first. Filter by action and ISO day (YYYY-MM-DD); pass the returned nextCursor to page back. Admin only",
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
        "Take a lease on an issue so no other agent works on it. You become the assignee and the issue moves to In progress. Keep the lease alive with agent_heartbeat; it runs out on its own (default 30 minutes) if you stop.",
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
        "Extend your lease on a claimed issue, optionally leaving a short progress note.",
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
        'Finish a claim. outcome "completed" posts your note as a comment (and marks the issue Done when markDone is true); "failed" posts the reason and returns the issue to Todo, unassigned.',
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
        "Let go of an issue without a result. It goes back to Todo, unassigned, for someone else.",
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
        "Build an immutable, permission-filtered context snapshot for a target: issue, feature (parent issue), phase (gates + scope), project (plan + open work), or workspace (knowledge map). Returns Markdown plus a JSON manifest with per-source revision pins and a content hash. Required and pinned sources are never dropped — over-budget packs fail with CONTEXT_BUDGET_EXCEEDED naming the oversized items. Default budget 32k, max 200k.",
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
        "Compare a context snapshot's pinned revisions against the live sources. Returns changed sources and a delta URI so you refresh only what moved — call it on heartbeats instead of re-requesting the whole pack.",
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
        "List a project's ordered phases with requirement stats. Pass ids to request_context kind=phase for gates and scope detail.",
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
        "Read a knowledge page's approved revision (the canonical version for agents). Set allowDrafts to fall back to the current draft when no approved revision exists. Access is policy-checked.",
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
        "Create a change proposal for a protected mutation. Kinds: knowledge.createPage {spaceId,title,body}, knowledge.updatePage {pageId,body,baseRevision?}, knowledge.submitReview {pageId,reviewerIds[]}, knowledge.approve {pageId,reviewId}, knowledge.deprecate {pageId}, phase.updateScope {phaseId,addIssueIds[],removeIssueIds[]}, phase.editRequirements {phaseId,add[],removeRequirementIds[]}, phase.transition {phaseId,to,override?}, context.pin {pageId,documentId,canonicalPin}. Pass an idempotencyKey to make retries safe and the snapshotId the change was derived from.",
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
        "Returns PENDING (awaiting human review), APPROVED, REJECTED, APPLIED (the change landed), or FAILED (with lastError).",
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
        "Full-text search over knowledge pages the caller can view. The ACL is applied before ranking, so inaccessible pages never appear or leak. Returns page ids, titles, lifecycle, space, and freshness — read bodies via get_knowledge_page or verk://knowledge/{pageId}.",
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
        "Evaluate every requirement of a phase's completion gate and return structured blockers — the same evaluation transitionPhase enforces. Read-only; use propose_change kind=phase.transition to act on it.",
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
        "Pin a knowledge page as canonical context for a target. Protected targets follow the approval policy: this creates a context.pin proposal that auto-applies when no approval is required and otherwise waits for human review.",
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
        "Request, approve, or reject a knowledge page review. Reviews target the page's exact current revision; approvals are policy-checked (knowledge:review scope for service accounts).",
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
