import { NextRequest } from "next/server";

import { prisma } from "@/lib/db";
import { jsonError } from "@/lib/http-error";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/** Everyone in the workspace with their role. Any workspace member may read this. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId);
    const members = await prisma.workspaceMember.findMany({
      where: { workspaceId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    });

    return Response.json({
      members: members.map((member) => ({
        id: member.id,
        role: member.role,
        createdAt: member.createdAt.toISOString(),
        user: member.user,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
