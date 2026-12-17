import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  workspaceMember: { findUnique: vi.fn() },
  serviceAccount: { findFirst: vi.fn() },
  document: { findFirst: vi.fn() },
  documentLink: { findFirst: vi.fn(), updateMany: vi.fn() },
  changeProposal: {
    create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/services/knowledge-policy", () => ({
  requireDocumentCapability: vi.fn(),
  requireSpaceCapability: vi.fn(),
}));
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
import { createChangeProposal, reviewChangeProposal } from "@/lib/services/change-proposals";

beforeEach(() => {
  vi.resetAllMocks();
  prisma.team.findFirst.mockResolvedValue({ id: "team1" });
  prisma.approvalPolicy.findMany.mockResolvedValue([]);
  prisma.workspaceMember.findUnique.mockResolvedValue({ role: "ADMIN" });
});
afterEach(() => vi.unstubAllEnvs());

const pageId = "cmj1111111111111111111111";
const linkId = "cmj2222222222222222222222";
const pin = {
  id: "proposal", workspaceId: "ws1", proposedById: "author", serviceAccountId: null,
  kind: "context.pin", teamId: null,
  payload: { pageId, documentId: linkId, canonicalPin: true },
};
const review = { workspaceId: "ws1", proposalId: "proposal", reviewerId: "reviewer", reviewerRole: "ADMIN", decision: "approve" } as const;
const account = {
  id: "service", workspaceId: "ws1", name: "Agent", role: "MEMBER" as const,
  scopes: ["proposals:write", "knowledge:review"], allowedTeamIds: ["team-1"], allowedSpaceIds: [],
  tokenHash: "fixture", tokenPrefix: "fixture", createdById: "author",
  expiresAt: null, lastUsedAt: null, revokedAt: null, createdAt: new Date(), updatedAt: new Date(),
};

describe("workspace proposal review", () => {
  beforeEach(() => {
    prisma.document.findFirst.mockResolvedValue({ id: pageId, teamId: "team-1", revision: 1 });
    prisma.documentLink.findFirst.mockResolvedValue({ id: linkId });
    prisma.documentLink.updateMany.mockResolvedValue({ count: 1 });
    prisma.changeProposal.findFirst.mockResolvedValue(pin);
    prisma.changeProposal.updateMany.mockResolvedValue({ count: 1 });
    prisma.changeProposal.update.mockImplementation(async ({ data }) => ({ ...pin, ...data }));
  });

  it("applies an authorized teamless proposal without querying a team membership", async () => {
    await expect(reviewChangeProposal(review)).resolves.toMatchObject({ status: "APPLIED" });
    expect(prisma.membership.findUnique).not.toHaveBeenCalled();
    expect(prisma.documentLink.updateMany).toHaveBeenCalledOnce();
  });

  it("does not apply after a concurrent review claims the proposal", async () => {
    prisma.changeProposal.updateMany.mockResolvedValue({ count: 0 });
    await expect(reviewChangeProposal(review)).rejects.toMatchObject({ status: 409 });
    expect(prisma.documentLink.updateMany).not.toHaveBeenCalled();
  });

  it("leaves a proposal pending when the reviewer has lost access", async () => {
    prisma.workspaceMember.findUnique.mockResolvedValue(null);
    await expect(reviewChangeProposal(review)).rejects.toMatchObject({ status: 403 });
    expect(prisma.changeProposal.updateMany).not.toHaveBeenCalled();
  });

  it("allows rejection without applying the pin", async () => {
    prisma.changeProposal.findUniqueOrThrow.mockResolvedValue({ ...pin, status: "REJECTED" });
    await expect(reviewChangeProposal({ ...review, decision: "reject" })).resolves.toMatchObject({ status: "REJECTED" });
    expect(prisma.documentLink.updateMany).not.toHaveBeenCalled();
  });

  it("does not report success when the link disappears at write time", async () => {
    prisma.documentLink.updateMany.mockResolvedValue({ count: 0 });
    await expect(reviewChangeProposal(review)).rejects.toMatchObject({ status: 404 });
    expect(prisma.changeProposal.update).toHaveBeenCalledOnce();
    expect(prisma.changeProposal.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) }));
  });

  it("rejects disabled proposal kinds before claiming them", async () => {
    vi.stubEnv("VERK_AGENT_CONTEXT", "0");
    await expect(reviewChangeProposal(review)).rejects.toMatchObject({ status: 404 });
    expect(prisma.changeProposal.updateMany).not.toHaveBeenCalled();
  });

  it("automatically applies a scoped service-account pin under a no-review policy", async () => {
    prisma.approvalPolicy.findMany.mockResolvedValue([
      { id: "policy", actionPattern: "context.pin", requiresApproval: false, minimumRole: "ADMIN" },
    ]);
    prisma.serviceAccount.findFirst.mockResolvedValue(account);
    prisma.changeProposal.create.mockResolvedValue({ ...pin, serviceAccountId: account.id });
    await expect(createChangeProposal({ workspaceId: "ws1", serviceAccount: account, proposal: pin })).resolves.toMatchObject({ status: "APPLIED" });
    expect(prisma.documentLink.updateMany).toHaveBeenCalledOnce();
  });

  it("leaves a pending proposal untouched when its service account is revoked", async () => {
    prisma.changeProposal.findFirst.mockResolvedValue({ ...pin, serviceAccountId: account.id });
    prisma.serviceAccount.findFirst.mockResolvedValue({ ...account, revokedAt: new Date() });
    await expect(reviewChangeProposal(review)).rejects.toMatchObject({ status: 403 });
    expect(prisma.changeProposal.updateMany).not.toHaveBeenCalled();
    expect(prisma.documentLink.updateMany).not.toHaveBeenCalled();
  });

  it("respects the team boundary of a team API key", async () => {
    await expect(createChangeProposal({ workspaceId: "ws1", proposedById: "author", credentialTeamId: "other", proposal: pin })).rejects.toMatchObject({ status: 404 });
    expect(prisma.changeProposal.create).not.toHaveBeenCalled();
  });

  it("rejects a page outside the workspace at submission", async () => {
    prisma.document.findFirst.mockResolvedValue(null);
    await expect(createChangeProposal({ workspaceId: "ws1", proposedById: "author", proposal: pin })).rejects.toMatchObject({ status: 404 });
    expect(prisma.changeProposal.create).not.toHaveBeenCalled();
  });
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