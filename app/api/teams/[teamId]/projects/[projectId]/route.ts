import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { getProject, updateProject } from "@/lib/services/projects";
type Context = { params: Promise<{ teamId: string; projectId: string }> };
async function handle(request: NextRequest, context: Context) {
  try {
    const { teamId, projectId } = await context.params;
    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const project =
      request.method === "GET"
        ? await getProject(teamId, projectId, actor.user.id!)
        : await updateProject(
            teamId,
            projectId,
            await request.json(),
            actor.role,
          );
    return project
      ? Response.json(project)
      : Response.json({ error: "Project not found" }, { status: 404 });
  } catch (error) {
    return jsonError(error);
  }
}
export { handle as GET, handle as PATCH };
