import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  oAuthApp: { findUnique: vi.fn() },
  apiKey: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
  user: { findUnique: vi.fn(async () => null) },
  team: { findUnique: vi.fn(async () => null) },
  membership: { findUnique: vi.fn(async () => ({ role: "MEMBER", guestProjectIds: [], user: { disabled: false } })) },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { ACCESS_TOKEN_TTL_SECONDS } from "@/lib/oauth";
import { refreshAccessToken, revokeToken } from "@/lib/services/oauth";
import { sha256 } from "@/lib/utils";

/**
 * What happens to a connection after the person approved it. One API-key row
 * stands for the whole connection, so a refresh rewrites it in place and a
 * revocation ends access and refresh together.
 */

const DAY = 86_400_000;

const app = {
  id: "app1",
  name: "Cline",
  clientId: "verk_app_1",
  clientSecretHash: null,
  grantTypes: ["authorization_code", "refresh_token"],
};

const grant = (extra: Record<string, unknown> = {}) => ({
  id: "k1",
  teamId: "t2",
  role: "MEMBER",
  oauthAppId: "app1",
  createdById: "u1",
  refreshTokenHash: "hash-of-old-refresh",
  refreshExpiresAt: new Date(Date.now() + 10 * DAY),
  revokedAt: null,
  ...extra,
});

const REFRESH = "vkr_old";

function liveGrant(row: Record<string, unknown> = {}, client = app) {
  db.oAuthApp.findUnique.mockResolvedValue(client);
  db.apiKey.findFirst.mockResolvedValue(grant(row));
  db.apiKey.updateMany.mockResolvedValue({ count: 1 });
}

const refresh = () =>
  refreshAccessToken({ clientId: "verk_app_1", refreshToken: REFRESH });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("refreshAccessToken", () => {
  it("rotates both credentials in place and restarts the window", async () => {
    liveGrant();

    const token = await refresh();
    const [args] = db.apiKey.updateMany.mock.calls[0];

    expect(token).toMatchObject({
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: "write",
      team_id: "t2",
    });
    expect(token.access_token).toMatch(/^verk_/);
    expect(token.refresh_token).toMatch(/^vkr_/);
    expect(token.refresh_token).not.toBe(REFRESH);
    // Compare-and-set on the very credential presented: one refresh per credential.
    expect(args.where).toEqual({
      id: "k1",
      refreshTokenHash: "hash-of-old-refresh",
      revokedAt: null,
    });
    expect(args.data).toMatchObject({ role: "MEMBER" });
    expect(args.data.keyHash).toBe(await sha256(token.access_token));
    expect(args.data.refreshTokenHash).not.toBe(token.refresh_token);
    expect(args.data.refreshExpiresAt.getTime() - Date.now()).toBeGreaterThan(
      29 * DAY,
    );
  });

  it("looks the refresh credential up among live connections only", async () => {
    liveGrant();

    await refresh();

    expect(db.apiKey.findFirst).toHaveBeenCalledWith({
      where: { refreshTokenHash: await sha256(REFRESH), revokedAt: null },
    });
  });

  it("lets a client narrow to read, never widen", async () => {
    liveGrant();

    const narrowed = await refreshAccessToken({
      clientId: "verk_app_1",
      refreshToken: REFRESH,
      scope: "read",
    });

    expect(narrowed.scope).toBe("read");
    expect(db.apiKey.updateMany.mock.calls[0][0].data.role).toBe("GUEST");

    liveGrant({ role: "GUEST" });

    await expect(
      refreshAccessToken({
        clientId: "verk_app_1",
        refreshToken: REFRESH,
        scope: "write",
      }),
    ).rejects.toMatchObject({ message: "invalid_scope" });
  });

  it("lets only one of two racing refreshes through", async () => {
    liveGrant();
    db.apiKey.updateMany.mockResolvedValue({ count: 0 });

    await expect(refresh()).rejects.toMatchObject({ message: "invalid_grant" });
  });

  it("refuses an unknown, expired or foreign credential, and an unregistered grant", async () => {
    liveGrant();
    db.apiKey.findFirst.mockResolvedValue(null);
    await expect(refresh()).rejects.toMatchObject({ message: "invalid_grant" });

    liveGrant({ refreshExpiresAt: new Date(Date.now() - 1_000) });
    await expect(refresh()).rejects.toMatchObject({ message: "invalid_grant" });

    liveGrant({ oauthAppId: "another-app" });
    await expect(refresh()).rejects.toMatchObject({ message: "invalid_grant" });

    liveGrant({}, { ...app, grantTypes: ["authorization_code"] });
    await expect(refresh()).rejects.toMatchObject({
      message: "unauthorized_client",
    });

    liveGrant();
    db.oAuthApp.findUnique.mockResolvedValue(null);
    await expect(refresh()).rejects.toMatchObject({
      message: "invalid_client",
      status: 401,
    });

    expect(db.apiKey.updateMany).not.toHaveBeenCalled();
  });
});

describe("revokeToken", () => {
  it("ends the whole connection, by access token or by refresh token", async () => {
    liveGrant();

    await revokeToken({ clientId: "verk_app_1", token: "verk_access" });

    expect(db.apiKey.findFirst).toHaveBeenNthCalledWith(1, {
      where: { keyHash: await sha256("verk_access"), oauthAppId: "app1" },
    });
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

    vi.clearAllMocks();
    liveGrant();

    await revokeToken({
      clientId: "verk_app_1",
      token: "vkr_refresh",
      tokenTypeHint: "refresh_token",
    });

    // The hint only picks which lookup runs first.
    expect(db.apiKey.findFirst).toHaveBeenNthCalledWith(1, {
      where: {
        refreshTokenHash: await sha256("vkr_refresh"),
        oauthAppId: "app1",
      },
    });
    expect(db.apiKey.update).toHaveBeenCalledTimes(1);
  });

  it("says nothing and does nothing for a token it does not hold or already revoked", async () => {
    liveGrant();
    db.apiKey.findFirst.mockResolvedValue(null);

    await expect(
      revokeToken({ clientId: "verk_app_1", token: "verk_nope" }),
    ).resolves.toBeUndefined();

    liveGrant({ revokedAt: new Date() });

    await expect(
      revokeToken({ clientId: "verk_app_1", token: "verk_access" }),
    ).resolves.toBeUndefined();
    expect(db.apiKey.update).not.toHaveBeenCalled();
  });

  it("refuses a client that cannot be authenticated", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(null);

    await expect(
      revokeToken({ clientId: "verk_app_nope", token: "verk_access" }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
