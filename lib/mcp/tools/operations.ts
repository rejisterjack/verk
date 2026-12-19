import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { automationInputSchema } from "@/lib/automations";
import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { json } from "@/lib/mcp/tools/shared";
import * as automationsService from "@/lib/services/automations";
import * as jobsService from "@/lib/services/jobs";
import {
  createWebhook,
  deleteWebhook,
  listDeliveries,
  listWebhooks,
  retryDelivery,
  setWebhookDisabled,
  webhookSchema,
} from "@/lib/services/webhooks";

/**
 * What the team's settings pages show an admin: automation rules, webhooks
 * and their deliveries, the job queue, and system diagnostics. ADMIN only, the
 * same role the pages need. The two creation tools take the services' own
 * schemas, so a rule holds exactly as it does in the app.
 */
export function registerOperationsTools(
  server: McpServer,
  ctx: McpContext,
): void {
  server.registerTool(
    "list_webhooks",
    {
      title: "List webhooks",
      description:
        "The team's outgoing webhooks: id, url, events and whether each is disabled. Admin keys only. Use when you need a webhook's id, or to see where Verk sends events. Don't use when you need to know whether a delivery arrived (list_webhook_deliveries).",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "ADMIN");

      return json({ webhooks: await listWebhooks(ctx.teamId) });
    },
  );

  server.registerTool(
    "create_webhook",
    {
      title: "Create a webhook",
      description:
        "Register a url for Verk to POST team events to. events defaults to the issue, comment, attachment, project and cycle events. The url is checked before it is stored. The response carries the signing secret this once: the list never shows it. Admin keys only. Use when another system has to react to changes in Verk. Don't use when the other system should be called once (call it directly): a webhook fires on every matching event from then on.",
      // The settings page's own rules: a valid url, and events.
      inputSchema: webhookSchema.shape,
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");

      return json(await createWebhook(ctx.teamId, ctx.userId, args));
    },
  );

  server.registerTool(
    "set_webhook_enabled",
    {
      title: "Turn a webhook on or off",
      description:
        "Turn one webhook on or off, by id. Returns it. Admin keys only. Use when the receiving system is down or being replaced and the events should pause. Don't use when it should be removed for good (delete_webhook).",
      inputSchema: { id: z.string(), enabled: z.boolean() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      const updated = await setWebhookDisabled(
        ctx.teamId,
        args.id,
        !args.enabled,
      );
      // Keep the transport response free of signing secrets even with a legacy service.
      const { secret, ...webhook } = updated as typeof updated & {
        secret?: string;
      };

      void secret;

      return json(webhook);
    },
  );

  server.registerTool(
    "delete_webhook",
    {
      title: "Delete a webhook",
      description:
        "Delete a webhook, by id. Its delivery log stays. Admin keys only. Use when the receiving system is gone for good. Don't use when it is only a pause (set_webhook_enabled).",
      inputSchema: { id: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      await deleteWebhook(ctx.teamId, args.id);

      return json({ deleted: true });
    },
  );

  server.registerTool(
    "list_webhook_deliveries",
    {
      title: "List webhook deliveries",
      description:
        "Recent deliveries of the team's webhooks, newest first: for each, the webhook, event, status, response code and error. Admin keys only. Use when a webhook did not arrive, or arrived wrong. Don't use when the webhook itself has to change.",
      inputSchema: { take: z.number().int().min(1).max(200).optional() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");

      return json({ deliveries: await listDeliveries(ctx.teamId, args.take) });
    },
  );

  server.registerTool(
    "retry_webhook_delivery",
    {
      title: "Send a webhook delivery again",
      description:
        "Send one failed delivery again, by deliveryId. A delivery that already succeeded is refused. Returns the delivery. Admin keys only. Use when the receiving system is back and the missed event matters. Don't use when it is not fixed yet: the retry fails the same way.",
      inputSchema: { deliveryId: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");

      return json({
        delivery: await retryDelivery(ctx.teamId, args.deliveryId),
      });
    },
  );
  server.registerTool(
    "create_automation",
    {
      title: "Create an automation rule",
      description:
        "Create an automation rule: when trigger fires for an issue that matches conditions (an issue filter tree; leave it out to match every issue), run actions in order. Up to 100 rules a team. Returns the rule with its id. Admin keys only. Use when the same change should happen without a person, every time, from now on. Don't use when the change is a one-off (update_issue, bulk_update_issues).",
      // The settings page's own rules, triggers and action shapes included.
      inputSchema: automationInputSchema.shape,
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");

      return json(
        await automationsService.createAutomation(
          ctx.teamId,
          ctx.userId,
          args,
          ctx.role,
        ),
      );
    },
  );

  server.registerTool(
    "set_automation_enabled",
    {
      title: "Turn an automation rule on or off",
      description:
        "Turn one automation rule on or off, by id. Returns the rule. Admin keys only. Use when a rule should pause without being deleted, or start again. Don't use when it is wrong for good (delete_automation).",
      inputSchema: { id: z.string(), enabled: z.boolean() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");

      return json(
        await automationsService.setAutomationEnabled(
          ctx.teamId,
          args.id,
          args.enabled,
          ctx.role,
        ),
      );
    },
  );

  server.registerTool(
    "delete_automation",
    {
      title: "Delete an automation rule",
      description:
        "Delete an automation rule, by id. Issues it already changed stay as they are. Admin keys only. Use when a rule is wrong for good. Don't use when it is only a pause (set_automation_enabled).",
      inputSchema: { id: z.string() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      await automationsService.deleteAutomation(ctx.teamId, args.id, ctx.role);

      return json({ deleted: true });
    },
  );

  server.registerTool(
    "list_jobs",
    {
      title: "List background jobs",
      description:
        "The team's background jobs, newest first (kind, status, attempts, last error), with the queue's health: how many are queued, running and failed. Jobs run from a cron route, so a job queued for a long time means that route is not being called. Admin keys only. Use when something that happens in the background has not happened. Don't use when the problem is one kind: list_webhook_deliveries and get_diagnostics go there.",
      inputSchema: { take: z.number().int().min(1).max(100).optional() },
    },
    async (args) => {
      requireWrite(ctx, "ADMIN");
      const [health, jobs] = await Promise.all([
        jobsService.jobHealth(ctx.teamId),
        jobsService.listJobs(ctx.teamId, args.take),
      ]);

      return json({ health, jobs });
    },
  );

  server.registerTool(
    "get_diagnostics",
    {
      title: "Check the team's system health",
      description:
        "Everything an admin needs to judge whether the team's background work is healthy: the queue, the events and their handlers, webhook deliveries, the database and the deployment's configuration. Never shows a credential. Admin keys only. Use when something is wrong and it is not clear where. Don't use when the problem is one kind: list_webhook_deliveries and list_jobs go deeper.",
      inputSchema: {},
    },
    async () => {
      requireWrite(ctx, "ADMIN");
      const { teamDiagnostics } = await import("@/lib/services/diagnostics");

      return json(await teamDiagnostics(ctx.teamId));
    },
  );
}
