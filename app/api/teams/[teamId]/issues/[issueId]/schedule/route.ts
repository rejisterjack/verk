import type { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { issueSchedules, changeSchedule } from "@/lib/services/issue-schedules";

type Context = { params: Promise<{ teamId: string; issueId: string }> };
async function schedule(
  request: NextRequest,
  context: Context,
  write: boolean,
) {
  try {
    const { teamId, issueId } = await context.params;
    const { role, user } = await authenticateRequest(request, teamId, "MEMBER");

    if (write)
      await changeSchedule(
        teamId,
        user.id!,
        issueId,
        await request.json().catch(() => null),
        new Date(),
        role,
      );
    const result = await issueSchedules(teamId, user.id!, issueId, role);

    if (!result)
      return Response.json({ error: "Issue unavailable" }, { status: 404 });

    return Response.json(result, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
export function GET(request: NextRequest, context: Context) {
  return schedule(request, context, false);
}
export function POST(request: NextRequest, context: Context) {
  return schedule(request, context, true);
}
