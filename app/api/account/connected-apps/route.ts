import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { scopeForRole } from "@/lib/oauth";
import { listConnectedApps } from "@/lib/services/oauth";

/**
 * The apps still able to act as the signed-in person through OAuth, one row per connection,
 * newest first: what Account → Connected apps lists. No credential is ever returned.
 */
export async function GET() {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const rows = await listConnectedApps(session.user.id);

    return Response.json({
      apps: rows.map((row) => ({
        id: row.id,
        name: row.oauthApp?.name ?? "App",
        selfRegistered: row.oauthApp?.isDynamic ?? false,
        teamName: row.team?.name ?? "",
        teamSlug: row.team?.slug ?? "",
        scope: scopeForRole(row.role),
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        refreshExpiresAt: row.refreshExpiresAt?.toISOString() ?? null,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
