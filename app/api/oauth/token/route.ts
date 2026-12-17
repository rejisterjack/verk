import { NextRequest } from "next/server";

import { requestOrigin } from "@/lib/mcp/oauth-metadata";
import {
  basicClientCredentials,
  canonicalResource,
  oauthError,
  parseScope,
} from "@/lib/oauth";
import { rateLimitShared } from "@/lib/rate-limit";
import { AuthError } from "@/lib/errors";
import { exchangeCode, refreshAccessToken } from "@/lib/services/oauth";

/** The client's credentials from a Basic header, or else from the form body. */
function clientCredentials(request: NextRequest, form: URLSearchParams) {
  const basic = basicClientCredentials(request.headers.get("authorization"));

  if (basic) return basic;

  return {
    clientId: form.get("client_id") ?? "",
    clientSecret: form.get("client_secret") ?? undefined,
  };
}

/**
 * `POST application/x-www-form-urlencoded`, the token endpoint (RFC 6749 §3.2). Two grants:
 *
 * - `authorization_code`: client_id, client_secret (confidential apps), code, redirect_uri,
 *   code_verifier, and (RFC 8707) the `resource` the token is for. Answers
 *   `{ access_token, token_type, expires_in, refresh_token, scope, team_id, resource }`.
 * - `refresh_token`: client_id, client_secret, refresh_token, and an optional narrower
 *   `scope`. Answers the same shape with a new refresh credential.
 *
 * The access token is a bearer credential for the REST, GraphQL and MCP APIs; the refresh
 * credential only ever comes back here.
 */
export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limited = await rateLimitShared(`oauth-token:${ip}`, 30, 60_000);

  if (!limited.ok) return oauthError("slow_down", 429);
  let form: URLSearchParams;

  try {
    form = new URLSearchParams(await request.text());
  } catch {
    return oauthError("invalid_request", 400);
  }

  const grant = form.get("grant_type");

  // The grant is named first: a client that asks for one this server does not
  // serve is told so before anything else about the request is examined.
  if (grant !== "authorization_code" && grant !== "refresh_token") {
    return oauthError("unsupported_grant_type", 400);
  }
  const { clientId, clientSecret } = clientCredentials(request, form);

  if (!clientId) {
    return oauthError("invalid_request", 400, "Missing client_id");
  }

  try {
    if (grant === "authorization_code") {
      const code = form.get("code") ?? "";
      const redirectUri = form.get("redirect_uri") ?? "";
      const codeVerifier = form.get("code_verifier") ?? "";

      if (!code || !redirectUri || !codeVerifier) {
        return oauthError(
          "invalid_request",
          400,
          "Missing a required parameter",
        );
      }
      // An MCP client names the resource it wants the token for. Verk is its own
      // audience: this origin, or one of its MCP endpoints. Anything else is a
      // token for some other server, and is refused rather than ignored.
      const asked = form.get("resource");
      const resource = canonicalResource(asked, requestOrigin(request));

      if (asked && !resource) {
        return oauthError(
          "invalid_target",
          400,
          "resource must be this Verk deployment",
        );
      }
      const token = await exchangeCode({
        clientId,
        clientSecret,
        code,
        redirectUri,
        codeVerifier,
      });

      return Response.json(
        { ...token, ...(resource ? { resource } : {}) },
        {
          headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
        },
      );
    }

    if (grant === "refresh_token") {
      const refreshToken = form.get("refresh_token") ?? "";

      if (!refreshToken) {
        return oauthError(
          "invalid_request",
          400,
          "Missing a required parameter",
        );
      }
      const asked = form.get("scope");
      const scope = asked === null ? null : parseScope(asked);

      if (asked !== null && scope === null) {
        return oauthError("invalid_scope", 400);
      }
      const token = await refreshAccessToken({
        clientId,
        clientSecret,
        refreshToken,
        scope,
      });

      return Response.json(token, {
        headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
      });
    }

    return oauthError("unsupported_grant_type", 400);
  } catch (error) {
    // The service names the RFC 6749 error in the message and its status in `status`.
    if (error instanceof AuthError) {
      return oauthError(error.message, error.status);
    }

    return oauthError("server_error", 500);
  }
}
