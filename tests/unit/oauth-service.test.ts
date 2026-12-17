import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  oAuthApp: { findUnique: vi.fn(), create: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { s256 } from "@/lib/oauth";
import {
  authenticateClient,
  getAuthorizeRequest,
  registerDynamicClient,
} from "@/lib/services/oauth";
import { sha256 } from "@/lib/utils";

/**
 * The OAuth server's front door: an MCP host registers itself, is authenticated
 * at the token endpoint, and has its consent request checked. These are what let
 * a person connect a host with the server URL alone.
 */

const LOOPBACK = "http://127.0.0.1:1456/mcp/oauth/callback";
// RFC 7636 appendix B.
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

const dynamicApp = {
  id: "app1",
  teamId: null,
  isDynamic: true,
  name: "Cline",
  clientId: "verk_app_1",
  clientSecretHash: null,
  redirectUris: [LOOPBACK],
  grantTypes: ["authorization_code", "refresh_token"],
  tokenEndpointAuthMethod: "none",
};

const registeredApp = {
  ...dynamicApp,
  id: "app2",
  teamId: "t1",
  isDynamic: false,
  name: "Zapier",
  clientId: "verk_app_2",
  clientSecretHash: "hash-of-secret",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("registerDynamicClient", () => {
  it("creates a team-less client and answers its metadata", async () => {
    db.oAuthApp.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: "app1",
      createdAt: new Date(0),
    }));

    const body = await registerDynamicClient({
      client_name: "Cline",
      redirect_uris: [LOOPBACK],
    });

    expect(db.oAuthApp.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        teamId: null,
        isDynamic: true,
        name: "Cline",
        grantTypes: ["authorization_code", "refresh_token"],
        tokenEndpointAuthMethod: "none",
        clientSecretHash: null,
      }),
    });
    expect(body).toMatchObject({
      client_id: expect.stringMatching(/^verk_app_/),
      client_id_issued_at: 0,
      redirect_uris: [LOOPBACK],
    });
    expect(body).not.toHaveProperty("client_secret");
  });

  it("gives a confidential client its secret once, and stores only the hash", async () => {
    db.oAuthApp.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: "app1",
      createdAt: new Date(0),
    }));

    const body = await registerDynamicClient({
      redirect_uris: ["https://gw.example.com/cb"],
      token_endpoint_auth_method: "client_secret_post",
    });
    const stored = db.oAuthApp.create.mock.calls[0][0].data;

    expect(body.client_secret).toMatch(/^verk_secret_/);
    expect(stored.clientSecretHash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.clientSecretHash).not.toBe(body.client_secret);
    expect(stored.tokenEndpointAuthMethod).toBe("client_secret_post");
  });

  it("refuses what it cannot honour before storing anything", async () => {
    await expect(
      registerDynamicClient({
        redirect_uris: ["http://evil.example.com/cb"],
      }),
    ).rejects.toMatchObject({ code: "invalid_redirect_uri", status: 400 });
    await expect(registerDynamicClient({})).rejects.toMatchObject({
      code: "invalid_client_metadata",
    });
    expect(db.oAuthApp.create).not.toHaveBeenCalled();
  });
});

describe("authenticateClient", () => {
  it("takes a public client on its id alone", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(dynamicApp);

    await expect(
      authenticateClient({ clientId: "verk_app_1" }),
    ).resolves.toMatchObject({ id: "app1" });
  });

  it("gives an unknown id and a wrong secret the same answer", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(registeredApp);

    await expect(
      authenticateClient({ clientId: "verk_app_2", clientSecret: "wrong" }),
    ).rejects.toMatchObject({ message: "invalid_client", status: 401 });
    await expect(
      authenticateClient({ clientId: "verk_app_2" }),
    ).rejects.toMatchObject({ message: "invalid_client", status: 401 });

    db.oAuthApp.findUnique.mockResolvedValue(null);

    await expect(
      authenticateClient({ clientId: "verk_app_nope" }),
    ).rejects.toMatchObject({ message: "invalid_client", status: 401 });
  });

  it("accepts the right secret of a confidential client", async () => {
    db.oAuthApp.findUnique.mockResolvedValue({
      ...registeredApp,
      clientSecretHash: await sha256("right"),
    });

    await expect(
      authenticateClient({ clientId: "verk_app_2", clientSecret: "right" }),
    ).resolves.toMatchObject({ id: "app2" });
  });
});

describe("getAuthorizeRequest", () => {
  const base = {
    clientId: "verk_app_1",
    redirectUri: LOOPBACK,
    codeChallenge: s256(VERIFIER),
    codeChallengeMethod: "S256",
  };

  it("accepts a registered redirect, and a loopback one on another port", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(dynamicApp);

    await expect(getAuthorizeRequest(base)).resolves.toMatchObject({
      id: "app1",
    });
    await expect(
      getAuthorizeRequest({
        ...base,
        redirectUri: "http://127.0.0.1:51234/mcp/oauth/callback",
      }),
    ).resolves.toMatchObject({ id: "app1" });
  });

  it("refuses an unregistered redirect, another method and a malformed challenge", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(dynamicApp);

    await expect(
      getAuthorizeRequest({
        ...base,
        redirectUri: "https://evil.example.com/cb",
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      getAuthorizeRequest({ ...base, codeChallengeMethod: "plain" }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      getAuthorizeRequest({ ...base, codeChallenge: "too-short" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("refuses an app that does not exist, without saying which part was wrong", async () => {
    db.oAuthApp.findUnique.mockResolvedValue(null);

    await expect(getAuthorizeRequest(base)).rejects.toMatchObject({
      message: "Unknown app or redirect URI",
      status: 400,
    });
  });
});
