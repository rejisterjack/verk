import { describe, expect, it } from "vitest";

import {
  addDays,
  cycleTimeReport,
  type DaySnapshotData,
  flowSeries,
  forecastDays,
  percentile,
  throughputOn,
  utcDayStart,
  velocityPerDay,
  wipReport,
} from "@/lib/analytics";
import { computeDaySnapshot, issueAt } from "@/lib/services/analytics";

const d = (iso: string) => new Date(iso);
type TestIssue = {
  status: string;
  priority: string;
  estimate: string;
  points: number;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  canceledAt: Date | null;
};

const issue = (overrides: Partial<TestIssue> = {}): TestIssue => ({
  status: "TODO",
  priority: "NONE",
  estimate: "M",
  points: 3,
  createdAt: d("2026-11-01T00:00:00.000Z"),
  startedAt: null,
  completedAt: null,
  canceledAt: null,
  ...overrides,
});

describe("pure analytics math", () => {
  it("percentile uses nearest-rank and handles empty input", () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5], 85)).toBe(5);
    expect(percentile([10], 50)).toBe(10);
  });

  it("wipReport counts open issues per status with age buckets as of day end", () => {
    const dayEnd = d("2026-12-01T00:00:00.000Z");
    const report = wipReport(
      [
        issue({ createdAt: d("2026-11-28T00:00:00.000Z") }), // 3 days old
        issue({
          status: "IN_PROGRESS",
          createdAt: d("2026-11-10T00:00:00.000Z"),
        }), // 21d
        issue({ createdAt: d("2026-10-01T00:00:00.000Z") }), // 61d
        issue({ completedAt: d("2026-11-30T00:00:00.000Z") }), // done — excluded
        issue({ canceledAt: d("2026-11-30T00:00:00.000Z") }), // cancelled — excluded
        issue({ createdAt: d("2026-12-02T00:00:00.000Z") }), // future — excluded
      ],
      dayEnd,
    );

    expect(report.total).toBe(3);
    expect(report.counts).toEqual({ TODO: 2, IN_PROGRESS: 1 });
    expect(report.aging).toEqual({ d0_7: 1, d8_14: 0, d15_30: 1, d30plus: 1 });
  });

  it("throughput counts completions inside [dayStart, dayEnd) only", () => {
    const dayStart = d("2026-12-01T00:00:00.000Z");
    const dayEnd = addDays(dayStart, 1);
    const report = throughputOn(
      [
        issue({ completedAt: d("2026-12-01T12:00:00.000Z") }),
        issue({ completedAt: dayStart }), // inclusive start
        issue({ completedAt: dayEnd }), // exclusive end
        issue({ completedAt: d("2026-11-30T23:59:00.000Z") }), // before the day
        issue(), // never completed
      ],
      dayStart,
      dayEnd,
    );

    expect(report).toEqual({ issues: 2, points: 6 });
  });

  it("cycle time uses a trailing window and skips incomplete issues", () => {
    const dayEnd = d("2026-12-01T00:00:00.000Z");
    const report = cycleTimeReport(
      [
        issue({
          startedAt: d("2026-11-20T00:00:00.000Z"),
          completedAt: d("2026-11-25T00:00:00.000Z"),
        }), // 5d, inside window
        issue({
          startedAt: d("2026-10-01T00:00:00.000Z"),
          completedAt: d("2026-10-15T00:00:00.000Z"),
        }), // outside window
        issue({ startedAt: d("2026-11-20T00:00:00.000Z") }), // not completed
      ],
      dayEnd,
    );

    expect(report).toEqual({ p50: 5, p85: 5, avg: 5, sample: 1 });
    expect(cycleTimeReport([issue()], dayEnd).sample).toBe(0);
  });

  it("velocity averages completed points across the window; forecast handles zero", () => {
    const rows = [1, 2, 3].map((points, i) => ({
      day: addDays(d("2026-12-01T00:00:00.000Z"), i),
      data: { throughput: { points } } as DaySnapshotData,
    }));

    expect(velocityPerDay(rows)).toBe(2);
    expect(velocityPerDay([])).toBe(0);
    expect(forecastDays(10, 2)).toBe(5);
    expect(forecastDays(10, 0)).toBeNull(); // no velocity → no forecast
    expect(forecastDays(0, 0)).toBe(0); // nothing left → done
  });

  it("flow series reads straight from snapshot rows", () => {
    const series = flowSeries(
      [
        {
          day: d("2026-11-30T00:00:00.000Z"),
          data: {
            wip: {
              counts: { TODO: 2 },
              aging: { d0_7: 2, d8_14: 0, d15_30: 0, d30plus: 0 },
              total: 2,
            },
            throughput: { issues: 1, points: 3 },
            cycleTime: { p50: 2, p85: 4, avg: 3, sample: 2 },
            sla: { breached: 0, atRisk: 0 },
          },
        },
      ],
      30,
    );

    expect(series).toEqual([
      {
        day: "2026-11-30",
        counts: { TODO: 2 },
        completed: 1,
        completedPoints: 3,
      },
    ]);
  });

  it("utcDayStart truncates to the UTC calendar day regardless of local time", () => {
    expect(utcDayStart(d("2026-12-01T23:45:12.000Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});

describe("computeDaySnapshot (deterministic)", () => {
  const team = { id: "t1", workspaceId: "ws1", slaHours: { URGENT: 24 } };
  const issues = [
    issue({ priority: "URGENT" }),
    issue({
      priority: "URGENT",
      status: "DONE",
      startedAt: d("2026-11-02T00:00:00.000Z"),
      completedAt: d("2026-11-04T00:00:00.000Z"),
    }),
  ];

  it("derives the same numbers twice for the same day", () => {
    const day = d("2026-12-01T00:00:00.000Z");
    const a = computeDaySnapshot(team, issues, day);
    const b = computeDaySnapshot(team, issues, day);

    expect(a).toEqual(b);
    expect(a.wip.total).toBe(1); // the completed issue is out
    expect(a.sla.breached).toBe(1); // 30 days old against a 24h budget
    expect(a.cycleTime.sample).toBe(1); // completed within the trailing window
  });

  it("SLA evaluated as of the day's end, not the wall clock", () => {
    // Same data, a day earlier: the open issue was 9 days old — still breached, but the
    // counts derive purely from the passed day.
    const early = computeDaySnapshot(
      team,
      issues,
      d("2026-11-10T00:00:00.000Z"),
    );

    expect(early.sla.breached).toBe(1);
    expect(early.cycleTime.sample).toBe(1);
  });

  it("reconstructs status and estimate at the boundary from later changes", () => {
    const row = issue({
      status: "DONE",
      estimate: "L",
      completedAt: d("2026-12-02T12:00:00.000Z"),
    });
    const historical = issueAt(
      {
        ...row,
        activities: [
          {
            field: "estimate",
            fromValue: "S",
            toValue: "L",
            createdAt: d("2026-12-02T10:00:00.000Z"),
          },
          {
            field: "status",
            fromValue: "TODO",
            toValue: "DONE",
            createdAt: d("2026-12-02T12:00:00.000Z"),
          },
        ],
      },
      d("2026-12-02T00:00:00.000Z"),
    );

    expect(historical.status).toBe("TODO");
    expect(historical.estimate).toBe("S");
    expect(historical.completedAt).toBeNull();
  });

  it("uses configured business hours for SLA age", () => {
    const report = computeDaySnapshot(
      {
        id: "t1",
        workspaceId: "ws1",
        slaHours: { URGENT: 9 },
        timezone: "UTC",
        slaStartHour: 9,
        slaEndHour: 17,
        slaWeekdays: "1,2,3,4,5",
      },
      [
        issue({
          priority: "URGENT",
          createdAt: d("2026-11-30T16:00:00.000Z"), // Monday
        }),
      ],
      d("2026-12-01T00:00:00.000Z"),
    );

    // Monday contributes one hour and Tuesday eight: exactly 9, not breached.
    expect(report.sla).toEqual({ breached: 0, atRisk: 1 });
  });
});
