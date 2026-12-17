/**
 * app/api/mcp/readonly
 *
 * The read-only MCP endpoint: the same server, the same credentials (a team key, a service
 * account on the team route, or an OAuth access token), offering only the tools that change
 * nothing. A host that should never write — a dashboard, a research assistant, a shared
 * meeting bot — is pointed here and cannot, whatever its token's scope. `/api/mcp?tools=readonly`
 * is the same cut for a caller that names it on the URL.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { handleMcpRequest } from "@/lib/mcp/http";

export const runtime = "nodejs";

// A literal on purpose: Next.js reads segment config statically. The same
// budget as /api/mcp (tests/unit/mcp-route-config.test.ts).
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  return handleMcpRequest(request, { readonly: true });
}

export async function GET(request: NextRequest) {
  return handleMcpRequest(request, { readonly: true });
}

export async function DELETE(request: NextRequest) {
  return handleMcpRequest(request, { readonly: true });
}
