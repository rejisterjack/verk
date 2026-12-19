import {
  CACHE,
  MODERN_PROTOCOL_VERSION,
  SERVER_INFO,
  TOOLSET_NAMES,
  supportedVersions,
} from "@/lib/mcp/protocol";
import {
  createVerkMcpServer,
  registryOf,
  type McpContext,
} from "@/lib/mcp/server";
import { AGENT_INSTRUCTIONS, annotationsFor } from "@/lib/mcp/verk-tool";

/**
 * The MCP server card: what an agent can learn about this server before it has
 * a credential. Public and static per deployment, so a directory, a gateway or
 * an agent deciding whether to connect can read it without an API key.
 *
 * It holds the connection facts (URLs, transport, versions, auth), the
 * toolsets with their tool counts, and one line per tool: name, title and its
 * safety hints. Full input and output schemas stay behind `tools/list`, where
 * they are exact for the caller; copying 90 KB of them here would only drift.
 *
 * Built from the same registry the endpoint serves, with a context that holds
 * no team and touches no database: registration reads nothing.
 */

/** A context that is never used to run a tool, only to register them. */
const CATALOG_CONTEXT: McpContext = {
  teamId: "catalog",
  userId: "catalog",
  role: "ADMIN",
};

/** The first sentence of a description: enough to choose a tool by. */
function firstSentence(text: string | undefined): string {
  if (!text) return "";

  const match = /^[\s\S]*?[.!?](?=\s|$)/.exec(text);

  return (match ? match[0] : text).trim();
}

type CardTool = {
  name: string;
  title: string;
  summary: string;
  readOnly: boolean;
  destructive: boolean;
  idempotent: boolean;
};

/** One entry per tool in the full surface, in the order `tools/list` answers in. */
export function catalogTools(): CardTool[] {
  const registry = registryOf(createVerkMcpServer(CATALOG_CONTEXT));

  return [...registry.tools.values()].map((tool) => {
    const hints = annotationsFor(tool.name, tool.config.annotations);

    return {
      name: tool.name,
      title: tool.config.title ?? tool.name,
      summary: firstSentence(tool.config.description),
      readOnly: hints.readOnlyHint === true,
      destructive: hints.destructiveHint === true,
      idempotent: hints.idempotentHint === true,
    };
  });
}

/** How many tools each toolset offers, counted from the registry itself. */
export function toolsetCounts(): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const name of TOOLSET_NAMES) {
    counts[name] = registryOf(
      createVerkMcpServer(CATALOG_CONTEXT, { toolset: name }),
    ).tools.size;
  }

  return counts;
}

/**
 * The part of the card that never varies by caller: 73 registrations and one
 * pass over the toolsets are worth doing once per process, not per request.
 */
let surface: { tools: CardTool[]; counts: Record<string, number> } | undefined;

function surfaceOnce() {
  surface ??= { tools: catalogTools(), counts: toolsetCounts() };

  return surface;
}

/** For tests: forget the cached surface. */
export function resetServerCard(): void {
  surface = undefined;
}

export function serverCard(origin: string) {
  const base = origin.replace(/\/$/, "");
  const { tools, counts } = surfaceOnce();

  return {
    schemaVersion: "2026-07-28",
    serverInfo: SERVER_INFO,
    description:
      "Verk is a team issue tracker. This server lets an agent read and change issues, plans and documents, and claim work, in one team.",
    documentationUrl: `${base}/llms.txt`,
    transport: {
      type: "streamable-http",
      endpoints: {
        teamKey: `${base}/api/mcp`,
        linear: `${base}/api/mcp?tools=linear`,
        readOnly: `${base}/api/mcp/readonly`,
        teamScoped: `${base}/api/mcp/teams/{teamId}`,
      },
      protocolVersions: supportedVersions(),
      preferredVersion: MODERN_PROTOCOL_VERSION,
      // A modern client needs no handshake: server/discover answers in one call.
      discovery: "server/discover",
    },
    authentication: {
      schemes: ["bearer"],
      // First the way a host connects on its own, then the credentials a person makes.
      credentials: [
        "OAuth access token (a host registers itself and the person signs in)",
        "team API key (verk_…)",
        "service account (vksa_…)",
      ],
      protectedResourceMetadata: `${base}/.well-known/oauth-protected-resource`,
      authorizationServerMetadata: `${base}/.well-known/oauth-authorization-server`,
      dynamicClientRegistration: `${base}/api/oauth/register`,
      scopes: ["read", "write"],
    },
    capabilities: { tools: {}, resources: {}, prompts: {} },
    instructions: AGENT_INSTRUCTIONS,
    toolsets: {
      query: "?tools=",
      counts,
    },
    caching: { listTtlMs: CACHE.LIST_TTL_MS },
    conventions: {
      results:
        "JSON in content[0].text and the same object in structuredContent",
      errors:
        "isError: true with { error: { code, message, retryable, hint?, suggestedTool? } }",
      retries:
        "every write takes idempotencyKey; update_issue takes expectedRevision",
      safety:
        "dryRun with previewToken on update_issue and bulk_update_issues; begin_run and undo_run for batches",
    },
    toolCount: tools.length,
    tools,
  };
}
