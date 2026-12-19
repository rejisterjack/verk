import { z } from "zod";

import { type AuditEvent, recordAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import {
  DELIVERY_TIMEOUT_MS,
  isSafeWebhookUrl,
  KEEP_DELIVERIES_DAYS,
  MAX_ATTEMPTS,
  nextAttemptAt,
} from "@/lib/webhook-delivery";
import { webhookHeaders } from "@/lib/webhook-sign";
import {
  bodyType,
  WEBHOOK_FORMATS,
  WEBHOOK_RESOURCES,
  eventsForResources,
} from "@/lib/webhook-envelope";
import { linearBody } from "@/lib/services/webhook-body";
import { AuthError } from "@/lib/errors";
import { randomToken } from "@/lib/utils";

export const WEBHOOK_EVENTS = [
  "issue.created",
  "issue.updated",
  "issue.deleted",
  "issue.archived",
  "issue.restored",
  "comment.created",
  "comment.updated",
  "comment.deleted",
  "attachment.created",
  "attachment.deleted",
  "project.updated",
  "release.created",
  "release.updated",
  "release.deleted",
  "releaseNote.created",
  "releaseNote.updated",
  "initiativeUpdate.created",
  "initiativeUpdate.updated",
  "projectUpdate.created",
  "projectUpdate.updated",
  "cycle.advanced",
  // Knowledge workspace. Payloads carry ids and metadata only — never page
  // bodies, passcodes, or storage URLs.
  "knowledge.page.created",
  "knowledge.page.archived",
  "knowledge.page.deprecated",
  "knowledge.page.restored",
  "knowledge.review.requested",
  "knowledge.review.approved",
  "knowledge.review.rejected",
  "knowledge.review.overdue",
  "knowledge.save.conflict",
  "knowledge.share.created",
  "knowledge.share.revoked",
  "knowledge.share.denied",
  "knowledge.asset.created",
  "knowledge.asset.deleted",
  "knowledge.export.ready",
  // Project phases.
  "phase.created",
  "phase.updated",
  "phase.deleted",
  "phase.transitioned",
  "phase.requirement.added",
  "phase.requirement.removed",
  "phase.approval.recorded",
  "phase.gate.blocked",
  // Agent control plane.
  "agent.claim.compensated",
] as const;

/**
 * Default subscription for a new hook: the original issue-centric set. Knowledge
 * and phase events are opt-in so existing automation expectations never change
 * shape underneath a team.
 */
export const DEFAULT_WEBHOOK_EVENTS = [
  "issue.created",
  "issue.updated",
  "issue.deleted",
  "issue.archived",
  "issue.restored",
  "comment.created",
  "attachment.created",
  "attachment.deleted",
  "project.updated",
  "cycle.advanced",
] as const;

const subscriptionFields = {
  events: z.array(z.string()).min(1).max(WEBHOOK_EVENTS.length).optional(),
  resourceTypes: z
    .array(z.enum(WEBHOOK_RESOURCES))
    .min(1)
    .max(WEBHOOK_RESOURCES.length)
    .optional(),
  label: z.string().trim().max(128).nullable().optional(),
  enabled: z.boolean().optional(),
};

export const webhookSchema = z.object({
  url: z.string().url(),
  ...subscriptionFields,
  format: z.enum(WEBHOOK_FORMATS).default("verk"),
});
const webhookUpdateSchema = z.object(subscriptionFields).strict();

export const webhookView = {
  id: true,
  teamId: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  url: true,
  label: true,
  events: true,
  resourceTypes: true,
  format: true,
  disabledAt: true,
} as const;

function subscriptions(input: z.infer<typeof webhookUpdateSchema>) {
  if (input.resourceTypes && input.events)
    throw new AuthError(
      "Choose resource types or events, not both",
      "BAD_REQUEST",
      400,
    );
  if (input.resourceTypes) {
    const resourceTypes = [...new Set(input.resourceTypes)];

    return { resourceTypes, events: eventsForResources(resourceTypes) };
  }
  if (input.events) {
    if (
      input.events.some(
        (event) => !(WEBHOOK_EVENTS as readonly string[]).includes(event),
      )
    )
      throw new AuthError("Unknown event", "BAD_REQUEST", 400);

    return { events: [...new Set(input.events)], resourceTypes: [] };
  }

  return undefined;
}

export async function listWebhooks(teamId: string) {
  return prisma.webhook.findMany({
    where: { teamId },
    select: webhookView,
    orderBy: { createdAt: "desc" },
  });
}

export async function createWebhook(
  teamId: string,
  userId: string,
  input: unknown,
) {
  const data = webhookSchema.parse(input);

  if (!isSafeWebhookUrl(data.url)) {
    throw new AuthError(
      "Webhook URLs must be public https addresses (not localhost or a private network)",
      "BAD_REQUEST",
      400,
    );
  }
  const streams = subscriptions(data) ?? {
    events: [...DEFAULT_WEBHOOK_EVENTS],
    resourceTypes: [],
  };
  const secret = randomToken(24);

  const created = await prisma.webhook.create({
    data: {
      teamId,
      createdById: userId,
      url: data.url,
      ...streams,
      label: data.label || null,
      disabledAt: data.enabled === false ? new Date() : null,
      format: data.format,
      secret,
    },
  });

  await recordAudit({
    teamId,
    actor: { id: userId },
    action: "webhook.created",
    targetType: "webhook",
    targetId: created.id,
    summary: `Created a webhook to ${new URL(data.url).host}`,
    metadata: {
      host: new URL(data.url).host,
      events: streams.events.join(","),
    },
  });

  return created;
}

export async function deleteWebhook(
  teamId: string,
  webhookId: string,
  actor?: AuditEvent["actor"],
) {
  const existing = await prisma.webhook.findFirst({
    where: { id: webhookId, teamId },
  });

  if (!existing) throw new AuthError("Webhook not found", "NOT_FOUND", 404);
  await prisma.webhook.delete({ where: { id: webhookId } });
  await recordAudit({
    teamId,
    actor,
    action: "webhook.deleted",
    targetType: "webhook",
    targetId: webhookId,
    summary: `Deleted the webhook to ${safeHost(existing.url)}`,
    metadata: { host: safeHost(existing.url) },
  });
}

function safeHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "unknown host";
  }
}

export async function updateWebhook(
  teamId: string,
  webhookId: string,
  input: unknown,
  actor?: AuditEvent["actor"],
) {
  const data = webhookUpdateSchema.parse(input);
  const streams = subscriptions(data);

  if (!streams && data.label === undefined && data.enabled === undefined)
    throw new AuthError("Nothing to update", "BAD_REQUEST", 400);
  const existing = await prisma.webhook.findFirst({
    where: { id: webhookId, teamId },
    select: { url: true },
  });

  if (!existing) throw new AuthError("Webhook not found", "NOT_FOUND", 404);
  const updated = await prisma.webhook.update({
    where: { id: webhookId, teamId },
    select: webhookView,
    data: {
      ...streams,
      ...(data.label !== undefined ? { label: data.label || null } : {}),
      ...(data.enabled !== undefined
        ? { disabledAt: data.enabled ? null : new Date() }
        : {}),
    },
  });

  await recordAudit({
    teamId,
    actor,
    action:
      streams || data.label !== undefined
        ? "webhook.updated"
        : data.enabled
          ? "webhook.enabled"
          : "webhook.disabled",
    targetType: "webhook",
    targetId: webhookId,
    summary: "Updated webhook for " + safeHost(existing.url),
    metadata: {
      events: updated.events.join(","),
      enabled: !updated.disabledAt,
    },
  });

  return updated;
}

export async function rotateWebhookSecret(
  teamId: string,
  webhookId: string,
  actor: AuditEvent["actor"],
) {
  const secret = randomToken(24);
  const updated = await prisma.webhook.updateMany({
    where: { id: webhookId, teamId },
    data: { secret },
  });

  if (!updated.count)
    throw new AuthError("Webhook not found", "NOT_FOUND", 404);
  await recordAudit({
    teamId,
    actor,
    action: "webhook.rotated",
    targetType: "webhook",
    targetId: webhookId,
    summary: "Rotated webhook signing secret",
  });

  return { secret };
}

export async function setWebhookDisabled(
  teamId: string,
  webhookId: string,
  disabled: boolean,
  actor?: AuditEvent["actor"],
) {
  return updateWebhook(teamId, webhookId, { enabled: !disabled }, actor);
}

export { signWebhookBody } from "@/lib/webhook-sign";

/** A believable example body for each event, so an integration can be tested without real data. */
export function samplePayload(event: string) {
  const issue = {
    id: "ckexample0000000000000000",
    number: 42,
    title: "Example issue",
    description: "This is a sample payload.",
    status: "TODO",
    priority: "HIGH",
    assigneeId: null,
  };

  if (event.startsWith("comment.")) {
    return {
      event,
      teamId: "team_example",
      payload: { issueId: issue.id, body: "Sample comment" },
    };
  }
  if (event.startsWith("attachment.")) {
    return {
      event,
      teamId: "team_example",
      payload: { issueId: issue.id, name: "example.png" },
    };
  }

  return { event, teamId: "team_example", payload: issue };
}

/** One HTTP attempt for a recorded delivery; updates its row and schedules a retry if due. */
async function scheduleRetry(teamId: string, runAt: Date) {
  const { enqueueJob } = await import("@/lib/services/jobs");
  const minute = Math.floor(runAt.getTime() / 60_000);

  await enqueueJob({
    kind: "webhook.retry_due",
    teamId,
    runAt,
    payload: { limit: 100 },
    dedupeKey: `webhook-retry:${teamId}:${minute}`,
  });
}

async function attemptDelivery(deliveryId: string) {
  const delivery = await prisma.webhookDelivery.findUnique({
    where: { id: deliveryId },
    include: { webhook: true },
  });

  if (!delivery || delivery.status === "delivered") return delivery;
  const hook = delivery.webhook;
  const attempts = delivery.attempts + 1;
  let code: number | null = null;
  let failure: string | null = null;

  if (hook.disabledAt || !isSafeWebhookUrl(hook.url)) {
    // A disabled hook, or one whose address is now refused, is not retried at all.
    return prisma.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        status: "failed",
        attempts,
        lastError: hook.disabledAt
          ? "Webhook is disabled"
          : "Destination is not allowed",
        nextAttemptAt: null,
      },
    });
  }
  const controller = new AbortController();
  const type = hook.format === "linear" ? bodyType(delivery.body) : null;
  const timestamp = type ? Date.now() : undefined;
  // Keep event creation and the delivery id stable. Sign the exact bytes of this attempt.
  const body = type
    ? JSON.stringify({
        ...JSON.parse(delivery.body),
        webhookTimestamp: timestamp,
      })
    : delivery.body;
  const timer = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);

  try {
    const response = await fetch(hook.url, {
      method: "POST",
      redirect: "manual", // a redirect could send us somewhere the URL check never saw
      signal: controller.signal,
      headers: webhookHeaders({
        format: hook.format,
        secret: hook.secret,
        body,
        event: delivery.event,
        deliveryId: delivery.id,
        linearType: type,
        timestamp,
      }),
      body,
    });

    code = response.status;
    if (!response.ok) failure = `HTTP ${response.status}`;
  } catch (error) {
    failure =
      error instanceof Error ? error.message.slice(0, 200) : "Network error";
  } finally {
    clearTimeout(timer);
  }

  if (!failure) {
    return prisma.webhookDelivery.update({
      where: { id: deliveryId },
      data: {
        body,
        status: "delivered",
        attempts,
        lastCode: code,
        lastError: null,
        deliveredAt: new Date(),
        nextAttemptAt: null,
      },
    });
  }
  const next = nextAttemptAt(attempts, code);

  const updated = await prisma.webhookDelivery.update({
    where: { id: deliveryId },
    data: {
      body,
      status: next ? "pending" : "failed",
      attempts,
      lastCode: code,
      lastError: failure,
      nextAttemptAt: next,
    },
  });

  if (next) await scheduleRetry(delivery.teamId, next);

  return updated;
}

/**
 * Record a delivery for every subscribed webhook and make the first attempt now. Failures are
 * retried later by `retryDueDeliveries` (the daily cron plus the manual "retry" button), so a
 * receiver being down no longer loses the event.
 */
export async function dispatchWebhooks(
  teamId: string,
  event: string,
  payload: unknown,
  /** Only read for a Linear-compatible hook: `updatedFrom` is the previous values of an update. */
  extra?: {
    actorId?: string | null;
    updatedFrom?: Record<string, unknown> | null;
  },
) {
  const hooks = await prisma.webhook.findMany({
    where: { teamId, disabledAt: null, events: { has: event } },
  });

  const verkBody = JSON.stringify({ event, payload, teamId });
  // Built once, and only if some hook asked for it. It falls back to the Verk body for an event
  // Linear has no equivalent for, so a hook never silently misses an event.
  const linear = hooks.some((hook) => hook.format === "linear")
    ? await linearBody(
        teamId,
        event,
        payload,
        extra?.updatedFrom ?? null,
        extra?.actorId,
      )
    : null;

  await Promise.allSettled(
    hooks.map(async (hook) => {
      const delivery = await prisma.webhookDelivery.create({
        data: {
          teamId,
          webhookId: hook.id,
          event,
          body: hook.format === "linear" && linear ? linear(hook.id) : verkBody,
        },
      });

      await attemptDelivery(delivery.id);
    }),
  );

  // Vercel Hobby crons run once a day, which is too slow for a 1-minute backoff. Teams that use
  // webhooks are by definition generating events, so use them to also retry that team's overdue
  // deliveries. Small, index-backed, and never allowed to fail the write that triggered it.
  if (hooks.length > 0) {
    await retryDueDeliveries(5, teamId).catch(() => 0);
  }
}

/**
 * Retry deliveries whose time has come. Returns how many were attempted. Pass `teamId` to limit
 * the sweep to one team (used by `dispatchWebhooks`); the daily cron sweeps everyone.
 */
export async function retryDueDeliveries(
  limit = 100,
  teamId?: string,
): Promise<number> {
  const due = await prisma.webhookDelivery.findMany({
    where: {
      status: "pending",
      nextAttemptAt: { lte: new Date() },
      ...(teamId ? { teamId } : {}),
    },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
    select: { id: true },
  });

  await Promise.allSettled(due.map((row) => attemptDelivery(row.id)));

  return due.length;
}

/** Recent deliveries for a team, newest first. */
export async function listDeliveries(teamId: string, take = 50) {
  return prisma.webhookDelivery.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
    take: Math.min(200, take),
    select: {
      id: true,
      event: true,
      status: true,
      attempts: true,
      lastCode: true,
      lastError: true,
      createdAt: true,
      deliveredAt: true,
      webhook: { select: { id: true, url: true } },
    },
  });
}

/** Retry one failed or pending delivery right now (admins). */
export async function retryDelivery(teamId: string, deliveryId: string) {
  const delivery = await prisma.webhookDelivery.findFirst({
    where: { id: deliveryId, teamId },
  });

  if (!delivery) throw new AuthError("Delivery not found", "NOT_FOUND", 404);
  if (delivery.status === "delivered") {
    throw new AuthError("That delivery already succeeded", "BAD_REQUEST", 400);
  }
  await prisma.webhookDelivery.update({
    where: { id: deliveryId },
    data: {
      status: "pending",
      attempts: Math.min(delivery.attempts, MAX_ATTEMPTS - 1),
    },
  });
  await attemptDelivery(deliveryId);

  return prisma.webhookDelivery.findUnique({ where: { id: deliveryId } });
}

export async function pruneDeliveries(): Promise<number> {
  const cutoff = new Date(Date.now() - KEEP_DELIVERIES_DAYS * 86_400_000);
  const result = await prisma.webhookDelivery.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });

  return result.count;
}
