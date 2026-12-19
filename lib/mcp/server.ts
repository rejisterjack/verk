import type { McpContext } from "@/lib/mcp/context";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  agentContextEnabled,
  knowledgeWorkspaceEnabled,
  phasesEnabled,
} from "@/lib/feature-flags";
import {
  SERVER_INFO,
  TOOLSET_NAMES,
  type ToolsetName,
} from "@/lib/mcp/protocol";
import {
  createRegistry,
  withRegistry,
  type McpRegistry,
} from "@/lib/mcp/registry";
import {
  AGENT_INSTRUCTIONS,
  annotationsFor,
  withToolStandards,
} from "@/lib/mcp/verk-tool";
import { registerLinearTools } from "@/lib/mcp/tools/linear";
import { registerAdminTools } from "@/lib/mcp/tools/admin";
import { registerAgentTools } from "@/lib/mcp/tools/agent";
import { registerBulkTools } from "@/lib/mcp/tools/bulk";
import { registerCommentTools } from "@/lib/mcp/tools/comments";
import { registerDiscoveryTools } from "@/lib/mcp/tools/discovery";
import { registerPersonalTools } from "@/lib/mcp/tools/personal";
import { registerIssueTools } from "@/lib/mcp/tools/issues";
import { registerKnowledgeTools } from "@/lib/mcp/tools/knowledge";
import { registerOperationsTools } from "@/lib/mcp/tools/operations";
import { registerPlanningTools } from "@/lib/mcp/tools/planning";
import { registerResources } from "@/lib/mcp/tools/resources";
import { registerRunTools } from "@/lib/mcp/tools/runs";
import { registerTeamTools } from "@/lib/mcp/tools/team";
import { registerPrompts } from "@/lib/mcp/prompts";

export { knowledgePrincipal, requireWrite } from "@/lib/mcp/context";
export type { McpContext } from "@/lib/mcp/context";

/** Each server's registrations, by the server the routes hand out. */
const registries = new WeakMap<McpServer, McpRegistry>();

/** What `createVerkMcpServer` registered: the same tools, resources and prompts the SDK serves. */
export function registryOf(server: McpServer): McpRegistry {
  const registry = registries.get(server);

  if (!registry) throw new Error("Not a Verk MCP server");

  return registry;
}

type RegisterTools = (server: McpServer, ctx: McpContext) => void;

type StagedSurface = "knowledgeWorkspace" | "phases" | "agentContext";

const SURFACE_ENABLED: Record<StagedSurface, () => boolean> = {
  knowledgeWorkspace: knowledgeWorkspaceEnabled,
  phases: phasesEnabled,
  agentContext: agentContextEnabled,
};

/**
 * Tools and resources that belong to a staged surface (ADR 0011). While the
 * surface is switched off they are not offered at all — a host never sees a
 * tool that can only answer "disabled" — which matches the pages and the REST
 * routes, which 404.
 */
const STAGED_TOOLS: Record<StagedSurface, readonly string[]> = {
  knowledgeWorkspace: [
    "get_knowledge_page",
    "search_knowledge",
    "manage_review",
  ],
  phases: ["list_phases", "evaluate_phase"],
  agentContext: [
    "request_context",
    "context_delta",
    "pin_context",
    "propose_change",
    "proposal_status",
  ],
};

const STAGED_RESOURCES: Record<StagedSurface, readonly string[]> = {
  knowledgeWorkspace: ["knowledge_page", "workspace_knowledge"],
  phases: ["project_phase"],
  agentContext: [
    "context_snapshot",
    "project_context",
    "phase_context",
    "issue_context",
  ],
};

function stagedSurfaceOff(
  table: Record<StagedSurface, readonly string[]>,
  name: string,
) {
  return (Object.keys(table) as StagedSurface[]).some(
    (surface) => table[surface].includes(name) && !SURFACE_ENABLED[surface](),
  );
}

/** What an agent needs to work issues. Every other set starts from here. */
const ISSUE_TOOLS: readonly RegisterTools[] = [
  registerIssueTools,
  registerPersonalTools,
  registerBulkTools,
  registerCommentTools,
  registerDiscoveryTools,
  registerTeamTools,
];

export type Toolset = ToolsetName;

/**
 * The smallest set that still works an issue end to end, for a host with a
 * very small tool budget. Named here, picked out of the issue tools.
 */
const CORE_TOOLS: ReadonlySet<string> = new Set([
  "get_team",
  "list_issues",
  "get_issue",
  "list_comments",
  "search",
  "find_similar_issues",
  "create_issue",
  "update_issue",
  "add_comment",
  "bulk_create_issues",
  "bulk_update_issues",
  "archive_issue",
]);

/**
 * The parts of the surface a connection can be offered. A host with a small
 * tool budget takes one with `?tools=` on the URL; the default is everything.
 * Each part includes the issue tools, because the rest refer to them. Two are
 * cuts rather than parts: `core` keeps the twelve tools that work an issue end
 * to end, and `readonly` keeps every tool that changes nothing, so a host can
 * offer the surface at a third of the context.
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
  core: ISSUE_TOOLS,
  linear: [registerLinearTools],
  readonly: [
    ...ISSUE_TOOLS,
    registerPlanningTools,
    registerAdminTools,
    registerOperationsTools,
    registerAgentTools,
    registerRunTools,
    registerKnowledgeTools,
    registerResources,
  ],
};

/** Whether a toolset offers one tool or resource. The parts offer all; the cuts keep a subset. */
function offered(
  toolset: Toolset,
  kind: "tool" | "resource",
  name: string,
  annotations?: ToolAnnotations,
): boolean {
  if (toolset === "core") return kind === "tool" && CORE_TOOLS.has(name);

  if (toolset === "readonly") {
    return (
      kind === "resource" ||
      annotationsFor(name, annotations).readOnlyHint === true
    );
  }

  return true;
}

/** Reads `?tools=` from a request. A name that is not known is refused, and the known ones named. */
export function toolsetFromQuery(
  value: string | null,
): { toolset: Toolset } | { error: string } {
  if (value === null || value === "") return { toolset: "all" };

  if ((TOOLSET_NAMES as readonly string[]).includes(value)) {
    return { toolset: value as Toolset };
  }

  return {
    error: `Unknown toolset "${value.slice(0, 40)}". Choose one of: ${TOOLSET_NAMES.join(", ")}`,
  };
}

/** Identifies what a `tools/list` will hold: the toolset and the flags that filter it. */
export function surfaceKey(toolset: Toolset): string {
  return [
    toolset,
    knowledgeWorkspaceEnabled(),
    phasesEnabled(),
    agentContextEnabled(),
  ].join("|");
}

/**
 * The Verk MCP server for one team. Tools are registered by domain, one module
 * each under lib/mcp/tools; everything they register passes through the
 * standards layer (see verk-tool.ts) and is recorded in a registry the
 * handshake-free transport serves from (see modern.ts).
 */
export function createVerkMcpServer(
  ctx: McpContext,
  options: { toolset?: Toolset } = {},
) {
  const toolset = options.toolset ?? "all";
  const registry = createRegistry();
  // Every tool goes through the standards layer: annotations, compact
  // structured results, one error shape, and a request id. The guide reaches
  // the host once, when it connects. The registry sits under the layer, so it
  // records what the layer hands the SDK: the same schemas, the same handlers.
  const standards = withToolStandards(
    withRegistry(
      new McpServer(
        { name: SERVER_INFO.name, version: SERVER_INFO.version },
        {
          instructions:
            toolset === "linear"
              ? "This connection is limited to the authenticated team. Use whoami, list_teams and list_issue_statuses for discovery. Issue references accept an id or team key and number. Use save_issue to create or update and save_comment for discussion. Write retries accept idempotencyKey."
              : AGENT_INSTRUCTIONS,
        },
      ),
      registry,
    ),
    {
      // Idempotency keys belong to the team: the same key in another team is
      // another call.
      scope:
        toolset === "linear"
          ? JSON.stringify([
              "linear",
              ctx.teamId,
              ctx.userId,
              ctx.role,
              ctx.serviceAccount?.id,
              ctx.serviceAccount?.scopes,
            ])
          : ctx.teamId,
      personalScope: JSON.stringify([
        ctx.userId,
        ctx.role,
        ctx.serviceAccount?.id ?? null,
      ]),
      onWrite: () => {
        ctx.wrote = true;
      },
    },
  );
  // Registration passes one more layer: a tool or resource on a switched-off
  // staged surface, or outside a small toolset, is never registered, so it is
  // absent from `tools/list` in both eras alike.
  const server = new Proxy(standards, {
    get(target, property) {
      const value = Reflect.get(target, property);

      if (typeof value !== "function") return value;

      const register = value as (...args: unknown[]) => unknown;

      if (property === "registerTool") {
        return (
          name: string,
          config: { annotations?: ToolAnnotations },
          ...rest: unknown[]
        ) =>
          stagedSurfaceOff(STAGED_TOOLS, name) ||
          !offered(toolset, "tool", name, config?.annotations)
            ? undefined
            : register(name, config, ...rest);
      }

      if (property === "registerResource") {
        return (name: string, ...rest: unknown[]) =>
          stagedSurfaceOff(STAGED_RESOURCES, name) ||
          !offered(toolset, "resource", name)
            ? undefined
            : register(name, ...rest);
      }

      return value;
    },
  }) as McpServer;

  for (const register of TOOLSETS[toolset]) {
    register(server, ctx);
  }

  if (toolset !== "linear") registerPrompts(server, ctx);
  registries.set(server, registry);

  return server;
}
