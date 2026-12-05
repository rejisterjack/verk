import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { listActiveSessions } from "@/lib/services/sessions";

/** The signed-in user's active devices, newest activity first. */
export async function GET() {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const rows = await listActiveSessions(session.user.id);

    return Response.json({
      currentSessionId: session.sessionId ?? null,
      sessions: rows.map((row) => ({
        id: row.id,
        browser: row.browser,
        os: row.os,
        deviceType: row.deviceType,
        ip: row.ip,
        createdAt: row.createdAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
