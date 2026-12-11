import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  runs: [] as Array<Record<string, unknown>>,
  seq: 0,
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: { agentRun: store } }));

const services = vi.hoisted(() => ({
  getIssueById: vi.fn(),
  updateIssue: vi.fn(),
  archiveIssue: vi.fn(),
  restoreIssue: vi.fn(),
  deleteIssue: vi.fn(),
  deleteComment: vi.fn(),
  removeRelation: vi.fn(),
  setParent: vi.fn(),
  setIssueLabels: vi.fn(),
}));

vi.mock("@/lib/services/issues", () => ({
  getIssueById: services.getIssueById,
  updateIssue: services.updateIssue,
  archiveIssue: services.archiveIssue,
  restoreIssue: services.restoreIssue,
  deleteIssue: services.deleteIssue,
}));
vi.mock("@/lib/services/comments", () => ({
  deleteComment: services.deleteComment,
}));
vi.mock("@/lib/services/relations", () => ({
  removeRelation: services.removeRelation,
}));
vi.mock("@/lib/services/sub-issues", () => ({ setParent: services.setParent }));
vi.mock("@/lib/services/labels", () => ({
  setIssueLabels: services.setIssueLabels,
}));

import {
  beginRun,
  diffIssue,
  endRun,
  journal,
  openRun,
  undoRun,
} from "@/lib/mcp/runs";

const row = (extra: Record<string, unknown>) =>
  ({
    id: "i1",
    revision: 1,
    labels: [],
    title: "Old",
    priority: "HIGH",
    ...extra,
  }) as never;

beforeEach(() => {
  store.runs = [];
  store.seq = 0;
  vi.clearAllMocks();
  services.getIssueById.mockResolvedValue(null);
  services.deleteComment.mockResolvedValue(undefined);
  store.findFirst.mockImplementation(
    async ({ where }: { where: Record<string, unknown> }) => {
      const { status } = where;

      return (
        store.runs.find(
          (run) =>
            run.teamId === where.teamId &&
            run.userId === where.userId &&
            (typeof status === "string"
              ? run.status === status
              : (status.in as string[]).includes(run.status as string)),
        ) ?? null
      );
    },
  );
  store.create.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => {
      // The real column defaults to "open"; the stand-in has to as well.
      const run = {
        id: `r${++store.seq}`,
        createdAt: new Date(),
        status: "open",
        ...data,
      };

      store.runs.push(run);
      return run;
    },
  );
  store.update.mockImplementation(
    async ({
      where,
      data,
    }: {
      where: { id: string };
      data: Record<string, unknown>;
    }) => {
      Object.assign(store.runs.find((run) => run.id === where.id) ?? {}, data);
      return {};
    },
  );
});

describe("agent runs", () => {
  it("opens one run at a time, and says when it is already open", async () => {
    const first = await beginRun("t1", "u1");
    const again = await beginRun("t1", "u1");

    expect(first).toEqual({ runId: "r1", resumed: false, ops: 0 });
    expect(again).toEqual({ runId: "r1", resumed: true, ops: 0 });
  });

  it("records nothing when no run is open", async () => {
    await journal("t1", "u1", { kind: "issue.create", id: "n" });

    expect(store.runs).toHaveLength(0);
    expect(store.update).not.toHaveBeenCalled();
  });

  it("records changes against the open run, one at a time or many", async () => {
    await beginRun("t1", "u1");
    await journal("t1", "u1", { kind: "comment.create", id: "c1" });
    await journal("t1", "u1", [
      { kind: "issue.create", id: "n1" },
      { kind: "issue.create", id: "n2" },
    ]);

    expect((await openRun("t1", "u1"))?.ops).toHaveLength(3);
    // Another person's run is not this one.
    expect(await openRun("t1", "someone-else")).toBeNull();
  });

  it("closes the run and says what it did", async () => {
    await beginRun("t1", "u1");
    await journal("t1", "u1", [
      { kind: "issue.update", id: "i1", revision: 2, fields: { title: "Old" } },
      { kind: "irreversible", tool: "bulk_update_issues", note: "deleted" },
    ]);

    const ended = await endRun("t1", "u1");

    expect(ended).toEqual({
      runId: "r1",
      ops: 2,
      canUndo: true,
      changes: { "issue.update": 1, irreversible: 1 },
    });
    expect(store.runs[0]).toMatchObject({ status: "closed" });
    expect(await endRun("t1", "u1")).toBeNull();
  });

  it("sees what changed on an issue, as the values to put back", () => {
    const before = row({
      labels: [{ label: { id: "l2" } }, { label: { id: "l1" } }],
    });
    const after = row({ title: "New", labels: [{ label: { id: "l1" } }] });

    expect(diffIssue(before, after)).toEqual({
      fields: { title: "Old" },
      labelIds: ["l1", "l2"],
    });
    // The same labels in another order is no change.
    expect(
      diffIssue(
        before,
        row({
          labels: [{ label: { id: "l1" } }, { label: { id: "l2" } }],
        }),
      ),
    ).toBeNull();
  });

  it("puts a run back newest change first, and never over a person's work", async () => {
    await beginRun("t1", "u1");
    await journal("t1", "u1", [
      { kind: "issue.create", id: "new" },
      { kind: "comment.create", id: "c1" },
      {
        kind: "issue.update",
        id: "i1",
        revision: 4,
        fields: { title: "Old" },
        labelIds: ["l1"],
      },
      {
        kind: "issue.update",
        id: "i2",
        revision: 2,
        fields: { priority: "LOW" },
      },
      {
        kind: "irreversible",
        tool: "bulk_update_issues",
        id: "i9",
        note: "deleted",
      },
    ]);
    services.getIssueById.mockImplementation(
      async (_team: string, id: string) =>
        id === "i1" ? { id, revision: 4 } : { id, revision: 99 },
    );

    const report = await undoRun("t1", "u1", "MEMBER");

    // i2 was touched by someone after the run: it is left alone.
    expect(services.updateIssue).toHaveBeenCalledTimes(1);
    expect(services.updateIssue).toHaveBeenCalledWith(
      "t1",
      "i1",
      { title: "Old" },
      "MEMBER",
      "u1",
      "4",
    );
    expect(services.setIssueLabels).toHaveBeenCalledWith(
      "t1",
      "i1",
      ["l1"],
      "u1",
    );
    expect(services.deleteComment).toHaveBeenCalledWith(
      "t1",
      "c1",
      "u1",
      "MEMBER",
    );
    expect(services.deleteIssue).toHaveBeenCalledWith(
      "t1",
      "new",
      "MEMBER",
      "u1",
    );
    expect(report).toMatchObject({
      runId: "r1",
      undone: ["issue.update i1", "comment.create c1", "issue.create new"],
      skipped: [{ change: "issue.update i2" }],
      notUndone: [{ tool: "bulk_update_issues", id: "i9", note: "deleted" }],
    });
    expect(report?.neverUndone).toHaveLength(3);
    expect(store.runs[0]).toMatchObject({
      status: "undone",
      report: { runId: "r1" },
    });
    // Nothing is left to undo a second time.
    expect(await undoRun("t1", "u1", "MEMBER")).toBeNull();
  });

  it("puts back both edits when the run changed one issue twice", async () => {
    await beginRun("t1", "u1");
    await journal("t1", "u1", [
      {
        kind: "issue.update",
        id: "i1",
        revision: 2,
        fields: { title: "Old" },
      },
      {
        kind: "issue.update",
        id: "i1",
        revision: 3,
        fields: { priority: "LOW" },
      },
    ]);
    services.getIssueById.mockResolvedValue({ id: "i1", revision: 3 });

    const report = await undoRun("t1", "u1", "MEMBER");

    // The newest change is checked against the issue; the older one follows.
    expect(services.updateIssue).toHaveBeenCalledTimes(2);
    expect(services.updateIssue).toHaveBeenNthCalledWith(
      1,
      "t1",
      "i1",
      { priority: "LOW" },
      "MEMBER",
      "u1",
      "3",
    );
    expect(services.updateIssue).toHaveBeenNthCalledWith(
      2,
      "t1",
      "i1",
      { title: "Old" },
      "MEMBER",
      "u1",
      "3",
    );
    expect(report?.undone).toEqual(["issue.update i1", "issue.update i1"]);
    expect(report?.skipped).toEqual([]);
  });

  it("reports a change it could not put back, instead of giving up", async () => {
    await beginRun("t1", "u1");
    await journal("t1", "u1", [
      { kind: "comment.create", id: "c1" },
      { kind: "issue.create", id: "new" },
    ]);
    services.deleteComment.mockRejectedValue(new Error("Comment not found"));

    const report = await undoRun("t1", "u1", "MEMBER");

    expect(report?.undone).toEqual(["issue.create new"]);
    expect(report?.skipped).toEqual([
      { change: "comment.create c1", reason: "Comment not found" },
    ]);
  });
});
