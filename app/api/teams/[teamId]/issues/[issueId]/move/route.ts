import { z } from "zod";
import { jsonError } from "@/lib/api-auth";
import { AuthError } from "@/lib/errors";
import { requireUser } from "@/lib/rbac";
import { moveIssue, previewIssueMove } from "@/lib/services/issue-move";

const body = z.object({ action: z.enum(["preview", "move"]), input: z.unknown() });

export async function POST(request: Request, { params }: { params: Promise<{ teamId: string; issueId: string }> }) {
  try {
    const origin = request.headers.get("origin");
    if (origin && origin !== new URL(request.url).origin && origin !== process.env.AUTH_URL)
      throw new AuthError("Unexpected request origin", "FORBIDDEN", 403);
    const user = await requireUser();
    const { teamId, issueId } = await params;
    const { action, input } = body.parse(await request.json());
    const operation = action === "move" ? moveIssue : previewIssueMove;
    return Response.json(await operation(teamId, issueId, user.id, input), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
