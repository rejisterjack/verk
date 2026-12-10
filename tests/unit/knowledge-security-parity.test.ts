import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const db = vi.hoisted(() => ({
  contextSnapshot: {
    findUnique: vi.fn(async () => ({
      id: "snap-1",
      teamId: "team-1",
      workspaceId: "ws-1",
      serviceAccountId: "sa-1",
      kind: "issue",
      targetId: "issue-1",
      team: { workspaceId: "ws-1" },
      items: [],
    })),
  },
  documentLink: { findMany: vi.fn(async () => []) },
  serviceAccount: {
    findUnique: vi.fn(
      async () =>
        ({
          id: "sa-1",
          workspaceId: "ws-1",
          scopes: ["knowledge:read"],
          allowedTeamIds: ["team-1"],
          expiresAt: null,
          revokedAt: null,
        }) as Record<string, unknown> | null,
    ),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import { knowledgePrincipal, requireWrite, type McpContext } from "@/lib/mcp/server";
import { contextDelta } from "@/lib/services/agent-context";

describe("knowledgePrincipal (MCP scope ceiling)", () => {
  const base: McpContext = {
    teamId: "team-1",
    userId: "creator-user",
    role: "MEMBER",
  };

  it("a service-account credential acts as ITS OWN principal, never its creator", () => {
    const principal = knowledgePrincipal({
      ...base,
      serviceAccount: {
        id: "sa-1",
        scopes: ["knowledge:read"],
        allowedSpaceIds: ["space-1"],
        allowedTeamIds: ["team-1"],
      },
    });

    // The whole point: policy checks see the scope ceiling + space allowlist,
    // not the creator's full user access.
    expect(principal).toEqual({
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes: ["knowledge:read"],
      allowedSpaceIds: ["space-1"],
    });
    expect(JSON.stringify(principal)).not.toContain("creator-user");
  });

  it("plain API keys keep the user principal", () => {
    expect(knowledgePrincipal(base)).toEqual({
      type: "user",
      userId: "creator-user",
    });
  });
});

describe("contextDelta authorization", () => {
  it("refuses a revoked service account even when the snapshot exists", async () => {
    db.serviceAccount.findUnique.mockResolvedValueOnce({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["knowledge:read"],
      allowedTeamIds: ["team-1"],
      expiresAt: null,
      revokedAt: new Date(),
    } as never);

    await expect(
      contextDelta("snap-1", {
        type: "serviceAccount",
        serviceAccountId: "sa-1",
        scopes: ["knowledge:read"],
        allowedSpaceIds: [],
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // Rejected BEFORE any drift comparison ran.
    expect(db.contextSnapshot.findUnique).toHaveBeenCalledTimes(1);
  });

  it("serves the delta to the snapshot's own service account", async () => {
    db.serviceAccount.findUnique.mockResolvedValueOnce({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["knowledge:read"],
      allowedTeamIds: ["team-1"],
      expiresAt: null,
      revokedAt: null,
    } as never);

    const result = await contextDelta("snap-1", {
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes: ["knowledge:read"],
      allowedSpaceIds: [],
    });

    expect(result.contextChanged).toBe(false);
  });
});

describe("requireWrite scope enforcement (MCP)", () => {
  const sa = (scopes: string[]): McpContext => ({
    teamId: "team-1",
    userId: "creator-user",
    role: "MEMBER",
    serviceAccount: {
      id: "sa-1",
      scopes,
      allowedSpaceIds: [],
      allowedTeamIds: ["team-1"],
    },
  });

  it("a knowledge:read-only account cannot touch issue writes", () => {
    expect(() =>
      requireWrite(sa(["knowledge:read"]), "MEMBER", ["issues:write"]),
    ).toThrow(/issues:write/);
  });

  it("an issues:write account passes the issue-write gate", () => {
    expect(() =>
      requireWrite(sa(["issues:write"]), "MEMBER", ["issues:write"]),
    ).not.toThrow();
  });

  it("read tools with any-of scopes accept issues:read OR knowledge:read", () => {
    expect(() =>
      requireWrite(sa(["knowledge:read"]), "MEMBER", [
        "issues:read",
        "knowledge:read",
      ]),
    ).not.toThrow();
  });

  it("plain API keys are unaffected by scope requirements", () => {
    expect(() =>
      requireWrite(
        { teamId: "t", userId: "u", role: "MEMBER" },
        "MEMBER",
        ["issues:write"],
      ),
    ).not.toThrow();
  });
});