import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  getWorkflow: vi.fn(),
  team: { findMany: vi.fn(), findUnique: vi.fn() },
  issue: { findMany: vi.fn(), updateMany: vi.fn() },
  comment: { groupBy: vi.fn() },
  cycle: { findMany: vi.fn() },
  project: { findMany: vi.fn() },
  domainEvent: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/surface", () => ({ recordActivity: vi.fn() }));
vi.mock("@/lib/services/webhooks", () => ({
  dispatchWebhooks: vi.fn(),
  WEBHOOK_EVENTS: [],
}));
vi.mock("@/lib/services/event-handlers", () => ({
  dispatchDomainEvent: vi.fn(async () => ({ automationsRan: 0 })),
}));
vi.mock("@/lib/services/workflow", () => ({ getWorkflow: db.getWorkflow }));

import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import {
  LIFECYCLE_BATCH,
  applyIssueLifecycleRules,
} from "@/lib/services/issue-lifecycle";
import { updateTeamSchema } from "@/lib/validators";

/**
 * The daily run of the team rules (task 1.23): what it reads, what it writes, and the events
 * it leaves for every consumer, with the clock held still.
 */

const NOW = new Date("2026-07-01T12:00:00.000Z");
const OLD = new Date("2026-01-01T00:00:00.000Z");

const issue = (extra: Record<string, unknown>) => ({
  id: "i1",
  title: "Fix login",
  status: "TODO",
  priority: "NONE",
  revision: 3,
  parentId: null,
  cycleId: null,
  projectId: null,
  dueDate: null,
  completedAt: null,
  canceledAt: null,
  startedAt: null,
  assigneeId: null,
  createdAt: OLD,
  updatedAt: OLD,
  ...extra,
});

const STATUS = (id: string, type: string, key = id) => ({ id, type, key });

const team = (id: string, autoClosePeriod: number | null, autoArchivePeriod: number | null, slaHours: unknown = null) => ({
  id,
  autoClosePeriod,
  autoArchivePeriod,
  slaHours,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db));
  db.domainEvent.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      id: "e1",
      ...data,
      createdAt: NOW,
    }),
  );
  db.team.findUnique.mockResolvedValue({ workspaceId: "w1" });
  db.comment.groupBy.mockResolvedValue([]);
  db.cycle.findMany.mockResolvedValue([]);
  db.project.findMany.mockResolvedValue([]);
  db.issue.findMany.mockResolvedValue([]);
  db.issue.updateMany.mockResolvedValue({ count: 1 });
  db.getWorkflow.mockResolvedValue([
    STATUS("ws-done", "completed", "done"),
    STATUS("ws-canceled", "canceled", "canceled"),
    STATUS("ws-duplicate", "canceled", "duplicate"),
  ]);
});

describe("applyIssueLifecycleRules", () => {
  it("asks only for the teams that switched a rule on", async () => {
    db.team.findMany.mockResolvedValue([]);

    expect(await applyIssueLifecycleRules(NOW)).toEqual({
      teams: 0,
      autoClosed: 0,
      autoArchived: 0,
    });
    expect(db.team.findMany).toHaveBeenCalledWith({
      where: {
        OR: [{ autoClosePeriod: { not: null } }, { autoArchivePeriod: { not: null } }],
      },
      select: {
        id: true,
        autoClosePeriod: true,
        autoArchivePeriod: true,
        slaHours: true,
      },
    });
    expect(db.issue.findMany).not.toHaveBeenCalled();
  });

  it("refuses a period it does not know, and does nothing for it", async () => {
    db.team.findMany.mockResolvedValue([team("t1", 2, 3.5)]);

    expect(await applyIssueLifecycleRules(NOW)).toEqual({
      teams: 0,
      autoClosed: 0,
      autoArchived: 0,
    });
    expect(db.issue.findMany).not.toHaveBeenCalled();
  });

  it("lets a failing rule stop neither the team's other rule nor another team's", async () => {
    db.team.findMany.mockResolvedValue([team("t1", 3, 1), team("t2", null, 1)]);
    db.getWorkflow.mockRejectedValueOnce(new Error("workflow unreadable"));
    db.issue.findMany
      // t1's archive page, then t2's.
      .mockResolvedValueOnce([issue({ id: "i9", status: "DONE", completedAt: OLD })])
      .mockResolvedValueOnce([]) // t1 open parent and child lookup
      .mockResolvedValueOnce([issue({ id: "i8", status: "DONE", completedAt: OLD })]);

    // t1's close rule failed and was skipped; its archive rule and t2's both ran.
    expect(await applyIssueLifecycleRules(NOW)).toEqual({
      teams: 2,
      autoClosed: 0,
      autoArchived: 2,
    });
    expect(db.getWorkflow).toHaveBeenCalledTimes(1);
  });

  it("accepts exactly the periods a team may choose", () => {
    expect(updateTeamSchema.parse({ autoArchivePeriod: 3, autoClosePeriod: null })).toMatchObject({
      autoArchivePeriod: 3,
      autoClosePeriod: null,
    });
    expect(updateTeamSchema.parse({ autoClosePeriod: 12 }).autoClosePeriod).toBe(12);
    for (const bad of [2, 0, -1, 3.5, "3"]) {
      expect(updateTeamSchema.safeParse({ autoClosePeriod: bad }).success).toBe(false);
      expect(updateTeamSchema.safeParse({ autoArchivePeriod: bad }).success).toBe(false);
    }
  });
});

describe("the close rule", () => {
  beforeEach(() => {
    db.team.findMany.mockResolvedValue([team("t1", 3, null)]);
  });

  it("reads one page of open, untouched issues and closes what the rule decides", async () => {
    db.issue.findMany
      .mockResolvedValueOnce([issue({ id: "i1" }), issue({ id: "i2", cycleId: "c-active" })]);
    db.cycle.findMany.mockResolvedValue([{ id: "c-active" }]);

    expect(await applyIssueLifecycleRules(NOW)).toEqual({
      teams: 1,
      autoClosed: 1,
      autoArchived: 0,
    });

    const calls = db.issue.findMany.mock.calls.map(([args])=>args);

    // Only open, unarchived issues touched before the period began.
    expect(calls[0].where).toEqual({
      teamId: "t1",
      archivedAt: null,
      status: { notIn: ["DONE", "CANCELLED"] },
      updatedAt: { lt: new Date("2026-04-01T12:00:00.000Z") },
    });
    // The sub-issue rule needs the open children of that page.
    expect(calls[1].where.parentId).toEqual({ in: ["i1", "i2"] });

    // Written to the first canceled state that is not Duplicate, the way Linear does.
    expect(db.issue.updateMany).toHaveBeenCalledTimes(1);
    expect(db.issue.updateMany).toHaveBeenCalledWith({
      where: { id: "i1", teamId: "t1", archivedAt: null, revision: 3 },
      data: {
        status: "CANCELLED",
        workflowStatusId: "ws-canceled",
        autoClosedAt: NOW,
        canceledAt: NOW,
        triageAt: null,
        revision: { increment: 1 },
      },
    });
  });

  it("leaves the stamp behind, tells the subscribers, and attributes it to nobody", async () => {
    db.issue.findMany.mockResolvedValueOnce([issue({ id: "i1" })]);

    await applyIssueLifecycleRules(NOW);

    const event = db.domainEvent.create.mock.calls[0]![0].data;

    expect(event).toMatchObject({
      teamId: "t1",
      type: "issue.updated",
      actorId: null,
      resourceId: "i1",
    });
    expect(event.payload).toMatchObject({
      reason: "auto-close",
      changes: { status: "CANCELLED", workflowStatusId: "ws-canceled", autoClosedAt: NOW.toISOString() },
      before: { status: "TODO", title: "Fix login" },
    });
    // The dispatch carries the row as it is now, so every consumer sees one change.
    const [{ snapshot }] = vi.mocked(dispatchDomainEvent).mock.calls[0]! as unknown as [
      { snapshot: { after: Record<string, unknown> } },
    ];

    expect(snapshot.after).toMatchObject({
      status: "CANCELLED",
      autoClosedAt: NOW,
      canceledAt: NOW,
      revision: 4,
    });
  });

  it("waits while an issue's SLA is still running, not once it has breached", async () => {
    db.team.findMany.mockResolvedValue([team("t1", 3, null, { HIGH: 48 })]);
    db.issue.findMany.mockResolvedValueOnce([
      issue({ id: "running", priority: "HIGH", createdAt: new Date("2026-06-30T12:00:00.000Z") }),
      issue({ id: "breached", priority: "HIGH", createdAt: OLD }),
    ]);

    expect(await applyIssueLifecycleRules(NOW)).toMatchObject({ autoClosed: 1 });
    expect(db.issue.updateMany.mock.calls[0]![0].where.id).toBe("breached");
  });

  it("takes a later comment as activity", async () => {
    db.issue.findMany.mockResolvedValueOnce([issue({ id: "i1" })]);
    db.comment.groupBy.mockResolvedValue([
      { issueId: "i1", _max: { createdAt: new Date("2026-06-30T00:00:00.000Z") } },
    ]);

    expect(await applyIssueLifecycleRules(NOW)).toMatchObject({ autoClosed: 0 });
  });

  it("leaves an issue somebody touched meanwhile for the next run", async () => {
    db.issue.findMany.mockResolvedValueOnce([issue({ id: "i1" })]);
    db.issue.updateMany.mockResolvedValue({ count: 0 });

    expect(await applyIssueLifecycleRules(NOW)).toMatchObject({ autoClosed: 0 });
    expect(db.domainEvent.create).not.toHaveBeenCalled();
    expect(dispatchDomainEvent).not.toHaveBeenCalled();
  });

  it("pages the work, so one night cannot run away with a large team", async () => {
    db.issue.findMany.mockResolvedValueOnce([]);

    await applyIssueLifecycleRules(NOW);

    expect(db.issue.findMany.mock.calls[0]![0].take).toBe(LIFECYCLE_BATCH);
  });
});

describe("the archive rule", () => {
  beforeEach(() => {
    db.team.findMany.mockResolvedValue([team("t1", null, 1)]);
  });

  it("archives a long-closed issue, says a rule did it, and keeps it", async () => {
    const closed = new Date("2026-05-01T00:00:00.000Z");

    db.issue.findMany
      .mockResolvedValueOnce([issue({ id: "i1", status: "DONE", completedAt: closed, updatedAt: closed })]);

    expect(await applyIssueLifecycleRules(NOW)).toEqual({
      teams: 1,
      autoClosed: 0,
      autoArchived: 1,
    });
    // Closed, unarchived, untouched since before the period.
    expect(db.issue.findMany.mock.calls[0]![0].where).toEqual({
      teamId: "t1",
      archivedAt: null,
      status: { in: ["DONE", "CANCELLED"] },
      updatedAt: { lt: new Date("2026-06-01T12:00:00.000Z") },
    });
    // An archive, not a deletion: the row stays, with nobody as its archiver.
    expect(db.issue.updateMany).toHaveBeenCalledWith({
      where: { id: "i1", teamId: "t1", archivedAt: null, revision: 3 },
      data: { archivedAt: NOW, archivedById: null, autoArchivedAt: NOW, revision: { increment: 1 } },
    });
    expect(db.domainEvent.create.mock.calls[0]![0].data).toMatchObject({
      type: "issue.archived",
      actorId: null,
      resourceId: "i1",
      payload: { reason: "auto-archive" },
    });
    const [{ snapshot }] = vi.mocked(dispatchDomainEvent).mock.calls[0]! as unknown as [
      { snapshot: { issue: Record<string, unknown> } },
    ];

    // The same fact a person archiving produces.
    expect(snapshot.issue).toMatchObject({
      id: "i1",
      archivedAt: NOW,
      archivedById: null,
      autoArchivedAt: NOW,
      revision: 4,
    });
  });

  it("waits for a cycle that is not finished, and for open relations", async () => {
    const closed = new Date("2026-05-01T00:00:00.000Z");

    db.issue.findMany
      .mockResolvedValueOnce([
        issue({ id: "i1", status: "DONE", completedAt: closed, updatedAt: closed, cycleId: "c1" }),
        issue({ id: "i2", status: "DONE", completedAt: closed, updatedAt: closed }),
      ])
      .mockResolvedValueOnce([
        issue({ id: "child", parentId: "i2", updatedAt: new Date("2026-06-30T00:00:00.000Z") }),
      ]);
    db.cycle.findMany.mockResolvedValue([{ id: "c1", isActive: false, completedAt: null }]);

    expect(await applyIssueLifecycleRules(NOW)).toMatchObject({ autoArchived: 0 });
    // Its cycle never completed, and i2 has an open sub-issue.
    expect(db.cycle.findMany).toHaveBeenCalledWith({
      where: { teamId: "t1", id: { in: ["c1"] } },
      select: { id: true, isActive: true, completedAt: true },
    });
    const second = db.issue.findMany.mock.calls[1]![0].where as Record<string, unknown>;

    expect(second.OR).toEqual([{ id: { in: [] } }, { parentId: { in: ["i1", "i2"] } }]);
  });
});
