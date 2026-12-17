import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  oAuthApp: { findUnique: vi.fn(), update: vi.fn() },
  oAuthCode: { findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
  apiKey: { create: vi.fn() },
  membership: { findFirst: vi.fn() },
  auditLog: { create: vi.fn(async () => ({})) },
  user: { findUnique: vi.fn(async () => null) },
  team: { findUnique: vi.fn(async () => null) },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { ACCESS_TOKEN_TTL_SECONDS, s256 } from "@/lib/oauth";
import { exchangeCode, issueCode } from "@/lib/services/oauth";
import { sha256 } from "@/lib/utils";

/**
 * From approval to token. A code is bound to the app, the redirect URI, the
 * PKCE challenge, the scope and the team; the access token it buys is an
 * ordinary API key in exactly that team and role, stored only as a hash.
 */

const LOOPBACK = "http://127.0.0.1:1456/mcp/oauth/callback";
// RFC 7636 appendix B.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("issueCode", () => {
  const approval = {
    appId: "app1",
    userId: "u1",
    teamId: "t2",
    redirectUri: LOOPBACK,
    codeChallenge: s256(VERIFIER),
    scope: "write",
  };

  it("binds the code to the team a person chose for a self-registered app", async () => {
    db.oAuthApp.findUnique.mockResolvedValue({ teamId: null });
    db.membership.findFirst.mockResolvedValue({ id: "m1" });

    const code = await issueCode(approval);
    const data = db.oAuthCode.create.mock.calls[0][0].data;

    expect(code).toMatch(/^verk_code_/);
    expect(db.membership.findFirst).toHaveBeenCalledWith({
      where: { teamId: "t2", userId: "u1" },
      select: { id: true },
    });
    expect(data).toMatchObject({
      teamId: "t2",
      appId: "app1",
      userId: "u1",
      scope: "write",
    });
    // Stored only as a hash, and it expires.
    expect(data.codeHash).not.toBe(code);
    expect(data.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("keeps a registered app on its own team, whatever the form says", async () => {
    db.oAuthApp.findUnique.mockResolvedValue({ teamId: "t1" });
    db.membership.findFirst.mockResolvedValue({ id: "m1" });

    await issueCode({ ...approval, appId: "app2", teamId: "t-other" });

    expect(db.membership.findFirst).toHaveBeenCalledWith({
      where: { teamId: "t1", userId: "u1" },
      select: { id: true },
    });
  });

  it("refuses a team the person is not in, and a request with no team", async () => {
    db.oAuthApp.findUnique.mockResolvedValue({ teamId: null });
    db.membership.findFirst.mockResolvedValue(null);

    await expect(issueCode(approval)).rejects.toMatchObject({ status: 403 });
    await expect(issueCode({ ...approval, teamId: null })).rejects.toMatchObject(
      { status: 400 },
    );
    expect(db.oAuthCode.create).not.toHaveBeenCalled();
  });
});

const dynamicApp = {
  id: "app1",
  teamId: null,
  name: "Cline",
  clientId: "verk_app_1",
  clientSecretHash: null,
  grantTypes: ["authorization_code", "refresh_token"],
};

const registeredApp = {
  ...dynamicApp,
  id: "app2",
  teamId: "t1",
  name: "Zapier",
  clientId: "verk_app_2",
  grantTypes: ["authorization_code"],
};

/** A code waiting to be redeemed, and the lookups around it. */
function pendingCode(extra: Record<string, unknown> = {}, app = dynamicApp) {
  db.oAuthApp.findUnique.mockResolvedValue(app);
  db.oAuthCode.findUnique.mockResolvedValue({
    appId: app.id,
    userId: "u1",
    redirectUri: LOOPBACK,
    codeChallenge: s256(VERIFIER),
    scope: "write",
    teamId: "t2",
    expiresAt: new Date(Date.now() + 60_000),
    ...extra,
  });
  db.oAuthCode.deleteMany.mockResolvedValue({ count: 1 });
  db.membership.findFirst.mockResolvedValue({ id: "m1" });
}

const exchange = (clientId = "verk_app_1") =>
  exchangeCode({
    clientId,
    code: "verk_code_x",
    redirectUri: LOOPBACK,
    codeVerifier: VERIFIER,
  });

describe("exchangeCode", () => {
  it("issues an expiring access token with a refresh credential, in the chosen team", async () => {
    pendingCode();

    const token = await exchange();
    const data = db.apiKey.create.mock.calls[0][0].data;

    expect(token).toMatchObject({
      token_type: "Bearer",
      expires_in: ACCESS_TOKEN_TTL_SECONDS,
      scope: "write",
      team_id: "t2",
    });
    expect(token.access_token).toMatch(/^verk_/);
    expect(token.refresh_token).toMatch(/^vkr_/);
    expect(data).toMatchObject({
      teamId: "t2",
      role: "MEMBER",
      createdById: "u1",
      oauthAppId: "app1",
    });
    // Both credentials are stored as hashes, never as sent.
    expect(data.keyHash).toBe(await sha256(token.access_token));
    expect(data.refreshTokenHash).toBe(await sha256(token.refresh_token));
    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(6 * 86_400_000);
    expect(data.refreshExpiresAt.getTime()).toBeGreaterThan(
      data.expiresAt.getTime(),
    );
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: "oauth_token.created",
        teamId: "t2",
        actorId: "u1",
      }),
    });
    // The client's idle clock restarts, so it is never pruned while in use.
    expect(db.oAuthApp.update).toHaveBeenCalledWith({
      where: { id: "app1" },
      data: { lastUsedAt: expect.any(Date) },
    });
  });

  it("gives a read-only approval a guest token", async () => {
    pendingCode({ scope: "read" });

    const token = await exchange();

    expect(token.scope).toBe("read");
    expect(db.apiKey.create.mock.calls[0][0].data.role).toBe("GUEST");
  });

  it("gives no refresh credential to a client that did not register for one", async () => {
    pendingCode({ teamId: null }, registeredApp);

    const token = await exchange("verk_app_2");
    const data = db.apiKey.create.mock.calls[0][0].data;

    expect(token).not.toHaveProperty("refresh_token");
    expect(data.refreshTokenHash).toBeUndefined();
    expect(data.refreshExpiresAt).toBeUndefined();
    expect(data.expiresAt).toBeInstanceOf(Date);
    // A code from before the team choice existed uses the app's team.
    expect(token.team_id).toBe("t1");
  });

  it("refuses a bad verifier, a foreign or spent code, and a person who left", async () => {
    pendingCode();

    await expect(
      exchangeCode({
        clientId: "verk_app_1",
        code: "verk_code_x",
        redirectUri: LOOPBACK,
        codeVerifier: `${VERIFIER.slice(0, -1)}A`,
      }),
    ).rejects.toMatchObject({ message: "invalid_grant" });

    pendingCode({ appId: "someone-else" });
    await expect(exchange()).rejects.toMatchObject({ message: "invalid_grant" });

    pendingCode();
    db.oAuthCode.deleteMany.mockResolvedValue({ count: 0 });
    await expect(exchange()).rejects.toMatchObject({ message: "invalid_grant" });

    pendingCode({ expiresAt: new Date(Date.now() - 1_000) });
    await expect(exchange()).rejects.toMatchObject({ message: "invalid_grant" });

    pendingCode();
    db.membership.findFirst.mockResolvedValue(null);
    await expect(exchange()).rejects.toMatchObject({ message: "invalid_grant" });

    expect(db.apiKey.create).not.toHaveBeenCalled();
  });

  it("refuses a client that cannot be authenticated", async () => {
    pendingCode();
    db.oAuthApp.findUnique.mockResolvedValue(null);

    await expect(exchange()).rejects.toMatchObject({ status: 401 });
  });
});
