import { describe, expect, it } from "vitest";

import {
  clientRegistrationResponse,
  normalizeClientRegistration,
} from "@/lib/oauth";

/**
 * Dynamic client registration (RFC 7591): what an MCP host sends when it registers
 * itself, checked before anything is stored. This is the step that lets a person
 * connect a host with the server URL alone.
 */

const LOOPBACK = "http://127.0.0.1:1456/mcp/oauth/callback";

function verdict(body: unknown) {
  const result = normalizeClientRegistration(body);

  return result.ok ? "accepted" : result.error;
}

describe("normalizeClientRegistration", () => {
  it("accepts what an MCP host sends, and gives the spec's defaults to the rest", () => {
    expect(normalizeClientRegistration({ redirect_uris: [LOOPBACK] })).toEqual(
      {
        ok: true,
        client: {
          name: "MCP client",
          redirectUris: [LOOPBACK],
          grantTypes: ["authorization_code", "refresh_token"],
          responseTypes: ["code"],
          tokenEndpointAuthMethod: "none",
        },
      },
    );
  });

  it("accepts the payload a desktop host registers with", () => {
    const result = normalizeClientRegistration({
      client_name: "Cline",
      redirect_uris: [LOOPBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    });

    expect(result.ok && result.client.name).toBe("Cline");
  });

  it("accepts a secret-bearing client, a private scheme, and drops duplicate URIs", () => {
    const result = normalizeClientRegistration({
      client_name: " Gateway ",
      redirect_uris: [
        "cursor://anysphere.callback/cb",
        "https://gw.example.com/cb",
        "https://gw.example.com/cb",
      ],
      token_endpoint_auth_method: "client_secret_basic",
    });

    expect(result.ok && result.client).toMatchObject({
      name: "Gateway",
      tokenEndpointAuthMethod: "client_secret_basic",
    });
    expect(result.ok && result.client.redirectUris).toEqual([
      "cursor://anysphere.callback/cb",
      "https://gw.example.com/cb",
    ]);
  });

  it("lets a client that only wants the code grant have exactly that", () => {
    const result = normalizeClientRegistration({
      redirect_uris: [LOOPBACK],
      grant_types: ["authorization_code"],
    });

    expect(result.ok && result.client.grantTypes).toEqual([
      "authorization_code",
    ]);
  });

  it("refuses what this server cannot honour, naming the RFC 7591 reason", () => {
    expect(verdict("a string")).toBe("invalid_client_metadata");
    expect(verdict({})).toBe("invalid_client_metadata"); // redirect_uris is required
    expect(verdict({ redirect_uris: [] })).toBe("invalid_redirect_uri");
    expect(verdict({ redirect_uris: "https://x.example.com/cb" })).toBe(
      "invalid_redirect_uri",
    );
    expect(verdict({ redirect_uris: ["http://evil.example.com/cb"] })).toBe(
      "invalid_redirect_uri",
    );
    expect(verdict({ redirect_uris: ["https://x.example.com/cb#f"] })).toBe(
      "invalid_redirect_uri",
    );
    expect(
      verdict({
        redirect_uris: Array.from(
          { length: 11 },
          (_, index) => `https://x.example.com/cb${index}`,
        ),
      }),
    ).toBe("invalid_redirect_uri");
    expect(
      verdict({
        redirect_uris: [LOOPBACK],
        grant_types: ["authorization_code", "implicit"],
      }),
    ).toBe("invalid_client_metadata");
    expect(verdict({ redirect_uris: [LOOPBACK], grant_types: [] })).toBe(
      "invalid_client_metadata",
    );
    expect(
      verdict({ redirect_uris: [LOOPBACK], response_types: ["token"] }),
    ).toBe("invalid_client_metadata");
    expect(
      verdict({
        redirect_uris: [LOOPBACK],
        token_endpoint_auth_method: "client_secret_jwt",
      }),
    ).toBe("invalid_client_metadata");
  });

  it("caps a long name at eighty characters", () => {
    const result = normalizeClientRegistration({
      client_name: "x".repeat(200),
      redirect_uris: [LOOPBACK],
    });

    expect(result.ok && result.client.name).toHaveLength(80);
  });
});

describe("the registration response", () => {
  const client = {
    clientId: "verk_app_1",
    name: "Cline",
    redirectUris: [LOOPBACK],
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    tokenEndpointAuthMethod: "none",
    createdAt: new Date("2026-12-17T14:55:27Z"),
  };

  it("carries what a client checks: its id, its own redirect URIs and grants", () => {
    const body = clientRegistrationResponse(client, null);

    expect(body).toMatchObject({
      client_id: "verk_app_1",
      redirect_uris: [LOOPBACK],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_name: "Cline",
      client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    });
    expect(body).not.toHaveProperty("client_secret");
  });

  it("shows a confidential client its secret once, and that it does not expire", () => {
    expect(
      clientRegistrationResponse(
        { ...client, tokenEndpointAuthMethod: "client_secret_basic" },
        "verk_secret_x",
      ),
    ).toMatchObject({
      client_secret: "verk_secret_x",
      client_secret_expires_at: 0,
      token_endpoint_auth_method: "client_secret_basic",
    });
  });
});
