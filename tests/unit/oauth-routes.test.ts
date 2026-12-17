import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const oauth = vi.hoisted(() => ({
  exchangeCode: vi.fn(),
  refreshAccessToken: vi.fn(),
  registerDynamicClient: vi.fn(),
  revokeToken: vi.fn(),
}));
const budgets = vi.hoisted(() => ({
  rateLimitShared: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/oauth", () => oauth);
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  rateLimitShared: budgets.rateLimitShared,
}));

import { POST as register } from "@/app/api/oauth/register/route";
import { POST as revoke } from "@/app/api/oauth/revoke/route";
import { POST as token } from "@/app/api/oauth/token/route";
import { AuthError } from "@/lib/errors";

/**
 * The three OAuth endpoints as HTTP: what they read out of a request, how they
 * answer a client that sends the wrong thing, and that nothing they return is
 * ever cached. The rules themselves are tested in the service suites.
 */

const ORIGIN = "http://localhost:23817";

function post(
  path: string,
  body: string | Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const json = typeof body !== "string";

  return new NextRequest(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      host: "localhost:23817",
      "content-type": json
        ? "application/json"
        : "application/x-www-form-urlencoded",
      ...headers,
    },
    body: json ? JSON.stringify(body) : body,
  });
}

const basic = (id: string, secret: string) =>
  `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_URL", ORIGIN);
  budgets.rateLimitShared.mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/oauth/token", () => {
  it("refuses a grant it does not serve, and a request with no client", async () => {
    const grant = await token(
      post("/api/oauth/token", "grant_type=client_credentials"),
    );

    expect(grant.status).toBe(400);
    expect(await grant.json()).toEqual({ error: "unsupported_grant_type" });

    const anonymous = await token(
      post("/api/oauth/token", "grant_type=refresh_token&refresh_token=x"),
    );

    expect(anonymous.status).toBe(400);
    expect(await anonymous.json()).toMatchObject({ error: "invalid_request" });
    expect(oauth.refreshAccessToken).not.toHaveBeenCalled();
  });

  it("exchanges a code with the form's credentials, and echoes the resource", async () => {
    oauth.exchangeCode.mockResolvedValue({
      access_token: "verk_a",
      token_type: "Bearer",
      expires_in: 604_800,
      refresh_token: "vkr_r",
      scope: "write",
      team_id: "t1",
    });

    const response = await token(
      post(
        "/api/oauth/token",
        "grant_type=authorization_code&client_id=c1&client_secret=s3&code=x&redirect_uri=http%3A%2F%2F127.0.0.1%3A1456%2Fcb&code_verifier=v&resource=http%3A%2F%2Flocalhost%3A23817%2Fapi%2Fmcp",
      ),
    );

    expect(oauth.exchangeCode).toHaveBeenCalledWith({
      clientId: "c1",
      clientSecret: "s3",
      code: "x",
      redirectUri: "http://127.0.0.1:1456/cb",
      codeVerifier: "v",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      access_token: "verk_a",
      refresh_token: "vkr_r",
      expires_in: 604_800,
      resource: `${ORIGIN}/api/mcp`,
    });
  });

  it("reads a confidential client's credentials from a Basic header", async () => {
    oauth.exchangeCode.mockResolvedValue({ access_token: "verk_a" });

    await token(
      post(
        "/api/oauth/token",
        "grant_type=authorization_code&code=x&redirect_uri=r&code_verifier=v",
        { authorization: basic("c1", "s3") },
      ),
    );

    expect(oauth.exchangeCode).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "c1", clientSecret: "s3" }),
    );
  });

  it("refuses a token for some other server", async () => {
    const response = await token(
      post(
        "/api/oauth/token",
        "grant_type=authorization_code&client_id=c1&code=x&redirect_uri=r&code_verifier=v&resource=https%3A%2F%2Fevil.example.com%2Fmcp",
      ),
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_target" });
    expect(oauth.exchangeCode).not.toHaveBeenCalled();
  });
});

describe("POST /api/oauth/token: refresh", () => {
  const REFRESH = "grant_type=refresh_token&client_id=c1&refresh_token=vkr_r";

  it("refreshes with the credential and a scope it can parse", async () => {
    oauth.refreshAccessToken.mockResolvedValue({ access_token: "verk_b" });

    const response = await token(post("/api/oauth/token", `${REFRESH}&scope=read%20write`));

    expect(oauth.refreshAccessToken).toHaveBeenCalledWith({
      clientId: "c1",
      clientSecret: undefined,
      refreshToken: "vkr_r",
      scope: "write",
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("refuses a scope it does not issue, before touching the credential", async () => {
    const response = await token(post("/api/oauth/token", `${REFRESH}&scope=admin`));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_scope" });
    expect(oauth.refreshAccessToken).not.toHaveBeenCalled();
  });

  it("answers a client that cannot be authenticated with 401, and nothing cached", async () => {
    oauth.refreshAccessToken.mockRejectedValue(
      new AuthError("invalid_client", "UNAUTHORIZED", 401),
    );

    const response = await token(post("/api/oauth/token", REFRESH));

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ error: "invalid_client" });
  });

  it("keeps a server failure out of the response", async () => {
    oauth.refreshAccessToken.mockRejectedValue(new Error("db down"));

    const response = await token(post("/api/oauth/token", REFRESH));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "server_error" });
  });

  it("slows an address down when it asks too often", async () => {
    budgets.rateLimitShared.mockResolvedValue({ ok: false });

    const response = await token(post("/api/oauth/token", "grant_type=x"));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "slow_down" });
  });
});

describe("POST /api/oauth/register", () => {
  it("answers 201 with the client a host registered, from its JSON body", async () => {
    oauth.registerDynamicClient.mockResolvedValue({
      client_id: "verk_app_1",
      redirect_uris: ["http://127.0.0.1:1456/cb"],
    });

    const response = await register(
      post("/api/oauth/register", {
        client_name: "Cline",
        redirect_uris: ["http://127.0.0.1:1456/cb"],
      }),
    );

    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ client_id: "verk_app_1" });
    expect(oauth.registerDynamicClient).toHaveBeenCalledWith(
      { client_name: "Cline", redirect_uris: ["http://127.0.0.1:1456/cb"] },
      expect.objectContaining({ ip: "local" }),
    );
  });

  it("refuses a body that is not JSON, and maps the RFC 7591 reasons", async () => {
    const notJson = await register(
      post("/api/oauth/register", "{not json", {
        "content-type": "application/json",
      }),
    );

    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toMatchObject({
      error: "invalid_client_metadata",
    });

    oauth.registerDynamicClient.mockRejectedValue(
      new AuthError("Redirect URIs must be https", "invalid_redirect_uri", 400),
    );

    const refused = await register(post("/api/oauth/register", {}));

    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({
      error: "invalid_redirect_uri",
      error_description: "Redirect URIs must be https",
    });
  });

  it("slows an address down when it registers too often", async () => {
    budgets.rateLimitShared.mockResolvedValue({ ok: false });

    const response = await register(post("/api/oauth/register", {}));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "slow_down" });
  });
});

describe("POST /api/oauth/revoke", () => {
  it("revokes with the client's credentials from the form, and says nothing else", async () => {
    const response = await revoke(
      post(
        "/api/oauth/revoke",
        "token=verk_a&token_type_hint=access_token&client_id=c1&client_secret=s3",
      ),
    );

    expect(oauth.revokeToken).toHaveBeenCalledWith({
      clientId: "c1",
      clientSecret: "s3",
      token: "verk_a",
      tokenTypeHint: "access_token",
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("reads the client's credentials from a Basic header too", async () => {
    await revoke(
      post("/api/oauth/revoke", "token=vkr_r", {
        authorization: basic("c1", "s3"),
      }),
    );

    expect(oauth.revokeToken).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "c1", clientSecret: "s3", token: "vkr_r", tokenTypeHint: null }),
    );
  });

  it("refuses a request with no token, and a client it cannot authenticate", async () => {
    const incomplete = await revoke(post("/api/oauth/revoke", "client_id=c1"));

    expect(incomplete.status).toBe(400);
    expect(await incomplete.json()).toMatchObject({ error: "invalid_request" });

    oauth.revokeToken.mockRejectedValue(
      new AuthError("invalid_client", "UNAUTHORIZED", 401),
    );

    const response = await revoke(post("/api/oauth/revoke", "token=x&client_id=c1"));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "invalid_client" });
  });
});
