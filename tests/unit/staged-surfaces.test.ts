import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { rootValue, type GqlContext } from "@/lib/graphql/schema";
import { createVerkMcpServer } from "@/lib/mcp/server";

const member: GqlContext = { teamId: "t1", userId: "u1", role: "MEMBER" };

const KNOWLEDGE_TOOLS = [
  "get_knowledge_page",
  "search_knowledge",
  "manage_review",
];
const PHASE_TOOLS = ["list_phases", "evaluate_phase"];
const CONTEXT_TOOLS = [
  "request_context",
  "context_delta",
  "pin_context",
  "propose_change",
  "proposal_status",
];

function toolNames() {
  const server = createVerkMcpServer({
    teamId: "t1",
    userId: "u1",
    role: "MEMBER",
  }) as unknown as { _registeredTools: Record<string, unknown> };

  return Object.keys(server._registeredTools).sort();
}

describe("switched-off staged surfaces (ADR 0011)", () => {
  afterEach(() => {
    delete process.env.VERK_KNOWLEDGE_WORKSPACE;
    delete process.env.VERK_PHASES;
    delete process.env.VERK_AGENT_CONTEXT;
  });

  it("offer the full tool surface by default", () => {
    const names = toolNames();

    expect(names).toHaveLength(73);
    expect(names).toEqual(
      expect.arrayContaining([
        ...KNOWLEDGE_TOOLS,
        ...PHASE_TOOLS,
        ...CONTEXT_TOOLS,
      ]),
    );
  });

  it("drop their MCP tools from the tool list while switched off", () => {
    process.env.VERK_KNOWLEDGE_WORKSPACE = "0";
    process.env.VERK_PHASES = "0";
    process.env.VERK_AGENT_CONTEXT = "0";

    const names = toolNames();

    expect(names).toHaveLength(
      73 - KNOWLEDGE_TOOLS.length - PHASE_TOOLS.length - CONTEXT_TOOLS.length,
    );
    for (const name of [...KNOWLEDGE_TOOLS, ...PHASE_TOOLS, ...CONTEXT_TOOLS]) {
      expect(names).not.toContain(name);
    }
    expect(names).toContain("create_issue");
  });

  it("switch one surface off without touching the others", () => {
    process.env.VERK_PHASES = "0";

    const names = toolNames();

    expect(names).toHaveLength(73 - PHASE_TOOLS.length);
    expect(names).toEqual(expect.arrayContaining(KNOWLEDGE_TOOLS));
  });

  it("answer NOT_FOUND from their GraphQL fields", async () => {
    process.env.VERK_KNOWLEDGE_WORKSPACE = "0";

    // The gate throws before it reaches the resolver, so the call itself throws
    // rather than returning a rejected promise. GraphQL treats both the same; the
    // `async` wrapper makes the test do too.
    await expect(
      (async () => rootValue.knowledgeSpaces({}, member))(),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
    await expect(
      (async () =>
        rootValue.createKnowledgePage({ input: {} } as never, member))(),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("pass their GraphQL fields through untouched while switched on", async () => {
    // The gate is the only thing between the call and the resolver's own role
    // check, so a guest still gets the resolver's FORBIDDEN — not NOT_FOUND.
    await expect(
      rootValue.knowledgeSpaces({}, { ...member, role: "GUEST" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
