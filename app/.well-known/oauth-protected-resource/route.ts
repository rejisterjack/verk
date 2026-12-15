import { protectedResourceResponse } from "@/lib/mcp/metadata-routes";

/**
 * /.well-known/oauth-protected-resource
 *
 * OAuth 2.0 Protected Resource Metadata (RFC 9728) for the MCP endpoint: where
 * the authorization server is, and that the credential travels as a Bearer
 * header. An MCP client fetches this before it can sign a user in; the
 * `WWW-Authenticate` challenge on a 401 names this URL. Public and cacheable.
 */
export function GET(request: Request) {
  return protectedResourceResponse(request);
}
