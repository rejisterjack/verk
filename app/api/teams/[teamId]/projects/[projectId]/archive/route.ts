import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { setPlanningArchive } from "@/lib/services/planning-archive";
type Context = { params: Promise<{ teamId: string; projectId: string }> };

async function change(
  request: NextRequest,
  context: Context,
  archived: boolean,
) {
  try {
    const { teamId, projectId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const row = await setPlanningArchive(
      teamId,
      "project",
      projectId,
      archived,
      { id: auth.user.id!, role: auth.role },
    );
    return Response.json(row);
  } catch (error) {
    return jsonError(error);
  }
}
export function POST(request: NextRequest, context: Context) {
  return change(request, context, true);
}
export function DELETE(request: NextRequest, context: Context) {
  return change(request, context, false);
}
