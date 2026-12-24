import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { json } from "@/lib/mcp/tools/shared";
import * as cyclesService from "@/lib/services/cycles";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import { listProjectStates } from "@/lib/services/project-states";
import * as projectsService from "@/lib/services/projects";

/**
 * The team's building blocks: statuses, labels, members, cycles and projects.
 */
export function registerTeamTools(server: McpServer, ctx: McpContext): void {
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
    "list_project_statuses",
    {
      title: "List project statuses",
      description:
        "The workspace's project statuses with their ids, in lifecycle order. Use when you need a statusId for create_project or update_project, or to see which custom statuses the team uses. Don't use when you want issue statuses (list_workflow_states) or the projects themselves (list_projects).",
      inputSchema: { includeArchived: z.boolean().optional() },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:read", "plans:write"]);
      return json({ statuses: await listProjectStates(ctx.teamId, args) });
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
      requireWrite(ctx, "GUEST", ["plans:read", "plans:write"]);
      const projects = await projectsService.listProjects(ctx.teamId, ctx.serviceAccount ? null : ctx.userId, ctx.role);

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
        statusId: z.string().min(1).nullish(),
        summary: z.string().optional(),
        initiativeId: z.string().nullish(),
        initiativeIds: z.array(z.string()).max(100).optional(),
        teamIds: z.array(z.string()).min(1).max(100).optional(),
        startDate: z.string().nullable().optional(),
        targetDate: z.string().nullable().optional(),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const project = await projectsService.createProject(
        ctx.teamId,
        args,
        ctx.role,
      );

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
        "Edit a project by id. Use when changing a project's name, summary, dates, status, teams, or initiatives. Don't use when creating a new project (use create_project) or editing an issue. Send initiativeIds to replace all initiative links and initiativeId to set the primary. Use revision to reject stale edits.",
      inputSchema: {
        id: z.string(),
        name: z.string().optional(),
        statusId: z.string().min(1).nullish(),
        summary: z.string().optional(),
        initiativeId: z.string().nullish(),
        initiativeIds: z.array(z.string()).max(100).optional(),
        teamIds: z.array(z.string()).min(1).max(100).optional(),
        revision: z.number().int().nonnegative().optional(),
        startDate: z.string().nullish(),
        targetDate: z.string().nullish(),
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
        ctx.role,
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

      // An object, like every other tool's answer: { statuses: [...] }.
      return json({
        statuses: statuses.map((s) => ({
          id: s.id,
          name: s.name,
          type: s.type,
          color: s.color,
        })),
      });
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
    "get_team",
    {
      title: "The team in one call",
      description:
        "The ids an agent needs before its first write, all in one call: workflow statuses (in board order), labels, members, projects and cycles. Each list is what its own list_ tool returns. Use when you have just connected, or when an id was refused as unknown. Don't use when you want the team's issues (list_issues), one issue with its discussion (get_issue), or anything outside these five lists.",
      inputSchema: {},
    },
    async () => {
      const { getWorkflow } = await import("@/lib/services/workflow");
      const [statuses, labels, members, projects, cycles] = await Promise.all([
        getWorkflow(ctx.teamId),
        labelsService.listLabels(ctx.teamId),
        membersService.listMembers(ctx.teamId),
        projectsService.listProjects(ctx.teamId),
        cyclesService.listCycles(ctx.teamId),
      ]);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                statuses: statuses.map((status) => ({
                  id: status.id,
                  name: status.name,
                  type: status.type,
                  color: status.color,
                })),
                labels,
                members,
                projects,
                cycles,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );
}