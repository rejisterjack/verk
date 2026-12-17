import { NextRequest } from "next/server";

import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { revokeConnectedApp } from "@/lib/services/oauth";

/**
 * Revoke one of the signed-in person's own connections. The app's access and refresh
 * credentials stop working at once; only the person it acts as can do this.
 */
export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const { id } = await context.params;

    await revokeConnectedApp(session.user.id, id);

    return Response.json({ revoked: true, id });
  } catch (error) {
    return jsonError(error);
  }
}
