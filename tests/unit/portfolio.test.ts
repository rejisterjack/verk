import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  analyticsSnapshot: { findFirst: vi.fn() },
  cycle: { findFirst: vi.fn() },
  initiative: {
    create: vi.fn(),
    delete: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  issue: { aggregate: vi.fn() },
  project: { findMany: vi.fn() },
  team: { findFirst: vi.fn() },
  membership: { findMany: vi.fn(async () => []) },
}));
const emitDomainEvent = vi.hoisted(() => vi.fn());
const visibleWorkspaceTeams = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/domain-events", () => ({ emitDomainEvent }));
vi.mock("@/lib/services/workspaces", () => ({ visibleWorkspaceTeams }));
vi.mock("@/lib/rbac", () => ({
  assertRole(actual: string, minimum: string) {
    const rank: Record<string, number> = {
      GUEST: 0,
      MEMBER: 1,
      ADMIN: 2,
      OWNER: 3,
    };

    if ((rank[actual] ?? -1) < (rank[minimum] ?? 99)) {
      throw new Error("Forbidden");
    }
  },
}));

import {
  createWorkspaceInitiative,
  deleteWorkspaceInitiative,
  updateWorkspaceInitiative,
  workspacePortfolio,
} from "@/lib/services/portfolio";

beforeEach(() => {
  vi.clearAllMocks();
  emitDomainEvent.mockResolvedValue({});
});

describe("workspace portfolio initiatives", () => {
  it("creates a portfolio initiative only on a team in the workspace", async () => {
    db.team.findFirst.mockResolvedValue({ id: "cmteam0000000000000000001" });
    db.initiative.create.mockResolvedValue({
      id: "initiative-1",
      teamId: "cmteam0000000000000000001",
      workspaceId: "workspace-1",
      name: "Company objective",
      health: "ON_TRACK",
      targetDate: null,
    });

    await expect(
      createWorkspaceInitiative("workspace-1", "user-1", "ADMIN", {
        teamId: "cmteam0000000000000000001",
        name: "Company objective",
      }),
    ).resolves.toMatchObject({ id: "initiative-1" });
    expect(db.initiative.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        teamId: "cmteam0000000000000000001",
        workspaceId: "workspace-1",
      }),
    });
    expect(emitDomainEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "initiative.created",
        workspaceId: "workspace-1",
      }),
      expect.objectContaining({ bestEffort: true }),
    );
  });

  it("rejects an owning team outside the workspace", async () => {
    db.team.findFirst.mockResolvedValue(null);

    await expect(
      createWorkspaceInitiative("workspace-1", "user-1", "ADMIN", {
        teamId: "cmteam0000000000000000001",
        name: "Company objective",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.initiative.create).not.toHaveBeenCalled();
  });

  it("requires workspace admin for portfolio writes", async () => {
    await expect(
      createWorkspaceInitiative("workspace-1", "user-1", "MEMBER", {
        teamId: "cmteam0000000000000000001",
        name: "Company objective",
      }),
    ).rejects.toBeTruthy();
  });

  it("scopes update and delete to workspace initiatives", async () => {
    const existing = {
      id: "initiative-1",
      teamId: "cmteam0000000000000000001",
      workspaceId: "workspace-1",
      name: "Objective",
    };

    db.initiative.findFirst.mockResolvedValue(existing);
    db.initiative.update.mockResolvedValue({
      ...existing,
      name: "Updated",
      health: "AT_RISK",
    });

    await updateWorkspaceInitiative(
      "workspace-1",
      "initiative-1",
      "user-1",
      "ADMIN",
      { name: "Updated", health: "AT_RISK" },
    );
    await deleteWorkspaceInitiative(
      "workspace-1",
      "initiative-1",
      "user-1",
      "ADMIN",
    );

    expect(db.initiative.findFirst).toHaveBeenCalledWith({
      where: { id: "initiative-1", workspaceId: "workspace-1" },
    });
    expect(db.initiative.delete).toHaveBeenCalledWith({
      where: { id: "initiative-1" },
    });
  });
});

describe("workspacePortfolio", () => {
  it("returns aggregate-only rows for visible teams", async () => {
    visibleWorkspaceTeams.mockResolvedValue([
      { id: "team-1", name: "Engineering", slug: "engineering" },
    ]);
    db.initiative.findMany.mockResolvedValue([]);
    db.analyticsSnapshot.findFirst.mockResolvedValue(null);
    db.project.findMany.mockResolvedValue([]);
    db.cycle.findFirst.mockResolvedValue(null);
    db.issue.aggregate.mockResolvedValue({ _count: { _all: 4 } });

    const result = await workspacePortfolio("workspace-1", "user-1");

    expect(result.totals).toMatchObject({ teams: 1, openIssues: 4 });
    expect(result.teams[0]?.team).toEqual({
      id: "team-1",
      name: "Engineering",
      slug: "engineering",
    });
  });
});
