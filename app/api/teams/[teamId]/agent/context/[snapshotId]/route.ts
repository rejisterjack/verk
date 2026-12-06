import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { agentContextEnabled } from "@/lib/feature-flags";
import { getSnapshot } from "@/lib/services/agent-context";

type Context = { params: Promise<{ teamId: string; snapshotId: string }> };

/**
 * Retrieves a stored context snapshot — the exact Markdown and manifest an agent
 * received, never a re-render. getSnapshot enforces team/workspace/service-account/
 * ownership authorization; anything the caller may not see answers 404.
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    if (!agentContextEnabled()) {
      return Response.json(
        { error: "Agent context is disabled" },
        { status: 404 },
      );
    }
    const { teamId, snapshotId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");

    const snapshot = await getSnapshot(snapshotId, {
      type: "user",
      userId: auth.user.id!,
    });

    // The path's team must own the snapshot — a foreign team id never resolves.
    if (snapshot.teamId !== teamId) {
      return Response.json({ error: "Snapshot not found" }, { status: 404 });
    }

    return Response.json({ snapshot });
  } catch (error) {
    return jsonError(error);
  }
}
