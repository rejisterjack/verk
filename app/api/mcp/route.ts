/**
 * app/api/mcp
 *
 * The MCP server (Streamable HTTP): team API keys, 73 tools offered in ?tools= toolsets. See docs/agent-quickstart.md.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextRequest } from "next/server";

import { createVerkMcpServer, toolsetFromQuery } from "@/lib/mcp/server";
import {
  mcpLimits,
  mcpTooManyRequests,
  rateLimitShared,
} from "@/lib/rate-limit";
import { resolveApiKey } from "@/lib/services/api-keys";

export const runtime = "nodejs";

async function handle(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";

  const toolset = toolsetFromQuery(
    new URL(request.url).searchParams.get("tools"),
  );

  if ("error" in toolset) {
    return Response.json(
      { error: toolset.error, code: "BAD_REQUEST" },
      { status: 400 },
    );
  }
  // Two budgets. The address bucket only stops a flood from one place; the real
  // budget is the key's, so agents behind one address do not share it.
  const limits = mcpLimits();

  if (!(await rateLimitShared(`mcp:ip:${ip}`, limits.perIp)).ok) {
    return mcpTooManyRequests("address");
  }
  const header = request.headers.get("authorization");

  if (!header?.startsWith("Bearer ")) {
    return Response.json(
      { error: "Missing Bearer API key", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }
  const token = header.slice("Bearer ".length).trim();
  const apiKey = await resolveApiKey(token);

  if (!apiKey) {
    return Response.json(
      { error: "Invalid API key", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }
  if (!(await rateLimitShared(`mcp:key:${apiKey.id}`, limits.perKey)).ok) {
    return mcpTooManyRequests("key");
  }

  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createVerkMcpServer(
    {
      teamId: apiKey.teamId,
      userId: apiKey.createdById,
      role: apiKey.effectiveRole,
    },
    { toolset: toolset.toolset },
  );

  await server.connect(transport);

  return transport.handleRequest(request);
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}

export async function DELETE(request: NextRequest) {
  return handle(request);
}
