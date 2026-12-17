import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  issue: { findMany: vi.fn(), count: vi.fn() },
  toolIdempotencyKey: {
    findUnique: vi.fn(async () => null),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "reserved",
      ...data,
    })),
    update: vi.fn(async () => ({})),
    deleteMany: vi.fn(async () => ({ count: 0 })),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

// The tool tests swap the issue service for a stand-in; the service test below
// asks for the real one, which still runs on the mocked database.
const issues = vi.hoisted(() => ({
  listIssues: vi.fn(),
  getIssueById: vi.fn(),
  updateIssue: vi.fn(),
  createIssue: vi.fn(),
  listIssuesByIds: vi.fn(),
  bulkUpdateIssues: vi.fn(),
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

import { AuthError } from "@/lib/errors";
import { createVerkMcpServer } from "@/lib/mcp/server";

const { listIssues } = await vi.importActual<
  typeof import("@/lib/services/issues")
>("@/lib/services/issues");

type Result = { structuredContent?: unknown };
type Registered = Record<
  string,
  { handler: (args: unknown, extra?: unknown) => Promise<Result> }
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

  it("returns only the fields asked for, and never drops id or number", async () => {
    const row = {
      id: "a",
      number: 4,
      title: "T",
      description: "a long body",
      status: "TODO",
    };

    issues.listIssues.mockResolvedValue({
      issues: [row],
      nextCursor: undefined,
    });
    issues.getIssueById.mockResolvedValue(row);

    const list = await registered._registeredTools.list_issues!.handler({
      fields: ["title"],
    });
    const one = await registered._registeredTools.get_issue!.handler({
      id: "a",
      fields: ["status"],
    });
    const whole = await registered._registeredTools.list_issues!.handler({});

    expect(list.structuredContent).toMatchObject({
      issues: [{ id: "a", number: 4, title: "T" }],
    });
    expect(
      (list.structuredContent as { issues: Record<string, unknown>[] })
        .issues[0],
    ).not.toHaveProperty("description");
    expect(one.structuredContent).toEqual({
      id: "a",
      number: 4,
      status: "TODO",
    });
    // `fields` is a request for less: leaving it out changes nothing.
    expect(whole.structuredContent).toMatchObject({ issues: [row] });
    // The service never sees it: it is not a filter.
    expect(issues.listIssues).toHaveBeenLastCalledWith(
      "t1",
      expect.not.objectContaining({ fields: expect.anything() }),
      { userId: "u1" },
    );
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

    // Linear's shapes ride along with the stored row (a row with no priority reads as none).
    const linear = {
      priorityValue: 0,
      priorityLabel: "No priority",
      estimateValue: null,
      stateType: "backlog",
    };

    expect(bare.structuredContent).toEqual({
      id: "i1",
      title: "A title",
      ...linear,
    });
    expect(full.structuredContent).toEqual({
      id: "i1",
      title: "A title",
      ...linear,
      comments: [{ id: "cm1" }],
      subIssues: { parent: null, subIssues: [] },
      relations: [{ id: "r1" }],
    });
  });
});

vi.stubEnv("AUTH_SECRET", "test-secret");

describe("safe writes", () => {
  beforeEach(() => {
    // Mocked calls pile up across tests; each of these starts from none.
    vi.clearAllMocks();
  });

  const row = (extra: Record<string, unknown> = {}) => ({
    id: "i1",
    number: 7,
    title: "Old",
    status: "TODO",
    revision: 1,
    labels: [],
    archivedAt: null,
    ...extra,
  });

  it("returns a revision conflict as data, with the current issue", async () => {
    issues.getIssueById.mockResolvedValue(row({ revision: 3 }));

    const result = await registered._registeredTools.update_issue!.handler({
      id: "i1",
      title: "New",
      expectedRevision: 2,
    });

    expect(issues.updateIssue).not.toHaveBeenCalled();
    expect(result.structuredContent).toMatchObject({
      error: { code: "REVISION_CONFLICT", retryable: false },
      conflict: {
        expectedRevision: 2,
        currentRevision: 3,
        issue: { revision: 3 },
      },
    });
  });

  it("reports what an update changed, and passes the agreed revision down", async () => {
    issues.getIssueById.mockResolvedValue(row());
    issues.updateIssue.mockResolvedValue(row({ title: "New", revision: 2 }));

    const result = await registered._registeredTools.update_issue!.handler({
      id: "i1",
      title: "New",
      expectedRevision: 1,
    });

    expect(issues.updateIssue).toHaveBeenCalledWith(
      "t1",
      "i1",
      { title: "New" },
      "MEMBER",
      "u1",
      "1",
    );
    expect(result.structuredContent).toMatchObject({
      title: "New",
      revision: 2,
      changes: [{ field: "title", from: "Old", to: "New" }],
    });
  });

  it("shows a change without making it, and seals what it showed", async () => {
    issues.getIssueById.mockResolvedValue(row());

    const preview = await registered._registeredTools.update_issue!.handler({
      id: "i1",
      title: "New",
      dryRun: true,
    });
    const token = (preview.structuredContent as { previewToken: string })
      .previewToken;

    expect(issues.updateIssue).not.toHaveBeenCalled();
    expect(preview.structuredContent).toMatchObject({
      dryRun: true,
      changes: [{ field: "title", from: "Old", to: "New" }],
    });
    // Short enough to send back, however many rows a change touches.
    expect(token.length).toBeLessThan(400);

    // The same call with the token lands while the issue is as it was shown…
    issues.updateIssue.mockResolvedValue(row({ title: "New", revision: 2 }));
    const applied = await registered._registeredTools.update_issue!.handler({
      id: "i1",
      title: "New",
      previewToken: token,
    });

    expect(issues.updateIssue).toHaveBeenCalledTimes(1);
    expect(applied.structuredContent).toMatchObject({ title: "New" });

    // …and is refused once the issue has moved on.
    issues.getIssueById.mockResolvedValue(row({ revision: 9 }));
    issues.updateIssue.mockClear();
    const stale = await registered._registeredTools.update_issue!.handler({
      id: "i1",
      title: "New",
      previewToken: token,
    });

    expect(issues.updateIssue).not.toHaveBeenCalled();
    expect(stale.structuredContent).toMatchObject({
      error: { code: "PREVIEW_STALE" },
    });
  });

  it("previews a bulk change against the issues as they are", async () => {
    issues.listIssuesByIds.mockResolvedValue([row()]);

    const preview =
      await registered._registeredTools.bulk_update_issues!.handler({
        ids: ["i1"],
        patch: { status: "DONE" },
        dryRun: true,
      });

    expect(issues.bulkUpdateIssues).not.toHaveBeenCalled();
    expect(preview.structuredContent).toMatchObject({
      dryRun: true,
      action: "update",
      count: 1,
      issues: [{ id: "i1", number: 7, revision: 1, archived: false }],
    });

    const token = (preview.structuredContent as { previewToken: string })
      .previewToken;

    issues.listIssuesByIds.mockResolvedValue([row({ revision: 2 })]);
    const stale = await registered._registeredTools.bulk_update_issues!.handler(
      {
        ids: ["i1"],
        patch: { status: "DONE" },
        previewToken: token,
      },
    );

    expect(issues.bulkUpdateIssues).not.toHaveBeenCalled();
    expect(stale.structuredContent).toMatchObject({
      error: { code: "PREVIEW_STALE" },
      conflict: { issues: [{ id: "i1", revision: 2 }] },
    });
  });

  it("refuses a bulk change that names an issue outside the team", async () => {
    issues.listIssuesByIds.mockResolvedValue([]);

    const result =
      await registered._registeredTools.bulk_update_issues!.handler({
        ids: ["elsewhere"],
        action: "delete",
        dryRun: true,
      });

    expect(result.structuredContent).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });

  it("creates a batch and reports each issue, with per-issue retry receipts", async () => {
    issues.createIssue
      .mockResolvedValueOnce({ id: "a", number: 8, title: "A" })
      .mockRejectedValueOnce(
        new AuthError("Title is required", "BAD_REQUEST", 400),
      )
      .mockResolvedValueOnce({ id: "c", number: 9, title: "C" });

    const result =
      await registered._registeredTools.bulk_create_issues!.handler({
        issues: [{ title: "A" }, { title: "B" }, { title: "C" }],
        idempotencyKey: "k9",
      });

    expect(issues.createIssue).toHaveBeenNthCalledWith(
      1,
      "t1",
      "u1",
      expect.objectContaining({ title: "A", clientMutationId: "k9#0" }),
    );
    expect(issues.createIssue).toHaveBeenNthCalledWith(
      3,
      "t1",
      "u1",
      expect.objectContaining({ clientMutationId: "k9#2" }),
    );
    expect(result.structuredContent).toEqual({
      created: [
        { index: 0, id: "a", number: 8, title: "A" },
        { index: 2, id: "c", number: 9, title: "C" },
      ],
      failed: [
        {
          index: 1,
          title: "B",
          error: { code: "BAD_REQUEST", message: "Title is required" },
        },
      ],
    });
  });
});

describe("writes take Linear's numbers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("turns a numeric priority and estimate into stored names on create", async () => {
    issues.createIssue.mockResolvedValue({ id: "a", number: 1, title: "A" });

    await registered._registeredTools.create_issue!.handler({
      title: "A",
      priority: 2,
      estimate: 3,
    });

    expect(issues.createIssue).toHaveBeenCalledWith(
      "t1",
      "u1",
      expect.objectContaining({ priority: "HIGH", estimate: "THREE" }),
    );
  });

  it("does the same on update, and 0 clears the estimate", async () => {
    const before = {
      id: "i1",
      number: 7,
      title: "Old",
      status: "TODO",
      revision: 1,
      labels: [],
      archivedAt: null,
    };

    issues.getIssueById.mockResolvedValue(before);
    issues.updateIssue.mockResolvedValue({ ...before, revision: 2 });

    await registered._registeredTools.update_issue!.handler({
      id: "i1",
      priority: 0,
      estimate: 0,
    });

    expect(issues.updateIssue).toHaveBeenCalledWith(
      "t1",
      "i1",
      { priority: "NONE", estimate: "NONE" },
      "MEMBER",
      "u1",
      null,
    );
  });

  it("keeps a stored name as it is, in a batch too", async () => {
    issues.createIssue.mockResolvedValue({ id: "a", number: 1, title: "A" });

    await registered._registeredTools.bulk_create_issues!.handler({
      issues: [
        { title: "A", priority: "LOW", estimate: "XL" },
        { title: "B", priority: 1 },
      ],
    });

    expect(issues.createIssue).toHaveBeenNthCalledWith(
      1,
      "t1",
      "u1",
      expect.objectContaining({ priority: "LOW", estimate: "XL" }),
    );
    expect(issues.createIssue).toHaveBeenNthCalledWith(
      2,
      "t1",
      "u1",
      expect.objectContaining({ priority: "URGENT" }),
    );
  });
});
