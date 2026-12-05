import { NextRequest } from "next/server";

import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { revokeSession } from "@/lib/services/sessions";

/**
 * Revoke one of the caller's own sessions. The device's next request is refused by the
 * JWT callback. Revoking the current session is allowed — the caller signed out this
 * device deliberately and the cookie is cleared client-side right after.
 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ sessionId: string }> },
) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { sessionId } = await context.params;
    const revoked = await revokeSession(session.user.id, sessionId);

    if (!revoked) {
      return Response.json({ error: "Session not found" }, { status: 404 });
    }

    return Response.json({
      revoked: true,
      current: sessionId === session.sessionId,
    });
  } catch (error) {
    return jsonError(error);
  }
}
