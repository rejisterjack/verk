import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  oAuthApp: { deleteMany: vi.fn() },
  apiKey: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
  user: { findUnique: vi.fn(async () => null) },
  team: { findUnique: vi.fn(async () => null) },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import {
  listConnectedApps,
  pruneOAuthClients,
  revokeConnectedApp,
} from "@/lib/services/oauth";

/** Account → Connected apps, and the housekeeping that keeps open registration tidy. */

beforeEach(() => {
  vi.clearAllMocks();
});

describe("a person's own connections", () => {
  it("lists the apps still able to act as them, and nothing else", async () => {
    db.apiKey.findMany.mockResolvedValue([]);

    await listConnectedApps("u1");

    expect(db.apiKey.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          createdById: "u1",
          oauthAppId: { not: null },
          revokedAt: null,
        },
      }),
    );
  });

  it("revokes only a connection of their own, ending access and refresh together", async () => {
    db.apiKey.findFirst.mockResolvedValue({
      id: "k1",
      teamId: "t2",
      createdById: "u1",
      oauthApp: { name: "Cline" },
    });

    await revokeConnectedApp("u1", "k1");

    expect(db.apiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "k1",
          createdById: "u1",
          oauthAppId: { not: null },
          revokedAt: null,
        },
      }),
    );
    expect(db.apiKey.update).toHaveBeenCalledWith({
      where: { id: "k1" },
      data: { revokedAt: expect.any(Date), refreshTokenHash: null },
    });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "oauth_token.revoked",
        teamId: "t2",
        actorId: "u1",
      }),
    });
  });

  it("answers 404 for another person's connection, as if it did not exist", async () => {
    db.apiKey.findFirst.mockResolvedValue(null);

    await expect(revokeConnectedApp("u2", "k1")).rejects.toMatchObject({
      status: 404,
    });
    expect(db.apiKey.update).not.toHaveBeenCalled();
  });
});

describe("pruneOAuthClients", () => {
  it("drops only self-registered clients that can no longer act, once idle", async () => {
    db.oAuthApp.deleteMany.mockResolvedValue({ count: 2 });

    await expect(pruneOAuthClients()).resolves.toBe(2);
    expect(db.oAuthApp.deleteMany).toHaveBeenCalledWith({
      where: {
        isDynamic: true,
        createdAt: { lt: expect.any(Date) },
        // Never approved, or not used for as long.
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: expect.any(Date) } }],
        // No connection of this client is still live.
        apiKeys: { none: { revokedAt: null } },
        codes: { none: {} },
      },
    });
  });
});
