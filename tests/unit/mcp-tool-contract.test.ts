import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { AuthError } from "@/lib/errors";
import { createVerkMcpServer } from "@/lib/mcp/server";
import {
  annotationsFor,
  codeFromMessage,
  withToolStandards,
} from "@/lib/mcp/verk-tool";

/** Connects a real client, so these tests see exactly what a host receives. */
async function connectTo(server: McpServer) {
  const client = new Client({ name: "contract-test", version: "0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();

  await Promise.all([
    server.connect(serverSide),
    client.connect(clientSide),
  ]);

  return client;
}

function textOf(result: { content: unknown }) {
  const part = (result.content as { type: string; text?: string }[]).find(
    (item) => item.type === "text",
  );

  return part?.text ?? "";
}

/** A small server whose tools return each shape the standards layer handles. */
function standardsServer() {
  const server = withToolStandards(new McpServer({ name: "t", version: "0" }));
  const schema = { inputSchema: {} };

  server.registerTool("echo", { description: "echo", ...schema }, async () => ({
    content: [
      {
        type: "text" as const,
        text: '{\n  "issues": [{ "id": "a1" }],\n  "total": 1\n}',
      },
    ],
  }));
  server.registerTool("list_things", { description: "list", ...schema }, async () => ({
    content: [{ type: "text" as const, text: '[{"id":"x"}]' }],
  }));
  server.registerTool("refused", { description: "refuse", ...schema }, async () => {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  });
  server.registerTool("crashed", { description: "crash", ...schema }, async () => {
    throw new Error("connection refused by the database");
  });
  server.registerTool("reported", { description: "report", ...schema }, async () => ({
    content: [{ type: "text" as const, text: "Issue not found" }],
    isError: true,
  }));

  return server;
}

describe("MCP tool standards", () => {
  it("returns compact JSON and the same object as structured content", async () => {
    const client = await connectTo(standardsServer());

    const result = await client.callTool({ name: "echo", arguments: {} });

    expect(textOf(result)).toBe('{"issues":[{"id":"a1"}],"total":1}');
    expect(result.structuredContent).toEqual({
      issues: [{ id: "a1" }],
      total: 1,
    });
    // The protocol only allows an object there, so an array stays text-only.
    const list = await client.callTool({ name: "list_things", arguments: {} });

    expect(textOf(list)).toBe('[{"id":"x"}]');
    expect(list.structuredContent).toBeUndefined();
  });

  it("stamps every response with a request id", async () => {
    const client = await connectTo(standardsServer());

    const ok = await client.callTool({ name: "echo", arguments: {} });
    const failed = await client.callTool({ name: "refused", arguments: {} });

    expect(typeof ok._meta?.requestId).toBe("string");
    expect(typeof failed._meta?.requestId).toBe("string");
  });

  it("turns anything a tool throws into the one failure shape", async () => {
    const client = await connectTo(standardsServer());

    const refused = await client.callTool({ name: "refused", arguments: {} });
    const crashed = await client.callTool({ name: "crashed", arguments: {} });
    const reported = await client.callTool({ name: "reported", arguments: {} });

    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toEqual({
      error: { code: "NOT_FOUND", message: "Issue not found", retryable: false },
    });
    expect(JSON.parse(textOf(refused))).toEqual(refused.structuredContent);
    // No code came with this one: the message decides, and it reads as transient.
    expect(crashed.structuredContent).toEqual({
      error: {
        code: "UNAVAILABLE",
        message: "connection refused by the database",
        retryable: true,
      },
    });
    // A tool that reported plain text keeps its words and gains a code.
    expect(reported.structuredContent).toEqual({
      error: { code: "NOT_FOUND", message: "Issue not found", retryable: false },
    });
  });

  it("annotates every tool of the real server", async () => {
    const client = await connectTo(
      createVerkMcpServer({ teamId: "t1", userId: "u1", role: "ADMIN" }),
    );
    const { tools } = await client.listTools();

    expect(tools.length).toBeGreaterThan(40);

    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(tool.description?.trim()).not.toBe("");
      expect(tool.annotations, tool.name).toMatchObject({
        readOnlyHint: expect.any(Boolean),
        destructiveHint: expect.any(Boolean),
        idempotentHint: expect.any(Boolean),
      });
    }

    const byName = new Map(tools.map((tool) => [tool.name, tool.annotations]));

    for (const name of [
      "list_issues",
      "get_issue",
      "search",
      "find_similar_issues",
      "list_labels",
    ]) {
      expect(byName.get(name), name).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
    }

    expect(byName.get("create_issue")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
    });
    expect(byName.get("delete_comment")).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
    });
    expect(byName.get("archive_issue")).toMatchObject({
      destructiveHint: true,
    });
  });

  it("reports a refused write as a coded failure, not a protocol error", async () => {
    const client = await connectTo(
      createVerkMcpServer({ teamId: "t1", userId: "u1", role: "GUEST" }),
    );

    const result = await client.callTool({
      name: "create_issue",
      arguments: { title: "not allowed" },
    });
    const error = (
      result.structuredContent as { error: { code: string; retryable: boolean } }
    ).error;

    expect(result.isError).toBe(true);
    expect(error.code).toBeTruthy();
    expect(error.retryable).toBe(false);
  });
});

describe("tool annotation and error-code rules", () => {
  it("never marks a write as read-only", () => {
    for (const name of [
      "create_issue",
      "update_issue",
      "add_comment",
      "claim_issue",
      "propose_change",
    ]) {
      expect(annotationsFor(name).readOnlyHint, name).toBe(false);
    }
  });

  it("lets an explicit hint win over the rule", () => {
    expect(annotationsFor("list_x", { readOnlyHint: false }).readOnlyHint).toBe(
      false,
    );
  });

  it("reads a code from a message", () => {
    expect(codeFromMessage("Issue not found")).toBe("NOT_FOUND");
    expect(codeFromMessage("Issue revision conflict")).toBe(
      "REVISION_CONFLICT",
    );
    expect(
      codeFromMessage("This tool needs one of the scopes: issues:write"),
    ).toBe("FORBIDDEN");
    expect(codeFromMessage("Too many requests")).toBe("RATE_LIMITED");
    expect(codeFromMessage("Something odd")).toBe("TOOL_ERROR");
  });
});
