/**
 * app/api/teams/[teamId]/issues/[issueId]/activity
 *
 * GET — The issue's activity timeline
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError, readableIssue } from "@/lib/api-auth";
import { listActivity, listIssueChanges } from "@/lib/services/surface";
import { issueTimeline } from "@/lib/services/comments";
import { z } from "zod";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");

    await readableIssue(teamId, issueId, auth);
    const query = request.nextUrl.searchParams;
    if (query.get("view") === "changes" || query.get("view")==="timeline") {
      const at = query.get("beforeAt");
      const before = at ? {
        at: new Date(z.iso.datetime().parse(at)),
        id: z.string().min(1).max(160).parse(query.get("beforeId")),
      } : undefined;
      if(query.get("view")==="timeline") {
        const cursor=before ? {...before,kind:z.enum(["change","discussion"]).parse(query.get("beforeKind"))} : undefined;
        return Response.json(await issueTimeline(teamId,issueId,auth.user.id!,auth.role,cursor));
      }
      return Response.json(await listIssueChanges(
        teamId, issueId, { userId: auth.user.id!, role: auth.role }, before,
      ));
    }
    return Response.json({
      activity: await listActivity(teamId, issueId, {
        userId: auth.user.id!,
        role: auth.role,
      }),
    });
  } catch (error) {
    return jsonError(error);
  }
}
