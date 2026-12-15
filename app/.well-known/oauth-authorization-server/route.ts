import { authorizationServerResponse } from "@/lib/mcp/metadata-routes";

/**
 * /.well-known/oauth-authorization-server
 *
 * OAuth 2.0 Authorization Server Metadata (RFC 8414) for Verk as its own
 * authorization server: the authorization-code + PKCE endpoints, the scopes,
 * and which client registration it offers (pre-registered apps only). An MCP
 * client reads it after the protected-resource document names this issuer.
 * Public and cacheable.
 */
export function GET(request: Request) {
  return authorizationServerResponse(request);
}
