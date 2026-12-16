import { describe, expect, it } from "vitest";

import { dueRoutes } from "../../docker/cron-runner.mjs";

// The sidecar's schedules, as compose.yaml and docs/deployment.md state them:
// jobs every five minutes, the daily maintenance once per UTC day after 06:00.
const at = (iso: string) => new Date(iso);
const fresh = { lastJobsAt: 0, lastCyclesDay: "", busy: false };

describe("docker cron schedule", () => {
  it("drains the jobs first thing, then every five minutes", () => {
    const now = at("2026-12-16T10:00:00Z");
    // The day's maintenance already ran: only the jobs cadence is under test.
    const today = { ...fresh, lastCyclesDay: "2026-12-16" };

    expect(dueRoutes(now, today)).toEqual(["jobs"]);
    expect(
      dueRoutes(now, { ...today, lastJobsAt: now.getTime() - 4 * 60_000 }),
    ).toEqual([]);
    expect(
      dueRoutes(now, { ...today, lastJobsAt: now.getTime() - 5 * 60_000 }),
    ).toEqual(["jobs"]);
  });

  it("runs the daily maintenance once per UTC day, at or after 06:00", () => {
    const before = at("2026-12-16T05:59:00Z");
    const six = at("2026-12-16T06:00:00Z");
    const late = at("2026-12-16T18:30:00Z");

    expect(dueRoutes(before, fresh)).toEqual(["jobs"]);
    expect(dueRoutes(six, fresh)).toEqual(["jobs", "cycles"]);
    // A scheduler that started late in the day still runs it.
    expect(dueRoutes(late, { ...fresh, lastJobsAt: late.getTime() })).toEqual([
      "cycles",
    ]);
    expect(
      dueRoutes(late, {
        ...fresh,
        lastJobsAt: late.getTime(),
        lastCyclesDay: "2026-12-16",
      }),
    ).toEqual([]);
  });

  it("runs the daily maintenance again the next day", () => {
    const nextMorning = at("2026-12-17T06:05:00Z");

    expect(
      dueRoutes(nextMorning, {
        ...fresh,
        lastJobsAt: nextMorning.getTime(),
        lastCyclesDay: "2026-12-16",
      }),
    ).toEqual(["cycles"]);
  });
});
