import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findMany: vi.fn(), findUnique: vi.fn() },
  issue: { findMany: vi.fn(), aggregate: vi.fn() },
  analyticsSnapshot: { upsert: vi.fn(), findMany: vi.fn(), findFirst: vi.fn() },
  project: { findMany: vi.fn() },
  initiative: { findMany: vi.fn() },
  projectDependency: { findMany: vi.fn() },
  cycle: { findFirst: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import { snapshotAllTeams, teamAnalytics } from "@/lib/services/analytics";

const snapshotData = {
  wip: {
    counts: { TODO: 2, IN_PROGRESS: 1 },
    aging: { d0_7: 3, d8_14: 0, d15_30: 0, d30plus: 0 },
    total: 3,
  },
  throughput: { issues: 1, points: 5 },
  cycleTime: { p50: 2, p85: 4, avg: 3, sample: 2 },
  sla: { breached: 0, atRisk: 1 },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("snapshotAllTeams (durable job body)", () => {
  it("upserts yesterday and today per team on the (teamId, day) key", async () => {
    db.team.findMany.mockResolvedValue([
      {
        id: "t1",
        workspaceId: "ws1",
        slaHours: null,
        timezone: "UTC",
        slaStartHour: 0,
        slaEndHour: 24,
        slaWeekdays: "1,2,3,4,5",
      },
    ]);
    db.issue.findMany.mockResolvedValue([]);
    db.analyticsSnapshot.upsert.mockResolvedValue({});

    const written = await snapshotAllTeams(
      new Date("2026-12-09T15:00:00.000Z"),
    );

    expect(written).toBe(2);
    expect(db.analyticsSnapshot.upsert).toHaveBeenCalledTimes(2);
    const first = db.analyticsSnapshot.upsert.mock.calls[0][0];

    expect(first.where).toEqual({
      teamId_day: { teamId: "t1", day: new Date("2026-12-08T00:00:00.000Z") },
    });
    expect(first.create).toMatchObject({ teamId: "t1", workspaceId: "ws1" });
    expect(first.create.data.wip.total).toBe(0);
  });

  it("an empty team still writes rows (zeros are valid history)", async () => {
    db.team.findMany.mockResolvedValue([
      {
        id: "t1",
        workspaceId: "ws1",
        slaHours: null,
        timezone: "UTC",
        slaStartHour: 0,
        slaEndHour: 24,
        slaWeekdays: "1,2,3,4,5",
      },
    ]);
    db.issue.findMany.mockResolvedValue([]);

    await snapshotAllTeams(new Date("2026-12-09T15:00:00.000Z"));

    const data = db.analyticsSnapshot.upsert.mock.calls[0][0].create.data;

    expect(data).toEqual({
      wip: {
        counts: {},
        aging: { d0_7: 0, d8_14: 0, d15_30: 0, d30plus: 0 },
        total: 0,
      },
      throughput: { issues: 0, points: 0 },
      cycleTime: { p50: null, p85: null, avg: null, sample: 0 },
      sla: { breached: 0, atRisk: 0 },
    });
  });
});

describe("teamAnalytics (dashboard read)", () => {
  it("reads only the bounded snapshot rows plus small aggregates", async () => {
    db.team.findUnique.mockResolvedValue({ id: "t1" });
    db.analyticsSnapshot.findMany.mockResolvedValue([
      { day: new Date("2026-12-08T00:00:00.000Z"), data: snapshotData },
      { day: new Date("2026-12-09T00:00:00.000Z"), data: snapshotData },
    ]);
    db.project.findMany.mockResolvedValue([]);
    db.initiative.findMany.mockResolvedValue([]);
    db.projectDependency.findMany.mockResolvedValue([]);
    db.cycle.findFirst.mockResolvedValue({ capacityPoints: 40 });

    const payload = await teamAnalytics("t1", { days: 30 });

    expect(db.analyticsSnapshot.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 30 }),
    );
    expect(payload.generatedFrom).toBe("snapshots");
    expect(payload.latestDay).toBe("2026-12-09");
    expect(payload.latest).toEqual(snapshotData);
    expect(payload.velocityPointsPerDay).toBe(5);
    expect(payload.flow).toHaveLength(2);
    expect(payload.capacity.cycleCapacityPoints).toBe(40);
    // No velocity means no forecast rather than a fake one.
    expect(payload.projects.dependencyConflicts).toBe(0);
  });

  it("a team without snapshots reports nulls instead of failing", async () => {
    db.team.findUnique.mockResolvedValue({ id: "t1" });
    db.analyticsSnapshot.findMany.mockResolvedValue([]);
    db.project.findMany.mockResolvedValue([]);
    db.initiative.findMany.mockResolvedValue([]);
    db.projectDependency.findMany.mockResolvedValue([]);
    db.cycle.findFirst.mockResolvedValue(null);

    const payload = await teamAnalytics("t1");

    expect(payload.latest).toBeNull();
    expect(payload.latestDay).toBeNull();
    expect(payload.flow).toEqual([]);
    // No projects remaining → nothing to forecast (0 days), even without velocity.
    expect(payload.capacity.forecastDays).toBe(0);
  });
});
