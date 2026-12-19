import { describe, expect, it } from "vitest";

import {
  addMonths,
  autoArchiveCandidates,
  autoCloseCandidates,
  closedAt,
  isLifecyclePeriod,
  periodElapsed,
  type LifecycleContext,
  type LifecycleIssueRow,
} from "@/lib/issue-lifecycle";

/**
 * The team rules that close and archive issues on their own (task 1.23), with the clock held
 * still: before the period's end nothing happens, on its last instant it does.
 */

const NOW = new Date("2026-07-01T12:00:00.000Z");
const PERIOD = 3;
/** Half a year before NOW: stale under every period. */
const OLD = new Date("2026-01-01T00:00:00.000Z");
const MONTHS_AGO = (months: number) => addMonths(NOW, -months);

const row = (
  extra: Partial<LifecycleIssueRow> & { id: string },
): LifecycleIssueRow => ({
  status: "TODO",
  parentId: null,
  cycleId: null,
  projectId: null,
  dueDate: null,
  completedAt: null,
  canceledAt: null,
  lastActivityAt: OLD,
  ...extra,
});

const NOTHING: LifecycleContext = {
  activeCycleIds: new Set(),
  openProjectIds: new Set(),
  slaRunningIssueIds: new Set(),
  cycleCompletedAt: new Map(),
};

describe("periods", () => {
  it("offers the periods Linear offers, and nothing else", () => {
    expect([1, 3, 6, 9, 12].every(isLifecyclePeriod)).toBe(true);
    for (const other of [2, 0, -1, 3.5, "3", null, undefined]) {
      expect(isLifecyclePeriod(other)).toBe(false);
    }
  });

  it("adds whole calendar months, landing on a shorter month's last day", () => {
    expect(addMonths(new Date("2026-01-31T10:00:00.000Z"), 1).toISOString()).toBe(
      "2026-02-28T10:00:00.000Z",
    );
    expect(addMonths(new Date("2028-01-31T10:00:00.000Z"), 1).toISOString()).toBe(
      "2028-02-29T10:00:00.000Z",
    );
    expect(addMonths(new Date("2026-11-30T10:00:00.000Z"), 3).toISOString()).toBe(
      "2027-02-28T10:00:00.000Z",
    );
    // Backwards works the same way, which is how a run finds what went stale.
    expect(addMonths(NOW, -PERIOD).toISOString()).toBe("2026-04-01T12:00:00.000Z");
  });

  it("runs out on its last instant, and not a moment before", () => {
    const started = new Date("2026-04-01T12:00:00.000Z");

    expect(periodElapsed(started, PERIOD, new Date(NOW.getTime() - 1))).toBe(false);
    expect(periodElapsed(started, PERIOD, NOW)).toBe(true);
    expect(periodElapsed(started, PERIOD, new Date(NOW.getTime() + 1))).toBe(true);
  });
});

describe("autoCloseCandidates", () => {
  it("closes an open issue nobody has touched for the period", () => {
    expect(autoCloseCandidates([row({ id: "i1" })], NOTHING, NOW, PERIOD)).toEqual(["i1"]);

    // Touched one instant inside the period: not yet.
    const touched = new Date(MONTHS_AGO(PERIOD).getTime() + 1);

    expect(
      autoCloseCandidates([row({ id: "i1", lastActivityAt: touched })], NOTHING, NOW, PERIOD),
    ).toEqual([]);
  });

  it("never closes an issue that is already closed", () => {
    const closed = row({ id: "i1", status: "CANCELLED", canceledAt: OLD });

    expect(autoCloseCandidates([closed], NOTHING, NOW, PERIOD)).toEqual([]);
  });

  it("waits for an active cycle, an unfinished project, a due date ahead and a running SLA", () => {
    const rows = [
      row({ id: "cycle", cycleId: "c-active" }),
      row({ id: "project", projectId: "p-open" }),
      row({ id: "due", dueDate: new Date(NOW.getTime() + 86_400_000) }),
      row({ id: "sla" }),
      row({ id: "free", cycleId: "c-done", projectId: "p-done", dueDate: OLD }),
    ];
    const context: LifecycleContext = {
      ...NOTHING,
      activeCycleIds: new Set(["c-active"]),
      openProjectIds: new Set(["p-open"]),
      slaRunningIssueIds: new Set(["sla"]),
    };

    // A finished cycle, a finished project and a due date gone by hold nothing back.
    expect(autoCloseCandidates(rows, context, NOW, PERIOD)).toEqual(["free"]);
  });

  it("holds a parent while one of its sub-issues would not close in the same pass", () => {
    const fresh = new Date(NOW.getTime() - 86_400_000);
    const held = [
      row({ id: "parent" }),
      row({ id: "child", parentId: "parent", lastActivityAt: fresh }),
    ];

    expect(autoCloseCandidates(held, NOTHING, NOW, PERIOD)).toEqual([]);

    // Both stale: the sub-issue is ready, so the parent closes with it.
    const together = [row({ id: "parent" }), row({ id: "child", parentId: "parent" })];

    expect(autoCloseCandidates(together, NOTHING, NOW, PERIOD)).toEqual(["parent", "child"]);

    // A sub-issue held for its own reason holds the parent too, up the whole chain.
    const chain = [
      row({ id: "top" }),
      row({ id: "middle", parentId: "top", cycleId: "c-active" }),
      row({ id: "leaf", parentId: "middle" }),
    ];
    const context = { ...NOTHING, activeCycleIds: new Set(["c-active"]) };

    expect(autoCloseCandidates(chain, context, NOW, PERIOD)).toEqual(["leaf"]);
  });

  it("lets a closed sub-issue hold nothing back", () => {
    const rows = [
      row({ id: "parent" }),
      row({ id: "child", parentId: "parent", status: "DONE", completedAt: OLD }),
    ];

    expect(autoCloseCandidates(rows, NOTHING, NOW, PERIOD)).toEqual(["parent"]);
  });
});

describe("autoArchiveCandidates", () => {
  const done = (extra: Partial<LifecycleIssueRow> & { id: string }) =>
    row({ status: "DONE", completedAt: MONTHS_AGO(PERIOD), ...extra });

  it("archives an issue that has stayed closed and untouched for the period", () => {
    expect(autoArchiveCandidates([done({ id: "i1" })], NOTHING, NOW, PERIOD)).toEqual(["i1"]);

    // Closed one instant too recently: not yet.
    const recently = new Date(MONTHS_AGO(PERIOD).getTime() + 1);

    expect(
      autoArchiveCandidates([done({ id: "i1", completedAt: recently })], NOTHING, NOW, PERIOD),
    ).toEqual([]);
  });

  it("waits while an issue is open, or was touched after it closed", () => {
    const open = row({ id: "open", completedAt: MONTHS_AGO(PERIOD) });
    const commented = done({ id: "commented", lastActivityAt: MONTHS_AGO(1) });

    expect(autoArchiveCandidates([open, commented], NOTHING, NOW, PERIOD)).toEqual([]);
  });

  it("waits for the cycle to have been finished for the whole period", () => {
    const inCycle = done({ id: "i1", cycleId: "c1" });
    const justFinished = { ...NOTHING, cycleCompletedAt: new Map([["c1", MONTHS_AGO(1)]]) };
    const longFinished = { ...NOTHING, cycleCompletedAt: new Map([["c1", MONTHS_AGO(PERIOD)]]) };

    // Still running, or never completed.
    expect(autoArchiveCandidates([inCycle], NOTHING, NOW, PERIOD)).toEqual([]);
    expect(autoArchiveCandidates([inCycle], justFinished, NOW, PERIOD)).toEqual([]);
    expect(autoArchiveCandidates([inCycle], longFinished, NOW, PERIOD)).toEqual(["i1"]);
  });

  it("waits while the parent or a sub-issue is open", () => {
    const parent = row({ id: "parent", lastActivityAt: MONTHS_AGO(PERIOD) });
    const child = row({ id: "child", parentId: "i1" });

    expect(
      autoArchiveCandidates([done({ id: "i1", parentId: "parent" }), parent], NOTHING, NOW, PERIOD),
    ).toEqual([]);
    expect(autoArchiveCandidates([done({ id: "i1" }), child], NOTHING, NOW, PERIOD)).toEqual([]);

    // A closed parent, and sub-issues that are closed (so not even listed): nothing holds it.
    const closedParent = row({
      id: "parent",
      status: "DONE",
      completedAt: OLD,
      lastActivityAt: OLD,
    });

    expect(
      autoArchiveCandidates(
        [done({ id: "i1", parentId: "parent" }), closedParent],
        NOTHING,
        NOW,
        PERIOD,
      ),
    ).toEqual(["i1", "parent"]);
  });

  it("goes by the last time an issue closed, whichever way it closed", () => {
    const reopenedAndCancelled = row({
      id: "i1",
      status: "CANCELLED",
      completedAt: MONTHS_AGO(12),
      canceledAt: MONTHS_AGO(PERIOD),
    });

    expect(closedAt(reopenedAndCancelled)).toEqual(MONTHS_AGO(PERIOD));
    expect(autoArchiveCandidates([reopenedAndCancelled], NOTHING, NOW, PERIOD)).toEqual(["i1"]);
  });
});
