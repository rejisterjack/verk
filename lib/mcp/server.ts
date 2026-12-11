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
import { registerTeamTools } from "@/lib/mcp/tools/team";

export { knowledgePrincipal, requireWrite } from "@/lib/mcp/context";
export type { McpContext } from "@/lib/mcp/context";

/**
 * The Verk MCP server for one team. Tools are registered by domain, one module
 * each under lib/mcp/tools; everything they register passes through the
 * standards layer (see verk-tool.ts).
 */
export function createVerkMcpServer(ctx: McpContext) {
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

  registerIssueTools(server, ctx);
  registerBulkTools(server, ctx);
  registerCommentTools(server, ctx);
  registerDiscoveryTools(server, ctx);
  registerTeamTools(server, ctx);
  registerPlanningTools(server, ctx);
  registerAdminTools(server, ctx);
  registerOperationsTools(server, ctx);
  registerAgentTools(server, ctx);
  registerKnowledgeTools(server, ctx);
  registerResources(server, ctx);

  return server;
}
