import { protectedResourceResponse } from "@/lib/mcp/metadata-routes";

/**
 * /.well-known/oauth-protected-resource/api/mcp
 *
 * The path-aware form RFC 9728 asks a client to try first for the MCP endpoint
 * at /api/mcp: the same document as the root one, for a client that builds the
 * URL from the endpoint it was given. Public and cacheable.
 */
export function GET(request: Request) {
  return protectedResourceResponse(request);
}
