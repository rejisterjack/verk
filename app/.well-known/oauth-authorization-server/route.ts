import { authorizationServerResponse } from "@/lib/mcp/metadata-routes";

/**
 * /.well-known/oauth-authorization-server
 *
 * OAuth 2.0 Authorization Server Metadata (RFC 8414) for Verk as its own
 * authorization server: the authorization-code + PKCE endpoints, the scopes,
 * dynamic client registration (RFC 7591), refresh and revocation. An MCP
 * client reads it after the protected-resource document names this issuer, and
 * with the registration endpoint it needs nothing else to connect. Public and
 * cacheable.
 */
export function GET(request: Request) {
  return authorizationServerResponse(request);
}
