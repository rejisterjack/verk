import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { z } from "zod";

import { ConflictError } from "@/lib/errors";
import { requireWrite, type McpContext } from "@/lib/mcp/context";
import { fingerprint } from "@/lib/mcp/canonical";
import { diffIssue, journal, openRun, type RunOp } from "@/lib/mcp/runs";
import {
  estimateField,
  normalizeLinearWrite,
  priorityField,
} from "@/lib/mcp/linear-inputs";
import { withLinearFields } from "@/lib/priority";
import {
  PREVIEW_TTL_SECONDS,
  openPreview,
  pinsOf,
  sealPreview,
} from "@/lib/mcp/preview";
import {
  FIELDS_HELP,
  changesBetween,
  failureResult,
  json,
  pick,
  refusal,
  revisionConflict,
} from "@/lib/mcp/tools/shared";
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
        fields: z
          .array(z.string().max(60))
          .max(30)
          .optional()
          .describe(FIELDS_HELP),
      },
    },
    async (args) => {
      const { fields, ...query } = args;
      const result = await issuesService.listIssues(ctx.teamId, query, {
        userId: ctx.userId,
      });

      return json({
        ...result,
        issues: result.issues.map((issue) =>
          pick(withLinearFields(issue) as Record<string, unknown>, fields),
        ),
        hasMore: result.nextCursor !== undefined,
      });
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
        fields: z
          .array(z.string().max(60))
          .max(30)
          .optional()
          .describe(FIELDS_HELP),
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

        sections.comments = await listComments(
          ctx.teamId,
          issue.id,
          ctx.userId,
          ctx.role,
        );
      }
      if (wanted.includes("subIssues")) {
        const { listSubIssues } = await import("@/lib/services/sub-issues");

        sections.subIssues = await listSubIssues(
          ctx.teamId,
          issue.id,
          ctx.userId,
          ctx.role,
        );
      }
      if (wanted.includes("relations")) {
        const { listRelations } = await import("@/lib/services/relations");

        sections.relations = await listRelations(ctx.teamId, issue.id, ctx);
      }

      return json({
        ...pick(
          withLinearFields(issue) as Record<string, unknown>,
          args.fields,
        ),
        ...sections,
      });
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
        priority: priorityField.optional(),
        cycleId: z.string().nullable().optional(),
        estimate: estimateField.optional(),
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
        ...normalizeLinearWrite(rest),
        labelIds,
      });

      if (issue) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.create",
          id: issue.id,
        });
      }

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
        "Change one issue, by id, and return the updated row with a changes list (field, from, to). Send only the fields to change; null clears a field; workflowStatusId (from list_statuses) overrides status; labelIds replaces the labels. Pass expectedRevision, the revision you read, to refuse overwriting someone else's change; dryRun shows what would change and returns a previewToken to send back. Use when one issue has to be edited, moved or assigned. Don't use when the same change fits many issues (bulk_update_issues), when the issue should be hidden (archive_issue), or when you only have its number: this needs the id.",
      inputSchema: {
        id: z.string(),
        title: z.string().optional(),
        description: z.string().optional(),
        status: z
          .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
          .optional(),
        priority: priorityField.optional(),
        assigneeId: z.string().nullable().optional(),
        cycleId: z.string().nullable().optional(),
        estimate: estimateField.optional(),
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
        expectedRevision: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(
            "The revision you read the issue at. If it changed since, nothing is written and the conflict comes back with the current issue",
          ),
        dryRun: z
          .boolean()
          .optional()
          .describe(
            "Show what would change and return a previewToken, without writing",
          ),
        previewToken: z
          .string()
          .optional()
          .describe(
            "From an earlier dryRun. The change is applied only if the issue is still as it was shown",
          ),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const {
        id,
        labelIds,
        expectedRevision,
        dryRun,
        previewToken,
        ...rawPatch
      } = args;
      const patch = normalizeLinearWrite(rawPatch);
      const intent = { id, patch, labelIds: labelIds ?? null };
      const before = await issuesService.getIssueById(ctx.teamId, id, {
        userId: ctx.userId,
      });

      if (!before) return failureResult(new Error("Issue not found"));

      // One view of a row to compare by: labels by name, in order.
      const view = (row: typeof before) => ({
        ...row,
        labels: row.labels.map(({ label }) => label.name).sort(),
      });
      const beforeView = view(before);

      if (
        expectedRevision !== undefined &&
        before.revision !== expectedRevision
      ) {
        return revisionConflict(expectedRevision, before);
      }
      if (previewToken) {
        const opened = openPreview(previewToken, {
          teamId: ctx.teamId,
          tool: "update_issue",
          args: intent,
        });

        if (!opened.ok) return refusal(opened.code, opened.message);
        if (opened.rows !== fingerprint(pinsOf([before]))) {
          return refusal(
            "PREVIEW_STALE",
            "The issue changed since the dry run. Run the dry run again to see the change against its current state",
            { conflict: { issue: before } },
          );
        }
      }
      if (dryRun) {
        const changes = changesBetween(
          beforeView,
          { ...beforeView, ...patch },
          Object.keys(patch),
        );

        if (labelIds) {
          changes.push({
            field: "labels",
            from: beforeView.labels,
            to: labelIds,
          });
        }

        return json({
          dryRun: true,
          issue: {
            id: before.id,
            number: before.number,
            title: before.title,
            status: before.status,
            revision: before.revision,
          },
          changes,
          previewToken: sealPreview({
            teamId: ctx.teamId,
            tool: "update_issue",
            args: intent,
            pins: pinsOf([before]),
          }),
          previewExpiresInSeconds: PREVIEW_TTL_SECONDS,
        });
      }

      let issue: NonNullable<typeof before>;

      try {
        if (labelIds) {
          await labelsService.setIssueLabels(
            ctx.teamId,
            id,
            labelIds,
            ctx.userId,
          );
        }
        const saved = await issuesService.updateIssue(
          ctx.teamId,
          id,
          patch,
          ctx.role,
          ctx.userId,
          // The revision the agent agreed to: the service will not overwrite a newer one.
          expectedRevision !== undefined
            ? String(expectedRevision)
            : previewToken
              ? String(before.revision)
              : null,
        );

        if (!saved) return failureResult(new Error("Issue not found"));
        issue = saved;
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;

        const current = (error.details as { issue?: typeof before } | undefined)
          ?.issue;

        return revisionConflict(
          expectedRevision ?? before.revision,
          current ?? before,
        );
      }

      // A run that is open remembers how to put this back.
      const back = diffIssue(before, issue);

      if (back) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.update",
          id: issue.id,
          revision: issue.revision,
          ...back,
        });
      }

      return json({
        ...issue,
        changes: changesBetween(beforeView, view(issue), [
          ...Object.keys(patch),
          ...(labelIds ? ["labels"] : []),
        ]),
      });
    },
  );

  server.registerTool(
    "archive_issue",
    {
      title: "Archive issue",
      description:
        "Archive an issue, by id, and return it. It leaves lists, boards and counts, and stays in the archive until somebody deletes it. Use when work should be kept but hidden. Don't use when the work is simply finished (update_issue with status DONE). restore_issue brings it back any time.",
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

      if (issue) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.archive",
          id: issue.id,
          revision: issue.revision,
        });
      }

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

      if (issue) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.restore",
          id: issue.id,
          revision: issue.revision,
        });
      }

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
        "Apply one change to 1 to 200 issues by id and report, per id, which succeeded and which failed. action is update (the default), archive, restore or delete; patch holds the fields and labels to change. dryRun lists the issues as they are now and returns a previewToken; send it back to apply the change only if they are all still as shown. Use when the same change fits many issues. Don't use when it is one issue (update_issue) or when each issue needs a different change. delete can be undone for 30 days.",
      inputSchema: {
        ids: z.array(z.string()).min(1).max(200),
        action: z.enum(["update", "archive", "restore", "delete"]).optional(),
        patch: z
          .object({
            status: z
              .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
              .optional(),
            priority: priorityField.optional(),
            estimate: estimateField.optional(),
            assigneeId: z.string().nullable().optional(),
            cycleId: z.string().nullable().optional(),
            projectId: z.string().nullable().optional(),
            dueDate: z.string().nullable().optional(),
            addLabelIds: z.array(z.string()).optional(),
            removeLabelIds: z.array(z.string()).optional(),
          })
          .optional(),
        dryRun: z
          .boolean()
          .optional()
          .describe(
            "List the issues as they are now and return a previewToken, without changing anything",
          ),
        previewToken: z
          .string()
          .optional()
          .describe(
            "From an earlier dryRun. The change is applied only if every issue is still at the revision it was shown at",
          ),
      },
    },
    async (args) => {
      requireWrite(ctx, "MEMBER", ["issues:write"]);
      const { dryRun, previewToken, ...input } = args;
      const action = args.action ?? "update";

      if (action === "update" && !args.patch) {
        return failureResult(new Error("action update requires a patch"));
      }

      if (dryRun || previewToken) {
        const targets = await issuesService.listIssuesByIds(
          ctx.teamId,
          args.ids,
        );
        const missing = args.ids.filter(
          (id) => !targets.some((issue) => issue.id === id),
        );

        if (missing.length > 0) {
          return failureResult(
            new Error(
              `${missing.length} of the ids were not found in this team: ${missing.slice(0, 5).join(", ")}`,
            ),
          );
        }

        const intent = {
          ids: args.ids,
          action: args.action ?? null,
          patch: args.patch ?? null,
        };

        if (previewToken) {
          const opened = openPreview(previewToken, {
            teamId: ctx.teamId,
            tool: "bulk_update_issues",
            args: intent,
          });

          if (!opened.ok) return refusal(opened.code, opened.message);
          if (opened.rows !== fingerprint(pinsOf(targets))) {
            return refusal(
              "PREVIEW_STALE",
              "At least one of the issues changed since the dry run. Run the dry run again to see them as they are now",
              {
                conflict: {
                  issues: targets.map(({ id, number, revision }) => ({
                    id,
                    number,
                    revision,
                  })),
                },
              },
            );
          }
        }
        if (dryRun) {
          const warnings: string[] = [];

          if (action === "delete") {
            warnings.push(
              "delete moves these issues to Recently deleted, where they can be restored for 30 days",
            );
          }
          if (action === "archive") {
            warnings.push(
              "archived issues stay in the archive until somebody deletes them",
            );
          }
          const archived = targets.filter(
            (issue) => issue.archivedAt !== null,
          ).length;

          if (archived > 0)
            warnings.push(`${archived} of the issues are archived`);

          return json({
            dryRun: true,
            action,
            patch: args.patch ?? null,
            count: targets.length,
            issues: targets.map(
              ({ id, number, title, status, revision, archivedAt }) => ({
                id,
                number,
                title,
                status,
                revision,
                archived: archivedAt !== null,
              }),
            ),
            warnings,
            previewToken: sealPreview({
              teamId: ctx.teamId,
              tool: "bulk_update_issues",
              args: intent,
              pins: pinsOf(targets),
            }),
            previewExpiresInSeconds: PREVIEW_TTL_SECONDS,
          });
        }
      }

      // A run that is open remembers each issue, so undo_run can take the
      // whole change back. The two extra reads happen only while one is open.
      const run = await openRun(ctx.teamId, ctx.userId);
      const before = run
        ? await issuesService.listIssuesByIds(ctx.teamId, args.ids)
        : [];

      const result = await issuesService.bulkUpdateIssues(
        ctx.teamId,
        input,
        ctx.role,
        ctx.userId,
      );

      if (run) {
        if (action === "delete") {
          await journal(
            ctx.teamId,
            ctx.userId,
            before.map((issue) => ({
              kind: "irreversible" as const,
              tool: "bulk_update_issues",
              id: issue.id,
              note: "deleted",
            })),
          );
        } else {
          const after = await issuesService.listIssuesByIds(
            ctx.teamId,
            before.map((issue) => issue.id),
          );
          const entries: RunOp[] = [];

          for (const issue of before) {
            const now = after.find((row) => row.id === issue.id);

            if (!now) continue;

            if (action === "archive") {
              entries.push({
                kind: "issue.archive",
                id: issue.id,
                revision: now.revision,
              });
            } else if (action === "restore") {
              entries.push({
                kind: "issue.restore",
                id: issue.id,
                revision: now.revision,
              });
            } else {
              const back = diffIssue(issue, now);

              if (back) {
                entries.push({
                  kind: "issue.update",
                  id: issue.id,
                  revision: now.revision,
                  ...back,
                });
              }
            }
          }
          await journal(ctx.teamId, ctx.userId, entries);
        }
      }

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
        undefined,
        { role: ctx.role },
      );

      if (relation?.id) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "relation.create",
          id: relation.id,
        });
      }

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
      const result = await listSubIssues(
        ctx.teamId,
        args.id,
        ctx.userId,
        ctx.role,
      );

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
        priority: priorityField.optional(),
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
        normalizeLinearWrite(rest),
        ctx.role,
      );

      if (issue) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.create",
          id: issue.id,
        });
      }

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
      // Only read the old parent when a run is open and will want it back.
      const run = await openRun(ctx.teamId, ctx.userId);
      const previous = run
        ? await issuesService.getIssueById(ctx.teamId, args.id, {
            userId: ctx.userId,
          })
        : null;
      const issue = await setParent(
        ctx.teamId,
        args.id,
        args.parentId,
        ctx.role,
        ctx.userId,
      );

      if (issue && run) {
        await journal(ctx.teamId, ctx.userId, {
          kind: "issue.parent",
          id: issue.id,
          revision: issue.revision,
          previousParentId: previous?.parentId ?? null,
        });
      }

      return {
        content: [{ type: "text", text: JSON.stringify(issue, null, 2) }],
      };
    },
  );
}
