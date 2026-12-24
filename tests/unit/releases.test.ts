import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  pipeline: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    aggregate: vi.fn(),
  },
  pipelineStage: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    createMany: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    aggregate: vi.fn(),
  },
  release: {
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
  issue: { findFirst: vi.fn(), count: vi.fn() },
  // Read or written after a release change: the team, its webhooks, the search
  // index and the job and handler queues.
  team: { findUnique: vi.fn(async () => null) },
  webhook: { findMany: vi.fn(async () => []) },
  searchDocument: { findMany: vi.fn(async () => []), upsert: vi.fn() },
  backgroundJob: { create: vi.fn() },
  eventHandlerRun: { create: vi.fn() },
  issueRelease: {
    deleteMany: vi.fn(),
    create: vi.fn(),
    updateMany: vi.fn(),
    findMany: vi.fn(async () => []),
  },
  // Every release change writes a history row inside the same transaction.
  releaseHistory: { create: vi.fn() },
  domainEvent: { create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import {
  addPipelineStage,
  createRelease,
  deletePipelineStage,
  deleteRelease,
  reorderIds,
  setIssueRelease,
  updateRelease,
} from "@/lib/services/releases";

const stage = (id: string, pipelineId: string, position = 0) => ({
  id,
  teamId: "t1",
  pipelineId,
  name: id,
  position,
});

/** Events recorded by the service resolve to a full row so dispatch behaves like production. */
const storedEvent = (data: Record<string, unknown>) => ({
  id: "evt-1",
  schemaVersion: 1,
  actorId: null,
  resourceId: null,
  payload: {},
  createdAt: new Date("2026-12-06T10:00:00.000Z"),
  ...data,
});

const actor = { userId: "u1", role: "MEMBER" as const };

beforeEach(() => {
  vi.clearAllMocks();
  db.domainEvent.create.mockImplementation(async ({ data }: { data: never }) =>
    storedEvent(data),
  );
  db.$transaction.mockImplementation(async (ops: unknown) =>
    Array.isArray(ops) ? Promise.all(ops) : (ops as (tx: unknown) => unknown)(db),
  );
  // The service locks a pipeline or release with a raw query before it writes:
  // answer with one row, so the lock finds what it locks.
  (db as Record<string, unknown>).$queryRaw = vi.fn(async () => [{ id: "pA" }]);
  (db as Record<string, unknown>).releaseNoteEntry = { findMany: vi.fn(async () => []) };
  (db as Record<string, unknown>).releaseNote = { updateMany: vi.fn(async () => ({ count: 0 })) };
  (db as Record<string, unknown>).membership = { findUnique: vi.fn(async () => ({ role: "MEMBER", guestProjectIds: [], user: { disabled: false } })) };
  (db as Record<string, unknown>).issueRelease = { ...db.issueRelease, findFirst: vi.fn(async () => null), upsert: vi.fn(async ({ create }) => create) };
  db.issue.count.mockResolvedValue(1);
  db.pipeline.findFirst.mockImplementation(async ({ where }: { where: { id?: string } }) => {
    const list = [
      { id: "pA", teamId: "t1", stages: [stage("a1", "pA"), stage("a2", "pA", 1)] },
      { id: "pB", teamId: "t1", stages: [stage("b1", "pB"), stage("b2", "pB", 1)] },
    ];
    return list.find((p) => p.id === where.id) ?? null;
  });
});

describe("reorderIds", () => {
  it("swaps neighbours and stops at the edges", () => {
    expect(reorderIds(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
    expect(reorderIds(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
    expect(reorderIds(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
    expect(reorderIds(["a", "b", "c"], "c", "down")).toEqual(["a", "b", "c"]);
    expect(reorderIds(["a", "b"], "zzz", "up")).toEqual(["a", "b"]);
  });
});

describe("createRelease", () => {
  const pipelines = [
    { id: "pA", teamId: "t1", stages: [stage("a1", "pA"), stage("a2", "pA", 1)] },
    { id: "pB", teamId: "t1", stages: [stage("b1", "pB"), stage("b2", "pB", 1)] },
  ];

  beforeEach(() => {
    db.pipeline.findMany.mockResolvedValue(pipelines);
    db.release.create.mockImplementation(async ({ data }) => data);
  });

  it("defaults to the first pipeline and its first stage", async () => {
    const release = await createRelease("t1", { name: "v1" }, actor);

    expect(release).toMatchObject({ pipelineId: "pA", stageId: "a1" });
  });

  it("uses the chosen pipeline's first stage", async () => {
    const release = await createRelease("t1", { name: "v2", pipelineId: "pB" }, actor);

    expect(release).toMatchObject({ pipelineId: "pB", stageId: "b1" });
  });

  it("rejects a stage from another pipeline", async () => {
    await expect(
      createRelease("t1", { name: "v3", pipelineId: "pB", stageId: "a1" }, actor),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an unknown pipeline", async () => {
    await expect(
      createRelease("t1", { name: "v4", pipelineId: "nope" }, actor),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("records a versioned release.created fact", async () => {
    db.release.create.mockImplementation(async ({ data }) => data);

    await createRelease("t1", { name: "v5" }, actor);

    expect(db.domainEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        teamId: "t1",
        type: "release.created",
        resourceType: "release",
        schemaVersion: 1,
      }),
    });
  });
});

describe("deleteRelease", () => {
  it("removes the release and records release.deleted", async () => {
    db.release.findFirst.mockResolvedValue({ id: "r1", name: "v1" });

    await deleteRelease("t1", "r1", actor);

    expect(db.release.delete).toHaveBeenCalledWith({ where: { id: "r1" } });
    expect(db.domainEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: "release.deleted",
        resourceId: "r1",
        payload: { name: "v1" },
      }),
    });
  });

  it("refuses a release from another team", async () => {
    db.release.findFirst.mockResolvedValue(null);

    await expect(deleteRelease("t2", "r1", actor)).rejects.toMatchObject({
      status: 404,
    });
    expect(db.release.delete).not.toHaveBeenCalled();
  });
});

describe("updateRelease", () => {
  it("rejects a stage outside the release's pipeline", async () => {
    db.release.findFirst.mockResolvedValue({
      id: "r1",
      name: "v1",
      pipelineId: "pA",
    });
    db.pipelineStage.findFirst.mockResolvedValue(null);

    // The stage is checked against the pipeline's own stages, not the table.
    await expect(
      updateRelease("t1", "r1", { stageId: "b1" }, actor),
    ).rejects.toMatchObject({ status: 400 });
    expect(db.release.update).not.toHaveBeenCalled();
  });

  it("accepts a stage inside the pipeline", async () => {
    db.release.findFirst.mockResolvedValue({
      id: "r1",
      name: "v1",
      pipelineId: "pA",
    });
    db.pipelineStage.findFirst.mockResolvedValue(stage("a2", "pA", 1));
    db.release.update.mockResolvedValue({ id: "r1", stageId: "a2" });

    await updateRelease("t1", "r1", { stageId: "a2" }, actor);
    // The whole row is written back, with the new stage and a bumped revision.
    expect(db.release.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "r1" },
        data: expect.objectContaining({ stageId: "a2" }),
      }),
    );
  });
});

describe("setIssueRelease", () => {
  beforeEach(() => {
    db.issue.findFirst.mockResolvedValue({ id: "i1" });
    db.release.findFirst.mockResolvedValue({ id: "r1", pipelineId: "pA" });
    db.pipelineStage.findMany.mockResolvedValue([
      stage("a1", "pA"),
      stage("a2", "pA", 1),
    ]);
  });

  it("defaults to the release pipeline's first stage", async () => {
    await expect(setIssueRelease("t1", "i1", "r1", undefined, actor)).resolves.toEqual({
      releaseId: "r1",
      stageId: "a1",
    });
  });

  it("moves an issue to another stage of the same pipeline", async () => {
    await expect(setIssueRelease("t1", "i1", "r1", "a2", actor)).resolves.toEqual({
      releaseId: "r1",
      stageId: "a2",
    });
  });

  it("rejects a stage from a different pipeline", async () => {
    await expect(
      setIssueRelease("t1", "i1", "r1", "b1", actor),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("clears the release", async () => {
    // The issue is on a release, so there is a link to clear.
    db.issueRelease.findMany.mockResolvedValue([
      { issueId: "i1", releaseId: "r1", stageId: "a1" },
    ]);

    await expect(
      setIssueRelease("t1", "i1", null, undefined, actor),
    ).resolves.toBeNull();
    expect(db.issueRelease.deleteMany).toHaveBeenCalledWith({
      where: { issueId: "i1", release: { teamId: "t1", archivedAt: null } },
    });
  });
});

describe("pipeline stages", () => {
  it("refuses to delete the last stage", async () => {
    db.pipelineStage.findFirst.mockResolvedValue(stage("a1", "pA"));
    db.pipelineStage.findMany.mockResolvedValue([stage("a1", "pA")]);

    await expect(deletePipelineStage("t1", "a1")).rejects.toMatchObject({
      status: 400,
    });
    expect(db.pipelineStage.delete).not.toHaveBeenCalled();
  });

  it("moves issues and releases to the first remaining stage on delete", async () => {
    db.pipelineStage.findFirst.mockResolvedValue(stage("a1", "pA"));
    db.pipelineStage.findMany.mockResolvedValue([
      stage("a1", "pA"),
      stage("a2", "pA", 1),
      stage("a3", "pA", 2),
    ]);

    await expect(deletePipelineStage("t1", "a1")).resolves.toEqual({
      movedTo: "a2",
    });
    expect(db.issueRelease.updateMany).toHaveBeenCalledWith({
      where: { stageId: "a1" },
      data: { stageId: "a2" },
    });
    expect(db.release.updateMany).toHaveBeenCalledWith({
      where: { stageId: "a1" },
      data: { stageId: "a2" },
    });
    expect(db.pipelineStage.delete).toHaveBeenCalledWith({
      where: { id: "a1" },
    });
  });

  it("allows the same stage name in two pipelines but not twice in one", async () => {
    db.pipeline.findFirst.mockResolvedValue({ id: "pB", teamId: "t1" });
    db.pipelineStage.aggregate.mockResolvedValue({ _max: { position: 2 } });
    db.pipelineStage.create.mockImplementation(async ({ data }) => data);

    db.pipelineStage.findFirst.mockResolvedValueOnce(null);
    await expect(addPipelineStage("t1", "pB", "QA")).resolves.toMatchObject({
      pipelineId: "pB",
      name: "QA",
      position: 3,
    });

    db.pipelineStage.findFirst.mockResolvedValueOnce(stage("QA", "pB"));
    await expect(addPipelineStage("t1", "pB", "QA")).rejects.toMatchObject({
      status: 409,
    });
    expect(db.pipelineStage.findFirst).toHaveBeenLastCalledWith({
      where: { pipelineId: "pB", name: "QA" },
    });
  });
});