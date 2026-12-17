import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { oauthError } from "@/lib/oauth";
import { rateLimitShared } from "@/lib/rate-limit";
import { registerDynamicClient } from "@/lib/services/oauth";

/**
 * app/api/oauth/register
 *
 * Dynamic client registration (RFC 7591), the `registration_endpoint` of
 * /.well-known/oauth-authorization-server. This is what makes connecting an MCP host a matter
 * of pasting a URL: the host registers itself with the redirect URI and grant types it needs,
 * gets a client_id, and sends the person to the consent screen — no admin and no copied secret.
 *
 * Open to anyone, like every open registration it is rate limited per address; a client nobody
 * approves is pruned by the daily maintenance run. Answers 201 with the client's metadata; a
 * confidential client also gets a secret, shown once.
 */
export async function POST(request: NextRequest) {
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  const limited = await rateLimitShared(`oauth-register:${ip}`, 20, 60_000);

  if (!limited.ok) return oauthError("slow_down", 429);
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return oauthError("invalid_client_metadata", 400, "The body must be JSON");
  }

  try {
    const client = await registerDynamicClient(body, { ip });

    return Response.json(client, {
      status: 201,
      headers: { "Cache-Control": "no-store", Pragma: "no-cache" },
    });
  } catch (error) {
    // The service puts the RFC 7591 error code in `code` and the reason in the message.
    if (error instanceof AuthError) {
      return oauthError(error.code, error.status, error.message);
    }

    return oauthError("server_error", 500);
  }
}
