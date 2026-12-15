import { protectedResourceResponse } from "@/lib/mcp/metadata-routes";

/**
 * /.well-known/oauth-protected-resource/api/mcp/teams/[teamId]
 *
 * The path-aware RFC 9728 document for the team-scoped MCP endpoint, so a client
 * given `/api/mcp/teams/{teamId}` finds metadata that names that exact
 * resource. Public and cacheable.
 */
type Context = { params: Promise<{ teamId: string }> };

export async function GET(request: Request, context: Context) {
  const { teamId } = await context.params;

  return protectedResourceResponse(request, `/api/mcp/teams/${teamId}`);
}
