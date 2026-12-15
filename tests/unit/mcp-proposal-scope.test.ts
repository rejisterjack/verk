import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  changeProposal: { findFirst: vi.fn() },
  team: { findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { createVerkMcpServer } from "@/lib/mcp/server";

/**
 * proposal_status reads a proposal by id. The id alone must not be enough: a
 * proposal belongs to a workspace, and its status and error text are only for
 * the people and agents of that workspace.
 */

type Result = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};
type Registered = Record<
  string,
  { handler: (args: unknown) => Promise<Result> }
>;

function status(workspaceId?: string) {
  const server = createVerkMcpServer({
    teamId: "t1",
    userId: "u1",
    role: "MEMBER",
    ...(workspaceId ? { workspaceId } : {}),
  }) as unknown as { _registeredTools: Registered };

  return server._registeredTools.proposal_status!.handler({ proposalId: "p1" });
}

describe("proposal_status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.team.findUnique.mockResolvedValue({ workspaceId: "w1" });
    db.changeProposal.findFirst.mockResolvedValue({
      id: "p1",
      status: "PENDING",
      kind: "knowledge.updatePage",
      lastError: null,
      appliedAt: null,
      reviewedAt: null,
    });
  });

  it("looks the proposal up inside the caller's workspace, never by id alone", async () => {
    const result = await status("w1");

    expect(result.isError).not.toBe(true);
    expect(db.changeProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", workspaceId: "w1" } }),
    );
  });

  it("answers an id from another workspace exactly like one that does not exist", async () => {
    // The database holds p1 in w2; the caller is in w1, so the scoped lookup finds nothing.
    db.changeProposal.findFirst.mockResolvedValue(null);

    const foreign = await status("w1");

    expect(foreign.isError).toBe(true);
    expect(foreign.structuredContent).toMatchObject({
      error: { code: "NOT_FOUND", message: "Proposal not found" },
    });
  });

  it("resolves the workspace from the team when the context does not carry it", async () => {
    await status();

    expect(db.team.findUnique).toHaveBeenCalled();
    expect(db.changeProposal.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "p1", workspaceId: "w1" } }),
    );
  });

  it("refuses when the team has no workspace, rather than reading unscoped", async () => {
    db.team.findUnique.mockResolvedValue({ workspaceId: null });

    const result = await status();

    expect(result.isError).toBe(true);
    expect(db.changeProposal.findFirst).not.toHaveBeenCalled();
  });
});
