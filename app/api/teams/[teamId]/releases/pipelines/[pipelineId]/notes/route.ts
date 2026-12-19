import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { saveReleaseNote } from "@/lib/services/releases";
type Context = { params: Promise<{ teamId: string; pipelineId: string }> };
async function save(request: NextRequest, ctx: Context) {
  try {
    const { teamId, pipelineId } = await ctx.params;
    const auth = await authenticateRequest(request, teamId);
    const { id, ...input } = await request.json();
    if (
      request.method === "PATCH"
        ? typeof id !== "string" || !id
        : id !== undefined
    )
      return Response.json(
        { error: "Use POST to create or PATCH with a note id to edit" },
        { status: 400 },
      );
    return Response.json(
      await saveReleaseNote(teamId, pipelineId, id ?? null, input, {
        userId: auth.user.id!,
        role: auth.role,
      }),
      { status: id ? 200 : 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
export { save as POST, save as PATCH };
