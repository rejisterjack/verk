import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  issue: { findMany: vi.fn(), count: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

// The tool tests swap the issue service for a stand-in; the service test below
// asks for the real one, which still runs on the mocked database.
const issues = vi.hoisted(() => ({
  listIssues: vi.fn(),
  getIssueById: vi.fn(),
}));

vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/labels", () => ({
  listLabels: vi.fn(async () => [{ id: "l1", name: "bug" }]),
  setIssueLabels: vi.fn(),
}));
vi.mock("@/lib/services/members", () => ({
  listMembers: vi.fn(async () => [{ id: "m1", role: "MEMBER" }]),
}));
vi.mock("@/lib/services/projects", () => ({
  listProjects: vi.fn(async () => [{ id: "p1", name: "Apollo" }]),
}));
vi.mock("@/lib/services/cycles", () => ({
  listCycles: vi.fn(async () => [{ id: "c1", name: "Sprint 1" }]),
}));
vi.mock("@/lib/services/workflow", () => ({
  getWorkflow: vi.fn(async () => [
    {
      id: "s1",
      name: "In progress",
      type: "started",
      color: "#ffffff",
      position: 1,
    },
  ]),
}));
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
  readableIssueScope: vi.fn(async () => null),
}));
vi.mock("@/lib/services/comments", () => ({
  listComments: vi.fn(async () => [{ id: "cm1" }]),
}));
vi.mock("@/lib/services/sub-issues", () => ({
  listSubIssues: vi.fn(async () => ({ parent: null, subIssues: [] })),
}));
vi.mock("@/lib/services/relations", () => ({
  listRelations: vi.fn(async () => [{ id: "r1" }]),
}));

import { createVerkMcpServer } from "@/lib/mcp/server";

const { listIssues } = await vi.importActual<
  typeof import("@/lib/services/issues")
>("@/lib/services/issues");

type Result = { structuredContent?: unknown };
type Registered = Record<
  string,
  { handler: (args: unknown) => Promise<Result> }
>;

const registered = createVerkMcpServer({
  teamId: "t1",
  userId: "u1",
  role: "MEMBER",
}) as unknown as { _registeredTools: Registered };

describe("listIssues: catching up and counting", () => {
  beforeEach(() => {
    db.issue.findMany.mockReset();
    db.issue.count.mockReset();
  });

  it("returns only issues changed after updatedSince", async () => {
    db.issue.findMany.mockResolvedValue([]);

    await listIssues("t1", { updatedSince: "2026-01-02T03:04:05Z" });

    expect(db.issue.findMany.mock.calls[0]![0].where.updatedAt).toEqual({
      gt: new Date("2026-01-02T03:04:05Z"),
    });
  });

  it("adds a total only when asked for one", async () => {
    db.issue.findMany.mockResolvedValue([{ id: "a" }]);
    db.issue.count.mockResolvedValue(7);

    const plain = await listIssues("t1", {});

    expect(plain).toEqual({ issues: [{ id: "a" }], nextCursor: undefined });
    expect(db.issue.count).not.toHaveBeenCalled();

    const counted = await listIssues("t1", { withTotal: true });

    expect(counted).toEqual({
      issues: [{ id: "a" }],
      nextCursor: undefined,
      total: 7,
    });
    expect(db.issue.count).toHaveBeenCalledWith({
      where: expect.objectContaining({ teamId: "t1" }),
    });
  });
});

describe("MCP round trips", () => {
  it("says whether another page follows", async () => {
    issues.listIssues.mockResolvedValue({
      issues: [{ id: "a" }],
      nextCursor: "a",
    });

    const more = await registered._registeredTools.list_issues!.handler({});

    issues.listIssues.mockResolvedValue({
      issues: [{ id: "a" }],
      nextCursor: undefined,
    });

    const last = await registered._registeredTools.list_issues!.handler({});

    expect(more.structuredContent).toMatchObject({ hasMore: true });
    expect(last.structuredContent).toMatchObject({ hasMore: false });
  });

  it("hands the new filters to the service unchanged", async () => {
    issues.listIssues.mockResolvedValue({ issues: [], nextCursor: undefined });

    await registered._registeredTools.list_issues!.handler({
      updatedSince: "2026-01-02T03:04:05Z",
      withTotal: true,
      assigneeId: "m1",
      projectId: "p1",
      parentId: "i9",
      topLevel: true,
    });

    expect(issues.listIssues).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({
        updatedSince: "2026-01-02T03:04:05Z",
        withTotal: true,
        assigneeId: "m1",
        projectId: "p1",
        parentId: "i9",
        topLevel: true,
      }),
      { userId: "u1" },
    );
  });

  it("answers the team's ids in one call", async () => {
    const team = await registered._registeredTools.get_team!.handler({});

    // The status rows are trimmed to what an agent keys on.
    expect(team.structuredContent).toEqual({
      statuses: [
        { id: "s1", name: "In progress", type: "started", color: "#ffffff" },
      ],
      labels: [{ id: "l1", name: "bug" }],
      members: [{ id: "m1", role: "MEMBER" }],
      projects: [{ id: "p1", name: "Apollo" }],
      cycles: [{ id: "c1", name: "Sprint 1" }],
    });
  });

  it("brings an issue's comments, sub-issues and relations when asked", async () => {
    issues.getIssueById.mockResolvedValue({ id: "i1", title: "A title" });

    const bare = await registered._registeredTools.get_issue!.handler({
      id: "i1",
    });
    const full = await registered._registeredTools.get_issue!.handler({
      id: "i1",
      include: ["comments", "subIssues", "relations"],
    });

    expect(bare.structuredContent).toEqual({ id: "i1", title: "A title" });
    expect(full.structuredContent).toEqual({
      id: "i1",
      title: "A title",
      comments: [{ id: "cm1" }],
      subIssues: { parent: null, subIssues: [] },
      relations: [{ id: "r1" }],
    });
  });
});
