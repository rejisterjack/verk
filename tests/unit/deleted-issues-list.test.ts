import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  issueDeletion: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { Prisma } from "@/lib/generated/prisma/client";
import { DELETED_RETENTION_DAYS, listDeletedIssues } from "@/lib/services/issues";

/** "Recently deleted": the issues that can still be restored, and how long is left. */

const NOW = new Date("2026-07-01T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const deletedDaysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);

beforeEach(() => {
  vi.clearAllMocks();
  db.user.findMany.mockResolvedValue([{ id: "u9", name: "Ada" }]);
});

describe("listDeletedIssues", () => {
  it("asks only for tombstones that are still inside the recovery window", async () => {
    db.issueDeletion.findMany.mockResolvedValue([]);

    await listDeletedIssues("t1", "MEMBER", NOW);

    const { where } = db.issueDeletion.findMany.mock.calls[0]![0];

    // Purged, emptied or past the window: none of them is a thing a person can restore.
    expect(where.teamId).toBe("t1");
    expect(where.purgedAt).toBeNull();
    expect(where.snapshot.not).toBe(Prisma.DbNull);
    expect(where.deletedAt.gt).toEqual(deletedDaysAgo(DELETED_RETENTION_DAYS));
    // Nobody to name when nothing was deleted.
    expect(db.user.findMany).not.toHaveBeenCalled();
  });

  it("lists what can still be restored, newest first, with who deleted it and the days left", async () => {
    db.issueDeletion.findMany.mockResolvedValue([
      {
        issueId: "i1",
        deletedAt: deletedDaysAgo(1),
        deletedById: "u9",
        snapshot: { issue: { number: 7, title: "Fix login", status: "TODO" } },
      },
      {
        issueId: "i9",
        deletedAt: deletedDaysAgo(DELETED_RETENTION_DAYS - 1),
        deletedById: null,
        snapshot: { issue: { number: 9, title: "Old", status: "DONE" } },
      },
    ]);

    const listed = await listDeletedIssues("t1", "MEMBER", NOW);

    // One read names every deleter, however many rows there are.
    expect(db.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["u9"] } },
      select: { id: true, name: true },
    });
    expect(listed).toEqual([
      {
        id: "i1",
        number: 7,
        title: "Fix login",
        status: "TODO",
        deletedAt: deletedDaysAgo(1),
        deletedById: "u9",
        deletedBy: { id: "u9", name: "Ada" },
        daysLeft: DELETED_RETENTION_DAYS - 1,
      },
      {
        id: "i9",
        number: 9,
        title: "Old",
        status: "DONE",
        deletedAt: deletedDaysAgo(DELETED_RETENTION_DAYS - 1),
        deletedById: null,
        deletedBy: null,
        daysLeft: 1,
      },
    ]);
  });

  it("leaves out a deletion that reached the window's end while the list was read", async () => {
    db.issueDeletion.findMany.mockResolvedValue([
      {
        issueId: "i5",
        deletedAt: deletedDaysAgo(DELETED_RETENTION_DAYS),
        deletedById: null,
        snapshot: { issue: { number: 5, title: "Gone", status: "TODO" } },
      },
    ]);

    // Offered nothing it could not restore.
    expect(await listDeletedIssues("t1", "MEMBER", NOW)).toEqual([]);
  });

  it("refuses guests", async () => {
    await expect(listDeletedIssues("t1", "GUEST")).rejects.toThrow(/permissions/i);
    expect(db.issueDeletion.findMany).not.toHaveBeenCalled();
  });
});
