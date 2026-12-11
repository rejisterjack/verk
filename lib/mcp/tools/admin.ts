import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { json } from "@/lib/mcp/tools/shared";

/**
 * Admin tools: automation rules and the audit log.
 */
export function registerAdminTools(server: McpServer, ctx: McpContext): void {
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
}
