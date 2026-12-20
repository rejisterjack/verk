import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const issues = vi.hoisted(() => ({
  listIssues: vi.fn(),
  getIssueById: vi.fn(),
  updateIssue: vi.fn(),
  createIssue: vi.fn(),
  listIssuesByIds: vi.fn(),
  bulkUpdateIssues: vi.fn(),
}));

vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/labels", () => ({
  listLabels: vi.fn(async () => [{ id: "l1", name: "bug" }]),
  setIssueLabels: vi.fn(),
}));
vi.mock("@/lib/services/members", () => ({
  listMembers: vi.fn(async () => [{ id: "m1", role: "MEMBER" }]),
}));
vi.mock("@/lib/services/projects", () => ({
  listProjects: vi.fn(async () => [{ id: "p1", name: "Apollo" }]),
}));
vi.mock("@/lib/services/cycles", () => ({
  listCycles: vi.fn(async () => [{ id: "c1", name: "Sprint 1" }]),
}));
vi.mock("@/lib/services/workflow", () => ({
  getWorkflow: vi.fn(async () => [
    {
      id: "s1",
      name: "In progress",
      type: "started",
      color: "#ffffff",
      position: 1,
    },
  ]),
}));
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
  readableIssueScope: vi.fn(async () => null),
}));
vi.mock("@/lib/services/comments", () => ({
  listComments: vi.fn(async () => [{ id: "cm1" }]),
}));
vi.mock("@/lib/services/sub-issues", () => ({
  listSubIssues: vi.fn(async () => ({ parent: null, subIssues: [] })),
}));
vi.mock("@/lib/services/relations", () => ({
  listRelations: vi.fn(async () => [{ id: "r1" }]),
}));

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SUPPORTED_PROTOCOL_VERSIONS } from "@modelcontextprotocol/sdk/types.js";

import {
  handleModern,
  isModernMessage,
  resetModernCaches,
  type ModernReply,
} from "@/lib/mcp/modern";
import {
  CACHE,
  ERROR_CODE,
  LEGACY_PROTOCOL_VERSIONS,
  META,
  MODERN_PROTOCOL_VERSION,
  SERVER_INFO,
  isModernVersion,
  supportedVersions,
} from "@/lib/mcp/protocol";
import { createVerkMcpServer, registryOf } from "@/lib/mcp/server";
import { AGENT_INSTRUCTIONS } from "@/lib/mcp/verk-tool";

/**
 * The modern revision (2026-07-28): one request, one answer, no handshake. These
 * go straight to the dispatcher with hand-built JSON-RPC, so they see exactly
 * what a modern client sends and gets. The legacy path is the SDK's own.
 */

const member = { teamId: "t1", userId: "u1", role: "MEMBER" as const };
const guest = { teamId: "t1", userId: "u1", role: "GUEST" as const };

const server = createVerkMcpServer(member);
const registry = registryOf(server);
const guestRegistry = registryOf(createVerkMcpServer(guest));

type Json = Record<string, unknown>;

function meta(extra: Json = {}): Json {
  return {
    [META.protocolVersion]: MODERN_PROTOCOL_VERSION,
    [META.clientCapabilities]: {},
    ...extra,
  };
}

function request(
  method: string,
  params: Json = {},
  id: string | number | null = 1,
): Json {
  return {
    jsonrpc: "2.0",
    ...(id === null ? {} : { id }),
    method,
    params: { ...params, _meta: (params._meta as Json | undefined) ?? meta() },
  };
}

/** The headers a conforming client sends for this request, with overrides (null removes). */
function headersFor(
  message: Json,
  overrides: Record<string, string | null> = {},
): Headers {
  const method = String(message.method ?? "");
  const params = (message.params ?? {}) as Json;
  const headers = new Headers({
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": MODERN_PROTOCOL_VERSION,
    "mcp-method": method,
  });
  const named =
    method === "resources/read"
      ? params.uri
      : method === "tools/call" || method === "prompts/get"
        ? params.name
        : undefined;

  if (typeof named === "string") headers.set("mcp-name", String(named));

  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) headers.delete(name);
    else headers.set(name, value);
  }

  return headers;
}

async function call(
  message: unknown,
  overrides: Record<string, string | null> = {},
  reg = registry,
): Promise<{ status: number; body: Json | null }> {
  const reply: ModernReply = await handleModern({
    message,
    headers: headersFor((message ?? {}) as Json, overrides),
    registry: reg,
    listKey: "test",
  });

  return {
    status: reply.status,
    body: reply.body === null ? null : (JSON.parse(reply.body) as Json),
  };
}

function errorOf(body: Json | null) {
  return (body?.error ?? {}) as { code: number; message: string; data?: Json };
}

function resultOf(body: Json | null) {
  return (body?.result ?? {}) as Json;
}

describe("protocol constants", () => {
  it("agree with the SDK about which legacy versions the endpoint serves", () => {
    expect([...LEGACY_PROTOCOL_VERSIONS]).toEqual(SUPPORTED_PROTOCOL_VERSIONS);
    expect(supportedVersions()).toEqual([
      MODERN_PROTOCOL_VERSION,
      ...SUPPORTED_PROTOCOL_VERSIONS,
    ]);
  });

  it("tell a modern version date from anything else", () => {
    expect(isModernVersion(MODERN_PROTOCOL_VERSION)).toBe(true);
    expect(isModernVersion("2027-01-01")).toBe(true);
    expect(isModernVersion("2025-11-25")).toBe(false);
    expect(isModernVersion("nope")).toBe(false);
    expect(isModernVersion(undefined)).toBe(false);
  });
});

describe("modern dispatch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetModernCaches();
  });

  it("describes itself: versions, capabilities, identity, and the guide", async () => {
    const { status, body } = await call(request("server/discover"));
    const result = resultOf(body);

    expect(status).toBe(200);
    expect(result.resultType).toBe("complete");
    expect(result.supportedVersions).toEqual(supportedVersions());
    // No listChanged: this server has no stream to push a change on.
    // `completions`: a prompt's arguments can be completed with the team's real ids.
    expect(result.capabilities).toEqual({
      tools: {},
      resources: {},
      prompts: {},
      completions: {},
    });
    expect(result.instructions).toBe(AGENT_INSTRUCTIONS);
    expect(result.ttlMs).toBe(CACHE.LIST_TTL_MS);
    expect(result.cacheScope).toBe("public");
    expect((result._meta as Json)[META.serverInfo]).toEqual(SERVER_INFO);
  });

  it("lists every tool once, in the same order every time, with caching hints", async () => {
    const first = await call(request("tools/list"));
    const second = await call(request("tools/list"));
    const tools = resultOf(first.body).tools as Json[];

    expect(first.status).toBe(200);
    expect(tools).toHaveLength(80);
    expect(second.body).toEqual(first.body);
    expect(resultOf(first.body).ttlMs).toBe(CACHE.LIST_TTL_MS);
    expect(resultOf(first.body).cacheScope).toBe("public");

    for (const tool of tools) {
      expect(tool.annotations, String(tool.name)).toMatchObject({
        readOnlyHint: expect.any(Boolean),
      });
    }
  });

  it("refuses a cursor: the list is one page", async () => {
    const { status, body } = await call(
      request("tools/list", { cursor: "abc" }),
    );

    expect(status).toBe(400);
    expect(errorOf(body).code).toBe(ERROR_CODE.INVALID_PARAMS);
  });

  it("matches what the legacy SDK client sees, tool for tool and schema for schema", async () => {
    const modern = resultOf((await call(request("tools/list"))).body)
      .tools as Json[];
    const client = new Client({ name: "parity", version: "0" });
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

    // The SDK adds execution and _meta of its own; the definitions are what a host compares.
    const legacy = (await client.listTools()).tools.map(
      ({ execution: _execution, _meta: _meta, ...tool }) => tool,
    );

    expect(modern.map((tool) => tool.name)).toEqual(
      legacy.map((tool) => tool.name),
    );
    expect(modern).toEqual(legacy);
  });

  it("calls a tool and returns its result with the revision's fields", async () => {
    issues.listIssues.mockResolvedValue({
      issues: [{ id: "a" }],
      nextCursor: "a",
    });

    const { status, body } = await call(
      request(
        "tools/call",
        { name: "list_issues", arguments: { take: 5 } },
        "call-1",
      ),
    );
    const result = resultOf(body);

    expect(status).toBe(200);
    expect(issues.listIssues).toHaveBeenCalledWith(
      "t1",
      { take: 5 },
      { userId: "u1" },
    );
    expect(result.resultType).toBe("complete");
    expect(result.structuredContent).toMatchObject({ hasMore: true });
    expect(result._meta).toMatchObject({
      requestId: "call-1",
      [META.serverInfo]: SERVER_INFO,
    });
  });

  it("returns bad arguments as a tool error the model can act on", async () => {
    const { status, body } = await call(
      request("tools/call", { name: "list_issues", arguments: { take: 1000 } }),
    );
    const result = resultOf(body);

    expect(status).toBe(200);
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: { code: "VALIDATION", retryable: false },
    });
    expect(JSON.parse((result.content as Json[])[0]!.text as string)).toEqual(
      result.structuredContent,
    );
    expect(issues.listIssues).not.toHaveBeenCalled();
  });

  it("turns an answer that breaks its own output schema into a retryable INTERNAL failure", async () => {
    // A tool whose answer does not match what it declared must not hand the model
    // a result it cannot trust. The SDK does this on the legacy path; so does this.
    const bad = {
      name: "bad_shape",
      config: { outputSchema: { count: z.number() } },
      handler: async () => ({
        content: [{ type: "text", text: "{}" }],
        structuredContent: { count: "not a number" },
      }),
    };
    const missing = {
      name: "no_structured",
      config: { outputSchema: { count: z.number() } },
      handler: async () => ({ content: [{ type: "text", text: "{}" }] }),
    };
    const refused = {
      name: "refused_ok",
      config: { outputSchema: { count: z.number() } },
      // A failure is exempt: its shape is the error envelope, not the schema.
      handler: async () => ({
        isError: true,
        content: [{ type: "text", text: "{}" }],
      }),
    };
    const reg = {
      ...registry,
      tools: new Map([
        ["bad_shape", bad],
        ["no_structured", missing],
        ["refused_ok", refused],
      ]),
    } as unknown as typeof registry;

    const wrong = await call(
      request("tools/call", { name: "bad_shape", arguments: {} }),
      {},
      reg,
    );
    const none = await call(
      request("tools/call", { name: "no_structured", arguments: {} }),
      {},
      reg,
    );
    const failed = await call(
      request("tools/call", { name: "refused_ok", arguments: {} }),
      {},
      reg,
    );

    expect(resultOf(wrong.body).isError).toBe(true);
    expect(resultOf(wrong.body).structuredContent).toMatchObject({
      error: { code: "INTERNAL", retryable: true },
    });
    expect(
      (resultOf(wrong.body).structuredContent as { error: { message: string } })
        .error.message,
    ).toContain("Invalid structured content for tool bad_shape");
    expect(resultOf(none.body).structuredContent).toMatchObject({
      error: { code: "INTERNAL" },
    });
    // A refusal is returned as it is, not re-judged against the success schema.
    expect(resultOf(failed.body).isError).toBe(true);
    expect(resultOf(failed.body).structuredContent).toBeUndefined();
  });

  it("refuses an unknown tool as a protocol error, and a GUEST's write as before", async () => {
    const unknown = await call(
      request("tools/call", { name: "nope", arguments: {} }),
    );

    expect(unknown.status).toBe(400);
    expect(errorOf(unknown.body)).toMatchObject({
      code: ERROR_CODE.INVALID_PARAMS,
      message: "Unknown tool: nope",
    });

    const refused = await call(
      request("tools/call", {
        name: "create_issue",
        arguments: { title: "x" },
      }),
      {},
      guestRegistry,
    );

    expect(refused.status).toBe(200);
    expect(resultOf(refused.body).structuredContent).toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(issues.createIssue).not.toHaveBeenCalled();
  });

  it("reads a fixed resource as private, live data, and lists the templates", async () => {
    issues.listIssues.mockResolvedValue({ issues: [], nextCursor: undefined });

    const read = await call(
      request("resources/read", { uri: "verk://backlog" }),
    );

    expect(read.status).toBe(200);
    expect(resultOf(read.body)).toMatchObject({
      ttlMs: CACHE.READ_TTL_MS,
      cacheScope: "private",
    });
    expect((resultOf(read.body).contents as Json[])[0]).toMatchObject({
      uri: "verk://backlog",
    });

    const list = resultOf((await call(request("resources/list"))).body);

    expect(list.cacheScope).toBe("public");
    expect((list.resources as Json[]).map((entry) => entry.uri)).toEqual([
      "verk://backlog",
      "verk://cycles",
    ]);

    const templates = resultOf(
      (await call(request("resources/templates/list"))).body,
    ).resourceTemplates as Json[];

    expect(templates.map((entry) => entry.uriTemplate)).toContain(
      "verk://issue/{issueId}",
    );

    const missing = await call(
      request("resources/read", { uri: "verk://nope" }),
    );

    expect(missing.status).toBe(400);
    expect(errorOf(missing.body).code).toBe(ERROR_CODE.INVALID_PARAMS);
  });

  it("offers the prompts, and checks their arguments", async () => {
    const list = resultOf((await call(request("prompts/list"))).body);
    const prompts = list.prompts as Json[];

    expect(list.cacheScope).toBe("public");
    expect(prompts.map((prompt) => prompt.name)).toEqual([
      "triage_inbox",
      "standup_report",
      "break_down_issue",
      "sprint_status",
    ]);
    expect(
      prompts.find((prompt) => prompt.name === "break_down_issue")!.arguments,
    ).toEqual([
      { name: "issueId", description: expect.any(String), required: true },
      { name: "maxTasks", description: expect.any(String), required: false },
    ]);

    const missing = await call(
      request("prompts/get", { name: "break_down_issue" }),
    );

    expect(missing.status).toBe(400);
    expect(errorOf(missing.body).message).toContain(
      "Invalid arguments for prompt break_down_issue",
    );

    const unknown = await call(request("prompts/get", { name: "nope" }));

    expect(errorOf(unknown.body).message).toBe("Unknown prompt: nope");

    const got = await call(
      request("prompts/get", {
        name: "break_down_issue",
        arguments: { issueId: "i9" },
      }),
    );
    const text = ((resultOf(got.body).messages as Json[])[0]!.content as Json)
      .text as string;

    expect(got.status).toBe(200);
    expect(text).toContain("Break issue i9 into tasks");
  });
});

describe("modern refusals", () => {
  beforeEach(() => {
    resetModernCaches();
  });

  it("wants both content types in Accept", async () => {
    const { status, body } = await call(request("tools/list"), {
      accept: "application/json",
    });

    expect(status).toBe(406);
    expect(errorOf(body).message).toContain("Not Acceptable");
  });

  it("refuses what is not a JSON-RPC request, or carries a null id", async () => {
    const notJsonRpc = await call({ hello: "world" });

    expect(notJsonRpc.status).toBe(400);
    expect(errorOf(notJsonRpc.body).code).toBe(ERROR_CODE.INVALID_REQUEST);

    const nullId = await call({
      jsonrpc: "2.0",
      id: null,
      method: "tools/list",
      params: { _meta: meta() },
    });

    expect(nullId.status).toBe(400);
    expect(errorOf(nullId.body).code).toBe(ERROR_CODE.INVALID_REQUEST);
  });

  it("accepts a notification with 202 and says nothing", async () => {
    const { status, body } = await call({
      jsonrpc: "2.0",
      method: "notifications/cancelled",
      params: {},
    });

    expect(status).toBe(202);
    expect(body).toBeNull();
  });

  it("checks the mirrored headers against the body", async () => {
    const list = request("tools/list");
    const noVersion = await call(list, { "mcp-protocol-version": null });

    expect(noVersion.status).toBe(400);
    expect(errorOf(noVersion.body)).toMatchObject({
      code: ERROR_CODE.HEADER_MISMATCH,
      message: "Header mismatch: Missing required header MCP-Protocol-Version",
    });

    const otherVersion = await call(list, {
      "mcp-protocol-version": "2025-11-25",
    });

    expect(errorOf(otherVersion.body).code).toBe(ERROR_CODE.HEADER_MISMATCH);
    expect(errorOf(otherVersion.body).message).toContain(
      "does not match body value",
    );

    const noMethod = await call(list, { "mcp-method": null });

    expect(errorOf(noMethod.body)).toMatchObject({
      code: ERROR_CODE.HEADER_MISMATCH,
      message: "Header mismatch: Missing required header Mcp-Method",
    });

    const wrongMethod = await call(list, { "mcp-method": "ping" });

    expect(errorOf(wrongMethod.body).code).toBe(ERROR_CODE.HEADER_MISMATCH);
  });

  it("requires Mcp-Name on the named methods, decodes its Base64 form, and checks it", async () => {
    const named = request("tools/call", { name: "list_issues", arguments: {} });

    expect(errorOf((await call(named, { "mcp-name": null })).body).code).toBe(
      ERROR_CODE.HEADER_MISMATCH,
    );
    expect(
      errorOf((await call(named, { "mcp-name": "get_issue" })).body).code,
    ).toBe(ERROR_CODE.HEADER_MISMATCH);

    issues.listIssues.mockResolvedValue({ issues: [], nextCursor: undefined });
    const encoded = `=?base64?${Buffer.from("list_issues").toString("base64")}?=`;

    expect((await call(named, { "mcp-name": encoded })).status).toBe(200);

    // A method that carries no name does not need the header.
    expect(
      (await call(request("tools/list"), { "mcp-name": null })).status,
    ).toBe(200);
  });

  it("requires the two _meta fields every request carries", async () => {
    const noCapabilities = {
      ...request("tools/list"),
      params: { _meta: { [META.protocolVersion]: MODERN_PROTOCOL_VERSION } },
    };

    expect((await call(noCapabilities)).status).toBe(400);
    expect(errorOf((await call(noCapabilities)).body).code).toBe(
      ERROR_CODE.INVALID_PARAMS,
    );

    const bare = await call({ jsonrpc: "2.0", id: 1, method: "tools/list" });

    expect(errorOf(bare.body).code).toBe(ERROR_CODE.INVALID_PARAMS);
  });

  it("names its versions when asked for one it does not serve", async () => {
    const future = request("tools/list", {
      _meta: {
        [META.protocolVersion]: "2099-01-01",
        [META.clientCapabilities]: {},
      },
    });
    const { status, body } = await call(future, {
      "mcp-protocol-version": "2099-01-01",
    });

    expect(status).toBe(400);
    expect(errorOf(body)).toMatchObject({
      code: ERROR_CODE.UNSUPPORTED_PROTOCOL_VERSION,
      data: { supported: supportedVersions(), requested: "2099-01-01" },
    });
  });

  it("answers 404 for a method it does not implement, and says why for the removed ones", async () => {
    const unknown = await call(request("foo/bar"));

    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body)).toMatchObject({
      code: ERROR_CODE.METHOD_NOT_FOUND,
      message: "Method not found: foo/bar",
    });

    const ping = await call(request("ping"));

    expect(ping.status).toBe(404);
    expect(errorOf(ping.body).message).toContain("removed");
    expect((await call(request("subscriptions/listen"))).status).toBe(404);
    expect((await call(request("initialize"))).status).toBe(404);
  });
});

describe("era detection", () => {
  const legacyList = {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/list",
    params: {},
  };

  it("routes by how a client opens", () => {
    expect(
      isModernMessage(
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        headersFor({ method: "initialize" }),
      ),
    ).toBe(false);
    expect(
      isModernMessage(
        request("tools/list"),
        headersFor({ method: "tools/list" }),
      ),
    ).toBe(true);
    // A legacy client names its version in the header only, and mirrors no method header.
    const legacyHeaders = (version: string | null) =>
      headersFor(
        { method: "tools/list" },
        { "mcp-protocol-version": version, "mcp-method": null },
      );

    expect(isModernMessage(legacyList, legacyHeaders("2025-06-18"))).toBe(
      false,
    );
    expect(isModernMessage(legacyList, legacyHeaders(null))).toBe(false);
    // An unreadable body is not a request in either era: the SDK's parse error answers it.
    expect(
      isModernMessage(undefined, headersFor({ method: "tools/list" })),
    ).toBe(false);
    expect(isModernMessage("not json", new Headers())).toBe(false);
  });
});
