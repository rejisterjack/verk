import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  backgroundJob: {
    count: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    upsert: vi.fn(),
  },
}));
const retryDueDeliveries = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/webhooks", () => ({ retryDueDeliveries }));

import { enqueueJob, jobHealth, runDueJobs } from "@/lib/services/jobs";

const job = {
  id: "job-1",
  teamId: "team-1",
  kind: "webhook.retry_due",
  payload: { limit: 25 },
  status: "running",
  runAt: new Date("2026-12-05T00:00:00.000Z"),
  attempts: 1,
  maxAttempts: 3,
  lockedAt: new Date("2026-12-05T00:00:00.000Z"),
  lockedBy: "worker-1",
  lastError: null,
  dedupeKey: null,
  completedAt: null,
  createdAt: new Date("2026-12-05T00:00:00.000Z"),
  updatedAt: new Date("2026-12-05T00:00:00.000Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  db.backgroundJob.updateMany.mockResolvedValue({ count: 1 });
  db.$queryRaw.mockResolvedValueOnce([job]).mockResolvedValueOnce([]);
  retryDueDeliveries.mockResolvedValue(3);
});

describe("background jobs", () => {
  it("deduplicates producers by key", async () => {
    db.backgroundJob.upsert.mockResolvedValue(job);

    await enqueueJob({
      kind: "webhook.retry_due",
      teamId: "team-1",
      payload: { limit: 25 },
      dedupeKey: "retry:team-1:1",
    });

    expect(db.backgroundJob.upsert).toHaveBeenCalledWith({
      where: { dedupeKey: "retry:team-1:1" },
      create: expect.objectContaining({
        kind: "webhook.retry_due",
        teamId: "team-1",
        payload: { limit: 25 },
      }),
      update: {},
    });
  });

  it("claims, performs and completes due work", async () => {
    await expect(
      runDueJobs({ workerId: "worker-1", maxJobs: 5 }),
    ).resolves.toEqual({
      workerId: "worker-1",
      claimed: 1,
      completed: 1,
      failed: 0,
    });

    expect(retryDueDeliveries).toHaveBeenCalledWith(25, "team-1");
    expect(db.backgroundJob.updateMany).toHaveBeenCalledWith({
      where: { id: "job-1", status: "running", lockedBy: "worker-1" },
      data: expect.objectContaining({
        status: "completed",
        lockedAt: null,
        lockedBy: null,
      }),
    });
  });

  it("requeues a failed job with backoff", async () => {
    retryDueDeliveries.mockRejectedValue(new Error("receiver unavailable"));

    await expect(
      runDueJobs({ workerId: "worker-1", maxJobs: 1 }),
    ).resolves.toMatchObject({ claimed: 1, completed: 0, failed: 1 });

    expect(db.backgroundJob.updateMany).toHaveBeenCalledWith({
      where: { id: "job-1", status: "running", lockedBy: "worker-1" },
      data: expect.objectContaining({
        status: "queued",
        lastError: "receiver unavailable",
        lockedAt: null,
        lockedBy: null,
        runAt: expect.any(Date),
      }),
    });
  });

  it("reports team-scoped queue health", async () => {
    db.backgroundJob.count
      .mockResolvedValueOnce(4)
      .mockResolvedValueOnce(1)
      .mockResolvedValueOnce(2);
    db.backgroundJob.findFirst.mockResolvedValue({ runAt: job.runAt });
    db.backgroundJob.findMany.mockResolvedValue([]);

    await expect(jobHealth("team-1")).resolves.toMatchObject({
      queued: 4,
      running: 1,
      failed: 2,
      oldestQueuedAt: job.runAt,
    });
    expect(db.backgroundJob.count).toHaveBeenNthCalledWith(1, {
      where: { teamId: "team-1", status: "queued" },
    });
  });
});
