import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

vi.mock("@/lib/services/workflow", () => ({
  getWorkflow: vi.fn(async () => [
    { id: "s1", name: "Todo", type: "unstarted", color: "#ffffff", order: 0 },
  ]),
}));
vi.mock("@/lib/services/comments", () => ({
  deleteComment: vi.fn(async () => undefined),
  addComment: vi.fn(),
}));
vi.mock("@/lib/mcp/runs", () => ({
  beginRun: vi.fn(async () => ({ runId: "r1", resumed: false, ops: 0 })),
  // No run is open, unless a test opens one.
  endRun: vi.fn(async () => null),
  undoRun: vi.fn(async () => ({
    runId: "r1",
    undone: ["issue.update i1", "issue.create n1"],
    skipped: [
      {
        change: "issue.update i2",
        reason: "someone changed the issue since the run left it",
      },
    ],
    notUndone: [{ tool: "bulk_update_issues", id: "i9", note: "deleted" }],
    neverUndone: ["notifications and emails already sent"],
  })),
  journal: vi.fn(async () => undefined),
  openRun: vi.fn(async () => null),
  diffIssue: vi.fn(),
}));

import { createVerkMcpServer } from "@/lib/mcp/server";

/** Calls one tool the way a host does, so the SDK checks what comes back. */
async function callTool(name: string, args: Record<string, unknown> = {}) {
  const server = createVerkMcpServer(
    { teamId: "t1", userId: "u1", role: "MEMBER" },
    { toolset: "agent" },
  );
  const client = new Client({ name: "test", version: "0" });
  const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return { client, result: await client.callTool({ name, arguments: args }) };
}

describe("what a tool's answer looks like", () => {
  it("list_statuses wraps its list, and delete_comment says what it did", async () => {
    const statuses = await callTool("list_statuses");

    expect(statuses.result.structuredContent).toEqual({
      statuses: [
        { id: "s1", name: "Todo", type: "unstarted", color: "#ffffff" },
      ],
    });

    const removed = await callTool("delete_comment", { commentId: "c1" });

    expect(removed.result.structuredContent).toEqual({ deleted: true });
  });

  it("a run's report declares its shape, and the answer matches it", async () => {
    const { client, result } = await callTool("undo_run");
    const { tools } = await client.listTools();
    const declared = tools.find(
      (tool) => tool.name === "undo_run",
    )?.outputSchema;

    expect(declared).toMatchObject({
      required: ["runId", "undone", "skipped", "notUndone", "neverUndone"],
    });
    // Had the answer not matched, the SDK would have refused to return it.
    expect(result.structuredContent).toMatchObject({
      runId: "r1",
      skipped: [{ change: "issue.update i2" }],
    });
  });

  it("end_run says so, in its declared shape, when no run is open", async () => {
    const { result } = await callTool("end_run");

    expect(result.structuredContent).toEqual({
      ended: false,
      note: "No run is open",
    });
  });
});
