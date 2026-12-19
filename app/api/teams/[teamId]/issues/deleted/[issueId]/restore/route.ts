import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as issuesService from "@/lib/services/issues";

type Ctx = { params: Promise<{ teamId: string; issueId: string }> };

/**
 * Bring a deleted issue back as it was, inside its recovery window: comments, files, links,
 * relations, subscribers and sub-issues. Admins, or whoever deleted it.
 */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const { teamId, issueId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    const issue = await issuesService.restoreDeletedIssue(
      teamId,
      issueId,
      auth.role,
      auth.user.id!,
    );

    return Response.json(issue);
  } catch (error) {
    return jsonError(error);
  }
}
