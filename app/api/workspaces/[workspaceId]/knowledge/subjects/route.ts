import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { searchGrantSubjects } from "@/lib/services/knowledge-grants";
import { knowledgePrincipalFromRequest } from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string }> };

/** Search grantable subjects (users, teams, service accounts) for access pickers. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId } = await context.params;
    const workspace = await prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });

    if (!workspace) {
      return Response.json({ error: "Workspace not found" }, { status: 404 });
    }
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);
    const query = new URL(request.url).searchParams.get("q") ?? "";
    const subjects = await searchGrantSubjects(
      workspaceId,
      principal,
      query.slice(0, 80),
    );

    return Response.json(subjects);
  } catch (error) {
    return jsonError(error);
  }
}
