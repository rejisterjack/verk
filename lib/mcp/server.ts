import type { McpContext } from "@/lib/mcp/context";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { AGENT_INSTRUCTIONS, withToolStandards } from "@/lib/mcp/verk-tool";
import { registerAdminTools } from "@/lib/mcp/tools/admin";
import { registerAgentTools } from "@/lib/mcp/tools/agent";
import { registerBulkTools } from "@/lib/mcp/tools/bulk";
import { registerCommentTools } from "@/lib/mcp/tools/comments";
import { registerDiscoveryTools } from "@/lib/mcp/tools/discovery";
import { registerIssueTools } from "@/lib/mcp/tools/issues";
import { registerKnowledgeTools } from "@/lib/mcp/tools/knowledge";
import { registerOperationsTools } from "@/lib/mcp/tools/operations";
import { registerPlanningTools } from "@/lib/mcp/tools/planning";
import { registerResources } from "@/lib/mcp/tools/resources";
import { registerRunTools } from "@/lib/mcp/tools/runs";
import { registerTeamTools } from "@/lib/mcp/tools/team";

export { knowledgePrincipal, requireWrite } from "@/lib/mcp/context";
export type { McpContext } from "@/lib/mcp/context";

type RegisterTools = (server: McpServer, ctx: McpContext) => void;

/** What an agent needs to work issues. Every other set starts from here. */
const ISSUE_TOOLS: readonly RegisterTools[] = [
  registerIssueTools,
  registerBulkTools,
  registerCommentTools,
  registerDiscoveryTools,
  registerTeamTools,
];

export type Toolset =
  "all" | "issues" | "agent" | "planning" | "knowledge" | "admin";

/**
 * The parts of the surface a connection can be offered. A host with a small
 * tool budget takes one with `?tools=` on the URL; the default is everything.
 * Each part includes the issue tools, because the rest refer to them.
 */
const TOOLSETS: Record<Toolset, readonly RegisterTools[]> = {
  all: [
    ...ISSUE_TOOLS,
    registerPlanningTools,
    registerAdminTools,
    registerOperationsTools,
    registerAgentTools,
    registerRunTools,
    registerKnowledgeTools,
    registerResources,
  ],
  issues: ISSUE_TOOLS,
  agent: [...ISSUE_TOOLS, registerAgentTools, registerRunTools],
  planning: [...ISSUE_TOOLS, registerPlanningTools],
  knowledge: [...ISSUE_TOOLS, registerKnowledgeTools, registerResources],
  admin: [...ISSUE_TOOLS, registerAdminTools, registerOperationsTools],
};

/** Reads `?tools=` from a request. A name that is not known is refused, and the known ones named. */
export function toolsetFromQuery(
  value: string | null,
): { toolset: Toolset } | { error: string } {
  if (value === null || value === "") return { toolset: "all" };
  if ((Object.keys(TOOLSETS) as string[]).includes(value)) {
    return { toolset: value as Toolset };
  }

  return {
    error: `Unknown toolset "${value.slice(0, 40)}". Choose one of: ${Object.keys(TOOLSETS).join(", ")}`,
  };
}

/**
 * The Verk MCP server for one team. Tools are registered by domain, one module
 * each under lib/mcp/tools; everything they register passes through the
 * standards layer (see verk-tool.ts).
 */
export function createVerkMcpServer(
  ctx: McpContext,
  options: { toolset?: Toolset } = {},
) {
  // Every tool goes through the standards layer: annotations, compact
  // structured results, one error shape, and a request id. The guide reaches
  // the host once, when it connects.
  const server = withToolStandards(
    new McpServer(
      { name: "verk", version: "0.1.0" },
      { instructions: AGENT_INSTRUCTIONS },
    ),
    // Idempotency keys belong to the team: the same key in another team is
    // another call.
    { scope: ctx.teamId },
  );

  for (const register of TOOLSETS[options.toolset ?? "all"]) {
    register(server, ctx);
  }

  return server;
}
