import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  initiativeUpdates,
  saveInitiativeUpdate,
} from "@/lib/services/initiative-updates";
type Context = { params: Promise<{ teamId: string; initiativeId: string }> };
async function handle(request: NextRequest, context: Context) {
  try {
    const { teamId, initiativeId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    if (request.method === "GET")
      return Response.json(
        await initiativeUpdates(teamId, actor, {
          initiativeId,
          includeArchived:
            request.nextUrl.searchParams.get("includeArchived") === "true",
        }),
      );
    const data = await request.json();
    const creating = request.method === "POST";
    if (
      creating ? data.id !== undefined : typeof data.id !== "string" || !data.id
    )
      return Response.json(
        { error: "Use POST to publish or PATCH with an update id to edit" },
        { status: 400 },
      );
    return Response.json(
      await saveInitiativeUpdate(teamId, actor, { ...data, initiativeId }),
      { status: creating ? 201 : 200 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
export { handle as GET, handle as POST, handle as PATCH };
