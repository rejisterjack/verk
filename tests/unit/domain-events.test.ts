import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  domainEvent: {
    create: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
  },
  team: { findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import {
  DOMAIN_EVENT_RETENTION_DAYS,
  emitDomainEvent,
  listRecentDomainEvents,
  pruneDomainEvents,
  recordDomainEvent,
} from "@/lib/services/domain-events";

beforeEach(() => {
  vi.clearAllMocks();
  db.domainEvent.create.mockImplementation(async ({ data }) => data);
  db.domainEvent.deleteMany.mockResolvedValue({ count: 2 });
  db.domainEvent.findMany.mockResolvedValue([]);
  db.team.findUnique.mockResolvedValue({ workspaceId: "ws-1" });
});

describe("domain events", () => {
  it("stores normalized, versioned snapshots", async () => {
    await recordDomainEvent({
      teamId: "team-1",
      type: "issue.created",
      actorId: "user-1",
      resourceType: "issue",
      resourceId: "issue-1",
      payload: { at: new Date("2026-12-05T10:00:00.000Z"), skip: undefined },
    });

    expect(db.domainEvent.create).toHaveBeenCalledWith({
      data: {
        teamId: "team-1",
        type: "issue.created",
        schemaVersion: 1,
        actorId: "user-1",
        resourceType: "issue",
        resourceId: "issue-1",
        payload: { at: "2026-12-05T10:00:00.000Z" },
        workspaceId: "ws-1",
      },
    });
  });

  it("carries the workspace: explicit wins, the team resolves it otherwise, null degrades", async () => {
    await recordDomainEvent({
      teamId: "team-1",
      type: "test.explicit",
      resourceType: "test",
      workspaceId: "ws-explicit",
    });
    expect(db.domainEvent.create.mock.calls[0][0].data.workspaceId).toBe(
      "ws-explicit",
    );

    db.team.findUnique.mockResolvedValue({ workspaceId: "ws-from-team" });
    await recordDomainEvent({
      teamId: "team-1",
      type: "test.resolved",
      resourceType: "test",
    });
    expect(db.domainEvent.create.mock.calls[1][0].data.workspaceId).toBe(
      "ws-from-team",
    );
    expect(db.team.findUnique).toHaveBeenCalledWith({
      where: { id: "team-1" },
      select: { workspaceId: true },
    });

    db.team.findUnique.mockRejectedValue(new Error("db down"));
    await recordDomainEvent({
      teamId: "team-1",
      type: "test.degraded",
      resourceType: "test",
    });
    expect(db.domainEvent.create.mock.calls[2][0].data.workspaceId).toBeNull();
  });

  it("stores a fact and runs its handlers; a failed write still lets side effects run", async () => {
    const { registerEventHandlers } =
      await import("@/lib/services/event-handlers");
    const handled: string[] = [];

    registerEventHandlers("test.emit", [
      {
        name: "spy",
        run: async ({ event }) => {
          handled.push(`${event.id}:${event.type}`);
        },
      },
    ]);
    // A real insert answers with the stored row, id included.
    db.domainEvent.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: "evt-recorded",
      createdAt: new Date("2026-12-05T10:00:00.000Z"),
    }));

    const { event, result } = await emitDomainEvent({
      teamId: "team-1",
      type: "test.emit",
      resourceType: "test",
    });

    expect(event.id).toBe("evt-recorded");
    expect(result.handlers).toEqual([
      { handler: "spy", ok: true, durationMs: expect.any(Number) },
    ]);
    expect(handled).toEqual(["evt-recorded:test.emit"]);

    db.domainEvent.create.mockRejectedValueOnce(new Error("db down"));

    await expect(
      emitDomainEvent(
        { teamId: "team-1", type: "test.emit", resourceType: "test" },
        { bestEffort: true },
      ),
    ).resolves.toMatchObject({
      event: { type: "test.emit" },
      result: { automationsRan: 0 },
    });
    expect(handled).toHaveLength(2);
    expect(handled[1]).toMatch(/^unrecorded-/);

    db.domainEvent.create.mockRejectedValueOnce(new Error("db down"));
    await expect(
      emitDomainEvent({
        teamId: "team-1",
        type: "test.emit",
        resourceType: "test",
      }),
    ).rejects.toThrow("db down");
    expect(handled).toHaveLength(2);
  });

  it("bounds reads and prunes events after the retention window", async () => {
    await listRecentDomainEvents("team-1", 500);
    expect(db.domainEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 200, where: { teamId: "team-1" } }),
    );

    const now = new Date("2026-12-05T00:00:00.000Z");
    await expect(pruneDomainEvents(now)).resolves.toBe(2);
    const cutoff = new Date(
      now.getTime() - DOMAIN_EVENT_RETENTION_DAYS * 86_400_000,
    );

    expect(db.domainEvent.deleteMany).toHaveBeenCalledWith({
      where: { createdAt: { lt: cutoff } },
    });
  });
});
