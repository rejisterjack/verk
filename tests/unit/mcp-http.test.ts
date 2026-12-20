import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiKey = vi.hoisted(() => ({ resolveApiKey: vi.fn() }));
const db = vi.hoisted(() => ({
  serviceAccount: { findUnique: vi.fn(), update: vi.fn(async () => ({})) },
  team: { findUnique: vi.fn() },
  membership: { findUnique: vi.fn(async () => ({ role: "ADMIN", guestProjectIds: [], user: { disabled: false } })) },
}));
const jobs = vi.hoisted(() => ({
  runDueJobs: vi.fn(async () => ({ ran: 0 })),
}));
const budgets = vi.hoisted(() => ({ rateLimitShared: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/api-keys", () => apiKey);
vi.mock("@/lib/services/jobs", () => jobs);
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  rateLimitShared: budgets.rateLimitShared,
}));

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
    { id: "s1", name: "Todo", type: "unstarted", color: "#fff" },
  ]),
}));
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
  readableIssueScope: vi.fn(async () => null),
}));
vi.mock("@/lib/services/comments", () => ({
  listComments: vi.fn(async () => []),
  addComment: vi.fn(),
  deleteComment: vi.fn(async () => undefined),
}));
vi.mock("@/lib/services/sub-issues", () => ({
  listSubIssues: vi.fn(async () => ({ parent: null, subIssues: [] })),
}));
vi.mock("@/lib/services/relations", () => ({
  listRelations: vi.fn(async () => []),
}));
vi.mock("@/lib/mcp/runs", () => ({
  beginRun: vi.fn(),
  endRun: vi.fn(),
  undoRun: vi.fn(),
  journal: vi.fn(async () => undefined),
  openRun: vi.fn(async () => null),
  diffIssue: vi.fn(),
}));

import { handleMcpRequest } from "@/lib/mcp/http";
import {
  META,
  MODERN_PROTOCOL_VERSION,
  supportedVersions,
} from "@/lib/mcp/protocol";

/**
 * One request through the route handler, the way both MCP routes use it: the
 * refusals before any tool runs, the choice of era, the toolset on the URL,
 * the two credentials, and what a request leaves behind it.
 */

const ORIGIN = "http://localhost:23817";
const memberKey = {
  id: "k1",
  teamId: "t1",
  createdById: "u1",
  effectiveRole: "MEMBER",
};

type Json = Record<string, unknown>;
type Schedule = ReturnType<typeof vi.fn>;

function modern(
  method: string,
  params: Json = {},
  id: string | number = 1,
): Json {
  return {
    jsonrpc: "2.0",
    id,
    method,
    params: {
      ...params,
      _meta: {
        [META.protocolVersion]: MODERN_PROTOCOL_VERSION,
        [META.clientCapabilities]: {},
      },
    },
  };
}

function post(
  body: unknown,
  headers: Record<string, string> = {},
  url = `${ORIGIN}/api/mcp`,
): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: "Bearer verk_x",
      host: "localhost:23817",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** A modern request with the headers a conforming client mirrors from its body. */
function modernPost(
  method: string,
  params: Json = {},
  extra: Record<string, string> = {},
  url?: string,
): NextRequest {
  const named = params.name ?? params.uri;

  return post(
    modern(method, params),
    {
      "mcp-protocol-version": MODERN_PROTOCOL_VERSION,
      "mcp-method": method,
      ...(typeof named === "string" ? { "mcp-name": String(named) } : {}),
      ...extra,
    },
    url,
  );
}

async function serve(request: NextRequest, options: { teamId?: string } = {}) {
  const after = vi.fn();
  const response = await handleMcpRequest(request, { after, ...options });
  const text = response.status === 202 ? "" : await response.text();
  const body = text ? (JSON.parse(text) as Json) : null;

  return { response, after, body };
}

/** Runs what the request scheduled for after its response. */
async function settle(after: Schedule) {
  for (const [task] of after.mock.calls as Array<[() => Promise<void>]>)
    await task();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("AUTH_URL", ORIGIN);
  vi.stubEnv("MCP_ALLOWED_ORIGINS", "");
  budgets.rateLimitShared.mockResolvedValue({ ok: true, remaining: 1 });
  apiKey.resolveApiKey.mockResolvedValue(memberKey);
  issues.listIssues.mockResolvedValue({ issues: [], nextCursor: undefined });
  issues.createIssue.mockResolvedValue({ id: "i1", number: 1, title: "A" });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("before any tool runs", () => {
  it("is a POST endpoint: GET answers 405", async () => {
    const { response, body } = await serve(
      new NextRequest(`${ORIGIN}/api/mcp`, { method: "GET" }),
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(body!.error).toMatchObject({ code: -32600 });
    expect(response.headers.get("x-request-id")).toMatch(/^[A-Za-z0-9-]{8,}$/);
  });

  it("answers 401 with the OAuth challenge when the Bearer credential is missing", async () => {
    const { response, body } = await serve(
      post(modern("server/discover"), { authorization: "" }),
    );

    expect(response.status).toBe(401);
    expect(body).toMatchObject({ code: "UNAUTHORIZED" });
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource", scope="read write"`,
    );
  });

  it("refuses an unknown toolset, and says which ones exist", async () => {
    const { response, body } = await serve(
      modernPost("tools/list", {}, {}, `${ORIGIN}/api/mcp?tools=nope`),
    );

    expect(response.status).toBe(400);
    expect(body).toMatchObject({ code: "BAD_REQUEST" });
    expect(String(body!.error)).toContain("core");
    expect(String(body!.error)).toContain("readonly");
  });

  it("checks the Origin a browser sends: this deployment and the operator's list pass", async () => {
    const evil = await serve(
      modernPost("server/discover", {}, { origin: "https://evil.example" }),
    );
    const same = await serve(
      modernPost("server/discover", {}, { origin: ORIGIN }),
    );

    expect(evil.response.status).toBe(403);
    expect(same.response.status).toBe(200);

    vi.stubEnv(
      "MCP_ALLOWED_ORIGINS",
      "https://gateway.example, https://other.example",
    );

    const listed = await serve(
      modernPost("server/discover", {}, { origin: "https://gateway.example" }),
    );
    const stillEvil = await serve(
      modernPost("server/discover", {}, { origin: "https://evil.example" }),
    );

    expect(listed.response.status).toBe(200);
    expect(stillEvil.response.status).toBe(403);
  });

  it("tells an invalid key from one for another team, each with a challenge", async () => {
    apiKey.resolveApiKey.mockResolvedValueOnce(null);

    const invalid = await serve(modernPost("server/discover"));

    expect(invalid.response.status).toBe(401);
    expect(invalid.body).toMatchObject({ error: "Invalid API key" });
    expect(invalid.response.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );
    // The challenge still says what to ask for, so a client can sign in again.
    expect(invalid.response.headers.get("www-authenticate")).toContain(
      'scope="read write"',
    );

    const elsewhere = await serve(modernPost("server/discover"), {
      teamId: "other-team",
    });

    expect(elsewhere.response.status).toBe(401);
    expect(elsewhere.body).toMatchObject({
      error: "Invalid API key for this team",
    });
  });

  it("stops a caller that has spent its budget, and says when to come back", async () => {
    budgets.rateLimitShared
      .mockResolvedValueOnce({ ok: true, remaining: 1 })
      .mockResolvedValueOnce({ ok: false, remaining: 0 });

    const { response, body } = await serve(modernPost("server/discover"));

    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("60");
    expect(body).toMatchObject({ code: "RATE_LIMITED", retryAfterSeconds: 60 });
  });

  it("counts the address and the caller's budget under their own keys", async () => {
    await serve(modernPost("server/discover"));

    expect(budgets.rateLimitShared).toHaveBeenCalledWith(
      "mcp:ip:local",
      expect.any(Number),
    );
    expect(budgets.rateLimitShared).toHaveBeenCalledWith(
      "mcp:key:k1",
      expect.any(Number),
    );
  });
});

describe("two eras, one endpoint", () => {
  it("serves a legacy client's handshake through the SDK, as before", async () => {
    const { response, body } = await serve(
      post(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "c", version: "0" },
          },
        },
        { "mcp-protocol-version": "2025-06-18" },
      ),
    );

    expect(response.status).toBe(200);
    expect(body!.result).toMatchObject({
      // The SDK answers with the version the client asked for, when it serves it.
      protocolVersion: "2025-06-18",
      serverInfo: { name: "verk" },
      instructions: expect.stringContaining("get_team"),
    });
  });

  it("serves a modern client with no handshake at all", async () => {
    const { response, body } = await serve(modernPost("server/discover"));

    expect(response.status).toBe(200);
    expect(body!.result).toMatchObject({
      resultType: "complete",
      supportedVersions: supportedVersions(),
      ttlMs: expect.any(Number),
      cacheScope: "public",
    });
  });

  it("leaves a body that is not JSON to the SDK's parse error", async () => {
    const { response, body } = await serve(post("{not json"));

    expect(response.status).toBe(400);
    expect(body!.error).toMatchObject({ code: -32700 });
  });

  it("honours ?tools= on the team-scoped route for a team key, which it used to ignore", async () => {
    const { body } = await serve(
      modernPost(
        "tools/list",
        {},
        {},
        `${ORIGIN}/api/mcp/teams/t1?tools=issues`,
      ),
      { teamId: "t1" },
    );
    const names = (body!.result!.tools as Json[]).map((tool) => tool.name);

    expect(names).toHaveLength(33);
    expect(names).toContain("list_issues");
    expect(names).not.toContain("list_webhooks");
  });

  it("offers the core and read-only cuts to a host with a small tool budget", async () => {
    const core = await serve(
      modernPost("tools/list", {}, {}, `${ORIGIN}/api/mcp?tools=core`),
    );

    expect(
      (core.body!.result!.tools as Json[]).map((tool) => tool.name),
    ).toEqual([
      "list_issues",
      "get_issue",
      "create_issue",
      "update_issue",
      "archive_issue",
      "bulk_update_issues",
      "bulk_create_issues",
      "add_comment",
      "list_comments",
      "search",
      "find_similar_issues",
      "get_team",
    ]);

    const readonly = await serve(
      modernPost("tools/list", {}, {}, `${ORIGIN}/api/mcp?tools=readonly`),
    );
    const tools = readonly.body!.result!.tools as Json[];

    expect(tools.length).toBeGreaterThan(20);
    expect(tools.length).toBeLessThan(78);

    for (const tool of tools) {
      expect(tool.annotations, String(tool.name)).toMatchObject({
        readOnlyHint: true,
      });
    }
  });
});

const account = {
  id: "sa1",
  workspaceId: "w1",
  createdById: "u9",
  role: "MEMBER",
  revokedAt: null,
  expiresAt: null,
  scopes: ["issues:read", "issues:write"],
  allowedSpaceIds: [],
  allowedTeamIds: ["t1"],
};

describe("the read-only endpoint", () => {
  const READONLY = `${ORIGIN}/api/mcp/readonly`;
  /** The route hands the handler the flag; the URL alone decides nothing. */
  const route = { readonly: true };

  it("offers only the tools that change nothing, even to a key that could write", async () => {
    const { response, body } = await serve(
      modernPost("tools/list", {}, {}, READONLY),
      route,
    );
    const tools = body!.result!.tools as Json[];

    expect(response.status).toBe(200);
    expect(tools.length).toBeGreaterThan(20);
    expect(tools.map((tool) => tool.name)).toContain("list_issues");
    expect(tools.map((tool) => tool.name)).not.toContain("create_issue");
    for (const tool of tools) {
      expect(tool.annotations, String(tool.name)).toMatchObject({
        readOnlyHint: true,
      });
    }
  });

  it("refuses a write outright: the tool is not there to call", async () => {
    const { response, body } = await serve(
      modernPost(
        "tools/call",
        { name: "create_issue", arguments: { title: "A" } },
        {},
        READONLY,
      ),
      route,
    );

    expect(response.status).toBe(400);
    expect(body!.error).toMatchObject({ message: "Unknown tool: create_issue" });
    expect(issues.createIssue).not.toHaveBeenCalled();
  });

  it("asks for read alone, and cannot be widened through ?tools=", async () => {
    const missing = await serve(
      post(modern("server/discover"), { authorization: "" }, READONLY),
      route,
    );

    expect(missing.response.status).toBe(401);
    expect(missing.response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource", scope="read"`,
    );

    const widened = await serve(
      modernPost("tools/list", {}, {}, `${READONLY}?tools=all`),
      route,
    );

    expect(widened.response.status).toBe(400);
    expect(widened.body).toMatchObject({ code: "BAD_REQUEST" });

    const named = await serve(
      modernPost("tools/list", {}, {}, `${READONLY}?tools=readonly`),
      route,
    );

    expect(named.response.status).toBe(200);
  });
});

function serviceAccount(extra: Record<string, unknown> = {}) {
  db.serviceAccount.findUnique.mockResolvedValue({ ...account, ...extra });
  db.team.findUnique.mockResolvedValue({ workspaceId: "w1" });

  return modernPost(
    "server/discover",
    {},
    { authorization: "Bearer vksa_secret" },
  );
}

describe("service accounts", () => {
  it("belong to the team-scoped route, and are told so on the other one", async () => {
    const { response, body } = await serve(serviceAccount());

    expect(response.status).toBe(401);
    expect(String(body!.error)).toContain("/api/mcp/teams/{teamId}");
  });

  it("ride the full context: team, workspace, scopes and allow-list", async () => {
    const { response, body } = await serve(serviceAccount(), { teamId: "t1" });

    expect(response.status).toBe(200);
    expect(body!.result).toMatchObject({ resultType: "complete" });
    // The last-used mark is written before the response, not left floating.
    expect(db.serviceAccount.update).toHaveBeenCalledWith({
      where: { id: "sa1" },
      data: { lastUsedAt: expect.any(Date) },
    });
    expect(budgets.rateLimitShared).toHaveBeenCalledWith(
      "mcp:key:sa1",
      expect.any(Number),
    );
  });

  it("are refused when revoked or expired, or outside their allow-list, with a challenge", async () => {
    const revoked = await serve(serviceAccount({ revokedAt: new Date() }), {
      teamId: "t1",
    });

    expect(revoked.response.status).toBe(401);
    expect(revoked.response.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );

    const expired = await serve(
      serviceAccount({ expiresAt: new Date(Date.now() - 1000) }),
      { teamId: "t1" },
    );

    expect(expired.response.status).toBe(401);

    const elsewhere = await serve(serviceAccount(), { teamId: "t2" });

    expect(elsewhere.response.status).toBe(403);
    expect(elsewhere.response.headers.get("www-authenticate")).toContain(
      'error="insufficient_scope"',
    );

    const passive = await serve(
      serviceAccount({ scopes: ["proposals:read"] }),
      { teamId: "t1" },
    );

    expect(passive.response.status).toBe(403);
  });

  it("never reach a team in another workspace, even with an empty team allow-list", async () => {
    // An empty allow-list means "any team of this workspace". The team below is
    // in w2: it must be refused exactly like a team that does not exist.
    db.serviceAccount.update.mockClear();

    // `serviceAccount()` resets the team lookup to w1 each time it builds a
    // request, so the team under test is set after it, and before serving.
    const request = serviceAccount({ allowedTeamIds: [], workspaceId: "w1" });

    db.team.findUnique.mockResolvedValue({ workspaceId: "w2" });

    const foreign = await serve(request, { teamId: "t-foreign" });

    expect(foreign.response.status).toBe(401);
    expect(foreign.response.headers.get("www-authenticate")).toContain(
      'error="invalid_token"',
    );
    // Refused before anything ran, and the credential is not marked as used.
    expect(db.serviceAccount.update).not.toHaveBeenCalled();

    // A team that does not exist answers the same, so ids elsewhere are not revealed.
    const absent = serviceAccount({ allowedTeamIds: [] });

    db.team.findUnique.mockResolvedValue(null);

    const missing = await serve(absent, { teamId: "t-nope" });

    expect(missing.response.status).toBe(foreign.response.status);
    expect(missing.body).toEqual(foreign.body);

    // Its own workspace's team, with the same empty allow-list, is fine.
    const own = await serve(serviceAccount({ allowedTeamIds: [] }), {
      teamId: "t1",
    });

    expect(own.response.status).toBe(200);
    expect(db.serviceAccount.update).toHaveBeenCalledTimes(1);
  });
});

describe("what a request leaves behind", () => {
  it("queues a drain of the job queue only after a request that wrote", async () => {
    const read = await serve(
      modernPost("tools/call", { name: "list_issues", arguments: {} }),
    );

    expect(read.response.status).toBe(200);
    expect(read.after).not.toHaveBeenCalled();

    const write = await serve(
      modernPost("tools/call", {
        name: "create_issue",
        arguments: { title: "A" },
      }),
    );

    expect(write.response.status).toBe(200);
    expect(write.body!.result!.isError).not.toBe(true);
    expect(write.after).toHaveBeenCalledTimes(1);

    await settle(write.after);

    expect(jobs.runDueJobs).toHaveBeenCalledWith({
      maxJobs: 10,
      budgetMs: 3_000,
      quietWhenIdle: true,
    });
  });

  it("queues nothing for a write that was refused", async () => {
    apiKey.resolveApiKey.mockResolvedValue({
      ...memberKey,
      effectiveRole: "GUEST",
    });

    const refused = await serve(
      modernPost("tools/call", {
        name: "create_issue",
        arguments: { title: "A" },
      }),
    );

    expect(refused.body!.result).toMatchObject({ isError: true });
    expect(refused.after).not.toHaveBeenCalled();
    expect(issues.createIssue).not.toHaveBeenCalled();
  });

  it("echoes a well-formed request id, and stamps one otherwise", async () => {
    const given = await serve(
      modernPost("server/discover", {}, { "x-request-id": "req-abcdef12" }),
    );
    const made = await serve(modernPost("server/discover"));

    expect(given.response.headers.get("x-request-id")).toBe("req-abcdef12");
    expect(made.response.headers.get("x-request-id")).toMatch(
      /^[A-Za-z0-9-]{8,}$/,
    );
  });
});
