import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  eventHandlerRun: { createMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import {
  type DispatchResult,
  dispatchDomainEvent,
  recentHandlerRuns,
  registerEventHandlers,
  registeredEventHandlers,
  resetRecentHandlerRuns,
} from "@/lib/services/event-handlers";

function event(type: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "evt-1",
    teamId: "team-1",
    type,
    schemaVersion: 1,
    actorId: "user-1",
    resourceType: "issue",
    resourceId: "issue-1",
    payload: {},
    createdAt: new Date("2026-12-05T10:00:00.000Z"),
    ...overrides,
  };
}

describe("domain event dispatch", () => {
  beforeEach(() => {
    resetRecentHandlerRuns();
    db.eventHandlerRun.createMany.mockClear();
    db.eventHandlerRun.createMany.mockResolvedValue({ count: 0 });
  });

  it("runs handlers in registration order with the snapshot", async () => {
    const calls: string[] = [];

    registerEventHandlers("test.ordered", [
      {
        name: "first",
        run: async ({ snapshot }) => {
          calls.push(`first:${(snapshot as { n: number }).n}`);
        },
      },
      {
        name: "second",
        run: async ({ event: stored, cache }) => {
          cache.set("team", "acme");
          calls.push(`second:${stored.id}`);
        },
      },
      {
        name: "third",
        run: async ({ cache }) => {
          calls.push(`third:${String(cache.get("team"))}`);
        },
      },
    ]);

    const result: DispatchResult = await dispatchDomainEvent({
      event: event("test.ordered"),
      snapshot: { n: 7 },
    });

    expect(calls).toEqual(["first:7", "second:evt-1", "third:acme"]);
    expect(result.handlers.map((handler) => handler.handler)).toEqual([
      "first",
      "second",
      "third",
    ]);
    expect(result.handlers.every((handler) => handler.ok)).toBe(true);
    expect(result).toMatchObject({ eventId: "evt-1", type: "test.ordered" });
  });

  it("isolates a failing handler, keeps the rest running and sums outcomes", async () => {
    const later = vi.fn();

    registerEventHandlers("test.failing", [
      {
        name: "boom",
        run: async () => {
          throw new Error("receiver down");
        },
      },
      { name: "rules", run: async () => ({ automationsRan: 2 }) },
      { name: "rules-too", run: async () => ({ automationsRan: 1 }) },
      { name: "later", run: later },
    ]);

    const result = await dispatchDomainEvent({ event: event("test.failing") });

    expect(result.automationsRan).toBe(3);
    expect(result.handlers[0]).toMatchObject({
      handler: "boom",
      ok: false,
      error: "receiver down",
    });
    expect(result.handlers.slice(1).every((handler) => handler.ok)).toBe(true);
    expect(later).toHaveBeenCalledTimes(1);

    const remembered = recentHandlerRuns(10);

    expect(remembered[0]).toMatchObject({
      eventId: "evt-1",
      teamId: "team-1",
      type: "test.failing",
      handler: "later",
      ok: true,
    });
    expect(remembered).toHaveLength(4);
    expect(remembered.some((run) => !run.ok)).toBe(true);
  });

  it("persists one outcome row per handler, including failures", async () => {
    registerEventHandlers("test.persist", [
      { name: "fine", run: async () => undefined },
      {
        name: "broken",
        run: async () => {
          throw new Error("nope");
        },
      },
    ]);

    await dispatchDomainEvent({ event: event("test.persist") });

    expect(db.eventHandlerRun.createMany).toHaveBeenCalledTimes(1);
    const arg = db.eventHandlerRun.createMany.mock.calls[0][0];

    expect(arg.data).toHaveLength(2);
    expect(arg.data[0]).toMatchObject({
      eventId: "evt-1",
      teamId: "team-1",
      type: "test.persist",
      handler: "fine",
      ok: true,
    });
    expect(arg.data[1]).toMatchObject({
      handler: "broken",
      ok: false,
      error: "nope",
    });
  });

  it("skips persistence for unrecorded best-effort events", async () => {
    registerEventHandlers("test.unrecorded", [
      { name: "only", run: async () => undefined },
    ]);

    await dispatchDomainEvent({
      event: event("test.unrecorded", { id: "unrecorded-abc" }),
    });

    expect(db.eventHandlerRun.createMany).not.toHaveBeenCalled();
  });

  it("survives a failed outcome write without failing the dispatch", async () => {
    registerEventHandlers("test.persist-fail", [
      { name: "only", run: async () => undefined },
    ]);
    db.eventHandlerRun.createMany.mockRejectedValueOnce(
      new Error("connection lost"),
    );

    await expect(
      dispatchDomainEvent({ event: event("test.persist-fail") }),
    ).resolves.toMatchObject({ automationsRan: 0 });
  });

  it("is a no-op for a type nobody handles and never throws", async () => {
    await expect(
      dispatchDomainEvent({ event: event("test.unknown") }),
    ).resolves.toMatchObject({ automationsRan: 0, handlers: [] });
    expect(registeredEventHandlers("test.unknown")).toEqual([]);
  });

  it("keeps automations last on every issue event", async () => {
    await dispatchDomainEvent({ event: event("test.unknown") });

    for (const type of ["issue.created", "issue.updated", "comment.created"]) {
      const names = registeredEventHandlers(type).map(
        (handler) => handler.name,
      );

      expect(names[names.length - 1], type).toBe("automations");
    }
  });

  it("preserves the order the services used to call consumers in directly", async () => {
    await dispatchDomainEvent({ event: event("test.unknown") });

    expect(
      registeredEventHandlers("issue.created").map((handler) => handler.name),
    ).toEqual([
      "webhooks",
      "triage",
      "triage-owner",
      "slack",
      "assignee-email",
      "activity",
      "search-index",
      "automations",
    ]);
    expect(
      registeredEventHandlers("issue.updated").map((handler) => handler.name),
    ).toEqual([
      "assignee-notification",
      "status-notification",
      "activity",
      "slack-assigned",
      "slack-status",
      "github-pr-comment",
      "webhooks",
      "search-index",
      "automations",
    ]);
    expect(
      registeredEventHandlers("comment.created").map((handler) => handler.name),
    ).toEqual([
      "subscribers",
      "mentions",
      "webhooks",
      "slack",
      "search-index",
      "automations",
    ]);
    expect(
      registeredEventHandlers("issue.archived").map((h) => h.name),
    ).toEqual(["activity", "webhooks", "search-index"]);
    expect(registeredEventHandlers("issue.labeled").map((h) => h.name)).toEqual(
      ["activity", "automations"],
    );
    // Planning resources index too (and releases dispatch webhooks first).
    expect(registeredEventHandlers("release.created").map((h) => h.name)).toEqual(
      ["webhooks", "search-index"],
    );
    expect(registeredEventHandlers("project.deleted").map((h) => h.name)).toEqual(
      ["search-index"],
    );
  });
});
