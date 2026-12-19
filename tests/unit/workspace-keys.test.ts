import { NextRequest } from "next/server";
import { beforeEach, describe, it, expect, vi } from "vitest";
import { POST } from "@/app/api/graphql/route";
import {
  authenticateWorkspaceKey,
  changeWorkspaceKey,
} from "@/lib/services/workspace-api-keys";
import { sha256 } from "@/lib/utils";

const mock = vi.hoisted(() => ({
  db: {
    $transaction: vi.fn(),
    workspaceMember: { findFirst: vi.fn() },
    workspaceApiKey: {
      create: vi.fn(),
      update: vi.fn(),
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    apiKey: { findFirst: vi.fn() },
  },
  native: vi.fn(),
  linear: vi.fn(),
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: mock.db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/api-auth", () => ({
  authenticateRequest: mock.authenticateRequest,
  jsonError: (e: { status: number }) =>
    new Response(null, { status: e.status }),
}));
vi.mock("@/app/api/teams/[teamId]/graphql/route", () => ({
  POST: mock.native,
}));
vi.mock("@/lib/graphql/linear/execute", () => ({ executeLinear: mock.linear }));

beforeEach(() => {
  vi.clearAllMocks();
  mock.db.$transaction.mockImplementation(
    (run: (tx: typeof mock.db) => unknown) => run(mock.db),
  );
  mock.db.workspaceMember.findFirst.mockResolvedValue({ role: "MEMBER" });
  mock.db.workspaceApiKey.update.mockResolvedValue({
    name: "CLI",
    readOnly: true,
  });
  mock.db.workspaceApiKey.findUnique.mockResolvedValue({
    id: "key",
    readOnly: false,
    lastUsedAt: null,
    membership: { userId: "u", workspaceId: "w", role: "MEMBER" },
  });
});
describe("workspace API keys", () => {
  it("only stores the hash and a short prefix, capping guest writes", async () => {
    mock.db.workspaceMember.findFirst.mockResolvedValue({ role: "GUEST" });
    const key = await changeWorkspaceKey("u", "m", {
      action: "create",
      name: " CLI ",
      readOnly: false,
    });
    expect(key).toMatch(/^vwk_[a-f0-9]{64}$/);
    const { data } = mock.db.workspaceApiKey.create.mock.calls[0][0];
    expect(data).toEqual({
      name: "CLI",
      membershipId: "m",
      readOnly: true,
      prefix: key!.slice(0, 12),
      keyHash: await sha256(key!),
    });
  });
  it("checks ownership, rotates active keys without changing scope, and revokes without replacement", async () => {
    await changeWorkspaceKey("u", "m", { action: "rotate", id: "key" });
    expect(mock.db.workspaceMember.findFirst.mock.calls[0][0].where).toEqual({
      id: "m",
      userId: "u",
      user: { disabled: false },
    });
    expect(mock.db.workspaceApiKey.update.mock.calls[0][0].where).toEqual({
      id: "key",
      membershipId: "m",
      revokedAt: null,
    });
    expect(mock.db.workspaceApiKey.create.mock.calls[0][0].data.readOnly).toBe(
      true,
    );
    expect(
      await changeWorkspaceKey("u", "m", { action: "revoke", id: "key2" }),
    ).toBeNull();
    expect(mock.db.workspaceApiKey.create).toHaveBeenCalledTimes(1);
  });
  it("rejects revoked or disabled credentials", async () => {
    mock.db.workspaceApiKey.findUnique.mockResolvedValueOnce(null);
    await expect(authenticateWorkspaceKey("vwk_invalid")).rejects.toMatchObject(
      { status: 401 },
    );
    expect(
      mock.db.workspaceApiKey.findUnique.mock.calls[0][0].where,
    ).toMatchObject({
      revokedAt: null,
      membership: { user: { disabled: false } },
    });
  });
  const request = (authorization: string, native = false) =>
    new NextRequest("http://localhost:23817/api/graphql", {
      method: "POST",
      headers: {
        authorization,
        ...(native ? { "x-verk-schema": "verk" } : {}),
      },
      body: '{"query":"{ viewer { id } }"}',
    });
  it("supports raw and bearer keys with the same workspace access", async () => {
    await POST(request("vwk_key"));
    await POST(request("Bearer vwk_key"));
    expect(mock.linear).toHaveBeenCalledTimes(2);
    for (const [, scope] of mock.linear.mock.calls)
      expect(scope).toEqual({ userId: "u", workspaceId: "w", readOnly: false });
    expect((await POST(request("vwk_key", true))).status).toBe(403);
  });
  it("keeps native fallback and team keys scoped to the issuing team", async () => {
    mock.db.apiKey.findFirst.mockResolvedValue({ teamId: "t" });
    mock.authenticateRequest.mockResolvedValue({
      type: "apiKey",
      user: { id: "u" },
      team: { workspaceId: "w" },
      role: "GUEST",
    });
    await POST(request("verk_key", true));
    const [forwarded, context] = mock.native.mock.calls[0];
    expect(forwarded.headers.get("authorization")).toBe("Bearer verk_key");
    expect((await forwarded.json()).query).toContain("viewer");
    expect(await context.params).toEqual({ teamId: "t" });
    await POST(request("Bearer verk_key"));
    expect(mock.linear.mock.calls[0][1]).toMatchObject({
      teamId: "t",
      roleCap: "GUEST",
      readOnly: true,
    });
  });
});
