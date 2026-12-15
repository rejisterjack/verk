import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import { serverCard } from "@/lib/mcp/server-card";

/**
 * The MCP server card: what an agent can learn before it has a credential.
 * Public and cacheable, like the OAuth discovery documents next to it; the
 * origin is the one the client used, so every URL in it works from there.
 */
export function GET(request: Request) {
  return Response.json(serverCard(requestOrigin(request)), {
    headers: {
      "Cache-Control": "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
      // Every URL in the card is built from the origin the client used.
      Vary: "Host, X-Forwarded-Proto",
    },
  });
}
