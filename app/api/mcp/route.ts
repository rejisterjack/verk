/**
 * app/api/mcp
 *
 * The MCP server (Streamable HTTP): team API keys, 73 tools offered in ?tools= toolsets. See docs/agent-quickstart.md.
 *
 * Two protocol eras share this endpoint (ADR 0012): legacy clients open with
 * `initialize`; modern (2026-07-28) clients send every request with its own
 * `_meta`. lib/mcp/http.ts serves both from the same registered tools.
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

export async function POST(request: NextRequest) {
  return handleMcpRequest(request);
}

export async function GET(request: NextRequest) {
  return handleMcpRequest(request);
}

export async function DELETE(request: NextRequest) {
  return handleMcpRequest(request);
}
