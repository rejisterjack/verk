/**
 * Automation rules: "when <trigger> and the issue matches <conditions>, do <actions>".
 *
 * This file is pure (parsing, validation, descriptions). The database work lives in
 * `lib/services/automations.ts`.
 *
 * Safety rules baked in here and in the service:
 *  - Actions are a closed list; nothing is executed from free text.
 *  - Actions write straight to the issue row and never go through `updateIssue`, so one
 *    automation can never start another (no loops).
 *  - At most `MAX_AUTOMATIONS_PER_TEAM` rules, `MAX_ACTIONS` actions each.
 *  - Conditions are a versioned predicate tree (all, any and none groups over issue filters),
 *    bounded in depth; a rule written under an earlier shape is read by that shape.
 *  - When rules compete for one field, the rule with the higher priority (its position, then
 *    its age) decides; what the others would have set is recorded as superseded.
 */

import type { Prisma } from "@/lib/generated/prisma/client";

import { z } from "zod";

import {
  compileFilter,
  type Filter,
  isEmptyFilter,
  parseFilter,
} from "@/lib/issue-filter";

export const TRIGGERS = [
  { id: "issue.created", label: "An issue is created" },
  { id: "issue.status_changed", label: "An issue's status changes" },
  { id: "issue.assigned", label: "An issue is assigned or reassigned" },
  { id: "issue.priority_changed", label: "An issue's priority changes" },
  { id: "issue.label_added", label: "A label is added to an issue" },
  { id: "issue.comment_created", label: "A comment is added" },
  { id: "issue.due_changed", label: "The due date changes" },
  { id: "issue.cycle_changed", label: "The cycle changes" },
  { id: "schedule", label: "On a schedule" },
] as const;

export type TriggerId = (typeof TRIGGERS)[number]["id"];

export const MAX_AUTOMATIONS_PER_TEAM = 100;
export const MAX_ACTIONS = 10;
export const MAX_AUTOMATION_DEPTH = 2;

const STATUSES = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "DONE",
  "CANCELLED",
] as const;
const PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;
const id = z.string().min(1).max(40);

export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set_status"), status: z.enum(STATUSES) }),
  z.object({ type: z.literal("set_priority"), priority: z.enum(PRIORITIES) }),
  z.object({ type: z.literal("set_assignee"), assigneeId: id.nullable() }),
  z.object({ type: z.literal("add_label"), labelId: id }),
  z.object({ type: z.literal("remove_label"), labelId: id }),
  z.object({ type: z.literal("set_cycle"), cycleId: id.nullable() }),
  z.object({ type: z.literal("set_project"), projectId: id.nullable() }),
  z.object({
    type: z.literal("add_comment"),
    body: z.string().min(1).max(2000),
  }),
  z.object({ type: z.literal("notify"), userId: id }),
  /**
   * Records a domain event on the issue (`automation.<name>`). Everything that reacts to
   * events — webhooks, integrations — runs from it with the delivery retries it already has,
   * so an integration action is retried on its own and never as part of a field change.
   */
  z.object({
    type: z.literal("emit_event"),
    name: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  }),
]);

export type AutomationAction = z.infer<typeof actionSchema>;

/** How often a scheduled rule runs, at what local time, in which timezone. */
export const scheduleSchema = z.object({
  cadence: z.enum(["daily", "weekly"]),
  /** Local wall-clock time, `HH:mm`. */
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  /** 0 is Sunday. Weekly rules only. */
  weekday: z.number().int().min(0).max(6).optional(),
  /** An IANA zone. The team's zone when left out. */
  timezone: z.string().min(1).max(64).optional(),
});

export type Schedule = z.infer<typeof scheduleSchema>;

/** The shape conditions and actions are stored in. Bumped when the shape changes. */
export const AUTOMATION_VERSION = 2;

export const automationInputSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    trigger: z.enum(TRIGGERS.map((t) => t.id) as [TriggerId, ...TriggerId[]]),
    enabled: z.boolean().optional(),
    /** Conditions: a filter tree (version 1) or `{ version: 2, root: predicate }`; or nothing. */
    conditions: z.unknown().optional(),
    /** Required for a scheduled rule and meaningless without one. */
    schedule: scheduleSchema.optional(),
    actions: z.array(actionSchema).min(1).max(MAX_ACTIONS),
  })
  .superRefine((rule, ctx) => {
    if (rule.trigger === "schedule" && !rule.schedule)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["schedule"],
        message: "A scheduled rule needs a schedule",
      });
    if (rule.trigger !== "schedule" && rule.schedule)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["schedule"],
        message: "Only a scheduled rule has a schedule",
      });
  });

export type AutomationInput = z.infer<typeof automationInputSchema>;

/** How deep groups may nest. A deeper tree is refused, never evaluated. */
export const MAX_PREDICATE_DEPTH = 4;
const MAX_GROUP = 20;

/**
 * A predicate: one issue filter, or a group of predicates that all must hold, of which any one
 * must hold, or of which none may hold.
 */
export type Predicate =
  | { filter: unknown }
  | { all: Predicate[] }
  | { any: Predicate[] }
  | { none: Predicate[] };

export type Conditions =
  | { version: 1; filter: Filter }
  | { version: 2; root: Predicate };

const predicateSchema: z.ZodType<Predicate> = z.lazy(() =>
  z.union([
    z.object({ filter: z.unknown() }),
    z.object({ all: z.array(predicateSchema).min(1).max(MAX_GROUP) }),
    z.object({ any: z.array(predicateSchema).min(1).max(MAX_GROUP) }),
    z.object({ none: z.array(predicateSchema).min(1).max(MAX_GROUP) }),
  ]),
);

function predicateDepth(predicate: Predicate): number {
  if ("filter" in predicate) return 1;

  return 1 + Math.max(...Object.values(predicate)[0]!.map(predicateDepth));
}

/**
 * Parses stored conditions. Null when there are none: the rule matches everything. Throws for a
 * shape or depth no release wrote, so the rule is skipped rather than guessed at.
 */
export function parseConditions(raw: unknown): Conditions | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "object" && "version" in raw && "root" in raw) {
    const root = predicateSchema.parse((raw as { root: unknown }).root);

    if (predicateDepth(root) > MAX_PREDICATE_DEPTH)
      throw new Error("Conditions are nested too deeply");
    return { version: 2, root };
  }
  // A rule written under the first shape: its conditions are one filter tree.
  const filter = parseFilter(raw);

  return isEmptyFilter(filter) ? null : { version: 1, filter };
}

function compilePredicate(
  predicate: Predicate,
  ctx: { userId?: string | null },
): Prisma.IssueWhereInput {
  if ("filter" in predicate)
    return compileFilter(parseFilter(predicate.filter), ctx) ?? {};
  if ("all" in predicate)
    return { AND: predicate.all.map((one) => compilePredicate(one, ctx)) };
  if ("any" in predicate)
    return { OR: predicate.any.map((one) => compilePredicate(one, ctx)) };
  return { NOT: predicate.none.map((one) => compilePredicate(one, ctx)) };
}

/** Conditions as a query on issues. Null when the rule matches everything. */
export function compileConditions(
  conditions: Conditions | null,
  ctx: { userId?: string | null },
): Prisma.IssueWhereInput | null {
  if (!conditions) return null;
  if (conditions.version === 1)
    return compileFilter(conditions.filter, ctx) ?? null;

  const where = compilePredicate(conditions.root, ctx);

  return Object.keys(where).length ? where : null;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The ISO week of a date, as its year and week number. */
function isoWeek(date: Date): string {
  const thursday = new Date(date.getTime() + 3 * 86_400_000);
  const year = thursday.getUTCFullYear();
  const firstMonday = new Date(Date.UTC(year, 0, 4));
  const mondayOffset = (firstMonday.getUTCDay() + 6) % 7;

  firstMonday.setUTCDate(firstMonday.getUTCDate() - mondayOffset);
  const week = 1 + Math.floor((thursday.getTime() - firstMonday.getTime()) / (7 * 86_400_000));

  return `${year}-W${String(week).padStart(2, "0")}`;
}

/**
 * The local time slot a scheduled rule falls due in at `now`, in its own or the team's
 * timezone. Null when the rule is not due: another weekday for a weekly rule, or before its
 * time of day. The key names the slot, so one run of it is one row whatever retries follow.
 */
export function scheduleSlot(
  schedule: Schedule,
  now: Date,
  teamTimezone: string | null | undefined,
): { key: string; due: boolean } | null {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: schedule.timezone || teamTimezone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  // Both are `HH:mm` as written, so they compare as text.
  const dueAt = schedule.time;
  const clock = `${part("hour")}:${part("minute")}`;
  const localDate = new Date(
    Date.UTC(Number(part("year")), Number(part("month")) - 1, Number(part("day"))),
  );

  if (schedule.cadence === "weekly") {
    if (WEEKDAYS.indexOf(part("weekday")) !== (schedule.weekday ?? 1)) return null;
    return {
      key: `weekly:${isoWeek(localDate)}`,
      due: clock >= dueAt,
    };
  }
  return {
    key: `daily:${part("year")}-${part("month")}-${part("day")}`,
    due: clock >= dueAt,
  };
}

/** The fields a rule can set, and which action sets each. */
const FIELD_OF = {
  set_status: "status",
  set_priority: "priority",
  set_assignee: "assigneeId",
  set_cycle: "cycleId",
  set_project: "projectId",
} as const;

/**
 * What one rule would change on one issue, with the fields an earlier rule has already decided
 * taken out. The earlier rule has the higher priority; its decision stands and the other's
 * wish is reported, not applied.
 */
export function resolvePriority(
  actions: AutomationAction[],
  decided: Partial<Record<(typeof FIELD_OF)[keyof typeof FIELD_OF], string>>,
): { actions: AutomationAction[]; superseded: { action: string; byRuleId: string }[] } {
  const superseded: { action: string; byRuleId: string }[] = [];
  const kept = actions.filter((action) => {
    const field = FIELD_OF[action.type as keyof typeof FIELD_OF];
    const winner = field ? decided[field] : undefined;

    if (!field || winner === undefined) return true;
    superseded.push({ action: action.type, byRuleId: winner });
    return false;
  });

  return { actions: kept, superseded };
}

/** Notes a rule's field actions as this event's decisions, for the rules after it. */
export function noteDecisions(
  actions: AutomationAction[],
  ruleId: string,
  decided: Partial<Record<(typeof FIELD_OF)[keyof typeof FIELD_OF], string>>,
): void {
  for (const action of actions) {
    const field = FIELD_OF[action.type as keyof typeof FIELD_OF];

    if (field && decided[field] === undefined) decided[field] = ruleId;
  }
}

/** Re-validate actions read back from the database; unknown ones are dropped, not run. */
export function parseActions(raw: unknown): AutomationAction[] {
  if (!Array.isArray(raw)) return [];
  const out: AutomationAction[] = [];

  for (const item of raw.slice(0, MAX_ACTIONS)) {
    const parsed = actionSchema.safeParse(item);

    if (parsed.success) out.push(parsed.data);
  }

  return out;
}

/** Whether an action touches the issue's columns (as opposed to adding a comment or notifying). */
export function isFieldAction(action: AutomationAction): boolean {
  return !["add_label", "remove_label", "add_comment", "notify", "emit_event"].includes(
    action.type,
  );
}

/** Collapse field actions into one column patch; later actions win over earlier ones. */
export function fieldPatch(actions: AutomationAction[]): {
  status?: (typeof STATUSES)[number];
  priority?: (typeof PRIORITIES)[number];
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
} {
  const patch: ReturnType<typeof fieldPatch> = {};

  for (const action of actions) {
    if (action.type === "set_status") patch.status = action.status;
    if (action.type === "set_priority") patch.priority = action.priority;
    if (action.type === "set_assignee") patch.assigneeId = action.assigneeId;
    if (action.type === "set_cycle") patch.cycleId = action.cycleId;
    if (action.type === "set_project") patch.projectId = action.projectId;
  }

  return patch;
}

/** What changed on an issue, so the service can tell which triggers fired. */
export type IssueChange = {
  statusChanged?: boolean;
  priorityChanged?: boolean;
  assigneeChanged?: boolean;
  labelsAdded?: string[];
  commentCreated?: boolean;
  dueChanged?: boolean;
  cycleChanged?: boolean;
  /** Rules that already ran in this chain, so a rule cannot trigger itself. */
  skipRuleIds?: string[];
};

export function triggersFor(change: IssueChange | "created"): TriggerId[] {
  if (change === "created") return ["issue.created"];
  const out: TriggerId[] = [];

  if (change.statusChanged) out.push("issue.status_changed");
  if (change.assigneeChanged) out.push("issue.assigned");
  if (change.priorityChanged) out.push("issue.priority_changed");
  if (change.labelsAdded?.length) out.push("issue.label_added");
  if (change.commentCreated) out.push("issue.comment_created");
  if (change.dueChanged) out.push("issue.due_changed");
  if (change.cycleChanged) out.push("issue.cycle_changed");

  return out;
}

export function describeAction(
  action: AutomationAction,
  names: { users?: Map<string, string>; labels?: Map<string, string> } = {},
): string {
  const user = (userId: string | null) =>
    userId ? (names.users?.get(userId) ?? "a member") : "nobody";
  const label = (labelId: string) => names.labels?.get(labelId) ?? "a label";

  switch (action.type) {
    case "set_status":
      return `set status to ${action.status.replace("_", " ").toLowerCase()}`;
    case "set_priority":
      return `set priority to ${action.priority.toLowerCase()}`;
    case "set_assignee":
      return `assign to ${user(action.assigneeId)}`;
    case "add_label":
      return `add label ${label(action.labelId)}`;
    case "remove_label":
      return `remove label ${label(action.labelId)}`;
    case "set_cycle":
      return action.cycleId ? "move to a cycle" : "remove from its cycle";
    case "set_project":
      return action.projectId ? "move to a project" : "remove from its project";
    case "add_comment":
      return `comment "${action.body.slice(0, 40)}${action.body.length > 40 ? "…" : ""}"`;
    case "notify":
      return `notify ${user(action.userId)}`;
    case "emit_event":
      return `raise the event automation.${action.name}`;
  }
}
