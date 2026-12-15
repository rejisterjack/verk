import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const issues = vi.hoisted(() => ({
  listIssues: vi.fn(async () => ({
    issues: [{ id: "i1" }, { id: "i2" }],
    nextCursor: undefined,
  })),
}));
const projects = vi.hoisted(() => ({
  listProjects: vi.fn(async () => [
    { id: "p1", name: "Apollo" },
    { id: "p2", name: "Gemini" },
    { id: "p3", name: "Mercury Apollo" },
  ]),
}));

const pages = vi.hoisted(() => ({
  searchKnowledgePages: vi.fn(async () => [{ id: "pg1" }, { id: "pg2" }]),
}));

vi.mock("@/lib/services/knowledge-pages", () => pages);
vi.mock("@/lib/mcp/tools/shared", async (original) => ({
  ...(await original<typeof import("@/lib/mcp/tools/shared")>()),
  resolveWorkspaceId: vi.fn(async () => "w1"),
}));
vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/projects", () => projects);
vi.mock("@/lib/services/cycles", () => ({
  listCycles: vi.fn(async () => [{ id: "c1", name: "Sprint 1" }]),
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { handleModern } from "@/lib/mcp/modern";
import { META, MODERN_PROTOCOL_VERSION } from "@/lib/mcp/protocol";
import { createVerkMcpServer, registryOf } from "@/lib/mcp/server";

/**
 * A host that shows a prompt's arguments can offer the team's real ids as the
 * user types. Both eras answer from the same completers, in the caller's team.
 */

const member = { teamId: "t1", userId: "u1", role: "MEMBER" as const };
const params = (ref: string, name: string, value: string) => ({
  ref: { type: "ref/prompt", name: ref },
  argument: { name, value },
});

async function modern(p: Record<string, unknown>) {
  const message = {
    jsonrpc: "2.0",
    id: 1,
    method: "completion/complete",
    params: {
      ...p,
      _meta: {
        [META.protocolVersion]: MODERN_PROTOCOL_VERSION,
        [META.clientCapabilities]: {},
      },
    },
  };
  const reply = await handleModern({
    message,
    headers: new Headers({
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN_PROTOCOL_VERSION,
      "mcp-method": "completion/complete",
    }),
    registry: registryOf(createVerkMcpServer(member)),
    listKey: "completions",
  });

  return { status: reply.status, body: JSON.parse(reply.body ?? "null") };
}

describe("prompt argument completion", () => {
  it("offers project ids by name or id, names that start the match first", async () => {
    const { status, body } = await modern(
      params("standup_report", "projectId", "apo"),
    );

    expect(status).toBe(200);
    expect(body.result.completion.values).toEqual(["p1", "p3"]);
    expect(body.result.resultType).toBe("complete");
    // The caller's own view: a guest would be offered only the projects it may see.
    expect(projects.listProjects).toHaveBeenCalledWith("t1", "u1");
  });

  it("offers every project for an empty value", async () => {
    const { body } = await modern(params("standup_report", "projectId", ""));

    expect(body.result.completion.values).toEqual(["p1", "p2", "p3"]);
  });

  it("completes issues by search, and not before two characters are typed", async () => {
    const short = await modern(params("break_down_issue", "issueId", "a"));
    const typed = await modern(params("break_down_issue", "issueId", "login"));

    expect(short.body.result.completion.values).toEqual([]);
    expect(typed.body.result.completion.values).toEqual(["i1", "i2"]);
    expect(issues.listIssues).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ search: "login" }),
      { userId: "u1" },
    );
  });

  it("offers nothing, without an error, for an argument that cannot be completed", async () => {
    const { status, body } = await modern(params("triage_inbox", "limit", "2"));

    expect(status).toBe(200);
    expect(body.result.completion).toMatchObject({
      values: [],
      hasMore: false,
    });
  });

  it("refuses a prompt that does not exist, as invalid params", async () => {
    const { status, body } = await modern(params("no_such_prompt", "x", ""));

    expect(status).toBe(400);
    expect(body.error.code).toBe(-32602);
  });

  it("offers nothing when a lookup fails: typing carries on", async () => {
    projects.listProjects.mockRejectedValueOnce(new Error("database down"));

    const { status, body } = await modern(
      params("standup_report", "projectId", "a"),
    );

    expect(status).toBe(200);
    expect(body.result.completion.values).toEqual([]);
  });

  it("completes the variables of resource templates, through the same lookups", async () => {
    const issue = await modern({
      ref: { type: "ref/resource", uri: "verk://issue/{issueId}" },
      argument: { name: "issueId", value: "login" },
    });
    const page = await modern({
      ref: { type: "ref/resource", uri: "verk://knowledge/{pageId}" },
      argument: { name: "pageId", value: "spec" },
    });

    expect(issue.body.result.completion.values).toEqual(["i1", "i2"]);
    expect(page.body.result.completion.values).toEqual(["pg1", "pg2"]);
    // Through the access-checked search, in the caller's workspace and as the caller.
    expect(pages.searchKnowledgePages).toHaveBeenCalledWith(
      "w1",
      { type: "user", userId: "u1" },
      expect.objectContaining({ query: "spec" }),
    );
  });

  it("offers nothing for a template or variable that has no completer", async () => {
    const unknownVariable = await modern({
      ref: { type: "ref/resource", uri: "verk://issue/{issueId}" },
      argument: { name: "nope", value: "x" },
    });
    const unknownTemplate = await modern({
      ref: { type: "ref/resource", uri: "verk://nothing/{id}" },
      argument: { name: "id", value: "x" },
    });

    expect(unknownVariable.status).toBe(200);
    expect(unknownVariable.body.result.completion.values).toEqual([]);
    expect(unknownTemplate.status).toBe(200);
    expect(unknownTemplate.body.result.completion.values).toEqual([]);
  });

  it("does not search before two characters are typed", async () => {
    pages.searchKnowledgePages.mockClear();

    const { body } = await modern({
      ref: { type: "ref/resource", uri: "verk://knowledge/{pageId}" },
      argument: { name: "pageId", value: "s" },
    });

    expect(body.result.completion.values).toEqual([]);
    expect(pages.searchKnowledgePages).not.toHaveBeenCalled();
  });

  it("answers the same through the SDK, for a legacy client", async () => {
    const server = createVerkMcpServer(member);
    const client = new Client({ name: "legacy", version: "0" });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    const result = await client.complete({
      ref: { type: "ref/prompt", name: "sprint_status" },
      argument: { name: "cycleId", value: "sprint" },
    });

    expect(result.completion.values).toEqual(["c1"]);
  });
});
