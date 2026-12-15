/**
 * app/api/mcp/teams/[teamId]
 *
 * The team-scoped MCP endpoint: a team API key (`verk_…`) for this team, or a
 * workspace service-account credential (`vksa_…`) held to its team allow-list,
 * live expiry and revocation, and scope ceiling. The authenticated principal
 * rides the full MCP context, so the knowledge and context tools authorize
 * correctly. Served by lib/mcp/http.ts, like /api/mcp (ADR 0012).
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { handleMcpRequest } from "@/lib/mcp/http";

export const runtime = "nodejs";

// A bulk edit of 200 issues, or a 50-issue batch, can outlast a default timeout.
// A literal on purpose: Next.js reads segment config statically and ignores an
// imported constant. tests/unit/mcp-route-config.test.ts pins it to
// MCP_MAX_DURATION_SECONDS in lib/mcp/protocol.ts.
export const maxDuration = 60;

type Context = { params: Promise<{ teamId: string }> };

export async function POST(request: NextRequest, context: Context) {
  const { teamId } = await context.params;

  return handleMcpRequest(request, { teamId });
}

export async function GET(request: NextRequest, context: Context) {
  const { teamId } = await context.params;

  return handleMcpRequest(request, { teamId });
}

export async function DELETE(request: NextRequest, context: Context) {
  const { teamId } = await context.params;

  return handleMcpRequest(request, { teamId });
}
