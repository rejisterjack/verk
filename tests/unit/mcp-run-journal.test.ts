import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const runs = vi.hoisted(() => ({
  journal: vi.fn(async () => undefined),
  openRun: vi.fn(async () => null),
}));

vi.mock("@/lib/mcp/runs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mcp/runs")>()),
  ...runs,
}));

const issues = vi.hoisted(() => ({
  createIssue: vi.fn(async () => ({ id: "n1", number: 1, title: "New" })),
  archiveIssue: vi.fn(async () => ({ id: "i1", revision: 2 })),
  getIssueById: vi.fn(async () => ({
    id: "i1",
    parentId: "old",
    revision: 1,
  })),
  listIssuesByIds: vi.fn(async () => []),
  bulkUpdateIssues: vi.fn(async () => ({ updated: ["i1"] })),
}));

vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/comments", () => ({
  addComment: vi.fn(async () => ({ id: "c1" })),
}));
vi.mock("@/lib/services/sub-issues", () => ({
  setParent: vi.fn(async () => ({ id: "i1", revision: 2 })),
}));
vi.mock("@/lib/services/relations", () => ({
  addRelation: vi.fn(async () => ({ id: "rel1" })),
}));

import { createVerkMcpServer } from "@/lib/mcp/server";

type Registered = Record<
  string,
  { handler: (args: unknown) => Promise<unknown> }
>;

const registered = createVerkMcpServer({
  teamId: "t1",
  userId: "u1",
  role: "MEMBER",
}) as unknown as { _registeredTools: Registered };

describe("what the write tools remember for a run", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runs.openRun.mockResolvedValue(null);
  });

  it("remembers a created issue, an archive, a comment and a relation", async () => {
    const tools = registered._registeredTools;

    await tools.create_issue!.handler({ title: "A new issue" });
    await tools.archive_issue!.handler({ id: "i1" });
    await tools.add_comment!.handler({ issueId: "i1", body: "A note" });
    await tools.add_relation!.handler({
      issueId: "i1",
      toIssueId: "i2",
      type: "RELATED",
    });

    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", {
      kind: "issue.create",
      id: "n1",
    });
    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", {
      kind: "issue.archive",
      id: "i1",
      revision: 2,
    });
    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", {
      kind: "comment.create",
      id: "c1",
    });
    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", {
      kind: "relation.create",
      id: "rel1",
    });
  });

  it("reads the old parent only when a run is open to want it back", async () => {
    const setParent = registered._registeredTools.set_parent_issue!;

    await setParent.handler({ id: "i1", parentId: "p1" });
    expect(issues.getIssueById).not.toHaveBeenCalled();
    expect(runs.journal).not.toHaveBeenCalled();

    runs.openRun.mockResolvedValue({ id: "r1", ops: [] });
    await setParent.handler({ id: "i1", parentId: "p1" });

    expect(issues.getIssueById).toHaveBeenCalledWith("t1", "i1", { userId: "u1" });
    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", {
      kind: "issue.parent",
      id: "i1",
      revision: 2,
      previousParentId: "old",
    });
  });

  it("remembers a bulk update as one entry per issue, with the old values", async () => {
    runs.openRun.mockResolvedValue({ id: "r1", ops: [] });
    issues.listIssuesByIds
      .mockResolvedValueOnce([
        { id: "i1", revision: 1, title: "Old", priority: "LOW", labels: [] },
      ])
      .mockResolvedValueOnce([
        { id: "i1", revision: 2, title: "New", priority: "LOW", labels: [] },
      ]);

    await registered._registeredTools.bulk_update_issues!.handler({
      ids: ["i1"],
      action: "update",
      patch: { title: "New" },
    });

    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", [
      { kind: "issue.update", id: "i1", revision: 2, fields: { title: "Old" } },
    ]);
  });

  it("says a bulk delete cannot be put back", async () => {
    runs.openRun.mockResolvedValue({ id: "r1", ops: [] });
    issues.listIssuesByIds.mockResolvedValue([
      { id: "i1", revision: 1, title: "Old", labels: [], archivedAt: null },
    ]);

    await registered._registeredTools.bulk_update_issues!.handler({
      ids: ["i1"],
      action: "delete",
    });

    expect(runs.journal).toHaveBeenCalledWith("t1", "u1", [
      {
        kind: "irreversible",
        tool: "bulk_update_issues",
        id: "i1",
        note: "deleted",
      },
    ]);
  });
});
