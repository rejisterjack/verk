import {
  DEFAULT_SCOPE,
  GRANT_TYPES,
  TOKEN_ENDPOINT_AUTH_METHODS,
} from "@/lib/oauth";

/**
 * The OAuth documents an MCP client looks for before it can use Verk's
 * authorization server (revision 2026-07-28, Authorization): Protected
 * Resource Metadata (RFC 9728), Authorization Server Metadata (RFC 8414), and
 * the `WWW-Authenticate` challenge that points at the first. Pure builders:
 * the routes hand in the origin a client used, and tests check the shapes.
 *
 * Verk is its own authorization server: the `issuer` is the deployment's
 * origin, and a token it issues is a `verk_` key that only Verk answers to.
 */

/** The MCP endpoint the root documents describe. */
export const MCP_RESOURCE_PATH = "/api/mcp";

/** The endpoint that only ever offers tools that change nothing. */
export const MCP_READONLY_RESOURCE_PATH = "/api/mcp/readonly";

type HasHeaders = { headers: { get(name: string): string | null } };

/**
 * The origin a client used to reach this deployment. `AUTH_URL` when its host
 * is the one asked for (so invite links and the issuer agree), otherwise the
 * request's own scheme and host — a preview URL or a custom domain is its own
 * issuer, and a client validates `issuer` against exactly that.
 */
export function requestOrigin(request: HasHeaders): string {
  const host = request.headers.get("host");
  const configured = process.env.AUTH_URL;

  if (configured) {
    try {
      const url = new URL(configured);

      if (!host || url.host.toLowerCase() === host.toLowerCase())
        return url.origin;
    } catch {
      // A malformed AUTH_URL falls through to the request's own origin.
    }
  }

  const forwarded = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const local = host !== null && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const scheme = forwarded ?? (local ? "http" : "https");

  return `${scheme}://${host ?? "localhost"}`;
}

export function protectedResourceMetadataUrl(origin: string): string {
  return `${origin}/.well-known/oauth-protected-resource`;
}

/** RFC 9728: where the authorization server for this resource is. */
export function protectedResourceMetadata(
  origin: string,
  resourcePath = MCP_RESOURCE_PATH,
) {
  return {
    resource: `${origin}${resourcePath}`,
    authorization_servers: [origin],
    bearer_methods_supported: ["header"],
    // The read-only endpoint offers read tools whatever the token's scope.
    scopes_supported:
      resourcePath === MCP_READONLY_RESOURCE_PATH
        ? ["read"]
        : ["read", "write"],
    resource_name: "Verk",
    resource_documentation: `${origin}/docs`,
  };
}

/**
 * RFC 8414: what the authorization server accepts. Clients register themselves
 * (RFC 7591), so a person connects an MCP host with the URL alone, and the
 * grant they approve can be refreshed and revoked.
 */
export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    revocation_endpoint_auth_methods_supported: [
      ...TOKEN_ENDPOINT_AUTH_METHODS,
    ],
    response_types_supported: ["code"],
    grant_types_supported: [...GRANT_TYPES],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: [...TOKEN_ENDPOINT_AUTH_METHODS],
    scopes_supported: ["read", "write"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
    service_documentation: `${origin}/docs`,
  };
}

/**
 * The challenge on a 401 or 403: where the metadata is, and the scopes to ask
 * for. A client sends the scope straight back in its authorization request, so
 * it names both: `read` is a GUEST key, `write` a MEMBER key, and the person
 * picks between them on the consent screen.
 */
export function wwwAuthenticate(
  origin: string,
  options: {
    scope?: string;
    error?: "invalid_token" | "insufficient_scope";
    description?: string;
  } = {},
): string {
  const parts = [
    `resource_metadata="${protectedResourceMetadataUrl(origin)}"`,
    `scope="${options.scope ?? DEFAULT_SCOPE}"`,
  ];

  if (options.error) parts.push(`error="${options.error}"`);
  if (options.description)
    parts.push(`error_description="${options.description.replace(/"/g, "'")}"`);

  return `Bearer ${parts.join(", ")}`;
}
