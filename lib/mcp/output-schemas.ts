import { z } from "zod";

/**
 * Declared result shapes for the MCP tools.
 *
 * An agent that can read a tool's `outputSchema` can plan around the answer
 * (which fields exist, which are lists) before it spends a call. Every tool
 * has one: the specific shape below when it is known, otherwise an open object,
 * which still promises that `structuredContent` is always an object.
 *
 * Two rules keep these safe:
 *
 * - Objects are **loose**. A row may gain a field tomorrow; a client that
 *   validates against the schema must not reject it, so nothing here says
 *   `additionalProperties: false`.
 * - Fields are **optional unless a tool always sets them**. A schema that is
 *   stricter than the answer turns a good call into a failed one.
 *
 * The standards layer (verk-tool.ts) applies these, so a tool module only
 * declares an `outputSchema` of its own when it wants a tighter one.
 */

const loose = z.looseObject;

/** An issue row, as every issue tool returns it. */
const issue = loose({
  id: z.string().optional(),
  number: z.number().optional(),
  title: z.string().optional(),
  status: z.string().optional(),
  priority: z.string().optional(),
  priorityValue: z
    .number()
    .optional()
    .describe("0 none, 1 urgent, 2 high, 3 medium, 4 low"),
  priorityLabel: z.string().optional(),
  estimateValue: z.number().nullish(),
  stateType: z
    .string()
    .optional()
    .describe("backlog, unstarted, started, completed or canceled"),
  revision: z.number().optional().describe("Use as expectedRevision"),
  workflowStatusId: z.string().nullish(),
  assigneeId: z.string().nullish(),
  projectId: z.string().nullish(),
  cycleId: z.string().nullish(),
  parentId: z.string().nullish(),
  dueDate: z.string().nullish(),
  archivedAt: z.string().nullish(),
  updatedAt: z.string().optional(),
});

// `from` and `to` are optional on purpose: a field that had no value before, or
// has none now, is dropped when the answer is turned into JSON, and a schema that
// insisted on the key would turn a good call into a failed one.
const change = loose({
  field: z.string(),
  from: z.unknown().optional(),
  to: z.unknown().optional(),
});

/** What one row-list tool answers: its rows under one name. */
const listOf = (key: string, description: string) =>
  loose({ [key]: z.array(z.looseObject({})).describe(description) });

/** A row with an id, plus whatever else a tool says about it. */
const row = (extra: Record<string, z.ZodType> = {}) =>
  loose({
    id: z.string().optional(),
    ...extra,
  });

/** What a tool that only confirms an action answers. */
const confirmed = (key: string) => loose({ [key]: z.boolean() });

/** A change proposal as propose_change and pin_context open it. */
const proposal = loose({
  proposalId: z.string().describe("Poll with proposal_status"),
  status: z.string(),
  kind: z.string(),
});

/** The open object: every tool's floor. A tool left on it fails the quality gate. */
export const OPEN_OUTPUT = loose({});

const personalSchedule = loose({
  canRepeat: z.boolean(),
  reminders: z.array(
    loose({
      id: z.string(),
      note: z.string(),
      revision: z.number(),
      remindAt: z.string(),
    }),
  ),
  repeat: loose({
    id: z.string(),
    userId: z.string(),
    canManage: z.boolean(),
    revision: z.number(),
    frequency: z.string(),
    every: z.number(),
    timeZone: z.string(),
    nextAt: z.string(),
    endsAt: z.string().nullable(),
    paused: z.boolean(),
  }).nullable(),
});

/** Specific shapes, by tool name. */
export const OUTPUT_SCHEMAS: Record<string, z.ZodType> = {
  // ---- Issues ----
  get_issue_schedule: personalSchedule,
  update_issue_schedule: loose({ schedule: personalSchedule.nullable() }),
  list_notifications: loose({
    more: z.boolean(),
    unread: z.number(),
    items: z.array(
      loose({
        id: z.string(),
        teamId: z.string(),
        type: z.string(),
        title: z.string(),
        body: z.string(),
        issueId: z.string().nullable(),
        readAt: z.string().nullable(),
        snoozedUntil: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
  }),
  update_notifications: loose({ count: z.number() }),
  list_issue_state_history: loose({
    more: z.boolean(),
    intervals: z.array(
      loose({
        id: z.string(),
        issueId: z.string(),
        name: z.string(),
        type: z.string(),
        stateId: z.string().nullable(),
        startedAt: z.string(),
        endedAt: z.string().nullable(),
      }),
    ),
  }),
  list_issues: loose({
    issues: z.array(issue),
    nextCursor: z
      .string()
      .nullish()
      .describe("Pass back as cursor for the next page"),
    hasMore: z.boolean().optional(),
    total: z.number().optional().describe("Only when withTotal was true"),
  }),
  get_issue: issue.extend({
    comments: z.array(z.looseObject({})).optional(),
    subIssues: z.unknown().optional(),
    relations: z.unknown().optional(),
  }),
  create_issue: issue,
  update_issue: issue.extend({
    changes: z
      .array(change)
      .optional()
      .describe("What this call changed: field, from, to"),
    dryRun: z.boolean().optional(),
    issue: issue
      .optional()
      .describe("On a dry run: the issue as it stands now"),
    previewToken: z
      .string()
      .optional()
      .describe("On a dry run: send back to apply the change"),
    previewExpiresInSeconds: z.number().optional(),
  }),
  archive_issue: issue,
  restore_issue: issue,
  create_sub_issue: issue,
  set_parent_issue: issue,
  bulk_update_issues: loose({
    dryRun: z.boolean().optional(),
    count: z.number().optional(),
    previewToken: z.string().optional(),
    warnings: z.array(z.string()).optional(),
  }),
  bulk_create_issues: loose({
    created: z.array(
      loose({
        index: z.number(),
        id: z.string(),
        number: z.number(),
        title: z.string(),
      }),
    ),
    failed: z.array(
      loose({
        index: z.number(),
        title: z.string(),
        error: loose({ code: z.string(), message: z.string() }),
      }),
    ),
  }),
  find_similar_issues: listOf(
    "similar",
    "Existing issues whose title resembles the new one",
  ),

  // ---- Comments ----
  list_comments: listOf("comments", "The issue's discussion, oldest first"),
  delete_comment: loose({ deleted: z.boolean() }),

  // ---- The team's building blocks ----
  get_team: loose({
    statuses: z.array(
      loose({ id: z.string(), name: z.string(), type: z.string() }),
    ),
    labels: z.array(z.looseObject({})),
    members: z.array(z.looseObject({})),
    projects: z.array(z.looseObject({})),
    cycles: z.array(z.looseObject({})),
  }),
  list_statuses: loose({
    statuses: z.array(
      loose({
        id: z
          .string()
          .describe("A workflowStatusId for create_issue and update_issue"),
        name: z.string(),
        type: z.string(),
        color: z.string().nullish(),
      }),
    ),
  }),
  list_labels: listOf("labels", "Labels with their ids, names and colors"),
  list_members: listOf("members", "Members with their ids and roles"),
  list_project_statuses: listOf("statuses", "Workspace project statuses in lifecycle order"),
  list_projects: listOf(
    "projects",
    "Projects with their ids, status and dates",
  ),
  list_cycles: listOf("cycles", "Cycles with their dates"),

  // ---- Issue extras ----
  add_relation: row({ type: z.string().optional() }),
  list_sub_issues: loose({
    parent: z
      .unknown()
      .optional()
      .describe("The parent issue, or null for a top-level issue"),
    subIssues: z.array(z.looseObject({})).optional(),
  }),
  add_comment: row({ body: z.string().optional() }),
  search: loose({
    query: z.string().optional(),
    hits: z
      .array(z.looseObject({}))
      .describe("Ranked matches across issues, projects, documents and people"),
    applied: z
      .array(z.unknown())
      .optional()
      .describe("The operators the query used"),
    nextCursor: z.string().nullish(),
  }),
  summarize_issue: loose({
    summary: z.string(),
    source: z
      .enum(["ai", "extract"])
      .describe("ai when a model wrote it, extract for a plain excerpt"),
  }),
  suggest_triage: loose({
    priority: z.string().optional(),
    labels: z.array(z.string()).optional().describe("Names of existing labels"),
  }),

  // ---- Projects, statuses ----
  create_project: row({
    name: z.string().optional(),
    status: z.string().optional(),
  }),
  update_project: row({
    name: z.string().optional(),
    status: z.string().optional(),
  }),
  get_customer: loose({
    id: z.string(),
    name: z.string().optional(),
    contacts: z.array(z.unknown()).optional(),
    requests: z.array(z.unknown()).optional(),
  }),
  update_customer_request: row({
    status: z.string().optional(),
    priority: z.string().optional(),
    revision: z.number().optional(),
  }),
  create_status: row({
    name: z.string().optional(),
    type: z.string().optional(),
  }),

  // ---- Planning ----
  list_initiatives: listOf(
    "initiatives",
    "Initiatives with parent, target date and health",
  ),
  create_initiative: row({ name: z.string().optional() }),
  update_initiative: row({
    name: z.string().optional(),
    health: z.string().nullish(),
  }),
  list_releases: listOf(
    "releases",
    "Releases with their pipeline, stage and issues",
  ),
  create_release: row({ name: z.string().optional() }),
  set_issue_release: loose({
    release: z
      .unknown()
      .optional()
      .describe("The release, or null when the issue was taken out"),
  }),
  list_documents: listOf(
    "documents",
    "Documents with the project or initiative each belongs to",
  ),
  save_document: row({ title: z.string().optional() }),
  list_customers: listOf(
    "customers",
    "Customers with the requests each has made",
  ),
  add_customer_request: row({ body: z.string().optional() }),
  set_customer_value: row({ tier: z.string().nullish() }),
  list_views: listOf("views", "Saved issue views: name, layout and filter"),
  list_project_dependencies: loose({
    dependencies: z.array(z.looseObject({})),
  }),
  add_project_dependency: row(),
  remove_project_dependency: confirmed("removed"),

  // ---- Admin ----
  list_automations: listOf("automations", "Automation rules"),
  list_audit_log: loose({
    entries: z.array(z.looseObject({})).describe("Newest first"),
    nextCursor: z
      .string()
      .nullish()
      .describe("Pass back as cursor for the next page"),
  }),
  list_webhooks: listOf(
    "webhooks",
    "Webhooks: id, url, events, whether disabled",
  ),
  create_webhook: row({
    secret: z
      .string()
      .optional()
      .describe("The signing secret. Shown this once: the list never has it"),
  }),
  set_webhook_enabled: row(),
  delete_webhook: confirmed("deleted"),
  list_webhook_deliveries: listOf(
    "deliveries",
    "Recent deliveries, newest first",
  ),
  retry_webhook_delivery: loose({ delivery: z.looseObject({}) }),
  create_automation: row(),
  set_automation_enabled: row(),
  delete_automation: confirmed("deleted"),
  list_jobs: loose({
    health: loose({
      queued: z.number().optional(),
      running: z.number().optional(),
      failed: z.number().optional(),
    }),
    jobs: z.array(z.looseObject({})),
  }),
  get_diagnostics: loose({
    database: z.looseObject({}).optional(),
  }),

  // ---- Claiming work ----
  claim_issue: loose({
    leaseExpiresAt: z
      .string()
      .optional()
      .describe("Extend with agent_heartbeat before this time"),
    context: z.unknown().optional(),
  }),
  agent_heartbeat: loose({
    leaseExpiresAt: z.string().optional(),
    context: loose({
      snapshotId: z.string().optional(),
      contextChanged: z
        .boolean()
        .optional()
        .describe("true when the pack you hold is out of date"),
      changed: z.array(z.unknown()).optional(),
      deltaUri: z.string().nullish(),
    }).optional(),
  }),
  report_result: confirmed("ok"),
  release_issue: confirmed("ok"),
  context_delta: loose({
    changed: z
      .array(z.unknown())
      .optional()
      .describe("Sources that moved since the snapshot"),
  }),

  // ---- Knowledge and phases ----
  list_phases: listOf(
    "phases",
    "A project's phases in order, with requirement stats",
  ),
  get_knowledge_page: loose({
    pageId: z.string(),
    title: z.string(),
    lifecycle: z.string().optional(),
    revision: z.number().optional(),
    readingApproved: z.boolean().describe("false when the body is a draft"),
    contentHash: z.string().nullable(),
    body: z
      .string()
      .nullable()
      .describe("null when nothing is approved and allowDrafts was not set"),
  }),
  propose_change: proposal,
  pin_context: proposal,
  proposal_status: loose({
    id: z.string(),
    status: z
      .string()
      .describe("PENDING, APPROVED, REJECTED, APPLIED or FAILED"),
    kind: z.string().optional(),
    lastError: z.string().nullish(),
  }),
  search_knowledge: listOf(
    "results",
    "Pages you may view: id, title, lifecycle, space, freshness",
  ),
  evaluate_phase: loose({
    evaluation: z.looseObject({}).describe("Each requirement and its blockers"),
  }),
  manage_review: loose({ reviewId: z.string(), status: z.string() }),

  // ---- Agent protocol ----
  request_context: loose({
    snapshotId: z.string(),
    uri: z.string().describe("Read this resource to fetch the pack"),
    hash: z.string(),
    tokenEstimate: z.number(),
    tokenBudget: z.number(),
    manifest: z.unknown().optional(),
  }),
};

/** The declared result shape for a tool: its own, or the open object. */
export function outputSchemaFor(name: string): z.ZodType {
  return OUTPUT_SCHEMAS[name] ?? OPEN_OUTPUT;
}
