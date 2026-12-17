import { protectedResourceResponse } from "@/lib/mcp/metadata-routes";
import { MCP_READONLY_RESOURCE_PATH } from "@/lib/mcp/oauth-metadata";

/**
 * /.well-known/oauth-protected-resource/api/mcp/readonly
 *
 * The path-aware RFC 9728 document for the read-only MCP endpoint, so a client
 * given `/api/mcp/readonly` finds metadata that names that exact resource and
 * asks for `read` alone. Public and cacheable.
 */
export function GET(request: Request) {
  return protectedResourceResponse(request, MCP_READONLY_RESOURCE_PATH);
}
