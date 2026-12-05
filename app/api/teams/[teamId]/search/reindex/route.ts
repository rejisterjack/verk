import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { enqueueJob } from "@/lib/services/jobs";
import { searchIndexStatus } from "@/lib/services/search-index";

/** `GET` — index health for admins: counts by kind, oldest row, pending jobs. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "ADMIN");
    const status = await searchIndexStatus(teamId);

    return Response.json({
      ...status,
      oldestIndexedAt: status.oldestIndexedAt?.toISOString() ?? null,
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** `POST` — queue a full rebuild of the team's index (deduplicated; safe to repeat). */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "ADMIN");
    await enqueueJob({
      kind: "search.reindex_team",
      teamId,
      payload: { teamId },
      dedupeKey: `search-reindex:${teamId}`,
    });

    return Response.json({ queued: true }, { status: 202 });
  } catch (error) {
    return jsonError(error);
  }
}
