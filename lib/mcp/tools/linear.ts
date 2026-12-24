import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { McpContext } from "@/lib/mcp/context";
import { json } from "@/lib/mcp/tools/shared";

const ref = z.string().trim().min(1).max(250);
const team = ref.optional();
const paging = {
  limit: z.number().int().min(1).max(100).optional(),
  cursor: ref.optional(),
};
const find = { ...paging, query: ref.optional() };
const fields = {
  team,
  assignee: ref.nullish(),
  project: ref.nullish(),
  state: ref.optional(),
  cycle: ref.nullish(),
  parentId: ref.nullish(),
  milestone: ref.nullish(),
  priority: z.number().int().min(0).max(4).optional(),
};
const labels = z.array(ref).max(100).optional();
const outputSchema = z.looseObject({});
const read = { readOnlyHint: true, openWorldHint: false, idempotentHint: true };
const destroy = { readOnlyHint: false, destructiveHint: true };

export function registerLinearTools(server: McpServer, ctx: McpContext) {
  const service = async (team?: string) =>
    (await import("@/lib/services/linear-tools")).linearTools(ctx, team);
  server.registerTool(
    "whoami",
    {
      description: "Show the authenticated principal, team and workspace.",
      annotations: read,
      inputSchema: {},
      outputSchema,
    },
    async () => json(await (await service()).identity()),
  );
  server.registerTool(
    "get_workspace",
    {
      description: "Get the current workspace.",
      inputSchema: {},
      outputSchema,
    },
    async () => json((await service()).workspace()),
  );
  for (const [name, kind] of [
    ["list_teams", "team"],
    ["list_users", "user"],
    ["list_projects", "project"],
    ["list_project_statuses", "projectStatus"],

    ["list_issue_statuses", "status"],
    ["list_templates", "template"],
    ["list_custom_views", "view"],
  ] as const) {
    server.registerTool(
      name,
      {
        description:
          "List " + kind + " records visible in the authenticated team.",
        inputSchema: { team, ...find },
        outputSchema,
      },
      async (a) => json(await (await service(a.team)).catalog(kind, a)),
    );
  }
  for (const [name, kind] of [
    ["get_team", "team"],
    ["get_user", "user"],
    ["get_project", "project"],
  ] as const) {
    server.registerTool(
      name,
      {
        description:
          "Get a " +
          kind +
          " by id or name. User references also accept email or me.",
        inputSchema: { query: ref },
        outputSchema,
      },
      async (a) =>
        json(
          await (
            await service(kind === "team" ? a.query : undefined)
          ).catalog(kind, {}, kind === "team" ? ctx.teamId : a.query),
        ),
    );
  }
  server.registerTool(
    "get_template",
    {
      description: "Get issue template defaults by id or name.",
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).catalog("template", {}, a.id)),
  );
  server.registerTool(
    "get_issue_status",
    {
      description: "Find one team workflow status by id or name.",
      inputSchema: { team, id: ref.optional(), name: ref.optional() },
      outputSchema,
    },
    async (a) => {
      const ref = a.id ?? a.name;
      if (!ref) throw new Error("Supply a status id or name");
      return json(await (await service(a.team)).catalog("status", {}, ref));
    },
  );
  server.registerTool(
    "list_cycles",
    {
      description: "List cycles for the authenticated team.",
      inputSchema: {
        team,
        ...paging,
        type: z.enum(["current", "previous", "next"]).optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).catalog("cycle", a)),
  );
  server.registerTool(
    "list_milestones",
    {
      description: "List project milestones in order.",
      inputSchema: { project: ref, ...find },
      outputSchema,
    },
    async (a) => json(await (await service()).catalog("milestone", a)),
  );
  server.registerTool(
    "get_milestone",
    {
      description: "Get a milestone by project and id or name.",
      inputSchema: { project: ref, query: ref },
      outputSchema,
    },
    async (a) =>
      json(
        await (
          await service()
        ).catalog("milestone", { project: a.project }, a.query),
      ),
  );

  server.registerTool(
    "list_issues",
    {
      description:
        "List or search accessible issues. Use me for yourself, null for unassigned, and cursor for the next page.",
      inputSchema: {
        ...find,
        ...fields,
        creator: ref.optional(),
        label: ref.optional(),
        includeArchived: z.boolean().optional(),
        orderBy: z.enum(["createdAt", "updatedAt"]).optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).list(a)),
  );
  server.registerTool(
    "get_issue",
    {
      description:
        "Get an issue by id or identifier, including attachments and optionally relations.",
      inputSchema: { id: ref, includeRelations: z.boolean().optional() },
      outputSchema,
    },
    async (a) => json(await (await service()).get(a.id, a.includeRelations)),
  );
  server.registerTool(
    "save_issue",
    {
      description:
        "Create with team and title or template. Update with id. Use labels to replace all, or addLabels and removeLabels to change individual labels. Pass expectedRevision to reject stale edits.",
      inputSchema: {
        ...fields,
        id: ref.optional(),
        template: ref.optional(),
        title: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(20000).nullish(),
        estimate: z.number().int().min(0).nullish(),
        dueDate: z.iso.date().nullish(),
        startDate: z.iso.date().nullish(),
        labels,
        addLabels: labels,
        removeLabels: labels,
        expectedRevision: z.number().int().nonnegative().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).save(a)),
  );
  server.registerTool(
    "list_comments",
    {
      description: "List issue comments, replies and reactions.",
      inputSchema: { issueId: ref, ...paging },
      outputSchema,
    },
    async (a) => json(await (await service()).comments(a.issueId, a)),
  );
  server.registerTool(
    "save_comment",
    {
      description:
        "Start a discussion with issueId, reply with parentId, or edit your own comment with id.",
      inputSchema: {
        id: ref.optional(),
        issueId: ref.optional(),
        parentId: ref.optional(),
        body: z.string().max(20000),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).saveComment(a)),
  );
  server.registerTool(
    "delete_comment",
    {
      description: "Delete an issue comment and its replies.",
      annotations: destroy,
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).deleteComment(a.id)),
  );
  server.registerTool(
    "get_attachment",
    {
      description:
        "Get metadata and the protected URL for an issue attachment.",
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).attachment(a.id)),
  );
  server.registerTool(
    "create_attachment",
    {
      description:
        "Attach a small base64 file with a SHA-256 digest to an issue.",
      inputSchema: {
        issueId: ref,
        filename: ref,
        contentType: ref,
        size: z.number().int().positive().optional(),
        sha256: z.string().regex(/^[a-f0-9]{64}$/i),
        base64Content: z.string().min(1).max(1048576),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).upload(a)),
  );
  server.registerTool(
    "delete_attachment",
    {
      description: "Remove an attachment and delete its stored file.",
      annotations: destroy,
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).deleteAttachment(a.id)),
  );
  server.registerTool(
    "get_notifications",
    {
      description:
        "Page your team's inbox, optionally filtering to unread or snoozed notifications.",
      inputSchema: {
        ...paging,
        unreadOnly: z.boolean().optional(),
        snoozed: z.boolean().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).notifications(a)),
  );
  server.registerTool(
    "mark_notification",
    {
      description:
        "Mark a notification read or unread, snooze until an ISO timestamp, or unsnooze.",
      inputSchema: {
        id: ref,
        action: z.enum(["read", "unread", "snooze", "unsnooze"]),
        snoozedUntilAt: z.iso.datetime({ offset: true }).optional(),
      },
      outputSchema,
    },
    async (a) =>
      json(await (await service()).mark(a.id, a.action, a.snoozedUntilAt)),
  );

  server.registerTool(
    "save_project",
    {
      description:
        "Create a team project or update by id. State accepts a custom status name or id from list_project_statuses, or Backlog, Planned, In Progress, Completed or Cancelled.",
      outputSchema,
      inputSchema: {
        initiatives: z.array(ref).max(100).optional(),
        initiative: ref.nullish(),
        revision: z.number().int().nonnegative().optional(),
        id: ref.optional(),
        team,
        name: ref.optional(),
        summary: z.string().max(10000).optional(),
        lead: ref.nullish(),
        state: ref.optional(),
        startDate: z.iso.date().nullish(),
        targetDate: z.iso.date().nullish(),
      },
    },
    async (a) => json(await (await service(a.team)).saveProject(a)),
  );
  server.registerTool(
    "save_milestone",
    {
      description: "Create or update a milestone in a project.",
      outputSchema,
      inputSchema: {
        project: ref,
        id: ref.optional(),
        name: ref.optional(),
        targetDate: z.iso.date().nullish(),
      },
    },
    async (a) => json(await (await service()).saveMilestone(a)),
  );
  server.registerTool(
    "get_status_updates",
    {
      description:
        "Get a project or initiative health update by id or list updates.",
      outputSchema,
      inputSchema: {
        ...paging,
        type: z.enum(["project", "initiative"]).optional(),
        initiative: ref.optional(),
        project: ref.optional(),
        id: ref.optional(),
        includeArchived: z.boolean().optional(),
      },
    },
    async (a) => json(await (await service()).statusUpdates(a)),
  );
  server.registerTool(
    "save_status_update",
    {
      description:
        "Post or edit a project or initiative update. Use archived false to restore a previously archived update.",
      outputSchema,
      inputSchema: {
        type: z.enum(["project", "initiative"]).optional(),
        initiative: ref.optional(),
        project: ref.optional(),
        id: ref.optional(),
        body: z.string().min(1).max(5000).optional(),
        health: z.enum(["onTrack", "atRisk", "offTrack"]).optional(),
        archived: z.boolean().optional(),
      },
    },
    async (a) => json(await (await service()).saveUpdate(a)),
  );
  server.registerTool(
    "delete_status_update",
    {
      description: "Archive a project or initiative update.",
      annotations: destroy,
      outputSchema,
      inputSchema: {
        type: z.enum(["project", "initiative"]).optional(),
        initiative: ref.optional(),
        id: ref,
      },
    },
    async (a) =>
      json(await (await service()).saveUpdate({ ...a, archived: true })),
  );

  server.registerTool(
    "list_issue_labels",
    {
      description:
        "List team labels and groups. Include archived labels to see retired choices.",
      inputSchema: { team, ...find, includeArchived: z.boolean().optional() },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).catalog("label", a)),
  );
  const labelFields = {
    team,
    name: ref.optional(),
    parent: ref.nullish(),
    color: z.string().optional(),
    isGroup: z.boolean().optional(),
  };
  server.registerTool(
    "save_issue_label",
    {
      description:
        "Create a team label or update by id. Parent accepts a label group name or id.",
      inputSchema: { ...labelFields, id: ref.optional() },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).saveLabel(a)),
  );
  server.registerTool(
    "create_issue_label",
    {
      description: "Create a new team issue label.",
      inputSchema: { ...labelFields, name: ref },
      outputSchema,
    },
    async (a) => json(await (await service(a.team)).saveLabel(a)),
  );
  for (const retired of [true, false]) {
    server.registerTool(
      retired ? "retire_issue_label" : "restore_issue_label",
      {
        description:
          (retired ? "Retire" : "Restore") +
          " a team label or group and all its children.",
        inputSchema: { id: ref },
        outputSchema,
      },
      async (a) => json(await (await service()).retireLabel(a.id, retired)),
    );
  }

  server.registerTool(
    "list_release_pipelines",
    {
      description: "List accessible release pipelines and ordered stages.",
      inputSchema: find,
      outputSchema,
    },
    async (a) => json(await (await service()).delivery("pipeline", a)),
  );
  server.registerTool(
    "list_releases",
    {
      description: "Find releases by text, pipeline, stage or version.",
      inputSchema: {
        ...find,
        pipeline: ref.optional(),
        stage: ref.optional(),
        version: ref.optional(),
        includeArchived: z.boolean().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).delivery("release", a)),
  );
  server.registerTool(
    "get_release",
    {
      description:
        "Get release metadata, readable issues, notes and recent changes.",
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).delivery("release", a)),
  );
  server.registerTool(
    "list_release_notes",
    {
      description: "List release notes by pipeline or release.",
      inputSchema: {
        ...find,
        pipeline: ref.optional(),
        release: ref.optional(),
        includeArchived: z.boolean().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).delivery("note", a)),
  );
  server.registerTool(
    "get_release_note",
    {
      description: "Get a release note and Markdown by id.",
      inputSchema: { id: ref },
      outputSchema,
    },
    async (a) => json(await (await service()).delivery("note", a)),
  );
  server.registerTool(
    "save_release",
    {
      description:
        "Create a release with name and pipeline, or change an existing release by id. Stage determines delivery status.",
      inputSchema: {
        id: ref.optional(),
        pipeline: ref.optional(),
        stage: ref.optional(),
        name: ref.optional(),
        version: ref.nullish(),
        owner: ref.nullish(),
        description: z.string().max(30000).optional(),
        startDate: z.iso.date().nullish(),
        targetDate: z.iso.date().nullish(),
        commitSha: ref.nullish(),
        archived: z.boolean().optional(),
        revision: z.number().int().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).saveRelease(a)),
  );
  server.registerTool(
    "save_release_note",
    {
      description:
        "Create or edit Markdown release notes. Select releases or range endpoints. An edit can use ordered unique find/replace patches.",
      inputSchema: {
        id: ref.optional(),
        pipeline: ref.optional(),
        releases: z.array(ref).max(100).optional(),
        rangeFromRelease: ref.optional(),
        rangeToRelease: ref.optional(),
        title: ref.optional(),
        content: z.string().max(100000).optional(),
        patch: z
          .array(z.object({ find: z.string().min(1), replace: z.string() }))
          .optional(),
        archived: z.boolean().optional(),
        revision: z.number().int().optional(),
      },
      outputSchema,
    },
    async (a) => json(await (await service()).saveReleaseNote(a)),
  );
}
