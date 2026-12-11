import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextRequest } from "next/server";

import {
  createVerkMcpServer,
  toolsetFromQuery,
  type McpContext,
} from "@/lib/mcp/server";
import {
  mcpLimits,
  mcpTooManyRequests,
  rateLimitShared,
} from "@/lib/rate-limit";
import { resolveApiKey } from "@/lib/services/api-keys";
import { prisma } from "@/lib/db";

export const runtime = "nodejs";

/**
 * The team-scoped MCP endpoint. It accepts either a team API key (legacy, unchanged) or
 * a workspace service-account credential (`Bearer vksa_…`). Service accounts are held to
 * their team allowlist, live expiry/revocation, and scope ceiling; the authenticated
 * principal rides the full MCP context so knowledge and context tools authorize correctly.
 */
async function handle(request: NextRequest, teamId: string) {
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
  // budget is the caller's, so agents behind one address do not share it.
  const limits = mcpLimits();

  if (!(await rateLimitShared(`mcp:ip:${ip}`, limits.perIp)).ok) {
    return mcpTooManyRequests("address");
  }
  const header = request.headers.get("authorization");

  if (!header?.startsWith("Bearer ")) {
    return Response.json(
      { error: "Missing Bearer credential", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }
  const token = header.slice("Bearer ".length).trim();

  if (token.startsWith("vksa_")) {
    const { sha256 } = await import("@/lib/utils");
    const account = await prisma.serviceAccount.findUnique({
      where: { tokenHash: await sha256(token) },
    });

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= new Date())
    ) {
      return Response.json(
        { error: "Invalid service account", code: "UNAUTHORIZED" },
        { status: 401 },
      );
    }
    if (
      account.allowedTeamIds.length > 0 &&
      !account.allowedTeamIds.includes(teamId)
    ) {
      return Response.json(
        { error: "Team is outside this service account", code: "FORBIDDEN" },
        { status: 403 },
      );
    }
    if (!account.scopes.some((scope) => scope !== "proposals:read")) {
      return Response.json(
        {
          error: "Service account has no actionable scopes",
          code: "FORBIDDEN",
        },
        { status: 403 },
      );
    }
    void prisma.serviceAccount.update({
      where: { id: account.id },
      data: { lastUsedAt: new Date() },
    });
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { workspaceId: true },
    });
    const ctx: McpContext = {
      teamId,
      userId: account.createdById,
      role: account.role,
      workspaceId: team?.workspaceId,
      serviceAccount: {
        id: account.id,
        scopes: account.scopes,
        allowedSpaceIds: account.allowedSpaceIds,
        allowedTeamIds: account.allowedTeamIds,
      },
    };
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    if (!(await rateLimitShared(`mcp:key:${account.id}`, limits.perKey)).ok) {
      return mcpTooManyRequests("key");
    }
    const server = createVerkMcpServer(ctx, { toolset: toolset.toolset });

    await server.connect(transport);

    return transport.handleRequest(request);
  }

  const apiKey = await resolveApiKey(token);

  if (
    apiKey &&
    !(await rateLimitShared(`mcp:key:${apiKey.id}`, limits.perKey)).ok
  ) {
    return mcpTooManyRequests("key");
  }

  if (!apiKey || apiKey.teamId !== teamId) {
    return Response.json(
      { error: "Invalid API key for this team", code: "UNAUTHORIZED" },
      { status: 401 },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createVerkMcpServer({
    teamId: apiKey.teamId,
    userId: apiKey.createdById,
    role: apiKey.effectiveRole,
  });

  await server.connect(transport);

  return transport.handleRequest(request);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  const { teamId } = await context.params;

  return handle(request, teamId);
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  const { teamId } = await context.params;

  return handle(request, teamId);
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  const { teamId } = await context.params;

  return handle(request, teamId);
}
