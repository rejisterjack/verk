import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  searchDocument: {
    upsert: vi.fn(),
    deleteMany: vi.fn(),
    count: vi.fn(),
    groupBy: vi.fn(),
    findFirst: vi.fn(),
    createMany: vi.fn(),
  },
  backgroundJob: { count: vi.fn() },
  team: { findUniqueOrThrow: vi.fn(), findMany: vi.fn() },
  issue: { findMany: vi.fn() },
  comment: { findMany: vi.fn() },
  project: { findMany: vi.fn() },
  initiative: { findMany: vi.fn() },
  document: { findMany: vi.fn() },
  customer: { findMany: vi.fn() },
  cycle: { findMany: vi.fn() },
  release: { findMany: vi.fn() },
  membership: { findMany: vi.fn() },
  $transaction: vi.fn(),
  $executeRaw: vi.fn(),
  $queryRaw: vi.fn(),
}));

const enqueueJob = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/jobs", () => ({ enqueueJob }));

import {
  indexSearchDocument,
  reindexTeam,
  removeSearchDocument,
  repairSearchDocument,
  searchIndexStatus,
} from "@/lib/services/search-index";

beforeEach(() => {
  vi.clearAllMocks();
  db.searchDocument.upsert.mockResolvedValue({
    id: "search-1",
    teamId: "t1",
    title: "Indexed title",
    body: "Indexed body",
  });
  db.searchDocument.deleteMany.mockResolvedValue({ count: 1 });
  enqueueJob.mockResolvedValue({});
});

describe("search index writer", () => {
  it("upserts by (team, kind, resource) with capped text", async () => {
    await indexSearchDocument({
      teamId: "t1",
      workspaceId: "ws1",
      kind: "issue",
      resourceId: "i1",
      issueNumber: 7,
      isRestricted: true,
      title: "x".repeat(600),
      body: "y".repeat(25_000),
    });

    const arg = db.searchDocument.upsert.mock.calls[0][0];

    expect(arg.where).toEqual({
      teamId_kind_resourceId: { teamId: "t1", kind: "issue", resourceId: "i1" },
    });
    expect(arg.create).toMatchObject({
      workspaceId: "ws1",
      issueNumber: 7,
      isRestricted: true,
    });
    expect(arg.create.title).toHaveLength(500);
    expect(arg.create.body).toHaveLength(20_000);
  });

  it("queues a durable repair when the write fails, deduped per document", async () => {
    db.searchDocument.upsert.mockRejectedValueOnce(new Error("db down"));

    await indexSearchDocument({
      teamId: "t1",
      kind: "doc",
      resourceId: "d1",
      title: "Runbook",
    });

    expect(enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "search.repair_document",
        teamId: "t1",
        dedupeKey: "search-repair:t1:doc:d1",
      }),
    );
  });

  it("removals queue a repair too", async () => {
    db.searchDocument.deleteMany.mockRejectedValueOnce(new Error("db down"));

    await removeSearchDocument("t1", "issue", "i1");

    expect(enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "search.repair_document",
        payload: { remove: { teamId: "t1", kind: "issue", resourceId: "i1" } },
      }),
    );
  });

  it("applies a queued repair in both directions", async () => {
    await repairSearchDocument({
      doc: { teamId: "t1", kind: "cycle", resourceId: "c1", title: "Cycle 1" },
    });
    expect(db.searchDocument.upsert).toHaveBeenCalledTimes(1);

    await repairSearchDocument({
      remove: { teamId: "t1", kind: "cycle", resourceId: "c1" },
    });
    expect(db.searchDocument.deleteMany).toHaveBeenCalledWith({
      where: { teamId: "t1", kind: "cycle", resourceId: "c1" },
    });
  });
});

describe("reindexTeam", () => {
  it("rebuilds every kind in one transaction; comments carry their issue's title", async () => {
    db.team.findUniqueOrThrow.mockResolvedValue({ workspaceId: "ws1" });
    db.issue.findMany.mockResolvedValue([
      {
        id: "i1",
        number: 1,
        title: "Login bug",
        description: "Fails on Safari",
        archivedAt: null,
        projectId: "p1",
        creatorId: "u1",
        assigneeId: null,
        visibility: "TEAM",
      },
    ]);
    db.comment.findMany.mockResolvedValue([
      {
        id: "c1",
        body: "Reproduced on mobile",
        issue: {
          id: "i1",
          number: 1,
          title: "Login bug",
          archivedAt: null,
          projectId: "p1",
          creatorId: "u1",
          assigneeId: null,
          visibility: "TEAM",
        },
      },
    ]);
    db.project.findMany.mockResolvedValue([
      { id: "p1", name: "Platform", summary: "Core work" },
    ]);
    db.initiative.findMany.mockResolvedValue([]);
    db.document.findMany.mockResolvedValue([]);
    db.customer.findMany.mockResolvedValue([]);
    db.cycle.findMany.mockResolvedValue([]);
    db.release.findMany.mockResolvedValue([
      { id: "r1", name: "v2.4", targetDate: new Date("2026-12-20") },
    ]);
    db.membership.findMany.mockResolvedValue([
      { userId: "u1", user: { name: "Ada", email: "ada@example.com" } },
    ]);
    db.$transaction.mockImplementation(async (fn) => {
      await fn({
        searchDocument: {
          deleteMany: db.searchDocument.deleteMany,
          createMany: db.searchDocument.createMany,
        },
      });
    });

    const counts = await reindexTeam("t1");

    expect(db.searchDocument.deleteMany).toHaveBeenCalledWith({
      where: { teamId: "t1" },
    });
    const docs = db.searchDocument.createMany.mock.calls[0][0].data;

    expect(docs).toHaveLength(5);
    expect(counts).toEqual({
      issue: 1,
      comment: 1,
      project: 1,
      release: 1,
      person: 1,
    });
    expect(docs[0]).toMatchObject({
      kind: "issue",
      resourceId: "i1",
      issueNumber: 1,
      workspaceId: "ws1",
      isRestricted: false,
    });
    expect(docs[1]).toMatchObject({
      kind: "comment",
      resourceId: "c1",
      issueId: "i1",
      title: "Login bug",
      body: "Reproduced on mobile",
    });
  });

  it("reports status with counts by kind and pending jobs", async () => {
    db.searchDocument.count.mockResolvedValue(9);
    db.searchDocument.groupBy.mockResolvedValue([
      { kind: "issue", _count: { _all: 6 } },
      { kind: "person", _count: { _all: 3 } },
    ]);
    db.searchDocument.findFirst.mockResolvedValue({
      updatedAt: new Date("2026-12-08T10:00:00.000Z"),
    });
    db.backgroundJob.count.mockResolvedValue(1);

    await expect(searchIndexStatus("t1")).resolves.toEqual({
      total: 9,
      byKind: { issue: 6, person: 3 },
      oldestIndexedAt: new Date("2026-12-08T10:00:00.000Z"),
      pendingJobs: 1,
    });
  });
});
