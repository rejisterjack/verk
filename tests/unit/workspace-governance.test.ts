import { beforeEach, describe, expect, it, vi } from "vitest";

const prisma = vi.hoisted(() => ({
  approvalPolicy: {
    findMany: vi.fn(),
  },
  team: {
    findFirst: vi.fn(),
  },
  membership: {
    findUnique: vi.fn(),
  },
  changeProposal: {
    create: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma }));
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

import { approvalRequirement } from "@/lib/services/approval-policies";
import { createChangeProposal } from "@/lib/services/change-proposals";

beforeEach(() => {
  vi.clearAllMocks();
  prisma.team.findFirst.mockResolvedValue({ id: "team1" });
  prisma.approvalPolicy.findMany.mockResolvedValue([]);
});

describe("workspace approval policies", () => {
  it("defaults machine changes to admin approval", async () => {
    await expect(approvalRequirement("ws1", "issue.update")).resolves.toEqual({
      required: true,
      minimumRole: "ADMIN",
      policyId: null,
    });
  });

  it("matches wildcard action policies", async () => {
    prisma.approvalPolicy.findMany.mockResolvedValue([
      {
        id: "policy1",
        actionPattern: "issue.*",
        requiresApproval: true,
        minimumRole: "OWNER",
      },
    ]);

    await expect(approvalRequirement("ws1", "issue.archive")).resolves.toEqual({
      required: true,
      minimumRole: "OWNER",
      policyId: "policy1",
    });
  });
});

describe("workspace proposal boundaries", () => {
  it("does not let workspace membership substitute for team membership", async () => {
    prisma.membership.findUnique.mockResolvedValue(null);

    await expect(
      createChangeProposal({
        workspaceId: "ws1",
        proposedById: "user1",
        proposal: {
          kind: "issue.update",
          teamId: "cmj1111111111111111111111",
          payload: {
            issueId: "cmj2222222222222222222222",
            patch: { title: "Proposed title" },
          },
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(prisma.changeProposal.create).not.toHaveBeenCalled();
  });

  it("enforces a service account's allowed team list", async () => {
    await expect(
      createChangeProposal({
        workspaceId: "ws1",
        serviceAccount: {
          id: "service1",
          workspaceId: "ws1",
          name: "Agent",
          role: "MEMBER",
          scopes: ["proposals:write"],
          allowedTeamIds: ["other-team"],
          tokenHash: "hash",
          tokenPrefix: "vksa_prefix",
          createdById: "user1",
          expiresAt: null,
          lastUsedAt: null,
          revokedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        proposal: {
          kind: "issue.archive",
          teamId: "cmj1111111111111111111111",
          payload: { issueId: "cmj2222222222222222222222" },
        },
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(prisma.changeProposal.create).not.toHaveBeenCalled();
  });
});
