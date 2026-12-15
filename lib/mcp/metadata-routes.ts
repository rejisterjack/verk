import {
  authorizationServerMetadata,
  protectedResourceMetadata,
  requestOrigin,
} from "@/lib/mcp/oauth-metadata";

/**
 * The two OAuth discovery documents, as route handlers answer them. Public and
 * cacheable: a client's discovery step must never need a credential, and may
 * come from a browser, hence the permissive CORS header on these routes alone.
 * The origin is the one the client used, so `issuer` and `resource` always
 * match the URL the document was fetched from.
 */
const PUBLIC = {
  "Cache-Control": "public, max-age=300",
  "Access-Control-Allow-Origin": "*",
  // The body names the origin the client used (see requestOrigin), so a shared
  // cache must not hand one host's document to a request for another.
  Vary: "Host, X-Forwarded-Proto",
} as const;

/** RFC 9728, for the MCP endpoint at `resourcePath` (the team-key route by default). */
export function protectedResourceResponse(
  request: Request,
  resourcePath?: string,
): Response {
  return Response.json(
    protectedResourceMetadata(requestOrigin(request), resourcePath),
    {
      headers: PUBLIC,
    },
  );
}

/** RFC 8414, for this deployment as its own authorization server. */
export function authorizationServerResponse(request: Request): Response {
  return Response.json(authorizationServerMetadata(requestOrigin(request)), {
    headers: PUBLIC,
  });
}
