import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { configurePipeline } from "@/lib/services/releases";
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; pipelineId: string }> },
) {
  try {
    const { teamId, pipelineId } = await params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    return Response.json(
      await configurePipeline(teamId, pipelineId, await request.json(), {
        userId: auth.user.id!,
        role: auth.role,
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
