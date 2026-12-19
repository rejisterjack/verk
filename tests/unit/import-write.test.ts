import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError } from "@/lib/errors";

const tx = vi.hoisted(() => ({
  issue: { findUnique: vi.fn(), aggregate: vi.fn(), create: vi.fn() },
  issueSubscription: { create: vi.fn() },
  $executeRaw: vi.fn(),
}));
const prisma = vi.hoisted(() => ({
  $transaction: vi.fn(async (run: (client: typeof tx) => unknown) => run(tx)),
}));

vi.mock("@/lib/db", () => ({ prisma }));

import { createImportedIssue } from "@/lib/services/import-write";

const created = { id: "i1", labels: [] };

beforeEach(() => {
  vi.clearAllMocks();
  tx.issue.findUnique.mockResolvedValue(null);
  tx.issue.aggregate.mockResolvedValue({ _max: { order: 3 } });
  tx.issue.create.mockResolvedValue(created);
  tx.issueSubscription.create.mockResolvedValue({});
  tx.$executeRaw.mockResolvedValue(1);
});

describe("createImportedIssue", () => {
  it("writes the source's number, creator and dates as given", async () => {
    const createdAt = new Date("2023-05-06T07:08:09.000Z");
    const startedAt = new Date("2023-05-07T00:00:00.000Z");
    const completedAt = new Date("2023-06-01T00:00:00.000Z");

    await createImportedIssue("t1", {
      number: 123,
      title: "Fix login",
      status: "DONE",
      priority: "HIGH",
      estimate: "FIVE",
      labelIds: ["l1", "l2"],
      creatorId: "u-ada",
      createdAt,
      startedAt,
      completedAt,
    });

    const data = tx.issue.create.mock.calls[0]![0].data;

    expect(data).toMatchObject({
      teamId: "t1",
      number: 123,
      creatorId: "u-ada",
      createdAt,
      startedAt,
      completedAt,
      canceledAt: null,
      status: "DONE",
      priority: "HIGH",
      estimate: "FIVE",
      revision: 0,
      order: 4,
      triageAt: null,
    });
    expect(data.labels).toEqual({
      create: [{ labelId: "l1" }, { labelId: "l2" }],
    });
    expect(tx.issueSubscription.create).toHaveBeenCalledWith({
      data: { issueId: "i1", userId: "u-ada" },
    });
  });

  it("keeps the team's counter at the highest imported number", async () => {
    await createImportedIssue("t1", {
      number: 41,
      title: "x",
      status: "TODO",
      creatorId: "u1",
    });

    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    // What the statement binds: the next number, then the team.
    expect(tx.$executeRaw.mock.calls[0]!.slice(1)).toEqual([41, "t1"]);
  });

  it("stamps a finished issue at its creation time when the source gave no dates", async () => {
    const createdAt = new Date("2023-05-06T07:08:09.000Z");

    await createImportedIssue("t1", {
      number: 5,
      title: "x",
      status: "IN_PROGRESS",
      creatorId: "u1",
      createdAt,
    });

    expect(tx.issue.create.mock.calls[0]![0].data).toMatchObject({
      startedAt: createdAt,
      completedAt: null,
    });
  });

  it("puts a backlog issue in triage at its creation time unless told otherwise", async () => {
    const createdAt = new Date("2023-05-06T07:08:09.000Z");

    await createImportedIssue("t1", {
      number: 6,
      title: "a",
      status: "BACKLOG",
      creatorId: "u1",
      createdAt,
    });
    await createImportedIssue("t1", {
      number: 7,
      title: "b",
      status: "BACKLOG",
      creatorId: "u1",
      createdAt,
      triageAt: null,
    });

    expect(tx.issue.create.mock.calls[0]![0].data.triageAt).toEqual(createdAt);
    expect(tx.issue.create.mock.calls[1]![0].data.triageAt).toBeNull();
  });

  it("refuses a number the team already uses, and writes nothing", async () => {
    tx.issue.findUnique.mockResolvedValue({ id: "existing", title: "Other" });

    await expect(
      createImportedIssue("t1", {
        number: 1,
        title: "x",
        status: "TODO",
        creatorId: "u1",
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(tx.issue.create).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });

  it("refuses a number that is not positive", async () => {
    await expect(
      createImportedIssue("t1", {
        number: 0,
        title: "x",
        status: "TODO",
        creatorId: "u1",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
