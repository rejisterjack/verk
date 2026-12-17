import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { protectedResourceResponse } from "@/lib/mcp/metadata-routes";
import {
  authorizationServerMetadata,
  MCP_READONLY_RESOURCE_PATH,
  protectedResourceMetadata,
  wwwAuthenticate,
} from "@/lib/mcp/oauth-metadata";

/**
 * The documents an MCP client reads before it can sign a person in. They are
 * what make the connection a matter of pasting a URL: the challenge names the
 * protected-resource document, that names the authorization server, and the
 * server's document offers registration, refresh and revocation.
 */

const ORIGIN = "https://verk.example.com";

beforeEach(() => {
  vi.stubEnv("AUTH_URL", ORIGIN);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("authorization server metadata (RFC 8414)", () => {
  const metadata = authorizationServerMetadata(ORIGIN);

  it("lets a client register itself, refresh and revoke, all on this origin", () => {
    expect(metadata).toMatchObject({
      issuer: ORIGIN,
      authorization_endpoint: `${ORIGIN}/oauth/authorize`,
      token_endpoint: `${ORIGIN}/api/oauth/token`,
      registration_endpoint: `${ORIGIN}/api/oauth/register`,
      revocation_endpoint: `${ORIGIN}/api/oauth/revoke`,
    });
  });

  it("offers what MCP hosts rely on: code with PKCE, refresh, public clients", () => {
    expect(metadata.grant_types_supported).toEqual([
      "authorization_code",
      "refresh_token",
    ]);
    expect(metadata.response_types_supported).toEqual(["code"]);
    expect(metadata.code_challenge_methods_supported).toEqual(["S256"]);
    expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
    expect(metadata.scopes_supported).toEqual(["read", "write"]);
  });
});

describe("protected resource metadata (RFC 9728)", () => {
  it("names the resource and the authorization server that issues for it", () => {
    expect(protectedResourceMetadata(ORIGIN)).toMatchObject({
      resource: `${ORIGIN}/api/mcp`,
      authorization_servers: [ORIGIN],
      bearer_methods_supported: ["header"],
      scopes_supported: ["read", "write"],
    });
  });

  it("offers read alone on the read-only endpoint, at its path-aware URL", async () => {
    const response = protectedResourceResponse(
      new Request(
        `${ORIGIN}/.well-known/oauth-protected-resource/api/mcp/readonly`,
        { headers: { host: "verk.example.com" } },
      ),
      MCP_READONLY_RESOURCE_PATH,
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(body).toMatchObject({
      resource: `${ORIGIN}/api/mcp/readonly`,
      scopes_supported: ["read"],
    });
  });
});

describe("the WWW-Authenticate challenge", () => {
  const METADATA = `${ORIGIN}/.well-known/oauth-protected-resource`;

  it("offers both scopes by default: a client asks for them, the person chooses", () => {
    expect(wwwAuthenticate(ORIGIN)).toBe(
      `Bearer resource_metadata="${METADATA}", scope="read write"`,
    );
  });

  it("narrows to read on the read-only endpoint, and names the error", () => {
    expect(
      wwwAuthenticate(ORIGIN, {
        scope: "read",
        error: "invalid_token",
        description: 'expired "today"',
      }),
    ).toBe(
      `Bearer resource_metadata="${METADATA}", scope="read", error="invalid_token", error_description="expired 'today'"`,
    );
  });
});
