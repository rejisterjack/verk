import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { basicClientCredentials, oauthError } from "@/lib/oauth";
import { rateLimitShared } from "@/lib/rate-limit";
import { revokeToken } from "@/lib/services/oauth";

/**
 * app/api/oauth/revoke
 *
 * Token revocation (RFC 7009), the `revocation_endpoint` of
 * /.well-known/oauth-authorization-server. `POST application/x-www-form-urlencoded` with
 * `token`, an optional `token_type_hint`, and the client's credentials; the credential may be
 * an access token or a refresh token, and either ends the whole connection.
 *
 * Always 200 for a well-formed request, whether or not the token existed: an unknown, expired
 * or already-revoked token must not be distinguishable from another client's. Only a client
 * that cannot be authenticated is refused, with 401.
 */
export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limited = await rateLimitShared(`oauth-revoke:${ip}`, 30, 60_000);

  if (!limited.ok) return oauthError("slow_down", 429);
  let form: URLSearchParams;

  try {
    form = new URLSearchParams(await request.text());
  } catch {
    return oauthError("invalid_request", 400);
  }
  const basic = basicClientCredentials(request.headers.get("authorization"));
  const clientId = basic?.clientId ?? form.get("client_id") ?? "";
  const clientSecret = basic?.clientSecret ?? form.get("client_secret") ?? null;
  const token = form.get("token") ?? "";

  if (!clientId || !token) {
    return oauthError("invalid_request", 400, "Missing token or client_id");
  }

  try {
    await revokeToken({
      clientId,
      clientSecret,
      token,
      tokenTypeHint: form.get("token_type_hint"),
    });

    return Response.json(
      {},
      { headers: { "Cache-Control": "no-store", Pragma: "no-cache" } },
    );
  } catch (error) {
    if (error instanceof AuthError) {
      return oauthError(error.message, error.status);
    }

    return oauthError("server_error", 500);
  }
}
