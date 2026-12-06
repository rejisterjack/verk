import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  issue: {
    findFirst: vi.fn(async () => ({
      id: "issue-1",
      number: 7,
      status: "TODO",
      assigneeId: "prior-user",
      projectId: null,
    })),
    updateMany: vi.fn(async () => ({ count: 1 })),
  },
  agentClaim: {
    findUnique: vi.fn(async () => null),
    count: vi.fn(async () => 0),
    create: vi.fn(async () => ({})),
    updateMany: vi.fn(async () => ({ count: 1 })),
    deleteMany: vi.fn(async () => ({ count: 1 })),
  },
  contextSnapshot: {
    deleteMany: vi.fn(async () => ({ count: 1 })),
  },
}));

const context = vi.hoisted(() => ({
  buildIssueContextSnapshot: vi.fn(),
}));

const issues = vi.hoisted(() => ({
  updateIssue: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/agent-context", () => context);
vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/comments", () => ({ addComment: vi.fn() }));
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
}));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

import { claimIssue } from "@/lib/services/agent-claims";

const PACK = {
  snapshotId: "snap-1",
  contentHash: "hash",
  tokenEstimate: 100,
  tokenBudget: 32_000,
  markdown: "# pack",
  manifest: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  db.agentClaim.findUnique.mockResolvedValue(null);
  db.agentClaim.count.mockResolvedValue(0);
  db.agentClaim.create.mockResolvedValue({});
  db.agentClaim.updateMany.mockResolvedValue({ count: 1 });
  db.agentClaim.deleteMany.mockResolvedValue({ count: 1 });
  context.buildIssueContextSnapshot.mockResolvedValue(PACK);
  issues.updateIssue.mockResolvedValue({});
});

describe("claimIssue atomicity", () => {
  it("builds and persists the context snapshot BEFORE any claim or issue write", async () => {
    const order: string[] = [];

    context.buildIssueContextSnapshot.mockImplementation(async () => {
      order.push("snapshot");

      return PACK;
    });
    db.agentClaim.create.mockImplementation(async () => {
      order.push("claim");

      return {};
    });
    issues.updateIssue.mockImplementation(async () => {
      order.push("assign");

      return {};
    });

    await claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" });

    expect(order).toEqual(["snapshot", "claim", "assign"]);
  });

  it("writes the claim with the snapshot linked in the same CAS write", async () => {
    await claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" });

    expect(db.agentClaim.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        issueId: "issue-1",
        agentUserId: "agent-1",
        contextSnapshotId: "snap-1",
      }),
    });
    // No follow-up patch is needed — the claim and context landed together.
    expect(db.contextSnapshot.deleteMany).not.toHaveBeenCalled();
    expect(db.agentClaim.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves the claim table and the issue untouched when context creation fails", async () => {
    context.buildIssueContextSnapshot.mockRejectedValue(
      new Error("context exploded"),
    );

    await expect(
      claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" }),
    ).rejects.toThrow("context exploded");

    expect(db.agentClaim.create).not.toHaveBeenCalled();
    expect(db.agentClaim.updateMany).not.toHaveBeenCalled();
    expect(issues.updateIssue).not.toHaveBeenCalled();
  });

  it("removes the orphaned snapshot when the claim race is lost", async () => {
    db.agentClaim.updateMany.mockResolvedValue({ count: 0 });
    db.agentClaim.findUnique.mockResolvedValue({
      agentUserId: "other-agent",
      state: "expired",
      leaseExpiresAt: new Date(Date.now() - 1000),
      note: "",
      resultUrl: "",
      contextSnapshotId: null,
      claimedAt: new Date(),
      updatedAt: new Date(),
    });

    await expect(
      claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" }),
    ).rejects.toMatchObject({ status: 409 });

    expect(db.contextSnapshot.deleteMany).toHaveBeenCalledWith({
      where: { id: "snap-1", agentClaimIssueId: "issue-1" },
    });
    expect(issues.updateIssue).not.toHaveBeenCalled();
  });

  it("rolls the claim back and restores the issue when the assignment fails", async () => {
    issues.updateIssue.mockRejectedValue(new Error("assignment failed"));

    await expect(
      claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" }),
    ).rejects.toThrow("assignment failed");

    // The freshly created claim row is deleted…
    expect(db.agentClaim.deleteMany).toHaveBeenCalledWith({
      where: { issueId: "issue-1" },
    });
    // …and the issue's prior assignee/status come back, guarded on our assignment.
    expect(db.issue.updateMany).toHaveBeenCalledWith({
      where: { id: "issue-1", assigneeId: "agent-1" },
      data: { assigneeId: "prior-user", status: "TODO" },
    });
  });

  it("restores the previous claim row when a takeover's assignment fails", async () => {
    const previous = {
      agentUserId: "other-agent",
      state: "expired",
      leaseExpiresAt: new Date(Date.now() - 60_000),
      note: "was here",
      resultUrl: "",
      contextSnapshotId: "snap-old",
      claimedAt: new Date("2026-01-01T00:00:00Z"),
      updatedAt: new Date(),
    };

    db.agentClaim.findUnique.mockResolvedValue(previous);
    issues.updateIssue.mockRejectedValue(new Error("assignment failed"));

    await expect(
      claimIssue("team-1", "agent-1", "issue-1", { role: "MEMBER" }),
    ).rejects.toThrow("assignment failed");

    expect(db.agentClaim.updateMany).toHaveBeenCalledWith({
      where: { issueId: "issue-1" },
      data: {
        agentUserId: "other-agent",
        state: "expired",
        leaseExpiresAt: previous.leaseExpiresAt,
        note: "was here",
        resultUrl: "",
        contextSnapshotId: "snap-old",
        claimedAt: previous.claimedAt,
      },
    });
    expect(db.agentClaim.deleteMany).not.toHaveBeenCalled();
  });
});
