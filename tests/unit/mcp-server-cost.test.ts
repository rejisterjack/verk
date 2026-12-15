import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { createVerkMcpServer } from "@/lib/mcp/server";
import { handleModern } from "@/lib/mcp/modern";
import { registryOf } from "@/lib/mcp/server";
import { META, MODERN_PROTOCOL_VERSION } from "@/lib/mcp/protocol";

/**
 * What one request costs before any tool runs: the server is built per request
 * (73 registrations), then `tools/list` is answered. Printed so a regression
 * shows; the bounds are loose enough for a slow CI machine.
 */
describe("the per-request cost of the MCP surface", () => {
  it("builds the server and answers tools/list quickly", async () => {
    const ctx = { teamId: "t1", userId: "u1", role: "ADMIN" as const };

    createVerkMcpServer(ctx); // warm the module graph

    const runs = 20;
    const start = performance.now();

    for (let i = 0; i < runs; i++) createVerkMcpServer(ctx);

    const build = (performance.now() - start) / runs;
    const server = createVerkMcpServer(ctx);
    const headers = new Headers({
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN_PROTOCOL_VERSION,
      "mcp-method": "tools/list",
    });
    const message = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {
        _meta: {
          [META.protocolVersion]: MODERN_PROTOCOL_VERSION,
          [META.clientCapabilities]: {},
        },
      },
    };
    const first = performance.now();

    await handleModern({
      message,
      headers,
      registry: registryOf(server),
      listKey: "cost",
    });

    const cold = performance.now() - first;
    const warmStart = performance.now();

    for (let i = 0; i < runs; i++) {
      await handleModern({
        message,
        headers,
        registry: registryOf(server),
        listKey: "cost",
      });
    }

    const warm = (performance.now() - warmStart) / runs;

    console.info(
      `createVerkMcpServer ${build.toFixed(2)} ms, tools/list cold ${cold.toFixed(2)} ms, warm ${warm.toFixed(2)} ms`,
    );

    expect(build).toBeLessThan(250);
    expect(warm).toBeLessThan(cold + 5);
  });
});
