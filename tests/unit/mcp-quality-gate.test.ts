import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { createVerkMcpServer } from "@/lib/mcp/server";
import { OPEN_OUTPUT, OUTPUT_SCHEMAS } from "@/lib/mcp/output-schemas";

/**
 * The quality gate for the agent surface. Every tool must be discoverable
 * (title, when-to-use description), safe to batch or to ask about (annotations),
 * and plannable (an output schema), and the whole list must stay affordable in
 * a model's context. A new tool that skips any of this fails here, not in
 * review.
 */

async function listTools() {
  const server = createVerkMcpServer({
    teamId: "t1",
    userId: "u1",
    role: "ADMIN",
  });
  const client = new Client({ name: "quality-gate", version: "0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return (await client.listTools()).tools;
}

describe("the agent surface quality gate", () => {
  it("gives every tool a title, annotations and an output schema", async () => {
    const tools = await listTools();

    expect(tools.length).toBeGreaterThan(60);

    for (const tool of tools) {
      expect(tool.title, `${tool.name} title`).toBeTruthy();
      expect(tool.annotations, `${tool.name} annotations`).toMatchObject({
        readOnlyHint: expect.any(Boolean),
        destructiveHint: expect.any(Boolean),
        idempotentHint: expect.any(Boolean),
      });
      expect(tool.outputSchema, `${tool.name} outputSchema`).toMatchObject({
        type: "object",
      });
    }
  });

  it("never marks a tool read-only and destructive at once", async () => {
    for (const tool of await listTools()) {
      const hints = tool.annotations ?? {};

      expect(
        hints.readOnlyHint === true && hints.destructiveHint === true,
        tool.name,
      ).toBe(false);
    }
  });

  it("declares a specific shape for every tool, not the open fallback", async () => {
    const server = createVerkMcpServer({
      teamId: "t1",
      userId: "u1",
      role: "ADMIN",
    });
    const { registryOf } = await import("@/lib/mcp/server");
    const onFallback: string[] = [];

    for (const tool of registryOf(server).tools.values()) {
      if (tool.config.outputSchema === OPEN_OUTPUT) onFallback.push(tool.name);
    }

    // A new tool lands here until it says what it returns.
    expect(onFallback).toEqual([]);
  });

  it("names no schema for a tool that does not exist", async () => {
    const server = createVerkMcpServer({
      teamId: "t1",
      userId: "u1",
      role: "ADMIN",
    });
    const { registryOf } = await import("@/lib/mcp/server");
    const known = new Set(registryOf(server).tools.keys());
    const stale = Object.keys(OUTPUT_SCHEMAS).filter(
      (name) => !known.has(name),
    );

    // A renamed or removed tool must not leave a schema behind to mislead a host.
    expect(stale).toEqual([]);
  });

  it("keeps tools/list affordable, and reports what it costs", async () => {
    const tools = await listTools();
    const total = JSON.stringify(tools).length;
    const outputs = tools.reduce(
      (sum, tool) => sum + JSON.stringify(tool.outputSchema ?? {}).length,
      0,
    );

    // Roughly four characters a token. Printed so a regression is visible.
    console.info(
      `tools/list: ${tools.length} tools, ${total} chars (~${Math.round(total / 4)} tokens), ${outputs} chars of output schemas`,
    );

    // Output schemas are a third of the list at most: past that they cost more
    // context than the planning they allow is worth.
    expect(outputs / total).toBeLessThan(0.34);
  });
});
