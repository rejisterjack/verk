import { auth } from "@/lib/auth";
import { jsonError } from "@/lib/http-error";
import { listUserWorkspaces } from "@/lib/services/workspaces";

/** Every workspace the signed-in user belongs to, with their teams. */
export async function GET() {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    const memberships = await listUserWorkspaces(session.user.id);

    return Response.json({
      workspaces: memberships.map((membership) => ({
        id: membership.workspace.id,
        name: membership.workspace.name,
        slug: membership.workspace.slug,
        role: membership.role,
        teams: membership.workspace.teams,
      })),
    });
  } catch (error) {
    return jsonError(error);
  }
}
