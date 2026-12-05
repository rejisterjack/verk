import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { revokeAllSessions } from "@/lib/services/sessions";

/**
 * "Sign out everywhere": revoke every live session for the caller, including the current
 * one. The response reports how many ended; the client clears its cookie right after so
 * the current device lands on the signed-out marketing page instead of a 401.
 */
export async function POST() {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const revoked = await revokeAllSessions(session.user.id);

    return Response.json({ revoked });
  } catch (error) {
    return jsonError(error);
  }
}
