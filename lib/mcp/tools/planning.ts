import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import {
  knowledgePrincipal,
  requireWrite,
  type McpContext,
} from "@/lib/mcp/context";
import { json } from "@/lib/mcp/tools/shared";
import * as projectsService from "@/lib/services/projects";

/**
 * Planning around issues: initiatives, releases, documents, customers, saved views and project dependencies.
 */
export function registerPlanningTools(
  server: McpServer,
  ctx: McpContext,
): void {
  // ---- Planning surface: initiatives, releases, documents, customers, saved views. ----
  // Reads that can expose issue or customer detail need MEMBER, so a project-scoped guest key
  // cannot see more through these tools than it can through list_issues.

  server.registerTool(
    "list_initiatives",
    {
      title: "List initiatives",
      description:
        "The team's initiatives with their parent, child count, target date, health and projects. Use when you need the goals above the projects. Don't use when you want the work inside one (list_projects, list_issues).",
      inputSchema: {},
    },
    async () =>{requireWrite(ctx,"MEMBER",["plans:read","plans:write"]);return json({ initiatives: await projectsService.listInitiatives(ctx.teamId) })},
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
        parentId: z.string().nullable().optional(),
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

      return json({ releases: await listReleases(ctx.teamId, ctx) });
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

      return json(await createRelease(ctx.teamId, args, ctx));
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
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { setIssueRelease } = await import("@/lib/services/releases");

      return json({
        release: await setIssueRelease(
          ctx.teamId,
          args.issueId,
          args.releaseId,
          args.stageId,
          ctx,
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
      requireWrite(ctx, "MEMBER", ["plans:read", "plans:write"]);
      const { listCustomers } = await import("@/lib/services/surface");

      return json({ customers: await listCustomers(ctx.teamId, ctx) });
    },
  );

  server.registerTool(
    "get_customer",
    {
      title: "Get customer",
      description:
        "Read account details, contacts, visible requests and their update history. Use when inspecting a single customer by id. Don't use when searching or listing all customers (use list_customers).",
      inputSchema: { id: z.string().min(1) },
    },
    async ({ id }) => {
      requireWrite(ctx, "MEMBER", ["plans:read", "plans:write"]);
      const { customerAccount } =
        await import("@/lib/services/customer-requests");
      return json(await customerAccount(ctx.teamId, id, ctx));
    },
  );
  server.registerTool(
    "update_customer_request",
    {
      title: "Update customer request",
      description:
        "Edit request status, links and priority or add an internal update using the latest revision. Archive to revoke any shared link. Use when updating an existing customer request. Don't use when creating a new request.",
      inputSchema: {
        customerId: z.string(),
        requestId: z.string(),
        revision: z.number().int().nonnegative(),
        status: z
          .enum(["OPEN", "PLANNED", "IN_PROGRESS", "DELIVERED", "DECLINED"])
          .optional(),
        message: z.string().optional(),
        archived: z.boolean().optional(),
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        projectId: z.string().nullish(),
        issueId: z.string().nullish(),
        contactId: z.string().nullish(),
      },
    },
    async ({ customerId, requestId, ...data }) => {
      requireWrite(ctx, "MEMBER", ["plans:write"]);
      const { changeRequest } =
        await import("@/lib/services/customer-requests");
      return json(
        await changeRequest(ctx.teamId, customerId, requestId, ctx, data),
      );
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
        priority: z
          .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
          .optional(),
        projectId: z.string().optional(),
        contactId: z.string().optional(),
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
        const existing = (await listCustomers(ctx.teamId, ctx)).find(
          (customer) => customer.name.toLowerCase() === name.toLowerCase(),
        );

        customerId = (existing ?? (await createCustomer(ctx.teamId, { name })))
          .id;
      }

      return json(
        await addCustomerRequest(
          ctx.teamId,
          customerId,
          {
            body: args.body,
            issueNumber: args.issueNumber,
            priority: args.priority,
            projectId: args.projectId,
            contactId: args.contactId,
          },
          ctx,
        ),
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

      return json({ views: await listViews(ctx.teamId, ctx.userId) });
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
}
