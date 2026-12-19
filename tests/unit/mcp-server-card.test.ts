import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { GET } from "@/app/.well-known/mcp/server-card.json/route";
import { agentManifest } from "@/lib/agent-work";
import { LLMS_CONTENT } from "@/lib/agent-docs";
import { TOOLSET_NAMES } from "@/lib/mcp/protocol";

/** What an agent can learn before it has a credential. */
describe("the MCP server card", () => {
  const request = new Request(
    "https://verk.example.com/.well-known/mcp/server-card.json",
    {
      headers: { host: "verk.example.com" },
    },
  );

  it("answers without a credential, publicly and cacheably", async () => {
    const response = GET(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("public");
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    // The body depends on the Host header, so a shared cache must key on it.
    expect(response.headers.get("vary")).toContain("Host");
  });

  it("names the endpoints on the origin the client used", async () => {
    const card = await GET(request).json();

    expect(card.transport.endpoints.teamKey).toBe(
      "https://verk.example.com/api/mcp",
    );
    expect(card.transport.preferredVersion).toBe("2026-07-28");
    expect(card.authentication.protectedResourceMetadata).toBe(
      "https://verk.example.com/.well-known/oauth-protected-resource",
    );
    // What a host needs to connect with the URL alone.
    expect(card.transport.endpoints.readOnly).toBe(
      "https://verk.example.com/api/mcp/readonly",
    );
    expect(card.authentication.dynamicClientRegistration).toBe(
      "https://verk.example.com/api/oauth/register",
    );
    expect(card.authentication.credentials[0]).toContain("OAuth");
    expect(card.authentication.scopes).toEqual(["read", "write"]);
  });

  it("lists every tool with a summary and its safety hints", async () => {
    const card = await GET(request).json();

    expect(card.toolCount).toBe(card.tools.length);
    expect(card.tools.length).toBeGreaterThan(60);
    for (const tool of card.tools) {
      expect(tool.title, tool.name).toBeTruthy();
      expect(tool.summary, tool.name).toBeTruthy();
      expect(typeof tool.readOnly, tool.name).toBe("boolean");
      expect(typeof tool.destructive, tool.name).toBe("boolean");
    }

    const byName = Object.fromEntries(
      card.tools.map((tool: { name: string }) => [tool.name, tool]),
    );

    expect(byName.list_issues).toMatchObject({
      readOnly: true,
      destructive: false,
    });
    expect(byName.bulk_update_issues).toMatchObject({
      readOnly: false,
      destructive: true,
    });
  });

  it("counts each toolset from the registry, so the numbers cannot drift", async () => {
    const card = await GET(request).json();

    for (const name of TOOLSET_NAMES) {
      expect(card.toolsets.counts[name], name).toBeGreaterThan(0);
    }
    expect(card.toolsets.counts.all).toBe(card.toolCount);
    expect(card.toolsets.counts.core).toBe(12);
    expect(card.toolsets.counts.readonly).toBeLessThan(
      card.toolsets.counts.all,
    );
  });

  it("is linked from the agent manifest and from llms.txt", () => {
    const manifest = agentManifest("https://verk.example.com");

    expect(manifest.endpoints.mcpServerCard).toBe(
      "https://verk.example.com/.well-known/mcp/server-card.json",
    );
    expect(manifest.protocol.mcp.serverCard).toBe(
      manifest.endpoints.mcpServerCard,
    );
    expect(LLMS_CONTENT).toContain("/.well-known/mcp/server-card.json");
  });
});
