import type { DomainEvent, Role } from "@/lib/generated/prisma/client";

import { Prisma } from "@/lib/generated/prisma/client";
import {
  AUTOMATION_VERSION,
  type AutomationAction,
  automationInputSchema,
  compileConditions,
  fieldPatch,
  type IssueChange,
  MAX_AUTOMATION_DEPTH,
  MAX_AUTOMATIONS_PER_TEAM,
  noteDecisions,
  parseActions,
  parseConditions,
  resolvePriority,
  scheduleSchema,
  scheduleSlot,
  triggersFor,
} from "@/lib/automations";
import { type AuditEvent, recordAudit } from "@/lib/audit";
import { lifecycleStamps } from "@/lib/cycle-stats";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { assertRole } from "@/lib/roles";
import { onTeam } from "@/lib/services/effective-access";
import {
  recordDomainEvent,
} from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import {
  controlsForTeam,
  workerRunning,
  type WorkspaceControls,
} from "@/lib/services/workspace-controls";
import { resolveStatus } from "@/lib/services/workflow";

export async function listAutomations(teamId: string) {
  return prisma.automation.findMany({
    where: { teamId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
  });
}

/** Check every id an action mentions belongs to this team, so a rule can't reach across teams. */
async function assertActionTargets(
  teamId: string,
  actions: AutomationAction[],
) {
  const labels = new Set<string>();
  const users = new Set<string>();
  const cycles = new Set<string>();
  const projects = new Set<string>();

  for (const action of actions) {
    if (action.type === "add_label" || action.type === "remove_label") {
      labels.add(action.labelId);
    }
    if (action.type === "set_assignee" && action.assigneeId) {
      users.add(action.assigneeId);
    }
    if (action.type === "notify") users.add(action.userId);
    if (action.type === "set_cycle" && action.cycleId)
      cycles.add(action.cycleId);
    if (action.type === "set_project" && action.projectId) {
      projects.add(action.projectId);
    }
  }
  const [l, u, c, p] = await Promise.all([
    labels.size
      ? prisma.label.count({ where: { teamId, id: { in: [...labels] } } })
      : 0,
    users.size
      ? prisma.membership.count({
          where: { teamId, userId: { in: [...users] } },
        })
      : 0,
    cycles.size
      ? prisma.cycle.count({ where: { teamId, id: { in: [...cycles] } } })
      : 0,
    projects.size
      ? prisma.project.count({ where: { ...onTeam(teamId), id: { in: [...projects] } } })
      : 0,
  ]);

  if (
    l !== labels.size ||
    u !== users.size ||
    c !== cycles.size ||
    p !== projects.size
  ) {
    throw new AuthError(
      "An action refers to something that is not in this team",
      "BAD_REQUEST",
      400,
    );
  }
}

export async function createAutomation(
  teamId: string,
  userId: string,
  input: unknown,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const data = automationInputSchema.parse(input);
  const conditions = parseConditions(data.conditions);

  await assertActionTargets(teamId, data.actions);
  const count = await prisma.automation.count({ where: { teamId } });

  if (count >= MAX_AUTOMATIONS_PER_TEAM) {
    throw new AuthError(
      `A team can have up to ${MAX_AUTOMATIONS_PER_TEAM} automations`,
      "LIMIT",
      409,
    );
  }
  const created = await prisma.automation.create({
    data: {
      teamId,
      name: data.name,
      enabled: data.enabled ?? true,
      trigger: data.trigger,
      conditions: conditions
        ? (conditions as unknown as Prisma.InputJsonValue)
        : Prisma.JsonNull,
      actions: data.actions as unknown as Prisma.InputJsonValue,
      // Stored by the shape they were written under, and read by it again.
      version: AUTOMATION_VERSION,
      ...(data.schedule
        ? { schedule: data.schedule as unknown as Prisma.InputJsonValue }
        : {}),
      position: count,
      createdById: userId,
    },
  });

  await recordAudit({
    teamId,
    actor: actor ?? { id: userId },
    action: "automation.created",
    targetType: "automation",
    targetId: created.id,
    summary: `Created automation "${data.name}"`,
    metadata: { trigger: data.trigger },
  });

  return created;
}

export async function setAutomationEnabled(
  teamId: string,
  automationId: string,
  enabled: boolean,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const existing = await prisma.automation.findFirst({
    where: { id: automationId, teamId },
  });

  if (!existing) throw new AuthError("Automation not found", "NOT_FOUND", 404);
  const updated = await prisma.automation.update({
    where: { id: automationId },
    data: { enabled },
  });

  await recordAudit({
    teamId,
    actor,
    action: "automation.toggled",
    targetType: "automation",
    targetId: automationId,
    summary: `${enabled ? "Enabled" : "Disabled"} automation "${existing.name}"`,
  });

  return updated;
}

export async function deleteAutomation(
  teamId: string,
  automationId: string,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const existing = await prisma.automation.findFirst({
    where: { id: automationId, teamId },
  });

  if (!existing) throw new AuthError("Automation not found", "NOT_FOUND", 404);
  await prisma.automation.delete({ where: { id: automationId } });
  await recordAudit({
    teamId,
    actor,
    action: "automation.deleted",
    targetType: "automation",
    targetId: automationId,
    summary: `Deleted automation "${existing.name}"`,
  });
}

type Current = {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  assigneeId: string | null;
  cycleId: string | null;
  projectId: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
};

const CURRENT = {
  id: true,
  number: true,
  title: true,
  status: true,
  priority: true,
  assigneeId: true,
  cycleId: true,
  projectId: true,
  startedAt: true,
  completedAt: true,
  canceledAt: true,
} as const;

/**
 * What a rule's actions would change on an issue as it stands. Execution and dry runs share
 * this one planner, so what a dry run shows is what a real run does.
 */
async function planFor(
  teamId: string,
  current: Current,
  actions: AutomationAction[],
): Promise<Prisma.IssueUncheckedUpdateInput> {
  const patch = fieldPatch(actions);
  const data: Prisma.IssueUncheckedUpdateInput = {};

  if (patch.status && patch.status !== current.status) {
    const resolved = await resolveStatus(teamId, { status: patch.status });

    if (resolved) {
      data.status = resolved.status;
      data.workflowStatusId = resolved.workflowStatusId;
      Object.assign(
        data,
        lifecycleStamps(current.status, resolved.status, current, new Date()),
      );
      // Moved by an automation, not left as a rule closed it.
      data.autoClosedAt = null;
    }
  }
  if (patch.priority) data.priority = patch.priority;
  if (patch.assigneeId !== undefined) data.assigneeId = patch.assigneeId;
  if (patch.cycleId !== undefined) data.cycleId = patch.cycleId;
  if (patch.projectId !== undefined) {
    data.projectId = patch.projectId;
    data.milestoneId = null; // a milestone belongs to its project
  }
  return data;
}

/** The planned changes as a person reads them: each field, from what, to what. */
function describePlan(current: Current, data: Prisma.IssueUncheckedUpdateInput) {
  const out: { field: string; from: string | null; to: string | null }[] = [];

  for (const field of [
    "status",
    "priority",
    "assigneeId",
    "cycleId",
    "projectId",
  ] as const) {
    const to = data[field];

    if (to === undefined) continue;
    out.push({ field, from: String(current[field] ?? "none"), to: String(to ?? "none") });
  }
  return out;
}

type Applied = {
  applied: string[];
  /** Actions not carried out because the workspace holds that class of work. */
  held: string[];
  events: DomainEvent[];
};

/**
 * Carries a plan out inside the caller's transaction, writing straight to the row so nothing
 * here starts another automation. The event actions are recorded here and dispatched by the
 * caller after the commit: an integration action is retried by the delivery machinery on its
 * own, never by repeating the field change.
 */
async function applyPlan(
  tx: Prisma.TransactionClient,
  input: {
    teamId: string;
    issueId: string;
    actorId: string | null;
    data: Prisma.IssueUncheckedUpdateInput;
    actions: AutomationAction[];
    controls: WorkspaceControls;
  },
): Promise<Applied> {
  const { teamId, issueId, actorId, data, actions, controls } = input;
  const result: Applied = { applied: [], held: [], events: [] };

  if (Object.keys(data).length) {
    await tx.issue.update({
      where: { id: issueId },
      data: { ...data, revision: { increment: 1 } },
    });
    result.applied.push("fields");
  }
  for (const action of actions) {
    if (action.type === "add_label") {
      if (
        !(await tx.label.count({
          where: {
            id: action.labelId,
            retiredAt: null,
            isGroup: false,
            OR: [{ teamId }, { teamId: null }],
          },
        }))
      )
        continue;
      await tx.issueLabel.createMany({
        data: [{ issueId, labelId: action.labelId }],
        skipDuplicates: true,
      });
      result.applied.push(`label ${action.labelId}`);
    } else if (action.type === "remove_label") {
      await tx.issueLabel.deleteMany({
        where: { issueId, labelId: action.labelId },
      });
      result.applied.push(`unlabel ${action.labelId}`);
    } else if (action.type === "add_comment") {
      if (!workerRunning(controls, "notifications") || !actorId) {
        result.held.push("add_comment");
        continue;
      }
      await tx.comment.create({
        data: { issueId, authorId: actorId, body: action.body ?? "" },
      });
      result.applied.push("comment");
    } else if (action.type === "notify") {
      if (!workerRunning(controls, "notifications")) {
        result.held.push("notify");
        continue;
      }
      const { filterUnmuted } = await import("@/lib/services/notifications");
      const [recipient] = await filterUnmuted([action.userId], "SUBSCRIBED");

      if (recipient) {
        const issue = await tx.issue.findUnique({
          where: { id: issueId },
          select: { title: true },
        });

        await tx.notification.create({
          data: {
            userId: recipient,
            teamId,
            issueId,
            type: "SUBSCRIBED",
            title: `Automation: ${issue?.title ?? "issue"}`,
          },
        });
        result.applied.push(`notify ${recipient}`);
      }
    } else if (action.type === "emit_event") {
      const event = await recordDomainEvent(
        {
          teamId,
          type: `automation.${action.name}`,
          actorId,
          resourceType: "issue",
          resourceId: issueId,
          payload: {},
        },
        tx,
      );

      result.events.push(event);
      result.applied.push(`event automation.${action.name}`);
    }
  }
  return result;
}

/** A redelivered event never runs a rule twice: the run row is the key. */
async function ranForEvent(automationId: string, eventId: string) {
  return prisma.automationRun.findUnique({
    where: { automationId_eventId: { automationId, eventId } },
    select: { id: true },
  });
}

/**
 * Run every enabled rule for the triggers this change fired, in order of priority (position,
 * then age). When rules compete for one field the earlier one decides and the later ones'
 * wishes are recorded as superseded. Never throws: a broken rule is skipped and must not fail
 * the issue edit that caused it. Returns how many rules ran.
 */
export async function runAutomations(
  teamId: string,
  issueId: string,
  change: IssueChange | "created",
  actorId: string,
  depth = 0,
  cause: { eventId?: string | null; causedBy?: string } = {},
): Promise<number> {
  let ran = 0;

  try {
    const triggers = triggersFor(change);

    if (!triggers.length) return 0;
    const rules = await prisma.automation.findMany({
      where: { teamId, enabled: true, trigger: { in: triggers } },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: MAX_AUTOMATIONS_PER_TEAM,
    });
    const decided: Partial<Record<string, string>> = {};

    for (const rule of rules) {
      const started = Date.now();

      try {
        if (change !== "created" && change.skipRuleIds?.includes(rule.id))
          continue;
        if (cause.eventId && (await ranForEvent(rule.id, cause.eventId))) continue;
        const where = compileConditions(parseConditions(rule.conditions), {
          userId: actorId,
        });
        const actions = parseActions(rule.actions);

        if (!actions.length) continue;
        if (
          where &&
          !(await prisma.issue.count({
            where: { AND: [{ id: issueId, teamId }, where] },
          }))
        )
          continue;
        const { actions: kept, superseded } = resolvePriority(actions, decided);

        noteDecisions(kept, rule.id, decided);
        const current = await prisma.issue.findFirst({
          where: { id: issueId, teamId },
          select: CURRENT,
        });

        if (!current) continue;
        const data = await planFor(teamId, current, kept);
        const controls = await controlsForTeam(teamId);
        let applied: Applied;

        try {
          applied = await prisma.$transaction(async (tx) => {
            // The run row is written first: a second dispatcher of the same event
            // fails on its key and stops here, before anything changes.
            const run = await tx.automationRun.create({
              data: {
                automationId: rule.id,
                teamId,
                issueId,
                eventId: cause.eventId ?? null,
                trigger: rule.trigger,
                status: "ran",
                depth,
              },
              select: { id: true },
            });
            const outcome = await applyPlan(tx, {
              teamId,
              issueId,
              actorId,
              data,
              actions: kept,
              controls,
            });

            await tx.automationRun.update({
              where: { id: run.id },
              data: {
                outcome: {
                  ...outcome,
                  events: outcome.events.length,
                  superseded,
                  causedBy: cause.causedBy ?? null,
                },
                durationMs: Date.now() - started,
              },
            });
            return outcome;
          });
        } catch (error) {
          // A duplicate key is the idempotency speaking; anything else is a failed run.
          if (
            error instanceof Error &&
            "code" in error &&
            error.code === "P2002"
          )
            continue;
          await prisma.automationRun
            .create({
              data: {
                automationId: rule.id,
                teamId,
                issueId,
                eventId: cause.eventId ?? null,
                trigger: rule.trigger,
                status: "failed",
                depth,
                error:
                  error instanceof Error
                    ? error.message.slice(0, 500)
                    : "Automation failed",
                durationMs: Date.now() - started,
              },
            })
            .catch(() => undefined);
          throw error;
        }

        for (const event of applied.events)
          await dispatchDomainEvent({ event });
        ran += 1;
        await prisma.automation.update({
          where: { id: rule.id },
          data: { runCount: { increment: 1 }, lastRunAt: new Date() },
        });
        // A rule's own change can set off the rules for that change, each once, to a bound.
        if (depth + 1 < MAX_AUTOMATION_DEPTH && Object.keys(data).length) {
          await runAutomations(
            teamId,
            issueId,
            {
              statusChanged: data.status !== undefined && data.status !== current.status,
              priorityChanged:
                data.priority !== undefined && data.priority !== current.priority,
              assigneeChanged:
                data.assigneeId !== undefined &&
                data.assigneeId !== current.assigneeId,
              cycleChanged:
                data.cycleId !== undefined && data.cycleId !== current.cycleId,
              skipRuleIds: [
                ...(change === "created" ? [] : (change.skipRuleIds ?? [])),
                rule.id,
              ],
            },
            actorId,
            depth + 1,
            { causedBy: rule.id },
          );
        }
      } catch (error) {
        // One bad rule must not break the others.
        logger.error("automation.run_failed", { ruleId: rule.id }, error);
      }
    }
  } catch (error) {
    logger.error("automations.failed", { issueId }, error);
  }

  return ran;
}

/**
 * Runs the scheduled rules that are due at `now`, each in its own timezone. A slot is claimed
 * before anything changes: the run row's key is the rule and the slot, so a retried or a
 * duplicated schedule finds the claim and does nothing twice.
 */
export async function runScheduledAutomations(now = new Date()) {
  let ran = 0;
  let held = 0;
  const queued: DomainEvent[] = [];
  const rules = await prisma.automation.findMany({
    where: { enabled: true, trigger: "schedule" },
    include: { team: { select: { timezone: true } } },
  });

  for (const rule of rules) {
    const started = Date.now();
    const schedule = scheduleSchema.safeParse(rule.schedule);
    const slot =
      schedule.success && rule.team
        ? scheduleSlot(schedule.data, now, rule.team.timezone)
        : null;

    if (!schedule.success || !slot?.due) continue;
    const controls = await controlsForTeam(rule.teamId);

    if (!workerRunning(controls, "automations")) {
      held += 1;
      continue;
    }
    const claim = await prisma.automationRun
      .create({
        data: {
          automationId: rule.id,
          teamId: rule.teamId,
          trigger: rule.trigger,
          slot: slot.key,
          status: "ran",
          outcome: { slot: slot.key, timezone: schedule.data.timezone ?? rule.team.timezone },
        },
        select: { id: true },
      })
      .catch(() => null);

    // Already run in this slot.
    if (!claim) {
      held += 1;
      continue;
    }
    let matched = 0;
    let changed = 0;
    const errors: string[] = [];

    try {
      const where = compileConditions(parseConditions(rule.conditions), {});
      const actions = parseActions(rule.actions);
      const issues = where
        ? await prisma.issue.findMany({
            where: { teamId: rule.teamId, archivedAt: null, AND: [where] },
            select: CURRENT,
            orderBy: { updatedAt: "asc" },
            take: MAX_SCHEDULED_ISSUES,
          })
        : [];

      matched = issues.length;
      for (const current of issues) {
        try {
          const data = await planFor(rule.teamId, current, actions);

          await prisma.$transaction(async (tx) => {
            const outcome = await applyPlan(tx, {
              teamId: rule.teamId,
              issueId: current.id,
              actorId: rule.createdById ?? null,
              data,
              actions,
              controls,
            });

            for (const event of outcome.events) queued.push(event);
          });
          changed += 1;
        } catch (error) {
          errors.push(
            `${current.number}: ${error instanceof Error ? error.message : "failed"}`,
          );
        }
      }
      ran += 1;
      await prisma.automation.update({
        where: { id: rule.id },
        data: { runCount: { increment: 1 }, lastRunAt: now },
      });
    } catch (error) {
      logger.error("automation.schedule_failed", { ruleId: rule.id }, error);
      errors.push(error instanceof Error ? error.message : "failed");
    }
    await prisma.automationRun.update({
      where: { id: claim.id },
      data: {
        outcome: {
          slot: slot.key,
          matched,
          changed,
          errors: errors.slice(0, 20),
          capped: matched === MAX_SCHEDULED_ISSUES,
        },
        durationMs: Date.now() - started,
      },
    });
  }
  for (const event of queued) await dispatchDomainEvent({ event });

  return { ran, held };
}

/** How many issues one run of a scheduled rule changes; the rest wait for the next slot. */
const MAX_SCHEDULED_ISSUES = 100;

/**
 * Shows what a rule would do, changing nothing. For an issue rule, give an issue to judge it
 * against; without one, a sample of the team's issues says which would match its conditions.
 * For a scheduled rule, the issues it would change at their next run.
 */
export async function dryRunAutomation(
  teamId: string,
  automationId: string,
  role: Role,
  options: { issueId?: string; limit?: number } = {},
) {
  assertRole(role, "ADMIN");
  const rule = await prisma.automation.findFirst({ where: { id: automationId, teamId } });

  if (!rule) throw new AuthError("Automation not found", "NOT_FOUND", 404);
  const limit = Math.min(50, Math.max(1, options.limit ?? 20));
  const conditions = parseConditions(rule.conditions);
  const actions = parseActions(rule.actions);
  const where = compileConditions(conditions, {});
  const judge = async (current: Current) => ({
    issue: { id: current.id, number: current.number, title: current.title },
    matches: where
      ? Boolean(
          await prisma.issue.count({ where: { AND: [{ id: current.id }, where] } }),
        )
      : true,
    would: describePlan(current, await planFor(teamId, current, actions)),
  });

  if (options.issueId) {
    const current = await prisma.issue.findFirst({
      where: { id: options.issueId, teamId },
      select: CURRENT,
    });

    if (!current) throw new AuthError("Issue not found", "NOT_FOUND", 404);
    return {
      automation: { id: rule.id, name: rule.name, trigger: rule.trigger },
      dryRun: true,
      ...(await judge(current)),
    };
  }
  const issues = await prisma.issue.findMany({
    where: { teamId, archivedAt: null, ...(where ? { AND: [where] } : {}) },
    select: CURRENT,
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  const plans = [];

  for (const current of issues) plans.push(await judge(current));

  return {
    automation: { id: rule.id, name: rule.name, trigger: rule.trigger },
    dryRun: true,
    sample: plans,
    /** True when the sample is the whole matching set. */
    capped: issues.length === limit,
  };
}

/** The most recent runs of a team's rules, newest first. */
export async function listAutomationRuns(teamId: string, take = 30) {
  return prisma.automationRun.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
    take: Math.min(200, Math.max(1, take)),
    select: {
      id: true,
      automationId: true,
      issueId: true,
      eventId: true,
      slot: true,
      trigger: true,
      status: true,
      depth: true,
      outcome: true,
      error: true,
      durationMs: true,
      createdAt: true,
      automation: { select: { name: true } },
    },
  });
}
