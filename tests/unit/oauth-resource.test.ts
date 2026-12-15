import { describe, expect, it } from "vitest";

import { canonicalResource } from "@/lib/oauth";

/**
 * RFC 8707: the `resource` an MCP client asks a token for. Verk is its own
 * audience, so only this deployment's origin or one of its MCP endpoints is
 * accepted; anything else is a token for some other server and is refused.
 */

const ISSUER = "https://verk.example.com";

describe("canonicalResource", () => {
  it("accepts this deployment and its MCP endpoints, in canonical form", () => {
    expect(canonicalResource("https://verk.example.com", ISSUER)).toBe(ISSUER);
    expect(canonicalResource("https://verk.example.com/", ISSUER)).toBe(ISSUER);
    expect(canonicalResource("https://verk.example.com/api/mcp", ISSUER)).toBe(
      `${ISSUER}/api/mcp`,
    );
    expect(canonicalResource("https://verk.example.com/api/mcp/", ISSUER)).toBe(
      `${ISSUER}/api/mcp`,
    );
    expect(
      canonicalResource("https://verk.example.com/api/mcp/teams/t1", ISSUER),
    ).toBe(`${ISSUER}/api/mcp/teams/t1`);
  });

  it("answers null for nothing asked, so a client that sends no resource still works", () => {
    expect(canonicalResource(null, ISSUER)).toBeNull();
    expect(canonicalResource(undefined, ISSUER)).toBeNull();
    expect(canonicalResource("", ISSUER)).toBeNull();
  });

  it("refuses another origin, scheme or port, however close it looks", () => {
    for (const other of [
      "https://evil.example.com/api/mcp",
      "https://verk.example.com.evil.com/api/mcp",
      "http://verk.example.com/api/mcp",
      "https://verk.example.com:8443/api/mcp",
      "https://verk.example.com@evil.com/api/mcp",
    ]) {
      expect(canonicalResource(other, ISSUER), other).toBeNull();
    }
  });

  it("refuses a path that is not an MCP endpoint, and anything that is not a URL", () => {
    for (const other of [
      "https://verk.example.com/api/teams/t1/issues",
      "https://verk.example.com/api/mcpx",
      "https://verk.example.com/api/mcp-evil",
      "https://verk.example.com/admin",
      "not a url",
      "/api/mcp",
    ]) {
      expect(canonicalResource(other, ISSUER), other).toBeNull();
    }
  });

  it("refuses a fragment, which RFC 8707 forbids", () => {
    expect(
      canonicalResource("https://verk.example.com/api/mcp#x", ISSUER),
    ).toBeNull();
  });

  it("refuses everything when the issuer itself is not a URL", () => {
    expect(
      canonicalResource("https://verk.example.com/api/mcp", "nonsense"),
    ).toBeNull();
  });
});
