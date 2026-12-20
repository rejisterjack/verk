import { AsyncLocalStorage } from "node:async_hooks";

import type { DomainEvent } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { recordDuration } from "@/lib/services/metrics";
import { runWithContext } from "@/lib/request-context";
import {
  controlsForTeam,
  workerHeldBy,
  type WorkerClass,
} from "@/lib/services/workspace-controls";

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
  /** Handlers that would have run but were held, by the workspace's controls or by the caller. */
  suppressed: number;
  handlers: Array<Omit<HandlerRun, "eventId" | "teamId" | "type" | "at">>;
};

/**
 * What a handler does beyond keeping the workspace's own records in step. Read from its
 * name, so a handler never has to declare it and a new one is held rather than overlooked:
 * only the two names known to be purely internal are never held.
 */
const INTERNAL_HANDLERS = new Set(["activity", "search-index"]);

export function effectClassOf(name: string): WorkerClass | "internal" {
  if (INTERNAL_HANDLERS.has(name)) return "internal";
  if (name.startsWith("automation")) return "automations";
  if (/^(webhook|legacy-project-webhook|slack|github|gitlab|sentry)/.test(name))
    return "integrations";
  return "notifications";
}

const heldByCaller = new AsyncLocalStorage<{ suppressed: number }>();

/**
 * Runs `fn` with every effect held: a shadow import or a replay changes the workspace's own
 * records and sends nothing anywhere, however deep the dispatch is. Resolves to what `fn`
 * returned and to how many handlers were held, so a caller can keep that count on its run.
 */
export async function runWithoutEffects<T>(
  fn: () => T,
): Promise<{ value: T; suppressed: number }> {
  const held = { suppressed: 0 };
  const value = await heldByCaller.run(held, fn);

  return { value, suppressed: held.suppressed };
}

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
  let suppressed = 0;
  const effects =
    handlers.some((handler) => effectClassOf(handler.name) !== "internal")
      ? await controlsForTeam(event.teamId)
      : null;
  const dispatchStarted = Date.now();

  for (const handler of handlers) {
    // The workspace's controls hold a class of work; a replay or an import holds them all.
    const effect = effectClassOf(handler.name);
    const caller = heldByCaller.getStore();
    const held =
      effect === "internal"
        ? null
        : caller
          ? "held-by-caller"
          : effects
            ? workerHeldBy(effects, effect)
            : null;

    if (held) {
      suppressed += 1;
      if (caller) caller.suppressed += 1;
      runs.push({ handler: handler.name, ok: true, durationMs: 0, error: `suppressed:${held}` });
      logger.debug("event.handler.suppressed", {
        eventId: event.id,
        type: event.type,
        handler: handler.name,
        held,
      });
      continue;
    }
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

    recordDuration("handler", handler.name, durationMs, ok);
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
  recordDuration(
    "dispatch",
    event.type,
    Date.now() - dispatchStarted,
    runs.every((run) => run.ok),
  );

  return {
    eventId: event.id,
    type: event.type,
    automationsRan,
    suppressed,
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
