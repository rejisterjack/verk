import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { AuthError } from "@/lib/errors";
import { requireUser } from "@/lib/rbac";
import { browserInbox } from "@/lib/services/notifications";
import type { NextRequest } from "next/server";
import { z } from "zod";

const cursor = z.object({ at: z.iso.datetime(), id: z.string().max(128) });

export async function GET(request: NextRequest, { params }: { params: Promise<{ teamId: string }> }) {
  try {
    const { teamId } = await params;
    const session = await requireUser();
    const access = await authenticateRequest(request, teamId, "GUEST");
    if (access.type !== "session" || access.user.id !== session.id)
      throw new AuthError("Session required", "UNAUTHORIZED", 401);
    const query = request.nextUrl.searchParams;
    const headers = { "Cache-Control": "private, no-store" };
    if (!query.has("at"))
      return Response.json({ count: 0, next: { at: new Date().toISOString(), id: "" }, userId: session.id }, { headers });
    const { at, id } = cursor.parse({ at: query.get("at"), id: query.get("id") ?? "" });
    const notices = await browserInbox(session.id, access.team.workspaceId, { at: new Date(at), id });
    const last = notices.at(-1);
    return Response.json({
      count: notices.length,
      next: last ? { at: last.surfacedAt.toISOString(), id: last.id } : { at, id },
      userId: session.id,
    }, { headers });
  } catch (error) {
    return jsonError(error);
  }
}
