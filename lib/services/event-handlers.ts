import type { DomainEvent } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { runWithContext } from "@/lib/request-context";

/**
 * What a handler sees: the stored fact plus the resource exactly as the caller saw it, so a
 * handler never has to re-read a row that another handler may already have changed. `cache`
 * lets handlers on one event share a lookup (the team row, say) without a second query.
 */
export type EventContext = {
  event: DomainEvent;
  snapshot: unknown;
  cache: Map<string, unknown>;
};

export type HandlerOutcome = { automationsRan?: number };

export type NamedEventHandler = {
  name: string;
  run: (context: EventContext) => Promise<HandlerOutcome | void>;
};

export type HandlerRun = {
  eventId: string;
  teamId: string;
  type: string;
  handler: string;
  ok: boolean;
  durationMs: number;
  error?: string;
  at: string;
};

export type DispatchResult = {
  eventId: string;
  type: string;
  /** Rules applied by automations; the caller re-reads the row when this is positive. */
  automationsRan: number;
  handlers: Array<Omit<HandlerRun, "eventId" | "teamId" | "type" | "at">>;
};

const registry = new Map<string, NamedEventHandler[]>();
const RECENT_RUNS_MAX = 100;
const recentRuns: HandlerRun[] = [];

/** Register handlers for an event type. They run in registration order, one at a time. */
export function registerEventHandlers(
  type: string,
  handlers: NamedEventHandler[],
  options: { before?: string } = {},
) {
  const existing = registry.get(type) ?? [];

  if (!options.before) {
    registry.set(type, [...existing, ...handlers]);

    return;
  }
  // Keep a named handler last even when later modules register more consumers — the
  // `automations` handler relies on this to stay the final writer on every event.
  const at = existing.findIndex((handler) => handler.name === options.before);

  if (at === -1) {
    registry.set(type, [...existing, ...handlers]);
  } else {
    registry.set(type, [
      ...existing.slice(0, at),
      ...handlers,
      ...existing.slice(at),
    ]);
  }
}

export function registeredEventHandlers(type: string) {
  return [...(registry.get(type) ?? [])];
}

let domainHandlersLoaded: Promise<void> | null = null;

/**
 * Domain handlers register themselves when their module loads. Loading them lazily, once,
 * keeps every entry point (routes, MCP, jobs, tests) on one registry without a circular
 * import between the engine and the modules that use it.
 */
async function ensureDomainHandlers() {
  domainHandlersLoaded ??= Promise.all([
    import("./issue-event-handlers"),
    import("./knowledge-event-handlers"),
    import("./search-event-handlers"),
  ]).then(
    () => undefined,
    (error) => {
      logger.error("event.handlers.load_failed", {}, error);
    },
  );
  await domainHandlersLoaded;
}

/**
 * Persist handler outcomes next to their event so admin diagnostics (and later audits)
 * read them from the database instead of one server's memory. Unrecorded best-effort
 * events have no row to attach to; a write failure is logged and never surfaces — the
 * dispatch result already carries everything the caller needs.
 */
async function persistHandlerRuns(
  event: DomainEvent,
  runs: DispatchResult["handlers"],
) {
  if (!runs.length || event.id.startsWith("unrecorded-")) return;

  try {
    await prisma.eventHandlerRun.createMany({
      data: runs.map((run) => ({
        eventId: event.id,
        teamId: event.teamId,
        type: event.type,
        handler: run.handler,
        ok: run.ok,
        durationMs: run.durationMs,
        error: run.error ?? null,
      })),
    });
  } catch (error) {
    logger.warn(
      "event.handler_runs_persist_failed",
      { eventId: event.id, type: event.type, handlers: runs.length },
      error,
    );
  }
}

/**
 * Run every handler for a stored event. Each handler is isolated: one failing handler is
 * logged with the event id and the rest still run, so a slow or broken consumer can never
 * take down the others. Never throws.
 */
export async function dispatchDomainEvent(input: {
  event: DomainEvent;
  snapshot?: unknown;
}): Promise<DispatchResult> {
  await ensureDomainHandlers();

  const { event } = input;
  const handlers = registry.get(event.type) ?? [];
  // One cache per dispatch, shared by every handler of this event.
  const cache = new Map<string, unknown>();
  const runs: DispatchResult["handlers"] = [];
  let automationsRan = 0;

  for (const handler of handlers) {
    const started = Date.now();
    let ok = true;
    let error: string | undefined;

    try {
      const outcome = await runWithContext({ eventId: event.id }, () =>
        handler.run({ event, snapshot: input.snapshot, cache }),
      );

      automationsRan += outcome?.automationsRan ?? 0;
    } catch (cause) {
      ok = false;
      error = cause instanceof Error ? cause.message : String(cause);
      logger.error(
        "event.handler.failed",
        { eventId: event.id, type: event.type, handler: handler.name },
        cause,
      );
    }

    const durationMs = Date.now() - started;
    const run: HandlerRun = {
      eventId: event.id,
      teamId: event.teamId,
      type: event.type,
      handler: handler.name,
      ok,
      durationMs,
      ...(error ? { error } : {}),
      at: new Date().toISOString(),
    };

    recentRuns.unshift(run);
    if (recentRuns.length > RECENT_RUNS_MAX)
      recentRuns.length = RECENT_RUNS_MAX;
    runs.push({
      handler: handler.name,
      ok,
      durationMs,
      ...(error ? { error } : {}),
    });

    if (ok) {
      logger.debug("event.handler.completed", {
        eventId: event.id,
        type: event.type,
        handler: handler.name,
        durationMs,
      });
    }
  }

  await persistHandlerRuns(event, runs);

  return {
    eventId: event.id,
    type: event.type,
    automationsRan,
    handlers: runs,
  };
}

/** Handler outcomes remembered by this server instance, newest first. */
export function recentHandlerRuns(take = 50): HandlerRun[] {
  return recentRuns.slice(0, Math.min(RECENT_RUNS_MAX, Math.max(0, take)));
}

/** Test hook: forget the remembered handler outcomes. */
export function resetRecentHandlerRuns() {
  recentRuns.length = 0;
}
