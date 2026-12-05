import type { DomainEvent, Prisma } from "@/lib/generated/prisma/client";

import { randomUUID } from "node:crypto";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";

export const DOMAIN_EVENT_SCHEMA_VERSION = 1;
export const DOMAIN_EVENT_RETENTION_DAYS = 90;

type EventWriter = Pick<Prisma.TransactionClient, "domainEvent" | "team">;

export type DomainEventInput = {
  teamId: string;
  type: string;
  actorId?: string | null;
  resourceType: string;
  resourceId?: string | null;
  payload?: unknown;
  schemaVersion?: number;
  /** Carried onto the fact; resolved from the team when omitted. */
  workspaceId?: string | null;
};

function jsonPayload(value: unknown): Prisma.InputJsonValue {
  // Domain payloads are intentionally snapshots rather than live Prisma rows.
  // JSON serialization also normalizes Date values and removes undefined fields.
  return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
}

/**
 * The workspace a team belongs to. Events carry it so workspace-scoped consumers never
 * need the join; a failed lookup degrades to null rather than losing the fact.
 */
async function resolveWorkspaceId(
  teamId: string,
  db: EventWriter,
): Promise<string | null> {
  try {
    const team = await db.team.findUnique({
      where: { id: teamId },
      select: { workspaceId: true },
    });

    return team?.workspaceId ?? null;
  } catch {
    return null;
  }
}

/**
 * Store a durable domain fact. Pass the caller's transaction to commit the event
 * atomically with the mutation it describes.
 */
export async function recordDomainEvent(
  input: DomainEventInput,
  db: EventWriter = prisma,
) {
  return db.domainEvent.create({
    data: {
      teamId: input.teamId,
      type: input.type,
      schemaVersion: input.schemaVersion ?? DOMAIN_EVENT_SCHEMA_VERSION,
      actorId: input.actorId ?? null,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      payload: jsonPayload(input.payload),
      workspaceId:
        input.workspaceId !== undefined
          ? input.workspaceId
          : await resolveWorkspaceId(input.teamId, db),
    },
  });
}

export async function listRecentDomainEvents(teamId: string, take = 50) {
  return prisma.domainEvent.findMany({
    where: { teamId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(200, Math.max(1, take)),
  });
}

export type EmitOptions = {
  db?: EventWriter;
  /** The resource as the caller saw it, handed to the handlers. */
  snapshot?: unknown;
  /**
   * Paths that were never transactional keep their side effects even when the event row
   * cannot be written: the failure is logged and handlers run on an unsaved event.
   */
  bestEffort?: boolean;
};

/**
 * Record a fact and run everything that reacts to it. Pass the mutation's transaction as
 * `db` to commit the fact with the change it describes; handlers always run afterwards.
 */
export async function emitDomainEvent(
  input: DomainEventInput,
  options: EmitOptions = {},
) {
  let event: DomainEvent;

  try {
    event = await recordDomainEvent(input, options.db);
  } catch (error) {
    if (!options.bestEffort) throw error;

    logger.warn(
      "event.record_failed",
      { type: input.type, teamId: input.teamId },
      error,
    );
    event = {
      id: `unrecorded-${randomUUID()}`,
      teamId: input.teamId,
      type: input.type,
      schemaVersion: input.schemaVersion ?? DOMAIN_EVENT_SCHEMA_VERSION,
      actorId: input.actorId ?? null,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      payload: jsonPayload(input.payload) as Prisma.JsonValue,
      workspaceId: input.workspaceId ?? null,
      createdAt: new Date(),
    };
  }

  const result = await dispatchDomainEvent({
    event,
    snapshot: options.snapshot,
  });

  return { event, result };
}

export async function pruneDomainEvents(now = new Date()): Promise<number> {
  const cutoff = new Date(
    now.getTime() - DOMAIN_EVENT_RETENTION_DAYS * 86_400_000,
  );
  const result = await prisma.domainEvent.deleteMany({
    where: { createdAt: { lt: cutoff } },
  });

  return result.count;
}
