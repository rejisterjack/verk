import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { json, resolveWorkspaceId } from "./shared";

import { AuthError } from "@/lib/errors";
import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { assertRole } from "@/lib/roles";

export function registerPersonalTools(server: McpServer, ctx: McpContext) {
  const { teamId, userId, role } = ctx;

  function member(write = false) {
    if (ctx.serviceAccount)
      throw new AuthError("Use a personal credential", "FORBIDDEN", 403);
    if (write) requireWrite(ctx, "MEMBER", ["issues:write"]);
    else assertRole(role, "MEMBER");
  }
  async function workspace() {
    const id = await resolveWorkspaceId(ctx);

    if (!id) throw new AuthError("Team unavailable", "NOT_FOUND", 404);

    return id;
  }
  const issueId = z.string().min(1);
  const iso = z.string().datetime({ offset: true });
  const time = z
    .string()
    .refine(
      (value) => iso.safeParse(value).success,
      "Expected an ISO timestamp with offset",
    );

  server.registerTool(
    "list_notifications",
    {
      title: "List my notifications",
      description:
        "50 per page from page 0. Use when checking your team inbox. Don't use when listing assigned issues (list_issues).",
      inputSchema: {
        view: z.enum(["all", "priority", "standard", "snoozed", "archived"]).optional(),
        unread: z.boolean().optional(),
        page: z.number().int().min(0).max(10000).optional(),
      },
    },
    async (args) => {
      member();
      const { workspaceInbox } = await import("@/lib/services/notifications");

      return json(
        await workspaceInbox(userId, await workspace(), {
          teamId,
          roleCap: role,
          view: args.view ?? "all",
          unread: args.unread ?? false,
          page: args.page ?? 0,
        }),
      );
    },
  );
  server.registerTool(
    "update_notifications",
    {
      title: "Manage my notifications",
      description:
        "Dismiss permanently or snooze until an ISO time with offset. Use when you have ids from list_notifications. Don't use when scheduling a new reminder (update_issue_schedule).",
      annotations: { destructiveHint: true },
      inputSchema: {
        ids: z.array(z.string().min(1)).min(1).max(50),
        action: z.enum([
          "read",
          "unread",
          "dismiss",
          "archive",
          "unarchive",
          "wake",
          "snooze",
        ]),
        until: time.optional(),
      },
    },
    async (args) => {
      member(true);
      if (
        args.action === "snooze" &&
        (!args.until || Date.parse(args.until) <= Date.now())
      )
        throw new AuthError("Choose a future time", "BAD_REQUEST", 400);
      const { updateInbox } = await import("@/lib/services/notifications");

      return json(
        await updateInbox(
          userId,
          await workspace(),
          args.ids,
          args.action,
          args.until ? new Date(args.until) : undefined,
          { teamId, roleCap: role },
        ),
      );
    },
  );
  server.registerTool(
    "get_issue_schedule",
    {
      title: "Get reminders and recurrence",
      description:
        "Private reminders and shared recurrence for one issue. Use when you need the revision for an edit. Don't use when checking delivered alerts (list_notifications).",
      inputSchema: { issueId },
    },
    async (args) => {
      member();
      const { issueSchedules } = await import("@/lib/services/issue-schedules");
      const schedule = await issueSchedules(teamId, userId, args.issueId, role);

      if (!schedule) throw new AuthError("Issue unavailable", "NOT_FOUND", 404);

      return json(schedule);
    },
  );
  server.registerTool(
    "update_issue_schedule",
    {
      title: "Schedule an issue or reminder",
      description:
        "Use remind with at and optional note for a personal reminder. Use repeat with at, frequency, every and IANA timeZone for a shared recurring issue. Use id and revision from get_issue_schedule to reschedule a reminder with at, cancel it, or pause, resume or stop a series. Use ISO times with offsets. Use when scheduling future work. Don't use when snoozing an existing notification (update_notifications).",
      annotations: { destructiveHint: true },
      inputSchema: {
        issueId,
        action: z.enum([
          "remind",
          "repeat",
          "reschedule",
          "cancel",
          "pause",
          "resume",
          "stop",
        ]),
        at: time.optional(),
        note: z.string().max(500).optional(),
        frequency: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]).optional(),
        every: z.number().int().min(1).max(365).optional(),
        timeZone: z.string().optional(),
        endsAt: time.optional(),
        id: z.string().min(1).optional(),
        revision: z.number().int().nonnegative().optional(),
      },
    },
    async (args) => {
      member(true);
      const { changeSchedule, issueSchedules } =
        await import("@/lib/services/issue-schedules");

      await changeSchedule(
        teamId,
        userId,
        args.issueId,
        args,
        new Date(),
        role,
      );

      return json({
        schedule: await issueSchedules(teamId, userId, args.issueId, role),
      });
    },
  );
  server.registerTool(
    "list_issue_state_history",
    {
      title: "List issue status history",
      description:
        "Ordered spans from page 0. The open span has no end. Use when measuring time in status. Don't use when reading only the current status (get_issue).",
      inputSchema: {
        issueId,
        page: z.number().int().min(0).max(10000).optional(),
      },
    },
    async (args) => {
      member();
      const { workspaceAccess } =
        await import("@/lib/services/workspace-access");
      const { prisma } = await import("@/lib/db");
      const scope = await workspaceAccess({
        teamId,
        workspaceId: await workspace(),
        userId,
        roleCap: role,
        readOnly: true,
      });
      const rows = await prisma.issueStateHistory.findMany({
        where: { issueId: args.issueId, issue: scope.issues },
        orderBy: [{ startedAt: "asc" }, { id: "asc" }],
        take: 51,
        skip: (args.page ?? 0) * 50,
      });

      return json({ intervals: rows.slice(0, 50), more: rows.length > 50 });
    },
  );
}
