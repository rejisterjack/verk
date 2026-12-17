import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, transaction } = vi.hoisted(() => ({
  tx: { projectPhase: { findFirst: vi.fn() }, issue: { findMany: vi.fn(), updateMany: vi.fn() } },
  transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { ...tx, $transaction: transaction } }));
vi.mock("@/lib/services/domain-events", () => ({ emitDomainEvent: vi.fn() }));
import * as phases from "@/lib/services/phases";

const scope = { workspaceId: "workspace", teamId: "team", phaseId: "phase", addIssueIds: ["add"], removeIssueIds: ["remove"] };

beforeEach(() => {
  vi.resetAllMocks();
  transaction.mockImplementation((run) => run(tx));
  tx.projectPhase.findFirst.mockResolvedValue({ projectId: "project" });
  tx.issue.findMany.mockResolvedValue([{ id: "add", phaseId: null }, { id: "remove", phaseId: "phase" }]);
  tx.issue.updateMany.mockResolvedValue({ count: 1 });
});

describe("phase scope", () => {
  it("validates all targets before writing", async () => {
    tx.issue.findMany.mockResolvedValue([{ id: "add", phaseId: null }]);
    await expect(phases.updatePhaseScope(scope)).rejects.toMatchObject({ status: 404 });
    expect(tx.issue.updateMany).not.toHaveBeenCalled();
  });

  it("does not clear a different phase", async () => {
    tx.issue.findMany.mockResolvedValue([{ id: "add", phaseId: null }, { id: "remove", phaseId: "other" }]);
    await expect(phases.updatePhaseScope(scope)).rejects.toMatchObject({ status: 409 });
    expect(tx.issue.updateMany).not.toHaveBeenCalled();
  });

  it("uses scoped compare-and-set writes inside a transaction", async () => {
    await expect(phases.updatePhaseScope(scope)).resolves.toEqual({ ok: true });
    expect(transaction).toHaveBeenCalledOnce();
    expect(tx.issue.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ teamId: "team", projectId: "project", phaseId: "phase", id: { in: ["remove"] } }),
      data: { phaseId: null },
    });
  });

  it("fails the transaction when another assignment wins", async () => {
    tx.issue.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(phases.updatePhaseScope(scope)).rejects.toMatchObject({ status: 409 });
  });
});